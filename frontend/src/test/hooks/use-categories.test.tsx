import { act, renderHook, waitFor } from "@testing-library/react"
import { AxiosError, AxiosHeaders } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const get = vi.fn()

vi.mock("@/lib/api", () => ({
  api: { get: (...args: unknown[]) => get(...args) },
  parseApiResponse: <T,>(response: T) => response,
}))

import { useAuthStore } from "@/store/auth"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import {
  ensureCategories,
  getCachedCategories,
  invalidateCategories,
  reloadCategories,
  resetCategoriesCache,
  setCachedCategories,
  useCategories,
} from "@/hooks/use-categories"

const HOME = { id: "c-home", name: "Home", color: "#3B82F6", icon: "Home" }
const WORK = { id: "c-work", name: "Work", color: "#10B981", icon: "Briefcase" }

const ok = (items: unknown[]) => ({ data: { items } })
const failure = (status?: number, headers: Record<string, string> = {}) =>
  new AxiosError(
    "failed",
    status ? "ERR_BAD_RESPONSE" : "ERR_NETWORK",
    undefined,
    undefined,
    status
      ? { status, statusText: "", headers, config: { headers: new AxiosHeaders() }, data: {} }
      : undefined,
  )

const signIn = (userId = "me") =>
  useAuthStore.setState({
    isAuthenticated: true,
    hasRestoredSession: true,
    accessToken: `token-${userId}`,
    user: { userId, email: `${userId}@example.test`, firstName: "Me", lastName: "Self" },
  })

beforeEach(() => {
  get.mockReset()
  useAuthStore.setState({ isAuthenticated: false, hasRestoredSession: false, accessToken: undefined, user: undefined })
  resetCategoriesCache()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("use-categories", () => {
  it("preloads fresh data on a new login with the same id but not on an ordinary refresh", async () => {
    get.mockResolvedValueOnce(ok([HOME])).mockResolvedValueOnce(ok([WORK]))
    signIn()
    await getCachedCategories()
    useAuthStore.setState({ accessToken: "refreshed" })
    expect(get).toHaveBeenCalledOnce()
    advanceSessionEpoch()
    signIn()
    expect(get).toHaveBeenCalledTimes(2)
    await expect(getCachedCategories()).resolves.toEqual([WORK])
  })

  it("drops an already cached result when the viewer changes before delivery", async () => {
    get.mockResolvedValueOnce(ok([HOME])).mockResolvedValueOnce(ok([WORK]))
    signIn()
    await getCachedCategories()
    const cached = getCachedCategories()
    signIn("next")
    await expect(cached).resolves.toEqual([])
    await expect(getCachedCategories()).resolves.toEqual([WORK])
  })

  it.each([62, 120])("rejects a %is timer and keeps the deadline separate from the next viewer", async (seconds) => {
    vi.useFakeTimers()
    get.mockRejectedValueOnce(failure(429, { "retry-after": String(seconds) })).mockResolvedValueOnce(ok([WORK]))
    signIn()
    await expect(getCachedCategories()).rejects.toBeInstanceOf(AxiosError)
    await expect(getCachedCategories()).rejects.toThrow()
    expect(vi.getTimerCount()).toBe(0)
    expect(get).toHaveBeenCalledOnce()
    signIn("next")
    await expect(getCachedCategories()).resolves.toEqual([WORK])
  })

  it("ignores a late 429 for a cancelled read in a different session", async () => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<never>()
    get.mockReturnValueOnce(pending.promise).mockResolvedValue(ok([WORK]))
    signIn()
    const first = getCachedCategories()
    signIn("next")
    await getCachedCategories()
    pending.reject(failure(429, { "retry-after": "60" }))
    await expect(first).resolves.toEqual([])
    const read = reloadCategories()
    expect(get).toHaveBeenCalledTimes(3)
    await expect(read).resolves.toEqual([WORK])
  })

  it("waits for authentication even if the viewer and the search trigger are already present", async () => {
    get.mockResolvedValue(ok([HOME]))
    useAuthStore.setState({ user: { userId: "me", email: "me@example.test", firstName: "Me", lastName: "Self" } })
    ensureCategories()
    await expect(getCachedCategories()).resolves.toEqual([])
    expect(get).not.toHaveBeenCalled()
    signIn()
    await expect(getCachedCategories()).resolves.toEqual([HOME])
    expect(get).toHaveBeenCalledOnce()
  })

  it("respects the original 429 deadline when a write replaces a pending read", async () => {
    vi.useFakeTimers()
    get.mockRejectedValueOnce(failure(429, { "retry-after": "3" })).mockResolvedValueOnce(ok([WORK]))
    signIn()
    const first = getCachedCategories()
    await vi.advanceTimersByTimeAsync(1200)
    const next = reloadCategories()
    await vi.advanceTimersByTimeAsync(1799)
    expect(get).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    await expect(next).resolves.toEqual([WORK])
    await expect(first).resolves.toEqual([WORK])
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("holds the last 429 across reopening New task after all retries failed", async () => {
    vi.useFakeTimers()
    get.mockRejectedValue(failure(429, { "retry-after": "2" }))
    signIn()
    const failed = getCachedCategories().catch(error => error)
    await vi.advanceTimersByTimeAsync(6000)
    expect(await failed).toBeInstanceOf(AxiosError)
    get.mockResolvedValueOnce(ok([HOME]))
    ensureCategories()
    const reopened = getCachedCategories()
    await vi.advanceTimersByTimeAsync(1999)
    expect(get).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(1)
    await expect(reopened).resolves.toEqual([HOME])
    expect(get).toHaveBeenCalledTimes(5)
  })

  it.each(["me", "another"])("does not forward the new session's categories to a cancelled caller after signing in as %s", async next => {
    const pending = Promise.withResolvers<ReturnType<typeof ok>>()
    get.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(ok([WORK]))
    signIn()
    const oldRead = getCachedCategories()
    if (next === "me") useAuthStore.getState().clearAuth(true)
    signIn(next)
    await expect(getCachedCategories()).resolves.toEqual([WORK])
    pending.resolve(ok([HOME]))
    await expect(oldRead).resolves.toEqual([])
    await expect(getCachedCategories()).resolves.toEqual([WORK])
  })

  it("reads once for every screen that asks at the same time", async () => {
    get.mockResolvedValue(ok([HOME]))
    signIn()
    get.mockClear()

    const first = renderHook(() => useCategories(true))
    const second = renderHook(() => useCategories(true))

    await waitFor(() => expect(first.result.current.categories).toEqual([HOME]))
    expect(second.result.current.categories).toEqual([HOME])
    expect(get).toHaveBeenCalledTimes(0)
  })

  it("starts reading the moment the session is restored, before any screen mounts", async () => {
    get.mockResolvedValue(ok([HOME, WORK]))

    signIn()

    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith("/categories/api/v1/categories", { signal: expect.any(AbortSignal) })
    await expect(getCachedCategories()).resolves.toEqual([HOME, WORK])
    expect(get).toHaveBeenCalledTimes(1)
  })

  it("retries a lost connection and a 5xx on its own", async () => {
    vi.useFakeTimers()
    get.mockRejectedValueOnce(failure()).mockRejectedValueOnce(failure(503)).mockResolvedValueOnce(ok([HOME]))

    signIn()
    const read = getCachedCategories()
    await vi.runAllTimersAsync()

    await expect(read).resolves.toEqual([HOME])
    expect(get).toHaveBeenCalledTimes(3)
  })

  it("waits out a 429 for as long as Retry-After says", async () => {
    vi.useFakeTimers()
    get.mockRejectedValueOnce(failure(429, { "retry-after": "3" })).mockResolvedValueOnce(ok([WORK]))

    signIn()
    const read = getCachedCategories()
    await vi.advanceTimersByTimeAsync(2_900)
    expect(get).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(200)

    await expect(read).resolves.toEqual([WORK])
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("waits for retryAfter in the 429 body when the response header is unavailable", async () => {
    vi.useFakeTimers()
    const limited = failure(429)
    limited.response!.data = { retryAfter: 3 }
    get.mockRejectedValueOnce(limited).mockResolvedValueOnce(ok([WORK]))
    signIn()
    const read = getCachedCategories()
    await vi.advanceTimersByTimeAsync(2999)
    expect(get).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(read).resolves.toEqual([WORK])
    expect(get).toHaveBeenCalledTimes(2)
  })

  it.each([60, 61])("keeps the first read pending through a %is window, then distinguishes an empty account", async (seconds) => {
    vi.useFakeTimers()
    get.mockRejectedValueOnce(failure(429, { "retry-after": String(seconds) })).mockResolvedValueOnce(ok([]))
    signIn()
    const { result } = renderHook(() => useCategories(true))
    await act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1000 - 1) })
    expect(result.current.status).toBe("loading")
    expect(get).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(result.current.status).toBe("ready")
    expect(result.current.categories).toEqual([])
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("does not retry what retrying cannot fix, and asks again on the next open", async () => {
    get.mockRejectedValueOnce(failure(403))
    signIn()
    await expect(getCachedCategories()).rejects.toBeInstanceOf(AxiosError)
    expect(get).toHaveBeenCalledTimes(1)

    get.mockResolvedValueOnce(ok([HOME]))
    const { result } = renderHook(() => useCategories(true))
    ensureCategories()

    await waitFor(() => expect(result.current.categories).toEqual([HOME]))
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("cancels the old account's scheduled retry when another viewer signs in", async () => {
    vi.useFakeTimers()
    get.mockRejectedValueOnce(failure(429, { "retry-after": "60" })).mockResolvedValueOnce(ok([WORK]))
    signIn("first")
    await vi.advanceTimersByTimeAsync(1)
    signIn("second")
    await expect(getCachedCategories()).resolves.toEqual([WORK])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("keeps a category saved during the initial read when the older response arrives late", async () => {
    let finish!: (response: unknown) => void
    get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    signIn()
    const read = getCachedCategories()
    get.mockResolvedValueOnce(ok([WORK]))
    await expect(reloadCategories()).resolves.toEqual([WORK])
    finish(ok([]))
    await expect(read).resolves.toEqual([WORK])
    await expect(getCachedCategories()).resolves.toEqual([WORK])
  })

  it("keeps the old list on screen while a stale one is read again", async () => {
    get.mockResolvedValueOnce(ok([HOME]))
    signIn()
    await getCachedCategories()

    let resolve: (value: unknown) => void = () => undefined
    get.mockImplementationOnce(() => new Promise((r) => { resolve = r }))
    invalidateCategories()
    const { result } = renderHook(() => useCategories(true))

    expect(result.current.categories).toEqual([HOME])
    await act(async () => resolve(ok([HOME, WORK])))
    await waitFor(() => expect(result.current.categories).toEqual([HOME, WORK]))
  })

  it("reload reads now and tells every screen", async () => {
    get.mockResolvedValueOnce(ok([HOME]))
    signIn()
    await getCachedCategories()
    const { result } = renderHook(() => useCategories(true))

    get.mockResolvedValueOnce(ok([HOME, WORK]))
    await act(() => result.current.reload())

    expect(result.current.categories).toEqual([HOME, WORK])
    expect(get).toHaveBeenCalledTimes(2)

    get.mockResolvedValueOnce(ok([WORK]))
    await act(async () => { await reloadCategories() })
    expect(result.current.categories).toEqual([WORK])
  })

  it("shows a creation during Retry-After and still recovers the full list", async () => {
    vi.useFakeTimers()
    get.mockRejectedValueOnce(failure(429, { "retry-after": "2" }))
      .mockRejectedValueOnce(failure(400)).mockResolvedValueOnce(ok([HOME, WORK]))
    signIn()
    const { result } = renderHook(() => useCategories(true))
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    await act(() => result.current.onCategoryCreated(HOME))
    expect(result.current.categories).toEqual([HOME])
    expect(result.current.status).toBe("loading")
    await act(async () => { await vi.advanceTimersByTimeAsync(1998) })
    expect(get).toHaveBeenCalledOnce()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(result.current.status).toBe("error")
    expect(result.current.categories).toEqual([HOME])
    await act(() => result.current.reload())
    expect(result.current.categories).toEqual([HOME, WORK])
    expect(result.current.status).toBe("ready")
    expect(get).toHaveBeenCalledTimes(3)
  })

  it("does not restart a recovery read when the same creation is confirmed twice", async () => {
    const initial = Promise.withResolvers<ReturnType<typeof ok>>()
    const recovery = Promise.withResolvers<ReturnType<typeof ok>>()
    get.mockReturnValueOnce(initial.promise).mockReturnValueOnce(recovery.promise).mockResolvedValue(ok([HOME, WORK]))
    signIn()
    const { result } = renderHook(() => useCategories(true))
    await act(() => result.current.onCategoryCreated(HOME))
    const signal = get.mock.calls[1][1].signal as AbortSignal
    await act(() => result.current.onCategoryCreated(HOME))
    expect(get).toHaveBeenCalledTimes(2)
    expect(signal.aborted).toBe(false)
    expect(result.current.status).toBe("loading")
    expect(result.current.categories).toEqual([HOME])
    await act(async () => recovery.resolve(ok([HOME, WORK])))
    await act(async () => initial.resolve(ok([])))
    expect(result.current.status).toBe("ready")
    expect(result.current.categories).toEqual([HOME, WORK])
  })

  it("preserves display order and a newer edit when a confirmed creation arrives twice", async () => {
    const later = { ...WORK, displayOrder: 3 }
    get.mockResolvedValueOnce(ok([later]))
    signIn()
    await getCachedCategories()
    const { result } = renderHook(() => useCategories(true))
    await act(() => result.current.onCategoryCreated(HOME))
    expect(result.current.categories).toEqual([HOME, later])
    const renamed = { ...HOME, name: "Renamed" }
    act(() => setCachedCategories([renamed, later]))
    await act(() => result.current.onCategoryCreated(HOME))
    expect(result.current.categories).toEqual([renamed, later])
    expect(get).toHaveBeenCalledOnce()
  })

  it.each(["me", "other"])("ignores an old creation after a new login as %s", async viewer => {
    get.mockResolvedValueOnce(ok([])).mockResolvedValueOnce(ok([WORK]))
    signIn()
    await getCachedCategories()
    const { result } = renderHook(() => useCategories(true))
    const old = result.current.onCategoryCreated
    await act(async () => {
      advanceSessionEpoch()
      signIn(viewer)
      await getCachedCategories()
      await old(HOME)
    })
    expect(result.current.categories).toEqual([WORK])
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("takes a list read elsewhere, dropping rows without a name", async () => {
    get.mockResolvedValue(ok([]))
    signIn()
    const { result } = renderHook(() => useCategories(true))

    act(() => setCachedCategories([WORK, { id: "c-blank", name: "  " }]))

    expect(result.current.categories).toEqual([WORK])
  })

  it("keeps a concurrently created category when an edit supersedes its refresh", async () => {
    get.mockResolvedValueOnce(ok([WORK]))
    signIn()
    await getCachedCategories()

    let finishOlderRead!: (value: unknown) => void
    get.mockImplementationOnce(() => new Promise(resolve => { finishOlderRead = resolve }))
    const creationRefresh = reloadCategories()
    const renamed = { ...WORK, name: "Renamed" }
    get.mockResolvedValueOnce(ok([renamed, HOME]))
    setCachedCategories(list => list.map(item => item.id === WORK.id ? renamed : item))
    finishOlderRead(ok([WORK, HOME]))
    await expect(creationRefresh).resolves.toEqual([renamed, HOME])
    await expect(getCachedCategories()).resolves.toEqual([renamed, HOME])
  })

  it("forgets the list on sign-out and never shows it to the next account", async () => {
    get.mockResolvedValueOnce(ok([HOME]))
    signIn("me")
    const { result } = renderHook(() => useCategories(true))
    await waitFor(() => expect(result.current.categories).toEqual([HOME]))

    act(() => useAuthStore.setState({ isAuthenticated: false, accessToken: undefined, user: undefined }))
    expect(result.current.categories).toEqual([])

    get.mockResolvedValueOnce(ok([WORK]))
    act(() => signIn("someone-else"))
    await waitFor(() => expect(result.current.categories).toEqual([WORK]))
  })
})
