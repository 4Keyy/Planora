import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import BranchPage from "@/app/(app)/branch/[id]/page"
import { api, duplicateTodo, fetchTaskById, joinTodo, leaveTodo, setViewerPreference } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import { resetCategoriesCache } from "@/hooks/use-categories"
import { useToastStore } from "@/store/toast"
import { sendMessage } from "@/lib/chats"
import { TodoPriority, TodoStatus, type Todo, type UpdateTodoPayload } from "@/types/todo"

// `/branch/{id}` owns the task and wires each editor action to the API. The editor is a stand-in
// whose buttons call those actions, so each test reads what the page sends and what it says.
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "t-1" }),
  useRouter: () => router,
  usePathname: () => "/branch/t-1",
}))

type EditorProps = {
  todo: Todo
  categories: { id: string }[]
  onSave: (payload: UpdateTodoPayload) => Promise<void>
  onSaveViewerPreference: (preference: { viewerCategoryId: string | null }) => Promise<void>
  onStartWork: () => Promise<void>
  onLeave: () => Promise<void>
  onCompleteTask: () => Promise<void>
  onDuplicate: () => Promise<void>
}
const editor = vi.hoisted(() => ({ props: undefined as EditorProps | undefined }))
vi.mock("@/components/todos/edit-todo-modal", () => ({
  TodoEditor: (props: EditorProps) => {
    editor.props = props
    const swallow = (run: () => Promise<void>) => () => { void run().catch(() => undefined) }
    return (
      <section aria-label={`Editing ${props.todo.title}`} data-categories={props.categories.length}>
        <button type="button" onClick={swallow(() => props.onSave({ title: "Renamed" } as UpdateTodoPayload))}>Save</button>
        <button type="button" onClick={swallow(() => props.onSaveViewerPreference({ viewerCategoryId: "cat-2" }))}>My category</button>
        <button type="button" onClick={swallow(props.onStartWork)}>Start</button>
        <button type="button" onClick={swallow(props.onLeave)}>Stop</button>
        <button type="button" onClick={swallow(props.onCompleteTask)}>Complete</button>
        <button type="button" onClick={swallow(props.onDuplicate)}>Duplicate</button>
      </section>
    )
  },
}))

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), put: vi.fn() },
  parseApiResponse: (data: unknown) => data,
  getApiErrorMessage: (error: unknown, fallback = "Something went wrong") => (error instanceof Error ? error.message : fallback),
  fetchTaskById: vi.fn(),
  duplicateTodo: vi.fn(),
  joinTodo: vi.fn(),
  leaveTodo: vi.fn(),
  setViewerPreference: vi.fn(),
}))

const ME = "user-me"
const CHAT_TASK = "61f98219-2ceb-4bae-a0e2-59e153ace2b2"
const CONTACT = "d17cd59f-c72d-4d18-8633-d59b6148cd7e"
vi.mock("@/lib/chats", async original => ({
  ...await original<typeof import("@/lib/chats")>(), sendMessage: vi.fn(),
  getChatContext: vi.fn().mockResolvedValue("frozen-friendship"),
}))
vi.mock("@/hooks/use-friends", () => ({
  useFriendList: () => ({ friends: [
    { id: "c78b6875-e783-4434-b8c7-627aa3d1fcaf", firstName: "Later", lastName: "Contact" },
    { id: CONTACT, firstName: "Jo", lastName: "Smith" },
  ], friendStatus: "ready", retryFriends: vi.fn() }),
}))

const task = (overrides: Partial<Todo> = {}): Todo => ({
  id: "t-1",
  userId: ME,
  title: "Plan the offsite",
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

const friendsTask = (overrides: Partial<Todo> = {}) => task({ userId: "user-friend", isPublic: true, ...overrides })

beforeEach(() => {
  vi.mocked(sendMessage).mockReset().mockResolvedValue({ id: CHAT_TASK, seq: 2, replayed: false })
  router.push.mockReset()
  editor.props = undefined
  useToastStore.setState({ toasts: [] })
  resetCategoriesCache()
  useAuthStore.setState({
    isAuthenticated: true,
    user: { userId: ME, email: "me@example.com", firstName: "Grace", lastName: "Hopper" },
  })
  vi.mocked(fetchTaskById).mockReset().mockResolvedValue(task())
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: [{ id: "cat-1", name: "Work", color: "#111827" }] })
  vi.mocked(api.put).mockReset()
  for (const fn of [duplicateTodo, joinTodo, leaveTodo, setViewerPreference]) vi.mocked(fn).mockReset()
})

const toastTitles = () => useToastStore.getState().toasts.map((t) => t.title)
const opened = () => screen.findByRole("region", { name: /^Editing / })

describe("Branch page", () => {
  it("only sends a link to an existing recipient after confirmation", async () => {
    const user = userEvent.setup()
    vi.mocked(fetchTaskById).mockResolvedValue(task({ id: CHAT_TASK, isPublic: true, sharedWithUserIds: [CONTACT] }))
    render(<BranchPage />)
    await user.click(await screen.findByRole("button", { name: "Share in chat" }))
    expect(screen.queryByText("Later Contact")).toBeNull()
    await user.click(await screen.findByRole("radio", { name: "Jo Smith" }))
    expect(sendMessage).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Send task link" }))
    expect(await screen.findByRole("link", { name: "Open chat" })).toHaveAttribute("href", "/chats?friendId=" + CONTACT)
    expect(sendMessage).toHaveBeenCalledWith(CONTACT,
      { taskId: CHAT_TASK, body: "", commandId: expect.any(String) }, expect.any(AbortSignal), "frozen-friendship")
    expect(api.put).not.toHaveBeenCalled()
  })

  it("refuses a stale recipient even when the all-friends flag is still true", async () => {
    const user = userEvent.setup()
    vi.mocked(fetchTaskById).mockResolvedValueOnce(task({ id: CHAT_TASK, isPublic: true, sharedWithUserIds: [CONTACT] }))
      .mockResolvedValueOnce(task({ id: CHAT_TASK, isPublic: true, sharedWithUserIds: [] }))
    render(<BranchPage />)
    await user.click(await screen.findByRole("button", { name: "Share in chat" }))
    await user.click(await screen.findByRole("radio", { name: "Jo Smith" }))
    await user.click(screen.getByRole("button", { name: "Send task link" }))
    expect(await screen.findByText(/Can’t send this task link/)).toBeInTheDocument()
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it.each([{ hidden: true }, { parentTodoId: "root" }, { isCompleted: true }, { userId: CONTACT }])(
    "does not offer sharing for an ineligible branch %o", async override => {
      vi.mocked(fetchTaskById).mockResolvedValue(task({ id: CHAT_TASK, sharedWithUserIds: [CONTACT], ...override }))
      render(<BranchPage />)
      await opened()
      expect(screen.queryByRole("button", { name: "Share in chat" })).toBeNull()
    })

  it("opens the task in the editor with the categories", async () => {
    render(<BranchPage />)

    expect(await screen.findByRole("region", { name: "Editing Plan the offsite" })).toHaveAttribute("data-categories", "1")
    expect(fetchTaskById).toHaveBeenCalledWith("t-1", expect.any(AbortSignal))
    expect(api.get).toHaveBeenCalledWith("/categories/api/v1/categories", { signal: expect.any(AbortSignal) })
  })

  it.each([403, 404])("shows the same missing-task scene on %i", async (status) => {
    vi.mocked(fetchTaskById).mockRejectedValue({ response: { status } })
    render(<BranchPage />)

    await waitFor(() => expect(screen.getByRole("heading", { name: "This task isn't here." })).toBeVisible())
    expect(screen.queryByRole("region", { name: /^Editing / })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it.each([new Error("offline"), { response: { status: 503 } }])("retries a transient read failure (%o)", async error => {
    const user = userEvent.setup()
    vi.mocked(fetchTaskById).mockRejectedValueOnce(error)
    render(<BranchPage />)
    const retry = await screen.findByRole("button", { name: "Retry" })
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't load this task")
    expect(screen.queryByText("This task isn't here.")).toBeNull()
    await user.click(retry)
    expect(await opened()).toBeVisible()
    expect(fetchTaskById).toHaveBeenCalledTimes(2)
    expect(fetchTaskById).toHaveBeenLastCalledWith("t-1", expect.any(AbortSignal))
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it("keeps the editor mounted after a failed refresh, then clears it if access is lost", async () => {
    const user = userEvent.setup()
    vi.mocked(fetchTaskById).mockResolvedValueOnce(friendsTask())
      .mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce({ response: { status: 403 } })
    render(<BranchPage />)
    const region = await opened()
    await user.click(screen.getByRole("button", { name: "My category" }))
    const retry = await screen.findByRole("button", { name: "Retry" })
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't refresh this task")
    expect(await opened()).toBe(region)
    await user.click(retry)
    await waitFor(() => expect(screen.getByRole("heading", { name: "This task isn't here." })).toBeVisible())
    expect(region).not.toBeInTheDocument()
  })

  it("does not start a follow-up read when a category save outlives the page", async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof setViewerPreference>>>()
    vi.mocked(fetchTaskById).mockResolvedValueOnce(friendsTask())
    vi.mocked(setViewerPreference).mockReturnValueOnce(pending.promise)
    const { unmount } = render(<BranchPage />)
    await opened()
    const save = editor.props!.onSaveViewerPreference({ viewerCategoryId: "cat-2" })
    expect(setViewerPreference).toHaveBeenCalledTimes(1)
    unmount()
    pending.resolve({
      todoId: "t-1", hiddenByViewer: false, viewerCategoryId: "cat-2",
      completedByViewer: null, ownerCompleted: false,
    })
    await save
    expect(fetchTaskById).toHaveBeenCalledTimes(1)
  })

  it("ignores an older refresh failure after a newer read succeeds", async () => {
    const earlier = Promise.withResolvers<Todo>()
    vi.mocked(fetchTaskById).mockResolvedValueOnce(friendsTask()).mockReturnValueOnce(earlier.promise)
      .mockResolvedValueOnce(friendsTask({ title: "Current" }))
    render(<BranchPage />)
    await opened()
    const save = editor.props!.onSaveViewerPreference
    const pending = save({ viewerCategoryId: "cat-1" })
    await waitFor(() => expect(fetchTaskById).toHaveBeenCalledTimes(2))
    await act(() => save({ viewerCategoryId: "cat-2" }))
    expect(vi.mocked(fetchTaskById).mock.calls[1][1]?.aborted).toBe(true)
    await act(async () => { earlier.reject(new Error("offline")); await pending })
    expect(screen.getByRole("region", { name: "Editing Current" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it("discards a late successful refresh after the newer read reports missing", async () => {
    const earlier = Promise.withResolvers<Todo>()
    vi.mocked(fetchTaskById).mockResolvedValueOnce(friendsTask()).mockReturnValueOnce(earlier.promise)
      .mockRejectedValueOnce({ response: { status: 404 } })
    render(<BranchPage />)
    await opened()
    const save = editor.props!.onSaveViewerPreference
    const pending = save({ viewerCategoryId: "cat-1" })
    await waitFor(() => expect(fetchTaskById).toHaveBeenCalledTimes(2))
    await act(() => save({ viewerCategoryId: "cat-2" }))
    await act(async () => { earlier.resolve(friendsTask()); await pending })
    await waitFor(() => expect(screen.getByRole("heading", { name: "This task isn't here." })).toBeVisible())
    expect(screen.queryByRole("region", { name: /^Editing / })).toBeNull()
  })

  it("still opens the task when the categories cannot be read", async () => {
    vi.mocked(api.get).mockRejectedValue(new Error("Category service down"))
    render(<BranchPage />)

    expect(await opened()).toHaveAttribute("data-categories", "0")
  })

  it("saves the owner's edits without submitting status", async () => {
    const user = userEvent.setup()
    vi.mocked(fetchTaskById).mockResolvedValue(task({ status: TodoStatus.InProgress }))
    vi.mocked(api.put).mockResolvedValue({ data: task({ title: "Renamed", status: TodoStatus.InProgress }) })
    render(<BranchPage />)
    await opened()

    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { title: "Renamed" }))
    expect(await screen.findByRole("region", { name: "Editing Renamed" })).toBeInTheDocument()
  })

  it("tells the owner when a save fails and hands the failure to the editor", async () => {
    vi.mocked(api.put).mockRejectedValue(new Error("Title is too long"))
    render(<BranchPage />)
    await opened()

    await expect(editor.props!.onSave({ title: "x" } as UpdateTodoPayload)).rejects.toThrow("Title is too long")
    expect(toastTitles()).toContain("Couldn't save changes")
  })

  it("saves the viewer's own category and reads the task again", async () => {
    const user = userEvent.setup()
    vi.mocked(fetchTaskById).mockResolvedValue(friendsTask())
    vi.mocked(setViewerPreference).mockResolvedValue({} as Awaited<ReturnType<typeof setViewerPreference>>)
    render(<BranchPage />)
    await opened()

    await user.click(screen.getByRole("button", { name: "My category" }))

    await waitFor(() => expect(setViewerPreference).toHaveBeenCalledWith("t-1", { viewerCategoryId: "cat-2", updateViewerCategory: true }))
    await waitFor(() => expect(fetchTaskById).toHaveBeenCalledTimes(2))
  })

  it("starts and stops work on the owner's task through its status", async () => {
    const user = userEvent.setup()
    vi.mocked(api.put).mockImplementation(async (_url, body) => ({ data: task({ status: (body as { status: string }).status === "inProgress" ? TodoStatus.InProgress : TodoStatus.Pending }) }))
    render(<BranchPage />)
    await opened()

    await user.click(screen.getByRole("button", { name: "Start" }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "inProgress" }))
    await user.click(screen.getByRole("button", { name: "Stop" }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "todo" }))
    expect(joinTodo).not.toHaveBeenCalled()
  })

  it("joins and leaves a friend's task as one of its workers", async () => {
    const user = userEvent.setup()
    vi.mocked(fetchTaskById).mockResolvedValue(friendsTask())
    vi.mocked(joinTodo).mockResolvedValue(friendsTask({ isWorking: true }))
    vi.mocked(leaveTodo).mockResolvedValue(undefined)
    render(<BranchPage />)
    await opened()

    await user.click(screen.getByRole("button", { name: "Start" }))
    await waitFor(() => expect(joinTodo).toHaveBeenCalledWith("t-1"))
    await user.click(screen.getByRole("button", { name: "Stop" }))
    await waitFor(() => expect(leaveTodo).toHaveBeenCalledWith("t-1"))
    expect(api.put).not.toHaveBeenCalled()
  })

  it("says so when work cannot start", async () => {
    const user = userEvent.setup()
    vi.mocked(api.put).mockRejectedValue(new Error("Conflict"))
    render(<BranchPage />)
    await opened()

    await user.click(screen.getByRole("button", { name: "Start" }))

    await waitFor(() => expect(toastTitles()).toContain("Couldn't update task"))
  })

  it("completes and reopens the owner's task", async () => {
    const user = userEvent.setup()
    vi.mocked(api.put).mockResolvedValueOnce({ data: task({ status: TodoStatus.Done, isCompleted: true }) })
    vi.mocked(api.put).mockResolvedValueOnce({ data: task() })
    render(<BranchPage />)
    await opened()

    await user.click(screen.getByRole("button", { name: "Complete" }))
    await waitFor(() => expect(toastTitles()).toContain("Task completed"))
    expect(api.put).toHaveBeenLastCalledWith("/todos/api/v1/todos/t-1", { status: "done" })

    await user.click(screen.getByRole("button", { name: "Complete" }))
    await waitFor(() => expect(toastTitles()).toContain("Task reopened"))
    expect(api.put).toHaveBeenLastCalledWith("/todos/api/v1/todos/t-1", { status: "todo" })
  })

  it("completes a friend's shared task for the viewer only", async () => {
    const user = userEvent.setup()
    vi.mocked(fetchTaskById).mockResolvedValue(friendsTask())
    vi.mocked(setViewerPreference).mockResolvedValue({ completedByViewer: true, ownerCompleted: false } as Awaited<ReturnType<typeof setViewerPreference>>)
    render(<BranchPage />)
    await opened()

    await user.click(screen.getByRole("button", { name: "Complete" }))

    await waitFor(() => expect(setViewerPreference).toHaveBeenCalledWith("t-1", { completedByViewer: true }))
    expect(api.put).not.toHaveBeenCalled()
    expect(toastTitles()).toContain("Task completed")
  })

  it("will not reopen a friend's task the author has closed", async () => {
    const user = userEvent.setup()
    vi.mocked(fetchTaskById).mockResolvedValue(friendsTask({ isCompletedByViewer: true, ownerCompleted: true }))
    render(<BranchPage />)
    await opened()

    await user.click(screen.getByRole("button", { name: "Complete" }))

    expect(toastTitles()).toContain("Couldn't reopen task")
    expect(setViewerPreference).not.toHaveBeenCalled()
  })

  it.each(["success", "failure"])("leaves a new screen alone after a late duplicate %s", async outcome => {
    const pending = Promise.withResolvers<Todo>()
    vi.mocked(duplicateTodo).mockReturnValueOnce(pending.promise)
    const user = userEvent.setup()
    const { unmount } = render(<BranchPage />)
    await opened()
    await user.click(screen.getByRole("button", { name: "Duplicate" }))
    expect(duplicateTodo).toHaveBeenCalledOnce()
    unmount()

    await act(async () => {
      if (outcome === "success") pending.resolve(task({ id: "copy" }))
      else pending.reject(new Error("Limit reached"))
    })
    expect(router.push).not.toHaveBeenCalled()
    expect(toastTitles()).toEqual([])
  })

  it("duplicates the task and opens the copy", async () => {
    const user = userEvent.setup()
    vi.mocked(duplicateTodo).mockResolvedValue(task({ id: "t-copy" }))
    render(<BranchPage />)
    await opened()

    await user.click(screen.getByRole("button", { name: "Duplicate" }))

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/branch/t-copy"))
    expect(toastTitles()).toContain("Task duplicated")
  })

  it("says so when the copy cannot be made", async () => {
    const user = userEvent.setup()
    vi.mocked(duplicateTodo).mockRejectedValue(new Error("Limit reached"))
    render(<BranchPage />)
    await opened()

    await user.click(screen.getByRole("button", { name: "Duplicate" }))

    await waitFor(() => expect(toastTitles()).toContain("Couldn't duplicate task"))
    expect(router.push).not.toHaveBeenCalled()
  })
})
