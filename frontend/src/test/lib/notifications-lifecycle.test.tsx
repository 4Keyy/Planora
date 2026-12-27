import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"

const { onMock, notifySystem, onResync, offResync } = vi.hoisted(() => ({
  onMock: vi.fn((_event: string, _cb: (p: unknown) => void): (() => void) => () => {}),
  notifySystem: vi.fn(),
  onResync: vi.fn<(_cb: () => void) => () => void>(),
  offResync: vi.fn(),
}))
vi.mock("@/lib/realtime/client", () => ({
  realtime: { on: onMock, onResync, isConnected: true, start: vi.fn(), stop: vi.fn() },
}))
vi.mock("@/lib/notifications/web-notifications", () => ({ notifySystem }))

import { useNotificationsLifecycle } from "@/lib/realtime/hooks"
import { useAuthStore } from "@/store/auth"
import { useNotificationStore } from "@/store/notifications"
import { useToastStore } from "@/store/toast"

const login = (userId: string) => useAuthStore.getState().setAuth({ userId, accessToken: "fixture" })
const push = { id: "a", type: "task.review", userId: "u1", taskId: "t1", title: "Ready", message: "All done" }

function receiveHandler(): (p: unknown) => void {
  const call = onMock.mock.calls.filter((c) => c[0] === "ReceiveNotification").at(-1) as
    | [string, (p: unknown) => void]
    | undefined
  if (!call) throw new Error("ReceiveNotification was not subscribed")
  return call[1]
}

describe("useNotificationsLifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    onResync.mockReturnValue(offResync)
    login("u1")
    useNotificationStore.getState().reset()
    vi.spyOn(useNotificationStore.getState(), "hydrate").mockResolvedValue()
    vi.spyOn(useNotificationStore.getState(), "ingest")
    vi.spyOn(useNotificationStore.getState(), "reset")
    vi.spyOn(useToastStore.getState(), "addToast").mockReturnValue("toast")
  })
  afterEach(() => {
    vi.restoreAllMocks()
    act(() => useAuthStore.getState().clearAuth(true))
  })

  it("hydrates and subscribes while authenticated", () => {
    useAuthStore.setState({ isAuthenticated: true })
    renderHook(() => useNotificationsLifecycle())
    expect(useNotificationStore.getState().hydrate).toHaveBeenCalled()
    expect(onMock).toHaveBeenCalledWith("ReceiveNotification", expect.any(Function))
  })

  it("hydrates once when a refresh changes subject and ignores the previous resync", () => {
    renderHook(() => useNotificationsLifecycle())
    const previousResync = onResync.mock.calls[0][0]
    const accessToken = `x.${btoa(JSON.stringify({ sub: "u2" }))}.x`
    act(() => useAuthStore.getState().applyRefresh({ accessToken }))
    previousResync()
    expect(onResync).toHaveBeenCalledTimes(2)
    expect(useNotificationStore.getState().hydrate).toHaveBeenCalledTimes(2)
    receiveHandler()(push)
    expect(notifySystem).not.toHaveBeenCalled()
  })

  it("ingests a push and raises an OS notification for system kinds", () => {
    useAuthStore.setState({ isAuthenticated: true })
    renderHook(() => useNotificationsLifecycle())
    receiveHandler()(push)
    expect(useNotificationStore.getState().ingest).toHaveBeenCalled()
    expect(notifySystem).toHaveBeenCalledWith({ title: "Ready", body: "All done", taskId: "t1" })
  })

  it("does not OS-notify for non-system kinds", () => {
    useAuthStore.setState({ isAuthenticated: true })
    renderHook(() => useNotificationsLifecycle())
    receiveHandler()({ ...push, type: "comment.added" })
    expect(useNotificationStore.getState().ingest).toHaveBeenCalled()
    expect(notifySystem).not.toHaveBeenCalled()
  })

  it("applies a seen replay read confirmation without another native alert", () => {
    renderHook(() => useNotificationsLifecycle())
    const receive = receiveHandler()
    receive(push)
    receive({ ...push, isReplay: true, isRead: true })
    receive({ ...push, isReplay: true, isRead: true })
    expect(useNotificationStore.getState().items).toMatchObject([{ id: push.id, isRead: true }])
    expect(useNotificationStore.getState().hydrate).toHaveBeenCalledTimes(2)
    expect(useToastStore.getState().addToast).toHaveBeenCalledOnce()
    expect(notifySystem).toHaveBeenCalledOnce()
  })

  it("skips a duplicate push entirely", () => {
    useAuthStore.setState({ isAuthenticated: true })
    useNotificationStore.setState({ seen: new Set<string>(["dup"]) })
    renderHook(() => useNotificationsLifecycle())
    receiveHandler()({ ...push, id: "dup" })
    expect(useNotificationStore.getState().ingest).not.toHaveBeenCalled()
    expect(notifySystem).not.toHaveBeenCalled()
  })

  it("filters foreign, missing, read and duplicate events before notifying", () => {
    renderHook(() => useNotificationsLifecycle())
    const receive = receiveHandler()
    receive({ ...push, userId: "u2" })
    receive({ ...push, userId: undefined })
    receive({ ...push, id: "" })
    expect(useNotificationStore.getState().seen.size).toBe(0)
    receive({ ...push, id: "read", isRead: true })
    expect(notifySystem).not.toHaveBeenCalled()
    receive(push)
    receive(push)
    expect(useToastStore.getState().addToast).toHaveBeenCalledTimes(1)
    expect(notifySystem).toHaveBeenCalledTimes(1)
  })

  it.each(["switch", "same login", "logout/login"])("rebinds after %s and drops the old callback", boundary => {
    renderHook(() => useNotificationsLifecycle())
    const old = receiveHandler()
    old(push)
    const id = boundary === "switch" ? "u2" : "u1"
    act(() => {
      if (boundary === "logout/login") useAuthStore.getState().clearAuth(true)
      login(id)
      old({ ...push, userId: id, id: "between" })
    })
    old({ ...push, userId: id, id: "late" })
    expect(useNotificationStore.getState().totalUnread).toBe(0)
    expect(useNotificationStore.getState().hydrate).toHaveBeenCalledTimes(2)
    expect(notifySystem).toHaveBeenCalledTimes(1)
    receiveHandler()({ ...push, userId: id })
    expect(useNotificationStore.getState().totalUnread).toBe(1)
    expect(notifySystem).toHaveBeenCalledTimes(2)
  })

  it("resyncs without focus, keeps listeners on refresh and detaches on cleanup", () => {
    const { unmount } = renderHook(() => useNotificationsLifecycle())
    const receive = receiveHandler()
    act(() => useAuthStore.getState().applyRefresh({ accessToken: "renewed" }))
    expect(onMock).toHaveBeenCalledTimes(1)
    expect(onResync).toHaveBeenCalledTimes(1)
    const resync = onResync.mock.calls[0][0]
    resync()
    expect(useNotificationStore.getState().hydrate).toHaveBeenCalledTimes(2)
    unmount()
    expect(offResync).toHaveBeenCalledTimes(1)
    receive(push)
    resync()
    expect(useNotificationStore.getState().hydrate).toHaveBeenCalledTimes(2)
    expect(notifySystem).not.toHaveBeenCalled()
  })

  it("resets the store when unauthenticated", () => {
    useAuthStore.setState({ isAuthenticated: false })
    renderHook(() => useNotificationsLifecycle())
    expect(useNotificationStore.getState().reset).toHaveBeenCalled()
  })
})
