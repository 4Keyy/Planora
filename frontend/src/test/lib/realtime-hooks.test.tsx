import { act, cleanup, renderHook } from "@testing-library/react"
import { StrictMode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAuthStore } from "@/store/auth"
import {
  useRealtimeLifecycle,
  useFeedSync,
  useRealtimeResync,
  FEED_RESYNC_POLL_MS,
  useBranchRoom,
  useTyping,
} from "@/lib/realtime/hooks"

// ── Mock the singleton realtime client ──────────────────────────────────────
// `on` records handlers per event so tests can emit server events synchronously.
const rt = vi.hoisted(() => {
  const handlers: Record<string, Set<(p: unknown) => void>> = {}
  const resync = new Set<() => void>()
  return {
    resync,
    isConnected: false,
    onResync: vi.fn((cb: () => void) => {
      resync.add(cb)
      return () => {
        resync.delete(cb)
      }
    }),
    handlers,
    on: vi.fn((event: string, cb: (p: unknown) => void) => {
      ;(handlers[event] ??= new Set()).add(cb)
      return () => handlers[event]?.delete(cb)
    }),
    start: vi.fn(() => Promise.resolve()),
    stop: vi.fn(() => Promise.resolve()),
    joinTask: vi.fn(() => Promise.resolve()),
    leaveTask: vi.fn(() => Promise.resolve()),
    startTyping: vi.fn(() => Promise.resolve()),
    stopTyping: vi.fn(() => Promise.resolve()),
    emit(event: string, payload: unknown) {
      handlers[event]?.forEach((cb) => cb(payload))
    },
  }
})

vi.mock("@/lib/realtime/client", () => ({ realtime: rt }))

beforeEach(() => {
  vi.clearAllMocks()
  for (const key of Object.keys(rt.handlers)) delete rt.handlers[key]
  rt.resync.clear()
  rt.isConnected = false
})

afterEach(() => {
  vi.useRealTimers()
})

describe("useRealtimeLifecycle", () => {
  it("starts the connection while authenticated with a token", () => {
    useAuthStore.setState({ isAuthenticated: true, accessToken: "tok" })
    renderHook(() => useRealtimeLifecycle())
    expect(rt.start).toHaveBeenCalled()
    expect(rt.stop).not.toHaveBeenCalled()
  })

  it("stops the connection when not authenticated", () => {
    useAuthStore.setState({ isAuthenticated: false, accessToken: undefined })
    renderHook(() => useRealtimeLifecycle())
    expect(rt.stop).toHaveBeenCalled()
    expect(rt.start).not.toHaveBeenCalled()
  })
})

describe("useFeedSync", () => {
  it("invokes the latest handler on TaskFeedChanged and unsubscribes on unmount", () => {
    const handler = vi.fn()
    const { unmount } = renderHook(() => useFeedSync(handler))

    act(() => rt.emit("TaskFeedChanged", { action: "task.updated", taskId: "t1", actorId: "u2", timestamp: "" }))
    expect(handler).toHaveBeenCalledTimes(1)

    unmount()
    act(() => rt.emit("TaskFeedChanged", { action: "task.updated", taskId: "t1", actorId: "u2", timestamp: "" }))
    expect(handler).toHaveBeenCalledTimes(1)
  })
})

describe("useBranchRoom", () => {
  // A branch is only ever opened from inside an authenticated session, so the happy
  // path has to seed one. This test did not, and still passed — which is how the hook
  // came to be the one realtime entry point with no auth check at all.
  beforeEach(() => {
    useAuthStore.setState({ isAuthenticated: true, accessToken: "tok" })
  })
  afterEach(() => {
    // Unsubscribe the room before resetting auth for the next test.
    cleanup()
    useAuthStore.setState({ isAuthenticated: false, accessToken: undefined })
  })

  it("does not join or decrement a room when unmounted before connection", async () => {
    const start = Promise.withResolvers<void>()
    rt.start.mockReturnValueOnce(start.promise)
    const room = renderHook(() => useBranchRoom("A", vi.fn()))
    room.unmount()
    await act(async () => start.resolve())
    expect(rt.joinTask).not.toHaveBeenCalled()
    expect(rt.leaveTask).not.toHaveBeenCalled()
  })

  it("only joins the latest branch after switching during startup", async () => {
    const start = Promise.withResolvers<void>()
    rt.start.mockReturnValueOnce(start.promise).mockReturnValueOnce(start.promise)
    const room = renderHook((id: string) => useBranchRoom(id, vi.fn()), { initialProps: "A" })
    room.rerender("B")
    await act(async () => start.resolve())
    expect(rt.joinTask.mock.calls).toEqual([["B"]])
    room.unmount()
    expect(rt.leaveTask.mock.calls).toEqual([["B"]])
  })

  it("balances each mounted subscriber in StrictMode", async () => {
    const first = renderHook(() => useBranchRoom("A", vi.fn()), { wrapper: StrictMode })
    const second = renderHook(() => useBranchRoom("A", vi.fn()), { wrapper: StrictMode })
    await act(async () => { await Promise.resolve() })
    expect(rt.joinTask).toHaveBeenCalledTimes(2)
    expect(rt.leaveTask).not.toHaveBeenCalled()
    first.unmount()
    expect(rt.leaveTask).toHaveBeenCalledTimes(1)
    second.unmount()
    expect(rt.leaveTask).toHaveBeenCalledTimes(2)
  })

  it("joins the room, forwards only matching-task events, and leaves on unmount", async () => {
    const handler = vi.fn()
    const { unmount } = renderHook(() => useBranchRoom("task-1", handler))

    await act(async () => { await Promise.resolve() })
    expect(rt.start).toHaveBeenCalled()
    expect(rt.joinTask).toHaveBeenCalledWith("task-1")

    act(() => rt.emit("BranchChanged", { taskId: "task-1", entityId: "c1", actorId: "u2", action: "comment.added", timestamp: "" }))
    expect(handler).toHaveBeenCalledTimes(1)

    // Event for a different task is ignored.
    act(() => rt.emit("BranchChanged", { taskId: "other", entityId: "c2", actorId: "u2", action: "comment.added", timestamp: "" }))
    expect(handler).toHaveBeenCalledTimes(1)

    unmount()
    expect(rt.leaveTask).toHaveBeenCalledWith("task-1")
  })

  it("is a no-op without a task id", () => {
    renderHook(() => useBranchRoom(null, vi.fn()))
    expect(rt.joinTask).not.toHaveBeenCalled()
  })

  // ── The forever-retry regression ──────────────────────────────────────────
  //
  // This hook starts the connection itself rather than waiting for
  // useRealtimeLifecycle, which made it the only realtime entry point that never
  // checked for a session. With no token, accessTokenFactory returns "", the
  // handshake fails, and the client's own backoff retries at 2s/5s/10s/30s FOREVER,
  // logging a warning each round. Invisible on a guarded route; a permanent
  // background loop on a public one.

  it("does not touch the socket without an authenticated session", async () => {
    useAuthStore.setState({ isAuthenticated: false, accessToken: undefined })

    renderHook(() => useBranchRoom("task-1", vi.fn()))
    await act(async () => { await Promise.resolve() })

    expect(rt.start).not.toHaveBeenCalled()
    expect(rt.joinTask).not.toHaveBeenCalled()
  })

  it("does not touch the socket when authenticated but tokenless", async () => {
    // The window between hydration and a completed silent refresh.
    useAuthStore.setState({ isAuthenticated: true, accessToken: undefined })

    renderHook(() => useBranchRoom("task-1", vi.fn()))
    await act(async () => { await Promise.resolve() })

    expect(rt.start).not.toHaveBeenCalled()
  })

  it("connects once the session arrives", async () => {
    useAuthStore.setState({ isAuthenticated: false, accessToken: undefined })
    const { rerender } = renderHook(() => useBranchRoom("task-1", vi.fn()))
    await act(async () => { await Promise.resolve() })
    expect(rt.start).not.toHaveBeenCalled()

    await act(async () => {
      useAuthStore.setState({ isAuthenticated: true, accessToken: "tok" })
    })
    rerender()
    await act(async () => { await Promise.resolve() })

    expect(rt.start).toHaveBeenCalled()
    expect(rt.joinTask).toHaveBeenCalledWith("task-1")
  })
})

describe("useTyping", () => {
  it("tracks others' typing, drops them on stop, and expires stale indicators", () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useTyping("task-1", true))

    act(() => rt.emit("UserTyping", { taskId: "task-1", userId: "u2", name: "Ada Lovelace" }))
    expect(result.current.typingNames).toEqual(["Ada Lovelace"])

    // Event for another room is ignored.
    act(() => rt.emit("UserTyping", { taskId: "other", userId: "u9", name: "Nope" }))
    expect(result.current.typingNames).toEqual(["Ada Lovelace"])

    act(() => rt.emit("UserStoppedTyping", { taskId: "task-1", userId: "u2" }))
    expect(result.current.typingNames).toEqual([])

    // A typing signal with no name falls back to "Someone", and a missed stop self-expires via TTL.
    act(() => rt.emit("UserTyping", { taskId: "task-1", userId: "u3" }))
    expect(result.current.typingNames).toEqual(["Someone"])
    act(() => vi.advanceTimersByTime(7_000))
    expect(result.current.typingNames).toEqual([])
  })

  it("throttles StartTyping and schedules a StopTyping after idle", () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useTyping("task-1", true))

    act(() => result.current.notifyTyping())
    act(() => result.current.notifyTyping())
    // Throttled: only one StartTyping despite two keystrokes.
    expect(rt.startTyping).toHaveBeenCalledTimes(1)

    act(() => vi.advanceTimersByTime(3_500))
    expect(rt.stopTyping).toHaveBeenCalledWith("task-1")
  })

  it("does nothing when disabled", () => {
    const { result } = renderHook(() => useTyping("task-1", false))
    act(() => result.current.notifyTyping())
    expect(rt.startTyping).not.toHaveBeenCalled()
    expect(result.current.typingNames).toEqual([])
  })

  it("stops typing on unmount while active", () => {
    const { unmount } = renderHook(() => useTyping("task-1", true))
    unmount()
    expect(rt.stopTyping).toHaveBeenCalledWith("task-1")
  })
})

describe("useRealtimeResync", () => {
  it("reads again when the socket comes back after missing events", () => {
    const onResync = vi.fn()
    renderHook(() => useRealtimeResync(onResync))
    rt.resync.forEach((cb) => cb())
    expect(onResync).toHaveBeenCalledTimes(1)
  })

  it("reads every 30 s while the socket is down, and not while it is up", () => {
    vi.useFakeTimers()
    const onResync = vi.fn()
    renderHook(() => useRealtimeResync(onResync))

    act(() => { vi.advanceTimersByTime(FEED_RESYNC_POLL_MS) })
    expect(onResync).toHaveBeenCalledTimes(1)

    rt.isConnected = true
    act(() => { vi.advanceTimersByTime(FEED_RESYNC_POLL_MS * 3) })
    expect(onResync).toHaveBeenCalledTimes(1)
  })

  it("does not poll a hidden tab", () => {
    vi.useFakeTimers()
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    try {
      const onResync = vi.fn()
      renderHook(() => useRealtimeResync(onResync))
      act(() => { vi.advanceTimersByTime(FEED_RESYNC_POLL_MS * 2) })
      expect(onResync).not.toHaveBeenCalled()
    } finally {
      visibility.mockRestore()
    }
  })

  it("stops listening and polling on unmount", () => {
    vi.useFakeTimers()
    const onResync = vi.fn()
    const { unmount } = renderHook(() => useRealtimeResync(onResync))
    unmount()

    rt.resync.forEach((cb) => cb())
    act(() => { vi.advanceTimersByTime(FEED_RESYNC_POLL_MS * 2) })
    expect(onResync).not.toHaveBeenCalled()
    expect(rt.resync.size).toBe(0)
  })
})
