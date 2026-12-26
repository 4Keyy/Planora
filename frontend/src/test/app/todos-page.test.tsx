import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import TodosPage from "@/app/(app)/tasks/page"
import { api, fetchTaskById, setTaskHidden, setViewerPreference } from "@/lib/api"
import { ensureFriendNames } from "@/lib/friend-names"
import { useAuthStore } from "@/store/auth"
import { readFilter, writeFilter } from "@/utils/category-filter"
import { resetCategoriesCache } from "@/hooks/use-categories"
import type { Todo } from "@/types/todo"
import type { TaskFeedChangedPayload } from "@/lib/realtime/client"

const routerMocks = vi.hoisted(() => ({
  replace: vi.fn(),
}))

vi.mock("next/navigation", () => ({
  useRouter: () => routerMocks,
}))

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}))

// The live feed's resync signal, captured so a test can fire it (useRealtimeResync below).
const liveFeed = vi.hoisted(() => ({
  resync: undefined as (() => void) | undefined,
  change: undefined as ((signal: TaskFeedChangedPayload) => void) | undefined,
}))
vi.mock("@/lib/realtime/hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/realtime/hooks")>()),
  useFeedSync: (onChange: (signal: TaskFeedChangedPayload) => void) => { liveFeed.change = onChange },
  useRealtimeResync: (onResync: () => void) => {
    liveFeed.resync = onResync
  },
}))

vi.mock("@/lib/friend-names", () => ({
  ensureFriendNames: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/components/ui/masonry-columns", () => ({
  MasonryColumns: ({ items, renderItem, getKey }: any) => (
    <div>{items.map((item: any) => <div key={getKey(item)}>{renderItem(item)}</div>)}</div>
  ),
}))

vi.mock("@/components/todos/todo-card", () => ({
  TodoCard: ({ todo, onToggleHidden }: any) => (
    <article data-testid={`todo-${todo.id}`}>
      <span>{todo.title}</span>
      <button type="button" onClick={onToggleHidden}>
        {todo.hidden ? "Reveal" : "Hide"}
      </button>
    </article>
  ),
}))

vi.mock("@/components/todos/create-todo-panel", () => ({
  CreateTodoPanel: () => <div />,
}))

vi.mock("@/components/todos/edit-todo-modal", () => ({
  EditTodoModal: () => <div />,
}))

vi.mock("@/components/ui/confirm-dialog", () => ({
  ConfirmDialog: () => <div />,
}))

vi.mock("@/components/todos/category-filter-modal", () => ({
  CategoryFilterModal: ({ isOpen }: { isOpen: boolean }) => isOpen ? <div role="dialog">Filters</div> : null,
}))

vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  fetchTaskById: vi.fn(),
  setTaskHidden: vi.fn(),
  setViewerPreference: vi.fn(),
  parseApiResponse: (response: any) => response?.value ?? response?.data ?? response,
}))

const hiddenTodo: Todo = {
  id: "todo-hidden",
  userId: "00000000-0000-0000-0000-000000000000",
  title: "Hidden task",
  description: null,
  status: "",
  categoryId: "cat-1",
  categoryName: "Private",
  categoryColor: "#111827",
  categoryIcon: "Lock",
  dueDate: null,
  expectedDate: null,
  actualDate: null,
  priority: "",
  isPublic: false,
  isCompleted: false,
  hidden: true,
  completedAt: null,
  isOnTime: null,
  delay: null,
  tags: [],
  createdAt: "0001-01-01T00:00:00.000Z",
  updatedAt: null,
  sharedWithUserIds: [],
}

const fullTodo: Todo = {
  ...hiddenTodo,
  userId: "owner-1",
  title: "Shared project plan",
  description: "Sensitive implementation detail",
  status: "Pending",
  priority: "Medium",
  isPublic: true,
  hidden: false,
  tags: ["private"],
  createdAt: "2026-05-02T00:00:00.000Z",
  sharedWithUserIds: ["viewer-1"],
}

const resetAuth = () => {
  useAuthStore.setState({
    user: {
      userId: "viewer-1",
      email: "viewer@example.com",
      firstName: "Viewer",
      lastName: "User",
    },
    accessToken: "access-token",
    accessTokenExpiresAt: "2099-01-01T00:00:00.000Z",
    refreshTokenExpiresAt: "2099-01-01T00:00:00.000Z",
    roles: ["User"],
    emailVerified: true,
    isAuthenticated: true,
    hasHydrated: true,
    hasRestoredSession: true,
  })
}

const mockInitialRequests = () => {
  vi.mocked(api.get).mockImplementation((url: string, config?: any) => {
    if (url === "/todos/api/v1/todos" && config?.params?.isCompleted === false) {
      return Promise.resolve({ data: { items: [hiddenTodo], totalCount: 1 } })
    }

    if (url === "/todos/api/v1/todos" && config?.params?.isCompleted === true) {
      return Promise.resolve({ data: { items: [], totalCount: 0 } })
    }

    if (url === "/categories/api/v1/categories") {
      return Promise.resolve({ data: [] })
    }

    return Promise.reject(new Error(`unexpected GET ${url}`))
  })
}

describe("TodosPage hidden shared task privacy", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routerMocks.replace.mockReset()
    resetAuth()
    mockInitialRequests()
    vi.mocked(setViewerPreference).mockResolvedValue({
      todoId: hiddenTodo.id,
      hiddenByViewer: false,
      viewerCategoryId: hiddenTodo.categoryId ?? null,
      completedByViewer: null,
      ownerCompleted: false,
    })
    vi.mocked(fetchTaskById).mockResolvedValue(fullTodo)
  })

  it("shows active tasks when the saved category no longer exists without rewriting the saved selection", async () => {
    writeFilter("viewer-1", ["removed"])
    try {
      render(<TodosPage />)
      expect(await screen.findByText("Hidden task")).toBeInTheDocument()
      expect(screen.queryByText("No tasks in the selected categories")).not.toBeInTheDocument()
      expect(readFilter("viewer-1")).toEqual(["removed"])
    } finally {
      writeFilter("viewer-1", [])
    }
  })

  it("keeps keyboard navigation off hidden results until the saved filter can be resolved", async () => {
    resetCategoriesCache()
    writeFilter("viewer-1", ["cat-1"])
    const get = vi.mocked(api.get)
    const initial = get.getMockImplementation()!
    get.mockImplementation((url, config) =>
      url === "/categories/api/v1/categories" ? Promise.reject(new Error("Unavailable")) : initial(url, config))
    try {
      render(<TodosPage />)
      const clear = await screen.findByRole("button", { name: "Clear category filter" })
      expect(screen.queryByText("Hidden task")).not.toBeInTheDocument()
      expect(fireEvent.keyDown(document.body, { key: "ArrowDown" })).toBe(true)
      expect(readFilter("viewer-1")).toEqual(["cat-1"])
      fireEvent.click(clear)
      expect(await screen.findByText("Hidden task")).toBeInTheDocument()
      expect(readFilter("viewer-1")).toEqual([])
    } finally {
      cleanup()
      writeFilter("viewer-1", [])
      resetCategoriesCache()
    }
  })

  it("toggles F once per press and leaves typing and other dialogs alone", async () => {
    render(<TodosPage />)
    await screen.findByText("Hidden task")
    const key = { key: "f" }
    expect(fireEvent.keyDown(document.body, { ...key, isComposing: true })).toBe(true)
    const other = document.createElement("section")
    other.setAttribute("role", "dialog")
    document.body.append(other)
    try {
      expect(fireEvent.keyDown(other, key)).toBe(true)
    } finally {
      other.remove()
    }
    fireEvent.keyDown(document.body, key)
    fireEvent.keyDown(document.body, { ...key, repeat: true })
    expect(screen.getByRole("dialog")).toHaveTextContent("Filters")
    fireEvent.keyDown(document.body, key)
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("does not auto-hydrate hidden tasks during initial list load", async () => {
    render(<TodosPage />)

    expect(await screen.findByText("Hidden task")).toBeInTheDocument()
    expect(fetchTaskById).not.toHaveBeenCalled()
  })

  it("requests author names for public friend tasks without direct share rows", async () => {
    const publicFriendTodo: Todo = {
      ...fullTodo,
      id: "todo-public",
      title: "Public friend task",
      sharedWithUserIds: [],
    }
    vi.mocked(api.get).mockImplementation((url: string, config?: any) => {
      if (url === "/todos/api/v1/todos" && config?.params?.isCompleted === false) {
        return Promise.resolve({ data: { items: [publicFriendTodo], totalCount: 1 } })
      }

      if (url === "/todos/api/v1/todos" && config?.params?.isCompleted === true) {
        return Promise.resolve({ data: { items: [], totalCount: 0 } })
      }

      if (url === "/categories/api/v1/categories") {
        return Promise.resolve({ data: [] })
      }

      return Promise.reject(new Error(`unexpected GET ${url}`))
    })

    render(<TodosPage />)

    expect(await screen.findByText("Public friend task")).toBeInTheDocument()
    await waitFor(() => expect(ensureFriendNames).toHaveBeenCalled())
    const [friendIds] = vi.mocked(ensureFriendNames).mock.calls[0]
    expect(Array.from(friendIds as Set<string>)).toContain("owner-1")
  })

  it("hydrates one hidden task only after explicit reveal", async () => {
    render(<TodosPage />)

    fireEvent.click(await screen.findByRole("button", { name: "Reveal" }))

    await waitFor(() => {
      expect(setViewerPreference).toHaveBeenCalledWith(hiddenTodo.id, { hiddenByViewer: false })
      expect(fetchTaskById).toHaveBeenCalledWith(hiddenTodo.id, expect.any(AbortSignal))
      expect(screen.getByText("Shared project plan")).toBeInTheDocument()
    })
  })

  it("keeps a hidden shared task collapsed until reveal hydration completes", async () => {
    let resolveFetch!: (todo: Todo) => void
    vi.mocked(fetchTaskById).mockReturnValue(
      new Promise<Todo>((resolve) => {
        resolveFetch = resolve
      }),
    )

    render(<TodosPage />)

    fireEvent.click(await screen.findByRole("button", { name: "Reveal" }))

    await waitFor(() => {
      expect(setViewerPreference).toHaveBeenCalledWith(hiddenTodo.id, { hiddenByViewer: false })
      expect(fetchTaskById).toHaveBeenCalledWith(hiddenTodo.id, expect.any(AbortSignal))
    })

    expect(screen.getByRole("button", { name: "Reveal" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Hide" })).not.toBeInTheDocument()
    expect(screen.queryByText("Shared project plan")).not.toBeInTheDocument()

    resolveFetch(fullTodo)

    await waitFor(() => {
      expect(screen.getByText("Shared project plan")).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Hide" })).toBeInTheDocument()
    })
  })
})

describe("TodosPage active list paging", () => {
  const task = (id: string, overrides: Partial<Todo> = {}): Todo => ({
    ...fullTodo,
    id,
    userId: "viewer-1",
    title: `Task ${id}`,
    priority: "Low",
    isPublic: false,
    sharedWithUserIds: [],
    tags: [],
    ...overrides,
  })
  const pageOf = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => task(`t-${from + i}`))

  type ActivePage = { items: Todo[]; totalCount: number; pageSize?: number; hasNextPage?: boolean }
  const serveActivePages = (pages: Record<number, ActivePage>) => {
    vi.mocked(api.get).mockImplementation((url: string, config?: any) => {
      if (url === "/todos/api/v1/todos" && config?.params?.isCompleted === false) {
        const page = pages[config.params.pageNumber as number]
        return Promise.resolve({ data: page ?? { items: [], totalCount: 0 } })
      }
      if (url === "/todos/api/v1/todos" && config?.params?.isCompleted === true) {
        return Promise.resolve({ data: { items: [], totalCount: 0 } })
      }
      if (url === "/categories/api/v1/categories") {
        return Promise.resolve({ data: [] })
      }
      return Promise.reject(new Error(`unexpected GET ${url}`))
    })
  }
  const activeRequests = () =>
    vi.mocked(api.get).mock.calls
      .filter(([url, config]) => url === "/todos/api/v1/todos" && (config as any)?.params?.isCompleted === false)
      .map(([, config]) => (config as any).params as { pageNumber: number; pageSize: number })

  beforeEach(() => {
    vi.clearAllMocks()
    resetAuth()
    // A list this long mounts its cards in windows grown by an IntersectionObserver sentinel,
    // which jsdom does not have. The window itself is not under test here.
    vi.stubGlobal("IntersectionObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() { return [] }
    })
  })

  afterEach(() => {
    // Unmount before putting globals back: React 19 defers passive effects, and Testing Library's
    // own cleanup runs after this nested hook, so a last effect would otherwise meet the real
    // (missing) global. See docs/testing.md, "Vitest 5 and jest-dom 7 conventions".
    cleanup()
    vi.unstubAllGlobals()
  })

  it("restores the original order when hiding a card in a long list is refused", async () => {
    serveActivePages({ 1: { items: pageOf(1, 66), totalCount: 66 } })
    const request = Promise.withResolvers<Awaited<ReturnType<typeof setTaskHidden>>>()
    vi.mocked(setTaskHidden).mockReturnValueOnce(request.promise)
    render(<TodosPage />)
    const hide = (await screen.findAllByRole("button", { name: "Hide" }))[0]
    const order = () => screen.getAllByRole("article").map(row => row.getAttribute("data-testid"))
    const before = order()
    fireEvent.click(hide)
    expect(setTaskHidden).toHaveBeenCalledOnce()
    await waitFor(() => expect(order()[0]).not.toBe(before[0]))
    await act(async () => { request.reject(new Error("refused")) })
    await waitFor(() => expect(order()).toEqual(before))
    expect(fetchTaskById).not.toHaveBeenCalled()
  })

  it("observes the next window after the saved filter finally resolves", async () => {
    resetCategoriesCache()
    writeFilter("viewer-1", ["cat-1"])
    let finish!: () => void
    serveActivePages({ 1: { items: pageOf(1, 25), totalCount: 25 } })
    const get = vi.mocked(api.get)
    const fallback = get.getMockImplementation()!
    get.mockImplementation((url, config) => url === "/categories/api/v1/categories"
      ? new Promise(resolve => { finish = () => resolve({ data: [{ id: "cat-1", name: "Private" }] }) })
      : fallback(url, config))
    let scroll: (() => void) | undefined
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private callback: (entries: { isIntersecting: boolean }[]) => void, private options?: IntersectionObserverInit) {}
      observe() {
        if (this.options?.rootMargin === "600px 0px") scroll = () => this.callback([{ isIntersecting: true }])
      }
      unobserve() {}
      disconnect() {}
    })
    try {
      await act(async () => { render(<TodosPage />) })
      expect(screen.queryAllByRole("article")).toHaveLength(0)
      await act(async () => finish())
      expect(await screen.findAllByRole("article")).toHaveLength(24)
      expect(scroll).toBeDefined()
      act(() => scroll!())
      expect(screen.getAllByRole("article")).toHaveLength(25)
    } finally {
      writeFilter("viewer-1", [])
      act(() => resetCategoriesCache())
    }
  })

  it("reads past the server's 100-row page cap until the last page", async () => {
    serveActivePages({
      1: { items: pageOf(1, 100), totalCount: 150, pageSize: 100, hasNextPage: true },
      2: { items: [...pageOf(101, 49), task("t-last", { title: "Last page urgent task", priority: "Urgent" })], totalCount: 150, pageSize: 100, hasNextPage: false },
    })

    render(<TodosPage />)

    expect(await screen.findByText("Last page urgent task")).toBeInTheDocument()
    expect(activeRequests()).toEqual([
      { pageNumber: 1, pageSize: 100, isCompleted: false },
      { pageNumber: 2, pageSize: 100, isCompleted: false },
    ])
  })

  it("stops at the total when the server sends no page metadata", async () => {
    serveActivePages({
      1: { items: pageOf(1, 100), totalCount: 130 },
      2: { items: [...pageOf(101, 29), task("t-tail", { title: "Tail task", priority: "Urgent" })], totalCount: 130 },
    })

    render(<TodosPage />)

    expect(await screen.findByText("Tail task")).toBeInTheDocument()
    expect(activeRequests().map((params) => params.pageNumber)).toEqual([1, 2])
  })

  it("shows a task once when it shifts across a page boundary while paging", async () => {
    const shifted = task("t-shifted", { title: "Shifted urgent task", priority: "Urgent" })
    serveActivePages({
      1: { items: [...pageOf(1, 99), shifted], totalCount: 120, pageSize: 100, hasNextPage: true },
      2: { items: [shifted, ...pageOf(100, 19)], totalCount: 120, pageSize: 100, hasNextPage: false },
    })

    render(<TodosPage />)

    expect(await screen.findByText("Shifted urgent task")).toBeInTheDocument()
    expect(screen.getAllByTestId("todo-t-shifted")).toHaveLength(1)
  })
})

describe("TodosPage live feed resync", () => {
  const change = (action: string) => liveFeed.change!({
    taskId: hiddenTodo.id, actorId: "owner-1", action, timestamp: "2026-10-25T13:00:00Z",
  })
  const other = { ...fullTodo, id: "other", title: "Other task" }
  const finished = { ...other, id: "done", title: "Filed", status: "Done", isCompleted: true }
  const serve = (active: () => Promise<Todo[]>, done: () => Promise<Todo[]> = async () => []) => {
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === "/categories/api/v1/categories") return { data: [] }
      const { isCompleted } = config?.params as { isCompleted: boolean }
      const items = await (isCompleted ? done() : active())
      return { data: { items, totalCount: items.length } }
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    resetAuth()
    mockInitialRequests()
    liveFeed.resync = undefined
    liveFeed.change = undefined
    vi.mocked(fetchTaskById).mockReset()
  })

  it.each([404, 403, 503, undefined])("only drops a task on confirmed absence or lost access (%s)", async status => {
    render(<TodosPage />)
    await screen.findByText("Hidden task")
    vi.mocked(fetchTaskById).mockRejectedValue({ response: { status } })
    await act(async () => change("task.updated"))
    if (status === 404 || status === 403) {
      expect(screen.queryByText("Hidden task")).toBeNull()
    } else {
      expect(screen.getByText("Hidden task")).toBeInTheDocument()
      vi.mocked(fetchTaskById).mockResolvedValue(fullTodo)
      await act(async () => change("task.updated"))
      expect(screen.getByText(fullTodo.title)).toBeInTheDocument()
    }
  })

  it("keeps a personal completion in the archive when the author edits an open task", async () => {
    const archived = { ...fullTodo, isCompletedByViewer: true, isCompleted: true, status: "Done" }
    serve(async () => [other], async () => [archived])
    render(<TodosPage />)
    await screen.findByText("Other task")
    vi.mocked(fetchTaskById).mockResolvedValue({ ...fullTodo, isCompletedByViewer: true })
    await act(async () => change("task.updated"))
    expect(screen.queryByText(fullTodo.title)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Completed/ }))
    expect(screen.getByText(fullTodo.title)).toBeInTheDocument()
  })

  it("keeps a remote deletion while accepting unrelated rows from the older active read", async () => {
    render(<TodosPage />)
    await screen.findByText("Hidden task")
    let finish!: (items: Todo[]) => void
    serve(() => new Promise(resolve => { finish = resolve }))
    await act(async () => liveFeed.resync!())
    await act(async () => change("task.deleted"))
    expect(screen.queryByTestId("todo-todo-hidden")).toBeNull()
    await act(async () => finish([hiddenTodo, other]))
    expect(screen.getByText("Other task")).toBeInTheDocument()
    expect(screen.queryByTestId("todo-todo-hidden")).toBeNull()
  })

  it("does not revive a deleted task after a detail read waits for the author", async () => {
    render(<TodosPage />)
    await screen.findByText("Hidden task")
    let finish!: () => void
    vi.mocked(fetchTaskById).mockResolvedValue(fullTodo)
    vi.mocked(ensureFriendNames).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await act(async () => change("task.updated"))
    await act(async () => change("task.deleted"))
    await act(async () => finish())
    expect(screen.queryByTestId("todo-todo-hidden")).toBeNull()
  })

  it("keeps a newer detail while an earlier resync finishes", async () => {
    render(<TodosPage />)
    await screen.findByText("Hidden task")
    let finish!: (items: Todo[]) => void
    serve(() => new Promise(resolve => { finish = resolve }))
    await act(async () => liveFeed.resync!())
    vi.mocked(fetchTaskById).mockResolvedValue(fullTodo)
    await act(async () => change("task.updated"))
    expect(screen.getByText(fullTodo.title)).toBeInTheDocument()
    await act(async () => finish([hiddenTodo, other]))
    expect(screen.getByText("Other task")).toBeInTheDocument()
    expect(screen.getByText(fullTodo.title)).toBeInTheDocument()
  })

  it("ignores older active and completed responses after a newer resync finishes", async () => {
    render(<TodosPage />)
    await screen.findByText("Hidden task")
    let active!: (items: Todo[]) => void
    let done!: (items: Todo[]) => void
    serve(() => new Promise(resolve => { active = resolve }), () => new Promise(resolve => { done = resolve }))
    await act(async () => liveFeed.resync!())
    serve(async () => [other], async () => [finished])
    await act(async () => liveFeed.resync!())
    await act(async () => { active([hiddenTodo]); done([]) })
    expect(screen.queryByText("Hidden task")).toBeNull()
    expect(screen.getByText("Other task")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Completed/ }))
    expect(screen.getByText("Filed")).toBeInTheDocument()
  })

  it.each(["active", "completed"])("distinguishes unknown %s from zero and retries just that list", async (list) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    try {
      const fail = async () => { throw new Error("offline") }
      const empty = async () => []
      serve(list === "active" ? fail : empty, list === "completed" ? fail : empty)
      await act(async () => { render(<TodosPage />) })
      expect(screen.queryByText("No tasks yet")).toBeNull()
      expect(screen.getByText(`${list} count unavailable`)).toBeInTheDocument()
      const retry = screen.getByRole("button", { name: `Retry ${list} tasks` })
      serve(empty, empty)
      vi.mocked(api.get).mockClear()
      await act(async () => { fireEvent.click(retry) })
      expect(api.get).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos",
        expect.objectContaining({ params: expect.objectContaining({ isCompleted: list === "completed" }) }))
      expect(screen.getByText("No tasks yet")).toBeInTheDocument()
      expect(screen.queryByText(/count unavailable/)).toBeNull()
      expect(retry).not.toBeInTheDocument()
    } finally {
      error.mockRestore()
    }
  })

  it("never uses a previous viewer's successful lists as fallback for a failed load", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    try {
      serve(async () => [other], async () => [finished])
      render(<TodosPage />)
      fireEvent.click(await screen.findByRole("button", { name: /Completed/ }))
      expect(screen.getByText("Filed")).toBeInTheDocument()
      const fail = async () => { throw new Error("offline") }
      serve(fail, fail)
      const user = useAuthStore.getState().user!
      await act(async () => { useAuthStore.setState({ user: { ...user, userId: "viewer-2" } }) })
      expect(screen.queryAllByRole("article")).toHaveLength(0)
      expect(screen.queryByRole("button", { name: /Completed/ })).toBeNull()
      expect(screen.getAllByRole("button", { name: /Retry .* tasks/ })).toHaveLength(2)
    } finally {
      error.mockRestore()
    }
  })

  it("keeps both rows and the done count through a failed refresh, then recovers", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    try {
      serve(async () => [other], async () => [finished])
      render(<TodosPage />)
      fireEvent.click(await screen.findByRole("button", { name: /Completed/ }))
      expect(screen.getByText("Filed")).toBeInTheDocument()
      const fail = async () => { throw new Error("offline") }
      serve(fail, fail)
      await act(async () => liveFeed.resync!())
      expect(screen.getByText("Other task")).toBeInTheDocument()
      expect(screen.getByRole("button", { name: /Completed/ })).toHaveTextContent("1")
      expect(screen.getByText("Filed")).toBeInTheDocument()
      expect(screen.getAllByRole("button", { name: /Retry .* tasks/ })).toHaveLength(2)
      serve(async () => [], async () => [])
      await act(async () => liveFeed.resync!())
      expect(screen.getByText("No tasks yet")).toBeInTheDocument()
      expect(screen.queryByRole("button", { name: /Retry .* tasks/ })).toBeNull()
    } finally {
      error.mockRestore()
    }
  })

  it("reads the whole list again when the live feed may have missed changes", async () => {
    render(<TodosPage />)
    expect(await screen.findByText("Hidden task")).toBeInTheDocument()
    const reads = () => vi.mocked(api.get).mock.calls.filter(([url, config]) =>
      url === "/todos/api/v1/todos" && (config as any)?.params?.isCompleted === false).length
    const before = reads()

    await act(async () => liveFeed.resync!())

    await waitFor(() => expect(reads()).toBe(before + 1))
    expect(vi.mocked(api.get).mock.calls.filter(([url, config]) =>
      url === "/todos/api/v1/todos" && (config as any)?.params?.isCompleted === true).length).toBeGreaterThanOrEqual(2)
  })
})

describe("TodosPage failure logging", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetAuth()
  })

  it("logs a failed load without the request's bearer token", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    try {
      vi.mocked(api.get).mockImplementation((url: string, config?: any) => {
        if (url === "/todos/api/v1/todos" && config?.params?.isCompleted === false) {
          return Promise.reject({
            isAxiosError: true,
            name: "AxiosError",
            message: "Request failed with status code 503",
            response: { status: 503 },
            config: { method: "get", url, headers: { Authorization: "Bearer page-secret-token" } },
          })
        }
        if (url === "/todos/api/v1/todos") return Promise.resolve({ data: { items: [], totalCount: 0 } })
        if (url === "/categories/api/v1/categories") return Promise.resolve({ data: [] })
        return Promise.reject(new Error(`unexpected GET ${url}`))
      })

      render(<TodosPage />)

      await waitFor(() => expect(consoleError).toHaveBeenCalledWith(
        "Failed to fetch active todos:",
        expect.objectContaining({ status: 503, method: "GET", url: "/todos/api/v1/todos" }),
      ))
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain("page-secret-token")
    } finally {
      consoleError.mockRestore()
    }
  })
})
