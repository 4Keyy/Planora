import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { AxiosError, AxiosHeaders } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useFriendList, useFriends, invalidateFriends, getCachedFriends } from "@/hooks/use-friends"
import { readProfileConnections } from "@/app/(app)/profile/read-connections"
import { useAuthStore } from "@/store/auth"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { api } from "@/lib/api"
import type { FriendDto, PagedResult } from "@/types/auth"

const friend = (id: string): FriendDto => ({
  id,
  email: `${id}@example.com`,
  firstName: "First",
  lastName: "Last",
  friendsSince: "2026-05-01T00:00:00.000Z",
})

// The server applies at most 100 rows a page (PaginationParameters.MaxPageSize) and says so.
const page = (items: FriendDto[], hasNextPage = false, pageSize = 100): PagedResult<FriendDto> => ({
  items,
  pageNumber: 1,
  pageSize,
  totalCount: items.length,
  totalPages: hasNextPage ? 2 : 1,
  hasPreviousPage: false,
  hasNextPage,
})

describe("useFriends", () => {
  const limited = () => new AxiosError("limited", "ERR_BAD_REQUEST", undefined, undefined, {
    status: 429, statusText: "", headers: {}, config: { headers: new AxiosHeaders() }, data: { retryAfter: 2 },
  })
  beforeEach(() => account("viewer"))
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    invalidateFriends() // reset the shared module cache so tests stay isolated
    useAuthStore.setState({ isAuthenticated: false, user: undefined })
    vi.restoreAllMocks()
  })

  it("does not treat a shifted or truncated directory as proof of removal", async () => {
    vi.spyOn(api, "get")
      .mockResolvedValueOnce({ data: { ...page([friend("one")], true, 1), totalCount: 2 } })
      .mockResolvedValueOnce({ data: { ...page([]), pageNumber: 2, totalCount: 1 } })
      .mockResolvedValueOnce({ data: { ...page([]), totalCount: 1 } })
      .mockResolvedValueOnce({ data: page([]) })
    const { result } = renderHook(() => useFriendList(true))
    await waitFor(() => expect(result.current.friendStatus).toBe("ready"))
    expect(result.current.completeSnapshot).toBe(false)
    act(() => result.current.retryFriends())
    await waitFor(() => expect(result.current.friendStatus).toBe("ready"))
    expect(result.current.completeSnapshot).toBe(false)
    act(() => result.current.retryFriends())
    await waitFor(() => expect(result.current.completeSnapshot).toBe(true))
  })

  it("drops the previous retry timer on a new login with the same user id", async () => {
    vi.useFakeTimers()
    const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited())
      .mockResolvedValueOnce({ data: page([friend("new")]) })
    const first = getCachedFriends()
    await vi.advanceTimersByTimeAsync(1)
    advanceSessionEpoch()
    account("viewer")
    const next = getCachedFriends()
    expect(get).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    await expect(next).resolves.toEqual([friend("new")])
    await expect(first).resolves.toEqual([])
  })

  it("refreshes manually before TTL, shares that read, and still caches on mount", async () => {
    const next = Promise.withResolvers<{ data: PagedResult<FriendDto> }>()
    const get = vi.spyOn(api, "get").mockResolvedValueOnce({ data: page([]) }).mockReturnValueOnce(next.promise)
    await getCachedFriends()
    const first = renderHook(() => useFriendList(true))
    const second = renderHook(() => useFriendList(true))
    expect(get).toHaveBeenCalledOnce()
    act(() => {
      first.result.current.retryFriends()
      second.result.current.retryFriends()
    })
    expect(get).toHaveBeenCalledTimes(2)
    expect(first.result.current.friendStatus).toBe("loading")
    await act(async () => next.resolve({ data: page([friend("new")]) }))
    await waitFor(() => expect(second.result.current.friends).toEqual([friend("new")]))
    expect(first.result.current.friends).toEqual(second.result.current.friends)
  })

  it("does not load when disabled", () => {
    const get = vi.spyOn(api, "get")

    const { result } = renderHook(() => useFriends(false))

    expect(result.current).toEqual([])
    expect(get).not.toHaveBeenCalled()
  })

  const account = (userId: string) => {
    useAuthStore.setState({ isAuthenticated: true, user: { userId, email: `${userId}@example.test`, firstName: "User", lastName: "Test" } })
  }

  it("does not start an anonymous read after logout", async () => {
    useAuthStore.setState({ user: undefined })
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: page([]) })
    renderHook(() => useFriends(true))
    await expect(getCachedFriends()).resolves.toEqual([])
    expect(get).not.toHaveBeenCalled()
  })

  it("waits for authentication when only a persisted viewer is present", async () => {
    useAuthStore.setState({ isAuthenticated: false })
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: page([friend("ready")]) })
    const { result } = renderHook(() => useFriends(true))
    await expect(getCachedFriends()).resolves.toEqual([])
    expect(get).not.toHaveBeenCalled()
    act(() => useAuthStore.setState({ isAuthenticated: true }))
    await waitFor(() => expect(result.current[0]?.id).toBe("ready"))
    expect(get).toHaveBeenCalledOnce()
  })

  it("shares the 429 wait and resumes the blocked page without restarting the list", async () => {
    vi.useFakeTimers()
    const get = vi.spyOn(api, "get")
      .mockResolvedValueOnce({ data: page([friend("one")], true, 1) })
      .mockRejectedValueOnce(limited())
      .mockResolvedValueOnce({ data: page([friend("two")]) })
    const first = getCachedFriends().catch(() => [])
    await vi.advanceTimersByTimeAsync(1999)
    expect(get).toHaveBeenCalledTimes(2)
    const second = getCachedFriends()
    await vi.advanceTimersByTimeAsync(1)
    await expect(first).resolves.toEqual([friend("one"), friend("two")])
    await expect(second).resolves.toEqual([friend("one"), friend("two")])
    expect(get.mock.calls.map(([, config]) => config?.params)).toEqual(
      [1, 2, 2].map(pageNumber => ({ pageNumber, pageSize: 100 })),
    )
  })

  it("delays the next picker page if the profile was limited during the first page", async () => {
    vi.useFakeTimers()
    const first = Promise.withResolvers<{ data: PagedResult<FriendDto> }>()
    const error = limited()
    const get = vi.spyOn(api, "get").mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce({ data: page([friend("two")]) })
    const list = getCachedFriends()
    await expect(readProfileConnections({ incoming: true }, new AbortController().signal)).rejects.toBe(error)
    first.resolve({ data: page([friend("one")], true, 1) })
    await vi.advanceTimersByTimeAsync(1999)
    expect(get).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await expect(list).resolves.toEqual([friend("one"), friend("two")])
    expect(get.mock.calls[2][1]?.params).toEqual({ pageNumber: 2, pageSize: 100 })
  })

  it("cancels a profile read queued during picker backoff when leaving the page", async () => {
    vi.useFakeTimers()
    const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited())
      .mockResolvedValueOnce({ data: page([friend("one")]) })
    const list = getCachedFriends()
    await vi.advanceTimersByTimeAsync(1)
    const controller = new AbortController()
    const pending = readProfileConnections({ pageNumber: 3, pageSize: 10 }, controller.signal)
    const cancelled = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    controller.abort()
    await cancelled
    await vi.advanceTimersByTimeAsync(2000)
    await expect(list).resolves.toEqual([friend("one")])
    expect(get).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("keeps Retry-After across an invalidation within the same session", async () => {
    vi.useFakeTimers()
    const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited())
      .mockResolvedValueOnce({ data: page([friend("new")]) })
    const old = getCachedFriends()
    await vi.advanceTimersByTimeAsync(400)
    invalidateFriends()
    const current = getCachedFriends()
    await vi.advanceTimersByTimeAsync(1599)
    expect(get).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    await expect(old).resolves.toEqual([])
    await expect(current).resolves.toEqual([friend("new")])
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("cancels the delay and discards results on viewer change", async () => {
    vi.useFakeTimers()
    const get = vi.spyOn(api, "get").mockRejectedValueOnce(limited())
    const read = getCachedFriends().catch(() => null)
    await vi.advanceTimersByTimeAsync(1)
    account("new")
    expect(vi.getTimerCount()).toBe(0)
    await expect(read).resolves.toEqual([])
    await vi.advanceTimersByTimeAsync(3000)
    expect(get).toHaveBeenCalledTimes(1)
  })

  it("refreshes all open pickers after a friendship mutation", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValueOnce({ data: page([friend("old")]) })
      .mockResolvedValueOnce({ data: page([friend("new")]) })
    const { result } = renderHook(() => useFriends(true))
    await waitFor(() => expect(result.current[0]?.id).toBe("old"))
    act(() => invalidateFriends())
    expect(result.current).toEqual([])
    await waitFor(() => expect(result.current[0]?.id).toBe("new"))
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("never renders a previous account's cached friends during an account switch", async () => {
    account("first")
    vi.spyOn(api, "get").mockResolvedValueOnce({ data: page([friend("private-first")]) })
      .mockImplementationOnce(() => new Promise(() => {}))
    const { result } = renderHook(() => useFriends(true))
    await waitFor(() => expect(result.current[0]?.id).toBe("private-first"))

    act(() => account("second"))
    expect(result.current).toEqual([])
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
  })

  it("discards an old account's pending response without clearing the new request", async () => {
    account("first")
    let finishFirst!: (value: { data: PagedResult<FriendDto> }) => void
    let finishSecond!: (value: { data: PagedResult<FriendDto> }) => void
    const get = vi.spyOn(api, "get")
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishSecond = resolve }))
    const first = getCachedFriends()
    account("second")
    const second = getCachedFriends()
    expect(get).toHaveBeenCalledTimes(2)
    finishFirst({ data: page([friend("private-first")]) })
    await expect(first).resolves.toEqual([])
    expect(getCachedFriends()).toBe(second)
    finishSecond({ data: page([friend("private-second")]) })
    await expect(second).resolves.toEqual([friend("private-second")])
    await expect(getCachedFriends()).resolves.toEqual([friend("private-second")])
  })

  it("does not repopulate an explicitly invalidated cache with a stale result", async () => {
    let finish!: (value: { data: PagedResult<FriendDto> }) => void
    const get = vi.spyOn(api, "get")
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
      .mockResolvedValueOnce({ data: page([friend("fresh")]) })
    const old = getCachedFriends()
    invalidateFriends()
    finish({ data: page([friend("stale")]) })
    await expect(old).resolves.toEqual([])
    await expect(getCachedFriends()).resolves.toEqual([friend("fresh")])
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("does not deliver a warm cache after the account changes", async () => {
    account("first")
    vi.spyOn(api, "get").mockResolvedValue({ data: page([friend("private-first")]) })
    await getCachedFriends()
    const warm = getCachedFriends()
    account("second")
    await expect(warm).resolves.toEqual([])
  })

  it("invalidates a warm read across logout and login even to the same viewer", async () => {
    account("first")
    vi.spyOn(api, "get").mockResolvedValue({ data: page([friend("private-first")]) })
    await getCachedFriends()
    const warm = getCachedFriends()
    useAuthStore.setState({ user: undefined })
    account("first")
    await expect(warm).resolves.toEqual([])
  })

  it("stops paging if the account changes while a page is pending", async () => {
    account("first")
    let finish!: (value: { data: PagedResult<FriendDto> }) => void
    const get = vi.spyOn(api, "get")
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const pending = getCachedFriends()
    account("second")
    finish({ data: page(Array.from({ length: 100 }, (_, i) => friend(String(i))), true) })
    await expect(pending).resolves.toEqual([])
    expect(get).toHaveBeenCalledTimes(1)
  })

  it("clears visible friends on logout and does not initialize a disabled hook from cache", async () => {
    account("first")
    vi.spyOn(api, "get").mockResolvedValue({ data: page([friend("private")]) })
    const { result } = renderHook(() => useFriends(true))
    await waitFor(() => expect(result.current[0]?.id).toBe("private"))
    expect(renderHook(() => useFriends(false)).result.current).toEqual([])
    act(() => useAuthStore.setState({ user: undefined }))
    expect(result.current).toEqual([])
  })

  it("loads friends across pages when enabled", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => friend(`friend-${index + 1}`))
    const secondPage = Array.from({ length: 100 }, (_, index) => friend(`friend-${index + 101}`))
    const get = vi.spyOn(api, "get")
      .mockResolvedValueOnce({ data: page(firstPage, true) })
      .mockResolvedValueOnce({ data: page(secondPage, true) })
      .mockResolvedValueOnce({ data: page([friend("friend-201")]) })

    const { result } = renderHook(() => useFriends(true))

    await waitFor(() => expect(result.current).toHaveLength(201))
    expect(result.current[0].id).toBe("friend-1")
    expect(result.current[200].id).toBe("friend-201")
    expect(get.mock.calls.map(([, config]) => (config as { params: unknown }).params)).toEqual([
      { pageNumber: 1, pageSize: 100 },
      { pageNumber: 2, pageSize: 100 },
      { pageNumber: 3, pageSize: 100 },
    ])
  })

  // FE-11 (API-14): the hook asked for 200 a page and stopped at the first page shorter than 200 —
  // but the server answers at most 100, so everyone after the hundredth friend was missing.
  it("keeps paging while the server reports more, at the page size it applied", async () => {
    const full = Array.from({ length: 100 }, (_, index) => friend(`friend-${index + 1}`))
    vi.spyOn(api, "get")
      .mockResolvedValueOnce({ data: page(full, true) })
      .mockResolvedValueOnce({ data: page([friend("friend-101")]) })

    const { result } = renderHook(() => useFriends(true))

    await waitFor(() => expect(result.current).toHaveLength(101))
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it("keeps a friend once when a page boundary shifts while loading", async () => {
    const full = Array.from({ length: 100 }, (_, index) => friend(`friend-${index + 1}`))
    vi.spyOn(api, "get")
      .mockResolvedValueOnce({ data: page(full, true) })
      .mockResolvedValueOnce({ data: page([friend("friend-100"), friend("friend-101")]) })

    const { result } = renderHook(() => useFriends(true))

    await waitFor(() => expect(result.current).toHaveLength(101))
    expect(new Set(result.current.map((f) => f.id)).size).toBe(101)
  })

  it("stops paging when a page returns fewer items than the page size", async () => {
    // The page claims a next page but is shorter than pageSize — the
    // short-page guard must stop the loop after the first request.
    vi.spyOn(api, "get").mockResolvedValueOnce({ data: page([friend("only")], true) })

    const { result } = renderHook(() => useFriends(true))

    await waitFor(() => expect(result.current).toHaveLength(1))
    expect(api.get).toHaveBeenCalledTimes(1)
  })

  it("treats a missing items array as an empty page", async () => {
    vi.spyOn(api, "get").mockResolvedValueOnce({ data: { ...page([]), items: undefined } })

    const { result } = renderHook(() => useFriends(true))

    await waitFor(() => expect(api.get).toHaveBeenCalled())
    expect(result.current).toEqual([])
  })

  it("silently falls back to an empty list when loading fails", async () => {
    vi.spyOn(api, "get").mockRejectedValue(new Error("offline"))

    const { result } = renderHook(() => useFriends(true))

    await waitFor(() => expect(api.get).toHaveBeenCalled())
    expect(result.current).toEqual([])
  })
})
