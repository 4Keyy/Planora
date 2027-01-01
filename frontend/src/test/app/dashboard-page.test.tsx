import { resetCategoriesCache } from "@/hooks/use-categories"
import { realtime } from "@/lib/realtime/client"
import { act, fireEvent, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { HTMLAttributes, ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import DashboardPage from "@/app/(app)/dashboard/page"
import { api, duplicateTodo, fetchTaskById, joinTodo, leaveTodo, setTaskHidden, setViewerPreference } from "@/lib/api"
import { REVEAL_WAIT_MS } from "@/hooks/use-task-visibility"
import { getCachedCategories, setCachedCategories } from "@/hooks/use-categories"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import type { Category } from "@/types/category"
import { addDays, localDay, viewerTimeZone } from "@/lib/calendar-date"
import { getTaskStatistics, type TaskStatistics } from "@/lib/task-statistics-summary"
import { useAuthStore } from "@/store/auth"
import { PRIORITY_SETTLE_MS } from "@/hooks/use-priority-writer"
import { useToastStore } from "@/store/toast"
import { TodoPriority, TodoStatus, type CreateTodoPayload, type Todo, type UpdateTodoPayload } from "@/types/todo"

// The dashboard reads three things — the active page, the week's completed tasks and the
// categories — and acts on cards through handlers it hands to each card. Cards, the create panel
// and the editor are stand-ins that expose those handlers as buttons.
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/dashboard" }))
vi.mock("next/link", () => ({
  default: ({ href, children, onKeyDown, onFocus, tabIndex, title, "aria-label": label }: HTMLAttributes<HTMLAnchorElement> & { href: string }) =>
    <a href={href} title={title} aria-label={label} onKeyDown={onKeyDown} onFocus={onFocus} tabIndex={tabIndex}>{children}</a>,
}))

const live = vi.hoisted(() => ({ feed: undefined as ((signal: { actorId?: string }) => void) | undefined }))
vi.mock("@/lib/realtime/hooks", () => ({
  useFeedSync: (onSignal: (signal: { actorId?: string }) => void) => { live.feed = onSignal },
  useRealtimeResync: vi.fn(),
}))
vi.mock("@/lib/friend-names", () => ({ ensureFriendNames: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/hooks/use-warm-editor", () => ({ useWarmEditor: vi.fn() }))
vi.mock("@/lib/task-statistics-summary", () => ({ getTaskStatistics: vi.fn() }))

vi.mock("@/components/ui/masonry-columns", () => ({
  MasonryColumns: <T,>({ items, renderItem, getKey }: { items: T[]; renderItem: (item: T) => ReactNode; getKey: (item: T) => string }) => (
    <div>{items.map((item) => <div key={getKey(item)}>{renderItem(item)}</div>)}</div>
  ),
}))

type CardProps = {
  todo: Todo
  onToggleHidden: () => Promise<void>
  rowProps?: HTMLAttributes<HTMLElement>
  onComplete: () => void
  onDelete: () => void
  onEdit: () => void
  onJoin?: () => Promise<void>
  onPriority?: (level: number) => void
}
vi.mock("@/components/todos/todo-card", () => ({
  TodoCard: ({ todo, rowProps, onComplete, onDelete, onEdit, onJoin, onPriority, onToggleHidden }: CardProps) => (
    <article aria-label={todo.title} data-priority={todo.priority} {...rowProps}>
      <button type="button" onClick={onToggleHidden}>{todo.hidden ? "Reveal" : "Hide"}</button>
      <button type="button" onClick={onComplete}>Complete</button>
      <button type="button" onClick={onDelete}>Delete</button>
      <button type="button" onClick={onEdit}>Edit</button>
      {onJoin && <button type="button" onClick={() => void onJoin()}>Join</button>}
      {onPriority && <button type="button" onClick={() => onPriority(5)}>Priority 5</button>}
    </article>
  ),
}))

// `CreateTodoPanel` is the page's one `next/dynamic` import.
type PanelProps = {
  isOpen: boolean
  categories: Category[]
  onDeleteCategory: (id: string) => Promise<void>
  onSubmit: (payload: CreateTodoPayload) => Promise<void>
}
const panel = vi.hoisted(() => ({ props: undefined as PanelProps | undefined }))
vi.mock("next/dynamic", () => ({
  default: () => function CreatePanel(props: PanelProps) {
    panel.props = props
    return <div data-testid="create-panel" data-open={String(props.isOpen)} />
  },
}))
type EditorProps = {
  todo: Todo
  onSave: (payload: UpdateTodoPayload) => Promise<void>
  onSaveViewerPreference: (preference: { viewerCategoryId: string | null }) => Promise<void>
  onDeleteCategory: (id: string) => Promise<void>
  onStartWork?: () => Promise<void>
  onLeave?: () => Promise<void>
  onDuplicate?: () => Promise<void>
}
const editor = vi.hoisted(() => ({ props: undefined as EditorProps | undefined }))
vi.mock("@/components/todos/edit-todo-modal/lazy", () => ({
  LazyEditTodoModal: (props: EditorProps) => {
    editor.props = props
    return <div role="dialog" aria-label={`Editing ${props.todo.title}`} />
  },
}))

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  parseApiResponse: (data: unknown) => data,
  fetchTaskById: vi.fn(),
  setViewerPreference: vi.fn(),
  setTaskHidden: vi.fn(),
  joinTodo: vi.fn(),
  leaveTodo: vi.fn(),
  duplicateTodo: vi.fn(),
}))

const ME = "user-me"
const FRIEND = "user-friend"

const day = (offset: number) => {
  const [y, m, d] = localDay().split("-").map(Number)
  const at = new Date(Date.UTC(y, m - 1, d + offset))
  return at.toISOString().slice(0, 10) + "T00:00:00Z"
}

const task = (overrides: Partial<Todo> = {}): Todo => ({
  id: "t-1",
  userId: ME,
  title: "Write the report",
  description: null,
  status: TodoStatus.Pending,
  categoryId: null,
  dueDate: null,
  expectedDate: null,
  actualDate: null,
  priority: TodoPriority.Medium,
  isPublic: false,
  isCompleted: false,
  hidden: false,
  completedAt: null,
  isOnTime: null,
  delay: null,
  tags: [],
  createdAt: "2026-10-20T09:00:00Z",
  updatedAt: null,
  sharedWithUserIds: [],
  ...overrides,
})

let active: Todo[] = []
let completed: Todo[] = []
let failActive = false
const reads: number[] = []
const answers: Promise<{ data: { items: Todo[]; totalCount: number } }>[] = []
const weekAnswers: typeof answers = []
type ListParams = {
  isCompleted: boolean
  completedFrom?: string
  completedTo?: string
  pageNumber: number
  pageSize: number
  includeSubtasks?: boolean
}
const weekReads: ListParams[] = []

function deferPage(queue = answers) {
  let resolve!: (value: { data: { items: Todo[]; totalCount: number } }) => void
  let reject!: (error: Error) => void
  queue.push(new Promise((ok, fail) => { resolve = ok; reject = fail }))
  return {
    show: (items: Todo[], totalCount = items.length) => resolve({ data: { items, totalCount } }),
    fail: () => reject(new Error("Late failure")),
  }
}

beforeEach(() => {
  resetCategoriesCache()
  vi.mocked(getTaskStatistics).mockReset().mockRejectedValue({ isAxiosError: true, response: { status: 404 } })
  active = []
  completed = []
  failActive = false
  reads.length = answers.length = 0
  weekReads.length = weekAnswers.length = 0
  router.push.mockReset()
  router.replace.mockReset()
  panel.props = undefined
  live.feed = undefined
  sessionStorage.clear()
  useToastStore.setState({ toasts: [] })
  vi.mocked(api.get).mockReset().mockImplementation(async (url, config) => {
    if (url === "/categories/api/v1/categories") return { data: [] }
    const params = config?.params as ListParams
    if (params.isCompleted) {
      weekReads.push(params)
      if (weekAnswers.length) return weekAnswers.shift()!
      const { completedFrom, completedTo, pageNumber, pageSize } = params
      const matches = completed.filter(t => (!completedFrom || t.completedAt! >= completedFrom)
        && (!completedTo || t.completedAt! <= completedTo))
      return { data: { items: matches.slice((pageNumber - 1) * pageSize, pageNumber * pageSize), totalCount: matches.length } }
    }
    const page = params.pageNumber
    reads.push(page)
    if (answers.length) return answers.shift()!
    if (failActive) throw new Error("The task service is unavailable")
    return { data: { items: active.slice((page - 1) * 6, page * 6), totalCount: active.length } }
  })
  vi.mocked(api.post).mockReset()
  vi.mocked(api.put).mockReset()
  vi.mocked(api.delete).mockReset().mockResolvedValue({ data: null })
  vi.mocked(setViewerPreference).mockReset()
  for (const fn of [fetchTaskById, setTaskHidden, joinTodo, leaveTodo, duplicateTodo]) vi.mocked(fn).mockReset()
  editor.props = undefined
  useAuthStore.setState({
    user: { userId: ME, email: "me@example.com", firstName: "Grace", lastName: "Hopper" },
    accessToken: "access-token",
    accessTokenExpiresAt: "2099-01-01T00:00:00.000Z",
    refreshTokenExpiresAt: "2099-01-01T00:00:00.000Z",
    isAuthenticated: true,
    hasHydrated: true,
    hasRestoredSession: true,
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const toastTitles = () => useToastStore.getState().toasts.map((t) => t.title)

describe("Dashboard", () => {
  it("removes the open shared task and card when access is revoked", async () => {
    const feed = vi.spyOn(realtime, "on")
    active = [task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true })]
    vi.mocked(fetchTaskById).mockRejectedValueOnce({ response: { status: 403 } })
    render(<DashboardPage />)
    const row = await screen.findByRole("article", { name: "Their task" })
    await userEvent.setup().click(within(row).getByRole("button", { name: "Edit" }))
    const modal = await screen.findByRole("dialog", { name: "Editing Their task" })
    active = []
    act(() => {
      for (const [event, notify] of feed.mock.calls) {
        if (event === "TaskFeedChanged") notify({ taskId: "f-1", actorId: "user-friend", action: "task.updated", timestamp: "" })
      }
    })
    await waitFor(() => expect(modal).not.toBeInTheDocument())
    expect(row).not.toBeInTheDocument()
    expect(fetchTaskById).toHaveBeenCalledOnce()
  })

  it("reads the active page, the week's completed tasks and the categories", async () => {
    active = [task()]
    render(<DashboardPage />)

    expect(await screen.findByRole("article", { name: "Write the report" })).toBeInTheDocument()
    const calls = vi.mocked(api.get).mock.calls.map(([url, config]) => [url, (config as { params?: object })?.params])
    expect(calls).toContainEqual(["/todos/api/v1/todos", expect.objectContaining({ pageNumber: 1, status: "Todo,InProgress", isCompleted: false })])
    expect(calls).toContainEqual(["/todos/api/v1/todos", expect.objectContaining({ isCompleted: true, includeSubtasks: true })])
    expect(calls).toContainEqual(["/categories/api/v1/categories", undefined])
  })

  it("counts what is late, what is due today and what is shared, and each count opens Tasks", async () => {
    const user = userEvent.setup()
    active = [
      task({ id: "late", title: "Late one", dueDate: day(-2) }),
      task({ id: "today", title: "Today one", dueDate: day(0) }),
      task({ id: "shared", title: "Shared one", isPublic: true }),
      task({ id: "masked", title: "Hidden task", hidden: true, isPublic: false,
        hasSharedAudience: true, sharedWithUserIds: [] }),
      task({ id: "later", title: "Later one", dueDate: day(5), sharedWithUserIds: [FRIEND] }),
    ]
    render(<DashboardPage />)

    await screen.findByRole("article", { name: "Late one" })
    const overdue = screen.getByRole("button", { name: /overdue/ })
    expect(overdue).toHaveTextContent("1")
    expect(screen.getByRole("button", { name: /due today/ })).toHaveTextContent("1")
    expect(screen.getByRole("button", { name: /shared/ })).toHaveTextContent("3")

    await user.click(overdue)
    expect(router.push).toHaveBeenCalledWith("/tasks")
  })

  it("completes its own task: the card leaves and the list says so", async () => {
    const user = userEvent.setup()
    active = [task()]
    vi.mocked(api.put).mockResolvedValue({ data: task({ status: TodoStatus.Done, isCompleted: true }) })
    render(<DashboardPage />)

    const card = await screen.findByRole("article", { name: "Write the report" })
    await user.click(within(card).getByRole("button", { name: "Complete" }))

    await waitFor(() => expect(screen.queryByRole("article", { name: "Write the report" })).not.toBeInTheDocument())
    expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "done" })
    expect(toastTitles()).toContain("Task completed")
  })

  it("completes a friend's shared task for the viewer only", async () => {
    const user = userEvent.setup()
    active = [task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true })]
    vi.mocked(setViewerPreference).mockResolvedValue({ completedByViewer: true, ownerCompleted: false } as Awaited<ReturnType<typeof setViewerPreference>>)
    render(<DashboardPage />)

    await user.click(within(await screen.findByRole("article", { name: "Their task" })).getByRole("button", { name: "Complete" }))

    await waitFor(() => expect(setViewerPreference).toHaveBeenCalledWith("f-1", { completedByViewer: true }))
    expect(api.put).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole("article", { name: "Their task" })).not.toBeInTheDocument())
  })

  it("does not touch a friend's task the author already closed, and says why", async () => {
    const user = userEvent.setup()
    active = [task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true, ownerCompleted: true })]
    render(<DashboardPage />)

    await user.click(within(await screen.findByRole("article", { name: "Their task" })).getByRole("button", { name: "Complete" }))

    expect(toastTitles()).toContain("Couldn't reopen task")
    expect(setViewerPreference).not.toHaveBeenCalled()
    expect(screen.getByRole("article", { name: "Their task" })).toBeInTheDocument()
  })

  it("keeps the card when the server refuses to complete it", async () => {
    const user = userEvent.setup()
    active = [task()]
    vi.mocked(api.put).mockRejectedValue(new Error("Conflict"))
    render(<DashboardPage />)

    await user.click(within(await screen.findByRole("article", { name: "Write the report" })).getByRole("button", { name: "Complete" }))

    await waitFor(() => expect(toastTitles()).toContain("Couldn't update task"))
    expect(screen.getByRole("article", { name: "Write the report" })).toBeInTheDocument()
  })

  it("deletes behind an undo window: Undo puts the card back without a request", async () => {
    const user = userEvent.setup()
    active = [task(), task({ id: "t-2", title: "Call the venue" })]
    render(<DashboardPage />)

    await user.click(within(await screen.findByRole("article", { name: "Call the venue" })).getByRole("button", { name: "Delete" }))
    expect(screen.queryByRole("article", { name: "Call the venue" })).not.toBeInTheDocument()

    const offer = useToastStore.getState().toasts.find((t) => t.title === "Task deleted")
    expect(offer?.action?.label).toBe("Undo")
    act(() => offer!.action!.onClick())

    expect(await screen.findByRole("article", { name: "Call the venue" })).toBeInTheDocument()
    expect(api.delete).not.toHaveBeenCalled()
  })

  it("sends the deletion when the page is left inside the window", async () => {
    const user = userEvent.setup()
    active = [task()]
    const { unmount } = render(<DashboardPage />)

    await user.click(within(await screen.findByRole("article", { name: "Write the report" })).getByRole("button", { name: "Delete" }))
    unmount()

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/todos/api/v1/todos/t-1"))
  })

  it("creates a task from the panel and shows it before the page is read again", async () => {
    active = [task()]
    render(<DashboardPage />)
    await screen.findByRole("article", { name: "Write the report" })
    vi.mocked(api.post).mockResolvedValue({ data: task({ id: "t-new", title: "Book the train" }) })
    // The page is read again in the background; until that answer comes, the new card shows.
    const read = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockImplementation((url, config) =>
      url === "/todos/api/v1/todos" ? new Promise(() => undefined) : read(url, config))

    await act(() => panel.props!.onSubmit({ title: "Book the train", priority: 3 } as CreateTodoPayload))

    expect(api.post).toHaveBeenCalledWith("/todos/api/v1/todos", { title: "Book the train", priority: 3 })
    expect(await screen.findByRole("article", { name: "Book the train" })).toBeInTheDocument()
    expect(toastTitles()).toContain("Task created")
  })

  it("explains a failed load and reads the page again on Try again", async () => {
    const user = userEvent.setup()
    failActive = true
    render(<DashboardPage />)

    expect(await screen.findByText("Couldn't load your tasks")).toBeInTheDocument()
    expect(screen.getByText("The task service is unavailable")).toBeInTheDocument()

    failActive = false
    active = [task()]
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("article", { name: "Write the report" })).toBeInTheDocument()
  })

  it("keeps active counts unknown through a failed first read and shows them after retry", async () => {
    const first = deferPage()
    const user = userEvent.setup()
    render(<DashboardPage />)
    await waitFor(() => expect(reads).toEqual([1]))
    const unknown = () => {
      expect(screen.queryByRole("heading", { name: /You have 0 open tasks/ })).toBeNull()
      expect(screen.getByRole("heading", { name: "Active tasks count unavailable" })).toBeInTheDocument()
      for (const label of ["overdue", "due today", "shared"]) {
        expect(screen.getByRole("button", { name: `Count unavailable for ${label}` })).toHaveTextContent("—")
      }
    }
    unknown()
    await act(async () => first.fail())
    expect(screen.getByText("Couldn't load your tasks")).toBeInTheDocument()
    unknown()
    expect(screen.getByText("completed")).toBeInTheDocument()
    active = [task({ dueDate: day(-1) })]
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("heading", { name: "You have 1 open task." })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /overdue/ })).toHaveTextContent("1")
    expect(screen.getByRole("button", { name: /due today/ })).toHaveTextContent("0")
  })

  it("waits for a confirmed empty list before opening the first task panel", async () => {
    sessionStorage.setItem("planora-first-run", "1")
    failActive = true
    await act(async () => { render(<DashboardPage />) })
    expect(screen.getByText("Couldn't load your tasks")).toBeInTheDocument()
    expect(screen.getByTestId("create-panel")).toHaveAttribute("data-open", "false")
    failActive = false
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Welcome to Planora")).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId("create-panel")).toHaveAttribute("data-open", "true"))
  })

  it("welcomes a new account and opens the panel for its first task", async () => {
    sessionStorage.setItem("planora-first-run", "1")
    render(<DashboardPage />)

    expect(await screen.findByText("Welcome to Planora")).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId("create-panel")).toHaveAttribute("data-open", "true"))
  })

  it("says there is nothing open once everything is done", async () => {
    render(<DashboardPage />)

    expect(await screen.findByText("Nothing open right now")).toBeInTheDocument()
  })

  it("opens the editor from a card", async () => {
    const user = userEvent.setup()
    active = [task()]
    render(<DashboardPage />)

    await user.click(within(await screen.findByRole("article", { name: "Write the report" })).getByRole("button", { name: "Edit" }))

    expect(await screen.findByRole("dialog", { name: "Editing Write the report" })).toBeInTheDocument()
  })

  it("coalesces updates from the same account on another device and refreshes again for a friend", async () => {
    active = [task()]
    render(<DashboardPage />)
    await screen.findByRole("article", { name: "Write the report" })
    const reads = () => vi.mocked(api.get).mock.calls.filter(([url]) => url === "/todos/api/v1/todos").length
    const before = reads()

    act(() => {
      live.feed!({ actorId: ME })
      live.feed!({ actorId: ME })
    })
    await waitFor(() => expect(reads()).toBe(before + 2))

    act(() => live.feed!({ actorId: FRIEND }))
    await waitFor(() => expect(reads()).toBe(before + 4))
  })

  it("takes its own task into work through its status, and a friend's as a worker", async () => {
    active = [task(), task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true })]
    vi.mocked(api.put).mockResolvedValue({ data: null })
    vi.mocked(joinTodo).mockResolvedValue(task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true, isWorking: true }))
    render(<DashboardPage />)
    const user = userEvent.setup()

    await user.click(within(await screen.findByRole("article", { name: "Write the report" })).getByRole("button", { name: "Join" }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "inProgress" }))
    await user.click(within(screen.getByRole("article", { name: "Their task" })).getByRole("button", { name: "Join" }))
    await waitFor(() => expect(joinTodo).toHaveBeenCalledWith("f-1"))
    expect(toastTitles().filter((title) => title === "Task taken").length).toBeGreaterThanOrEqual(1)
  })

  it("says so when a task cannot be taken", async () => {
    active = [task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true })]
    vi.mocked(joinTodo).mockRejectedValue(new Error("Full"))
    render(<DashboardPage />)

    await userEvent.setup().click(within(await screen.findByRole("article", { name: "Their task" })).getByRole("button", { name: "Join" }))

    await waitFor(() => expect(toastTitles()).toContain("Couldn't take task"))
  })

  it("asks on Space before completing a friend's task for the viewer only", async () => {
    active = [task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true, openSubtaskCount: 2 })]
    vi.mocked(setViewerPreference).mockResolvedValue({ completedByViewer: true } as Awaited<ReturnType<typeof setViewerPreference>>)
    render(<DashboardPage />)
    await screen.findByRole("article", { name: "Their task" })
    const user = userEvent.setup()
    await user.keyboard("j ")
    expect(screen.getByText(/2 unfinished subtasks/)).toBeInTheDocument()
    expect(setViewerPreference).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Complete anyway" }))
    expect(setViewerPreference).toHaveBeenCalledExactlyOnceWith("f-1", { completedByViewer: true })
    expect(api.put).not.toHaveBeenCalled()
    expect(joinTodo).not.toHaveBeenCalled()
  })

  it("keeps the cursor's optimistic priority when details arrive before the save", async () => {
    active = [task({ hidden: true })]
    let finish!: (value: Todo) => void
    vi.mocked(fetchTaskById).mockReturnValue(new Promise(resolve => { finish = resolve }))
    vi.mocked(setTaskHidden).mockResolvedValue({ hidden: false, categoryName: null, categoryId: null })
    vi.mocked(api.put).mockResolvedValue({ data: task({ priority: TodoPriority.Urgent }) })
    await act(async () => { render(<DashboardPage />) })
    const row = screen.getByRole("article", { name: "Write the report" })
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      fireEvent.keyDown(document.body, { key: "j" })
      fireEvent.keyDown(document.body, { key: "Enter" })
      await act(() => vi.advanceTimersByTimeAsync(REVEAL_WAIT_MS + 1))
      fireEvent.keyDown(document.body, { key: "5" })
      expect(row).toHaveAttribute("data-priority", TodoPriority.Urgent)
      await act(async () => finish(task({ title: "Full card", hidden: true })))
      expect(row).toHaveAccessibleName("Full card")
      expect(row).toHaveAttribute("data-priority", TodoPriority.Urgent)
      expect(api.put).not.toHaveBeenCalled()
      await act(() => vi.advanceTimersByTimeAsync(PRIORITY_SETTLE_MS + 1))
      expect(api.put).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/t-1", { priority: 5 })
    } finally {
      vi.useRealTimers()
    }
  })

  it("sets the priority of the viewer's own task only", async () => {
    const user = userEvent.setup()
    active = [task(), task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true })]
    vi.mocked(api.put).mockResolvedValue({ data: task({ priority: TodoPriority.Urgent }) })
    render(<DashboardPage />)

    const theirs = await screen.findByRole("article", { name: "Their task" })
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      fireEvent.click(within(theirs).getByRole("button", { name: "Priority 5" }))
      expect(theirs).toHaveAttribute("data-priority", TodoPriority.Medium)
      await act(() => vi.advanceTimersByTimeAsync(PRIORITY_SETTLE_MS + 1))
      expect(api.put).not.toHaveBeenCalled()
      fireEvent.keyDown(document.body, { key: "Tab" })
      fireEvent.focus(theirs)
      expect(theirs).toHaveAttribute("aria-current", "true")
      fireEvent.keyDown(document.body, { key: "4" })
      expect(theirs).toHaveAttribute("data-priority", TodoPriority.Medium)
      await act(() => vi.advanceTimersByTimeAsync(PRIORITY_SETTLE_MS + 1))
      expect(api.put).not.toHaveBeenCalled()
      expect(theirs).toHaveAttribute("data-priority", TodoPriority.Medium)
    } finally {
      vi.useRealTimers()
    }
    await user.click(within(screen.getByRole("article", { name: "Write the report" })).getByRole("button", { name: "Priority 5" }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { priority: 5 }))
  })

  it("saves the editor's changes without submitting status, and tells the editor when that fails", async () => {
    const user = userEvent.setup()
    active = [task({ status: TodoStatus.InProgress })]
    vi.mocked(api.put).mockResolvedValueOnce({ data: task({ title: "Renamed", status: TodoStatus.InProgress }) })
    render(<DashboardPage />)

    await user.click(within(await screen.findByRole("article", { name: "Write the report" })).getByRole("button", { name: "Edit" }))
    await screen.findByRole("dialog", { name: "Editing Write the report" })
    await act(() => editor.props!.onSave({ title: "Renamed" } as UpdateTodoPayload))
    expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { title: "Renamed" })
    expect(await screen.findByRole("article", { name: "Renamed" })).toBeInTheDocument()

    vi.mocked(api.put).mockRejectedValueOnce(new Error("Title is too long"))
    await expect(editor.props!.onSave({ title: "x" } as UpdateTodoPayload)).rejects.toThrow()
    await waitFor(() => expect(toastTitles()).toContain("Couldn't save changes"))
  })

  it("reflects taking and leaving work without reopening the editor", async () => {
    const user = userEvent.setup()
    const shared = task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true })
    active = [task(), shared]
    vi.mocked(api.put).mockResolvedValue({ data: null })
    vi.mocked(joinTodo).mockResolvedValue({ ...shared, isWorking: true, workerCount: 1 })
    vi.mocked(leaveTodo).mockResolvedValue(undefined)
    render(<DashboardPage />)
    const edit = async (name: string) => {
      await user.click(within(await screen.findByRole("article", { name })).getByRole("button", { name: "Edit" }))
    }
    await edit("Write the report")
    await act(() => editor.props!.onStartWork!())
    expect(editor.props!.todo.status).toBe("In Progress")
    await act(() => editor.props!.onLeave!())
    expect(editor.props!.todo.status).toBe("Todo")
    await edit("Their task")
    await act(() => editor.props!.onStartWork!())
    expect(editor.props!.todo.isWorking).toBe(true)
    await act(() => editor.props!.onLeave!())
    expect(editor.props!.todo.isWorking).toBe(false)
    expect(editor.props!.todo.workerCount).toBe(0)
  })

  it("saves the viewer's own category, leaves, and duplicates from the editor", async () => {
    const user = userEvent.setup()
    const theirs = task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true, isWorking: true, workerCount: 1 })
    active = [theirs]
    vi.mocked(setViewerPreference).mockResolvedValue({} as Awaited<ReturnType<typeof setViewerPreference>>)
    vi.mocked(fetchTaskById).mockResolvedValue({ ...theirs, title: "Their task, filed" })
    vi.mocked(leaveTodo).mockResolvedValue(undefined)
    vi.mocked(duplicateTodo).mockResolvedValueOnce(task({ id: "t-copy" })).mockRejectedValueOnce(new Error("Limit"))
    render(<DashboardPage />)

    await user.click(within(await screen.findByRole("article", { name: "Their task" })).getByRole("button", { name: "Edit" }))
    await screen.findByRole("dialog", { name: "Editing Their task" })
    await act(() => editor.props!.onSaveViewerPreference({ viewerCategoryId: "cat-2" }))
    expect(setViewerPreference).toHaveBeenCalledWith("f-1", { viewerCategoryId: "cat-2", updateViewerCategory: true })
    expect(await screen.findByRole("article", { name: "Their task, filed" })).toBeInTheDocument()

    await act(() => editor.props!.onLeave!())
    expect(leaveTodo).toHaveBeenCalledWith("f-1")
    expect(toastTitles()).toContain("Left task")

    await act(() => editor.props!.onDuplicate!())
    expect(toastTitles()).toContain("Task duplicated")
    await expect(editor.props!.onDuplicate!()).rejects.toThrow()
    expect(toastTitles()).toContain("Couldn't duplicate task")
  })

  it("leaves a failed category deletion visible to the create panel", async () => {
    active = [task()]
    render(<DashboardPage />)
    await screen.findByRole("article", { name: "Write the report" })
    vi.mocked(api.delete).mockRejectedValueOnce(new Error("offline"))
    await expect(panel.props!.onDeleteCategory("cat-1")).rejects.toThrow("offline")
  })

  it("removes a confirmed deletion even when the category refresh fails", async () => {
    active = [task()]
    render(<DashboardPage />)
    await screen.findByRole("article", { name: "Write the report" })
    const keep = { id: "cat-2", name: "Keep" }
    act(() => setCachedCategories([{ id: "cat-1", name: "Work" }, keep]))
    vi.mocked(api.get).mockRejectedValueOnce({ response: { status: 400 } })
    await act(() => panel.props!.onDeleteCategory("cat-1"))
    expect(panel.props!.categories).toEqual([keep])
  })

  it("ignores a deletion confirmed after the same account signs back in", async () => {
    active = [task()]
    render(<DashboardPage />)
    await screen.findByRole("article", { name: "Write the report" })
    let confirm!: () => void
    vi.mocked(api.delete).mockImplementationOnce(() => new Promise(resolve => {
      confirm = () => resolve({ data: null })
    }))
    const pending = panel.props!.onDeleteCategory("cat-1")
    const current = [{ id: "cat-1", name: "Current" }]
    await act(async () => {
      advanceSessionEpoch()
      useAuthStore.setState({ accessToken: "new-token" })
      await getCachedCategories()
      setCachedCategories(current)
    })
    const reads = vi.mocked(api.get).mock.calls.length
    await act(async () => {
      confirm()
      await pending
    })
    expect(api.get).toHaveBeenCalledTimes(reads)
    await expect(getCachedCategories()).resolves.toEqual(current)
  })

  it("deletes a category from the editor and reads everything again", async () => {
    const user = userEvent.setup()
    active = [task()]
    vi.mocked(api.delete).mockResolvedValue({ data: null })
    render(<DashboardPage />)

    await user.click(within(await screen.findByRole("article", { name: "Write the report" })).getByRole("button", { name: "Edit" }))
    await screen.findByRole("dialog", { name: "Editing Write the report" })
    const reads = vi.mocked(api.get).mock.calls.length
    await act(() => editor.props!.onDeleteCategory("cat-1"))

    expect(api.delete).toHaveBeenCalledWith("/categories/api/v1/categories/cat-1")
    expect(vi.mocked(api.get).mock.calls.length).toBeGreaterThanOrEqual(reads + 3)
  })

  it("pages through the active tasks six at a time", async () => {
    const user = userEvent.setup()
    active = Array.from({ length: 8 }, (_, i) => task({ id: `t-${i}`, title: `Task ${i}` }))
    render(<DashboardPage />)

    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(6))
    await user.click(screen.getByRole("button", { name: "Page 2" }))

    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(2))
    expect(vi.mocked(api.get).mock.calls.some(([url, config]) =>
      url === "/todos/api/v1/todos" && (config as { params?: { pageNumber?: number } })?.params?.pageNumber === 2)).toBe(true)
  })

  describe("page reconciliation", () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => task({ id: String(i + 1), title: `Row ${i + 1}` }))
    const count = (n: number) => expect(screen.getByRole("heading", { name: /Active tasks/ })).toHaveTextContent(new RegExp(`Active tasks\\s*${n}$`))
    const cards = () => screen.queryAllByRole("article").map(card => card.getAttribute("aria-label")).sort()
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
    const remove = (n: number) => fireEvent.click(within(screen.getByRole("article", { name: `Row ${n}` })).getByText("Delete"))
    const offer = () => useToastStore.getState().toasts.find(t => t.title === "Task deleted")!
    const undo = () => act(() => offer().action!.onClick())
    const refresh = async () => {
      act(() => live.feed!({ actorId: FRIEND }))
      await act(() => vi.advanceTimersByTimeAsync(401))
    }
    const start = async (n: number) => {
      active = rows(n)
      await act(async () => { render(<DashboardPage />) })
    }
    const go = async (page: number) => act(async () => { click(`Page ${page}`) })

    beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }) })
    afterEach(() => { vi.useRealTimers() })

    it("does not collapse a reopened card when the earlier hide refresh arrives late", async () => {
      await start(1)
      vi.mocked(setTaskHidden).mockImplementation(async (_, hidden) => ({ hidden, categoryName: null, categoryId: null }))
      vi.mocked(fetchTaskById).mockResolvedValue(active[0])
      await act(async () => { click("Hide") })
      const old = deferPage()
      await act(() => vi.advanceTimersByTimeAsync(651))
      expect(reads).toEqual([1, 1])
      await act(async () => { click("Reveal") })
      expect(screen.getByText("Hide")).toBeInTheDocument()
      await act(async () => old.show([{ ...active[0], hidden: true }]))
      expect(screen.getByText("Hide")).toBeInTheDocument()
      expect(reads).toEqual([1, 1])
      active = []
      await refresh()
      expect(cards()).toEqual([])
    })

    it.each(["removed", "different owner"])("does not restore a locally opened card after a listing change (%s)", async mode => {
      active = [task({ hidden: true })]
      await act(async () => { render(<DashboardPage />) })
      vi.mocked(setTaskHidden).mockResolvedValue({ hidden: false, categoryName: null, categoryId: null })
      vi.mocked(fetchTaskById).mockResolvedValue(task())
      const old = deferPage()
      await refresh()
      await act(async () => { click("Reveal") })
      expect(screen.getByText("Hide")).toBeInTheDocument()
      await act(async () => old.show(mode === "removed" ? [] : [task({ hidden: true, userId: FRIEND, title: "Hidden task" })]))
      expect(cards()).toEqual(mode === "removed" ? [] : ["Hidden task"])
      expect(screen.queryByText("Hide")).toBeNull()
    })

    it("keeps a confirmed priority through an older read while accepting other fields", async () => {
      await start(1)
      const old = deferPage()
      await refresh()
      vi.mocked(api.put).mockResolvedValue({ data: { ...active[0], priority: TodoPriority.Urgent } })
      click("Priority 5")
      await act(() => vi.advanceTimersByTimeAsync(PRIORITY_SETTLE_MS + 1))
      await act(async () => old.show([{ ...active[0], title: "New title" }]))
      expect(screen.getByRole("article", { name: "New title" })).toHaveAttribute("data-priority", TodoPriority.Urgent)
      await refresh()
      expect(screen.getByRole("article", { name: "Row 1" })).toHaveAttribute("data-priority", TodoPriority.Medium)
    })

    it("keeps a pending deletion out of a refreshed page and restores it once on Undo", async () => {
      await start(2)
      remove(1)
      active[1] = { ...active[1], title: "Friend edit" }
      await refresh()
      expect(cards()).toEqual(["Friend edit"])
      count(1)
      undo()
      expect(cards()).toEqual(["Friend edit", "Row 1"])
      count(2)
      expect(screen.getByText("Nothing completed in the last seven days.")).toBeInTheDocument()
      expect(api.delete).not.toHaveBeenCalled()
    })

    it("tracks both deletions when the second DELETE finishes before the first", async () => {
      await start(3)
      let finish!: () => void
      vi.mocked(api.delete).mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ data: null }) }))
      remove(1)
      remove(2)
      active.splice(1, 1)
      await act(async () => { offer().onDismiss!() })
      expect(api.delete).toHaveBeenCalledTimes(2)
      await refresh()
      expect(cards()).toEqual(["Row 3"])
      count(1)
      active.shift()
      await act(async () => finish())
      expect(cards()).toEqual(["Row 3"])
      count(1)
    })

    it("ignores an old active page arriving after the delete was accepted", async () => {
      await start(2)
      remove(1)
      const old = deferPage()
      await refresh()
      const stale = active
      active = active.slice(1)
      await act(async () => { offer().onDismiss!() })
      await act(async () => old.show(stale))
      expect(cards()).toEqual(["Row 2"])
      count(1)
    })

    it("reads page one after deleting the last card on two and never splices Undo into one", async () => {
      await start(7)
      await go(2)
      await act(async () => { remove(7) })
      expect(reads).toEqual([1, 2, 1])
      expect(cards()).toEqual(rows(6).map(t => t.title))
      count(6)
      await refresh()
      count(6)
      undo()
      count(7)
      expect(cards()).toEqual(rows(6).map(t => t.title))
      await go(2)
      expect(cards()).toEqual(["Row 7"])
      expect(api.delete).not.toHaveBeenCalled()
    })

    it("recovers a refused deletion without inserting a seventh card on the wrong page", async () => {
      await start(7)
      await go(2)
      await act(async () => { remove(7) })
      vi.mocked(api.delete).mockRejectedValueOnce(new Error("refused"))
      await act(async () => { offer().onDismiss!() })
      expect(toastTitles()).toContain("Couldn't delete task")
      count(7)
      expect(cards()).toEqual(rows(6).map(t => t.title))
      await go(2)
      expect(cards()).toEqual(["Row 7"])
    })

    it.each([false, true])("loads the corrected page after completion, retry needed: %s", async fail => {
      await start(7)
      await go(2)
      const last = active.pop()!
      vi.mocked(api.put).mockResolvedValue({ data: { ...last, status: TodoStatus.Done, isCompleted: true } })
      const corrected = deferPage()
      await act(async () => { click("Complete") })
      expect(reads).toEqual([1, 2, 1])
      expect(screen.queryByText("Nothing open right now")).toBeNull()
      if (fail) {
        await act(async () => corrected.fail())
        expect(screen.getByText("Couldn't load your tasks")).toBeInTheDocument()
        expect(reads).toHaveLength(3)
        await act(async () => { click("Try again") })
        expect(reads).toEqual([1, 2, 1, 1])
      } else await act(async () => corrected.show(active))
      expect(cards()).toEqual(rows(6).map(t => t.title))
      count(6)
    })

    it("follows a silent shrink from page three directly to the new last page", async () => {
      await start(13)
      await go(3)
      active = rows(7)
      await refresh()
      expect(reads).toEqual([1, 3, 3, 2])
      expect(cards()).toEqual(["Row 7"])
      expect(screen.getByRole("button", { name: "Page 2" })).toHaveAttribute("aria-current", "page")
    })

    it.each([true, false])("a silent page failure rolls back to the displayed page, stale GET first: %s", async early => {
      await start(8)
      const page = deferPage()
      await go(2)
      const silent = deferPage()
      await refresh()
      expect(reads).toEqual([1, 2, 2])
      if (early) await act(async () => page.show(active.slice(6), 8))
      await act(async () => silent.fail())
      if (!early) await act(async () => page.show(active.slice(6), 8))
      expect(screen.getByRole("button", { name: "Page 1" })).toHaveAttribute("aria-current", "page")
      expect(cards()).toEqual(rows(6).map(t => t.title))
      expect(toastTitles()).toContain("Couldn't load that page")
      await go(2)
      expect(cards()).toEqual(["Row 7", "Row 8"])
    })

    it.each([false, true])("only the latest read settles initial loading and errors, stale failure first: %s", async early => {
      const initial = deferPage()
      await start(1)
      const silent = deferPage()
      await refresh()
      if (early) {
        await act(async () => initial.fail())
        expect(screen.queryByText("Nothing open right now")).toBeNull()
        expect(screen.queryByText("Couldn't load your tasks")).toBeNull()
      }
      await act(async () => silent.show(active))
      expect(cards()).toEqual(["Row 1"])
      if (!early) await act(async () => initial.fail())
      expect(screen.queryByText("Couldn't load your tasks")).toBeNull()
      expect(cards()).toEqual(["Row 1"])
    })

    it("reports a silent initial failure, ignoring a stale successful initial response", async () => {
      const initial = deferPage()
      await start(1)
      const silent = deferPage()
      await refresh()
      await act(async () => initial.show(active))
      expect(screen.queryByText("Nothing open right now")).toBeNull()
      await act(async () => silent.fail())
      expect(screen.getByText("Couldn't load your tasks")).toBeInTheDocument()
      await act(async () => { click("Try again") })
      expect(cards()).toEqual(["Row 1"])
    })

    it("does not count the same removal twice when the server already omitted it", async () => {
      await start(3)
      remove(1)
      let finish!: () => void
      vi.mocked(api.delete).mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ data: null }) }))
      await act(async () => { offer().onDismiss!() })
      active.shift()
      await refresh()
      count(2)
      await act(async () => finish())
      count(2)
      expect(cards()).toEqual(["Row 2", "Row 3"])
    })

    it("does not restore a remotely completed card or increase the server total on Undo", async () => {
      await start(2)
      remove(1)
      active.shift()
      await refresh()
      undo()
      expect(cards()).toEqual(["Row 2"])
      count(1)
    })

    it("a silent page success owns the pager even when the previous navigation later fails", async () => {
      await start(8)
      const stale = deferPage()
      await go(2)
      await refresh()
      await act(async () => stale.fail())
      expect(cards()).toEqual(["Row 7", "Row 8"])
      expect(screen.getByRole("button", { name: "Page 2" })).toHaveAttribute("aria-current", "page")
      expect(toastTitles()).not.toContain("Couldn't load that page")
      expect(screen.queryByText("Couldn't load your tasks")).toBeNull()
    })

    it("does not schedule the hide refresh if the page left during the write", async () => {
      await start(1)
      const request = Promise.withResolvers<Awaited<ReturnType<typeof setTaskHidden>>>()
      vi.mocked(setTaskHidden).mockReturnValueOnce(request.promise)
      await act(async () => { click("Hide") })
      expect(setTaskHidden).toHaveBeenCalledOnce()
      await act(async () => cleanup())
      const before = vi.getTimerCount()
      await act(async () => { request.resolve({ hidden: true, categoryName: null, categoryId: null }) })
      expect(vi.getTimerCount()).toBe(before)
      expect(reads).toEqual([1])
    })

    it("commits an Undo on unmount without starting a new page read", async () => {
      await start(1)
      remove(1)
      await act(async () => cleanup())
      expect(api.delete).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/1")
      expect(reads).toEqual([1])
    })
  })

  describe("weekly overview", () => {
    const done = (id = "done", at = new Date()) => task({ id, status: TodoStatus.Done, isCompleted: true, completedAt: at.toISOString() })
    const mount = async () => act(async () => { render(<DashboardPage />) })
    const weeklyTotal = (n: number) => {
      const label = screen.getByText("completed")
      expect(within(label.parentElement!).getByText(String(n), { selector: ".sr-only" })).toBeInTheDocument()
    }

    const report = (): TaskStatistics => ({
      metricVersion: "owner-stock.v2", scope: "ownedVisibleRoots", basis: "currentState", coverage: "snapshot",
      timeZone: viewerTimeZone()!, asOfUtc: new Date().toISOString(), from: addDays(localDay(), -7), untilExclusive: localDay(),
      closedInWindow: 16, closedToday: 2, closedWithoutTime: 3, open: { overdue: 4, today: 1, later: 2, undated: 0 },
      days: [3, 2, 1, 5, 3, 0, 2].map((closed, i) => ({ date: addDays(localDay(), i - 7), closed })),
      snapshot: "private-version",
    })

    it("keeps all active tasks separate from the owner's seven full days and four due filters", async () => {
      active = Array.from({ length: 13 }, (_, i) => task({ id: String(i) }))
      vi.mocked(getTaskStatistics).mockResolvedValue(report())
      await mount()
      expect(getTaskStatistics).toHaveBeenCalledWith(7, expect.any(AbortSignal))
      expect(weekReads).toHaveLength(0)
      expect(screen.getByRole("heading", { name: /You own 7 open tasks/ })).toBeInTheDocument()
      expect(screen.getByRole("heading", { name: /Active tasks/ })).toHaveTextContent(/Active tasks\s*13/)
      expect(screen.getByText("Including shared tasks")).toBeInTheDocument()
      expect(screen.getByText("My visible top-level tasks")).toBeInTheDocument()
      expect(screen.getByText(/^16 still closed from the previous seven full days/)).toBeInTheDocument()
      expect(screen.getByRole("link", { name: "Closed today 2" })).toHaveAttribute(
        "href", "/insights?bucket=closedDay&date=" + report().untilExclusive,
      )
      expect(screen.getByRole("link", { name: "Closed · No timestamp 3" })).toHaveAttribute(
        "href", "/insights?bucket=closedWithoutTime",
      )
      for (const [bucket, n] of Object.entries(report().open)) {
        expect(document.querySelector(`a[href="/insights?bucket=${bucket}"]`)).toHaveTextContent(String(n))
      }
      expect(screen.getByRole("link", { name: /Insights/ })).toHaveAttribute("href", "/insights")
      const dates = screen.getByRole("group", { name: "Closed tasks by date" }).querySelectorAll("a")
      expect(dates).toHaveLength(7)
      expect(dates[0]).toHaveAttribute("href", "/insights?bucket=closedDay&date=" + report().days[0].date)
      fireEvent.keyDown(dates[6], { key: "Home" })
      expect(dates[0]).toHaveFocus()
      expect([...dates].filter(day => day.tabIndex === 0)).toEqual([dates[0]])
      fireEvent.keyDown(dates[0], { key: "ArrowRight", altKey: true })
      expect(dates[0]).toHaveFocus()
      expect(fireEvent.keyDown(dates[0], { key: "End", shiftKey: true })).toBe(true)
      expect(dates[0]).toHaveFocus()
      fireEvent.keyDown(dates[0], { key: "ArrowLeft" })
      expect(dates[6]).toHaveFocus()
      expect(screen.getByRole("link", { name: "Focus" })).toHaveAttribute("href", "/focus")
      expect(document.body.innerHTML).not.toContain("private-version")
    })

    it("never swaps in an all-tasks headline while waiting for the owner's summary", async () => {
      active = Array.from({ length: 13 }, (_, i) => task({ id: String(i) }))
      const request = Promise.withResolvers<TaskStatistics>()
      vi.mocked(getTaskStatistics).mockReturnValueOnce(request.promise)
      await mount()
      expect(screen.getByRole("heading", { name: /Loading open tasks/ })).toBeInTheDocument()
      expect(screen.queryByRole("heading", { name: /You have 13/ })).toBeNull()
      await act(async () => request.resolve(report()))
      expect(screen.getByRole("heading", { name: /You own 7 open tasks/ })).toBeInTheDocument()
    })

    it.each([401, 403, 429, 503])("does not fall back to a different metric on HTTP %i", async status => {
      vi.mocked(getTaskStatistics).mockRejectedValueOnce({ isAxiosError: true, response: { status } })
      await mount()
      expect(weekReads).toHaveLength(0)
      expect(screen.getByRole("button", { name: "Retry weekly stats" })).toBeInTheDocument()
      expect(useAuthStore.getState().isAuthenticated).toBe(true)
    })

    it("keeps a single weekly retry in flight and lets the user retry again after failure", async () => {
      const request = Promise.withResolvers<TaskStatistics>()
      const unavailable = { isAxiosError: true, response: { status: 503 } }
      vi.mocked(getTaskStatistics).mockRejectedValueOnce(unavailable).mockReturnValueOnce(request.promise)
        .mockResolvedValueOnce(report())
      await mount()
      const retry = screen.getByRole("button", { name: "Retry weekly stats" })
      retry.focus()
      fireEvent.click(retry)
      fireEvent.click(retry)
      expect(getTaskStatistics).toHaveBeenCalledTimes(2)
      expect(screen.getByText("Retrying weekly stats…")).toHaveAttribute("role", "status")
      expect(retry).toHaveAttribute("aria-busy", "true")
      expect(retry).toBeDisabled()
      await act(async () => request.reject(unavailable))
      expect(retry).toBeEnabled()
      expect(retry).toHaveFocus()
      await act(async () => { fireEvent.click(retry) })
      expect(screen.getByRole("heading", { name: /You own 7 open tasks/ })).toBeInTheDocument()
      expect(screen.getByRole("link", { name: /Insights/ })).toHaveFocus()
      expect(getTaskStatistics).toHaveBeenCalledTimes(3)
    })

    it("keeps keyboard focus elsewhere when a weekly retry finishes", async () => {
      const request = Promise.withResolvers<TaskStatistics>()
      vi.mocked(getTaskStatistics).mockRejectedValueOnce({ isAxiosError: true, response: { status: 503 } })
        .mockReturnValueOnce(request.promise)
      await mount()
      const retry = screen.getByRole("button", { name: "Retry weekly stats" })
      retry.focus()
      fireEvent.click(retry)
      const all = screen.getByRole("button", { name: "All tasks" })
      all.focus()
      await act(async () => request.resolve(report()))
      expect(all).toHaveFocus()
    })

    it("ignores an aggregate from the previous session even when the response arrives late", async () => {
      const request = Promise.withResolvers<TaskStatistics>()
      vi.mocked(getTaskStatistics).mockReturnValueOnce(request.promise)
      await mount()
      const signal = vi.mocked(getTaskStatistics).mock.calls[0][1]
      await act(async () => {
        advanceSessionEpoch()
        useAuthStore.setState({ user: { ...useAuthStore.getState().user!, userId: FRIEND } })
      })
      expect(signal.aborted).toBe(true)
      await act(async () => request.resolve(report()))
      weeklyTotal(0)
      expect(screen.queryByRole("link", { name: "Closed today 2" })).toBeNull()
    })

    it.each([
      ["unparseable", "not-a-date"],
      ["missing", null],
      ["no time zone", "2026-03-03T10:00:00"],
      ["impossible date", "2026-02-31T12:00:00Z"],
      ["previous week", "2026-02-22T12:00:00Z"],
      ["future day", "2026-03-12T12:00:00Z"],
    ])("keeps a verified total but withholds all bars for this timestamp: %s", async (_, completedAt) => {
      vi.useFakeTimers({ toFake: ["Date"] })
      try {
        vi.setSystemTime(new Date(2026, 2, 5, 12))
        const request = deferPage(weekAnswers)
        const rows = Array.from({ length: 14 }, (_, i) => done(String(i)))
        rows[0] = { ...rows[0], completedAt }
        await mount()
        await act(async () => request.show(rows))
        weeklyTotal(14)
        expect(screen.queryByText(/completed in the last seven days/)).toBeNull()
        expect(screen.getByText("Daily breakdown unavailable")).toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })

    it("does not present a ratio of closed and open tasks as progress", async () => {
      active = [task()]
      completed = [done()]
      await mount()
      weeklyTotal(1)
      expect(screen.queryByText("50", { selector: ".sr-only" })).toBeNull()
    })

    it.each([false, true])("updates the count and bars on confirmed completion, viewer: %s", async viewer => {
      active = [task({ userId: viewer ? FRIEND : ME, isPublic: viewer })]
      const save = () => {
        completed = [done("t-1")]
        active = []
      }
      vi.mocked(api.put).mockImplementation(async () => {
        save()
        return { data: completed[0] }
      })
      vi.mocked(setViewerPreference).mockImplementation(async () => {
        save()
        return { completedByViewer: true, ownerCompleted: false } as Awaited<ReturnType<typeof setViewerPreference>>
      })
      await mount()
      expect(screen.getByText("Nothing completed in the last seven days.")).toBeInTheDocument()
      await act(async () => { fireEvent.click(screen.getByText("Complete")) })
      expect(screen.getByText(/^1 completed in the last seven days/)).toBeInTheDocument()
      weeklyTotal(1)
      expect(weekReads).toHaveLength(2)
    })

    it("uses seven local calendar dates including both edges, not the preceding 168 hours", async () => {
      vi.useFakeTimers()
      try {
        const from = new Date(2026, 2, 5)
        const to = new Date(2026, 2, 11, 23, 59, 59, 999)
        vi.setSystemTime(to)
        completed = [done("today", to), done("first", from), done("prior", new Date(+from - 1))]
        await mount()
        expect(weekReads[0]).toMatchObject({ completedFrom: from.toISOString(), completedTo: to.toISOString(), includeSubtasks: true })
        weeklyTotal(2)
        expect(screen.getByText(/^2 completed in the last seven days/)).toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })

    it.each([101, 199, 200])("counts %i completions in exactly two reads", async n => {
      completed = Array.from({ length: n }, (_, i) => done(String(i)))
      await mount()
      weeklyTotal(n)
      expect(screen.getByText(new RegExp(`^${n} completed in the last seven days`))).toBeInTheDocument()
      expect(weekReads.map(r => [r.pageNumber, r.pageSize])).toEqual([[1, 100], [2, 100]])
    })

    it.each([201, 501])("does not fetch an incomplete chart for %i completions", async n => {
      completed = Array.from({ length: n }, (_, i) => done(String(i)))
      await mount()
      weeklyTotal(n)
      expect(weekReads).toHaveLength(1)
      expect(screen.queryByText(/completed in the last seven days/)).toBeNull()
      expect(screen.getByText("Daily breakdown unavailable")).toBeInTheDocument()
    })

    it.each([-1, 2.5, Number.NaN])("rejects an invalid weekly total of %s", async total => {
      const request = deferPage(weekAnswers)
      await mount()
      await act(async () => request.show([], total))
      expect(screen.getByRole("button", { name: "Retry weekly stats" })).toBeInTheDocument()
      expect(screen.queryByText("completed")).toBeNull()
    })

    it("keeps the first page total but rejects a duplicate on the second page", async () => {
      const first = deferPage(weekAnswers)
      const second = deferPage(weekAnswers)
      await mount()
      await act(async () => first.show(Array.from({ length: 100 }, (_, i) => done(String(i))), 101))
      await act(async () => second.show([done("0")], 101))
      weeklyTotal(101)
      expect(screen.getByText("Daily breakdown unavailable")).toBeInTheDocument()
    })

    it("drops the old response and requests a fresh week after local midnight", async () => {
      vi.useFakeTimers()
      try {
        vi.setSystemTime(new Date(2026, 2, 11, 23, 59, 59))
        const old = deferPage(weekAnswers)
        const initial = [done()]
        await mount()
        await act(() => vi.advanceTimersByTimeAsync(1_000))
        await act(async () => old.show(initial))
        expect(weekReads.map(r => r.completedFrom)).toEqual([
          new Date(2026, 2, 5).toISOString(),
          new Date(2026, 2, 6).toISOString(),
        ])
        weeklyTotal(0)
      } finally {
        vi.useRealTimers()
      }
    })

    it("shows a retry instead of a zero when the week cannot load", async () => {
      const request = deferPage(weekAnswers)
      await mount()
      await act(async () => request.fail())
      expect(screen.queryByText(/completed in the last seven days/)).toBeNull()
      expect(screen.queryByText("completed")).toBeNull()
      completed = [done()]
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry weekly stats" })) })
      weeklyTotal(1)
      expect(reads).toEqual([1])
    })

    it("keeps the known count if only the second chart read fails", async () => {
      const first = deferPage(weekAnswers)
      const second = deferPage(weekAnswers)
      await mount()
      await act(async () => first.show(Array.from({ length: 100 }, (_, i) => done(String(i))), 101))
      await act(async () => second.fail())
      weeklyTotal(101)
      expect(screen.getByText("Daily breakdown unavailable")).toBeInTheDocument()
      expect(screen.queryByText(/completed in the last seven days/)).toBeNull()
    })

    it("keeps a late second statistics page from overwriting a newer completion", async () => {
      const first = deferPage(weekAnswers)
      const second = deferPage(weekAnswers)
      active = [task()]
      await mount()
      await act(async () => first.show(Array.from({ length: 100 }, (_, i) => done(String(i))), 101))
      completed = [done("t-1")]
      vi.mocked(api.put).mockResolvedValue({ data: completed[0] })
      await act(async () => { fireEvent.click(screen.getByText("Complete")) })
      await act(async () => second.show([done("item-101")], 101))
      weeklyTotal(1)
      expect(screen.getByText(/^1 completed in the last seven days/)).toBeInTheDocument()
    })

    it("keeps the active total separate on a stale active refresh", async () => {
      active = [task()]
      await mount()
      const read = deferPage()
      await act(() => panel.props!.onDeleteCategory("cat-1"))
      const stale = active
      active = []
      completed = [done("t-1")]
      vi.mocked(api.put).mockResolvedValue({ data: completed[0] })
      await act(async () => { fireEvent.click(screen.getByText("Complete")) })
      await act(async () => read.show(stale))
      weeklyTotal(1)
      expect(screen.queryByRole("article")).toBeNull()
      expect(screen.getByRole("heading", { name: /You have 0 open tasks/ })).toBeInTheDocument()
      expect(screen.queryByText("100", { selector: ".sr-only" })).toBeNull()
    })

    it.each([false, true])("a slow initial week cannot overwrite a refreshed week, failure: %s", async fail => {
      const old = deferPage(weekAnswers)
      await mount()
      completed = [done()]
      await act(() => panel.props!.onDeleteCategory("cat-1"))
      await act(async () => { if (fail) old.fail(); else old.show([]) })
      weeklyTotal(1)
      expect(screen.getByText(/^1 completed in the last seven days/)).toBeInTheDocument()
    })

    it("labels the current page's figures and distinguishes the link to all tasks", async () => {
      active = Array.from({ length: 7 }, (_, i) => task({ id: String(i), dueDate: i === 6 ? day(-1) : null }))
      await mount()
      expect(screen.getByText("On this page")).toBeInTheDocument()
      expect(screen.getByRole("button", { name: /overdue/ })).toHaveTextContent("0")
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Page 2" })) })
      expect(screen.getByRole("button", { name: /overdue/ })).toHaveTextContent("1")
      expect(screen.getByText("Opens all tasks")).toBeInTheDocument()
      expect(screen.getByRole("heading", { name: /You have 7 open tasks/ })).toBeInTheDocument()
    })
  })

  it("sends a signed-out visitor to sign in", async () => {
    useAuthStore.setState({ isAuthenticated: false, accessToken: undefined })
    render(<DashboardPage />)

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/auth/login"))
    expect(api.get).not.toHaveBeenCalled()
  })
})
