import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAuthStore } from "@/store/auth"
import {
  ensurePermission,
  notificationPermission,
  notifySystem,
} from "@/lib/notifications/web-notifications"

const TASK = "11111111-1111-1111-1111-111111111111"
const EMPTY_GUID = "00000000-0000-0000-0000-000000000000"

class MockNotification {
  static permission: NotificationPermission = "granted"
  static requestPermission = vi.fn(async () => MockNotification.permission)
  static last: MockNotification | null = null
  static shouldThrow = false
  onclick: (() => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  close = vi.fn()
  constructor(public title: string, public options?: NotificationOptions) {
    if (MockNotification.shouldThrow) throw new Error("blocked")
    MockNotification.last = this
  }
}

let visState = "hidden"
let hasFocusVal = false
const originalVisibilityState = Object.getOwnPropertyDescriptor(document, "visibilityState")

function installNotification() {
  MockNotification.permission = "granted"
  MockNotification.last = null
  MockNotification.shouldThrow = false
  MockNotification.requestPermission.mockClear()
  vi.stubGlobal("Notification", MockNotification)
}

beforeEach(() => {
  // Signing in may flush queued analytics. Keep that traffic inside the test.
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 202 })))
  visState = "hidden"
  hasFocusVal = false
  MockNotification.last = null
  vi.stubGlobal("Notification", undefined)
  // Support is detected with `in`; an undefined own property would still mean supported.
  Reflect.deleteProperty(window, "Notification")
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visState })
  vi.spyOn(document, "hasFocus").mockImplementation(() => hasFocusVal)
  vi.stubGlobal("focus", vi.fn())
  vi.stubGlobal("location", { href: "" })
})

afterEach(() => {
  useAuthStore.getState().clearAuth(true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalVisibilityState) Object.defineProperty(document, "visibilityState", originalVisibilityState)
  else Reflect.deleteProperty(document, "visibilityState")
})

describe("notificationPermission", () => {
  it("reports unsupported when the API is absent", () => {
    expect(notificationPermission()).toBe("unsupported")
  })
  it("reports the current permission when supported", () => {
    installNotification()
    expect(notificationPermission()).toBe("granted")
  })
})

describe("ensurePermission", () => {
  it("returns unsupported when the API is absent", async () => {
    expect(await ensurePermission()).toBe("unsupported")
  })
  it("returns an already-decided permission without prompting", async () => {
    installNotification()
    MockNotification.permission = "denied"
    expect(await ensurePermission()).toBe("denied")
    expect(MockNotification.requestPermission).not.toHaveBeenCalled()
  })
  it("returns the current permission when the prompt rejects", async () => {
    installNotification()
    MockNotification.permission = "default"
    MockNotification.requestPermission.mockRejectedValueOnce(new Error("prompt unavailable"))
    await expect(ensurePermission()).resolves.toBe("default")
    expect(MockNotification.requestPermission).toHaveBeenCalledOnce()
  })
  it("prompts when permission is still default", async () => {
    installNotification()
    MockNotification.permission = "default"
    MockNotification.requestPermission.mockResolvedValueOnce("granted")
    expect(await ensurePermission()).toBe("granted")
    expect(MockNotification.requestPermission).toHaveBeenCalledOnce()
  })
})

describe("notifySystem", () => {
  it("does nothing when unsupported", () => {
    notifySystem({ title: "t", body: "b" })
    expect(MockNotification.last).toBeNull()
  })

  it("does nothing when permission is not granted", () => {
    installNotification()
    MockNotification.permission = "default"
    notifySystem({ title: "t", body: "b" })
    expect(MockNotification.last).toBeNull()
  })

  it("does nothing when the tab is focused (no double-notify)", () => {
    installNotification()
    visState = "visible"
    hasFocusVal = true
    notifySystem({ title: "t", body: "b" })
    expect(MockNotification.last).toBeNull()
  })

  it("fires when the tab is visible but another window has focus", () => {
    installNotification()
    visState = "visible"
    hasFocusVal = false
    notifySystem({ title: "Review", body: "Ready", taskId: TASK })
    expect(MockNotification.last?.options?.tag).toBe(`planora-task-${TASK}`)
  })

  it("fires when backgrounded and routes to the branch on click", () => {
    installNotification()
    notifySystem({ title: "Ready for review", body: "All done", taskId: TASK })

    const n = MockNotification.last
    expect(n).not.toBeNull()
    expect(n!.title).toBe("Ready for review")
    expect(n!.options?.tag).toBe(`planora-task-${TASK}`)

    n!.onclick?.()
    expect(window.focus).toHaveBeenCalled()
    expect(window.location.href).toBe(`/branch/${TASK}`)
    expect(n!.close).toHaveBeenCalled()
  })

  it("fires without navigation when there is no task", () => {
    installNotification()
    notifySystem({ title: "t", body: "b", taskId: EMPTY_GUID })
    MockNotification.last!.onclick?.()
    expect(window.location.href).toBe("")
  })

  it.each(["logout", "switch", "same login", "changed subject"])(
    "closes the old system notification and ignores a queued click on %s",
    boundary => {
      installNotification()
      const { setAuth, clearAuth, applyRefresh } = useAuthStore.getState()
      setAuth({ userId: "u1", accessToken: "fixture" })
      notifySystem({ title: "Review", body: "Ready", taskId: TASK })
      const n = MockNotification.last!
      const queued = n.onclick!
      if (boundary === "logout") clearAuth(true)
      else if (boundary === "changed subject") {
        applyRefresh({ accessToken: `x.${btoa(JSON.stringify({ sub: "u2" }))}.x` })
      } else setAuth({ userId: boundary === "switch" ? "u2" : "u1", accessToken: "fixture" })

      queued()
      expect(window.location.href).toBe("")
      expect(window.focus).not.toHaveBeenCalled()
      expect(n.close).toHaveBeenCalledTimes(1)
      expect(n.onclick).toBeNull()
    },
  )

  it("keeps clicks working across silent rotation and releases the notification on use", () => {
    installNotification()
    const { setAuth, clearAuth, applyRefresh } = useAuthStore.getState()
    setAuth({ userId: "u1", accessToken: "fixture" })
    notifySystem({ title: "Review", body: "Ready", taskId: TASK })
    const n = MockNotification.last!
    applyRefresh({ accessToken: "rotated" })
    expect(n.close).not.toHaveBeenCalled()
    n.onclick!()
    expect(window.location.href).toBe(`/branch/${TASK}`)
    clearAuth(true)
    expect(n.close).toHaveBeenCalledTimes(1)
    expect(n.onclick).toBeNull()
  })

  it.each(["onclose", "onerror"] as const)("releases native handlers after %s", event => {
    installNotification()
    notifySystem({ title: "Review", body: "Ready", taskId: TASK })
    const n = MockNotification.last!
    const queued = n.onclick!
    n[event]?.()
    queued()
    expect(window.location.href).toBe("")
    useAuthStore.getState().clearAuth(true)
    expect(n.close).not.toHaveBeenCalled()
    expect(n.onclick).toBeNull()
  })

  it("revokes all pending clicks even when the browser refuses to close one notification", () => {
    installNotification()
    notifySystem({ title: "First", body: "Ready", taskId: TASK })
    const first = MockNotification.last!
    first.close.mockImplementation(() => { throw new Error("already closed") })
    const queued = first.onclick!
    notifySystem({ title: "Second", body: "Done" })
    const second = MockNotification.last!
    useAuthStore.getState().clearAuth(true)
    queued()
    expect(window.location.href).toBe("")
    expect(first.onclick).toBeNull()
    expect(second.close).toHaveBeenCalledTimes(1)
  })

  it("does not navigate if focusing the window ends the session", () => {
    installNotification()
    vi.mocked(window.focus).mockImplementation(() => useAuthStore.getState().clearAuth(true))
    notifySystem({ title: "Review", body: "Ready", taskId: TASK })
    MockNotification.last!.onclick!()
    expect(window.location.href).toBe("")
    expect(MockNotification.last!.close).toHaveBeenCalledTimes(1)
  })

  it("swallows a constructor failure", () => {
    installNotification()
    MockNotification.shouldThrow = true
    expect(() => notifySystem({ title: "t", body: "b", taskId: TASK })).not.toThrow()
  })
})
