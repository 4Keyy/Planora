import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import axios, { AxiosHeaders, type AxiosRequestConfig, type AxiosResponse } from "axios"
import { useRef, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import CompletedTasksPage from "@/app/(app)/tasks/completed/page"
import { api, setViewerPreference } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"
import { ensureFriendNames } from "@/lib/friend-names"
import { resetCategoriesCache, setCachedCategories } from "@/hooks/use-categories"
import type { Todo } from "@/types/todo"

const router = vi.hoisted(() => ({ replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("next/dynamic", () => ({ default: () => () => null }))
vi.mock("@/lib/friend-names", () => ({ ensureFriendNames: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/components/todos/category-filter-modal", () => ({
  CategoryFilterModal: ({ isOpen, onChange }: { isOpen: boolean; onChange: (ids: string[]) => void }) => isOpen && (
    <div>
      <button onClick={() => onChange(["cat"])}>Work only</button>
      <button onClick={() => onChange(["cat", "home"])}>Work or Home</button>
    </div>
  ),
}))
vi.mock("@/components/todos/todo-skeleton", () => ({ TodoSkeleton: () => <div data-testid="skeleton" /> }))
vi.mock("@/components/ui/masonry-columns", () => ({
  MasonryColumns: <T,>({ items, renderItem, getKey }: {
    items: T[]; renderItem: (item: T) => ReactNode; getKey: (item: T) => string
  }) => <div>{items.map(item => <div key={getKey(item)}>{renderItem(item)}</div>)}</div>,
}))
vi.mock("@/components/todos/todo-card", () => ({
  TodoCard: function MockTodoCard({ todo, onComplete, onDelete, runAction }: {
    todo: Todo; onComplete: () => Promise<void>; onDelete: () => void; runAction: (action: () => Promise<void>) => void
  }) {
    // The real memoized card can retain an older callback while its task is unchanged.
    const firstComplete = useRef(onComplete)
    return <article data-testid={`task-${todo.id}`}>
      {todo.title}<button onClick={() => runAction(firstComplete.current)}>Reopen {todo.id}</button>
      <button onClick={onDelete}>Delete {todo.id}</button>
    </article>
  },
}))
vi.mock("@/components/todos/date-filter-popover", () => ({
  DateFilterPopover: ({ onChange }: { onChange: (start: string | null, end: string | null) => void }) => (
    <div><button onClick={() => onChange(null, "2026-10-06")}>Date A</button>
      <button onClick={() => onChange(null, "2026-10-07")}>Date B</button></div>
  ),
}))
vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), put: vi.fn(), delete: vi.fn() },
  setTaskHidden: vi.fn(), fetchTaskById: vi.fn(), setViewerPreference: vi.fn(), duplicateTodo: vi.fn(),
  parseApiResponse: (value: unknown) => value,
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function response(data: unknown): AxiosResponse {
  return { data, status: 200, statusText: "OK", headers: {}, config: { headers: new AxiosHeaders() } }
}

const task: Todo = {
  id: "one", userId: "viewer", title: "Finished task", description: null, status: "Done",
  categoryId: null, categoryName: null, categoryColor: null, categoryIcon: null,
  dueDate: null, expectedDate: null, actualDate: null, priority: "Medium", isPublic: false,
  isCompleted: true, hidden: false, completedAt: "2026-10-06T12:00:00Z", isOnTime: null,
  delay: null, tags: [], createdAt: "2026-10-01T12:00:00Z", updatedAt: null, sharedWithUserIds: [],
}
const todosResponse = (items: Todo[] = [task]) => response({ items, totalCount: items.length })
type PendingRequest = ReturnType<typeof deferred<AxiosResponse>> & { config?: AxiosRequestConfig }

function requestsWith(categoryResult: Promise<AxiosResponse>) {
  const requests: PendingRequest[] = []
  vi.mocked(api.get).mockImplementation((url: string, config?: AxiosRequestConfig) => {
    if (url.startsWith("/categories/")) return categoryResult
    const pending = { ...deferred<AxiosResponse>(), config }
    requests.push(pending)
    return pending.promise
  })
  return requests
}

async function loadInitial(requests: PendingRequest[]) {
  await waitFor(() => expect(requests).toHaveLength(1))
  await act(async () => { requests[0].resolve(todosResponse()) })
  return screen.findByTestId("task-one")
}

const catalog = [{ id: "cat", name: "Work" }, { id: "home", name: "Home" }]
const work = { ...task, id: "work", categoryId: "cat" }
const home = { ...task, id: "home", categoryId: "home" }
const other = { ...task, id: "two", title: "Other task" }

function clickButton(name: string) {
  fireEvent.click(screen.getByRole("button", { name }))
}

async function confirmFirstDeletion() {
  clickButton("Delete one")
  fireEvent.click(await screen.findByRole("button", { name: "Delete Task" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
}

// Match the HTTP contract, including Axios array encoding and filtering before pagination.
function archiveApi(items: Todo[]) {
  const queries: URLSearchParams[] = []
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url.startsWith("/categories/")) return response(catalog)
    const params = new URL(axios.getUri({ ...config, url }), "http://fixture.test").searchParams
    queries.push(params)
    const ids = [...params.getAll("categoryId"), ...params.getAll("categoryIds")]
    const filtered = items.filter(item => !ids.length || ids.includes(item.categoryId ?? ""))
    const size = Number(params.get("pageSize"))
    const start = (Number(params.get("pageNumber")) - 1) * size
    return response({ items: filtered.slice(start, start + size), totalCount: filtered.length })
  })
  return queries
}

describe("Completed page stable loading", () => {
  afterEach(() => vi.restoreAllMocks())
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    // The category list is shared and kept in memory; each test reads its own.
    resetCategoriesCache()
    useToastStore.setState({ toasts: [] })
    vi.mocked(ensureFriendNames).mockResolvedValue(undefined)
    useAuthStore.setState({
      user: { userId: "viewer", email: "viewer@example.test", firstName: "Viewer", lastName: "User" },
      accessToken: "fixture-token", accessTokenExpiresAt: "2099-01-01T00:00:00Z",
      refreshTokenExpiresAt: "2099-01-01T00:00:00Z", roles: ["User"], emailVerified: true,
      isAuthenticated: true, hasHydrated: true, hasRestoredSession: true,
    })
  })

  it("reports a retention pause once and drops stale countdowns when the API no longer reports a window", async () => {
    const requests = requestsWith(Promise.resolve(response(catalog)))
    const completedAt = new Date(2026, 9, 6, 12).toISOString()
    const page = (retention?: string) => ({
      ...todosResponse([{ ...task, completedAt }, { ...other, completedAt }]),
      headers: retention ? { "x-completed-task-retention": retention } : {},
    })
    render(<CompletedTasksPage />)
    await waitFor(() => expect(requests).toHaveLength(1))
    await act(async () => { requests[0].resolve(page("paused")) })
    expect(await screen.findByText(/Automatic cleanup is paused/)).toBeInTheDocument()
    expect(screen.queryByText(/deletes today|cleanup pending/i)).not.toBeInTheDocument()

    clickButton("Date A")
    await waitFor(() => expect(requests).toHaveLength(2))
    await act(async () => { requests[1].resolve(page("10")) })
    expect(screen.queryByText(/Automatic cleanup is paused/)).not.toBeInTheDocument()
    expect(screen.getAllByTitle(/October 16, 2026/)).toHaveLength(2)

    clickButton("Date B")
    await waitFor(() => expect(requests).toHaveLength(3))
    await act(async () => { requests[2].resolve(page()) })
    expect(screen.queryByTitle(/October 16, 2026/)).not.toBeInTheDocument()
    expect(screen.queryByText(/deletes today|cleanup pending/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Automatic cleanup is paused/)).not.toBeInTheDocument()
  })

  it("updates an open archive at midnight and at the expiry instant without polling", async () => {
    const requests = requestsWith(Promise.resolve(response(catalog)))
    render(<CompletedTasksPage />)
    await waitFor(() => expect(requests).toHaveLength(1))
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 9, 6, 23, 59, 59))
      const completedAt = new Date(2026, 9, 6, 0, 0, 1).toISOString()
      await act(async () => { requests[0].resolve({
        ...todosResponse([{ ...task, completedAt }]),
        headers: { "x-completed-task-retention": "1" },
      }) })
      expect(screen.getByText("expires tomorrow")).toBeInTheDocument()
      act(() => { vi.advanceTimersByTime(1000) })
      expect(screen.getByText("expires today")).toBeInTheDocument()
      act(() => { vi.advanceTimersByTime(1000) })
      expect(screen.getByText("cleanup pending")).toBeInTheDocument()
      expect(requests).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    { saved: [null, 7], categories: [{ id: "cat", name: "Work" }] },
    { saved: ["", "  "], categories: [{ id: "cat", name: "Work" }] },
    { saved: ["deleted"], categories: [{ id: "cat", name: "Work" }] },
    { saved: ["deleted"], categories: [] },
  ])("shows the archive when no saved ID resolves ($saved)", async ({ saved, categories }) => {
    localStorage.setItem("todos-cat-filter:viewer", JSON.stringify(saved))
    const requests = requestsWith(Promise.resolve(response(categories)))
    render(<CompletedTasksPage />)
    await loadInitial(requests)
    expect(Object.keys(requests[0].config?.params).filter(key => key.startsWith("category"))).toEqual([])
    expect(screen.queryByText("0 categories")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Clear category filter" })).not.toBeInTheDocument()
    expect(requests).toHaveLength(1)
  })

  it("keeps only distinct live categories and respects a manual clear", async () => {
    const key = "todos-cat-filter:viewer"
    localStorage.setItem(key, JSON.stringify(["deleted", "cat", "cat", null, ""]))
    const queries = archiveApi([task, work])
    render(<CompletedTasksPage />)
    expect(await screen.findByText("1 category")).toBeInTheDocument()
    expect(await screen.findByTestId("task-work")).toBeInTheDocument()
    expect(queries.map(q => q.get("categoryId"))).toEqual(["cat"])
    expect(queries[0].has("categoryIds")).toBe(false)
    expect(screen.queryByTestId("task-one")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Clear category filter" }))
    expect(await screen.findByTestId("task-one")).toBeInTheDocument()
    expect(localStorage.getItem(key)).toBeNull()
    expect(queries).toHaveLength(2)
    expect([...queries[1].keys()].filter(k => k.startsWith("category"))).toEqual([])
  })

  it("waits for the saved selection across a delayed catalog failure and retry", async () => {
    const key = "todos-cat-filter:viewer"
    localStorage.setItem(key, '["cat"]')
    const categories = deferred<AxiosResponse>()
    const requests = requestsWith(categories.promise)
    render(<CompletedTasksPage />)
    expect(requests).toHaveLength(0)
    expect(localStorage.getItem(key)).toBe('["cat"]')
    await act(async () => { categories.reject(new Error("Categories unavailable")) })
    expect(requests).toHaveLength(0)
    expect(localStorage.getItem(key)).toBe('["cat"]')
    vi.mocked(api.get).mockResolvedValueOnce(response([{ id: "cat", name: "Work" }]))
    fireEvent.click(await screen.findByRole("button", { name: "Retry categories" }))
    await waitFor(() => expect(requests).toHaveLength(1))
    expect(requests[0].config?.params.categoryId).toBe("cat")
    await act(async () => { requests[0].resolve(todosResponse([work])) })
    expect(await screen.findByText("1 category")).toBeInTheDocument()
    expect(screen.queryByTestId("task-one")).not.toBeInTheDocument()
    expect(vi.mocked(api.get).mock.calls.filter(([url]) => url.startsWith("/categories/"))).toHaveLength(2)
    expect(requests).toHaveLength(1)
  })

  it("lets a viewer clear an unresolved filter without waiting for another read", async () => {
    const key = "todos-cat-filter:viewer"
    localStorage.setItem(key, '["deleted"]')
    const categories = deferred<AxiosResponse>()
    const requests = requestsWith(categories.promise)
    render(<CompletedTasksPage />)
    expect(requests).toHaveLength(0)
    await act(async () => { categories.reject(new Error("Categories unavailable")) })
    expect(screen.queryByText("0 categories")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Clear category filter" }))
    await loadInitial(requests)
    expect(localStorage.getItem(key)).toBeNull()
    expect(requests).toHaveLength(1)
  })

  it("honours reduced motion when paging the archive", async () => {
    archiveApi([...Array.from({ length: 20 }, (_, i) => ({ ...work, id: "work-" + i })), home])
    render(<CompletedTasksPage />)
    const next = await screen.findByRole("button", { name: "Next page" })
    const scroll = vi.spyOn(window, "scrollTo")
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }))
    try {
      fireEvent.click(next)
      expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: "instant" })
      expect(await screen.findByTestId("task-home")).toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("counts OR matches before paging and sends repeated categoryIds on the first read", async () => {
    localStorage.setItem("todos-cat-filter:viewer", '["cat","home"]')
    const rows = Array.from({ length: 20 }, (_, i) => ({ ...work, id: "work-" + i }))
    const queries = archiveApi([task, ...rows, home])
    render(<CompletedTasksPage />)
    expect(await screen.findByTestId("task-work-19")).toBeInTheDocument()
    expect(queries).toHaveLength(1)
    expect(queries[0].getAll("categoryIds")).toEqual(["cat", "home"])
    expect(queries[0].get("pageSize")).toBe("20")
    expect(queries[0].get("isCompleted")).toBe("true")
    expect(queries[0].has("categoryId")).toBe(false)
    expect(screen.getByText("21")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Next page" }))
    expect(await screen.findByTestId("task-home")).toBeInTheDocument()
    expect(screen.getAllByRole("article")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Choose categories" }))
    fireEvent.click(screen.getByRole("button", { name: "Work only" }))
    expect(await screen.findByTestId("task-work-0")).toBeInTheDocument()
    expect(queries.map(q => q.get("pageNumber"))).toEqual(["1", "2", "1"])
    expect(queries[1].getAll("categoryIds")).toEqual(["cat", "home"])
    expect(queries[2].get("categoryId")).toBe("cat")
    expect(screen.getByText("20")).toBeInTheDocument()
    expect(screen.queryByRole("navigation", { name: "Pagination" })).not.toBeInTheDocument()
  })

  it("restores the viewer before reading, ignores catalog renames and restarts after a deletion", async () => {
    const user = useAuthStore.getState().user
    useAuthStore.setState({ hasHydrated: false, hasRestoredSession: false, isAuthenticated: false, user: undefined })
    localStorage.setItem("todos-cat-filter:viewer", '["cat","home"]')
    const queries = archiveApi([...Array.from({ length: 20 }, (_, i) => ({ ...work, id: String(i) })), home])
    render(<CompletedTasksPage />)
    expect(queries).toHaveLength(0)
    act(() => useAuthStore.setState({ hasHydrated: true, hasRestoredSession: true, isAuthenticated: true, user }))
    await screen.findByTestId("task-0")
    fireEvent.click(screen.getByRole("button", { name: "Next page" }))
    await screen.findByTestId("task-home")
    act(() => setCachedCategories([{ id: "cat", name: "Office" }, catalog[1]]))
    expect(queries).toHaveLength(2)
    act(() => setCachedCategories([catalog[0]]))
    await screen.findByTestId("task-0")
    expect(queries.map(q => q.get("pageNumber"))).toEqual(["1", "2", "1"])
    expect(queries[0].getAll("categoryIds")).toEqual(["cat", "home"])
    expect(queries[2].get("categoryId")).toBe("cat")
    expect(localStorage.getItem("todos-cat-filter:viewer")).toBe('["cat","home"]')
  })

  it("clamps a filtered page when another client removes the last result", async () => {
    localStorage.setItem("todos-cat-filter:viewer", '["cat"]')
    const requests = requestsWith(Promise.resolve(response(catalog)))
    render(<CompletedTasksPage />)
    await waitFor(() => expect(requests).toHaveLength(1))
    await act(async () => { requests[0].resolve(response({ items: [work], totalCount: 21 })) })
    fireEvent.click(screen.getByRole("button", { name: "Next page" }))
    await act(async () => { requests[1].resolve(response({ items: [], totalCount: 20 })) })
    expect(requests.map(r => r.config?.params.pageNumber)).toEqual([1, 2, 1])
    expect(requests[2].config?.params.categoryId).toBe("cat")
    await act(async () => { requests[2].resolve(response({ items: [work], totalCount: 20 })) })
    expect(screen.getByText("20")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Next page" })).not.toBeInTheDocument()
  })

  it("finds an only match beyond the first page and distinguishes no matches from an empty archive", async () => {
    const queries = archiveApi([...Array.from({ length: 20 }, (_, i) => ({ ...task, id: String(i) })), home])
    render(<CompletedTasksPage />)
    await screen.findByTestId("task-0")
    fireEvent.click(screen.getByRole("button", { name: "Choose categories" }))
    fireEvent.click(screen.getByRole("button", { name: "Work only" }))
    expect(await screen.findByText("No completed tasks in these categories")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Work or Home" }))
    expect(await screen.findByTestId("task-home")).toBeInTheDocument()
    expect(screen.getAllByRole("article")).toHaveLength(1)
    expect(queries).toHaveLength(3)
  })

  it("retries only the latest categories and date after a failure and ignores old responses", async () => {
    const requests = requestsWith(Promise.resolve(response(catalog)))
    render(<CompletedTasksPage />)
    await loadInitial(requests)
    fireEvent.click(screen.getByRole("button", { name: "Date A" }))
    await act(async () => { requests[1].resolve(todosResponse()) })
    fireEvent.click(screen.getByRole("button", { name: "Choose categories" }))
    fireEvent.click(screen.getByRole("button", { name: "Work only" }))
    fireEvent.click(screen.getByRole("button", { name: "Work or Home" }))
    expect(requests).toHaveLength(4)
    expect(requests[2].config?.signal?.aborted).toBe(true)
    expect(requests[3].config?.params).toEqual({ ...requests[1].config?.params, categoryIds: ["cat", "home"] })
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    await act(async () => { requests[3].reject(new Error("Offline")) })
    expect(screen.queryByTestId("task-one")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(requests[4].config?.params).toEqual(requests[3].config?.params)
    await act(async () => { requests[4].resolve(todosResponse([home])) })
    await act(async () => { requests[2].resolve(todosResponse([work])) })
    expect(screen.getByTestId("task-home")).toBeInTheDocument()
    expect(screen.queryByTestId("task-work")).not.toBeInTheDocument()
  })

  it("ignores an obsolete failure after clearing the filter", async () => {
    const requests = requestsWith(Promise.resolve(response(catalog)))
    render(<CompletedTasksPage />)
    await loadInitial(requests)
    fireEvent.click(screen.getByRole("button", { name: "Choose categories" }))
    fireEvent.click(screen.getByRole("button", { name: "Work only" }))
    expect(screen.queryByTestId("task-one")).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole("button", { name: "Clear category filter" }))
    expect(requests[1].config?.signal?.aborted).toBe(true)
    await act(async () => { requests[2].resolve(todosResponse([home])) })
    await act(async () => { requests[1].reject(new Error("Obsolete")) })
    expect(screen.getByTestId("task-home")).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load your completed tasks")).not.toBeInTheDocument()
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it.each(["empty", "failed"])("keeps the filter plate and cards mounted after late %s categories", async outcome => {
    const categories = deferred<AxiosResponse>()
    const requests = requestsWith(categories.promise)
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined)
    render(<CompletedTasksPage />)
    const card = await loadInitial(requests)
    const plate = screen.getByRole("heading", { name: "Quick filter" })
    expect(screen.getByRole("button", { name: "Date A" })).toBeInTheDocument()
    await act(async () => {
      if (outcome === "empty") categories.resolve(response([]))
      else categories.reject(new Error("Categories unavailable"))
    })
    expect(screen.getByRole("heading", { name: "Quick filter" })).toBe(plate)
    expect(screen.getByTestId("task-one")).toBe(card)
    expect(screen.getByRole("button", { name: "Date A" })).toBeInTheDocument()
    errorLog.mockRestore()
  })

  it("keeps current cards during a refresh and does not refetch categories for a date pick", async () => {
    const requests = requestsWith(Promise.resolve(response([{ id: "cat", name: "Work" }])))
    const { container } = render(<CompletedTasksPage />)
    const card = await loadInitial(requests)
    fireEvent.click(screen.getByRole("button", { name: "Date A" }))
    await waitFor(() => expect(requests).toHaveLength(2))
    expect(screen.getByTestId("task-one")).toBe(card)
    expect(screen.queryByTestId("skeleton")).not.toBeInTheDocument()
    expect(container.firstElementChild).toHaveAttribute("aria-busy", "true")
    await act(async () => { requests[1].resolve(todosResponse()) })
    expect(screen.getByTestId("task-one")).toBe(card)
    expect(container.firstElementChild).toHaveAttribute("aria-busy", "false")
    expect(vi.mocked(api.get).mock.calls.filter(([url]) => url.startsWith("/categories/"))).toHaveLength(1)
  })

  it("ignores an old response and its finally while a newer date request is pending", async () => {
    const requests = requestsWith(Promise.resolve(response([{ id: "cat", name: "Work" }])))
    const { container } = render(<CompletedTasksPage />)
    await loadInitial(requests)
    fireEvent.click(screen.getByRole("button", { name: "Date A" }))
    fireEvent.click(screen.getByRole("button", { name: "Date B" }))
    await waitFor(() => expect(requests).toHaveLength(3))
    expect(requests[1].config?.signal?.aborted).toBe(true)
    await act(async () => { requests[1].resolve(todosResponse([{ ...task, title: "Stale response" }])) })
    expect(screen.queryByText("Stale response")).not.toBeInTheDocument()
    expect(container.firstElementChild).toHaveAttribute("aria-busy", "true")
    await act(async () => { requests[2].resolve(todosResponse([{ ...task, title: "Latest response" }])) })
    expect(screen.getByText("Latest response")).toBeInTheDocument()
    expect(container.firstElementChild).toHaveAttribute("aria-busy", "false")
  })

  it("does not overwrite the latest results when the older response arrives last", async () => {
    const requests = requestsWith(Promise.resolve(response([{ id: "cat", name: "Work" }])))
    render(<CompletedTasksPage />)
    await loadInitial(requests)
    fireEvent.click(screen.getByRole("button", { name: "Date A" }))
    fireEvent.click(screen.getByRole("button", { name: "Date B" }))
    await waitFor(() => expect(requests).toHaveLength(3))
    await act(async () => { requests[2].resolve(todosResponse([{ ...task, title: "Latest response" }])) })
    await act(async () => { requests[1].resolve(todosResponse([{ ...task, title: "Stale response" }])) })
    expect(screen.getByText("Latest response")).toBeInTheDocument()
    expect(screen.queryByText("Stale response")).not.toBeInTheDocument()
  })

  it("guards the response after delayed author enrichment", async () => {
    const requests = requestsWith(Promise.resolve(response([{ id: "cat", name: "Work" }])))
    render(<CompletedTasksPage />)
    await loadInitial(requests)
    const authors = deferred<void>()
    vi.mocked(ensureFriendNames).mockReturnValueOnce(authors.promise)
    fireEvent.click(screen.getByRole("button", { name: "Date A" }))
    await act(async () => { requests[1].resolve(todosResponse([{ ...task, userId: "friend", isPublic: true, title: "Old enrichment" }])) })
    fireEvent.click(screen.getByRole("button", { name: "Date B" }))
    await act(async () => { requests[2].resolve(todosResponse([{ ...task, title: "Latest response" }])) })
    await act(async () => { authors.resolve() })
    expect(screen.getByText("Latest response")).toBeInTheDocument()
    expect(screen.queryByText("Old enrichment")).not.toBeInTheDocument()
  })

  it("aborts outstanding work on unmount", async () => {
    const requests = requestsWith(Promise.resolve(response([])))
    const { unmount } = render(<CompletedTasksPage />)
    await waitFor(() => expect(requests).toHaveLength(1))
    const signal = requests[0].config?.signal
    unmount()
    expect(signal?.aborted).toBe(true)
    await act(async () => { requests[0].resolve(todosResponse()) })
  })

  it("keeps successful results on a refresh failure and announces the error", async () => {
    const requests = requestsWith(Promise.resolve(response([{ id: "cat", name: "Work" }])))
    const { container } = render(<CompletedTasksPage />)
    const card = await loadInitial(requests)
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.mocked(api.put).mockResolvedValue(response({}))
    fireEvent.click(screen.getByRole("button", { name: "Reopen one" }))
    await waitFor(() => expect(requests).toHaveLength(2))
    await act(async () => { requests[1].reject(new Error("Network unavailable")) })
    expect(screen.getByTestId("task-one")).toBe(card)
    expect(container.firstElementChild).toHaveAttribute("aria-busy", "false")
    expect(useToastStore.getState().toasts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "error", title: "Couldn't refresh completed tasks" }),
    ]))
  })

  it.each(["reopen", "delete"])("locks only the changed task after %s until a read succeeds", async action => {
    const requests = requestsWith(Promise.resolve(response([])))
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.mocked(api.put).mockResolvedValue(response({}))
    vi.mocked(api.delete).mockResolvedValue(response(null))
    render(<CompletedTasksPage />)
    await act(async () => { requests[0].resolve(todosResponse([task, other])) })
    if (action === "delete") await confirmFirstDeletion()
    else clickButton("Reopen one")
    await waitFor(() => expect(requests).toHaveLength(2))
    await act(async () => { requests[1].reject(new Error("Refresh failed")) })

    fireEvent.keyDown(window, { key: "j" })
    fireEvent.keyDown(window, { key: " " })
    clickButton("Reopen one")
    expect(api.put).toHaveBeenCalledTimes(action === "reopen" ? 1 : 0)
    fireEvent.keyDown(window, { key: "Delete" })
    clickButton("Delete one")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByTestId("task-one").closest("[inert]")).not.toBeNull()
    expect(screen.getByText("Waiting for archive refresh")).toBeInTheDocument()
    clickButton("Delete two")
    expect(await screen.findByRole("dialog")).toHaveTextContent(other.title)
    clickButton("Cancel")
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())

    clickButton("Retry refresh")
    await act(async () => { requests[2].reject(new Error("Still offline")) })
    clickButton("Delete one")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    clickButton("Retry refresh")
    expect(requests.map(r => r.config?.params)).toEqual(Array(4).fill(requests[0].config?.params))
    await act(async () => { requests[3].resolve(todosResponse([other])) })
    expect(screen.queryByTestId("task-one")).not.toBeInTheDocument()
    expect(screen.queryByText("Waiting for archive refresh")).not.toBeInTheDocument()
    expect(screen.getByTestId("task-two")).toBeInTheDocument()
    expect(api.delete).toHaveBeenCalledTimes(action === "delete" ? 1 : 0)
    expect(api.put).toHaveBeenCalledTimes(action === "reopen" ? 1 : 0)
  })

  it("ignores a superseded read after overlapping owner and viewer reopens", async () => {
    const requests = requestsWith(Promise.resolve(response([])))
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.mocked(api.put).mockResolvedValue(response({}))
    const shared = { ...other, userId: "friend", isCompletedByViewer: true, ownerCompleted: false }
    vi.mocked(setViewerPreference).mockResolvedValue({
      todoId: shared.id, completedByViewer: false, hiddenByViewer: false, viewerCategoryId: null, ownerCompleted: false,
    })
    render(<CompletedTasksPage />)
    await act(async () => { requests[0].resolve(todosResponse([task, shared])) })
    clickButton("Reopen one")
    await waitFor(() => expect(requests).toHaveLength(2))
    clickButton("Reopen two")
    await waitFor(() => expect(requests).toHaveLength(3))
    expect(setViewerPreference).toHaveBeenCalledWith(shared.id, { completedByViewer: false })
    expect(requests[1].config?.signal?.aborted).toBe(true)
    await act(async () => { requests[2].reject(new Error("Refresh failed")) })
    await act(async () => { requests[1].resolve(todosResponse([shared])) })
    expect(screen.getByTestId("task-one").closest("[inert]")).not.toBeNull()
    expect(screen.getByTestId("task-two").closest("[inert]")).not.toBeNull()
    await act(async () => {
      clickButton("Reopen one")
      clickButton("Reopen two")
    })
    expect(api.put).toHaveBeenCalledTimes(1)
    expect(setViewerPreference).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getAllByRole("button", { name: "Retry refresh" })[0])
    await act(async () => { requests[3].resolve(todosResponse([])) })
    expect(screen.getByText("No completed tasks yet")).toBeInTheDocument()
  })

  it.each(["succeeds", "fails"])("keeps the second confirmation open when the first DELETE %s", async outcome => {
    const requests = requestsWith(Promise.resolve(response([])))
    const deletion = deferred<AxiosResponse>()
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.mocked(api.delete).mockReturnValueOnce(deletion.promise).mockResolvedValue(response(null))
    render(<CompletedTasksPage />)
    await act(async () => { requests[0].resolve(todosResponse([task, other])) })
    await confirmFirstDeletion()
    clickButton("Delete two")
    expect(await screen.findByRole("dialog")).toHaveTextContent(other.title)
    if (outcome === "fails") {
      await act(async () => { deletion.reject(new Error("Delete failed")) })
      expect(requests).toHaveLength(1)
    } else {
      await act(async () => { deletion.resolve(response(null)) })
      await act(async () => { requests[1].resolve(todosResponse([other])) })
    }
    expect(screen.getByRole("dialog")).toHaveTextContent(other.title)
    clickButton("Delete Task")
    expect(vi.mocked(api.delete).mock.calls.map(([url]) => url)).toEqual([
      "/todos/api/v1/todos/one", "/todos/api/v1/todos/two",
    ])
    await waitFor(() => expect(requests).toHaveLength(outcome === "fails" ? 2 : 3))
    await act(async () => { requests[requests.length - 1].resolve(todosResponse(outcome === "fails" ? [task] : [])) })
  })

  it("blocks repeated actions during DELETE and releases the task on refusal", async () => {
    const requests = requestsWith(Promise.resolve(response([])))
    const deletion = deferred<AxiosResponse>()
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.mocked(api.delete).mockReturnValueOnce(deletion.promise)
    render(<CompletedTasksPage />)
    await loadInitial(requests)
    await confirmFirstDeletion()
    clickButton("Delete one")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    fireEvent.keyDown(window, { key: "j" })
    fireEvent.keyDown(window, { key: " " })
    expect(api.put).not.toHaveBeenCalled()
    await act(async () => { deletion.reject(new Error("Delete failed")) })
    clickButton("Delete one")
    expect(await screen.findByRole("dialog")).toHaveTextContent(task.title)
    expect(api.delete).toHaveBeenCalledTimes(1)
  })

  it.each(["Date A", "Next page"])("keeps focus but suspends old card actions during %s", async control => {
    const requests = requestsWith(Promise.resolve(response([])))
    vi.mocked(api.put).mockResolvedValue(response({}))
    render(<CompletedTasksPage />)
    await act(async () => { requests[0].resolve(response({ items: [task], totalCount: 60 })) })
    const card = screen.getByTestId("task-one")
    const button = screen.getByRole("button", { name: control })
    button.focus()
    fireEvent.click(button)
    expect(button).toHaveFocus()
    expect(screen.getByTestId("task-one")).toBe(card)
    fireEvent.keyDown(window, { key: "j" })
    fireEvent.keyDown(window, { key: " " })
    clickButton("Reopen one")
    expect(api.put).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: "Delete" })
    clickButton("Delete one")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(card.closest("[inert]")).not.toBeNull()
    expect(screen.getByText("Updating completed tasks…")).toBeInTheDocument()
    await act(async () => { requests[1].resolve(response({ items: [other], totalCount: 60 })) })
    expect(button).toHaveFocus()
    expect(screen.queryByText("Updating completed tasks…")).not.toBeInTheDocument()
    expect(screen.getByTestId("task-two").closest("[inert]")).toBeNull()
    clickButton("Delete two")
    expect(await screen.findByRole("dialog")).toHaveTextContent(other.title)
  })

  it("retries an initial failure with the initial skeleton before showing results", async () => {
    const requests = requestsWith(Promise.resolve(response([])))
    render(<CompletedTasksPage />)
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    await act(async () => { requests[0].reject(new Error("Network unavailable")) })
    expect(screen.getByText("Couldn't load your completed tasks")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(screen.getAllByTestId("skeleton")).toHaveLength(20)
    await act(async () => { requests[1].resolve(todosResponse()) })
    expect(screen.getByText("Finished task")).toBeInTheDocument()
  })

  it("uses the latest date criteria when an unchanged card retains its old reopen callback", async () => {
    const requests = requestsWith(Promise.resolve(response([{ id: "cat", name: "Work" }])))
    vi.mocked(api.put).mockResolvedValue(response({}))
    render(<CompletedTasksPage />)
    await loadInitial(requests)
    fireEvent.click(screen.getByRole("button", { name: "Date B" }))
    await act(async () => { requests[1].resolve(todosResponse()) })
    fireEvent.click(screen.getByRole("button", { name: "Reopen one" }))
    await waitFor(() => expect(requests).toHaveLength(3))
    expect(requests[2].config?.params).toEqual(requests[1].config?.params)
    await act(async () => { requests[2].resolve(todosResponse()) })
  })

  it("does not show the previous account's results while the new account request is pending", async () => {
    const requests = requestsWith(Promise.resolve(response([])))
    render(<CompletedTasksPage />)
    await loadInitial(requests)
    act(() => { useAuthStore.setState({ user: { userId: "new-viewer", email: "new@example.test", firstName: "New", lastName: "Viewer" } }) })
    await waitFor(() => expect(requests).toHaveLength(2))
    expect(screen.queryByTestId("task-one")).not.toBeInTheDocument()
    expect(screen.getAllByTestId("skeleton")).toHaveLength(20)
    await act(async () => { requests[1].resolve(todosResponse([{ ...task, userId: "new-viewer", title: "New account task" }])) })
    expect(screen.getByText("New account task")).toBeInTheDocument()
  })

  it("shows a persistent retry state when a changed date request fails", async () => {
    const requests = requestsWith(Promise.resolve(response([{ id: "cat", name: "Work" }])))
    render(<CompletedTasksPage />)
    await loadInitial(requests)
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    fireEvent.click(screen.getByRole("button", { name: "Date A" }))
    await act(async () => { requests[1].reject(new Error("Network unavailable")) })
    expect(screen.queryByTestId("task-one")).not.toBeInTheDocument()
    expect(screen.getByText("Couldn't load your completed tasks")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await act(async () => { requests[2].resolve(todosResponse([{ ...task, title: "Date A results" }])) })
    expect(screen.getByText("Date A results")).toBeInTheDocument()
  })

  it("does not present page one as page two after a paging request fails", async () => {
    const requests = requestsWith(Promise.resolve(response([])))
    render(<CompletedTasksPage />)
    await act(async () => { requests[0].resolve(response({ items: [task], totalCount: 40 })) })
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    fireEvent.click(screen.getByRole("button", { name: "Next page" }))
    await act(async () => { requests[1].reject(new Error("Network unavailable")) })
    expect(screen.queryByTestId("task-one")).not.toBeInTheDocument()
    expect(screen.getByText("Couldn't load your completed tasks")).toBeInTheDocument()
    expect(requests[1].config?.params).toEqual(expect.objectContaining({ pageNumber: 2 }))
  })
})
