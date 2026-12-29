import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  useTaskActions, type CompletionOutcome, type StartedWork, type StoppedWork, type TaskActionsOptions,
} from "@/hooks/use-task-actions"
import { api, duplicateTodo, fetchTaskById, joinTodo, leaveTodo, setViewerPreference } from "@/lib/api"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { AUTHOR_COMPLETED_TOAST } from "@/lib/errors"
import type { PendingAction } from "@/components/ui/undo-bar"
import { useToastStore } from "@/store/toast"
import { EMPTY_GUID, TodoPriority, TodoStatus, type Todo, type UpdateTodoPayload } from "@/types/todo"

// The shared actions every task page wires to its own lists (audit FE-24): what each sends, what
// it hands back to the page and what it says. The pages' own tests pin the same requests and
// messages through each page; these pin every rule a page can choose.
vi.mock("@/lib/api", () => ({
  api: { put: vi.fn(), delete: vi.fn() },
  parseApiResponse: (data: unknown) => data,
  getApiErrorMessage: (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback),
  setViewerPreference: vi.fn(),
  fetchTaskById: vi.fn(),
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
const friends = (overrides: Partial<Todo> = {}) => task({ id: "f-1", userId: FRIEND, title: "Their task", isPublic: true, ...overrides })

const actionsFor = (options: Partial<TaskActionsOptions> = {}) =>
  renderHook(() => useTaskActions({ viewerId: ME, ...options })).result.current

const toasts = () => useToastStore.getState().toasts.map(({ type, title, description }) => ({ type, title, description }))
const titles = () => useToastStore.getState().toasts.map((t) => t.title)
/** The notices one step said: the store folds a repeated notice into the one already showing. */
const said = async (step: () => Promise<void>) => {
  useToastStore.setState({ toasts: [] })
  await step()
  return titles()
}

const authorClosed = Object.assign(new Error("Request failed"), {
  response: { status: 400, data: { error: { code: "AUTHOR_ALREADY_COMPLETED" } } },
})

beforeEach(() => {
  useToastStore.setState({ toasts: [] })
  vi.mocked(api.put).mockReset()
  vi.mocked(api.delete).mockReset()
  for (const fn of [setViewerPreference, fetchTaskById, joinTodo, leaveTodo, duplicateTodo]) vi.mocked(fn).mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("useTaskActions — complete", () => {
  it("completes the owner's task through its status and hands the server's answer to the page first", async () => {
    const answer = task({ status: TodoStatus.Done, isCompleted: true })
    vi.mocked(api.put).mockResolvedValue({ data: answer })
    const seen: string[] = []
    const apply = vi.fn((_outcome: CompletionOutcome) => { seen.push(`apply:${titles().length}`) })

    await actionsFor().complete(task(), apply)

    expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "done" })
    expect(apply).toHaveBeenCalledWith({ via: "status", todo: task(), reopened: false, updated: answer })
    expect(seen).toEqual(["apply:0"])
    expect(toasts()).toEqual([{ type: "success", title: "Task completed", description: undefined }])
  })

  it("does nothing for a task the page no longer holds", async () => {
    const apply = vi.fn()
    const actions = actionsFor()

    await actions.complete(undefined, apply)
    await actions.complete(null, apply)

    expect(api.put).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
    expect(titles()).toEqual([])
  })

  it("reopens the owner's finished task", async () => {
    vi.mocked(api.put).mockResolvedValue({ data: task() })
    const apply = vi.fn()

    await actionsFor().complete(task({ status: "completed" }), apply)

    expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "todo" })
    expect(apply.mock.calls[0][0]).toMatchObject({ via: "status", reopened: true })
    expect(titles()).toEqual(["Task reopened"])
  })

  it("completes a friend's shared task for the viewer alone and hands back their mark", async () => {
    vi.mocked(setViewerPreference).mockResolvedValue({ todoId: "f-1", hiddenByViewer: false, viewerCategoryId: null, completedByViewer: true, ownerCompleted: false })
    let outcome: CompletionOutcome | undefined
    await actionsFor().complete(friends(), (o) => { outcome = o })

    expect(setViewerPreference).toHaveBeenCalledWith("f-1", { completedByViewer: true })
    expect(api.put).not.toHaveBeenCalled()
    expect(outcome).toMatchObject({ via: "viewer", reopened: false })
    if (outcome?.via !== "viewer") throw new Error("expected the viewer route")
    expect(outcome.patch(friends({ title: "Kept" }))).toMatchObject({ title: "Kept", isCompletedByViewer: true, ownerCompleted: false })
    expect(titles()).toEqual(["Task completed"])
  })

  it("uses the viewer route when a hidden task masks the shared audience", async () => {
    vi.mocked(setViewerPreference).mockResolvedValue({
      todoId: "f-1", hiddenByViewer: true, viewerCategoryId: null, completedByViewer: true, ownerCompleted: false,
    })
    await actionsFor().complete(friends({
      userId: "00000000-0000-0000-0000-000000000000", hidden: true,
      isPublic: false, sharedWithUserIds: [], hasSharedAudience: true, status: "",
    }), vi.fn())

    expect(setViewerPreference).toHaveBeenCalledWith("f-1", { completedByViewer: true })
    expect(api.put).not.toHaveBeenCalled()
  })

  it("reads the viewer's own mark to reopen, and an unknown mark as not done", async () => {
    vi.mocked(setViewerPreference).mockResolvedValue({ todoId: "f-1", hiddenByViewer: false, viewerCategoryId: null, completedByViewer: null, ownerCompleted: false })
    const actions = actionsFor()
    let patched: Todo | undefined

    await actions.complete(friends({ isCompletedByViewer: true, status: TodoStatus.Pending }), (o) => {
      if (o.via === "viewer") patched = o.patch(friends())
    })
    expect(setViewerPreference).toHaveBeenLastCalledWith("f-1", { completedByViewer: false })
    expect(patched?.isCompletedByViewer).toBe(false)

    await actions.complete(friends({ sharedWithUserIds: [ME], isPublic: false, isCompletedByViewer: null, status: TodoStatus.Done }), vi.fn())
    expect(setViewerPreference).toHaveBeenLastCalledWith("f-1", { completedByViewer: true })
    expect(titles()).toEqual(["Task reopened", "Task completed"])
  })

  it("refuses any press on a task its author closed, before sending anything", async () => {
    const apply = vi.fn()
    const actions = actionsFor()

    await actions.complete(friends({ ownerCompleted: true }), apply)
    expect(toasts()).toEqual([AUTHOR_COMPLETED_TOAST])
    expect(await said(() => actions.complete(friends({ ownerCompleted: true, isCompletedByViewer: true }), apply)))
      .toEqual([AUTHOR_COMPLETED_TOAST.title])

    expect(setViewerPreference).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
  })

  it("sends a friend's task that reads as unshared (hidden) through its status", async () => {
    vi.mocked(api.put).mockResolvedValue({ data: null })

    await actionsFor().complete(friends({ isPublic: false, sharedWithUserIds: undefined, status: "", ownerCompleted: true }), vi.fn())

    expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/f-1", { status: "done" })
    expect(setViewerPreference).not.toHaveBeenCalled()
  })

  it("says the task could not be updated and leaves the page's lists alone when the server refuses", async () => {
    vi.mocked(api.put).mockRejectedValue(new Error("Conflict"))
    const apply = vi.fn()

    await actionsFor().complete(task(), apply)

    expect(apply).not.toHaveBeenCalled()
    expect(toasts()).toEqual([{ type: "error", title: "Couldn't update task", description: undefined }])
  })

  it("explains the author's refusal when the server gives it, on either route", async () => {
    vi.mocked(setViewerPreference).mockRejectedValue(authorClosed)
    vi.mocked(api.put).mockRejectedValue(authorClosed)
    const actions = actionsFor()

    expect(await said(() => actions.complete(friends({ isCompletedByViewer: true }), vi.fn()))).toEqual([AUTHOR_COMPLETED_TOAST.title])
    expect(await said(() => actions.complete(friends({ isPublic: false }), vi.fn()))).toEqual([AUTHOR_COMPLETED_TOAST.title])
    expect(setViewerPreference).toHaveBeenCalledTimes(1)
    expect(api.put).toHaveBeenCalledTimes(1)
  })

  it("reports a failure of the page's own update as the action's", async () => {
    vi.mocked(api.put).mockResolvedValue({ data: task() })

    await actionsFor().complete(task(), () => { throw new Error("list gone") })

    expect(titles()).toEqual(["Couldn't update task"])
  })

  it("carries the server's message where the page asks for it", async () => {
    vi.mocked(api.put).mockRejectedValue(new Error("The task is locked"))

    await actionsFor({ describe: true }).complete(task(), vi.fn())

    expect(toasts()).toEqual([{ type: "error", title: "Couldn't update task", description: "The task is locked" }])
  })

  it("writes failures to the console only for pages that log them, naming the route", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.mocked(api.put).mockRejectedValue(new Error("Conflict"))
    vi.mocked(setViewerPreference).mockRejectedValue(new Error("Conflict"))

    await actionsFor().complete(task(), vi.fn())
    expect(logged).not.toHaveBeenCalled()

    const logging = actionsFor({ log: true })
    await logging.complete(task(), vi.fn())
    await logging.complete(friends(), vi.fn())
    const reopening = actionsFor({ log: true, completion: { direction: "reopen" } })
    await reopening.complete(task({ status: TodoStatus.Done }), vi.fn())
    await reopening.complete(friends({ isCompletedByViewer: true }), vi.fn())

    expect(logged.mock.calls.map(([label]) => label)).toEqual([
      "Failed to update todo:",
      "Failed to update viewer completion:",
      "Failed to reopen todo:",
      "Failed to reopen viewer completion:",
    ])
  })

  describe("the archive's rules: reopen only, every non-owner through their own mark", () => {
    const archive = () => actionsFor({ completion: { direction: "reopen", viewerPreference: "non-owner" } })

    it("reopens whatever the task's state reads", async () => {
      vi.mocked(api.put).mockResolvedValue({ data: task() })
      vi.mocked(setViewerPreference).mockResolvedValue({ todoId: "f-1", hiddenByViewer: false, viewerCategoryId: null, completedByViewer: false, ownerCompleted: false })
      const actions = archive()

      expect(await said(() => actions.complete(task({ status: TodoStatus.Pending }), vi.fn()))).toEqual(["Task reopened"])
      expect(await said(() => actions.complete(friends({ isPublic: false, sharedWithUserIds: [] }), vi.fn()))).toEqual(["Task reopened"])

      expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "todo" })
      expect(setViewerPreference).toHaveBeenCalledWith("f-1", { completedByViewer: false })
    })

    it("refuses a non-owner's reopening of a task its author closed", async () => {
      await archive().complete(friends({ isPublic: false, ownerCompleted: true }), vi.fn())

      expect(setViewerPreference).not.toHaveBeenCalled()
      expect(titles()).toEqual([AUTHOR_COMPLETED_TOAST.title])
    })
  })

  describe("the landing console's rule: complete only", () => {
    it("completes even a task whose status reads done", async () => {
      vi.mocked(api.put).mockResolvedValue({ data: task() })

      await actionsFor({ completion: { direction: "complete" } }).complete(task({ status: TodoStatus.Done }), vi.fn())

      expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "done" })
      expect(titles()).toEqual(["Task completed"])
    })
  })

  describe("the branch page's reading: a non-owner's own mark, and only their reopening refused", () => {
    const branch = () => actionsFor({ completion: { reading: "for-viewer" } })

    it("lets a viewer complete a task its author closed", async () => {
      vi.mocked(setViewerPreference).mockResolvedValue({ todoId: "f-1", hiddenByViewer: false, viewerCategoryId: null, completedByViewer: true, ownerCompleted: true })

      await branch().complete(friends({ ownerCompleted: true }), vi.fn())

      expect(setViewerPreference).toHaveBeenCalledWith("f-1", { completedByViewer: true })
      expect(titles()).toEqual(["Task completed"])
    })

    it("refuses a viewer's reopening of it, on either route", async () => {
      const actions = branch()

      expect(await said(() => actions.complete(friends({ ownerCompleted: true, isCompletedByViewer: true }), vi.fn())))
        .toEqual([AUTHOR_COMPLETED_TOAST.title])
      expect(await said(() => actions.complete(friends({ isPublic: false, ownerCompleted: true, isCompletedByViewer: true }), vi.fn())))
        .toEqual([AUTHOR_COMPLETED_TOAST.title])

      expect(setViewerPreference).not.toHaveBeenCalled()
      expect(api.put).not.toHaveBeenCalled()
    })

    it("reads an unshared friend's task by the viewer's mark while sending it through the status", async () => {
      vi.mocked(api.put).mockResolvedValue({ data: null })

      await branch().complete(friends({ isPublic: false, status: TodoStatus.Done, isCompletedByViewer: true }), vi.fn())

      expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/f-1", { status: "todo" })
      expect(titles()).toEqual(["Task reopened"])
    })

    it("reads the owner's own task by its status", async () => {
      vi.mocked(api.put).mockResolvedValue({ data: task() })

      await branch().complete(task({ status: TodoStatus.Done, isCompletedByViewer: false }), vi.fn())

      expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "todo" })
    })
  })

  it("acts for the viewer of the latest render, through actions that never change", async () => {
    vi.mocked(api.put).mockResolvedValue({ data: null })
    vi.mocked(setViewerPreference).mockResolvedValue({ todoId: "t-1", hiddenByViewer: false, viewerCategoryId: null, completedByViewer: true, ownerCompleted: false })
    const { result, rerender } = renderHook(({ viewerId }) => useTaskActions({ viewerId }), { initialProps: { viewerId: ME } })
    const first = result.current

    rerender({ viewerId: FRIEND })
    expect(result.current).toBe(first)
    await first.complete(task({ isPublic: true }), vi.fn())

    expect(setViewerPreference).toHaveBeenCalledWith("t-1", { completedByViewer: true })
  })
})

describe("useTaskActions — startWork and stopWork", () => {
  const dashboardWording = { started: "Task taken", startFailed: "Couldn't take task", stopped: "Left task", stopFailed: "Couldn't leave task" }
  const tasksWording = { joinFailed: "Couldn't join task", explainFull: true, leaveFailed: "Couldn't leave task" }
  const full = Object.assign(new Error("Conflict"), { response: { status: 409 } })

  it("takes the owner's task into work through its status, saying nothing by default", async () => {
    const answer = task({ status: TodoStatus.InProgress })
    vi.mocked(api.put).mockResolvedValue({ data: answer })
    let started: StartedWork | undefined

    await actionsFor().startWork(task(), (w) => { started = w })

    expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "inProgress" })
    expect(joinTodo).not.toHaveBeenCalled()
    expect(started).toMatchObject({ via: "status", updated: answer })
    expect(started!.patch(task({ title: "Kept" }))).toMatchObject({ title: "Kept", status: "In Progress" })
    expect(titles()).toEqual([])
  })

  it("joins a friend's task as a worker and hands back the joined task", async () => {
    const joined = friends({ isWorking: true, workerCount: 2 })
    vi.mocked(joinTodo).mockResolvedValue(joined)
    let started: StartedWork | undefined

    await actionsFor({ work: dashboardWording }).startWork(friends(), (w) => { started = w })

    expect(joinTodo).toHaveBeenCalledWith("f-1")
    expect(api.put).not.toHaveBeenCalled()
    expect(started).toMatchObject({ via: "worker", updated: joined })
    expect(started!.patch(friends({ authorName: "Ada" }))).toMatchObject({ authorName: "Ada", isWorking: true, workerCount: 2 })
    expect(titles()).toEqual(["Task taken"])
  })

  it("words a failed start the page's way, the owner's and a worker's alike by default", async () => {
    vi.mocked(api.put).mockRejectedValue(new Error("Conflict"))
    vi.mocked(joinTodo).mockRejectedValue(full)
    const apply = vi.fn()

    expect(await said(() => actionsFor().startWork(task(), apply))).toEqual(["Couldn't update task"])
    expect(await said(() => actionsFor().startWork(friends(), apply))).toEqual(["Couldn't update task"])
    expect(await said(() => actionsFor({ work: dashboardWording }).startWork(friends(), apply))).toEqual(["Couldn't take task"])
    expect(await said(() => actionsFor({ work: tasksWording }).startWork(task(), apply))).toEqual(["Couldn't update task"])
    expect(apply).not.toHaveBeenCalled()
  })

  it("explains a full task where the page does, and reads it again for the page that asks", async () => {
    vi.mocked(joinTodo).mockRejectedValue(full)
    const fresh = friends({ workerCount: 3 })
    vi.mocked(fetchTaskById).mockResolvedValue(fresh)
    const onFull = vi.fn()
    const actions = actionsFor({ work: tasksWording })

    await actions.startWork(friends(), vi.fn(), { onFull })
    expect(toasts()).toEqual([{ type: "warning", title: "Task is full or you have already joined", description: undefined }])
    expect(onFull).toHaveBeenCalledWith(fresh)

    await actions.startWork(friends(), vi.fn())
    expect(fetchTaskById).toHaveBeenCalledTimes(1)

    vi.mocked(fetchTaskById).mockRejectedValue(new Error("Gone"))
    await actions.startWork(friends(), vi.fn(), { onFull })
    expect(onFull).toHaveBeenCalledTimes(1)

    vi.mocked(joinTodo).mockRejectedValue(new Error("Offline"))
    expect(await said(() => actions.startWork(friends(), vi.fn(), { onFull }))).toEqual(["Couldn't join task"])
  })

  it("takes the owner's task out of work through its status", async () => {
    const answer = task({ status: TodoStatus.Pending })
    vi.mocked(api.put).mockResolvedValue({ data: answer })
    let stopped: StoppedWork | undefined

    await actionsFor({ work: dashboardWording }).stopWork(task({ status: TodoStatus.InProgress }), (w) => { stopped = w })

    expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { status: "todo" })
    expect(stopped).toMatchObject({ via: "status", updated: answer })
    expect(stopped!.patch(task({ status: TodoStatus.InProgress }))).toMatchObject({ status: "Todo" })
    expect(titles()).toEqual(["Left task"])
  })

  it("leaves a friend's task as one worker fewer", async () => {
    vi.mocked(leaveTodo).mockResolvedValue(undefined)
    let stopped: StoppedWork | undefined

    await actionsFor().stopWork(friends(), (w) => { stopped = w })

    expect(leaveTodo).toHaveBeenCalledWith("f-1")
    expect(stopped?.via).toBe("worker")
    expect(stopped!.patch(friends({ isWorking: true, workerCount: 2 }))).toMatchObject({ isWorking: false, workerCount: 1 })
    expect(stopped!.patch(friends({ isWorking: true }))).toMatchObject({ workerCount: 0 })
    expect(stopped!.patch(friends({ workerCount: 0 }))).toMatchObject({ workerCount: 0 })
    expect(titles()).toEqual([])
  })

  it("never patches a different task opened before a work response arrived", async () => {
    const next = task({ id: "another", title: "Keep me", workerCount: 3 })
    const actions = actionsFor()
    vi.mocked(api.put).mockResolvedValue({ data: task() })
    vi.mocked(joinTodo).mockResolvedValue(friends({ isWorking: true }))
    vi.mocked(leaveTodo).mockResolvedValue(undefined)
    const apply = vi.fn<(work: StartedWork | StoppedWork) => void>()
    for (const held of [task(), friends()]) {
      await actions.startWork(held, apply)
      await actions.stopWork(held, apply)
    }
    expect(apply).toHaveBeenCalledTimes(4)
    for (const [work] of apply.mock.calls) expect(work.patch(next)).toBe(next)
  })

  it("words a failed stop the page's way", async () => {
    vi.mocked(api.put).mockRejectedValue(new Error("Conflict"))
    vi.mocked(leaveTodo).mockRejectedValue(new Error("Conflict"))
    const apply = vi.fn()

    expect(await said(() => actionsFor().stopWork(task(), apply))).toEqual(["Couldn't stop working"])
    expect(await said(() => actionsFor().stopWork(friends(), apply))).toEqual(["Couldn't stop working"])
    expect(await said(() => actionsFor({ work: tasksWording }).stopWork(task(), apply))).toEqual(["Couldn't stop working"])
    expect(await said(() => actionsFor({ work: tasksWording }).stopWork(friends(), apply))).toEqual(["Couldn't leave task"])
    expect(await said(() => actionsFor({ work: dashboardWording }).stopWork(friends(), apply))).toEqual(["Couldn't leave task"])
    expect(apply).not.toHaveBeenCalled()
  })

  it("describes a failure with the server's message where the page asks", async () => {
    vi.mocked(joinTodo).mockRejectedValue(new Error("The task is full"))
    vi.mocked(api.put).mockRejectedValue(new Error("Locked"))
    const actions = actionsFor({ describe: true })

    await actions.startWork(friends(), vi.fn())
    expect(toasts()).toEqual([{ type: "error", title: "Couldn't update task", description: "The task is full" }])
    useToastStore.setState({ toasts: [] })
    await actions.stopWork(task(), vi.fn())
    expect(toasts()).toEqual([{ type: "error", title: "Couldn't stop working", description: "Locked" }])
  })

  it("does nothing for a task the page no longer holds", async () => {
    const actions = actionsFor()

    await actions.startWork(undefined, vi.fn())
    await actions.stopWork(null, vi.fn())

    expect(api.put).not.toHaveBeenCalled()
    expect(joinTodo).not.toHaveBeenCalled()
    expect(leaveTodo).not.toHaveBeenCalled()
  })
})

describe("useTaskActions — duplicate", () => {
  it.each(["viewer", "session"])("drops a pending copy across a %s change", async change => {
    const pending = Promise.withResolvers<Todo>()
    vi.mocked(duplicateTodo).mockReturnValueOnce(pending.promise)
    const { result, rerender } = renderHook(({ viewerId }) => useTaskActions({ viewerId }), { initialProps: { viewerId: ME } })
    const apply = vi.fn()
    const request = result.current.duplicate("t-1", apply)
    if (change === "viewer") {
      rerender({ viewerId: FRIEND })
      rerender({ viewerId: ME })
    } else advanceSessionEpoch()
    pending.resolve(task({ id: "copy" }))
    await request
    expect(apply).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
  })

  it("makes the copy, hands it to the page and then says where it went", async () => {
    const copy = task({ id: "t-copy" })
    vi.mocked(duplicateTodo).mockResolvedValue(copy)
    const order: string[] = []

    await actionsFor().duplicate("t-1", (c) => { order.push(`apply:${c.id}:${titles().length}`) })

    expect(duplicateTodo).toHaveBeenCalledWith("t-1")
    expect(order).toEqual(["apply:t-copy:0"])
    expect(toasts()).toEqual([{ type: "success", title: "Task duplicated", description: "A fresh copy was added to your active tasks." }])
  })

  it("says what the page does next", async () => {
    vi.mocked(duplicateTodo).mockResolvedValue(task({ id: "t-copy" }))

    await actionsFor().duplicate("t-1", undefined, "Opening the new copy.")

    expect(toasts()).toEqual([{ type: "success", title: "Task duplicated", description: "Opening the new copy." }])
  })

  it("says so when the copy cannot be made, and throws the failure on for the editor", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const refused = new Error("Limit reached")
    vi.mocked(duplicateTodo).mockRejectedValue(refused)
    const apply = vi.fn()

    await expect(actionsFor({ log: true }).duplicate("t-1", apply)).rejects.toBe(refused)

    expect(apply).not.toHaveBeenCalled()
    expect(toasts()).toEqual([{ type: "error", title: "Couldn't duplicate task", description: undefined }])
    expect(logged.mock.calls.map(([label]) => label)).toEqual(["Failed to duplicate todo:"])
  })

  it("reports the page's own failure after the copy as the action's", async () => {
    vi.mocked(duplicateTodo).mockResolvedValue(task({ id: "t-copy" }))

    await expect(actionsFor({ describe: true }).duplicate("t-1", () => { throw new Error("No route") })).rejects.toThrow("No route")

    expect(toasts()).toEqual([{ type: "error", title: "Couldn't duplicate task", description: "No route" }])
  })

  it("does nothing without a task", async () => {
    await actionsFor().duplicate(undefined)

    expect(duplicateTodo).not.toHaveBeenCalled()
  })
})

describe("useTaskActions — save", () => {
  it("ignores an earlier session's successful response and preserves its original rejection silently", async () => {
    const apply = vi.fn()
    const refused = new Error("Refused")
    vi.mocked(api.put).mockResolvedValueOnce({ data: task() }).mockRejectedValueOnce(refused)
    const actions = actionsFor()
    const saving = actions.save(task(), { title: "One" }, apply)
    const failed = actions.save(task(), { title: "Two" }, apply)
    advanceSessionEpoch()
    await saving
    await expect(failed).rejects.toBe(refused)
    expect(apply).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
  })

  it.each([
    [TodoStatus.Pending, TodoStatus.Done],
    [TodoStatus.InProgress, TodoStatus.Pending],
    [TodoStatus.Done, TodoStatus.InProgress],
  ])("does not undo a status transition from %s to %s while an editor is open", async (old, current) => {
    const held = task({ status: old })
    const answer = task({ title: "Renamed", status: current })
    vi.mocked(api.put).mockResolvedValue({ data: answer })
    const apply = vi.fn()

    await actionsFor().save(held, { title: "Renamed" }, apply)

    expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { title: "Renamed" })
    expect(apply).toHaveBeenCalledWith(answer, held)
  })

  it("omits status even when a caller includes it and hands back the saved task", async () => {
    const answer = task({ title: "Renamed", status: TodoStatus.InProgress })
    vi.mocked(api.put).mockResolvedValue({ data: answer })
    const apply = vi.fn()
    const held = task({ status: TodoStatus.InProgress })

    await actionsFor().save(held, { title: "Renamed", status: "todo" }, apply)

    expect(api.put).toHaveBeenCalledWith("/todos/api/v1/todos/t-1", { title: "Renamed" })
    expect(apply).toHaveBeenCalledWith(answer, held)
    expect(titles()).toEqual([])
  })

  it("shows a cleared category as cleared, whatever the server echoes", async () => {
    vi.mocked(api.put).mockResolvedValue({ data: task({ categoryId: "cat-1", categoryName: "Work" }) })
    let saved: Todo | undefined

    await actionsFor().save(task({ categoryId: "cat-1" }), { categoryId: EMPTY_GUID } as UpdateTodoPayload, (s) => { saved = s })

    expect(saved).toMatchObject({ categoryId: null, categoryName: null })
  })

  it("refuses an answer without a task rather than empty the card", async () => {
    vi.mocked(api.put).mockResolvedValue({ data: null })
    const apply = vi.fn()

    await expect(actionsFor().save(task(), { title: "x" }, apply)).rejects.toThrow("Invalid response from server")

    expect(apply).not.toHaveBeenCalled()
    expect(titles()).toEqual(["Couldn't save changes"])
  })

  it("says so when the save fails and throws the failure on for the editor's autosave", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const refused = new Error("Title is too long")
    vi.mocked(api.put).mockRejectedValue(refused)

    await expect(actionsFor({ log: true, describe: true }).save(task(), { title: "x" }, vi.fn())).rejects.toBe(refused)

    expect(toasts()).toEqual([{ type: "error", title: "Couldn't save changes", description: "Title is too long" }])
    expect(logged.mock.calls.map(([label]) => label)).toEqual(["Failed to update todo:"])
  })

  it("does nothing for a task the page no longer holds", async () => {
    await actionsFor().save(undefined, { title: "x" }, vi.fn())

    expect(api.put).not.toHaveBeenCalled()
  })
})

describe("useTaskActions — saveViewerCategory", () => {
  it.each(["patch", "read"])("retires a viewer category response when the session changes during %s", async phase => {
    vi.mocked(setViewerPreference).mockResolvedValue({
      todoId: "f-1", hiddenByViewer: false, viewerCategoryId: null, completedByViewer: null, ownerCompleted: false,
    })
    vi.mocked(fetchTaskById).mockImplementationOnce(async () => {
      if (phase === "read") advanceSessionEpoch()
      return friends()
    })
    const apply = vi.fn()
    const saving = actionsFor().saveViewerCategory(friends(), null, apply)
    if (phase === "patch") advanceSessionEpoch()
    await saving
    expect(fetchTaskById).toHaveBeenCalledTimes(phase === "patch" ? 0 : 1)
    expect(apply).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
  })

  it("files the task under the viewer's category and hands back the task read again", async () => {
    vi.mocked(setViewerPreference).mockResolvedValue({ todoId: "f-1", hiddenByViewer: false, viewerCategoryId: "cat-2", completedByViewer: null, ownerCompleted: false })
    const full = friends({ categoryId: "cat-2" })
    vi.mocked(fetchTaskById).mockResolvedValue(full)
    const apply = vi.fn()
    const held = friends()

    await actionsFor().saveViewerCategory(held, "cat-2", apply)

    expect(setViewerPreference).toHaveBeenCalledWith("f-1", { viewerCategoryId: "cat-2", updateViewerCategory: true })
    expect(apply).toHaveBeenCalledWith(full, held)
  })

  it("leaves the reading to a page that does it its own way", async () => {
    vi.mocked(setViewerPreference).mockResolvedValue({ todoId: "f-1", hiddenByViewer: false, viewerCategoryId: null, completedByViewer: null, ownerCompleted: false })

    await actionsFor().saveViewerCategory(friends(), null)

    expect(setViewerPreference).toHaveBeenCalledWith("f-1", { viewerCategoryId: null, updateViewerCategory: true })
    expect(fetchTaskById).not.toHaveBeenCalled()
  })

  it("says so when the category cannot be saved or the task read again, and throws the failure on", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.mocked(setViewerPreference).mockResolvedValue({ todoId: "f-1", hiddenByViewer: false, viewerCategoryId: "cat-2", completedByViewer: null, ownerCompleted: false })
    vi.mocked(fetchTaskById).mockRejectedValue(new Error("Gone"))
    const apply = vi.fn()

    await expect(actionsFor({ log: true }).saveViewerCategory(friends(), "cat-2", apply)).rejects.toThrow("Gone")

    expect(apply).not.toHaveBeenCalled()
    expect(titles()).toEqual(["Couldn't save your category"])
    expect(logged.mock.calls.map(([label]) => label)).toEqual(["Failed to update viewer preference:"])
  })

  it("does nothing for a task the page no longer holds", async () => {
    await actionsFor().saveViewerCategory(null, "cat-2")

    expect(setViewerPreference).not.toHaveBeenCalled()
  })
})

describe("useTaskActions — removeWithUndo and remove", () => {
  /** The page's undo window, held open: the test closes it (`commit`) or undoes it (`rollback`). */
  const windowed = () => {
    const held: PendingAction[] = []
    return { run: (action: PendingAction) => { held.push(action) }, held }
  }

  it("takes the task off the page at once and sends nothing until the window closes", async () => {
    vi.mocked(api.delete).mockResolvedValue({ data: null })
    const { run, held } = windowed()
    const take = vi.fn()
    const restore = vi.fn()
    const after = vi.fn()

    actionsFor().removeWithUndo(task(), run, { take, restore, after })

    expect(take).toHaveBeenCalledWith(task())
    expect(held.map((a) => a.label)).toEqual(["Task deleted"])
    expect(api.delete).not.toHaveBeenCalled()

    await held[0].commit()
    expect(api.delete).toHaveBeenCalledWith("/todos/api/v1/todos/t-1")
    expect(after).toHaveBeenCalled()
    expect(restore).not.toHaveBeenCalled()
    expect(titles()).toEqual([])
  })

  it("accepts one removal until Undo or settlement, including the server round trip", async () => {
    vi.mocked(api.delete).mockRejectedValue(new Error("Forbidden"))
    const { run, held } = windowed()
    const actions = actionsFor()
    const take = vi.fn()
    const remove = () => actions.removeWithUndo(task(), run, { take, restore: vi.fn() })
    remove()
    remove()
    expect(held).toHaveLength(1)
    held[0].rollback()
    remove()
    const pending = held[1].commit()
    remove()
    expect(held).toHaveLength(2)
    await pending
    remove()
    expect(take).toHaveBeenCalledTimes(3)
    expect(api.delete).toHaveBeenCalledTimes(1)
  })

  it("keeps a successful deletion when the following refresh fails", async () => {
    vi.mocked(api.delete).mockResolvedValue({ data: null })
    const { run, held } = windowed()
    const restore = vi.fn()
    const after = vi.fn().mockRejectedValue(new Error("Offline"))
    actionsFor().removeWithUndo(task(), run, { take: vi.fn(), restore, after })
    await held[0].commit()
    expect(restore).not.toHaveBeenCalled()
    expect(titles()).toEqual(["Task deleted, but the list couldn't refresh"])
  })

  it("puts the task back on Undo", () => {
    const { run, held } = windowed()
    const restore = vi.fn()

    actionsFor().removeWithUndo(task(), run, { take: vi.fn(), restore })
    held[0].rollback()

    expect(restore).toHaveBeenCalledWith(task())
    expect(api.delete).not.toHaveBeenCalled()
  })

  it("puts the task back and says so when the server refuses", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.mocked(api.delete).mockRejectedValue(new Error("Forbidden"))
    const { run, held } = windowed()
    const restore = vi.fn()
    const after = vi.fn()

    actionsFor({ log: true }).removeWithUndo(task(), run, { take: vi.fn(), restore, after })
    await held[0].commit()

    expect(restore).toHaveBeenCalledWith(task())
    expect(after).not.toHaveBeenCalled()
    expect(titles()).toEqual(["Couldn't delete task"])
    expect(logged.mock.calls.map(([label]) => label)).toEqual(["Failed to delete todo:"])
  })

  it("does nothing for a task the page no longer holds", () => {
    const { run, held } = windowed()
    const take = vi.fn()

    actionsFor().removeWithUndo(undefined, run, { take, restore: vi.fn() })

    expect(take).not.toHaveBeenCalled()
    expect(held).toEqual([])
  })

  it("deletes at once for a page that has already asked, and says so once the page has caught up", async () => {
    vi.mocked(api.delete).mockResolvedValue({ data: null })
    const order: string[] = []

    await actionsFor().remove(task(), () => { order.push(`apply:${titles().length}`) })

    expect(api.delete).toHaveBeenCalledWith("/todos/api/v1/todos/t-1")
    expect(order).toEqual(["apply:0"])
    expect(titles()).toEqual(["Task deleted"])
  })

  it("says so when an immediate deletion fails", async () => {
    vi.mocked(api.delete).mockRejectedValue(new Error("Forbidden"))
    const apply = vi.fn()

    await actionsFor({ describe: true }).remove(task(), apply)

    expect(apply).not.toHaveBeenCalled()
    expect(toasts()).toEqual([{ type: "error", title: "Couldn't delete task", description: "Forbidden" }])
  })

  it("deletes nothing without a task", async () => {
    await actionsFor().remove(null)

    expect(api.delete).not.toHaveBeenCalled()
  })
})
