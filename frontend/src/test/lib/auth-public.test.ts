import axios, { AxiosError } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const post = vi.fn()
  const create = vi.fn<(config: unknown) => { post: typeof post }>(() => ({ post }))
  const getCsrfToken = vi.fn()
  const clearCsrfToken = vi.fn()
  return { post, create, getCsrfToken, clearCsrfToken }
})

vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>()
  return { ...actual, default: { ...actual.default, create: mocks.create } }
})

vi.mock("@/lib/csrf", async () => {
  const actual = await vi.importActual<typeof import("@/lib/csrf")>("@/lib/csrf")
  return {
    CSRF_HEADER_NAME: "X-CSRF-Token",
    clearCsrfToken: mocks.clearCsrfToken,
    getCsrfToken: mocks.getCsrfToken,
    isCsrfRejection: actual.isCsrfRejection,
  }
})

import { getAuthRetryAfterMs, refreshAccessToken, validateAccessToken } from "@/lib/auth-public"
import { useAuthStore } from "@/store/auth"
import { advanceSessionEpoch } from "@/lib/session-epoch"

// The client is created once, when the module is imported. Vitest clears mock history before
// every test (clearMocks), so keep the options axios.create received at import time.
const createdWith = mocks.create.mock.calls[0]?.[0]

const limited = (header?: string) => new AxiosError("rate limited", undefined, undefined, undefined, {
  status: 429, statusText: "Too Many Requests", headers: header ? { "retry-after": header } : {},
  config: { headers: new axios.AxiosHeaders() }, data: undefined,
})

const unavailable = (seconds: string) => new AxiosError("Unavailable", undefined, undefined, undefined, {
  status: 503, statusText: "Unavailable", headers: { "retry-after": seconds },
  config: { headers: new axios.AxiosHeaders() }, data: { code: "REFRESH_UNAVAILABLE" },
})

describe("auth public client", () => {
  afterEach(() => { advanceSessionEpoch(); vi.useRealTimers() })
  beforeEach(() => {
    mocks.post.mockReset()
    mocks.getCsrfToken.mockReset()
    mocks.clearCsrfToken.mockReset()
    mocks.getCsrfToken.mockResolvedValue("csrf-token")
  })

  it("creates a cookie-aware public auth client", () => {
    expect(createdWith).toEqual(
      expect.objectContaining({
        headers: { "Content-Type": "application/json" },
        timeout: 10000,
        withCredentials: true,
      }),
    )
  })

  it("refreshes access tokens through the httpOnly cookie contract", async () => {
    mocks.post.mockResolvedValue({ data: { success: true, data: { accessToken: "new-access-token" } } })

    await expect(refreshAccessToken()).resolves.toEqual({ accessToken: "new-access-token" })

    expect(mocks.getCsrfToken).toHaveBeenCalledOnce()
    expect(mocks.post).toHaveBeenCalledWith(
      "/auth/api/v1/auth/refresh",
      {},
      { headers: { "X-CSRF-Token": "csrf-token" } },
    )
  })

  it("unwraps value-wrapped refresh responses", async () => {
    mocks.post.mockResolvedValue({ data: { value: { accessToken: "value-access-token" } } })

    await expect(refreshAccessToken()).resolves.toEqual({ accessToken: "value-access-token" })
  })

  it("treats no-content refresh responses as no restorable session", async () => {
    mocks.post.mockResolvedValue({ status: 204, data: "" })

    await expect(refreshAccessToken()).rejects.toThrow("No refresh session is available")
  })

  it("shares concurrent refresh calls so refresh-token rotation happens once", async () => {
    mocks.post.mockResolvedValue({ data: { accessToken: "shared-access-token" } })

    await expect(Promise.all([refreshAccessToken(), refreshAccessToken()])).resolves.toEqual([
      { accessToken: "shared-access-token" },
      { accessToken: "shared-access-token" },
    ])
    expect(mocks.getCsrfToken).toHaveBeenCalledOnce()
    expect(mocks.post).toHaveBeenCalledOnce()
  })

  it("does not repeat a refresh refused with a non-CSRF 403", async () => {
    const locked = { response: { status: 403, data: { error: "USER_LOCKED", message: "Account is locked" } } }
    mocks.post.mockRejectedValueOnce(locked)

    await expect(refreshAccessToken()).rejects.toBe(locked)

    expect(mocks.post).toHaveBeenCalledOnce()
    expect(mocks.clearCsrfToken).not.toHaveBeenCalled()
  })

  it("retries refresh once with a new CSRF token after a CSRF 403", async () => {
    mocks.getCsrfToken
      .mockResolvedValueOnce("stale-csrf-token")
      .mockResolvedValueOnce("fresh-csrf-token")
    mocks.post
      .mockRejectedValueOnce({
        response: {
          status: 403,
          data: { error: "CSRF_VALIDATION_FAILED" },
        },
      })
      .mockResolvedValueOnce({ data: { accessToken: "retried-access-token" } })

    await expect(refreshAccessToken()).resolves.toEqual({ accessToken: "retried-access-token" })

    expect(mocks.clearCsrfToken).toHaveBeenCalledOnce()
    expect(mocks.post).toHaveBeenNthCalledWith(
      1,
      "/auth/api/v1/auth/refresh",
      {},
      { headers: { "X-CSRF-Token": "stale-csrf-token" } },
    )
    expect(mocks.post).toHaveBeenNthCalledWith(
      2,
      "/auth/api/v1/auth/refresh",
      {},
      { headers: { "X-CSRF-Token": "fresh-csrf-token" } },
    )
  })

  it("surfaces CSRF preparation failures before auth refresh requests", async () => {
    mocks.getCsrfToken.mockRejectedValue(new Error("csrf endpoint unavailable"))

    await expect(refreshAccessToken()).rejects.toThrow(
      "Unable to prepare CSRF token for auth request: csrf endpoint unavailable",
    )
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it("validates access tokens through Authorization and CSRF headers, not request body", async () => {
    mocks.post.mockResolvedValue({ data: { isValid: true, roles: ["User"] } })

    await expect(validateAccessToken("access-token")).resolves.toEqual({
      isValid: true,
      roles: ["User"],
    })

    expect(mocks.post).toHaveBeenCalledWith(
      "/auth/api/v1/auth/validate-token",
      {},
      { headers: { Authorization: "Bearer access-token", "X-CSRF-Token": "csrf-token" } },
    )
  })

  it("unwraps meta-keyed API response shapes", async () => {
    mocks.post.mockResolvedValue({
      data: { meta: { page: 1 }, data: { accessToken: "meta-access-token" } },
    })

    await expect(refreshAccessToken()).resolves.toEqual({ accessToken: "meta-access-token" })
  })

  it("surfaces CSRF preparation failures when a non-Error value is thrown", async () => {
    mocks.getCsrfToken.mockRejectedValue("plain string error")

    await expect(refreshAccessToken()).rejects.toThrow(
      "Unable to prepare CSRF token for auth request: unknown error",
    )
  })

  it.each(["csrf", "refresh"])("waits before one shared refresh retry after a %s 429", async (surface) => {
    vi.useFakeTimers()
    const error = limited("2")
    if (surface === "csrf") mocks.getCsrfToken.mockRejectedValueOnce(error)
    else mocks.post.mockRejectedValueOnce(error)
    mocks.post.mockResolvedValue({ status: 200, data: { accessToken: "after-cooldown" } })
    const first = refreshAccessToken()
    const second = refreshAccessToken()
    const result = Promise.all([first, second]).catch(value => value)
    await vi.advanceTimersByTimeAsync(2000)
    expect(mocks.post).toHaveBeenCalledTimes(surface === "csrf" ? 0 : 1)
    await vi.advanceTimersByTimeAsync(100)
    await expect(result).resolves.toEqual([
      { accessToken: "after-cooldown" }, { accessToken: "after-cooldown" },
    ])
    expect(mocks.post).toHaveBeenCalledTimes(surface === "csrf" ? 1 : 2)
  })

  it("shares one delayed retry when Auth confirms rotation has not started", async () => {
    vi.useFakeTimers()
    mocks.post.mockRejectedValueOnce(unavailable("5")).mockResolvedValueOnce({ data: { accessToken: "restored" } })
    const pending = Promise.all([refreshAccessToken(), refreshAccessToken()]).catch(error => error)
    await vi.advanceTimersByTimeAsync(4999)
    expect(mocks.post).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(101)
    await expect(pending).resolves.toEqual([{ accessToken: "restored" }, { accessToken: "restored" }])
    expect(mocks.post).toHaveBeenCalledTimes(2)
  })

  it("drops the old cooldown and starts a separate refresh after logout", async () => {
    vi.useFakeTimers()
    mocks.post.mockRejectedValueOnce(limited("2")).mockResolvedValueOnce({ data: { accessToken: "current" } })
    const old = refreshAccessToken().catch(error => error)
    await vi.advanceTimersByTimeAsync(0)
    useAuthStore.getState().clearAuth(true)
    const next = refreshAccessToken()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.post).toHaveBeenCalledTimes(2)
    await expect(next).resolves.toEqual({ accessToken: "current" })
    await vi.advanceTimersByTimeAsync(3000)
    expect(await old).toMatchObject({ name: "AbortError" })
    expect(mocks.post).toHaveBeenCalledTimes(2)
  })

  it.each(["csrf", "refresh"])("keeps a cold session pending until a %s cooldown finishes", async (surface) => {
    vi.useFakeTimers()
    useAuthStore.setState({ user: { userId: "restored", email: "user@example.test", firstName: "Test", lastName: "User" },
      accessToken: undefined, isAuthenticated: false, hasHydrated: true, hasRestoredSession: false })
    const error = limited("2")
    if (surface === "csrf") mocks.getCsrfToken.mockRejectedValueOnce(error)
    else mocks.post.mockRejectedValueOnce(error)
    const jwtPart = (value: unknown) => btoa(JSON.stringify(value)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/," ").trim()
    const token = jwtPart({ alg: "none" }) + "." + jwtPart({ sub: "restored", exp: Math.floor(Date.now()/1000)+3600 }) + ".signature"
    mocks.post.mockResolvedValue({ status: 200, data: { accessToken: token } })
    const restored = useAuthStore.getState().restoreSession()
    await vi.advanceTimersByTimeAsync(2000)
    expect(useAuthStore.getState().hasRestoredSession).toBe(false)
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    await vi.advanceTimersByTimeAsync(100)
    await restored
    expect(useAuthStore.getState().hasRestoredSession).toBe(true)
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(useAuthStore.getState().accessToken).toBe(token)
  })

  it("surfaces a repeated 429 after one retry without an unbounded loop", async () => {
    vi.useFakeTimers()
    const error = limited("1")
    mocks.post.mockRejectedValue(error)
    const result = refreshAccessToken().catch(value => value)
    await vi.advanceTimersByTimeAsync(1100)
    expect(await result).toBe(error)
    expect(mocks.post).toHaveBeenCalledTimes(2)
  })

  it("shares only a bounded deadline and discards it on a new login", async () => {
    vi.useFakeTimers()
    const key = "planora:auth-refresh-until"
    const start = Date.now()
    window.localStorage.setItem(key, String(start + 300_001))
    mocks.post.mockRejectedValueOnce(limited("1")).mockRejectedValueOnce(limited("2.0005"))
      .mockResolvedValueOnce({ data: { accessToken: "new-session" } })
    const result = refreshAccessToken().catch(error => error)
    await vi.advanceTimersByTimeAsync(1100)
    expect(mocks.post).toHaveBeenCalledTimes(2)
    expect(await result).toMatchObject({ response: { status: 429 } })
    expect(window.localStorage.getItem(key)).toBe(String(start + 1100 + 2001))
    advanceSessionEpoch()
    expect(window.localStorage.getItem(key)).toBeNull()
    await expect(refreshAccessToken()).resolves.toEqual({ accessToken: "new-session" })
  })

  it("observes a second cooldown in memory when storage is denied, until the session changes", async () => {
    vi.useFakeTimers()
    const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("Storage denied", "SecurityError")
    })
    try {
      const error = limited("2")
      mocks.post.mockRejectedValueOnce(limited("1")).mockRejectedValueOnce(error)
        .mockResolvedValue({ data: { accessToken: "new-session" } })
      const first = refreshAccessToken().catch(value => value)
      await vi.advanceTimersByTimeAsync(1100)
      expect(await first).toBe(error)
      const delayed = refreshAccessToken().catch(value => value)
      await vi.advanceTimersByTimeAsync(1999)
      expect(mocks.post).toHaveBeenCalledTimes(2)
      advanceSessionEpoch()
      await expect(delayed).resolves.toMatchObject({ name: "AbortError" })
      await expect(refreshAccessToken()).resolves.toEqual({ accessToken: "new-session" })
      await vi.advanceTimersByTimeAsync(5000)
      expect(mocks.post).toHaveBeenCalledTimes(3)
    } finally {
      storage.mockRestore()
    }
  })

  it.each([401, 503])("does not retry refresh after HTTP %s", async (status) => {
    const error = limited("1")
    error.response!.status = status
    mocks.post.mockRejectedValue(error)
    await expect(refreshAccessToken()).rejects.toBe(error)
    expect(mocks.post).toHaveBeenCalledOnce()
  })

  it("reads seconds and HTTP dates and bounds invalid Retry-After values", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-10-07T19:00:00Z"))
    expect(getAuthRetryAfterMs(limited("2"))).toBe(2000)
    expect(getAuthRetryAfterMs(limited("Wed, 07 Oct 2026 19:00:03 GMT"))).toBe(3000)
    expect(getAuthRetryAfterMs(limited("0"))).toBe(1000)
    expect(getAuthRetryAfterMs(limited("9000"))).toBe(300000)
    expect(getAuthRetryAfterMs(limited("garbage"))).toBe(60000)
    expect(getAuthRetryAfterMs(limited("-1"))).toBe(60000)
    expect(getAuthRetryAfterMs(limited())).toBe(60000)
    expect(getAuthRetryAfterMs(null)).toBe(60000)
  })

  it("uses the gateway body or the typed refresh delay when Retry-After is hidden", () => {
    const body = { retryAfter: 3 }
    expect(getAuthRetryAfterMs({ response: { status: 429, data: body } })).toBe(3000)
    expect(getAuthRetryAfterMs({ response: { status: 429, data: body, headers: { "retry-after": "9" } } })).toBe(9000)
    expect(getAuthRetryAfterMs({ response: { status: 429, data: { retryAfter: 9999 } } })).toBe(300000)
    expect(getAuthRetryAfterMs({ response: { status: 429, data: { retryAfter: -2 } } })).toBe(60000)
    expect(getAuthRetryAfterMs({ response: { status: 503, data: { code: "REFRESH_UNAVAILABLE" } } })).toBe(5000)
    expect(getAuthRetryAfterMs({ response: { status: 503, data: body } })).toBe(60000)
  })

  it("rethrows non-CSRF errors without retrying", async () => {
    mocks.post.mockRejectedValueOnce(null)

    await expect(refreshAccessToken()).rejects.toBeNull()
    expect(mocks.post).toHaveBeenCalledOnce()
  })
})

describe("refresh across tabs", () => {
  type LockCallback = () => Promise<unknown>
  /** A first-come-first-served exclusive lock, shared like the browser's Web Locks. */
  const fifoLocks = () => {
    let tail: Promise<void> = Promise.resolve()
    return {
      request: vi.fn((_name: string, _options: unknown, callback: LockCallback) => {
        const run = tail.then(() => callback())
        tail = run.then(() => undefined, () => undefined)
        return run
      }),
    }
  }
  const defineLocks = (locks: unknown) =>
    Object.defineProperty(window.navigator, "locks", { value: locks, configurable: true })
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
  }

  beforeEach(() => {
    mocks.post.mockReset()
    mocks.getCsrfToken.mockReset()
    mocks.getCsrfToken.mockResolvedValue("csrf-token")
  })

  afterEach(() => {
    advanceSessionEpoch()
    vi.useRealTimers()
    delete (window.navigator as { locks?: unknown }).locks
  })

  it("refreshes while holding the origin-wide refresh lock", async () => {
    const locks = fifoLocks()
    defineLocks(locks)
    mocks.post.mockResolvedValue({ data: { accessToken: "locked-token" } })

    await expect(refreshAccessToken()).resolves.toEqual({ accessToken: "locked-token" })

    expect(locks.request).toHaveBeenCalledWith("planora:auth-refresh", { mode: "exclusive" }, expect.any(Function))
    expect(mocks.post).toHaveBeenCalledOnce()
  })

  it("lets a second tab's refresh leave only after the first tab's response", async () => {
    defineLocks(fifoLocks())
    let answerFirst!: (value: unknown) => void
    mocks.post
      .mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve }))
      .mockResolvedValueOnce({ data: { accessToken: "second-tab-token" } })

    // Two tabs: two copies of the module, each with its own in-tab single-flight.
    vi.resetModules()
    const firstTab = await import("@/lib/auth-public")
    vi.resetModules()
    const secondTab = await import("@/lib/auth-public")

    const first = firstTab.refreshAccessToken()
    const second = secondTab.refreshAccessToken()
    await settle()

    // The second tab waits: had it sent the same cookie now, the server would read it as reuse.
    expect(mocks.post).toHaveBeenCalledTimes(1)

    answerFirst({ data: { accessToken: "first-tab-token" } })
    await expect(first).resolves.toEqual({ accessToken: "first-tab-token" })
    await expect(second).resolves.toEqual({ accessToken: "second-tab-token" })
    expect(mocks.post).toHaveBeenCalledTimes(2)
  })

  it.each([429, 503])("respects the second Retry-After (%i) before a queued tab prepares its request", async status => {
    vi.useFakeTimers()
    defineLocks(fifoLocks())
    vi.resetModules()
    const firstTab = await import("@/lib/auth-public")
    vi.resetModules()
    const secondTab = await import("@/lib/auth-public")
    const repeated = status === 503 ? unavailable("3") : limited("3")
    mocks.post.mockRejectedValueOnce(limited("1")).mockRejectedValueOnce(repeated)
      .mockResolvedValue({ data: { accessToken: "other-tab" } })
    const first = firstTab.refreshAccessToken().catch(error => error)
    const second = secondTab.refreshAccessToken()
    await vi.advanceTimersByTimeAsync(1100)
    expect(await first).toBe(repeated)
    await vi.advanceTimersByTimeAsync(2999)
    expect(mocks.getCsrfToken).toHaveBeenCalledTimes(2)
    expect(mocks.post).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(101)
    await expect(second).resolves.toEqual({ accessToken: "other-tab" })
    expect(mocks.post).toHaveBeenCalledTimes(3)
  })

  it("refreshes directly where Web Locks are unavailable", async () => {
    mocks.post.mockResolvedValue({ data: { accessToken: "unlocked-token" } })

    await expect(refreshAccessToken()).resolves.toEqual({ accessToken: "unlocked-token" })
    expect(mocks.post).toHaveBeenCalledOnce()
  })
})
