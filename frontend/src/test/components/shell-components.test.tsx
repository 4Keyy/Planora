import { act, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SecurityInitializer } from "@/components/security-initializer"
import { refreshDelayMs, clearRefreshDelay } from "@/lib/refresh-retry"
import { getCsrfToken } from "@/lib/csrf"
import { api } from "@/lib/api"
import { useAuthStore } from "@/store/auth"

vi.mock("@/lib/csrf", () => ({
  getCsrfToken: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn() },
  parseApiResponse: (data: unknown) => data,
}))

describe("shell components", () => {
  beforeEach(() => {
    vi.mocked(getCsrfToken).mockResolvedValue("csrf-token")
    useAuthStore.setState({
      isAuthenticated: false,
      user: undefined,
      hasHydrated: false,
      hasRestoredSession: false,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("ignores a previous session's late avatar even after signing back in as the same user", async () => {
    const pending = Promise.withResolvers<{ data: { profilePictureUrl: string } }>()
    vi.mocked(api.get).mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ data: {} })
    const login = () => useAuthStore.getState().setAuth({ userId: "me", accessToken: "token" })
    login()
    render(<SecurityInitializer />)
    expect(api.get).toHaveBeenCalledOnce()
    act(() => useAuthStore.getState().clearAuth(true))
    act(login)
    expect(api.get).toHaveBeenCalledTimes(2)
    await act(async () => pending.resolve({ data: { profilePictureUrl: "/stale.png" } }))
    expect(useAuthStore.getState().user?.profilePictureUrl).toBeUndefined()
  })

  it("aborts the old avatar on account change and avoids a new read on ordinary refresh", async () => {
    const pending = Promise.withResolvers<{ data: { profilePictureUrl: string } }>()
    vi.mocked(api.get).mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error("offline"))
    useAuthStore.getState().setAuth({ userId: "first", accessToken: "token" })
    render(<SecurityInitializer />)
    const signal = vi.mocked(api.get).mock.calls[0][1]?.signal
    await act(async () => useAuthStore.getState().setAuth({ userId: "second", accessToken: "next" }))
    expect(signal?.aborted).toBe(true)
    await act(async () => pending.resolve({ data: { profilePictureUrl: "/stale.png" } }))
    act(() => useAuthStore.getState().applyRefresh({ accessToken: "renewed" }))
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(useAuthStore.getState().user?.profilePictureUrl).toBeUndefined()
  })

  it("leaves CSRF to the pending restore when another tab already reported a limit", () => {
    window.localStorage.setItem("planora:auth-refresh-until", String(Date.now() + 10_000))
    try {
      render(<SecurityInitializer />)
      expect(getCsrfToken).not.toHaveBeenCalled()
    } finally {
      window.localStorage.removeItem("planora:auth-refresh-until")
    }
  })

  it.each([false, true])("hands an early CSRF limit to restore unless the session changed (%s)", async changed => {
    const pending = Promise.withResolvers<string>()
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    vi.mocked(getCsrfToken).mockReturnValueOnce(pending.promise)
    render(<SecurityInitializer />)
    if (changed) act(() => useAuthStore.getState().clearAuth(true))
    try {
      await act(async () => pending.reject({ response: { status: 429, headers: { "retry-after": "3" } } }))
      if (changed) expect(refreshDelayMs()).toBe(0)
      else {
        expect(refreshDelayMs()).toBeGreaterThan(0)
        expect(refreshDelayMs()).toBeLessThanOrEqual(3000)
      }
    } finally {
      clearRefreshDelay()
    }
  })

  it("initializes CSRF immediately and waits for hydration before restoring session", async () => {
    const restoreSession = vi.fn().mockResolvedValue(undefined)
    const cleanup = vi.fn()
    const scheduleTokenRefresh = vi.fn(() => cleanup)

    useAuthStore.setState({
      hasHydrated: true,
      restoreSession,
      scheduleTokenRefresh,
    } as Partial<ReturnType<typeof useAuthStore.getState>>)

    const { unmount } = render(<SecurityInitializer />)

    await waitFor(() => expect(getCsrfToken).toHaveBeenCalledOnce())
    await waitFor(() => expect(restoreSession).toHaveBeenCalledOnce())
    expect(scheduleTokenRefresh).toHaveBeenCalledOnce()

    unmount()

    expect(cleanup).toHaveBeenCalledOnce()
  })

  it("does not restore session before Zustand hydration is complete", async () => {
    const restoreSession = vi.fn().mockResolvedValue(undefined)
    const scheduleTokenRefresh = vi.fn()

    useAuthStore.setState({
      hasHydrated: false,
      restoreSession,
      scheduleTokenRefresh,
    } as Partial<ReturnType<typeof useAuthStore.getState>>)

    render(<SecurityInitializer />)

    await waitFor(() => expect(getCsrfToken).toHaveBeenCalledOnce())
    expect(restoreSession).not.toHaveBeenCalled()
    expect(scheduleTokenRefresh).not.toHaveBeenCalled()

    act(() => {
      useAuthStore.setState({ hasHydrated: true })
    })

    await waitFor(() => expect(restoreSession).toHaveBeenCalledOnce())
  })

  it("does not throw when CSRF prefetch fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    vi.mocked(getCsrfToken).mockRejectedValue(new Error("offline"))

    render(<SecurityInitializer />)

    await waitFor(() => expect(warn).toHaveBeenCalledWith(
      "[Security] CSRF token initialization failed:",
      expect.objectContaining({ message: "offline" }),
    ))
  })
})
