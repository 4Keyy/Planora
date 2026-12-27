import { create } from "zustand"
import { api } from "@/lib/api"
import { createListRetryPolicy } from "@/lib/list-retry"
import { waitForRetry } from "@/lib/retry-delay"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"
import type { NotificationPayload } from "@/lib/realtime/client"

const SUMMARY_URL = "/realtime/api/v1/notifications/summary"
const LIST_URL = "/realtime/api/v1/notifications"
const READ_URL = "/realtime/api/v1/notifications/read"

const EMPTY_GUID = "00000000-0000-0000-0000-000000000000"
/** Cap the in-memory list (the bell dropdown); older items are fetched on demand. */
const MAX_ITEMS = 100

/** A notification normalized to the client shape (single canonical timestamp). */
export interface AppNotification {
  id: string
  userId: string
  taskId: string
  actorId: string
  type: string
  title: string
  message: string
  occurredOn: string
  isRead: boolean
}

/** Per-type unread breakdown within a task — one disc in the card's badge cluster. */
export interface TaskUnreadGroup {
  type: string
  count: number
  /** ISO timestamp of the newest unread of this type; drives newest-first ordering. */
  latestOccurredOn: string
}

/** Per-task unread roll-up that drives a card's badge cluster and a branch's badge. */
export interface TaskUnread {
  count: number
  latestType: string
  /** Per-type breakdown, newest type first. `latestType === groups[0]?.type`. */
  groups: TaskUnreadGroup[]
}

interface SummaryDto {
  totalUnread: number
  perTaskTruncated?: boolean
  perTask: Array<{
    taskId: string
    count: number
    latestType: string
    groups?: Array<{ type: string; count: number; latestOccurredOnUtc: string }>
  }>
}

// .NET trims trailing zeroes. Date.parse handles offsets but drops the last
// four fractional digits, which can distinguish events in the same millisecond.
function subMillisecond(value: string) {
  const fraction = /\.(\d{4,7})/.exec(value)?.[1]
  return fraction ? Number(fraction.slice(3).padEnd(4, "0")) : 0
}

function newestFirst(a: string, b: string) {
  if (a === b) return 0
  const left = Date.parse(a)
  const right = Date.parse(b)
  // An older summary may have no group timestamp.
  if (Number.isNaN(left)) return Number.isNaN(right) ? 0 : 1
  if (Number.isNaN(right)) return -1
  return right - left || subMillisecond(b) - subMillisecond(a)
}

// Match the server's descending (OccurredOnUtc, Id) cursor order.
function compareRows(a: AppNotification, b: AppNotification) {
  return newestFirst(a.occurredOn, b.occurredOn) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
}

function insertLive(items: AppNotification[], incoming: AppNotification) {
  const index = items.findIndex(row => compareRows(incoming, row) < 0)
  if (index < 0 && items.length >= MAX_ITEMS) return items
  const result = items.slice(0, MAX_ITEMS - 1)
  result.splice(index < 0 ? result.length : index, 0, incoming)
  return result
}

function sortGroups(groups: TaskUnreadGroup[]): TaskUnreadGroup[] {
  return [...groups].sort((a, b) => newestFirst(a.latestOccurredOn, b.latestOccurredOn))
}

interface NotificationsState {
  /** Newest-first list for the bell dropdown (lazily loaded). */
  items: AppNotification[]
  /** taskId → unread roll-up. Empty-guid (non-task) notifications are excluded. */
  perTask: Record<string, TaskUnread>
  /** Omitted tasks may still have unread events beyond the summary window. */
  perTaskTruncated: boolean
  totalUnread: number
  /** Whether the bell list has been fetched at least once this session. */
  listLoaded: boolean
  /** Last list request, independent of the unread summary and live arrivals. */
  listStatus: "idle" | "loading" | "ready" | "error"
  hasOlder: boolean
  hasNewer: boolean
  /** Ids ever ingested live — guards against a double count on a redelivered push. */
  seen: Set<string>

  hydrate: (trigger?: "focus" | "poll") => Promise<void>
  loadList: (direction?: "older" | "newer" | "retry" | "resync") => Promise<void>
  cancelListWait: () => void
  ingest: (payload: NotificationPayload) => boolean
  markTaskRead: (taskId: string) => Promise<void>
  markRead: (ids: string[]) => Promise<void>
  markAllRead: () => Promise<void>
  reset: () => void
}

function normalize(payload: NotificationPayload): AppNotification {
  return {
    id: payload.id,
    userId: payload.userId,
    taskId: payload.taskId,
    actorId: payload.actorId,
    type: payload.type,
    title: payload.title,
    message: payload.message,
    occurredOn: payload.occurredOnUtc ?? payload.occurredOn ?? new Date().toISOString(),
    isRead: payload.isRead ?? false,
  }
}

function toPerTask(summary: SummaryDto): Record<string, TaskUnread> {
  const map: Record<string, TaskUnread> = {}
  for (const t of summary.perTask ?? []) {
    if (t.taskId && t.taskId !== EMPTY_GUID) {
      const groups: TaskUnreadGroup[] = (t.groups ?? []).map((g) => ({
        type: g.type,
        count: g.count,
        latestOccurredOn: g.latestOccurredOnUtc,
      }))
      // Backward compatibility: an older server without `groups` still yields one synthetic group.
      const safeGroups = groups.length > 0
        ? sortGroups(groups)
        : [{ type: t.latestType, count: t.count, latestOccurredOn: "" }]
      map[t.taskId] = { count: t.count, latestType: safeGroups[0].type, groups: safeGroups }
    }
  }
  return map
}

function viewerId() {
  const auth = useAuthStore.getState()
  return auth.isAuthenticated ? auth.user?.userId : undefined
}

type ReadTarget = { taskId: string } | { ids: string[] } | { all: true }

function matchesRead(item: NotificationPayload, target: ReadTarget) {
  if ("all" in target) return true
  return "ids" in target ? target.ids.includes(item.id) : target.taskId === item.taskId
}

// Object identity also invalidates pending work on a manual reset within the same session.
function newOwner() {
  return {
    userId: viewerId(),
    epoch: sessionEpoch(),
    config: { suppressErrorLog: true, signal: sessionSignal() },
    listReads: null as Set<ReadTarget> | null,
    // Keep page boundaries only. While returning to the head, queue pushes
    // separately so a failed read cannot mix new arrivals into history.
    returningLive: null as AppNotification[] | null,
    trail: [] as string[],
    nextCursor: undefined as string | undefined,
    requestedTrail: [] as string[],
    revision: 0,
    pendingReads: new Set<ReadTarget>(),
    checkedTasks: new Set<string>(),
    pendingClearDeliveries: 0,
    summaryRead: null as { retryOnFailure: boolean } | null,
    readRetry: createListRetryPolicy(),
    listWait: undefined as AbortController | undefined,
    summaryRetrySpent: false,
    summaryTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    reconcile: false,
    toastIds: new Set<string>(),
  }
}

let owner = newOwner()
type Owner = ReturnType<typeof newOwner>

function current(scope: Owner) {
  return scope === owner && !!scope.userId && scope.userId === viewerId() && scope.epoch === sessionEpoch()
}

// The list and summary share the viewer's quota, but only the summary refreshes
// in the background. A second 429 must not start a polling loop.
function deferSummary(scope: Owner) {
  if (scope.summaryTimer !== undefined || scope.summaryRetrySpent) return
  let delay: number
  try {
    delay = scope.readRetry.remainingMs()
  } catch {
    scope.summaryRetrySpent = true
    return // A long server deadline is left to the next foreground read.
  }
  scope.summaryTimer = setTimeout(() => {
    if (!current(scope)) return
    // A concurrent list response may have extended the deadline.
    if (scope.readRetry.isWaiting()) {
      scope.summaryTimer = undefined
      deferSummary(scope)
    } else {
      void useNotificationStore.getState().hydrate()
    }
  }, delay)
}

function publishSummary(data: SummaryDto, read?: ReadTarget) {
  const totalUnread = data.totalUnread ?? 0
  const perTask = toPerTask(data)
  // The clear response counts concurrent deliveries without listing IDs.
  // A later summary can reduce that number, never start another wait.
  owner.pendingClearDeliveries = read && "all" in read
    ? totalUnread
    : Math.min(owner.pendingClearDeliveries, totalUnread)
  // During a rolling upgrade the previous server has no flag. Only the full legacy
  // window can be ambiguous, since general notifications never appear in perTask.
  const truncated = data.perTaskTruncated ?? (totalUnread > 1000 &&
    Object.values(perTask).reduce((sum, task) => sum + task.count, 0) === 1000)
  // A fresh hydrate (including reconnect) supersedes previous read confirmations.
  if (!read || !truncated) owner.checkedTasks.clear()
  else if ("taskId" in read && !perTask[read.taskId]) {
    if (owner.checkedTasks.size >= MAX_ITEMS) owner.checkedTasks.clear()
    owner.checkedTasks.add(read.taskId)
  }
  useNotificationStore.setState({ perTask, totalUnread, perTaskTruncated: truncated })
}

// Protect overlapping GETs and live arrivals buffered while leaving history.
function trackListRead(scope: Owner, body: ReadTarget) {
  scope.listReads?.add(body)
  if (scope.returningLive) {
    scope.returningLive = scope.returningLive.map(it => matchesRead(it, body) ? { ...it, isRead: true } : it)
  }
}

/** Reconcile concurrent writes once they have all settled, regardless of response order. */
async function mark(
  body: ReadTarget,
  optimistic: (state: NotificationsState) => Partial<NotificationsState>,
) {
  const scope = owner
  if (!current(scope)) return
  const revision = ++scope.revision
  scope.pendingReads.add(body)
  trackListRead(scope, body)
  useNotificationStore.setState(optimistic)
  try {
    if (!current(scope)) return
    const res = await api.post<SummaryDto>(READ_URL, body, scope.config)
    if (!current(scope)) return
    if (revision !== scope.revision || scope.pendingReads.size > 1) scope.reconcile = true
    else if (!scope.reconcile) publishSummary(res.data, body)
  } catch {
    /* optimistic state stands; the next hydrate reconciles */
  } finally {
    scope.pendingReads.delete(body)
    if (current(scope) && !scope.pendingReads.size && scope.reconcile) {
      await useNotificationStore.getState().hydrate()
    }
  }
}

export const useNotificationStore = create<NotificationsState>((set, get) => ({
  items: [],
  perTask: {},
  perTaskTruncated: false,
  totalUnread: 0,
  listLoaded: false,
  listStatus: "idle",
  hasOlder: false,
  hasNewer: false,
  seen: new Set<string>(),

  /** Load the compact unread summary (total + per-task). Called on login and after reconnects. */
  hydrate: async trigger => {
    const scope = owner
    if (!current(scope)) return
    if (scope.readRetry.isWaiting()) return deferSummary(scope)
    // Repeated focus signals and the fallback timer can reuse the current
    // read. A reconnect or a first return from the background cannot.
    if (trigger !== undefined && scope.summaryRead) {
      scope.summaryRead.retryOnFailure = true
      return
    }
    if (scope.summaryRead || scope.pendingReads.size) {
      scope.reconcile = true
      return
    }
    // A focus or reconnect at the deadline can take the scheduled read.
    const recovering = scope.summaryTimer !== undefined
    scope.summaryRetrySpent = false
    clearTimeout(scope.summaryTimer)
    scope.summaryTimer = undefined
    try {
      do {
        const read = { retryOnFailure: false }
        scope.summaryRead = read
        scope.reconcile = false
        const revision = scope.revision
        try {
          const res = await api.get<SummaryDto>(SUMMARY_URL, scope.config)
          if (!current(scope)) return
          if (revision === scope.revision) publishSummary(res.data)
          else scope.reconcile = true
        } catch (error) {
          if (!current(scope)) return
          scope.readRetry.delay(error, 0)
          if (scope.readRetry.isWaiting()) {
            scope.reconcile = false
            scope.summaryRetrySpent = recovering
            return deferSummary(scope)
          }
          if (read.retryOnFailure) scope.reconcile = true
        }
        // A list request may have been limited while this summary was in flight.
        if (scope.reconcile && scope.readRetry.isWaiting()) return deferSummary(scope)
      } while (current(scope) && scope.reconcile && !scope.pendingReads.size)
    } finally {
      scope.summaryRead = null
    }
  },

  // Closing the bell only releases work still waiting for Retry-After.
  // Keep the shared deadline, summary recovery and any GET already on the wire.
  cancelListWait: () => {
    if (!owner.listWait) return
    owner.listWait.abort()
    owner.listWait = undefined
    owner.listReads = null
    owner.returningLive = null
    owner.requestedTrail = owner.trail
    set({ listStatus: "idle" })
  },

  /** Fetch the newest notifications for the bell dropdown (lazy, on first open). */
  loadList: async (direction) => {
    const scope = owner
    if (!current(scope)) return
    // A reconnect invalidates even a pending latest-page response. Preserve the
    // target of a history navigation (including a failed read awaiting Retry).
    if (direction === "resync") {
      if (scope.requestedTrail.length || (scope.trail.length && !scope.listReads)) return
    } else if (direction && scope.listReads) return
    let trail: string[] = []
    if (direction === "older") {
      if (!scope.nextCursor) return
      trail = [...scope.trail, scope.nextCursor]
    } else if (direction === "newer") {
      if (!scope.trail.length) return
      trail = scope.trail.slice(0, -1)
    } else if (direction === "retry") {
      trail = scope.requestedTrail
    }
    scope.requestedTrail = trail
    const cursor = trail.at(-1)
    // Only reads overlapping this GET override its rows. A later GET must be able
    // to correct an optimistic read that the server never saved.
    const reads = new Set(scope.pendingReads)
    scope.listWait?.abort()
    scope.listReads = reads
    scope.returningLive = !cursor && get().hasNewer ? [] : null
    const before = get().seen
    set({ listStatus: "loading" })
    try {
      if (scope.readRetry.isWaiting()) {
        const wait = new AbortController()
        scope.listWait = wait
        while (scope.readRetry.isWaiting()) {
          await waitForRetry(scope.readRetry.remainingMs(), wait.signal)
          if (!current(scope) || reads !== scope.listReads) return
        }
        // Only optimistic writes still pending when this GET starts can override it.
        reads.clear()
        for (const body of scope.pendingReads) reads.add(body)
      }
      scope.listWait = undefined
      const res = await api.get<NotificationPayload[]>(LIST_URL,
        cursor ? { ...scope.config, params: { cursor } } : scope.config)
      if (!current(scope) || reads !== scope.listReads) return
      const live = cursor ? [] : scope.returningLive ?? get().items.filter(it => !before.has(it.id))
      const added = new Set(live.map(it => it.id))
      const targets = [...reads]
      const fetched = (res.data ?? [])
        .filter(it => it.userId === scope.userId && !added.has(it.id))
        .map(it => normalize(targets.some(t => matchesRead(it, t)) ? { ...it, isRead: true } : it))
      const merged = live.length ? [...live, ...fetched].sort(compareRows) : fetched
      const items = merged.slice(0, MAX_ITEMS)
      const seen = new Set(get().seen)
      for (const it of items) seen.add(it.id)
      const next = res.headers?.["x-next-cursor"]
      scope.nextCursor = typeof next === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(next) && !trail.includes(next)
        ? next : undefined
      scope.trail = trail
      set({ items, listLoaded: true, listStatus: "ready", seen, hasOlder: !!scope.nextCursor, hasNewer: !!cursor })
    } catch (error) {
      if (!current(scope)) return
      scope.readRetry.delay(error, 0)
      if (reads === scope.listReads) set({ listLoaded: true, listStatus: "error" })
    } finally {
      if (scope.listReads === reads) {
        scope.listWait = undefined
        scope.listReads = null
        scope.returningLive = null
      }
    }
  },

  /**
   * Apply a live notification: dedupe, bump the per-task + total unread counts, insert by event time
   * and surface an in-app toast. Notifications for an event the viewer triggered never reach here —
   * the actor is excluded server-side.
   */
  ingest: (payload) => {
    const scope = owner
    const id = payload.id
    if (!current(scope) || payload.userId !== scope.userId || !id) return false
    if (get().seen.has(id)) {
      // Delivery can be retried after another device has read the stored notification.
      // Only advance the read bit. The summary may already account for this change.
      if (payload.isReplay && payload.isRead) {
        const unread = (it: AppNotification) => it.id === id && !it.isRead
        const visible = get().items.some(unread)
        if (visible || scope.returningLive?.some(unread)) {
          scope.revision++
          trackListRead(scope, { ids: [id] })
          if (visible) set(state => ({ items: state.items.map(it => unread(it) ? { ...it, isRead: true } : it) }))
          if (current(scope)) void get().hydrate()
        }
      }
      return false
    }

    const n = normalize(payload)
    if (!n.isRead) scope.checkedTasks.delete(n.taskId)
    // Only a possible match needs verification. Consume the check even if the
    // recovery GET fails so unrelated pushes keep updating badges offline.
    const afterClear = scope.pendingClearDeliveries > 0 && !n.isRead && (
      get().perTaskTruncated || !n.taskId || n.taskId === EMPTY_GUID ||
      get().perTask[n.taskId]?.groups.some(g => g.type === n.type &&
        (!g.latestOccurredOn || newestFirst(n.occurredOn, g.latestOccurredOn) >= 0))
    )
    if (afterClear) scope.pendingClearDeliveries--
    const verify = payload.isReplay || afterClear
    const increment = !n.isRead && !verify
    scope.revision++
    set((state) => {
      const seen = new Set(state.seen)
      seen.add(id)

      // Pushes still update unread badges and toasts while browsing history.
      if (scope.returningLive) scope.returningLive = insertLive(scope.returningLive, n)
      const items = state.hasNewer ? state.items : insertLive(state.items, n)

      let perTask = state.perTask
      if (n.taskId && n.taskId !== EMPTY_GUID && increment) {
        const existing = state.perTask[n.taskId]
        const groups = existing ? existing.groups.map((g) => ({ ...g })) : []
        const gi = groups.findIndex((g) => g.type === n.type)
        if (gi >= 0) {
          const group = groups[gi]
          group.count++
          if (newestFirst(n.occurredOn, group.latestOccurredOn) < 0) group.latestOccurredOn = n.occurredOn
        } else {
          groups.push({ type: n.type, count: 1, latestOccurredOn: n.occurredOn })
        }
        const sorted = sortGroups(groups)
        perTask = {
          ...state.perTask,
          [n.taskId]: { count: (existing?.count ?? 0) + 1, latestType: sorted[0].type, groups: sorted },
        }
      }

      return {
        seen,
        items,
        perTask,
        totalUnread: state.totalUnread + (increment ? 1 : 0),
      }
    })

    if (!current(scope)) return false
    // Both replays and a delivery racing mark-all may already be counted.
    // Normal live events still need no extra request.
    if (verify) void get().hydrate()
    if (!n.isRead && n.title) {
      const toasts = useToastStore.getState()
      const id = toasts.addToast({ type: "info", title: n.title, description: n.message })
      scope.toastIds.add(id)
      const visible = useToastStore.getState().toasts
      for (const key of scope.toastIds) {
        if (!visible.some(t => t.id === key)) scope.toastIds.delete(key)
      }
    }
    return current(scope)
  },

  /** Mark every unread notification for a task read (card open / branch viewed). Optimistic. */
  markTaskRead: async (taskId) => {
    if (!taskId || taskId === EMPTY_GUID) return
    const { perTask, perTaskTruncated } = get()
    const count = perTask[taskId]?.count ?? 0
    if (!count) {
      if (!perTaskTruncated || owner.checkedTasks.has(taskId)) return
      // The card and its branch may both request the same read before the POST settles.
      for (const pending of owner.pendingReads) {
        if ("taskId" in pending && pending.taskId === taskId) return
      }
    }

    return mark({ taskId }, state => {
      const perTask = { ...state.perTask }
      delete perTask[taskId]
      return {
        perTask,
        totalUnread: Math.max(0, state.totalUnread - count),
        items: state.items.map((it) => (it.taskId === taskId ? { ...it, isRead: true } : it)),
      }
    })
  },

  /** Mark specific notifications read (individual bell items). Optimistic. */
  markRead: async (ids) => {
    if (ids.length === 0) return
    const idSet = new Set(ids)

    return mark({ ids }, state => {
      let removed = 0
      const perTask: Record<string, TaskUnread> = { ...state.perTask }
      const items = state.items.map((it) => {
        if (idSet.has(it.id) && !it.isRead) {
          removed++
          const tu = it.taskId ? perTask[it.taskId] : undefined
          if (tu) {
            const nextCount = tu.count - 1
            if (nextCount <= 0) {
              delete perTask[it.taskId]
            } else {
              // Drop one from this item's type-group; recompute latestType from what remains.
              const groups = tu.groups
                .map((g) => (g.type === it.type ? { ...g, count: g.count - 1 } : g))
                .filter((g) => g.count > 0)
              perTask[it.taskId] = {
                count: nextCount,
                latestType: groups[0]?.type ?? tu.latestType,
                groups,
              }
            }
          }
          return { ...it, isRead: true }
        }
        return it
      })
      return { items, perTask, totalUnread: Math.max(0, state.totalUnread - removed) }
    })
  },

  /** Mark everything read (bell "mark all read"). Optimistic. */
  markAllRead: async () => {
    if (get().totalUnread === 0) return
    owner.checkedTasks.clear()
    return mark({ all: true }, state => ({
      perTask: {},
      perTaskTruncated: false,
      totalUnread: 0,
      items: state.items.map((it) => ({ ...it, isRead: true })),
    }))
  },

  reset: () => {
    const previous = owner
    clearTimeout(previous.summaryTimer)
    previous.listWait?.abort()
    owner = newOwner()
    set({ items: [], perTask: {}, perTaskTruncated: false, totalUnread: 0, listLoaded: false, listStatus: "idle",
      hasOlder: false, hasNewer: false, seen: new Set<string>() })
    for (const id of previous.toastIds) useToastStore.getState().removeToast(id)
  },
}))

// Clear before React paints the new identity, even if logout/login is batched.
useAuthStore.subscribe(() => {
  if (owner.epoch !== sessionEpoch() || owner.userId !== viewerId()) {
    useNotificationStore.getState().reset()
  }
})

/** Per-task unread selector for cards and the branch badge. Returns undefined when all read. */
export function useTaskUnread(taskId: string | null | undefined): TaskUnread | undefined {
  return useNotificationStore((s) => (taskId ? s.perTask[taskId] : undefined))
}
