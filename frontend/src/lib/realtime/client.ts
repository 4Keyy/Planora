import type * as SignalR from "@microsoft/signalr"
import { useAuthStore } from "@/store/auth"
import { sessionSignal } from "@/lib/session-epoch"
import { getApiBaseUrl } from "@/lib/config"
import { describeError } from "@/lib/errors"

/** A task-list / dashboard card changed for the current user. */
export interface TaskFeedChangedPayload {
  action: string
  taskId: string
  actorId: string
  timestamp: string
}

/** Something inside a task's branch room changed (comment, subtask, status, activity). */
export interface BranchChangedPayload {
  action: string
  taskId: string
  entityId: string
  actorId: string
  timestamp: string
}

/** Ephemeral "is typing" presence for a branch room. `name` is "First Last". */
export interface TypingPayload {
  taskId: string
  userId: string
  name?: string
}

/**
 * A per-user notification pushed live by RealtimeApi. Carries the durable id + task routing + read
 * state so the client can render the toast, light the right card/branch unread indicator, and decide
 * on an OS notification without a follow-up fetch. `occurredOnUtc` is the canonical timestamp; the
 * legacy `occurredOn` alias is tolerated by the store.
 */
export interface NotificationPayload {
  id: string
  userId: string
  taskId: string
  actorId: string
  type: string
  title: string
  message: string
  occurredOnUtc?: string
  occurredOn?: string
  isRead: boolean
  /** The durable event may already be included in the last unread summary. */
  isReplay?: boolean
}

interface ServerEventMap {
  TaskFeedChanged: TaskFeedChangedPayload
  BranchChanged: BranchChangedPayload
  UserTyping: TypingPayload
  UserStoppedTyping: TypingPayload
  ReceiveNotification: NotificationPayload
  ChatChanged: Record<string, never>
}

type ServerEvent = keyof ServerEventMap
type Listener<E extends ServerEvent> = (payload: ServerEventMap[E]) => void

/**
 * The SignalR client (about 15 KB gzipped) is loaded when a connection is first started, which
 * happens only for a signed-in user: the landing page, the sign-in screens and the error pages,
 * which render the root layout and so this module too, no longer download it (FE-21). The module
 * is fetched once; a failed fetch is retried with the next connect attempt.
 */
let signalRModule: Promise<typeof SignalR> | null = null
const loadSignalR = (): Promise<typeof SignalR> => {
  signalRModule ??= import("@microsoft/signalr").catch((error: unknown) => {
    signalRModule = null
    throw error
  })
  return signalRModule
}

/** A connection's state by name: the enum's values are its names, and the module may not be loaded. */
type StateName = `${SignalR.HubConnectionState}`
const stateOf = (connection: SignalR.HubConnection | null): StateName | undefined =>
  connection ? (connection.state as StateName) : undefined

const SERVER_EVENTS: readonly ServerEvent[] = [
  "TaskFeedChanged",
  "BranchChanged",
  "UserTyping",
  "UserStoppedTyping",
  "ReceiveNotification",
  "ChatChanged",
]

interface BranchRoom {
  subscribers: number
  /** Shared while pending and retained on success for this transport only. */
  join?: Promise<void>
  attempts: number
  retry?: ReturnType<typeof setTimeout>
}

/**
 * Single SignalR connection shared across the whole app. The hub multiplexes notifications, live
 * data-sync signals (TaskFeedChanged / BranchChanged), and branch typing presence over one socket,
 * so the client opens exactly one connection regardless of how many views subscribe.
 *
 * Branch-room membership is reference-counted: the modal and the standalone branch page can both be
 * "in" task X, and the room is only left when the last subscriber leaves. On reconnect every joined
 * room is re-entered, because SignalR group membership does not survive a transport drop.
 *
 * The connection authenticates with the in-memory access token via WebSockets + skipNegotiation,
 * which matches the gateway's GET-only ws route (the token rides as ?access_token=, the only way a
 * browser can authenticate a WebSocket).
 */
class RealtimeClient {
  private connection: SignalR.HubConnection | null = null
  private startPromise: Promise<void> | null = null
  private wantConnected = false
  private session: AbortSignal | null = null
  private readonly endSession = () => { void this.stop() }

  // Backoff schedule for retrying a failed INITIAL connect. `withAutomaticReconnect()` only
  // recovers a connection that handshook successfully and then dropped — it does NOT retry a
  // start() that never connected. So a transient failure at connect time (the realtime service
  // still booting, a momentary gateway / WebSocket-upgrade hiccup) would otherwise leave the
  // socket dead until the next auth tick (token refresh or re-login). We retry it ourselves.
  private static readonly RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000] as const
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retryAttempt = 0

  private readonly listeners = new Map<ServerEvent, Set<Listener<ServerEvent>>>()
  private readonly rooms = new Map<string, BranchRoom>()
  // SignalR reuses the HubConnection object across transport drops.
  private roomEpoch = 0

  /**
   * Set while server events may have gone unheard: the socket dropped (it is reconnecting or has
   * closed) or a connect attempt failed. The server does not replay what it pushed meanwhile, so
   * the next successful (re)connect tells the views to read their data again (`onResync`).
   */
  private missedEvents = false
  private readonly resyncListeners = new Set<() => void>()

  /** Open the connection (idempotent). Call once the user is authenticated. */
  async start(): Promise<void> {
    if (!this.session) {
      this.session = sessionSignal()
      this.session.addEventListener("abort", this.endSession, { once: true })
    }
    this.wantConnected = true
    // A real connect attempt supersedes any pending backoff retry.
    this.clearRetry()

    // A connection already exists and is up or coming up (initial connect or an automatic
    // reconnect). Never build a second socket — accessTokenFactory re-reads the token on each
    // (re)connect, so a token refresh does not require tearing down a working connection.
    const state = stateOf(this.connection)
    if (state === "Connected") return
    if (state === "Connecting" || state === "Reconnecting") {
      return this.startPromise ?? Promise.resolve()
    }
    if (this.startPromise) return this.startPromise

    const attempt = loadSignalR()
      .then(async (signalR) => {
        // A logout may have come while the client was loading.
        if (this.startPromise !== attempt) return
        const connection = this.build(signalR)
        this.connection = connection
        await connection.start()
        // A logout may have raced the handshake — honor the latest intent.
        if (this.connection !== connection) return connection.stop()
        this.retryAttempt = 0
        await this.rejoinAll(connection)
      })
      .catch((error) => {
        if (this.startPromise !== attempt) return
        if (process.env.NODE_ENV !== "production") {
          console.warn("[realtime] connection failed to start:", describeError(error))
        }
        this.missedEvents = true
        // Self-heal a transient connect failure with backoff instead of waiting for the next
        // auth tick. The lifecycle still owns teardown, so a logout cancels pending retries.
        this.scheduleRetry()
      })
      .finally(() => {
        if (this.startPromise === attempt) this.startPromise = null
      })

    this.startPromise = attempt
    return attempt
  }

  /** Close the connection and forget joined rooms (called on logout). */
  async stop(): Promise<void> {
    this.session?.removeEventListener("abort", this.endSession)
    this.session = null
    this.startPromise = null
    this.wantConnected = false
    this.clearRetry()
    this.retryAttempt = 0
    this.missedEvents = false
    this.invalidateJoins()
    this.rooms.clear()
    const connection = this.connection
    this.connection = null
    if (connection) {
      try {
        await connection.stop()
      } catch {
        /* already closing */
      }
    }
  }

  /** Whether the live connection is currently established (the WebSocket is up and handshook). */
  get isConnected(): boolean {
    return stateOf(this.connection) === "Connected"
  }

  /**
   * Called when the connection comes back after events may have been missed — from a dropped
   * socket or a failed connect, never on the first connect of a session. Views read their data
   * again. Returns an unsubscribe function.
   */
  onResync(listener: () => void): () => void {
    this.resyncListeners.add(listener)
    return () => {
      this.resyncListeners.delete(listener)
    }
  }

  /** Subscribe to a server event. Returns an unsubscribe function. */
  on<E extends ServerEvent>(event: E, listener: Listener<E>): () => void {
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(listener as Listener<ServerEvent>)
    return () => {
      set?.delete(listener as Listener<ServerEvent>)
    }
  }

  /** Join a task's branch room (reference-counted). Safe to call before the socket is up. */
  async joinTask(taskId: string): Promise<void> {
    const room = this.rooms.get(taskId) ?? { subscribers: 0, attempts: 0 }
    room.subscribers++
    this.rooms.set(taskId, room)
    await this.ensureJoined(taskId, room)
  }

  /** Leave a task's branch room (reference-counted; only leaves on the last subscriber). */
  async leaveTask(taskId: string): Promise<void> {
    const room = this.rooms.get(taskId)
    if (!room || --room.subscribers > 0) return
    clearTimeout(room.retry)
    this.rooms.delete(taskId)
    await this.invoke("LeaveTask", taskId)
  }

  async startTyping(taskId: string): Promise<void> {
    await this.invoke("StartTyping", taskId)
  }

  async stopTyping(taskId: string): Promise<void> {
    await this.invoke("StopTyping", taskId)
  }

  // ── internals ──────────────────────────────────────────────────────────────

  /** Schedule one backoff retry of the initial connect (no-op if one is already pending). */
  private scheduleRetry(): void {
    if (!this.wantConnected || this.retryTimer) return
    const delays = RealtimeClient.RETRY_DELAYS_MS
    const delay = delays[Math.min(this.retryAttempt, delays.length - 1)]
    this.retryAttempt += 1
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      if (this.wantConnected) void this.start()
    }, delay)
  }

  /** Cancel a pending backoff retry, if any. */
  private clearRetry(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
  }

  private build(signalR: typeof SignalR): SignalR.HubConnection {
    const url = `${getApiBaseUrl()}/realtime/hubs/notifications`

    const connection = new signalR.HubConnectionBuilder()
      .withUrl(url, {
        transport: signalR.HttpTransportType.WebSockets,
        skipNegotiation: true,
        accessTokenFactory: () => this.connection === connection ? useAuthStore.getState().accessToken ?? "" : "",
      })
      .withAutomaticReconnect()
      .configureLogging(signalR.LogLevel.Warning)
      .build()

    for (const event of SERVER_EVENTS) {
      connection.on(event, (payload: ServerEventMap[ServerEvent]) => {
        if (this.connection === connection) this.emit(event, payload)
      })
    }

    connection.onreconnecting(() => {
      if (this.connection !== connection) return
      this.invalidateJoins()
      this.missedEvents = true
    })

    connection.onreconnected(() => {
      if (this.connection !== connection) return
      // Normally onreconnecting already retired the old memberships. If the
      // transport only reports its return, the rooms still need a fresh join.
      if (!this.missedEvents) this.invalidateJoins()
      void this.rejoinAll(connection)
    })

    // The automatic reconnect gives up after its last attempt (about 40 s) and the connection
    // closes for good. Keep trying on the initial-connect backoff instead of leaving the socket
    // dead until the next token refresh happens to restart it. A logout (`stop`) has already
    // dropped this connection and the intent, so it ends here.
    connection.onclose(() => {
      if (!this.wantConnected || this.connection !== connection) return
      this.invalidateJoins()
      this.missedEvents = true
      this.scheduleRetry()
    })

    return connection
  }

  private resyncIfMissed(): void {
    if (!this.missedEvents) return
    this.missedEvents = false
    for (const listener of this.resyncListeners) {
      try {
        listener()
      } catch (error) {
        if (process.env.NODE_ENV !== "production") {
          console.warn("[realtime] resync listener threw:", describeError(error))
        }
      }
    }
  }

  private emit<E extends ServerEvent>(event: E, payload: ServerEventMap[E]): void {
    const set = this.listeners.get(event)
    if (!set) return
    for (const listener of set) {
      try {
        ;(listener as Listener<E>)(payload)
      } catch (error) {
        if (process.env.NODE_ENV !== "production") {
          console.warn(`[realtime] listener for ${event} threw:`, describeError(error))
        }
      }
    }
  }

  private invalidateJoins(): void {
    this.roomEpoch++
    for (const room of this.rooms.values()) {
      clearTimeout(room.retry)
      room.retry = undefined
      room.join = undefined
      room.attempts = 0
    }
  }

  private async rejoinAll(connection: SignalR.HubConnection): Promise<void> {
    const epoch = this.roomEpoch
    // Keep joins made as the handshake completed. A room opened during an
    // await starts its own join, even if it reused a task id.
    for (const [taskId, room] of [...this.rooms]) {
      if (this.connection !== connection || this.roomEpoch !== epoch) return
      if (this.rooms.get(taskId) === room) await this.ensureJoined(taskId, room)
    }
    if (this.connection === connection && this.roomEpoch === epoch) this.resyncIfMissed()
  }

  private async ensureJoined(taskId: string, room: BranchRoom): Promise<void> {
    if (room.join) return room.join
    if (!this.isConnected || room.attempts >= 2) return

    // One retry per active room per transport. A new subscriber may take it early.
    clearTimeout(room.retry)
    room.retry = undefined
    room.attempts++
    const epoch = this.roomEpoch
    room.join = this.invoke("JoinTask", taskId).then((ok) => {
      if (ok || this.roomEpoch !== epoch || this.rooms.get(taskId) !== room) return
      room.join = undefined
      if (room.attempts === 1 && this.isConnected) {
        room.retry = setTimeout(() => {
          if (this.roomEpoch === epoch && this.rooms.get(taskId) === room) {
            void this.ensureJoined(taskId, room)
          }
        }, RealtimeClient.RETRY_DELAYS_MS[0])
      }
    })
    return room.join
  }

  private async invoke(method: string, ...args: unknown[]): Promise<boolean> {
    const connection = this.connection
    if (!connection || stateOf(connection) !== "Connected") return false
    try {
      await connection.invoke(method, ...args)
      return true
    } catch (error) {
      if (process.env.NODE_ENV !== "production") {
        console.warn(`[realtime] invoke ${method} failed:`, describeError(error))
      }
      return false
    }
  }
}

/** App-wide singleton. */
export const realtime = new RealtimeClient()
