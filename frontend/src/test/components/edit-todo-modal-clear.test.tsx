import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { AnimatePresence } from "framer-motion"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { EditTodoModal } from "@/components/todos/edit-todo-modal"
import { useAuthStore } from "@/store/auth"
import { useTaskActions } from "@/hooks/use-task-actions"
import { api } from "@/lib/api"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import type { Category } from "@/types/category"
import { EMPTY_GUID, TodoPriority, TodoStatus, type Todo, type UpdateTodoPayload } from "@/types/todo"

// The branch is a feed of its own; here it only has to hand the modal a note to save.
const branch = vi.hoisted(() => ({
  render: vi.fn(),
  onSaveDescription: undefined as ((text: string) => Promise<void>) | undefined,
}))
vi.mock("@/components/todos/edit-todo-modal/branch-feed", () => ({
  BranchFeed: (props: { onSaveDescription?: (text: string) => Promise<void> }) => {
    branch.render()
    branch.onSaveDescription = props.onSaveDescription
    return <div data-testid="branch-feed" />
  },
}))

vi.mock("@/hooks/use-friends", () => ({ useFriendList: () => ({ friendStatus: "ready", retryFriends: vi.fn(), friends: [] }) }))

vi.mock("@/lib/api", () => ({
  api: {
    post: vi.fn(),
    put: vi.fn(),
    get: vi.fn().mockResolvedValue({ data: { items: [], totalCount: 0 } }),
    patch: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  },
  parseApiResponse: (response: unknown) => response,
}))

const categories: Category[] = [
  { id: "cat-1", name: "Work", color: "#111827", icon: "Briefcase" },
  { id: "cat-2", name: "Home", color: "#2563eb", icon: "Home" },
]

const ownerTodo = (overrides: Partial<Todo> = {}): Todo => ({
  id: "todo-1",
  userId: "owner-1",
  title: "Plan the week",
  description: "Agenda and owners",
  status: TodoStatus.Pending,
  categoryId: "cat-1",
  categoryName: "Work",
  categoryColor: "#111827",
  categoryIcon: "Briefcase",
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
  createdAt: "2026-05-01T00:00:00.000Z",
  updatedAt: "2026-05-01T00:00:00.000Z",
  sharedWithUserIds: [],
  ...overrides,
})

function renderModal(todo: Todo, onSave: (payload: UpdateTodoPayload) => Promise<void>) {
  return render(modal(todo, onSave))
}

function modal(
  todo: Todo,
  onSave: (payload: UpdateTodoPayload) => Promise<void>,
  onSaveViewerPreference = vi.fn(),
  onDescriptionChange = vi.fn(),
) {
  return (
    <EditTodoModal
      todo={todo}
      categories={categories}
      onClose={vi.fn()}
      onSave={onSave}
      onSaveViewerPreference={onSaveViewerPreference}
      onDescriptionChange={onDescriptionChange}
      onCreateCategory={vi.fn().mockResolvedValue(undefined)}
      onDeleteCategory={vi.fn()}
    />
  )
}

describe("EditTodoModal lifecycle, category and Author's Note", () => {
  beforeEach(() => {
    branch.render.mockClear()
    branch.onSaveDescription = undefined
    useAuthStore.setState({
      user: { userId: "owner-1", email: "owner@example.com", firstName: "Owner", lastName: "User" },
      accessToken: "token",
      isAuthenticated: true,
      hasHydrated: true,
      hasRestoredSession: true,
      roles: ["User"],
    })
  })

  it.each([
    { isPublic: false, sharedWithUserIds: [] },
    { isPublic: true, sharedWithUserIds: ["friend"] },
    { isPublic: false, sharedWithUserIds: undefined },
  ])("opens with one branch render through portal and focus setup for %o", async (sharing) => {
    const onSave = vi.fn()
    renderModal(ownerTodo(sharing), onSave)

    await waitFor(() => expect(screen.getByRole("button", { name: "Open page" })).toHaveFocus())
    expect(branch.render).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()
  })

  it("edits a title from the keyboard, restores focus on Escape or Enter and respects blur", async () => {
    const user = userEvent.setup()
    renderModal(ownerTodo(), vi.fn().mockResolvedValue(undefined))
    const edit = () => screen.getByRole("button", { name: "Edit task title" })
    const field = () => screen.getByRole("textbox", { name: "Task title" })
    await waitFor(() => expect(screen.getByRole("button", { name: "Open page" })).toHaveFocus())
    edit().focus()
    await user.keyboard("{Enter}")
    expect(field()).toHaveFocus()
    fireEvent.change(field(), { target: { value: "Cancelled" } })
    fireEvent.keyDown(field(), { key: "Escape", keyCode: 229 })
    expect(field()).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(edit()).toHaveFocus()
    expect(screen.getByRole("heading", { name: "Plan the week" })).toBeVisible()
    await user.keyboard(" ")
    fireEvent.change(field(), { target: { value: "Updated" } })
    await user.keyboard("{Enter}")
    expect(screen.getByRole("heading", { name: "Updated" })).toBeVisible()
    expect(edit()).toHaveFocus()
    await user.keyboard("{Enter}")
    await user.tab()
    expect(screen.getByRole("button", { name: "Medium" })).toHaveFocus()
  })

  it("selects priority by number from another row and returns to the token", async () => {
    const user = userEvent.setup()
    renderModal(ownerTodo(), vi.fn().mockResolvedValue(undefined))
    await user.click(screen.getByRole("button", { name: "Medium" }))
    const medium = screen.getByRole("button", { name: "Priority Medium" })
    expect(medium).toHaveFocus()
    fireEvent.keyDown(medium, { key: "Escape", keyCode: 229 })
    expect(screen.getByRole("button", { name: "Medium" })).toHaveAttribute("aria-expanded", "true")
    fireEvent.keyDown(medium, { key: "4", ctrlKey: true })
    expect(medium).toHaveFocus()
    await user.keyboard("4")
    const trigger = screen.getByRole("button", { name: "High" })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveFocus()
  })

  it("returns focus to the date token after a quick pick", async () => {
    const user = userEvent.setup()
    renderModal(ownerTodo(), vi.fn().mockResolvedValue(undefined))
    const trigger = screen.getByRole("button", { name: "Due date" })
    await user.click(trigger)
    await user.click(screen.getByRole("button", { name: "Tomorrow" }))
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
  })

  it("shows a viewer the existing priority without offering disabled choices in Tab order", async () => {
    const user = userEvent.setup()
    renderModal(ownerTodo({ userId: "someone-else", isPublic: true }), vi.fn())
    expect(screen.queryByRole("button", { name: "Edit task title" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Medium" }))
    const selected = screen.getByRole("button", { name: "Priority Medium" })
    expect(selected).toBeDisabled()
    expect(selected).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: "Due date" }))
    const calendar = within(screen.getByRole("dialog", { name: "Due date" }))
    expect(calendar.getByRole("button", { name: "Previous month" })).toBeDisabled()
    expect(calendar.getByRole("button", { name: "Next month" })).toBeDisabled()
    for (const day of calendar.getAllByRole("button", { name: /^\d{4}-\d{2}-\d{2}$/ })) {
      expect(day).toBeDisabled()
    }
  })

  it("exits without rebuilding the branch or saving and returns focus to the trigger", async () => {
    const onSave = vi.fn()
    const frame = (open: boolean) => (
      <>
        <button>Open task</button>
        <AnimatePresence>{open && modal(ownerTodo(), onSave)}</AnimatePresence>
      </>
    )
    const view = render(frame(false))
    const trigger = screen.getByRole("button", { name: "Open task" })
    trigger.focus()
    view.rerender(frame(true))
    await waitFor(() => expect(screen.getByRole("button", { name: "Open page" })).toHaveFocus())

    branch.render.mockClear()
    view.rerender(frame(false))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(trigger).toHaveFocus()
    expect(branch.render).not.toHaveBeenCalled()
    expect(onSave).not.toHaveBeenCalled()
  })

  it("finishes a note write after close without notifying a page that has opened another editor", async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    const save = vi.fn(() => pending)
    const updateOpenEditor = vi.fn()
    const first = render(modal(ownerTodo(), save, vi.fn(), updateOpenEditor))
    const saving = branch.onSaveDescription!("First note")
    first.unmount()
    const saveNext = vi.fn().mockResolvedValue(undefined)
    render(modal(ownerTodo({ id: "todo-2", title: "Next" }), saveNext, vi.fn(), updateOpenEditor))

    await act(async () => {
      finish()
      await saving
    })

    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ description: "First note" }))
    expect(updateOpenEditor).not.toHaveBeenCalled()
    await act(() => branch.onSaveDescription!("Second note"))
    expect(updateOpenEditor).toHaveBeenCalledExactlyOnceWith("Second note")
  })

  it("isolates a late note save when opening the next task in the same dialog", async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    const first = vi.fn(() => pending)
    const second = vi.fn().mockResolvedValue(undefined)
    const view = renderModal(ownerTodo(), first)
    const saving = branch.onSaveDescription!("First note")
    view.rerender(modal(ownerTodo({ id: "todo-2", title: "Next", description: "Second note" }), second))
    await act(async () => {
      finish()
      await saving
    })

    fireEvent.click(within(screen.getByRole("heading", { name: "Next" })).getByRole("button"))
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Renamed" } })
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })
    view.unmount()

    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ title: "Renamed", description: "Second note" }))
  })

  it("flushes the pending title to its own task when opening another task before debounce", async () => {
    const first = vi.fn().mockResolvedValue(undefined)
    const second = vi.fn().mockResolvedValue(undefined)
    const view = renderModal(ownerTodo(), first)
    fireEvent.click(within(screen.getByRole("heading", { name: "Plan the week" })).getByRole("button"))
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Before switch" } })
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })
    const close = screen.getByRole("button", { name: "Close task" })
    close.focus()
    view.rerender(modal(ownerTodo({ id: "todo-2", title: "Next" }), second))
    expect(close).toHaveFocus()
    expect(first).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenCalledWith(expect.objectContaining({ title: "Before switch" }))
    await waitFor(() => expect(screen.getByRole("heading", { name: "Next" })).toBeVisible())
    view.unmount()
    expect(second).not.toHaveBeenCalled()
  })

  it("does not flush a previous viewer's category into a new session", async () => {
    const onSave = vi.fn()
    const preference = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    const shared = ownerTodo({ userId: "someone-else", isPublic: true })
    const view = render(modal(shared, onSave, preference))
    await user.click(screen.getByRole("button", { name: "Work" }))
    await user.click(await screen.findByRole("button", { name: "Home" }))

    expect(preference).not.toHaveBeenCalled()
    advanceSessionEpoch()
    view.unmount()
    expect(preference).not.toHaveBeenCalled()
    expect(onSave).not.toHaveBeenCalled()
  })

  it("flushes a viewer category to the shared task before switching to an owned task", async () => {
    const onSave = vi.fn()
    const preference = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    const shared = ownerTodo({ userId: "someone-else", isPublic: true })
    const view = render(modal(shared, onSave, preference))
    await user.click(screen.getByRole("button", { name: "Work" }))
    await user.click(await screen.findByRole("button", { name: "Home" }))

    view.rerender(modal(ownerTodo({ id: "todo-2" }), onSave))
    view.unmount()
    expect(preference).toHaveBeenCalledTimes(1)
    expect(preference).toHaveBeenCalledWith({ viewerCategoryId: "cat-2" })
    expect(onSave).not.toHaveBeenCalled()
  })

  // Exercise the page's actual save action. Hold only the first HTTP response,
  // so an overlapping second PUT would finish before it.
  function pendingOwnerWrite(failure?: Error) {
    const task = ownerTodo()
    const { result } = renderHook(() => useTaskActions({ viewerId: task.userId }))
    const applied = vi.fn()
    const put = vi.mocked(api.put).mockReset()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    put.mockImplementationOnce(async () => {
      await gate
      if (failure) throw failure
      return { data: task }
    }).mockResolvedValue({ data: task })
    const view = renderModal(task, payload => result.current.save(task, payload, applied))
    return { put, release, applied, view }
  }

  function rename() {
    fireEvent.click(within(screen.getByRole("heading", { name: "Plan the week" })).getByRole("button"))
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Edited" } })
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })
  }

  it.each(["Updated note", ""])("waits for the closed editor's note %j before a title in the same task", async note => {
    const { view, release } = pendingOwnerWrite()
    const saving = branch.onSaveDescription!(note)
    view.unmount()
    const next = vi.fn<(p: UpdateTodoPayload) => Promise<void>>().mockResolvedValue(undefined)
    const reopened = renderModal(ownerTodo(), next)
    rename()
    reopened.unmount()
    const early = next.mock.calls.length
    await act(async () => { release(); await saving })

    expect(early).toBe(0)
    expect(next).toHaveBeenCalledExactlyOnceWith({ title: "Edited" })
  })

  it.each([false, true])("keeps a reopened note independent of the previous title (failed: %s)", async failed => {
    const { view, release } = pendingOwnerWrite(failed ? new Error("Save refused") : undefined)
    rename()
    view.unmount()
    const next = vi.fn().mockResolvedValue(undefined)
    renderModal(ownerTodo(), next)
    const saving = branch.onSaveDescription!("New note")
    const early = next.mock.calls.length
    await act(async () => { release(); await saving })

    expect(early).toBe(0)
    expect(next).toHaveBeenCalledExactlyOnceWith({ description: "New note" })
  })

  it("drains the last edit behind a running PUT before a reopened editor saves", async () => {
    const gate = Promise.withResolvers<void>()
    const save = vi.fn<(p: UpdateTodoPayload) => Promise<void>>()
      .mockReturnValueOnce(gate.promise).mockResolvedValue(undefined)
    const view = renderModal(ownerTodo(), save)
    rename()
    act(() => { window.dispatchEvent(new Event("pagehide")) })
    fireEvent.click(within(screen.getByRole("heading", { name: "Edited" })).getByRole("button"))
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Before close" } })
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })
    view.unmount()
    const next = renderModal(ownerTodo(), save)
    rename()
    next.unmount()
    const early = save.mock.calls.length
    await act(async () => { gate.resolve(); await gate.promise })

    expect(early).toBe(1)
    expect(save.mock.calls.map(([p]) => p.title)).toEqual(["Edited", "Before close", "Edited"])
  })

  it("retires the reopened editor's queue without making a new session wait", async () => {
    const { view, release } = pendingOwnerWrite()
    const saving = branch.onSaveDescription!("Prior session")
    view.unmount()
    const stale = vi.fn().mockResolvedValue(undefined)
    const reopened = renderModal(ownerTodo(), stale)
    rename()
    reopened.unmount()
    advanceSessionEpoch()
    const fresh = vi.fn().mockResolvedValue(undefined)
    const current = renderModal(ownerTodo(), fresh)
    rename()
    current.unmount()
    const immediate = fresh.mock.calls.length
    await act(async () => { release(); await saving })

    expect(stale).not.toHaveBeenCalled()
    expect(immediate).toBe(1)
    expect(fresh).toHaveBeenCalledTimes(1)
  })

  it("waits for a previous viewer category write and reread before saving another choice", async () => {
    const gate = Promise.withResolvers<void>()
    const save = vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValue(undefined)
    const shared = ownerTodo({ userId: "someone-else", isPublic: true })
    const user = userEvent.setup()
    const first = render(modal(shared, vi.fn(), save))
    await user.click(screen.getByRole("button", { name: "Work" }))
    await user.click(await screen.findByRole("button", { name: "Home" }))
    first.unmount()
    const second = render(modal(shared, vi.fn(), save))
    await user.click(screen.getByRole("button", { name: "Work" }))
    await user.click(await screen.findByRole("button", { name: "No category" }))
    second.unmount()
    const early = save.mock.calls.length
    await act(async () => { gate.resolve(); await gate.promise })

    expect(early).toBe(1)
    expect(save.mock.calls).toEqual([[{ viewerCategoryId: "cat-2" }], [{ viewerCategoryId: null }]])
  })

  it.each(["Updated note", ""])("keeps the submitted note %j when close flushes a pending title", async note => {
    const { put, release, view } = pendingOwnerWrite()
    rename()
    const saving = branch.onSaveDescription!(note)
    expect(put).toHaveBeenCalledWith("/todos/api/v1/todos/todo-1", expect.objectContaining({ description: note }))
    view.unmount()
    const started = put.mock.calls.length
    await act(async () => {
      release()
      await saving
    })

    expect(put).toHaveBeenCalledTimes(2)
    const flushed = put.mock.calls[1][1] as UpdateTodoPayload
    expect(flushed.title).toBe("Edited")
    expect(flushed.description).toBeUndefined()
    expect(started).toBe(1)
  })

  it("preserves a cleared note during category autosave while its response is pending", async () => {
    const { put, release, view } = pendingOwnerWrite()
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Work" }))
    await user.click(await screen.findByRole("button", { name: "Home" }))
    const saving = branch.onSaveDescription!("  ")
    expect(put.mock.calls[0][1]).toMatchObject({ description: "" })
    act(() => { window.dispatchEvent(new Event("pagehide")) })
    const started = put.mock.calls.length
    await act(async () => {
      release()
      await saving
    })
    view.unmount()

    expect(put).toHaveBeenCalledTimes(2)
    const category = put.mock.calls[1][1] as UpdateTodoPayload
    expect(category.categoryId).toBe("cat-2")
    expect(category.description).toBeUndefined()
    expect(started).toBe(1)
  })

  it.each([false, true])("waits for the title PUT before sending the newer note (title fails: %s)", async fails => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      const { put, release, applied, view } = pendingOwnerWrite(fails ? new Error("Save refused") : undefined)
      rename()
      act(() => { vi.advanceTimersByTime(599) })
      expect(put).not.toHaveBeenCalled()
      act(() => { vi.advanceTimersByTime(1) })
      expect(put.mock.calls[0][1]).toMatchObject({ title: "Edited" })
      const saving = branch.onSaveDescription!("Updated note")
      // Hold the first response beyond three more debounce windows.
      await act(async () => { await vi.advanceTimersByTimeAsync(1_800) })
      const before = [put.mock.calls.length, applied.mock.calls.length]
      await act(async () => {
        release()
        await saving
      })
      expect(before).toEqual([1, 0])
      expect(put).toHaveBeenCalledTimes(2)
      expect(put.mock.calls[1][1]).toMatchObject({ description: "Updated note" })
      expect(applied).toHaveBeenCalledTimes(fails ? 1 : 2)

      // An explicit close still flushes a previously failed field change.
      await act(async () => { view.unmount() })
      expect(put).toHaveBeenCalledTimes(fails ? 3 : 2)
      if (fails) {
        const retry = put.mock.calls[2][1] as UpdateTodoPayload
        expect(retry.title).toBe("Edited")
        expect(retry.description).toBeUndefined()
      }
      expect(applied).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
  })

  it("reports a rejected note without replaying it or dropping the waiting title", async () => {
    const failure = new Error("Save refused")
    const { put, release, view } = pendingOwnerWrite(failure)
    rename()
    const saving = branch.onSaveDescription!("Not saved")
    view.unmount()
    release()
    await expect(saving).rejects.toBe(failure)
    expect(put).toHaveBeenCalledTimes(2)
    expect(put.mock.calls[1][1]).toMatchObject({ title: "Edited" })
    expect((put.mock.calls[1][1] as UpdateTodoPayload).description).toBeUndefined()
  })

  it.each(["before", "after"])("skips a stale title when the session changes %s unmount", async when => {
    const { put, release, view } = pendingOwnerWrite()
    rename()
    const saving = branch.onSaveDescription!("Updated note")
    if (when === "before") advanceSessionEpoch()
    view.unmount()
    if (when === "after") advanceSessionEpoch()
    expect(put).toHaveBeenCalledTimes(1)
    await act(async () => {
      release()
      await saving
    })
    expect(put).toHaveBeenCalledTimes(1)
  })

  it("sends the empty GUID, the server's clear value, when the owner picks No category", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn<(payload: UpdateTodoPayload) => Promise<void>>().mockResolvedValue(undefined)
    renderModal(ownerTodo(), onSave)

    await user.click(screen.getByRole("button", { name: "Work" }))
    await user.click(await screen.findByRole("button", { name: "No category" }))

    await waitFor(() => expect(onSave).toHaveBeenCalled(), { timeout: 2000 })
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: EMPTY_GUID }))
  })

  it("does not save an uncategorised task just because it was opened", async () => {
    const onSave = vi.fn<(payload: UpdateTodoPayload) => Promise<void>>().mockResolvedValue(undefined)
    renderModal(ownerTodo({ categoryId: null, categoryName: null, categoryColor: null, categoryIcon: null }), onSave)

    // Longer than the autosave debounce (600ms).
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)))
    expect(onSave).not.toHaveBeenCalled()
  })

  it("clears the Author's Note with an empty string, not the server's 'unchanged' null", async () => {
    const onSave = vi.fn<(payload: UpdateTodoPayload) => Promise<void>>().mockResolvedValue(undefined)
    renderModal(ownerTodo(), onSave)

    expect(branch.onSaveDescription).toBeTypeOf("function")
    await act(() => branch.onSaveDescription!("   "))

    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0][0]).toEqual(expect.objectContaining({ description: "" }))
  })

  it("still saves a written note trimmed", async () => {
    const onSave = vi.fn<(payload: UpdateTodoPayload) => Promise<void>>().mockResolvedValue(undefined)
    renderModal(ownerTodo(), onSave)

    await act(() => branch.onSaveDescription!("  New agenda  "))

    expect(onSave.mock.calls[0][0]).toEqual(expect.objectContaining({ description: "New agenda" }))
  })
})
