import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api } from "@/lib/api"
import { realtime } from "@/lib/realtime/client"
import { useNotificationsLifecycle } from "@/lib/realtime/hooks"
import { useAuthStore } from "@/store/auth"
import { useNotificationStore } from "@/store/notifications"

const onResync = vi.hoisted(() => vi.fn<(handler: () => void) => () => void>())
vi.mock("@/lib/realtime/client", () => ({
  realtime: { on: () => () => {}, onResync, get isConnected() { return true } },
}))

describe("notification summary on foreground return", () => {
  const summary = (totalUnread: number) => ({ data: { totalUnread, perTask: [] } })
  const focus = () => window.dispatchEvent(new Event("focus"))
  const visibilityChange = () => document.dispatchEvent(new Event("visibilitychange"))
  const reconnect = () => onResync.mock.calls[0][0]()
  const settle = () => vi.advanceTimersByTimeAsync(0)

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
    onResync.mockReturnValue(() => {})
    useAuthStore.getState().setAuth({ userId: "u1", accessToken: "fixture" })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    act(() => useAuthStore.getState().clearAuth(true))
    vi.useRealTimers()
  })

  it.each(["visibility", "reconnect"])("joins a pending %s read on focus and refreshes on the next visit", async source => {
    const pending = Promise.withResolvers<ReturnType<typeof summary>>()
    const get = vi.spyOn(api, "get").mockResolvedValueOnce(summary(1))
      .mockReturnValueOnce(pending.promise).mockResolvedValue(summary(5))
    renderHook(() => useNotificationsLifecycle())
    await settle()
    if (source === "reconnect") reconnect()
    visibilityChange()
    focus()
    focus()
    pending.resolve(summary(3))
    await settle()
    expect(get).toHaveBeenCalledTimes(2)
    expect(useNotificationStore.getState().totalUnread).toBe(3)

    focus()
    await settle()
    expect(get).toHaveBeenCalledTimes(3)
    expect(useNotificationStore.getState().totalUnread).toBe(5)
  })

  it("joins the scheduled read even when focus lands on the Retry-After boundary", async () => {
    const pending = Promise.withResolvers<ReturnType<typeof summary>>()
    const get = vi.spyOn(api, "get")
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 429, headers: { "retry-after": "2" } } })
      .mockReturnValueOnce(pending.promise).mockResolvedValue(summary(7))
    renderHook(() => useNotificationsLifecycle())
    await vi.advanceTimersByTimeAsync(1999)
    focus()
    expect(get).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(get).toHaveBeenCalledTimes(2)
    focus()
    pending.resolve(summary(4))
    await settle()
    expect(get).toHaveBeenCalledTimes(2)
    expect(useNotificationStore.getState().totalUnread).toBe(4)
  })

  it.each(["hidden", "blurred"])("refreshes a pending summary started while %s before the tab returned", async reason => {
    const pending = Promise.withResolvers<ReturnType<typeof summary>>()
    const get = vi.spyOn(api, "get").mockResolvedValueOnce(summary(1))
      .mockReturnValueOnce(pending.promise).mockResolvedValue(summary(0))
    renderHook(() => useNotificationsLifecycle())
    await settle()
    const visibility = vi.spyOn(document, "visibilityState", "get")
    if (reason === "hidden") {
      visibility.mockReturnValue("hidden")
      visibilityChange()
    } else {
      window.dispatchEvent(new Event("blur"))
    }
    reconnect()
    expect(get).toHaveBeenCalledTimes(2)
    // The other tab has marked the last notification as read since this snapshot.
    if (reason === "hidden") {
      visibility.mockReturnValue("visible")
      visibilityChange()
    }
    focus()
    focus()
    pending.resolve(summary(1))
    await settle()
    expect(get).toHaveBeenCalledTimes(3)
    expect(useNotificationStore.getState().totalUnread).toBe(0)
  })

  it("reconciles a live delivery even when focus has joined a pending read", async () => {
    const pending = Promise.withResolvers<ReturnType<typeof summary>>()
    const fresh = Promise.withResolvers<ReturnType<typeof summary>>()
    const get = vi.spyOn(api, "get").mockReturnValueOnce(pending.promise).mockReturnValue(fresh.promise)
    renderHook(() => useNotificationsLifecycle())
    focus()
    useNotificationStore.getState().ingest({
      id: "n1", userId: "u1", taskId: "t1", actorId: "actor", type: "comment.added",
      title: "New message", message: "Hello", occurredOnUtc: new Date().toISOString(), isRead: false,
    })
    pending.resolve(summary(0))
    await settle()
    expect(get).toHaveBeenCalledTimes(2)
    expect(useNotificationStore.getState().totalUnread).toBe(1)
    fresh.resolve(summary(2))
    await settle()
    expect(useNotificationStore.getState().totalUnread).toBe(2)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("shares the foreground read with the disconnected poll and keeps the next poll and reconnect", async () => {
    const connected = vi.spyOn(realtime, "isConnected", "get").mockReturnValue(false)
    const pending = Promise.withResolvers<ReturnType<typeof summary>>()
    const get = vi.spyOn(api, "get").mockResolvedValueOnce(summary(1))
      .mockReturnValueOnce(pending.promise).mockResolvedValueOnce(summary(5)).mockResolvedValue(summary(6))
    renderHook(() => useNotificationsLifecycle())

    await vi.advanceTimersByTimeAsync(19_990)
    focus()
    await vi.advanceTimersByTimeAsync(10)
    pending.resolve(summary(3))
    await settle()
    expect(get).toHaveBeenCalledTimes(2)
    expect(useNotificationStore.getState().totalUnread).toBe(3)

    await vi.advanceTimersByTimeAsync(20_000)
    expect(get).toHaveBeenCalledTimes(3)
    expect(useNotificationStore.getState().totalUnread).toBe(5)
    connected.mockReturnValue(true)
    reconnect()
    await settle()
    expect(get).toHaveBeenCalledTimes(4)
    expect(useNotificationStore.getState().totalUnread).toBe(6)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(get).toHaveBeenCalledTimes(4)
  })

  it("respects the summary cooldown when the disconnected poll joins a limited request", async () => {
    vi.spyOn(realtime, "isConnected", "get").mockReturnValue(false)
    const pending = Promise.withResolvers<ReturnType<typeof summary>>()
    const refusal = { isAxiosError: true, response: { status: 429, headers: { "retry-after": "25" } } }
    const get = vi.spyOn(api, "get").mockResolvedValueOnce(summary(1))
      .mockReturnValueOnce(pending.promise).mockRejectedValueOnce(refusal).mockResolvedValue(summary(5))
    renderHook(() => useNotificationsLifecycle())

    await vi.advanceTimersByTimeAsync(19_990)
    focus()
    await vi.advanceTimersByTimeAsync(10)
    pending.reject(refusal)
    await settle()
    await vi.advanceTimersByTimeAsync(24_999)
    expect(get).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(get).toHaveBeenCalledTimes(3)
    // The second 429 holds the next tick at 60 s and does not schedule another automatic retry.
    await vi.advanceTimersByTimeAsync(25_000)
    expect(get).toHaveBeenCalledTimes(3)
    expect(useNotificationStore.getState().totalUnread).toBe(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(get).toHaveBeenCalledTimes(4)
    expect(useNotificationStore.getState().totalUnread).toBe(5)
  })

  it.each(["failure", "reconnect", "hidden tab"])("still reconciles after %s during an older read", async reason => {
    const pending = Promise.withResolvers<ReturnType<typeof summary>>()
    const get = vi.spyOn(api, "get").mockReturnValueOnce(pending.promise).mockResolvedValue(summary(6))
    renderHook(() => useNotificationsLifecycle())
    if (reason === "reconnect") reconnect()
    if (reason === "hidden tab") {
      const visibility = vi.spyOn(document, "visibilityState", "get")
      visibility.mockReturnValue("hidden")
      visibilityChange()
      visibility.mockReturnValue("visible")
      visibilityChange()
    }
    focus()
    expect(get).toHaveBeenCalledTimes(1)
    if (reason === "failure") pending.reject(new Error("offline"))
    else pending.resolve(summary(2))
    await settle()
    expect(get).toHaveBeenCalledTimes(2)
    expect(useNotificationStore.getState().totalUnread).toBe(6)
  })
})
