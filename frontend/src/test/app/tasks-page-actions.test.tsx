import { act, fireEvent, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ComponentProps, ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import TodosPage from "@/app/(app)/tasks/page"
import { UNDO_WINDOW_MS } from "@/components/ui/undo-bar"
import { api, duplicateTodo, fetchTaskById, joinTodo, leaveTodo, setTaskHidden, setViewerPreference } from "@/lib/api"
import { PRIORITY_SETTLE_MS } from "@/hooks/use-priority-writer"
import { REVEAL_WAIT_MS } from "@/hooks/use-task-visibility"
import { getBoolPreference, setBoolPreference, SUPPRESS_INCOMPLETE_SUBTASK_WARNING } from "@/lib/ui-preferences"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { realtime } from "@/lib/realtime/client"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"
import { TodoPriority, TodoStatus, type CreateTodoPayload, type Todo, type UpdateTodoPayload } from "@/types/todo"

// What `/tasks` does with each action a card, the editor, the New task panel and the selection
// hand it: the requests it sends, what the list shows afterwards and what it says. Cards, the
// panel and the editor are stand-ins that expose those handlers as buttons; the list's keyboard
// model and the selection bar are the real ones.
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/tasks" }))
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}))
const feed = vi.hoisted(() => ({ resync: undefined as (() => void) | undefined }))
vi.mock("@/lib/realtime/hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/realtime/hooks")>()),
  useRealtimeResync: (resync: () => void) => { feed.resync = resync },
}))
vi.mock("@/lib/friend-names", () => ({ ensureFriendNames: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/hooks/use-warm-editor", () => ({ useWarmEditor: vi.fn() }))
vi.mock("@/components/ui/masonry-columns", () => ({
  MasonryColumns: <T,>({ items, renderItem, getKey }: { items: T[]; renderItem: (item: T) => ReactNode; getKey: (item: T) => string }) => (
    <div>{items.map((item) => <div key={getKey(item)}>{renderItem(item)}</div>)}</div>
  ),
}))

let realCards = false
vi.mock("@/components/todos/todo-card", async (importOriginal) => {
  const { TodoCard } = await importOriginal<typeof import("@/components/todos/todo-card")>()
  return {
    TodoCard: (props: ComponentProps<typeof TodoCard>) => {
      if (realCards) return <TodoCard {...props} />
      const { todo, rowProps, onComplete, onDelete, onEdit, onJoin, onPriority } = props
      return (
        <article aria-label={todo.title} data-priority={todo.priority} data-urgent={todo.isVisuallyUrgent}
          data-working={todo.isWorking} data-updated={todo.updatedAt} data-description={todo.description} {...rowProps}>
          <button type="button" onClick={onComplete}>Complete</button>
          <button type="button" onClick={onDelete}>Delete</button>
          <button type="button" onClick={onEdit}>Edit</button>
          {onJoin && <button type="button" onClick={() => void onJoin()}>Join</button>}
          {onPriority && <button type="button" onClick={() => onPriority(5)}>Priority 5</button>}
        </article>
      )
    },
  }
})

const panel = vi.hoisted(() => ({ onSubmit: undefined as undefined | ((payload: CreateTodoPayload) => Promise<void>) }))
vi.mock("next/dynamic", () => ({
  default: () => function CreatePanel(props: { onSubmit: (payload: CreateTodoPayload) => Promise<void> }) {
    panel.onSubmit = props.onSubmit
    return <div data-testid="create-panel" />
  },
}))

type EditorProps = {
  onClose: () => void
  onOpenSubtaskCountChange: (count: number) => void
  todo: Todo
  onSave: (payload: UpdateTodoPayload) => Promise<void>
  onSaveViewerPreference: (preference: { viewerCategoryId: string | null }) => Promise<void>
  onStartWork: () => Promise<void>
  onLeave: () => Promise<void>
  onDuplicate: () => Promise<void>
}
const editor = vi.hoisted(() => ({ props: undefined as EditorProps | undefined }))
vi.mock("@/components/todos/edit-todo-modal/lazy", () => ({
  LazyEditTodoModal: (props: EditorProps) => {
    editor.props = props
    const swallow = (run: () => Promise<void>) => () => { void run().catch(() => undefined) }
    return (
      <section role="dialog" aria-label={`Editing ${props.todo.title}`}>
        <button type="button" onClick={swallow(() => props.onSave({ title: "Renamed" } as UpdateTodoPayload))}>Save</button>
        <button type="button" onClick={swallow(() => props.onSaveViewerPreference({ viewerCategoryId: "cat-2" }))}>My category</button>
        <button type="button" onClick={swallow(props.onStartWork)}>Start</button>
        <button type="button" onClick={swallow(props.onLeave)}>Stop</button>
        <button type="button" onClick={swallow(props.onDuplicate)}>Duplicate</button>
      </section>
    )
  },
}))

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  parseApiResponse: (data: unknown) => data,
  fetchTaskById: vi.fn(),
  setTaskHidden: vi.fn(),
  setViewerPreference: vi.fn(),
  joinTodo: vi.fn(),
  leaveTodo: vi.fn(),
  duplicateTodo: vi.fn(),
}))

const ME = "user-me"
const FRIEND = "user-friend"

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
const friendsTask = (overrides: Partial<Todo> = {}) => task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true, ...overrides })

let active: Todo[] = []
let completed: Todo[] = []

beforeEach(() => {
  setBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING, false)
  realCards = false
  active = []
  completed = []
  router.push.mockReset()
  panel.onSubmit = undefined
  editor.props = undefined
  useToastStore.setState({ toasts: [] })
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  vi.stubGlobal("IntersectionObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return [] }
  })
  vi.mocked(api.get).mockReset().mockImplementation(async (url, config) => {
    if (url === "/categories/api/v1/categories") return { data: [] }
    const params = (config?.params ?? {}) as { isCompleted?: boolean; pageNumber?: number }
    if (params.isCompleted) return { data: { items: completed, totalCount: completed.length } }
    return { data: { items: params.pageNumber === 1 ? active : [], totalCount: active.length, pageSize: 100, hasNextPage: false } }
  })
  vi.mocked(api.post).mockReset()
  vi.mocked(api.put).mockReset()
  vi.mocked(api.delete).mockReset().mockResolvedValue({ data: null })
  for (const fn of [fetchTaskById, setTaskHidden, setViewerPreference, joinTodo, leaveTodo, duplicateTodo]) vi.mocked(fn).mockReset()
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
  // Unmount before the IntersectionObserver stub goes (docs/testing.md, React 19 effects).
  cleanup()
  vi.useRealTimers()
  setBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING, false)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const toastTitles = () => useToastStore.getState().toasts.map((t) => t.title)
const card = (title: string) => screen.findByRole("article", { name: title })
// Flush the initial mocked reads and the navigation effect before switching clocks.
// A row can already be in the DOM while the key listener still has the empty list.
const renderForKeys = async () => {
  await act(async () => { render(<TodosPage />) })
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
}
const press = async (title: string, button: string) =>
  userEvent.setup().click(within(await card(title)).getByRole("button", { name: button }))
const openEditor = async (title: string) => {
  await press(title, "Edit")
  return screen.findByRole("dialog", { name: `Editing ${title}` })
}

describe("Tasks page actions", () => {
  it("removes the open shared task and card when access is revoked", async () => {
    const feed = vi.spyOn(realtime, "on")
    active = [friendsTask()]
    vi.mocked(fetchTaskById).mockRejectedValueOnce({ response: { status: 403 } })
    render(<TodosPage />)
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

  it("rechecks a missed update without dismissing the draft for a transient failure", async () => {
    const resync = vi.spyOn(realtime, "onResync")
    active = [friendsTask()]
    vi.mocked(fetchTaskById)
      .mockRejectedValueOnce({ response: { status: 503 } })
      .mockResolvedValueOnce(friendsTask({ title: "Remote edit" }))
      .mockRejectedValueOnce({ response: { status: 404 } })
    render(<TodosPage />)
    const modal = await openEditor("Their task")
    const refresh = resync.mock.calls.at(-1)![0]
    await act(async () => refresh())
    await act(async () => refresh())
    expect(await screen.findByRole("dialog", { name: "Editing Their task" })).toBe(modal)
    await act(async () => refresh())
    expect(modal).not.toBeInTheDocument()
    expect(fetchTaskById).toHaveBeenCalledTimes(3)
  })

  it("cancels a superseded check and retires the editor immediately on deletion", async () => {
    const feed = vi.spyOn(realtime, "on")
    active = [friendsTask()]
    const earlier = Promise.withResolvers<Todo>()
    vi.mocked(fetchTaskById).mockReturnValueOnce(earlier.promise)
    render(<TodosPage />)
    const modal = await openEditor("Their task")
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const signal = (action: string, taskId = "f-1") => act(() => {
      for (const [event, notify] of feed.mock.calls) {
        if (event === "TaskFeedChanged") notify({ taskId, actorId: FRIEND, action, timestamp: "" })
      }
    })
    signal("task.updated", "unrelated")
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    expect(fetchTaskById).not.toHaveBeenCalled()
    signal("task.updated")
    signal("task.completed")
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(fetchTaskById).toHaveBeenCalledOnce()
    signal("task.reopened")
    expect(vi.mocked(fetchTaskById).mock.calls[0][1]?.aborted).toBe(true)
    await act(async () => earlier.reject({ response: { status: 403 } }))
    expect(modal).toBeInTheDocument()
    signal("task.deleted")
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(modal).not.toBeInTheDocument()
    expect(fetchTaskById).toHaveBeenCalledOnce()
  })

  it.each(["session", "unmount"])("retires queued and pending editor reads on %s", async reason => {
    const feed = vi.spyOn(realtime, "on")
    const resync = vi.spyOn(realtime, "onResync")
    const earlier = Promise.withResolvers<Todo>()
    vi.mocked(fetchTaskById).mockReturnValueOnce(earlier.promise)
    active = [friendsTask()]
    const first = render(<TodosPage />)
    await openEditor("Their task")
    const change = feed.mock.calls.filter(([event]) => event === "TaskFeedChanged").at(-1)![1]
    const reconnect = resync.mock.calls.at(-1)![0]
    const update = () => change({ taskId: "f-1", actorId: ME, action: "task.updated", timestamp: "" })
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const before = vi.getTimerCount()
    act(update)
    expect(vi.getTimerCount()).toBe(before + 1)
    if (reason === "session") {
      act(advanceSessionEpoch)
      expect(vi.getTimerCount()).toBe(before)
    }
    first.unmount()
    expect(vi.getTimerCount()).toBeLessThanOrEqual(before)
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(fetchTaskById).not.toHaveBeenCalled()

    // A fresh instance can show the same id. Even a captured old handler is inert.
    vi.useRealTimers()
    const second = render(<TodosPage />)
    await openEditor("Their task")
    act(update)
    await act(async () => reconnect())
    expect(fetchTaskById).not.toHaveBeenCalled()
    act(() => { void resync.mock.calls.at(-1)![0]() })
    const signal = vi.mocked(fetchTaskById).mock.calls[0][1]
    expect(signal?.aborted).toBe(false)
    if (reason === "session") {
      act(advanceSessionEpoch)
      expect(signal?.aborted).toBe(true)
    }
    second.unmount()
    expect(signal?.aborted).toBe(true)
    render(<TodosPage />)
    const current = await openEditor("Their task")
    await act(async () => earlier.reject({ response: { status: 403 } }))
    expect(current).toBeInTheDocument()
    expect(fetchTaskById).toHaveBeenCalledOnce()
  })

  it.each(["button", "Space", "join"])("shares the real card lock with the cursor, starting with %s", async (first) => {
    realCards = true
    active = [task({ status: first === "join" ? TodoStatus.Pending : TodoStatus.InProgress })]
    let finish!: () => void
    const blocked = new Promise<void>((resolve) => { finish = resolve })
    vi.mocked(api.put).mockImplementation(async () => {
      await blocked
      return { data: null }
    })
    render(<TodosPage />)
    const button = await screen.findByRole("button", { name: first === "join" ? /Take it/ : "Mark as complete" })
    fireEvent.keyDown(document.body, { key: "j" })
    if (first === "Space") fireEvent.keyDown(document.body, { key: " " })
    else fireEvent.click(button)
    expect(button).toBeDisabled()
    fireEvent.click(button)
    fireEvent.keyDown(document.body, { key: " " })
    if (first !== "Space") expect(api.put).not.toHaveBeenCalled()
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    fireEvent.keyDown(document.body, { key: " " })
    await act(async () => finish())
    expect(api.put).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/t-1", {
      status: first === "join" ? "inProgress" : "done",
    })
  })

  it("cancels the whole selection before any write and retains it for retry", async () => {
    active = [task(), task({ id: "t-2", title: "Second", openSubtaskCount: 2 })]
    vi.mocked(api.put).mockResolvedValue({ data: null })
    render(<TodosPage />)
    const user = userEvent.setup()
    await card("Second")
    await user.keyboard("{Control>}a{/Control}")
    const bar = screen.getByRole("button", { name: "Clear the selection" }).closest<HTMLElement>('[role="status"]')!
    await user.click(within(bar).getByRole("button", { name: /Complete/ }))
    expect(screen.getByText(/2 unfinished subtasks/)).toHaveTextContent(/2 tasks/)
    expect(api.put).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: " " })
    await user.click(screen.getByRole("checkbox"))
    await user.click(screen.getByRole("button", { name: "Keep working" }))
    expect(getBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING)).toBe(false)
    expect(api.put).not.toHaveBeenCalled()
    expect(bar).toHaveTextContent("2")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await user.click(within(bar).getByRole("button", { name: /Complete/ }))
    await user.click(screen.getByRole("checkbox"))
    await user.click(screen.getByRole("button", { name: "Complete anyway" }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
    expect(getBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING)).toBe(true)
  })

  it("reserves the whole group before its first write and completes in sequence", async () => {
    active = [task(), task({ id: "t-2", title: "Second", openSubtaskCount: 1 })]
    setBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING, true)
    let finish!: () => void
    const blocked = new Promise<void>((resolve) => { finish = resolve })
    vi.mocked(api.put).mockResolvedValue({ data: null }).mockImplementationOnce(async () => {
      await blocked
      return { data: null }
    })
    render(<TodosPage />)
    const user = userEvent.setup()
    await card("Second")
    await user.keyboard("{Control>}a{/Control}")
    const bar = screen.getByRole("button", { name: "Clear the selection" }).closest<HTMLElement>('[role="status"]')!
    await user.click(within(bar).getByRole("button", { name: /Complete/ }))
    await user.keyboard("G ")
    expect(api.put).toHaveBeenCalledTimes(1)
    await act(async () => finish())
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
    expect(new Set(vi.mocked(api.put).mock.calls.map(([url]) => url)).size).toBe(2)
  })

  it("does not treat a masked row as proof that no subtasks remain", async () => {
    active = [friendsTask({ hidden: true, status: "", openSubtaskCount: 0 })]
    vi.mocked(setViewerPreference).mockResolvedValue({ completedByViewer: true } as Awaited<ReturnType<typeof setViewerPreference>>)
    render(<TodosPage />)
    await card("Their task")
    const user = userEvent.setup()
    await user.keyboard("j ")
    expect(screen.getByRole("dialog")).toHaveTextContent(/hidden/i)
    await user.keyboard("{Escape}")
    expect(setViewerPreference).not.toHaveBeenCalled()
    expect(api.put).not.toHaveBeenCalled()
  })

  it("completes an own task: the card leaves and the completed preview is read again", async () => {
    active = [task()]
    vi.mocked(api.put).mockResolvedValue({ data: null })
    render(<TodosPage />)

    await card("Write the report")
    const reads = () => vi.mocked(api.get).mock.calls.filter(([url, config]) =>
      url === "/todos/api/v1/todos" && (config?.params as { isCompleted?: boolean } | undefined)?.isCompleted === true).length
    const before = reads()
    completed = [task({ status: TodoStatus.Done, isCompleted: true, title: "Filed on the server" })]
    await press("Write the report", "Complete")

    await waitFor(() => expect(screen.queryByRole("article", { name: "Write the report" })).not.toBeInTheDocument())
    expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "done" })
    expect(toastTitles()).toContain("Task completed")
    expect(reads()).toBe(before + 1)
    fireEvent.click(await screen.findByRole("button", { name: /Completed/ }))
    expect(await card("Filed on the server")).toBeInTheDocument()
  })

  it("keeps the card and says so when completing fails", async () => {
    active = [task()]
    vi.mocked(api.put).mockRejectedValue(new Error("Conflict"))
    render(<TodosPage />)

    await press("Write the report", "Complete")

    await waitFor(() => expect(toastTitles()).toContain("Couldn't update task"))
    expect(screen.getByRole("article", { name: "Write the report" })).toBeInTheDocument()
  })

  it("completes a friend's shared task for the viewer only", async () => {
    active = [friendsTask()]
    vi.mocked(setViewerPreference).mockResolvedValue({ completedByViewer: true, ownerCompleted: false } as Awaited<ReturnType<typeof setViewerPreference>>)
    render(<TodosPage />)

    await press("Their task", "Complete")

    await waitFor(() => expect(setViewerPreference).toHaveBeenCalledWith("f-1", { completedByViewer: true }))
    expect(api.put).not.toHaveBeenCalled()
    await waitFor(() => expect(toastTitles()).toContain("Task completed"))
  })

  it("will not touch a friend's task its author has closed", async () => {
    active = [friendsTask({ ownerCompleted: true })]
    render(<TodosPage />)

    await press("Their task", "Complete")

    expect(toastTitles()).toContain("Couldn't reopen task")
    expect(setViewerPreference).not.toHaveBeenCalled()
  })

  it.each(["Delete", "Backspace"])("keeps the first Undo when %s repeats over the next row", async (key) => {
    active = [task(), task({ id: "t-2", title: "Second" })]
    await renderForKeys()
    expect(fireEvent.keyDown(document.body, { key: "j" })).toBe(false)
    const rows = () => screen.queryAllByRole("article")
    const [first, second] = active.map(t => t.title)
    expect(rows()[0]).toHaveAttribute("aria-current", "true")
    expect(fireEvent.keyDown(document.body, { key })).toBe(false)
    expect(rows()[0]).toHaveAttribute("aria-label", second)
    expect(rows()[0]).toHaveAttribute("aria-current", "true")
    const offer = useToastStore.getState().toasts.find(t => t.title === "Task deleted")!
    expect(fireEvent.keyDown(document.body, { key, repeat: true })).toBe(false)
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS - 1) })
    expect(api.delete).not.toHaveBeenCalled()
    expect(rows()).toHaveLength(1)
    act(() => offer.action!.onClick())
    expect(rows().map(row => row.getAttribute("aria-label"))).toEqual([first, second])
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS) })
    expect(api.delete).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key })
    expect(rows().map(row => row.getAttribute("aria-label"))).toEqual([first])
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS) })
    expect(api.delete).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/t-2")
  })

  it("keeps an optimistic deletion through a resync inside Undo, then restores exactly once", async () => {
    active = [task()]
    render(<TodosPage />)
    await press("Write the report", "Delete")
    active = [task(), task({ id: "t-2", title: "New row" })]
    await act(async () => feed.resync!())
    expect(screen.getByRole("article", { name: "New row" })).toBeInTheDocument()
    expect(screen.queryByRole("article", { name: "Write the report" })).toBeNull()
    act(() => useToastStore.getState().toasts.find(t => t.title === "Task deleted")!.action!.onClick())
    expect(screen.getAllByRole("article", { name: "Write the report" })).toHaveLength(1)
    expect(api.delete).not.toHaveBeenCalled()
  })

  it("restores a refused deletion in place after the timer expires on the mounted page", async () => {
    active = [task(), task({ id: "t-2", title: "Second" }), task({ id: "t-3", title: "Third" })]
    vi.mocked(api.delete).mockRejectedValue(new Error("Forbidden"))
    render(<TodosPage />)
    const row = await card("Second")
    vi.useFakeTimers()
    fireEvent.click(within(row).getByRole("button", { name: "Delete" }))
    expect(row).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))
    expect(api.delete).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/t-2")
    expect(toastTitles()).toContain("Couldn't delete task")
    expect(screen.getAllByRole("article").map(r => r.getAttribute("aria-label"))).toEqual(active.map(t => t.title))
  })

  it("undoes a deletion, then commits the next one on unmount and reports refusal", async () => {
    active = [task(), task({ id: "t-2", title: "Call the venue" })]
    vi.mocked(api.delete).mockRejectedValue(new Error("Forbidden"))
    const { unmount } = render(<TodosPage />)

    await press("Call the venue", "Delete")
    expect(screen.queryByRole("article", { name: "Call the venue" })).not.toBeInTheDocument()
    const offer = useToastStore.getState().toasts.find((t) => t.title === "Task deleted")
    act(() => offer!.action!.onClick())
    expect(await card("Call the venue")).toBeInTheDocument()
    expect(api.delete).not.toHaveBeenCalled()

    await press("Call the venue", "Delete")
    unmount()
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/todos/api/v1/todos/t-2"))
    await waitFor(() => expect(toastTitles()).toContain("Couldn't delete task"))
  })

  it("creates a task from the panel, and says so when it cannot", async () => {
    active = [task()]
    render(<TodosPage />)
    await card("Write the report")
    vi.mocked(api.post).mockResolvedValueOnce({ data: task({ id: "t-new", title: "Book the train" }) })
    const read = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockImplementation((url, config) =>
      url === "/todos/api/v1/todos" ? new Promise(() => undefined) : read(url, config))

    await act(() => panel.onSubmit!({ title: "Book the train" } as CreateTodoPayload))
    expect(await card("Book the train")).toBeInTheDocument()
    expect(toastTitles()).toContain("Task created")

    vi.mocked(api.post).mockRejectedValueOnce(new Error("Title is required"))
    await act(async () => {
      await expect(panel.onSubmit!({ title: "" } as CreateTodoPayload)).rejects.toThrow("Title is required")
    })
    expect(toastTitles()).toContain("Couldn't create task")
  })

  it.each([
    { before: 0, after: 1, late: true },
    { before: 0, after: 1, late: false },
    { before: 1, after: 0, late: true },
    { before: 1, after: 0, late: false },
  ])("keeps the branch count on Space across reopen ($before → $after, parent PUT late=$late)", async ({ before, after, late }) => {
    active = [task({ openSubtaskCount: before })]
    const reply = Promise.withResolvers<Todo>()
    vi.mocked(api.put).mockResolvedValue({ data: task({ status: "Done" }) })
      .mockImplementationOnce(async () => ({ data: await reply.promise }))
    render(<TodosPage />)
    await openEditor("Write the report")
    const first = editor.props!
    const saving = first.onSave({ title: "Renamed" } as UpdateTodoPayload)
    expect(api.put).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/t-1", { title: "Renamed" })
    act(() => first.onClose())
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await openEditor("Write the report")
    const reopened = editor.props!
    const reads = vi.mocked(api.get).mock.calls.length
    const deliver = () => act(async () => {
      reply.resolve(task({ title: "Renamed", openSubtaskCount: before }))
      await saving
    })
    if (!late) await deliver()
    act(() => reopened.onOpenSubtaskCountChange(after))
    act(() => reopened.onClose())
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    if (late) await deliver()

    const renamed = await card("Renamed")
    act(() => renamed.focus())
    expect(renamed).toHaveFocus()
    expect(api.get).toHaveBeenCalledTimes(reads)
    await userEvent.setup().keyboard("j ")
    expect(api.put).toHaveBeenCalledTimes(after ? 1 : 2)
    if (after) expect(screen.getByRole("dialog")).toHaveTextContent("1 unfinished subtask")
    else expect(api.put).toHaveBeenLastCalledWith("/todos/api/v1/todos/t-1", { status: "done" })
  })

  it("accepts a later parent count when the branch change preceded the PUT", async () => {
    active = [task({ openSubtaskCount: 0 })]
    vi.mocked(api.put).mockResolvedValue({ data: task({ title: "Renamed", openSubtaskCount: 0 }) })
    render(<TodosPage />)
    await openEditor("Write the report")
    act(() => editor.props!.onOpenSubtaskCountChange(1))
    await act(() => editor.props!.onSave({ title: "Renamed" } as UpdateTodoPayload))
    act(() => editor.props!.onClose())
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const renamed = await card("Renamed")
    act(() => renamed.focus())
    expect(renamed).toHaveFocus()
    await userEvent.setup().keyboard("j ")
    expect(api.put).toHaveBeenLastCalledWith("/todos/api/v1/todos/t-1", { status: "done" })
  })

  it("saves the editor's changes without submitting status and updates the card", async () => {
    const user = userEvent.setup()
    active = [task({ status: TodoStatus.InProgress })]
    vi.mocked(api.put).mockResolvedValue({ data: task({ title: "Renamed", status: TodoStatus.InProgress }) })
    render(<TodosPage />)

    await user.click(within(await openEditor("Write the report")).getByRole("button", { name: "Save" }))

    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { title: "Renamed" }))
    expect(await card("Renamed")).toBeInTheDocument()
  })

  it("tells the editor when a save fails", async () => {
    active = [task()]
    vi.mocked(api.put).mockRejectedValue(new Error("Title is too long"))
    render(<TodosPage />)
    await openEditor("Write the report")

    await expect(editor.props!.onSave({ title: "x" } as UpdateTodoPayload)).rejects.toThrow("Title is too long")
    expect(toastTitles()).toContain("Couldn't save changes")
  })

  it("saves the viewer's own category and reads the task again", async () => {
    const user = userEvent.setup()
    active = [friendsTask()]
    vi.mocked(setViewerPreference).mockResolvedValue({} as Awaited<ReturnType<typeof setViewerPreference>>)
    vi.mocked(fetchTaskById).mockResolvedValue(friendsTask({ title: "Their task, filed" }))
    render(<TodosPage />)

    await user.click(within(await openEditor("Their task")).getByRole("button", { name: "My category" }))

    await waitFor(() => expect(setViewerPreference).toHaveBeenCalledWith("f-1", { viewerCategoryId: "cat-2", updateViewerCategory: true }))
    expect(await card("Their task, filed")).toBeInTheDocument()
  })

  it("keeps a successful join when an older list arrives with other task updates", async () => {
    active = [friendsTask()]
    vi.mocked(joinTodo).mockResolvedValue(friendsTask({ isWorking: true }))
    render(<TodosPage />)
    const row = await card("Their task")
    let finish!: () => void
    const get = vi.mocked(api.get)
    const fallback = get.getMockImplementation()!
    get.mockImplementation((url, config) => (config?.params as { isCompleted?: boolean })?.isCompleted === false
      ? new Promise(resolve => { finish = () => resolve({ data: { items: [friendsTask(), task()], totalCount: 2 } }) })
      : fallback(url, config))
    await act(async () => feed.resync!())
    await press("Their task", "Join")
    await waitFor(() => expect(row).toHaveAttribute("data-working", "true"))
    await act(async () => finish())
    expect(await card("Write the report")).toBeInTheDocument()
    expect(await card("Their task")).toHaveAttribute("data-working", "true")
  })

  it("starts and stops work from the editor: status for the owner, a worker row for a friend", async () => {
    const user = userEvent.setup()
    active = [task(), friendsTask()]
    vi.mocked(api.put).mockResolvedValue({ data: null })
    vi.mocked(joinTodo).mockResolvedValue(friendsTask({ isWorking: true }))
    vi.mocked(leaveTodo).mockResolvedValue(undefined)
    render(<TodosPage />)

    const mine = await openEditor("Write the report")
    await user.click(within(mine).getByRole("button", { name: "Start" }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "inProgress" }))
    await waitFor(() => expect(editor.props!.todo.status).toBe("In Progress"))
    await user.click(within(mine).getByRole("button", { name: "Stop" }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "todo" }))

    await waitFor(() => expect(editor.props!.todo.status).toBe("Todo"))
    const theirs = await openEditor("Their task")
    await user.click(within(theirs).getByRole("button", { name: "Start" }))
    await waitFor(() => expect(joinTodo).toHaveBeenCalledWith("f-1"))
    await waitFor(() => expect(editor.props!.todo.isWorking).toBe(true))
    await user.click(within(theirs).getByRole("button", { name: "Stop" }))
    await waitFor(() => expect(leaveTodo).toHaveBeenCalledWith("f-1"))
    await waitFor(() => expect(editor.props!.todo.isWorking).toBe(false))
  })

  it("explains a full task when joining from its card, and reads it again", async () => {
    active = [friendsTask()]
    vi.mocked(joinTodo).mockRejectedValue({ response: { status: 409 } })
    vi.mocked(fetchTaskById).mockResolvedValue(friendsTask({ workerCount: 3 }))
    render(<TodosPage />)

    await press("Their task", "Join")

    await waitFor(() => expect(toastTitles()).toContain("Task is full or you have already joined"))
    await waitFor(() => expect(fetchTaskById).toHaveBeenCalledWith("f-1"))
  })

  it("takes its own task into work from the card through its status", async () => {
    active = [task()]
    vi.mocked(api.put).mockResolvedValue({ data: null })
    render(<TodosPage />)

    await press("Write the report", "Join")

    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "inProgress" }))
    expect(joinTodo).not.toHaveBeenCalled()
  })

  it("duplicates from the editor, and says so when it cannot", async () => {
    const user = userEvent.setup()
    active = [task()]
    vi.mocked(duplicateTodo).mockResolvedValueOnce(task({ id: "t-copy" })).mockRejectedValueOnce(new Error("Limit reached"))
    render(<TodosPage />)
    const dialog = await openEditor("Write the report")

    await user.click(within(dialog).getByRole("button", { name: "Duplicate" }))
    await waitFor(() => expect(toastTitles()).toContain("Task duplicated"))
    await user.click(within(dialog).getByRole("button", { name: "Duplicate" }))
    await waitFor(() => expect(toastTitles()).toContain("Couldn't duplicate task"))
  })

  it("keeps a confirmed key priority when the private card's details arrive late", async () => {
    active = [task({ hidden: true, priority: TodoPriority.High })]
    let finish!: (value: Todo) => void
    vi.mocked(fetchTaskById).mockReturnValue(new Promise(resolve => { finish = resolve }))
    vi.mocked(setTaskHidden).mockResolvedValue({ hidden: false, categoryName: null, categoryId: null })
    const updatedAt = "2026-10-21T11:00:00Z"
    vi.mocked(api.put).mockResolvedValue({ data: task({ priority: TodoPriority.Urgent, isVisuallyUrgent: true, updatedAt }) })
    await renderForKeys()
    const row = screen.getByRole("article", { name: "Write the report" })
    fireEvent.keyDown(document.body, { key: "j" })
    fireEvent.keyDown(document.body, { key: "Enter" })
    await act(() => vi.advanceTimersByTimeAsync(REVEAL_WAIT_MS + 1))
    fireEvent.keyDown(document.body, { key: "5" })
    await act(() => vi.advanceTimersByTimeAsync(PRIORITY_SETTLE_MS + 1))
    expect(row).toHaveAttribute("data-updated", updatedAt)
    expect(row).toHaveAttribute("data-priority", TodoPriority.Urgent)
    await act(async () => finish({ ...active[0], description: "Details", isVisuallyUrgent: false }))
    expect(row).toHaveAttribute("data-description", "Details")
    expect(row).toHaveAttribute("data-priority", TodoPriority.Urgent)
    expect(row).toHaveAttribute("data-urgent", "true")
    expect(row).toHaveAttribute("data-updated", updatedAt)
    expect(api.put).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/t-1", { priority: 5 })
  })

  it("changes the priority of the viewer's own task only", async () => {
    active = [task(), friendsTask()]
    vi.mocked(api.put).mockResolvedValue({ data: task({ priority: TodoPriority.Urgent }) })
    await renderForKeys()
    const theirs = screen.getByRole("article", { name: "Their task" })
    const mine = screen.getByRole("article", { name: "Write the report" })
    fireEvent.click(within(theirs).getByRole("button", { name: "Priority 5" }))
    expect(theirs).toHaveAttribute("data-priority", TodoPriority.Medium)
    await act(() => vi.advanceTimersByTimeAsync(PRIORITY_SETTLE_MS + 1))
    expect(api.put).not.toHaveBeenCalled()

    fireEvent.keyDown(document.body, { key: "Tab" })
    act(() => theirs.focus())
    expect(theirs).toHaveAttribute("aria-current", "true")
    fireEvent.keyDown(theirs, { key: "4" })
    expect(theirs).toHaveAttribute("data-priority", TodoPriority.Medium)
    await act(() => vi.advanceTimersByTimeAsync(PRIORITY_SETTLE_MS + 1))
    expect(api.put).not.toHaveBeenCalled()
    fireEvent.click(within(mine).getByRole("button", { name: "Priority 5" }))
    await act(() => vi.advanceTimersByTimeAsync(PRIORITY_SETTLE_MS + 1))
    expect(theirs).toHaveAttribute("data-priority", TodoPriority.Medium)
    expect(mine).toHaveAttribute("data-priority", TodoPriority.Urgent)
    expect(api.put).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/t-1", { priority: 5 })
  })

  it.each([false, true])("only offers deletion for owned rows in a selection (mixed %s)", async mixed => {
    active = mixed ? [task(), friendsTask()] : [friendsTask()]
    await renderForKeys()
    fireEvent.keyDown(document.body, { key: "a", ctrlKey: true })
    const bar = screen.getByRole("button", { name: "Clear the selection" }).closest<HTMLElement>('[role="status"]')!
    expect(within(bar).getByRole("button", { name: /Complete/ })).toBeEnabled()
    if (mixed) {
      fireEvent.click(within(bar).getByRole("button", { name: /Delete 1/ }))
      expect(toastTitles()).toContain("Task deleted")
    } else {
      expect(within(bar).queryByRole("button", { name: /Delete/ })).toBeNull()
    }
    expect(screen.getByRole("article", { name: "Their task" })).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))
    expect(vi.mocked(api.delete).mock.calls.map(([url]) => url)).toEqual(mixed ? ["/todos/api/v1/todos/t-1"] : [])
  })

  it("restores only refused rows in order around unselected cards after the batch timer", async () => {
    active = ["a", "b", "c", "d", "e"].map(id => task({ id, title: id }))
    vi.mocked(api.delete).mockImplementation(async url => {
      if (url.endsWith("/a")) return { data: null }
      throw new Error("Forbidden")
    })
    await renderForKeys()
    for (const key of "jxjxjjx") expect(fireEvent.keyDown(document.body, { key })).toBe(false)
    const bar = screen.getByRole("button", { name: "Clear the selection" }).closest<HTMLElement>('[role="status"]')!
    fireEvent.click(within(bar).getByRole("button", { name: /Delete/ }))
    const titles = () => screen.getAllByRole("article").map(row => row.getAttribute("aria-label"))
    expect(titles()).toEqual(["c", "e"])
    expect(api.delete).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))
    expect(vi.mocked(api.delete).mock.calls.map(([url]) => url)).toEqual(["a", "b", "d"].map(id => `/todos/api/v1/todos/${id}`))
    expect(toastTitles()).toContain("Couldn't delete some tasks")
    expect(titles()).toEqual(["b", "c", "d", "e"])
  })

  it("deletes a whole selection under one undo window, and reports the ones the server kept", async () => {
    const user = userEvent.setup()
    active = [task(), task({ id: "t-2", title: "Call the venue" }), task({ id: "t-3", title: "Send invites" })]
    vi.mocked(api.delete).mockImplementation(async (url) => {
      if (String(url).endsWith("/t-3")) throw new Error("Forbidden")
      return { data: null }
    })
    const { unmount } = render(<TodosPage />)
    await card("Send invites")

    await user.keyboard("{Control>}a{/Control}")
    const bar = (await screen.findByRole("button", { name: "Clear the selection" })).closest<HTMLElement>('[role="status"]')!
    expect(bar).toHaveTextContent("3")
    await user.click(within(bar).getByRole("button", { name: /Delete/ }))

    await waitFor(() => expect(screen.queryAllByRole("article")).toHaveLength(0))
    expect(toastTitles()).toContain("3 tasks deleted")
    expect(api.delete).not.toHaveBeenCalled()

    unmount()
    await waitFor(() => expect(api.delete).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(toastTitles()).toContain("Couldn't delete some tasks"))
  })
})
