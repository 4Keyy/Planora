import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { api } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"
import { useNotificationStore, useTaskUnread, type AppNotification } from "@/store/notifications"
import type { NotificationPayload } from "@/lib/realtime/client"

const EMPTY_GUID = "00000000-0000-0000-0000-000000000000"
const TASK = "11111111-1111-1111-1111-111111111111"
const TASK2 = "22222222-2222-2222-2222-222222222222"

function payload(over: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    id: over.id ?? crypto.randomUUID(),
    userId: "u1",
    taskId: over.taskId ?? TASK,
    actorId: "actor",
    type: over.type ?? "comment.added",
    title: over.title ?? "New message",
    message: over.message ?? "Hi there",
    occurredOnUtc: over.occurredOnUtc ?? new Date().toISOString(),
    isRead: over.isRead ?? false,
    ...over,
  }
}

const initial = {
  items: [] as AppNotification[],
  perTask: {},
  totalUnread: 0,
  listLoaded: false,
  seen: new Set<string>(),
}

function deferred() {
  let resolve!: (value: { data: unknown }) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<{ data: unknown }>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const auth = useAuthStore.getState
const notices = useNotificationStore.getState
const login = (userId: string) => auth().setAuth({ userId, accessToken: "fixture" })
const summary = (count: number) => ({
  data: { totalUnread: count, perTask: [{ taskId: TASK, count, latestType: "task.review" }] },
})

describe("notifications store", () => {
  beforeEach(() => {
    login("u1")
    useNotificationStore.setState({ ...initial, seen: new Set<string>() })
    vi.spyOn(useToastStore.getState(), "addToast").mockImplementation(() => "toast")
  })
  afterEach(() => {
    act(() => auth().clearAuth(true))
    vi.restoreAllMocks()
  })

  describe("session ownership", () => {
    it("reconciles an unseen replay already counted on reconnect without doubling badges or toasts", async () => {
      const sync = deferred()
      const get = vi.spyOn(api, "get").mockResolvedValueOnce(summary(1)).mockReturnValueOnce(sync.promise as never)
      await notices().hydrate()
      const retry = payload({ id: "retry", type: "task.review", isReplay: true })
      expect(notices().ingest(retry)).toBe(true)
      expect(notices().totalUnread).toBe(1)
      expect(notices().perTask[TASK].count).toBe(1)
      expect(notices().ingest(retry)).toBe(false)
      expect(useToastStore.getState().addToast).toHaveBeenCalledOnce()
      expect(get).toHaveBeenCalledTimes(2)
      sync.resolve(summary(2))
      await sync.promise
      expect(notices().totalUnread).toBe(2)
      expect(notices().perTask[TASK].count).toBe(2)
    })

    it("accepts a read confirmation on a seen replay without repeating the toast or the write", async () => {
      const row = payload({ id: "original" })
      const refresh = deferred()
      const get = vi.spyOn(api, "get").mockReturnValueOnce(refresh.promise as never).mockResolvedValueOnce(summary(0))
      const post = vi.spyOn(api, "post")
      expect(notices().ingest(row)).toBe(true)
      const list = notices().loadList()
      const replay = { ...row, isReplay: true, isRead: true }
      expect(notices().ingest({ ...replay, userId: "other" })).toBe(false)
      expect(notices().ingest({ ...row, isReplay: true })).toBe(false)
      expect(notices().items[0].isRead).toBe(false)
      expect(get).toHaveBeenCalledOnce()

      expect(notices().ingest(replay)).toBe(false)
      expect(notices().items[0].isRead).toBe(true)
      expect(notices().ingest(replay)).toBe(false)
      expect(notices().ingest({ ...row, isReplay: true })).toBe(false)
      refresh.resolve({ data: [row] })
      await list
      expect(notices().items).toMatchObject([{ id: "original", isRead: true }])
      expect(notices().totalUnread).toBe(0)
      expect(get).toHaveBeenCalledTimes(2)
      expect(post).not.toHaveBeenCalled()
      expect(useToastStore.getState().addToast).toHaveBeenCalledOnce()
    })

    it("dismisses only notification toasts at account change", () => {
      vi.mocked(useToastStore.getState().addToast).mockRestore()
      const unrelated = useToastStore.getState().addToast({ type: "success", title: "Saved" })
      try {
        notices().ingest(payload())
        expect(useToastStore.getState().toasts).toHaveLength(2)
        login("u2")
        expect(useToastStore.getState().toasts.map(t => t.id)).toEqual([unrelated])
      } finally {
        useToastStore.getState().clear()
      }
    })

    for (const operation of ["loadList", "hydrate", "markRead", "markTaskRead", "markAllRead"] as const) {
      it.each(["resolve", "reject"])("ignores " + operation + " %s after reset", async outcome => {
        const pending = deferred()
        const get = vi.spyOn(api, "get").mockReturnValue(pending.promise as never)
        vi.spyOn(api, "post").mockReturnValue(pending.promise as never)
        notices().ingest(payload({ id: "before" }))
        const result = operation === "markRead" ? notices().markRead(["before"])
          : operation === "markTaskRead" ? notices().markTaskRead(TASK)
          : notices()[operation]()
        notices().reset()
        const cleared = notices()
        if (outcome === "reject") pending.reject(new Error("offline"))
        else pending.resolve(operation === "loadList" ? { data: [payload()] } : summary(9))
        await result
        expect(notices() === cleared).toBe(true)
        expect(get).toHaveBeenCalledTimes(operation === "loadList" || operation === "hydrate" ? 1 : 0)
      })
    }

    it.each(["switch", "logout/login", "same login"])("isolates responses after %s without a mounted hook", async boundary => {
      const pending = deferred()
      vi.spyOn(api, "get").mockReturnValue(pending.promise as never)
      notices().ingest(payload({ id: "old" }))
      const list = notices().loadList()
      if (boundary === "logout/login") auth().clearAuth(true)
      const userId = boundary === "switch" ? "u2" : "u1"
      login(userId)
      expect(notices().items.length).toBe(0)
      expect(notices().seen.size).toBe(0)
      notices().ingest(payload({ id: "current", userId }))
      pending.resolve({ data: [payload({ id: "late" })] })
      await list
      expect(notices().items.map(n => n.id)).toEqual(["current"])
      expect(notices().listLoaded).toBe(false)
    })

    it("rejects foreign rows, pushes and signed-out operations before any side effects", async () => {
      const get = vi.spyOn(api, "get").mockResolvedValue({ data: [
        payload({ userId: "u2", id: "other" }), payload({ id: "own" }),
      ] } as never)
      await notices().loadList()
      notices().ingest(payload({ userId: "u2" }))
      expect([...notices().seen]).toEqual(["own"])
      expect(notices().items.map(n => n.id)).toEqual(["own"])
      auth().clearAuth(true)
      notices().ingest(payload())
      await notices().hydrate()
      await notices().loadList()
      expect(get).toHaveBeenCalledTimes(1)
      expect(useToastStore.getState().addToast).not.toHaveBeenCalled()
    })

    it("keeps a pending summary across a normal refresh but drops it on a subject change", async () => {
      const first = deferred()
      const second = deferred()
      vi.spyOn(api, "get").mockReturnValueOnce(first.promise as never).mockReturnValueOnce(second.promise as never)
      const current = notices().hydrate()
      auth().applyRefresh({ accessToken: "renewed" })
      first.resolve(summary(3))
      await current
      expect(notices().totalUnread).toBe(3)
      const stale = notices().hydrate()
      auth().applyRefresh({ accessToken: `x.${btoa(JSON.stringify({ sub: "u2" }))}.x` })
      expect(auth().user?.userId).toBe("u2")
      second.resolve(summary(5))
      await stale
      expect(notices().totalUnread).toBe(0)
    })
  })

  describe("same-session ordering", () => {
    const time = (fraction = "") => `2026-12-27T10:00:00${fraction}Z`

    it("keeps the newest 100 rows even if a replay arrives beyond the tail", async () => {
      const rows = Array.from({ length: 100 }, (_, i) =>
        payload({ id: String(100 - i), occurredOnUtc: time("." + String(999 - i)) }))
      const get = vi.spyOn(api, "get").mockResolvedValueOnce({ data: rows } as never)
        .mockResolvedValue(summary(1) as never)
      await notices().loadList()
      notices().ingest(payload({ id: "late", occurredOnUtc: time(), isReplay: true }))
      await vi.waitFor(() => expect(notices().totalUnread).toBe(1))
      expect(notices().items.map(n => n.id)).toEqual(rows.map(n => n.id))
      notices().ingest(payload({ id: "insert", occurredOnUtc: "2026-12-27T11:00:00.9985+01:00" }))
      expect(notices().items).toHaveLength(100)
      expect(notices().items.slice(0, 3).map(n => n.id)).toEqual(["100", "insert", "99"])
      expect(notices().items.at(-1)?.id).toBe("2")
      expect(notices().perTask[TASK].latestType).toBe("comment.added")
      expect(get).toHaveBeenCalledTimes(2)
    })

    it("keeps the newest group and list row when a delayed message arrives twice", () => {
      const late = payload({ id: "late", occurredOnUtc: time(".123") })
      notices().ingest(payload({ id: "latest", occurredOnUtc: time(".123456") }))
      notices().ingest(payload({ id: "middle", type: "task.review", occurredOnUtc: time(".1234") }))
      expect(notices().ingest(late)).toBe(true)
      expect(notices().ingest(late)).toBe(false)
      expect(notices().perTask[TASK]).toMatchObject({
        count: 3, latestType: "comment.added",
        groups: [
          { type: "comment.added", count: 2, latestOccurredOn: time(".123456") },
          { type: "task.review", count: 1, latestOccurredOn: time(".1234") },
        ],
      })
      expect(notices().items.map(n => n.id)).toEqual(["latest", "middle", "late"])
      expect(notices().totalUnread).toBe(3)
    })

    it("compares fractional seconds and preserves the server's order on group ties", async () => {
      const groups = [
        { type: "task.review", count: 1, latestOccurredOnUtc: time(".1") },
        { type: "comment.added", count: 1, latestOccurredOnUtc: time(".1") },
        { type: "subtask.added", count: 1, latestOccurredOnUtc: time() },
      ]
      vi.spyOn(api, "get").mockResolvedValue({
        data: { totalUnread: 3, perTask: [{ taskId: TASK, count: 3, latestType: "task.review", groups }] },
      } as never)
      await notices().hydrate()
      expect(notices().perTask[TASK].groups.map(g => g.type)).toEqual(groups.map(g => g.type))
    })

    it("merges pushes into a reconnect response by timestamp then descending notification ID", async () => {
      const pending = deferred()
      vi.spyOn(api, "get").mockReturnValue(pending.promise as never)
      const list = notices().loadList("resync")
      const late = payload({ id: TASK, occurredOnUtc: time(".1234560") })
      notices().ingest(late)
      pending.resolve({ data: [
        payload({ id: "newest", occurredOnUtc: time(".1234561") }),
        payload({ id: TASK2, occurredOnUtc: time(".123456") }),
        late,
        payload({ id: "oldest", occurredOnUtc: time() }),
      ] })
      await list
      expect(notices().items.map(n => n.id)).toEqual(["newest", TASK2, TASK, "oldest"])
    })

    it.each(["task", "all"])("applies a concurrent %s read to rows still loading", async kind => {
      const pending = deferred()
      vi.spyOn(api, "get").mockReturnValue(pending.promise as never)
      vi.spyOn(api, "post").mockResolvedValue(summary(0) as never)
      notices().ingest(payload({ id: "recent" }))
      const list = notices().loadList()
      if (kind === "task") await notices().markTaskRead(TASK)
      else await notices().markAllRead()
      pending.resolve({ data: [payload({ id: "older" }), payload({ id: "other", taskId: TASK2 })] })
      await list
      expect(notices().items.map(row => row.isRead)).toEqual([true, kind === "all"])
    })

    it("lets a fresh list reconcile an optimistic read that failed", async () => {
      vi.spyOn(api, "post").mockRejectedValue(new Error("offline"))
      vi.spyOn(api, "get").mockResolvedValue({ data: [payload({ id: "retry" })] } as never)
      notices().ingest(payload({ id: "retry" }))
      await notices().markRead(["retry"])
      expect(notices().items[0].isRead).toBe(true)
      await notices().loadList()
      expect(notices().items[0].isRead).toBe(false)
    })

    it("does not replace a newer list with an earlier one", async () => {
      const old = deferred()
      vi.spyOn(api, "get").mockReturnValueOnce(old.promise as never)
        .mockResolvedValueOnce({ data: [payload({ id: "new" })] } as never)
      const first = notices().loadList()
      await notices().loadList()
      old.resolve({ data: [payload({ id: "old" })] })
      await first
      expect(notices().items.map(row => row.id)).toEqual(["new"])
    })

    it("keeps live increments while a stale summary settles and reconciles once", async () => {
      const stale = deferred()
      const fresh = deferred()
      const get = vi.spyOn(api, "get").mockReturnValueOnce(stale.promise as never).mockReturnValue(fresh.promise as never)
      const pending = notices().hydrate()
      notices().ingest(payload({ id: "one" }))
      notices().ingest(payload({ id: "two" }))
      stale.resolve(summary(0))
      await Promise.resolve()
      expect(notices().totalUnread).toBe(2)
      expect(notices().perTask[TASK].count).toBe(2)
      fresh.resolve(summary(4))
      await pending
      expect(get).toHaveBeenCalledTimes(2)
      expect(notices().totalUnread).toBe(4)
    })

    it("keeps live arrivals and read flags through a late list", async () => {
      const pending = deferred()
      vi.spyOn(api, "get").mockReturnValue(pending.promise as never)
      vi.spyOn(api, "post").mockResolvedValue(summary(0) as never)
      const old = payload({ id: "old", occurredOnUtc: time(".2") })
      notices().ingest(old)
      const list = notices().loadList()
      await notices().markRead(["old"])
      notices().ingest(payload({ id: "live", occurredOnUtc: time(".3") }))
      pending.resolve({ data: [old, payload({ id: "older", occurredOnUtc: time(".1") })] })
      await list
      expect(notices().items.map(n => [n.id, n.isRead])).toEqual([["live", false], ["old", true], ["older", false]])
    })

    it("coalesces overlapping read summaries and a reconnect without undoing a push", async () => {
      const a = deferred()
      const b = deferred()
      const get = vi.spyOn(api, "get").mockResolvedValue(summary(4) as never)
      vi.spyOn(api, "post").mockReturnValueOnce(a.promise as never).mockReturnValueOnce(b.promise as never)
      notices().ingest(payload({ id: "a" }))
      notices().ingest(payload({ id: "b", taskId: TASK2 }))
      const first = notices().markTaskRead(TASK)
      const second = notices().markRead(["b"])
      notices().ingest(payload({ id: "new" }))
      void notices().hydrate()
      b.resolve(summary(0))
      await second
      expect(notices().totalUnread).toBe(1)
      a.resolve(summary(9))
      await first
      expect(get).toHaveBeenCalledTimes(1)
      expect(notices().totalUnread).toBe(4)
    })
  })

  describe("hydrate", () => {
    describe("summary rate limits", () => {
      const limited = (seconds: number) => ({
        isAxiosError: true, response: { status: 429, data: { retryAfter: seconds } },
      })

      beforeEach(() => { vi.useFakeTimers() })
      afterEach(() => { vi.useRealTimers() })

      it("coalesces overlapping refreshes and replay into one read after Retry-After", async () => {
        const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited(2)).mockResolvedValue(summary(4))
        notices().ingest(payload({ id: "live" }))
        await Promise.all([notices().hydrate(), notices().hydrate()])
        notices().ingest(payload({ id: "replayed", isReplay: true }))
        await vi.advanceTimersByTimeAsync(1999)
        expect(get).toHaveBeenCalledTimes(1)
        expect(notices().totalUnread).toBe(1)
        await vi.advanceTimersByTimeAsync(1)
        expect(get).toHaveBeenCalledTimes(2)
        expect(notices().totalUnread).toBe(4)
      })

      it("does not poll indefinitely or ignore the next deadline when recovery is limited", async () => {
        const get = vi.spyOn(api, "get")
          .mockRejectedValueOnce(limited(1))
          .mockRejectedValueOnce({ isAxiosError: true, response: { status: 429, headers: { "retry-after": "5" } } })
          .mockResolvedValue(summary(3))
        await notices().hydrate()
        await vi.advanceTimersByTimeAsync(1000)
        expect(get).toHaveBeenCalledTimes(2)
        await vi.advanceTimersByTimeAsync(4999)
        await notices().hydrate()
        expect(get).toHaveBeenCalledTimes(2)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(get).toHaveBeenCalledTimes(2)
        await notices().hydrate()
        expect(notices().totalUnread).toBe(3)
      })

      it("honors a long deadline without scheduling a background read", async () => {
        const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited(120)).mockResolvedValue(summary(5))
        await notices().hydrate()
        await vi.advanceTimersByTimeAsync(119_999)
        await notices().hydrate()
        expect(get).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(1)
        expect(get).toHaveBeenCalledTimes(1)
        await notices().hydrate()
        expect(notices().totalUnread).toBe(5)
      })

      it("does not apply an old viewer's late limit to the new account", async () => {
        const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited(2)).mockResolvedValue(summary(5))
        const previous = notices().hydrate()
        login("u2")
        await previous
        await notices().hydrate()
        expect(notices().totalUnread).toBe(5)
        await vi.advanceTimersByTimeAsync(3000)
        expect(get).toHaveBeenCalledTimes(2)
      })

      it("drops the timer and the deadline when the same viewer signs in again", async () => {
        const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited(2)).mockResolvedValue(summary(3))
        await notices().hydrate()
        login("u1")
        await notices().hydrate()
        expect(notices().totalUnread).toBe(3)
        await vi.advanceTimersByTimeAsync(3000)
        expect(get).toHaveBeenCalledTimes(2)
      })
    })

    it("loads the summary and drops empty-guid tasks", async () => {
      vi.spyOn(api, "get").mockResolvedValue({
        data: {
          totalUnread: 4,
          perTask: [
            { taskId: TASK, count: 2, latestType: "task.review" },
            { taskId: EMPTY_GUID, count: 2, latestType: "comment.added" },
          ],
        },
      } as never)

      await useNotificationStore.getState().hydrate()

      const s = useNotificationStore.getState()
      expect(s.totalUnread).toBe(4)
      // An older server response without `groups` is still normalised to one synthetic group.
      expect(s.perTask[TASK]).toMatchObject({ count: 2, latestType: "task.review" })
      expect(s.perTask[TASK].groups).toEqual([{ type: "task.review", count: 2, latestOccurredOn: "" }])
      expect(s.perTask[EMPTY_GUID]).toBeUndefined()
    })

    it("leaves state unchanged on error", async () => {
      vi.spyOn(api, "get").mockRejectedValue(new Error("offline"))
      await useNotificationStore.getState().hydrate()
      expect(useNotificationStore.getState().totalUnread).toBe(0)
    })
  })

  describe("loadList", () => {
    it("normalizes items and marks them seen", async () => {
      vi.spyOn(api, "get").mockResolvedValue({
        data: [payload({ id: "n1", occurredOn: undefined, occurredOnUtc: "2026-01-01T00:00:00Z" })],
      } as never)

      await useNotificationStore.getState().loadList()

      const s = useNotificationStore.getState()
      expect(s.listLoaded).toBe(true)
      expect(s.listStatus).toBe("ready")
      expect(s.items[0].id).toBe("n1")
      expect(s.seen.has("n1")).toBe(true)
    })

    it("retains live items while a failed refresh is retried and ignores stale errors", async () => {
      const first = deferred()
      const retry = deferred()
      vi.spyOn(api, "get")
        .mockReturnValueOnce(first.promise as never)
        .mockRejectedValueOnce(new Error("offline"))
        .mockReturnValueOnce(retry.promise as never)
      const stale = notices().loadList()
      expect(notices().listStatus).toBe("loading")
      notices().ingest(payload({ id: "live" }))
      await notices().loadList()
      expect(notices().listStatus).toBe("error")
      expect(notices().items[0].id).toBe("live")
      const fresh = notices().loadList()
      expect(notices().listStatus).toBe("loading")
      retry.resolve({ data: [payload({ id: "live" })] })
      await fresh
      first.reject(new Error("late"))
      await stale
      expect(notices().listStatus).toBe("ready")
      notices().reset()
      expect(notices().listStatus).toBe("idle")
    })

    it("still flags loaded on error", async () => {
      vi.spyOn(api, "get").mockRejectedValue(new Error("offline"))
      await useNotificationStore.getState().loadList()
      expect(useNotificationStore.getState().listLoaded).toBe(true)
    })
  })

  describe("older notifications", () => {
    const page = (id: string, cursor?: string) => ({
      data: [payload({ id, occurredOnUtc: "2026-12-25T10:00:00.123456Z" })],
      headers: cursor ? { "x-next-cursor": cursor } : {},
    })

    describe("list rate limits", () => {
      const limited = (seconds: number) => ({
        isAxiosError: true, response: { status: 429, data: { retryAfter: seconds } },
      })

      beforeEach(() => { vi.useFakeTimers() })
      afterEach(() => { vi.useRealTimers() })

      it("drops a closed bell's retry but keeps the deadline for the next opening", async () => {
        const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited(2)).mockResolvedValueOnce(page("head"))
        await notices().loadList()
        const retry = notices().loadList("retry")
        notices().cancelListWait()
        await retry
        expect(notices().listStatus).toBe("idle")
        const reopened = notices().loadList()
        await vi.advanceTimersByTimeAsync(1999)
        expect(get).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(1)
        await reopened
        expect(get).toHaveBeenCalledTimes(2)
        expect(notices().items[0].id).toBe("head")
      })

      it("keeps the summary recovery and does not cancel a dispatched read", async () => {
        const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited(2))
          .mockResolvedValueOnce(summary(3)).mockResolvedValueOnce(page("fresh"))
        await notices().hydrate()
        const queued = notices().loadList()
        notices().cancelListWait()
        await vi.advanceTimersByTimeAsync(2000)
        await queued
        expect(get).toHaveBeenCalledTimes(2)
        expect(notices().totalUnread).toBe(3)
        expect(notices().listLoaded).toBe(false)
        const sent = notices().loadList()
        notices().cancelListWait()
        await sent
        expect(notices().items[0].id).toBe("fresh")
      })

      it("waits for the summary deadline and coalesces a superseding reconnect", async () => {
        const get = vi.spyOn(api, "get").mockImplementation(async (url: string) =>
          url.endsWith("/summary") ? summary(4) : page("recent"))
        get.mockRejectedValueOnce(limited(2))
        await notices().hydrate()
        const initial = notices().loadList()
        const latest = notices().loadList("resync")
        await vi.advanceTimersByTimeAsync(1999)
        expect(get).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(1)
        await Promise.all([initial, latest])
        expect(get).toHaveBeenCalledTimes(3)
        expect(notices().totalUnread).toBe(4)
        expect(notices().items[0].id).toBe("recent")
      })

      it("preserves the older cursor and live badges while Retry waits for the server", async () => {
        const get = vi.spyOn(api, "get").mockResolvedValueOnce(page("head", "AAA"))
          .mockRejectedValueOnce(limited(2)).mockImplementation(async (url: string) =>
            url.endsWith("/summary") ? summary(1) : page("older"))
        await notices().loadList()
        await notices().loadList("older")
        expect(notices().listStatus).toBe("error")
        const retry = notices().loadList("retry")
        notices().ingest(payload({ id: "new" }))
        await notices().loadList("resync")
        await notices().hydrate()
        await vi.advanceTimersByTimeAsync(1999)
        expect(get).toHaveBeenCalledTimes(2)
        expect(notices().items[0].id).toBe("new")
        await vi.advanceTimersByTimeAsync(1)
        await retry
        expect(get.mock.calls.filter(([url]) => !url.endsWith("/summary")).map(([, config]) => config?.params)).toEqual([
          undefined, { cursor: "AAA" }, { cursor: "AAA" },
        ])
        expect(get).toHaveBeenCalledTimes(4)
        expect(notices().items[0].id).toBe("older")
        expect(notices().totalUnread).toBe(1)
      })

      it("checks a concurrent list limit before reconciling a stale summary", async () => {
        const stale = deferred()
        const get = vi.spyOn(api, "get").mockReturnValueOnce(stale.promise as never)
          .mockRejectedValueOnce(limited(2)).mockResolvedValue(summary(3))
        const inFlight = notices().hydrate()
        notices().ingest(payload({ id: "live" }))
        await notices().loadList()
        stale.resolve(summary(0))
        await inFlight
        await vi.advanceTimersByTimeAsync(1999)
        expect(get).toHaveBeenCalledTimes(2)
        expect(notices().totalUnread).toBe(1)
        await vi.advanceTimersByTimeAsync(1)
        expect(get).toHaveBeenCalledTimes(3)
        expect(notices().totalUnread).toBe(3)
      })

      it("extends both reads when a superseded request reports a longer deadline", async () => {
        const late = Promise.withResolvers<never>()
        const get = vi.spyOn(api, "get").mockReturnValueOnce(late.promise)
          .mockRejectedValueOnce(limited(1))
          .mockImplementation(async (url: string) => url.endsWith("/summary") ? summary(5) : page("fresh"))
        const old = notices().loadList()
        await notices().hydrate()
        const retry = notices().loadList("resync")
        late.reject(limited(3))
        await old
        await vi.advanceTimersByTimeAsync(2999)
        expect(get).toHaveBeenCalledTimes(2)
        await vi.advanceTimersByTimeAsync(1)
        await retry
        expect(get).toHaveBeenCalledTimes(4)
        expect(notices().items[0].id).toBe("fresh")
        expect(notices().totalUnread).toBe(5)
      })

      it("cancels a delayed list read when the account changes", async () => {
        const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited(2)).mockResolvedValue(page("late"))
        await notices().loadList()
        const retry = notices().loadList("retry")
        login("u2")
        await vi.advanceTimersByTimeAsync(3000)
        await retry
        expect(get).toHaveBeenCalledTimes(1)
        expect(notices().items).toEqual([])
      })
    })

    it("supersedes a stale first read on reconnect but never replaces a navigation or history page", async () => {
      const stale = deferred()
      const older = deferred()
      const get = vi.spyOn(api, "get").mockReturnValueOnce(stale.promise as never)
        .mockResolvedValueOnce(page("caught-up", "AAA")).mockReturnValueOnce(older.promise as never)
      const initial = notices().loadList()
      await notices().loadList("resync")
      stale.resolve(page("stale"))
      await initial
      expect(notices().items[0].id).toBe("caught-up")
      const history = notices().loadList("older")
      await notices().loadList("resync")
      older.resolve(page("history"))
      await history
      await notices().loadList("resync")
      expect(notices().items[0].id).toBe("history")
      expect(get).toHaveBeenCalledTimes(3)
    })

    it("uses the opaque server cursor, keeps ties and returns to the latest page", async () => {
      const get = vi.spyOn(api, "get").mockResolvedValueOnce(page("a", "AAA"))
        .mockResolvedValueOnce(page("b", "BBB")).mockResolvedValueOnce(page("c"))
        .mockResolvedValueOnce(page("b", "BBB")).mockResolvedValueOnce(page("a", "AAA"))
      await notices().loadList()
      expect(notices().hasOlder).toBe(true)
      for (const id of ["b", "c"]) {
        await notices().loadList("older")
        expect(notices().items.map(n => n.id)).toEqual([id])
      }
      expect(notices().hasOlder).toBe(false)
      await notices().loadList("older")
      expect(get).toHaveBeenCalledTimes(3)
      expect(notices().ingest(payload({ id: "c" }))).toBe(false)
      expect(notices().ingest(payload({ id: "new" }))).toBe(true)
      expect(notices().items.map(n => n.id)).toEqual(["c"])
      expect(notices().totalUnread).toBe(1)
      await notices().loadList("newer")
      await notices().loadList("newer")
      expect(notices().hasNewer).toBe(false)
      expect(get.mock.calls.map(([, config]) => config?.params)).toEqual([
        undefined, { cursor: "AAA" }, { cursor: "BBB" }, { cursor: "AAA" }, undefined,
      ])
    })

    it("applies a seen replay read confirmation while returning from history", async () => {
      const latest = deferred()
      const get = vi.spyOn(api, "get").mockResolvedValueOnce(page("a", "AAA")).mockResolvedValueOnce(page("b"))
        .mockReturnValueOnce(latest.promise as never).mockResolvedValueOnce(summary(0))
      await notices().loadList()
      await notices().loadList("older")
      const request = notices().loadList("newer")
      const row = payload({ id: "live", occurredOnUtc: "2026-12-25T10:01:00Z" })
      expect(notices().ingest(row)).toBe(true)
      expect(notices().ingest({ ...row, isRead: true, isReplay: true })).toBe(false)
      expect(notices().items.map(n => n.id)).toEqual(["b"])
      latest.resolve(page("a"))
      await request
      expect(notices().items).toMatchObject([{ id: "live", isRead: true }, { id: "a" }])
      expect(notices().totalUnread).toBe(0)
      expect(get).toHaveBeenCalledTimes(4)
      expect(useToastStore.getState().addToast).toHaveBeenCalledOnce()
    })

    it("keeps history intact if a live event races a failed return to the newest page", async () => {
      const failed = deferred()
      const retry = deferred()
      vi.spyOn(api, "get").mockResolvedValueOnce(page("a", "AAA")).mockResolvedValueOnce(page("b"))
        .mockReturnValueOnce(failed.promise as never).mockReturnValueOnce(retry.promise as never)
      await notices().loadList()
      await notices().loadList("older")
      const request = notices().loadList("newer")
      const event = payload({ id: "event", occurredOnUtc: "2026-12-25T10:01:00Z" })
      notices().ingest(event)
      failed.reject(new Error("offline"))
      await request
      expect(notices().items.map(n => n.id)).toEqual(["b"])
      expect(notices().totalUnread).toBe(1)
      const request2 = notices().loadList("retry")
      notices().ingest(payload({ id: "second", occurredOnUtc: "2026-12-25T10:02:00Z" }))
      expect(notices().items.map(n => n.id)).toEqual(["b"])
      retry.resolve({ data: [event, ...page("a").data] })
      await request2
      expect(notices().items.map(n => n.id)).toEqual(["second", "event", "a"])
    })

    it("keeps the previous page after failure, retries the same cursor and ignores a late page on logout", async () => {
      const slow = deferred()
      const get = vi.spyOn(api, "get").mockResolvedValueOnce(page("a", "AAA"))
        .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(page("b", "BBB"))
        .mockReturnValueOnce(slow.promise as never)
      await notices().loadList()
      await notices().loadList("older")
      expect(notices().listStatus).toBe("error")
      expect(notices().items[0].id).toBe("a")
      await notices().loadList("retry")
      expect(notices().items[0].id).toBe("b")
      const pending = notices().loadList("older")
      await notices().loadList("older")
      expect(get.mock.calls.map(([, config]) => config?.params)).toEqual([
        undefined, { cursor: "AAA" }, { cursor: "AAA" }, { cursor: "BBB" },
      ])
      login("u2")
      slow.resolve(page("late", "CCC"))
      await pending
      expect(notices().items).toEqual([])
      expect(notices().hasOlder).toBe(false)
      expect(notices().hasNewer).toBe(false)
    })
  })

  describe("ingest", () => {
    it("bumps per-task + total, prepends, and toasts", () => {
      const toast = vi.spyOn(useToastStore.getState(), "addToast")
      useNotificationStore.getState().ingest(payload({ id: "a", type: "task.review" }))
      const s = useNotificationStore.getState()
      expect(s.totalUnread).toBe(1)
      expect(s.perTask[TASK]).toMatchObject({ count: 1, latestType: "task.review" })
      expect(s.perTask[TASK].groups).toEqual([{ type: "task.review", count: 1, latestOccurredOn: s.items[0].occurredOn }])
      expect(s.items[0].id).toBe("a")
      expect(toast).toHaveBeenCalledOnce()
    })

    it("dedupes a repeated id", () => {
      const p = payload({ id: "dup" })
      useNotificationStore.getState().ingest(p)
      useNotificationStore.getState().ingest(p)
      expect(useNotificationStore.getState().totalUnread).toBe(1)
    })

    it("ignores a missing id", () => {
      useNotificationStore.getState().ingest(payload({ id: "" }))
      expect(useNotificationStore.getState().totalUnread).toBe(0)
    })

    it("counts an empty-guid task toward the total but not per-task", () => {
      useNotificationStore.getState().ingest(payload({ id: "g", taskId: EMPTY_GUID }))
      const s = useNotificationStore.getState()
      expect(s.totalUnread).toBe(1)
      expect(Object.keys(s.perTask)).toHaveLength(0)
    })

    it("does not count or toast an already-read payload", () => {
      const toast = vi.spyOn(useToastStore.getState(), "addToast")
      useNotificationStore.getState().ingest(payload({ id: "r", isRead: true }))
      expect(useNotificationStore.getState().totalUnread).toBe(0)
      expect(toast).not.toHaveBeenCalled()
    })

    it("skips the toast when there is no title", () => {
      const toast = vi.spyOn(useToastStore.getState(), "addToast")
      useNotificationStore.getState().ingest(payload({ id: "nt", title: "" }))
      expect(toast).not.toHaveBeenCalled()
    })

    it("increments an existing per-task count", () => {
      notices().ingest(payload({ id: "x1", occurredOnUtc: "2026-12-25T10:01:00Z" }))
      notices().ingest(payload({ id: "x2", type: "subtask.added", occurredOnUtc: "2026-12-25T10:02:00Z" }))
      const tu = useNotificationStore.getState().perTask[TASK]
      expect(tu).toMatchObject({ count: 2, latestType: "subtask.added" })
      // Two distinct types → two groups; the newest (subtask.added) leads.
      expect(tu.groups.map((g) => g.type)).toEqual(["subtask.added", "comment.added"])
      expect(tu.groups.map((g) => g.count)).toEqual([1, 1])
    })

    it("increments the matching type-group and keeps it newest-first", () => {
      useNotificationStore.getState().ingest(payload({ id: "g1", type: "comment.added", occurredOnUtc: "2026-06-24T10:00:00Z" }))
      useNotificationStore.getState().ingest(payload({ id: "g2", type: "task.review", occurredOnUtc: "2026-06-24T11:00:00Z" }))
      useNotificationStore.getState().ingest(payload({ id: "g3", type: "comment.added", occurredOnUtc: "2026-06-24T12:00:00Z" }))
      const tu = useNotificationStore.getState().perTask[TASK]
      expect(tu.count).toBe(3)
      // comment.added now has the newest timestamp again → it leads; its count is 2.
      expect(tu.latestType).toBe("comment.added")
      expect(tu.groups.find((g) => g.type === "comment.added")!.count).toBe(2)
      expect(tu.groups[0].type).toBe("comment.added")
    })
  })

  describe("markTaskRead", () => {
    const capped = { data: { ...summary(1000).data, totalUnread: 1002, perTaskTruncated: true } }

    it("uses the legacy fallback only for a full breakdown with a higher total", async () => {
      vi.spyOn(api, "get")
        .mockResolvedValueOnce({ data: { ...summary(999).data, totalUnread: 1001 } })
        .mockResolvedValueOnce({ data: { ...summary(1000).data, totalUnread: 1001 } })
      const post = vi.spyOn(api, "post").mockResolvedValue(summary(1000))
      await notices().hydrate()
      await notices().markTaskRead(TASK2)
      expect(post).not.toHaveBeenCalled()
      await notices().hydrate()
      await notices().markTaskRead(TASK2)
      expect(post).toHaveBeenCalledOnce()
    })

    it("checks a missing task only once, without inventing counts, even when the branch opens behind the card", async () => {
      vi.spyOn(api, "get").mockResolvedValue(capped)
      const request = deferred()
      const post = vi.spyOn(api, "post").mockReturnValueOnce(request.promise as never).mockResolvedValue(summary(1000))
      await notices().hydrate()
      const first = notices().markTaskRead(TASK2)
      await notices().markTaskRead(TASK2)
      expect(post).toHaveBeenCalledExactlyOnceWith("/realtime/api/v1/notifications/read", { taskId: TASK2 }, expect.anything())
      expect(notices().totalUnread).toBe(1002)
      request.resolve({ data: { ...capped.data, totalUnread: 1001 } })
      await first
      await notices().markTaskRead(TASK2)
      expect(post).toHaveBeenCalledOnce()
      expect(notices().totalUnread).toBe(1001)
      expect(notices().perTask[TASK].count).toBe(1000)
      // Reconnecting may reveal new rows outside the cap, even on the same task.
      await notices().hydrate()
      await notices().markTaskRead(TASK2)
      expect(post).toHaveBeenCalledTimes(2)
      expect(notices().totalUnread).toBe(1000)
      await notices().markTaskRead(TASK2)
      expect(post).toHaveBeenCalledTimes(2)
    })

    it("does not mistake general notifications for omitted tasks", async () => {
      vi.spyOn(api, "get").mockResolvedValue({ data: { ...capped.data, perTaskTruncated: false } })
      const post = vi.spyOn(api, "post")
      await notices().hydrate()
      await notices().markTaskRead(TASK2)
      expect(post).not.toHaveBeenCalled()
    })

    it("retries an unconfirmed read and accepts a new live notification while the summary stays capped", async () => {
      vi.spyOn(api, "get").mockResolvedValue(capped)
      const post = vi.spyOn(api, "post").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(capped)
      await notices().hydrate()
      await notices().markTaskRead(TASK2)
      await notices().markTaskRead(TASK2)
      await notices().markTaskRead(TASK2)
      expect(post).toHaveBeenCalledTimes(2)
      notices().ingest(payload({ taskId: TASK2 }))
      await notices().markTaskRead(TASK2)
      expect(post).toHaveBeenCalledTimes(3)
      // The clear succeeds with no concurrent arrivals. The earlier task-specific
      // responses were capped, but the clear returns a fresh, empty summary.
      post.mockResolvedValueOnce({ data: { totalUnread: 0, perTask: [] } } as never)
      await notices().markAllRead()
      expect(notices().perTaskTruncated).toBe(false)
      await notices().markTaskRead(TASK2)
      expect(post).toHaveBeenCalledTimes(4)
    })

    it("optimistically clears a task (only its own items) and reconciles", async () => {
      useNotificationStore.setState({
        items: [
          { ...payload({ id: "i1", taskId: TASK }), occurredOn: "x" } as unknown as AppNotification,
          { ...payload({ id: "i2", taskId: TASK2 }), occurredOn: "x" } as unknown as AppNotification,
        ],
        perTask: { [TASK]: { count: 3, latestType: "comment.added", groups: [{ type: "comment.added", count: 3, latestOccurredOn: "x" }] } },
        totalUnread: 3,
      })
      const post = vi.spyOn(api, "post").mockResolvedValue({ data: { totalUnread: 0, perTask: [] } } as never)

      await useNotificationStore.getState().markTaskRead(TASK)

      expect(post).toHaveBeenCalledWith("/realtime/api/v1/notifications/read", { taskId: TASK }, expect.anything())
      expect(useNotificationStore.getState().totalUnread).toBe(0)
      expect(useNotificationStore.getState().perTask[TASK]).toBeUndefined()
    })

    it("no-ops for an empty guid or a task with no unread", async () => {
      const post = vi.spyOn(api, "post")
      await useNotificationStore.getState().markTaskRead(EMPTY_GUID)
      await useNotificationStore.getState().markTaskRead(TASK)
      expect(post).not.toHaveBeenCalled()
    })

    it("keeps the optimistic state when the request fails", async () => {
      useNotificationStore.setState({ perTask: { [TASK]: { count: 1, latestType: "comment.added", groups: [{ type: "comment.added", count: 1, latestOccurredOn: "x" }] } }, totalUnread: 1 })
      vi.spyOn(api, "post").mockRejectedValue(new Error("offline"))
      await useNotificationStore.getState().markTaskRead(TASK)
      expect(useNotificationStore.getState().totalUnread).toBe(0)
    })
  })

  describe("markRead", () => {
    it("marks specific ids and decrements the right task", async () => {
      useNotificationStore.setState({
        items: [
          { ...payload({ id: "m1", taskId: TASK }), occurredOn: "x", isRead: false } as AppNotification,
          { ...payload({ id: "m2", taskId: TASK2 }), occurredOn: "x", isRead: false } as AppNotification,
        ],
        perTask: {
          [TASK]: { count: 1, latestType: "comment.added", groups: [{ type: "comment.added", count: 1, latestOccurredOn: "x" }] },
          [TASK2]: { count: 2, latestType: "comment.added", groups: [{ type: "comment.added", count: 2, latestOccurredOn: "x" }] },
        },
        totalUnread: 3,
      })
      vi.spyOn(api, "post").mockResolvedValue({ data: { totalUnread: 2, perTask: [{ taskId: TASK2, count: 2, latestType: "comment.added" }] } } as never)

      await useNotificationStore.getState().markRead(["m1"])

      const s = useNotificationStore.getState()
      expect(s.perTask[TASK2]).toMatchObject({ count: 2, latestType: "comment.added" })
      expect(s.items.find((i) => i.id === "m1")?.isRead).toBe(true)
    })

    it("decrements a multi-unread task without deleting it, and ignores already-read ids", async () => {
      useNotificationStore.setState({
        items: [
          { ...payload({ id: "u1", taskId: TASK }), occurredOn: "x", isRead: false } as unknown as AppNotification,
          { ...payload({ id: "u2", taskId: TASK }), occurredOn: "x", isRead: true } as unknown as AppNotification,
        ],
        perTask: { [TASK]: { count: 2, latestType: "comment.added", groups: [{ type: "comment.added", count: 2, latestOccurredOn: "x" }] } },
        totalUnread: 2,
      })
      vi.spyOn(api, "post").mockResolvedValue({
        data: { totalUnread: 1, perTask: [{ taskId: TASK, count: 1, latestType: "comment.added" }] },
      } as never)

      // u2 is already read (ignored); u1 drops TASK's count 2 → 1 (the no-delete branch).
      await useNotificationStore.getState().markRead(["u1", "u2"])

      expect(useNotificationStore.getState().perTask[TASK]).toMatchObject({ count: 1, latestType: "comment.added" })
    })

    it("no-ops on an empty id list", async () => {
      const post = vi.spyOn(api, "post")
      await useNotificationStore.getState().markRead([])
      expect(post).not.toHaveBeenCalled()
    })
  })

  describe("markAllRead", () => {
    it("keeps two distinct delayed deliveries counted once even across a summary refresh", async () => {
      const get = vi.spyOn(api, "get").mockResolvedValue(summary(2))
      vi.spyOn(api, "post").mockResolvedValue(summary(2))
      notices().ingest(payload({ id: "before" }))
      await notices().markAllRead()
      for (const id of ["first", "second"]) {
        notices().ingest(payload({ id, type: "task.review" }))
        expect(notices().totalUnread).toBe(2)
        expect(notices().perTask[TASK].count).toBe(2)
        await Promise.resolve()
      }
      notices().ingest(payload({ id: "new", type: "task.review" }))
      expect(notices().totalUnread).toBe(3)
      expect(get.mock.calls.length).toBeLessThanOrEqual(2)
    })

    it("counts unrelated live messages normally and bounds recovery when the summary is offline", async () => {
      vi.spyOn(api, "post").mockResolvedValue(summary(1))
      const get = vi.spyOn(api, "get").mockRejectedValue(new Error("offline"))
      notices().ingest(payload({ id: "before" }))
      await notices().markAllRead()
      notices().ingest(payload({ id: "other", taskId: TASK2 }))
      expect(notices().totalUnread).toBe(2)
      expect(get).not.toHaveBeenCalled()
      notices().ingest(payload({ id: "late", type: "task.review" }))
      await Promise.resolve()
      expect(notices().totalUnread).toBe(2)
      notices().ingest(payload({ id: "next", type: "task.review" }))
      expect(notices().totalUnread).toBe(3)
      expect(get).toHaveBeenCalledOnce()
    })

    it("respects a truncated response if new arrivals refill the unread window during mark all", async () => {
      const post = vi.spyOn(api, "post").mockResolvedValue({
        data: { ...summary(1000).data, totalUnread: 1002, perTaskTruncated: true },
      } as never)
      notices().ingest(payload({ id: "before" }))
      await notices().markAllRead()
      expect(notices().totalUnread).toBe(1002)
      expect(notices().perTaskTruncated).toBe(true)
      await notices().markTaskRead(TASK2)
      await notices().markTaskRead(TASK2)
      expect(post).toHaveBeenCalledTimes(2)
      expect(post).toHaveBeenLastCalledWith("/realtime/api/v1/notifications/read", { taskId: TASK2 }, expect.anything())
    })

    it("does not count the same delivery twice when the push follows the clear response", async () => {
      const fresh = deferred()
      vi.spyOn(api, "post").mockResolvedValue(summary(1))
      const get = vi.spyOn(api, "get").mockReturnValueOnce(fresh.promise as never)
      notices().ingest(payload({ id: "before" }))
      await notices().markAllRead()
      const late = payload({ id: "late", type: "task.review" })
      expect(notices().ingest(late)).toBe(true)
      expect(notices().ingest(late)).toBe(false)
      expect(notices().totalUnread).toBe(1)
      expect(notices().perTask[TASK].count).toBe(1)
      expect(get).toHaveBeenCalledOnce()
      fresh.resolve(summary(1))
      await fresh.promise
      notices().ingest(payload({ id: "next", type: "task.review" }))
      expect(notices().totalUnread).toBe(2)
      expect(get).toHaveBeenCalledOnce()
    })

    it("keeps a delivery counted by the server between the update and the summary", async () => {
      const request = deferred()
      vi.spyOn(api, "post").mockReturnValueOnce(request.promise as never)
      const get = vi.spyOn(api, "get").mockRejectedValue(new Error("unnecessary refresh"))
      notices().ingest(payload({ id: "before", taskId: TASK2 }))
      const pending = notices().markAllRead()
      expect(notices().totalUnread).toBe(0)
      request.resolve(summary(1))
      await pending
      expect(notices().totalUnread).toBe(1)
      expect(notices().perTask[TASK]).toMatchObject({ count: 1, latestType: "task.review" })
      expect(notices().perTask[TASK2]).toBeUndefined()
      expect(notices().items[0].isRead).toBe(true)
      expect(get).not.toHaveBeenCalled()
    })

    it("reconciles once if a push beats the acknowledgement of mark all", async () => {
      const request = deferred()
      vi.spyOn(api, "post").mockReturnValueOnce(request.promise as never)
      const get = vi.spyOn(api, "get").mockResolvedValue(summary(1))
      notices().ingest(payload({ id: "old", taskId: TASK2 }))
      const pending = notices().markAllRead()
      notices().ingest(payload({ id: "new", type: "task.review" }))
      request.resolve({ data: { totalUnread: 0, perTask: [] } })
      await pending
      expect(notices().totalUnread).toBe(1)
      expect(notices().perTask[TASK].count).toBe(1)
      expect(notices().items.find(n => n.id === "new")?.isRead).toBe(false)
      expect(get).toHaveBeenCalledTimes(1)
    })

    it("clears everything and posts all:true", async () => {
      useNotificationStore.setState({ perTask: { [TASK]: { count: 2, latestType: "comment.added", groups: [{ type: "comment.added", count: 2, latestOccurredOn: "x" }] } }, totalUnread: 2 })
      const post = vi.spyOn(api, "post").mockResolvedValue({ data: {} } as never)
      await useNotificationStore.getState().markAllRead()
      expect(post).toHaveBeenCalledWith("/realtime/api/v1/notifications/read", { all: true }, expect.anything())
      expect(useNotificationStore.getState().totalUnread).toBe(0)
    })

    it("no-ops when nothing is unread", async () => {
      const post = vi.spyOn(api, "post")
      await useNotificationStore.getState().markAllRead()
      expect(post).not.toHaveBeenCalled()
    })

    it("keeps cleared state even if the request fails", async () => {
      useNotificationStore.setState({ totalUnread: 1 })
      vi.spyOn(api, "post").mockRejectedValue(new Error("offline"))
      await useNotificationStore.getState().markAllRead()
      expect(useNotificationStore.getState().totalUnread).toBe(0)
    })
  })

  describe("useTaskUnread", () => {
    it("returns the per-task entry, or undefined without a task", () => {
      useNotificationStore.setState({ perTask: { [TASK]: { count: 1, latestType: "comment.added", groups: [{ type: "comment.added", count: 1, latestOccurredOn: "x" }] } } })
      expect(renderHook(() => useTaskUnread(TASK)).result.current).toMatchObject({ count: 1, latestType: "comment.added" })
      expect(renderHook(() => useTaskUnread(null)).result.current).toBeUndefined()
    })
  })

  it("reset clears the store", () => {
    useNotificationStore.setState({ totalUnread: 5, perTask: { [TASK]: { count: 5, latestType: "x", groups: [{ type: "x", count: 5, latestOccurredOn: "x" }] } } })
    useNotificationStore.getState().reset()
    expect(useNotificationStore.getState().totalUnread).toBe(0)
    expect(useNotificationStore.getState().items).toHaveLength(0)
  })
})
