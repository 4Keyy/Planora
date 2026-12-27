import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { readCategoryCounts, readTaskPage, taskPagesLimited } from "@/lib/task-pages"

const get = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", () => ({ api: { get } }))
vi.mock("@/store/auth", () => ({ useAuthStore: { getState: () => ({ user: { userId: "owner" } }) } }))

const page = { params: { isCompleted: false } }
const limited = (seconds: number) => ({
  isAxiosError: true, response: { status: 429, headers: { "retry-after": String(seconds) } },
})

async function hitLimit() {
  const error = limited(2)
  get.mockRejectedValueOnce(error)
  await expect(readTaskPage(page)).rejects.toBe(error)
  expect(taskPagesLimited()).toBe(true)
}

describe("task list quota", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    get.mockReset().mockResolvedValue({ data: { items: [], totalCount: 0 } })
  })

  afterEach(() => {
    advanceSessionEpoch()
    vi.useRealTimers()
  })

  it("observes the category-count deadline when opening the editor", async () => {
    const error = limited(2)
    const { signal } = new AbortController()
    get.mockRejectedValueOnce(error)
    await expect(readCategoryCounts(signal)).rejects.toBe(error)
    const editor = readTaskPage(page)
    await vi.advanceTimersByTimeAsync(1999)
    expect(get).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await editor
    expect(get).toHaveBeenCalledTimes(2)
    expect(get).toHaveBeenLastCalledWith("/todos/api/v1/todos", page)
  })

  it("holds optional counts behind a task deadline and cancels abandoned reads", async () => {
    await hitLimit()
    const old = new AbortController()
    const dropped = expect(readCategoryCounts(old.signal)).rejects.toMatchObject({ name: "AbortError" })
    old.abort()
    await dropped
    const { signal } = new AbortController()
    const counts = readCategoryCounts(signal)
    await vi.advanceTimersByTimeAsync(1999)
    expect(get).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await counts
    expect(get).toHaveBeenCalledTimes(2)
    expect(get).toHaveBeenLastCalledWith("/todos/api/v1/todos/category-counts", { signal })
  })

  it("rechecks the deadline if another page extends it while waiting", async () => {
    const late = Promise.withResolvers<never>()
    get.mockReturnValueOnce(late.promise)
    const active = readTaskPage(page)
    await hitLimit()
    const archive = { params: { isCompleted: true, categoryId: "home", revealHidden: true } }
    const waiting = readTaskPage(archive)
    await vi.advanceTimersByTimeAsync(500)
    const error = limited(4)
    late.reject(error)
    await expect(active).rejects.toBe(error)
    await vi.advanceTimersByTimeAsync(3999)
    expect(get).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await waiting
    expect(get).toHaveBeenCalledTimes(3)
    expect(get).toHaveBeenLastCalledWith("/todos/api/v1/todos", archive)
  })

  it("sends only the current page when navigation supersedes a wait", async () => {
    await hitLimit()
    let newest = 1
    const old = readTaskPage(page, () => newest === 1)
    const dropped = expect(old).rejects.toMatchObject({ name: "AbortError" })
    newest = 2
    const current = readTaskPage({ params: { pageNumber: 2 } }, () => newest === 2)
    await vi.advanceTimersByTimeAsync(2000)
    await Promise.all([dropped, current])
    expect(get).toHaveBeenCalledTimes(2)
    expect(get.mock.calls[1][1].params).toEqual({ pageNumber: 2 })
  })

  it("never replays a queued read after relogin as the same user", async () => {
    await hitLimit()
    const pending = readTaskPage(page)
    const cancelled = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    advanceSessionEpoch()
    expect(taskPagesLimited()).toBe(false)
    await readTaskPage(page)
    await vi.advanceTimersByTimeAsync(3000)
    await cancelled
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("does not apply a late error from an already cancelled request", async () => {
    const controller = new AbortController()
    const late = Promise.withResolvers<never>()
    get.mockReturnValueOnce(late.promise)
    const request = readTaskPage({ ...page, signal: controller.signal })
    controller.abort()
    const error = limited(60)
    late.reject(error)
    await expect(request).rejects.toBe(error)
    expect(taskPagesLimited()).toBe(false)
  })
})
