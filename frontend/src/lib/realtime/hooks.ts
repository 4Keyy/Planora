"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useAuthStore } from "@/store/auth"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { isDemoSession } from "@/lib/demo/flag"
import { useNotificationStore } from "@/store/notifications"
import { isSystemNotification } from "@/lib/notifications/types"
import { notifySystem } from "@/lib/notifications/web-notifications"
import {
  realtime,
  type BranchChangedPayload,
  type TaskFeedChangedPayload,
  type TypingPayload,
} from "@/lib/realtime/client"

/**
 * Owns the single connection's lifecycle: open it while the user is authenticated, close it on
 * logout. Mounted once near the app root. Re-runs when the token identity changes so a fresh login
 * (or account switch) reconnects with the new credentials.
 */
export function useRealtimeLifecycle(): void {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const accessToken = useAuthStore((s) => s.accessToken)
  const lifetime = useAuthStore(() => sessionSignal())

  useEffect(() => {
    // The landing page's sandbox seeds a session so the palette and the list work, and
    // realtime is the one subsystem a browser cannot answer: a WebSocket handshake needs
    // a server. Without this the sandbox opens a socket, fails against a gateway that is
    // not there, and retries on the client's own backoff indefinitely — measured at 486
    // console errors on a single page view.
    //
    // The check belongs HERE rather than in RealtimeManager's render, because the flag is
    // a plain module value: a render-time guard is evaluated once, before the sandbox has
    // seeded anything, and never re-evaluated. This effect re-runs when the session
    // changes, which is exactly when the flag is already set.
    //
    // Skipping it is the truthful behaviour, not a concession — with no socket the product
    // falls back to the 9-second poll it already documents, and the sandbox answers that.
    if (isDemoSession()) return

    if (!isAuthenticated || !accessToken) {
      void realtime.stop()
      return
    }
    void realtime.start()
    // We intentionally do NOT stop() on every token refresh — only on real logout (handled by the
    // !isAuthenticated branch). The live connection keeps running across silent token rotations.
  }, [isAuthenticated, accessToken, lifetime])
}

/**
 * Owns the notification read-model lifecycle. While authenticated it loads the unread summary
 * (card dots / branch badges / bell count), applies every live `ReceiveNotification` push through
 * the store, and re-hydrates when the tab regains focus so any notifications that arrived while the
 * socket was down (they are persisted server-side) are reconciled. Clears everything on logout.
 * Mounted once near the app root, next to {@link useRealtimeLifecycle}.
 */
export function useNotificationsLifecycle(): void {
  const userId = useAuthStore(s => s.isAuthenticated ? s.user?.userId : undefined)
  const epoch = useAuthStore(() => sessionEpoch())

  useEffect(() => {
    // Same reason as above: the sandbox has no notification service, and this hook's
    // 20-second fallback poll would otherwise run for the whole visit.
    if (isDemoSession()) return

    if (epoch !== sessionEpoch()) return
    if (!userId) {
      useNotificationStore.getState().reset()
      return
    }

    let active = true
    const current = () => active && epoch === sessionEpoch()
      && useAuthStore.getState().isAuthenticated && useAuthStore.getState().user?.userId === userId
    const refresh = () => {
      if (current()) void useNotificationStore.getState().hydrate()
    }
    refresh()
    const offResync = realtime.onResync(refresh)

    const off = realtime.on("ReceiveNotification", (payload) => {
      if (!current() || payload.userId !== userId) return
      const store = useNotificationStore.getState()
      // A replay can confirm a read. The store merges it without issuing another alert.
      if (!payload.isReplay && store.seen.has(payload.id)) return
      if (!store.ingest(payload)) return
      // High-signal kinds also raise a native OS notification — but only while the tab is
      // backgrounded (notifySystem guards focus + permission internally).
      if (current() && !payload.isRead && isSystemNotification(payload.type)) {
        notifySystem({ title: payload.title, body: payload.message, taskId: payload.taskId })
      }
    })

    // Catch up on anything missed while hidden/disconnected — the summary is the source of truth.
    // A read started before or during a background visit may predate a change
    // on another device. Additional focus events can reuse the new read.
    let away = document.visibilityState !== "visible"
    const onFocusChange = (event: Event) => {
      if (!current()) return
      if (event.type === "blur" || document.visibilityState !== "visible") {
        away = true
        return
      }
      const returning = away
      away = false
      if (returning) refresh()
      else void useNotificationStore.getState().hydrate("focus")
    }
    document.addEventListener("visibilitychange", onFocusChange)
    window.addEventListener("focus", onFocusChange)
    window.addEventListener("blur", onFocusChange)

    // RESILIENCE: when the live WebSocket cannot establish (a VPN / system proxy blocks the upgrade,
    // a flaky network, the realtime service restarting), the push channel is dead and focus-only
    // catch-up can leave the bell stale for a long-lived foreground tab. Poll the persisted summary
    // on an interval *only while the socket is down and the tab is visible* — a no-op once the
    // WebSocket is connected (live pushes already keep the store current) and while hidden (saves
    // battery/requests). This makes notifications arrive regardless of WebSocket availability.
    const POLL_MS = 20_000
    const poll = setInterval(() => {
      if (realtime.isConnected) return
      if (document.visibilityState !== "visible") return
      // A timer tick can share the foreground GET. A real reconnect still needs a fresh snapshot.
      if (current()) void useNotificationStore.getState().hydrate("poll")
    }, POLL_MS)

    return () => {
      active = false
      off()
      offResync()
      clearInterval(poll)
      document.removeEventListener("visibilitychange", onFocusChange)
      window.removeEventListener("focus", onFocusChange)
      window.removeEventListener("blur", onFocusChange)
    }
  }, [userId, epoch])
}

/**
 * Subscribes to live feed changes (a friend created/updated/deleted/completed a task the viewer can
 * see). The handler receives a thin signal; the caller reconciles by refetching the affected task.
 * The latest handler is always invoked without re-subscribing on every render.
 */
export function useFeedSync(onChange: (payload: TaskFeedChangedPayload) => void): void {
  const handlerRef = useRef(onChange)
  handlerRef.current = onChange

  useEffect(() => {
    return realtime.on("TaskFeedChanged", (payload) => handlerRef.current(payload))
  }, [])
}

/** How often a feed reads itself again while the live socket is down. */
export const FEED_RESYNC_POLL_MS = 30_000

/**
 * Tells a feed when it may have missed `TaskFeedChanged` signals and should read its data again:
 * once when the socket comes back from a drop or a failed connect (`realtime.onResync`), and every
 * {@link FEED_RESYNC_POLL_MS} while it is down and the tab is visible and online — the same backstop
 * the notification summary has, so a VPN or proxy that blocks WebSockets does not freeze the list.
 * The sandbox has no socket and answers from memory, so it does not poll.
 */
export function useRealtimeResync(onResync: () => void): void {
  const handlerRef = useRef(onResync)
  handlerRef.current = onResync

  useEffect(() => {
    const off = realtime.onResync(() => handlerRef.current())
    if (isDemoSession()) return off
    const poll = setInterval(() => {
      if (realtime.isConnected) return
      if (document.visibilityState !== "visible") return
      if (typeof navigator !== "undefined" && navigator.onLine === false) return
      handlerRef.current()
    }, FEED_RESYNC_POLL_MS)
    return () => {
      off()
      clearInterval(poll)
    }
  }, [])
}

/**
 * Joins a task's branch room for as long as the component is mounted (a branch page or the edit
 * modal), and invokes `onChange` whenever something in that branch changes. Membership is
 * reference-counted in the client, so the modal and the page can both be open without fighting.
 *
 * It starts the connection itself rather than waiting for `useRealtimeLifecycle`, because a
 * branch can be opened before that effect has settled. That made it the one realtime entry point
 * with no authentication check: for a visitor with no token, `accessTokenFactory` returns "",
 * the handshake fails, and the client's own backoff retries at 2s/5s/10s/30s **forever**, logging
 * a warning each time. Harmless on a guarded route, which is why it was never noticed; a
 * permanent background loop on a public one. The gate below is the fix, and it matches the
 * condition `useRealtimeLifecycle` already applies (`hooks.ts` above).
 */
export function useBranchRoom(
  taskId: string | null | undefined,
  onChange: (payload: BranchChangedPayload) => void,
): void {
  const handlerRef = useRef(onChange)
  handlerRef.current = onChange

  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const hasToken = useAuthStore((s) => Boolean(s.accessToken))
  const canConnect = isAuthenticated && hasToken
  const session = useAuthStore(() => sessionSignal())

  useEffect(() => {
    if (!taskId || !canConnect || isDemoSession()) return

    let disposed = false
    let registered = false
    void realtime.start().then(() => {
      if (disposed || session.aborted) return
      // joinTask increments the shared count synchronously before its first await.
      registered = true
      return realtime.joinTask(taskId)
    })

    const off = realtime.on("BranchChanged", (payload) => {
      if (!session.aborted && payload.taskId === taskId) handlerRef.current(payload)
    })

    return () => {
      disposed = true
      off()
      if (registered) void realtime.leaveTask(taskId)
    }
  }, [taskId, canConnect, session])
}

const TYPING_THROTTLE_MS = 2_000
const TYPING_IDLE_MS = 3_000
/** A typing indicator self-expires if a StopTyping is ever missed (tab crash, transport drop). */
const TYPING_TTL_MS = 6_000

interface TypingState {
  name: string
  expiresAt: number
}

/**
 * Branch typing presence. Returns the display names currently typing in the branch (excluding the
 * viewer, since the hub only relays to others) plus a `notifyTyping` to call on each keystroke.
 *
 * `notifyTyping` throttles StartTyping to one signal per few seconds and schedules a StopTyping
 * after a short idle gap, so a burst of keystrokes produces minimal traffic. Indicators also carry
 * a TTL and are swept on an interval, so a dropped StopTyping never leaves a stuck "… is typing".
 */
export function useTyping(taskId: string | null | undefined, enabled: boolean): {
  typingNames: string[]
  notifyTyping: () => void
} {
  const [typingNames, setTypingNames] = useState<string[]>([])
  const typersRef = useRef<Map<string, TypingState>>(new Map())
  const lastSentRef = useRef(0)
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const recompute = useCallback(() => {
    const now = Date.now()
    const names: string[] = []
    for (const [userId, state] of typersRef.current) {
      if (state.expiresAt <= now) {
        typersRef.current.delete(userId)
      } else {
        names.push(state.name)
      }
    }
    setTypingNames(names)
  }, [])

  // Receive others' typing signals for this room.
  useEffect(() => {
    if (!taskId || !enabled) {
      typersRef.current.clear()
      setTypingNames([])
      return
    }

    const apply = (payload: TypingPayload, typing: boolean) => {
      if (payload.taskId !== taskId) return
      if (typing) {
        typersRef.current.set(payload.userId, {
          name: payload.name?.trim() || "Someone",
          expiresAt: Date.now() + TYPING_TTL_MS,
        })
      } else {
        typersRef.current.delete(payload.userId)
      }
      recompute()
    }

    const offTyping = realtime.on("UserTyping", (p) => apply(p, true))
    const offStopped = realtime.on("UserStoppedTyping", (p) => apply(p, false))
    const sweep = setInterval(recompute, 2_000)

    /*
     * Captured here, not read in the cleanup.
     *
     * `typersRef.current` is read when the cleanup RUNS, which is after the next
     * task id has already been committed — so a cleanup that dereferenced the ref
     * would clear the map belonging to the branch the user has just moved to,
     * dropping its typing indicators until the next keystroke arrives. Holding the
     * map this effect actually subscribed with makes the cleanup match its own
     * subscription. The ref itself is stable, so this is the same object today;
     * it stops being the same object the moment anyone reassigns it.
     */
    const typers = typersRef.current

    return () => {
      offTyping()
      offStopped()
      clearInterval(sweep)
      typers.clear()
      setTypingNames([])
    }
  }, [taskId, enabled, recompute])

  const notifyTyping = useCallback(() => {
    if (!taskId || !enabled) return

    const now = Date.now()
    if (now - lastSentRef.current > TYPING_THROTTLE_MS) {
      lastSentRef.current = now
      void realtime.startTyping(taskId)
    }

    if (idleTimerRef.current) clearTimeout(idleTimerRef.current)
    idleTimerRef.current = setTimeout(() => {
      lastSentRef.current = 0
      void realtime.stopTyping(taskId)
    }, TYPING_IDLE_MS)
  }, [taskId, enabled])

  // Clear our own indicator if we unmount mid-type.
  useEffect(() => {
    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current)
      if (taskId && enabled) void realtime.stopTyping(taskId)
    }
  }, [taskId, enabled])

  return { typingNames, notifyTyping }
}
