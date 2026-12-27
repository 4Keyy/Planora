import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import BranchPage from "@/app/(app)/branch/[id]/page"
import { api, fetchTaskById } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import { resetCategoriesCache } from "@/hooks/use-categories"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { realtime } from "@/lib/realtime/client"
import { TodoPriority, TodoStatus, type Todo } from "@/types/todo"

// The edges of `/branch/{id}` that `branch-page.test.tsx` leaves alone: an address without a task
// id, and the description the editor writes back into the page's copy of the task as it is typed.
const route = vi.hoisted(() => ({ params: { id: "t-1" } as { id?: string } }))
vi.mock("next/navigation", () => ({
  useParams: () => route.params,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/branch/t-1",
}))

type EditorProps = { todo: Todo; onDescriptionChange: (description: string) => void }
const editor = vi.hoisted(() => ({ props: undefined as EditorProps | undefined }))
vi.mock("@/components/todos/edit-todo-modal", () => ({
  TodoEditor: (props: EditorProps) => {
    editor.props = props
    return <section aria-label={`Editing ${props.todo.title}`}>{props.todo.description}</section>
  },
}))

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn() },
  parseApiResponse: (data: unknown) => data,
  fetchTaskById: vi.fn(),
}))

const task: Todo = {
  id: "t-1",
  userId: "user-me",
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
}

beforeEach(() => {
  route.params = { id: "t-1" }
  editor.props = undefined
  resetCategoriesCache()
  useAuthStore.setState({
    isAuthenticated: true,
    user: { userId: "user-me", email: "me@example.com", firstName: "Grace", lastName: "Hopper" },
  })
  vi.mocked(fetchTaskById).mockReset().mockResolvedValue(task)
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: [] })
})

describe("Branch page edges", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it.each(["task.updated", "task.completed", "task.reopened", "reconnect"])(
    "retires a shared editor after a denied access check on %s", async action => {
      const feed = vi.spyOn(realtime, "on")
      const resync = vi.spyOn(realtime, "onResync")
      vi.mocked(fetchTaskById).mockResolvedValueOnce({ ...task, userId: "friend", isPublic: true })
        .mockRejectedValueOnce({ response: { status: 403 } })
      render(<BranchPage />)
      const old = await screen.findByRole("region", { name: "Editing Plan the offsite" })
      act(() => {
        if (action === "reconnect") resync.mock.calls.at(-1)?.[0]()
        else {
          const change = feed.mock.calls.filter(([event]) => event === "TaskFeedChanged").at(-1)?.[1]
          for (const taskId of ["T-1", "t-1"]) change?.({ action, taskId, actorId: "friend", timestamp: "" })
        }
      })
      await screen.findByRole("heading", { name: "This task isn't here." })
      expect(old).not.toBeInTheDocument()
      expect(fetchTaskById).toHaveBeenCalledTimes(2)
    },
  )

  it("discards a late initial read on deletion without another request", async () => {
    const feed = vi.spyOn(realtime, "on")
    const earlier = Promise.withResolvers<Todo>()
    vi.mocked(fetchTaskById).mockReturnValueOnce(earlier.promise)
    render(<BranchPage />)
    const signal = vi.mocked(fetchTaskById).mock.calls[0][1]
    act(() => feed.mock.calls.find(([event]) => event === "TaskFeedChanged")?.[1]({
      action: "task.deleted", taskId: task.id, actorId: "friend", timestamp: "",
    }))
    expect(signal?.aborted).toBe(true)
    await act(async () => earlier.resolve(task))
    expect(screen.queryByRole("region", { name: "Editing Plan the offsite" })).toBeNull()
    await waitFor(() => expect(screen.getByText("This task isn't here.")).toBeVisible())
    expect(fetchTaskById).toHaveBeenCalledOnce()
  })

  it("ignores other tasks and owner echoes and cancels queued checks on navigation", async () => {
    const feed = vi.spyOn(realtime, "on")
    const { rerender } = render(<BranchPage />)
    await screen.findByRole("region", { name: "Editing Plan the offsite" })
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const update = (taskId: string) => feed.mock.calls.filter(([event]) => event === "TaskFeedChanged").at(-1)?.[1]({
      action: "task.updated", taskId, actorId: "friend", timestamp: "",
    })
    act(() => update("t-1"))
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    expect(fetchTaskById).toHaveBeenCalledOnce()
    route.params = { id: "t-2" }
    vi.mocked(fetchTaskById).mockResolvedValueOnce({ ...task, id: "t-2", userId: "friend" })
    await act(async () => rerender(<BranchPage />))
    act(() => update("t-1"))
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    expect(fetchTaskById).toHaveBeenCalledTimes(2)
    act(() => update("t-2"))
    route.params = { id: "t-3" }
    vi.mocked(fetchTaskById).mockResolvedValueOnce({ ...task, id: "t-3", title: "Current" })
    await act(async () => rerender(<BranchPage />))
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    expect(fetchTaskById).toHaveBeenCalledTimes(3)
    expect(screen.getByRole("region", { name: "Editing Current" })).toBeVisible()
  })

  it("keeps the editor on a transient reconnect failure and retries through the existing control", async () => {
    const resync = vi.spyOn(realtime, "onResync")
    const shared = { ...task, userId: "friend" }
    vi.mocked(fetchTaskById).mockResolvedValueOnce(shared)
      .mockRejectedValueOnce({ response: { status: 503 } })
      .mockResolvedValueOnce(shared)
    render(<BranchPage />)
    const before = await screen.findByRole("region", { name: "Editing Plan the offsite" })
    await act(async () => resync.mock.calls.at(-1)?.[0]())
    expect(screen.getByRole("region")).toBe(before)
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull())
    expect(screen.getByRole("region")).toBe(before)
    expect(fetchTaskById).toHaveBeenCalledTimes(3)
  })

  it("ignores an earlier task that finishes loading after navigation", async () => {
    let finish!: (value: Todo) => void
    vi.mocked(fetchTaskById).mockReturnValueOnce(new Promise<Todo>(resolve => { finish = resolve }))
      .mockResolvedValueOnce({ ...task, id: "t-2", title: "New branch" })
    const { rerender } = render(<BranchPage />)
    await waitFor(() => expect(fetchTaskById).toHaveBeenCalledTimes(1))
    route.params = { id: "t-2" }
    rerender(<BranchPage />)
    await screen.findByRole("region", { name: "Editing New branch" })
    await act(async () => finish(task))
    expect(screen.getByRole("region", { name: "Editing New branch" })).toBeVisible()
  })

  it.each(["success", "missing"])("cancels the initial read before showing another branch (%s)", async outcome => {
    const pending = Promise.withResolvers<Todo>()
    vi.mocked(fetchTaskById).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...task, id: "t-2", title: "Current" })
    const { rerender } = render(<BranchPage />)
    const previous = vi.mocked(fetchTaskById).mock.calls[0][1]
    route.params = { id: "t-2" }
    rerender(<BranchPage />)
    await screen.findByRole("region", { name: "Editing Current" })
    expect(previous?.aborted).toBe(true)
    expect(vi.mocked(fetchTaskById).mock.calls[1][1]?.aborted).toBe(false)
    await act(async () => {
      if (outcome === "missing") pending.reject({ response: { status: 404 } })
      else pending.resolve(task)
    })
    expect(screen.getByRole("region", { name: "Editing Current" })).toBeVisible()
    expect(screen.queryByText("This task isn't here.")).toBeNull()
  })

  it("retires the old read when the same viewer signs in again", async () => {
    const pending = Promise.withResolvers<Todo>()
    vi.mocked(fetchTaskById).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...task, title: "Fresh session" })
    render(<BranchPage />)
    const previous = vi.mocked(fetchTaskById).mock.calls[0][1]
    act(() => {
      advanceSessionEpoch()
      useAuthStore.setState({ user: { ...useAuthStore.getState().user! } })
    })
    expect(previous?.aborted).toBe(true)
    await screen.findByRole("region", { name: "Editing Fresh session" })
    await act(async () => pending.resolve(task))
    expect(screen.getByRole("region", { name: "Editing Fresh session" })).toBeVisible()
  })

  it.each(["route", "viewer"])("isolates a pending retry across a %s change", async change => {
    const pending = Promise.withResolvers<Todo>()
    vi.mocked(fetchTaskById).mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...task, id: change === "route" ? "t-2" : task.id, title: "Current" })
    const { rerender } = render(<BranchPage />)
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }))
    expect(fetchTaskById).toHaveBeenCalledTimes(2)
    if (change === "route") {
      route.params = { id: "t-2" }
      rerender(<BranchPage />)
    } else {
      act(() => useAuthStore.setState({ user: { ...useAuthStore.getState().user!, userId: "other" } }))
    }
    await screen.findByRole("region", { name: "Editing Current" })
    await act(async () => {
      if (change === "route") pending.reject({ response: { status: 404 } })
      else pending.resolve(task)
    })
    expect(screen.getByRole("region", { name: "Editing Current" })).toBeVisible()
    expect(screen.queryByText("This task isn't here.")).toBeNull()
  })

  it("asks for no task when the address names none", async () => {
    route.params = {}
    render(<BranchPage />)

    await waitFor(() => expect(api.get).toHaveBeenCalledWith(
      "/categories/api/v1/categories", { signal: expect.any(AbortSignal) },
    ))
    expect(fetchTaskById).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole("heading", { name: "This task isn't here." })).toBeVisible())
    expect(screen.queryByRole("region", { name: /^Editing / })).not.toBeInTheDocument()
  })

  it("keeps the description the editor writes as it is typed", async () => {
    render(<BranchPage />)
    await screen.findByRole("region", { name: "Editing Plan the offsite" })

    act(() => editor.props!.onDescriptionChange("Book the venue first"))

    expect(screen.getByRole("region", { name: "Editing Plan the offsite" })).toHaveTextContent("Book the venue first")
  })
})
