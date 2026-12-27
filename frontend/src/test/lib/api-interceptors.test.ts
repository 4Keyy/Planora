import type { InternalAxiosRequestConfig } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { refreshAccessToken } from "@/lib/auth-public"
import { clearCsrfToken, CSRF_HEADER_NAME, getCsrfToken } from "@/lib/csrf"
import { api } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import { reportContractMismatch } from "@/lib/client-errors"

vi.mock("@/lib/client-errors", () => ({ reportContractMismatch: vi.fn() }))

vi.mock("@/lib/auth-public", () => ({
  refreshAccessToken: vi.fn(),
  validateAccessToken: vi.fn(),
}))

vi.mock("@/lib/csrf", async () => {
  const actual = await vi.importActual<typeof import("@/lib/csrf")>("@/lib/csrf")
  return {
    CSRF_HEADER_NAME: "X-CSRF-Token",
    clearCsrfToken: vi.fn(),
    getCsrfToken: vi.fn(),
    shouldIncludeCsrfToken: (method: string) => ["POST", "PUT", "DELETE", "PATCH"].includes(method.toUpperCase()),
    isCsrfRejection: actual.isCsrfRejection,
  }
})

const base64Url = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

const token = (overrides: Record<string, unknown> = {}) =>
  `${base64Url({ alg: "none", typ: "JWT" })}.${base64Url({
    sub: "user-1",
    email: "user@example.com",
    firstName: "First",
    lastName: "Last",
    exp: Math.floor(Date.now() / 1000) + 3600,
    roles: ["User"],
    email_verified: "true",
    ...overrides,
  })}.signature`

const requestFulfilled = () =>
  (api.interceptors.request as any).handlers.find((handler: any) => handler.fulfilled)?.fulfilled

const requestRejected = () =>
  (api.interceptors.request as any).handlers.find((handler: any) => handler.rejected)?.rejected

const responseFulfilled = () =>
  (api.interceptors.response as any).handlers.find((handler: any) => handler.fulfilled)?.fulfilled

const responseRejected = () =>
  (api.interceptors.response as any).handlers.find((handler: any) => handler.rejected)?.rejected

// jsdom cannot follow a document navigation. Record the requested destination
// so a second redirect or a lost session during backoff fails the test.
function captureNavigation(pathname = window.location.pathname) {
  const navigate = vi.fn<(target: string) => void>()
  vi.stubGlobal("location", {
    pathname,
    set href(target: string) { navigate(target) },
  })
  return navigate
}

const resetAuthState = () => {
  useAuthStore.setState({
    user: undefined,
    accessToken: undefined,
    accessTokenExpiresAt: undefined,
    refreshTokenExpiresAt: undefined,
    roles: [],
    emailVerified: undefined,
    isAuthenticated: false,
    hasHydrated: false,
    hasRestoredSession: false,
  })
}

describe("api interceptors", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getCsrfToken).mockReset()
    vi.mocked(refreshAccessToken).mockReset()
    resetAuthState()
    window.history.pushState({}, "", "/dashboard")
  })

  afterEach(() => {
    // Resetting fields alone leaves the refresh timer and the epoch's 429 window alive.
    useAuthStore.getState().clearAuth(true)
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("adds authorization and CSRF headers to state-changing requests", async () => {
    useAuthStore.setState({ accessToken: "access-token" })
    vi.mocked(getCsrfToken).mockResolvedValue("csrf-token")

    const config = await requestFulfilled()({ method: "post", headers: {} })

    expect(config.headers.Authorization).toBe("Bearer access-token")
    expect(config.headers[CSRF_HEADER_NAME]).toBe("csrf-token")
    expect(getCsrfToken).toHaveBeenCalledOnce()
  })

  it("tells the API the viewer's time zone, without overriding one already set", async () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone

    const config = await requestFulfilled()({ method: "get", headers: {} })
    expect(config.headers["X-Time-Zone"]).toBe(zone)

    const preset = await requestFulfilled()({ method: "get", headers: { "X-Time-Zone": "Asia/Tokyo" } })
    expect(preset.headers["X-Time-Zone"]).toBe("Asia/Tokyo")
  })

  // A write still under way when the tab closes is cut off with an XHR; keepalive lets the
  // browser finish it after the page is gone (FE-19).
  it("sends writes with keepalive while the page is hidden, and only then", async () => {
    vi.mocked(getCsrfToken).mockResolvedValue("csrf-token")
    window.dispatchEvent(new Event("pagehide"))
    const hiddenWrite = await requestFulfilled()({ method: "put", headers: {} })
    const hiddenRead = await requestFulfilled()({ method: "get", headers: {} })
    expect(hiddenWrite.adapter).toBe("fetch")
    expect(hiddenWrite.fetchOptions).toEqual({ keepalive: true })
    expect(hiddenWrite.headers["X-CSRF-Token"]).toBe("csrf-token")
    expect(hiddenRead.adapter).toBeUndefined()
    // Axios hands the interceptor a copy of its default adapter list, never the same array.
    const mergedWrite = await requestFulfilled()({ method: "put", headers: {}, adapter: ["xhr", "http", "fetch"] })
    expect(mergedWrite.adapter).toBe("fetch")

    // The demo sandbox answers from memory: its writes must not be sent to the network instead.
    const sandbox = vi.fn()
    const sandboxWrite = await requestFulfilled()({ method: "put", headers: {}, adapter: sandbox })
    expect(sandboxWrite.adapter).toBe(sandbox)
    expect(sandboxWrite.fetchOptions).toBeUndefined()

    window.dispatchEvent(new Event("pageshow"))
    const shownWrite = await requestFulfilled()({ method: "put", headers: {} })
    expect(shownWrite.adapter).toBeUndefined()
    expect(shownWrite.fetchOptions).toBeUndefined()
  })

  // FE-09: the body of a well-known GET is checked against the shape the client reads, and a
  // difference is reported — the response itself is handed on untouched either way.
  // The schemas load with the first GET answer (not with the page), so the first check settles
  // a little later; the response is handed on at once either way.
  it("reports a response that drifted from its contract and hands it on unchanged", async () => {
    const body = { items: [{ id: 1 }], pageNumber: 1, pageSize: 100, totalCount: 1, totalPages: 1, hasPreviousPage: false, hasNextPage: false }
    const response = { data: body, status: 200, config: { method: "get", url: "/todos/api/v1/todos?pageSize=100" } }

    expect(responseFulfilled()(response)).toBe(response)
    expect(response.data).toBe(body)
    await vi.waitFor(() => expect(reportContractMismatch).toHaveBeenCalledWith(
      "GET /todos/api/v1/todos",
      expect.arrayContaining(["items.*.id invalid_type (expected string, got number)"]),
    ))
  })

  it("checks only GET answers", async () => {
    responseFulfilled()({ data: { id: 1 }, status: 200, config: { method: "post", url: "/auth/api/v1/users/me" } })
    responseFulfilled()({ data: null, status: 200, config: { method: "get", url: "/auth/api/v1/users/me" } })

    await vi.waitFor(() => expect(reportContractMismatch).toHaveBeenCalledTimes(1))
    expect(reportContractMismatch).toHaveBeenCalledWith("GET /auth/api/v1/users/me", ["(body) invalid_type (expected object, got null)"])
  })

  it("stays quiet for a matching response, an unchecked endpoint and a broken body", async () => {
    const user = {
      id: "u", email: "a@b.c", firstName: "A", lastName: "B", profilePictureUrl: null, status: "Active",
      isEmailVerified: true, emailVerifiedAt: null, lastLoginAt: null, twoFactorEnabled: false, createdAt: "2026-01-01T00:00:00Z",
    }
    responseFulfilled()({ data: user, status: 200, config: { method: "get", url: "/auth/api/v1/users/me" } })
    responseFulfilled()({ data: { anything: true }, status: 200, config: { method: "get", url: "/todos/api/v1/todos/category-counts" } })
    vi.mocked(reportContractMismatch).mockImplementationOnce(() => { throw new Error("reporting failed") })
    const broken = { data: null, status: 200, config: { method: "get", url: "/auth/api/v1/users/me" } }

    expect(responseFulfilled()(broken)).toBe(broken)
    // Checks settle in the order they were made, so once the null body's report has failed the two
    // before it have run: only the null body was reported, and its failure stayed inside.
    await vi.waitFor(() => expect(reportContractMismatch).toHaveBeenCalledTimes(1))
  })

  it("does not request a CSRF token for safe methods", async () => {
    const config = await requestFulfilled()({ method: "get", headers: {} })

    expect(config.headers[CSRF_HEADER_NAME]).toBeUndefined()
    expect(getCsrfToken).not.toHaveBeenCalled()
  })

  it("keeps the request flowing when CSRF prefetch fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(getCsrfToken).mockRejectedValue(new Error("csrf unavailable"))

    const config = await requestFulfilled()({ method: "delete", headers: {} })

    expect(config.method).toBe("delete")
    expect(errorSpy).toHaveBeenCalledWith("[API] Failed to add CSRF token:", expect.objectContaining({ message: "csrf unavailable" }))
  })

  it("does not send a mutation without CSRF after the token endpoint returns 429", async () => {
    const error = { isAxiosError: true, response: { status: 429 } }
    vi.mocked(getCsrfToken).mockRejectedValue(error)
    await expect(requestFulfilled()({ method: "post", headers: {} })).rejects.toBe(error)
  })

  it("propagates request interceptor setup errors", async () => {
    const error = new Error("bad request config")

    await expect(requestRejected()(error)).rejects.toBe(error)
  })

  it.each([
    "/auth/api/v1/auth/login",
    "/auth/api/v1/auth/register",
    "/auth/api/v1/auth/logout",
    "/auth/api/v1/auth/refresh",
    "/auth/api/v1/auth/reset-password",
    "/auth/api/v1/auth/request-password-reset",
  ])("does not refresh or redirect-loop for auth endpoint 401 responses from %s", async (url) => {
    const navigate = captureNavigation()
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const error = {
      response: { status: 401 },
      config: { url, method: "post" },
    }

    await expect(responseRejected()(error)).rejects.toBe(error)

    expect(refreshAccessToken).not.toHaveBeenCalled()
    expect(clearCsrfToken).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalledWith("[API Error]", expect.anything())
    expect(navigate).not.toHaveBeenCalled()
  })

  it("keeps a signed-in session when an expired reset link answers 401", async () => {
    // The P0 this list exists for: an expired reset link used to refresh, clear auth and
    // broadcast a logout to every tab of a visitor who was signed in elsewhere.
    useAuthStore.setState({ isAuthenticated: true, accessToken: token(), user: { userId: "user-1", email: "u@e.x", firstName: "F", lastName: "L" } })
    const error = {
      response: { status: 401, data: { code: "INVALID_TOKEN" } },
      config: { url: "/auth/api/v1/auth/reset-password", method: "post" },
    }

    await expect(responseRejected()(error)).rejects.toBe(error)

    expect(refreshAccessToken).not.toHaveBeenCalled()
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
  })

  it("propagates protected 401 responses that have no retryable request config", async () => {
    const error = {
      response: { status: 401 },
      config: undefined,
    }

    await expect(responseRejected()(error)).rejects.toBe(error)

    expect(refreshAccessToken).not.toHaveBeenCalled()
  })

  it("uses a newer token from the same session for late 401s without another rotation", async () => {
    useAuthStore.getState().setAuth({ accessToken: token({ jti: "first" }) })
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ({
      config, data: {}, status: 200, statusText: "OK", headers: {},
    }))
    const requests = await Promise.all(["/first", "/second"].map(url =>
      requestFulfilled()({ method: "get", url, headers: {}, adapter })))
    const traces = requests.map(config => config.headers.traceparent)
    const next = token({ jti: "second" })
    useAuthStore.getState().applyRefresh({ accessToken: next })
    vi.mocked(refreshAccessToken).mockResolvedValue({ accessToken: token({ jti: "extra" }) })
    for (const config of requests) {
      await expect(responseRejected()({ config, response: { status: 401 } })).resolves.toMatchObject({ status: 200 })
    }
    expect(refreshAccessToken).not.toHaveBeenCalled()
    expect(adapter).toHaveBeenCalledTimes(2)
    adapter.mock.calls.forEach(([config], i) => {
      expect(config.headers.Authorization).toBe(`Bearer ${next}`)
      expect(config.headers.traceparent).not.toBe(traces[i])
      expect(String(config.headers.traceparent).split("-")[1]).toBe(traces[i].split("-")[1])
    })
  })

  it("rejects a late 401 on a retry without logging out a session that already rotated", async () => {
    useAuthStore.getState().setAuth({ accessToken: token({ jti: "first" }) })
    const adapter = vi.fn()
    const config = await requestFulfilled()({ method: "get", url: "/tasks", headers: {}, adapter, _retry: true })
    const next = token({ jti: "second" })
    useAuthStore.getState().applyRefresh({ accessToken: next })
    const failure = { config, response: { status: 401 } }
    await expect(responseRejected()(failure)).rejects.toBe(failure)
    expect(useAuthStore.getState().accessToken).toBe(next)
    expect(clearCsrfToken).not.toHaveBeenCalled()
    expect(refreshAccessToken).not.toHaveBeenCalled()
    expect(adapter).not.toHaveBeenCalled()
  })

  it("does not replay a mutation when the shared cookie refresh returns a different subject", async () => {
    vi.mocked(getCsrfToken).mockResolvedValue("fixture-csrf")
    const next = token({ sub: "user-2" })
    vi.mocked(refreshAccessToken).mockResolvedValueOnce({ accessToken: next })
    useAuthStore.getState().setAuth({ accessToken: token() })
    const adapter = vi.fn()
    const config = await requestFulfilled()({ method: "post", url: "/todos/api/v1/todos", headers: {}, adapter })
    const failure = { response: { status: 401 }, config }
    await expect(responseRejected()(failure)).rejects.toBe(failure)
    expect(adapter).not.toHaveBeenCalled()
    expect(useAuthStore.getState().accessToken).toBe(next)
  })

  it.each(["resolve", "reject"])("drops a stale 401 refresh on account switch (%s)", async outcome => {
    const pending = Promise.withResolvers<{ accessToken: string }>()
    vi.mocked(getCsrfToken).mockResolvedValue("fixture-csrf")
    vi.mocked(refreshAccessToken).mockReturnValueOnce(pending.promise)
    useAuthStore.getState().setAuth({ accessToken: token() })
    const adapter = vi.fn()
    const config = await requestFulfilled()({ method: "post", url: "/todos/api/v1/todos", headers: {}, adapter })
    const failure = { response: { status: 401 }, config }
    const result = responseRejected()(failure)
    expect(refreshAccessToken).toHaveBeenCalledOnce()
    const next = token({ sub: "user-2" })
    useAuthStore.getState().setAuth({ accessToken: next })
    if (outcome === "resolve") pending.resolve({ accessToken: token() })
    else pending.reject(new Error("old session"))
    await expect(result).rejects.toBe(failure)
    expect(adapter).not.toHaveBeenCalled()
    expect(useAuthStore.getState().accessToken).toBe(next)
  })

  it.each([401, 403])("does not retry a previous session's request on a late %i", async status => {
    vi.mocked(getCsrfToken).mockResolvedValue("fixture-csrf")
    const adapter = vi.fn()
    const config = await requestFulfilled()({ method: "post", url: "/todos/api/v1/todos", headers: {}, adapter })
    useAuthStore.getState().setAuth({ accessToken: token() })
    const failure = { config, response: { status, data: { error: "CSRF_VALIDATION_FAILED" } } }
    await expect(responseRejected()(failure)).rejects.toBe(failure)
    expect(refreshAccessToken).not.toHaveBeenCalled()
    expect(clearCsrfToken).not.toHaveBeenCalled()
    expect(adapter).not.toHaveBeenCalled()
  })

  it("rejects a previous session's mutation after waiting for CSRF", async () => {
    const pending = Promise.withResolvers<string>()
    vi.mocked(getCsrfToken).mockReturnValueOnce(pending.promise)
    const request = requestFulfilled()({ method: "put", headers: {} })
    useAuthStore.getState().clearAuth(true)
    pending.resolve("synthetic")
    await expect(request).rejects.toMatchObject({ code: "ERR_CANCELED" })
  })

  it.each(["expiry", "new session"])("preserves the session on a 429 and resumes after %s", async resume => {
    const navigate = captureNavigation()
    const start = Date.UTC(2026, 9, 20, 10)
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(start)
    useAuthStore.getState().setAuth({ accessToken: token() })
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const refreshed = token({ firstName: "Refreshed" })
    vi.mocked(refreshAccessToken).mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 429, headers: { "retry-after": "60" } },
    }).mockResolvedValueOnce({ accessToken: refreshed })
    const adapter = vi.fn().mockResolvedValue({
      status: 200, statusText: "OK", data: { ok: true }, headers: {}, config: {},
    })
    const makeError = () => ({
      response: { status: 401 },
      config: { url: "/todos/api/v1/todos", method: "get", headers: {}, adapter },
    })

    const first = makeError()
    await expect(responseRejected()(first)).rejects.toBe(first)
    expect(refreshAccessToken).toHaveBeenCalledOnce()
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(clearCsrfToken).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalledWith(
      "[API] Token refresh rate-limited (429) — backing off, session preserved",
    )

    for (const now of [start, start + 59_999]) {
      vi.setSystemTime(now)
      const blocked = makeError()
      await expect(responseRejected()(blocked)).rejects.toBe(blocked)
      expect(refreshAccessToken).toHaveBeenCalledOnce()
      expect(adapter).not.toHaveBeenCalled()
      expect(useAuthStore.getState().isAuthenticated).toBe(true)
    }

    // Signing in again as the same user starts a new epoch even inside the window.
    if (resume === "expiry") vi.setSystemTime(start + 60_000)
    else useAuthStore.getState().setAuth({ accessToken: token() })

    await expect(responseRejected()(makeError())).resolves.toMatchObject({ status: 200, data: { ok: true } })
    expect(refreshAccessToken).toHaveBeenCalledTimes(2)
    expect(adapter).toHaveBeenCalledOnce()
    expect(adapter.mock.calls[0][0].headers.Authorization).toBe(`Bearer ${refreshed}`)
    expect(useAuthStore.getState().accessToken).toBe(refreshed)
    expect(clearCsrfToken).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it("refreshes once on protected 401 responses and retries the original request", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const refreshed = token({ sub: "new-user", email: "new@example.com" })
    vi.mocked(refreshAccessToken).mockResolvedValue({ accessToken: refreshed })
    const adapter = vi.fn().mockResolvedValue({
      data: { ok: true },
      status: 200,
      statusText: "OK",
      headers: {},
      config: {},
    })
    const originalRequest = {
      url: "/todos/api/v1/todos",
      method: "get",
      headers: {} as Record<string, string>,
      adapter,
    }

    const result = await responseRejected()({
      response: { status: 401 },
      config: originalRequest,
    })

    expect(refreshAccessToken).toHaveBeenCalledOnce()
    expect(originalRequest).toMatchObject({ _retry: true })
    expect(originalRequest.headers.Authorization).toBe(`Bearer ${refreshed}`)
    expect(adapter).toHaveBeenCalledOnce()
    expect(result.data).toEqual({ ok: true })
    expect(useAuthStore.getState().accessToken).toBe(refreshed)
    expect(errorSpy).not.toHaveBeenCalledWith("[API Error]", expect.anything())
  })

  it("preserves auth and backs off on a confirmed pre-rotation failure", async () => {
    const navigate = captureNavigation()
    vi.useFakeTimers({ toFake: ["Date"] })
    useAuthStore.getState().setAuth({ accessToken: token() })
    vi.mocked(refreshAccessToken).mockRejectedValue({
      isAxiosError: true,
      response: { status: 503, data: { code: "REFRESH_UNAVAILABLE" }, headers: { "retry-after": "5" } },
    })
    const fail = async () => {
      const error = { response: { status: 401 }, config: { url: "/todos/api/v1/todos", method: "get", headers: {} } }
      await expect(responseRejected()(error)).rejects.toBe(error)
    }
    await fail()
    vi.setSystemTime(Date.now() + 4999)
    await fail()
    expect(refreshAccessToken).toHaveBeenCalledOnce()
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(clearCsrfToken).not.toHaveBeenCalled()
    vi.setSystemTime(Date.now() + 1)
    await fail()
    expect(refreshAccessToken).toHaveBeenCalledTimes(2)
    expect(navigate).not.toHaveBeenCalled()
  })

  it("clears auth and CSRF state when protected 401 refresh fails", async () => {
    const navigate = captureNavigation()
    useAuthStore.setState({
      accessToken: "expired-token",
      isAuthenticated: true,
      roles: ["User"],
      user: { userId: "user-1", email: "u@e.x", firstName: "F", lastName: "L" },
    })
    vi.mocked(refreshAccessToken).mockRejectedValue(new Error("expired cookie"))
    const fetchSpy = vi.spyOn(globalThis, "fetch")

    const error = {
      response: { status: 401 },
      config: { url: "/todos/api/v1/todos", method: "get", headers: {} },
    }

    await expect(responseRejected()(error)).rejects.toBe(error)

    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(clearCsrfToken).toHaveBeenCalledOnce()
    expect(navigate.mock.calls).toEqual([["/auth/login"]])
    // The rejected token cannot report its own failure: the event waits for the next session (FE-17).
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(JSON.parse(sessionStorage.getItem("planora:pending-product-events") ?? "[]")).toEqual([
      expect.objectContaining({
        eventName: "TOKEN_REFRESH_FAILED",
        properties: { surface: "api_interceptor", url: "/todos/api/v1/todos" },
        userId: "user-1",
      }),
    ])
    sessionStorage.clear()
  })

  it("surfaces a genuine 403 at once: no retry, and the CSRF token stays", async () => {
    // A denied action (or a locked account on sign-in) is final. Retrying it sent the same
    // mutation — or the same password — a second time and threw away a valid CSRF token.
    const config: any = { url: "/auth/api/v1/auth/login", method: "post", headers: {} }
    const denied = { response: { status: 403, data: { error: "FORBIDDEN", message: "Account is locked" } }, config } as any

    await expect(responseRejected()(denied)).rejects.toBe(denied)

    expect(clearCsrfToken).not.toHaveBeenCalled()
    expect(config._csrfRetry).toBeUndefined()
  })

  it.each([200, 403])("retries a CSRF 403 once and propagates the retry's %i response", async status => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.mocked(getCsrfToken).mockResolvedValueOnce("fresh-csrf")
    const csrf = { error: "CSRF_VALIDATION_FAILED", message: "CSRF token validation failed" }
    const second = { response: { status: 403, data: csrf } }
    const adapter = vi.fn().mockRejectedValue(new Error("Unexpected extra retry"))
      .mockImplementationOnce(async (request: InternalAxiosRequestConfig) => {
        if (status === 403) throw Object.assign(second, { config: request })
        return { status, statusText: "OK", data: { ok: true }, headers: {}, config: request }
      })
    const config = {
      url: "/todos/api/v1/todos",
      method: "post",
      headers: { [CSRF_HEADER_NAME]: "old-csrf" },
      data: { title: "Test task" },
      adapter,
    }

    const result = responseRejected()({ response: { status: 403, data: csrf }, config })
    if (status === 200) {
      await expect(result).resolves.toMatchObject({ status: 200, data: { ok: true } })
      expect(clearCsrfToken).toHaveBeenCalledOnce()
    } else {
      await expect(result).rejects.toBe(second)
      expect(clearCsrfToken).toHaveBeenCalledTimes(2)
      expect(warnSpy).toHaveBeenCalledWith("[API] 403 — not retried (non-mutating, retry already attempted, or no config)")
    }

    expect(warnSpy).toHaveBeenCalledWith("[API] 403 — retrying with fresh CSRF token")
    expect(config).toMatchObject({ _csrfRetry: true })
    expect(getCsrfToken).toHaveBeenCalledOnce()
    expect(clearCsrfToken).toHaveBeenCalledBefore(vi.mocked(getCsrfToken))
    expect(adapter).toHaveBeenCalledOnce()
    const [retry] = adapter.mock.calls[0]
    expect(retry).toMatchObject({ url: config.url, method: "post", _csrfRetry: true })
    expect(retry.headers[CSRF_HEADER_NAME]).toBe("fresh-csrf")
    expect(JSON.parse(retry.data)).toEqual(config.data)
  })

  it("reports network and request setup errors", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    // Outside production a no-response network error is logged via console.warn
    // (not console.error) so backend hot-reload restarts don't raise the Next.js
    // dev error overlay. The test environment is non-production.
    const network = { request: {}, message: "offline" }
    await expect(responseRejected()(network)).rejects.toBe(network)
    expect(warnSpy).toHaveBeenCalledWith("[Network Error]", "offline")

    const setupError = { message: "bad config" }
    await expect(responseRejected()(setupError)).rejects.toBe(setupError)
    expect(errorSpy).toHaveBeenCalledWith("[Request Error]", "bad config")
  })

  it("logs server and non-auth client errors without invoking refresh", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const serverError = {
      response: { status: 500 },
      config: { method: "get", url: "/todos/api/v1/todos" },
    }
    await expect(responseRejected()(serverError)).rejects.toBe(serverError)
    expect(errorSpy).toHaveBeenCalledWith("[API Error]", {
      status: 500,
      method: "get",
      url: "/todos/api/v1/todos",
    })

    const validationError = {
      response: { status: 422 },
      config: { method: "post", url: "/todos/api/v1/todos" },
    }
    await expect(responseRejected()(validationError)).rejects.toBe(validationError)
    expect(warnSpy).toHaveBeenCalledWith("[API Response]", {
      status: 422,
      method: "post",
      url: "/todos/api/v1/todos",
    })
    expect(refreshAccessToken).not.toHaveBeenCalled()
  })

  it.each(["/dashboard", "/auth/login"])("clears auth on repeated protected 401 responses from %s", async pathname => {
    const navigate = captureNavigation(pathname)
    useAuthStore.setState({
      accessToken: "expired-token",
      isAuthenticated: true,
      roles: ["User"],
    })
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const error = {
      response: { status: 401 },
      config: { url: "/todos/api/v1/todos", method: "get", headers: {}, _retry: true },
    }

    await expect(responseRejected()(error)).rejects.toBe(error)

    expect(warnSpy).toHaveBeenCalledWith("[API] Unauthorized - clearing auth")
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(clearCsrfToken).toHaveBeenCalledOnce()
    expect(navigate.mock.calls).toEqual(pathname === "/dashboard" ? [["/auth/login"]] : [])
  })

  // A best-effort background poll (notification summary while the WebSocket is down) is marked
  // suppressErrorLog. A 401 on it must NOT drive the global refresh/logout flow — otherwise the
  // 20s poll stampedes /auth/refresh into the per-IP rate limit and logs the user out mid-session.
  it("does not refresh or log out on a 401 from a best-effort background request", async () => {
    useAuthStore.setState({ accessToken: "expired-token", isAuthenticated: true, roles: ["User"] })

    const error = {
      response: { status: 401 },
      config: {
        url: "/realtime/api/v1/notifications/summary",
        method: "get",
        headers: {},
        suppressErrorLog: true,
      },
    }

    await expect(responseRejected()(error)).rejects.toBe(error)

    expect(refreshAccessToken).not.toHaveBeenCalled()
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(clearCsrfToken).not.toHaveBeenCalled()
  })
})
