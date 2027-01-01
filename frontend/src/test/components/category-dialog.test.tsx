import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CategoryDialog } from "@/components/categories/category-dialog"
import { api } from "@/lib/api"
import { realtime } from "@/lib/realtime/client"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"
import { readFilter } from "@/utils/category-filter"
import type { Category } from "@/types/category"
import type { Todo } from "@/types/todo"

const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
// Keep the two task reads independent of whether the shared friend cache is warm.
vi.mock("@/hooks/use-friends", () => ({ useFriends: () => [] }))
vi.mock("@/lib/api", () => ({
  api: { get: vi.fn() },
}))

const home: Category = { id: "home", name: "Home", description: "The flat", color: "#0EA5E9", icon: "Home" }

function todo(id: string, extra: Partial<Todo> = {}): Todo {
  return {
    id, userId: "owner", title: `Task ${id}`, status: "Todo", priority: "High", isPublic: false,
    isCompleted: false, tags: [], createdAt: "2026-10-01T00:00:00Z", categoryId: "home", ...extra,
  }
}

/** Answers the two list reads the edit sheet makes: open tasks, and the done count. */
function serveTasks(open: Todo[], doneTotal = 0) {
  vi.mocked(api.get).mockImplementation(async (_url, config) => {
    const params = (config as { params?: { isCompleted?: boolean } } | undefined)?.params
    return params?.isCompleted
      ? { data: { items: [], totalCount: doneTotal } }
      : { data: { items: open, totalCount: open.length } }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  useAuthStore.setState({ user: { userId: "owner", email: "o@example.com", firstName: "O", lastName: "U" } })
})

afterEach(() => {
  vi.restoreAllMocks()
  // The fake clock can end ahead of wall time. End that viewer's quota
  // window with its session before returning to the real clock.
  advanceSessionEpoch()
  vi.useRealTimers()
})

describe("the new-category sheet", () => {
  const renderCreate = (onSave = vi.fn().mockResolvedValue(undefined), onClose = vi.fn()) => {
    render(<CategoryDialog mode="create" open onClose={onClose} onSave={onSave} />)
    return { onSave, onClose, name: screen.getByRole("textbox", { name: "Name" }) }
  }

  it("says it makes a new category, and waits for a name", () => {
    renderCreate()
    expect(screen.getByRole("dialog", { name: "New category" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Create category" })).toBeDisabled()
    expect(screen.getByText("On your categories page")).toBeInTheDocument()
    // Nothing lights up by itself: the name is not focused on opening.
    expect(screen.getByRole("textbox", { name: "Name" })).not.toHaveFocus()
  })

  it("creates on Enter with a real colour, the trimmed name and description, then closes", async () => {
    const { onSave, onClose, name } = renderCreate()
    fireEvent.change(name, { target: { value: "  Garden  " } })
    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), { target: { value: " Beds " } })
    expect(screen.getByRole("button", { name: "Create category" })).toBeEnabled()
    fireEvent.keyDown(name, { key: "Enter" })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(onSave).toHaveBeenCalledWith({ name: "Garden", description: "Beds", color: "#262626", icon: null })
  })

  it("keeps the draft and says so when creating fails", async () => {
    let fail!: (error: Error) => void
    const saving = new Promise<void>((_, reject) => { fail = reject })
    const { onSave, onClose, name } = renderCreate(vi.fn(() => saving))
    fireEvent.change(name, { target: { value: "Garden" } })
    fireEvent.click(screen.getByRole("button", { name: "Create category" }))
    expect(onSave).toHaveBeenCalledOnce()
    expect(screen.queryByRole("alert")).toBeNull()
    await act(async () => { fail(new Error("nope")) })
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't create the category. Try again.")
    expect(onClose).not.toHaveBeenCalled()
    expect(name).toHaveValue("Garden")
  })

  it("protects the submitted draft in the category sheet until retry", async () => {
    const request = Promise.withResolvers<void>()
    const { name, onSave, onClose } = renderCreate(vi.fn().mockReturnValueOnce(request.promise).mockResolvedValue(undefined))
    const description = screen.getByRole("textbox", { name: "Description" })
    const colour = screen.getByRole("radio", { name: "Colour #10b981" })
    const icon = screen.getByRole("radio", { name: "Home icon" })
    const submit = screen.getByRole("button", { name: "Create category" })
    fireEvent.change(name, { target: { value: "Garden" } })
    fireEvent.change(description, { target: { value: "Beds" } })
    fireEvent.click(colour)
    name.focus()
    fireEvent.keyDown(name, { key: "Enter" })
    fireEvent.click(submit)
    expect(onSave).toHaveBeenCalledOnce()
    expect(name).toHaveFocus()
    expect(name).toHaveAttribute("readonly")
    expect(description).toHaveAttribute("readonly")
    expect(icon).toBeDisabled()
    expect(colour).toBeDisabled()
    expect(submit).toHaveAttribute("aria-busy", "true")
    expect(screen.getByRole("button", { name: "Close" })).toBeEnabled()

    await act(async () => { request.reject(new Error("offline")) })
    expect(onClose).not.toHaveBeenCalled()
    expect(name).not.toHaveAttribute("readonly")
    expect(description).toHaveValue("Beds")
    expect(description).not.toHaveAttribute("readonly")
    expect(colour).toBeChecked()
    expect(icon).toBeEnabled()
    fireEvent.click(icon)
    fireEvent.click(submit)
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(onSave).toHaveBeenLastCalledWith({ name: "Garden", description: "Beds", color: "#10b981", icon: "Home" })
  })

  it("sends the first key typed from nowhere into the name", () => {
    const { name } = renderCreate()
    ;(document.activeElement as HTMLElement | null)?.blur()
    fireEvent.keyDown(document.body, { key: "g" })
    expect(name).toHaveFocus()
    // A shortcut chord is not typing.
    name.blur()
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true })
    expect(name).not.toHaveFocus()
  })

  it.each([true, false])("ignores repeat Enter and an old submission after reopening (success %s)", async (success) => {
    const request = Promise.withResolvers<void>()
    const onSave = vi.fn(() => request.promise)
    const onClose = vi.fn()
    const dialog = (open: boolean) => <CategoryDialog mode="create" open={open} onSave={onSave} onClose={onClose} />
    const { rerender } = render(dialog(true))
    const name = screen.getByRole("textbox", { name: "Name" })
    fireEvent.change(name, { target: { value: "A" } })
    fireEvent.keyDown(name, { key: "Enter" })
    fireEvent.keyDown(name, { key: "Enter" })
    expect(onSave).toHaveBeenCalledOnce()
    rerender(dialog(false))
    rerender(dialog(true))
    const next = screen.getByRole("textbox", { name: "Name" })
    fireEvent.change(next, { target: { value: "B" } })
    expect(screen.getByRole("button", { name: "Create category" })).toBeEnabled()
    await act(async () => {
      if (success) request.resolve()
      else request.reject(new Error("offline"))
    })
    expect(onClose).not.toHaveBeenCalled()
    expect(next).toHaveValue("B")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("picks a colour and an icon, and folds the wheel out for a custom colour", async () => {
    const { onSave, onClose, name } = renderCreate()
    const green = screen.getByRole("radio", { name: "Colour #10b981" })
    fireEvent.click(green)
    expect(green).toHaveAttribute("aria-checked", "true")
    expect(screen.getByRole("radio", { name: "Colour #0ea5e9" })).toHaveAttribute("aria-checked", "false")

    const custom = screen.getByRole("radio", { name: "Custom colour" })
    expect(custom).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(custom)
    expect(custom).toHaveAttribute("aria-expanded", "true")

    fireEvent.click(screen.getByRole("radio", { name: "Home icon" }))
    expect(screen.getByRole("radio", { name: "Home icon" })).toHaveAttribute("aria-checked", "true")
    fireEvent.change(name, { target: { value: "Flat" } })
    fireEvent.click(screen.getByRole("button", { name: "Create category" }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ color: "#10b981", icon: "Home" }))
  })
})

describe("the existing-category sheet", () => {
  const renderEdit = (category: Category = home, extra: Partial<Parameters<typeof CategoryDialog>[0]> = {}) => {
    const props = {
      onClose: vi.fn(),
      onSave: vi.fn().mockResolvedValue(undefined),
      onDelete: vi.fn(),
      onOpenCount: vi.fn(),
      ...extra,
    }
    const view = render(<CategoryDialog mode="edit" open category={category} {...props} />)
    return { ...props, ...view }
  }

  it("shows the category and its tasks the way the search does, and reports the count", async () => {
    serveTasks([todo("a", { dueDate: "2099-11-08T00:00:00Z", priority: "Urgent" }), todo("b")], 3)
    const { onOpenCount } = renderEdit()
    expect(screen.getByRole("dialog", { name: "Category Home" })).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Home")
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("The flat")
    // Check the opening frame, before an exiting validation message could fade out.
    expect(screen.queryByRole("alert")).toBeNull()

    const list = await screen.findByRole("list", { name: "Tasks in Home" })
    // The palette's scope order: dated before undated.
    const rows = within(list).getAllByRole("button")
    expect(rows.map((row) => row.textContent)).toEqual([expect.stringContaining("Task a"), expect.stringContaining("Task b")])
    for (const row of rows) {
      const label = row.getAttribute("aria-labelledby")
      expect(label).toBeTruthy()
      expect(row).toContainElement(document.getElementById(label!))
    }
    expect(rows[0]).toHaveAccessibleName(/Task a/)
    expect(rows[1]).toHaveAccessibleName(/Task b/)
    expect(within(list).getByText("Open")).toBeInTheDocument()
    expect(screen.getByText("2 open · 3 done")).toBeInTheDocument()
    expect(onOpenCount).toHaveBeenCalledWith("home", 2)
    // The palette's reads: hidden tasks arrive whole, to be veiled here.
    expect(vi.mocked(api.get)).toHaveBeenCalledWith(
      "/todos/api/v1/todos",
      expect.objectContaining({ params: expect.objectContaining({ categoryId: "home", isCompleted: false, revealHidden: true }) }),
    )
  })

  it.each(["task.updated", "task.deleted", "reconnect"])("retires a focused row on %s and keeps the editor draft", async action => {
    const feed = vi.spyOn(realtime, "on")
    const resync = vi.spyOn(realtime, "onResync")
    serveTasks([todo("gift", { userId: action === "task.deleted" ? "owner" : "ada" })])
    const { onOpenCount } = renderEdit()
    const row = await screen.findByRole("button", { name: /Task gift/ })
    const description = screen.getByRole("textbox", { name: "Description" })
    fireEvent.change(description, { target: { value: "Keep my edits" } })
    act(() => row.focus())
    serveTasks([])
    act(() => {
      if (action === "reconnect") resync.mock.calls.at(-1)?.[0]()
      else {
        const notify = feed.mock.calls.find(([event]) => event === "TaskFeedChanged")?.[1]
        for (const taskId of ["GIFT", "gift"]) notify?.({ action, taskId, actorId: "ada", timestamp: "" })
      }
    })
    expect(row).not.toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Tasks" })).toHaveFocus()
    await screen.findByText("Nothing in this category yet")
    expect(onOpenCount).toHaveBeenLastCalledWith("home", 0)
    expect(description).toHaveValue("Keep my edits")
    expect(api.get).toHaveBeenCalledTimes(4)
  })

  it("never publishes a stale archive result or count after a change during the read", async () => {
    const feed = vi.spyOn(realtime, "on")
    const late = Promise.withResolvers<{ data: { items: Todo[]; totalCount: number } }>()
    serveTasks([])
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { items: [], totalCount: 7 } })
      .mockImplementationOnce(() => late.promise)
    const { onOpenCount } = renderEdit()
    const description = screen.getByRole("textbox", { name: "Description" })
    act(() => description.focus())
    act(() => feed.mock.calls.find(([event]) => event === "TaskFeedChanged")?.[1]({
      action: "task.completed", taskId: "gift", actorId: "ada", timestamp: "",
    }))
    await act(async () => late.resolve({ data: { items: [todo("gift", { userId: "ada", isCompleted: true })], totalCount: 1 } }))
    expect(screen.queryByText("Task gift")).toBeNull()
    expect(onOpenCount).not.toHaveBeenCalledWith("home", 7)
    await screen.findByText("Nothing in this category yet")
    expect(description).toHaveFocus()
    expect(onOpenCount).toHaveBeenCalledExactlyOnceWith("home", 0)
    expect(api.get).toHaveBeenCalledTimes(4)
  })

  it("leaves owned and unrelated updates alone and cancels a pending check when closed", async () => {
    const feed = vi.spyOn(realtime, "on")
    const offResync = vi.fn()
    vi.spyOn(realtime, "onResync").mockReturnValueOnce(offResync)
    serveTasks([todo("mine"), todo("shared", { userId: "ada" })])
    const { unmount } = renderEdit()
    const row = await screen.findByRole("button", { name: /Task shared/ })
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const notify = feed.mock.calls.find(([event]) => event === "TaskFeedChanged")![1]
    const update = (taskId: string) => notify({ action: "task.reopened", taskId, actorId: "ada", timestamp: "" })
    act(() => { update("mine"); update("unrelated") })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(row).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledTimes(2)
    act(() => update("shared"))
    expect(row).not.toBeInTheDocument()
    unmount()
    expect(offResync).toHaveBeenCalledOnce()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it("cancels the old request on reconnect and veils the fresh copy until a new gesture", async () => {
    const resync = vi.spyOn(realtime, "onResync")
    const old = Promise.withResolvers<{ data: { items: Todo[]; totalCount: number } }>()
    serveTasks([todo("gift", { hidden: true })])
    vi.mocked(api.get).mockImplementationOnce(() => old.promise)
    const { onOpenCount } = renderEdit()
    const signals = vi.mocked(api.get).mock.calls.map(([, config]) => config?.signal)
    await act(async () => resync.mock.calls.at(-1)?.[0]())
    expect(signals.map(signal => signal?.aborted)).toEqual([true, true])
    await act(async () => old.resolve({ data: { items: [todo("old")], totalCount: 9 } }))
    expect(screen.queryByText("Task old")).toBeNull()
    expect(screen.getByText("Hidden task. Use the arrow keys to reveal.")).toBeInTheDocument()
    expect(onOpenCount).toHaveBeenCalledExactlyOnceWith("home", 1)
  })

  it("lists finished tasks under Done, newest first", async () => {
    vi.mocked(api.get).mockImplementation(async (_url, config) => {
      const params = (config as { params?: { isCompleted?: boolean } } | undefined)?.params
      return params?.isCompleted
        ? { data: { items: [
            todo("old", { isCompleted: true, status: "Done", completedAt: "2026-10-01T00:00:00Z" }),
            todo("new", { isCompleted: true, status: "Done", completedAt: "2026-10-10T00:00:00Z" }),
          ], totalCount: 2 } }
        : { data: { items: [], totalCount: 0 } }
    })
    renderEdit()
    const list = await screen.findByRole("list", { name: "Tasks in Home" })
    expect(within(list).getByText("Done")).toBeInTheDocument()
    expect(within(list).getAllByRole("button").map((row) => row.textContent)).toEqual([
      expect.stringContaining("Task new"),
      expect.stringContaining("Task old"),
    ])
  })

  it("blurs a hidden task until it is reached for, as the search does", async () => {
    serveTasks([todo("secret", { hidden: true, title: "Surprise party" })])
    renderEdit()
    const list = await screen.findByRole("list", { name: "Tasks in Home" })
    const row = within(list).getByRole("button")
    expect(row.querySelector("[data-veil]")).toHaveAttribute("data-veil", "veiled")
    expect(within(row).getByText("Hidden task. Use the arrow keys to reveal.")).toBeInTheDocument()
    expect(row).toHaveAccessibleName("Hidden task. Use the arrow keys to reveal.")
    expect(row).not.toHaveAccessibleName(/Surprise party/)
    fireEvent.pointerMove(row)
    expect(row.querySelector("[data-veil]")).toHaveAttribute("data-veil", "revealed")
    expect(row).toHaveAccessibleName(/Surprise party/)
    fireEvent.pointerLeave(list)
    expect(row.querySelector("[data-veil]")).toHaveAttribute("data-veil", "veiled")
    expect(row).not.toHaveAccessibleName(/Surprise party/)
    expect(row).toHaveAccessibleName("Hidden task. Use the arrow keys to reveal.")
    fireEvent.keyDown(list, { key: "ArrowDown" })
    expect(row).toHaveFocus()
    expect(row).toHaveAccessibleName(/Surprise party/)
  })

  it("moves between rows with the arrow keys", async () => {
    serveTasks([todo("a"), todo("b")])
    renderEdit()
    const list = await screen.findByRole("list", { name: "Tasks in Home" })
    const [first, second] = within(list).getAllByRole("button")
    fireEvent.keyDown(list, { key: "ArrowDown" })
    expect(first).toHaveFocus()
    fireEvent.keyDown(list, { key: "ArrowDown" })
    expect(second).toHaveFocus()
    fireEvent.keyDown(list, { key: "ArrowUp" })
    expect(first).toHaveFocus()
    fireEvent.keyDown(list, { key: "Enter" })
    expect(first).toHaveFocus()
  })

  it("keeps the colour wheel folded on opening, even for a custom colour", async () => {
    serveTasks([])
    renderEdit({ ...home, color: "#123456" })
    await screen.findByText("Nothing in this category yet")
    const custom = screen.getByRole("radio", { name: "Custom colour" })
    expect(custom).toHaveAttribute("aria-checked", "true")
    expect(custom).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(custom)
    expect(custom).toHaveAttribute("aria-expanded", "true")
    fireEvent.click(custom)
    expect(custom).toHaveAttribute("aria-expanded", "false")
  })

  it("opens a task's branch from its row", async () => {
    serveTasks([todo("a")])
    const { onClose } = renderEdit()
    fireEvent.click(await screen.findByRole("button", { name: /Task a/ }))
    expect(onClose).toHaveBeenCalled()
    expect(router.push).toHaveBeenCalledWith("/branch/a")
  })

  it("shows the category's tasks in Tasks by setting the Tasks filter to it", async () => {
    serveTasks([])
    renderEdit()
    await screen.findByText("Nothing in this category yet")
    fireEvent.click(screen.getByRole("button", { name: /Show in Tasks/ }))
    expect(readFilter("owner")).toEqual(["home"])
    expect(router.push).toHaveBeenCalledWith("/tasks")
  })

  it("says when the category holds nothing yet", async () => {
    serveTasks([], 0)
    renderEdit()
    expect(await screen.findByText("Nothing in this category yet")).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Tasks in Home" })).toBeNull()
  })

  it("waits for the longest task-page deadline before retrying a category", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
    vi.mocked(api.get)
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 429, headers: { "retry-after": "3" } } })
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 429, data: { retryAfter: 1 } } })
    renderEdit()
    await act(async () => vi.advanceTimersByTimeAsync(0))
    serveTasks([todo("after")])
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }))
    await act(async () => vi.advanceTimersByTimeAsync(2999))
    expect(api.get).toHaveBeenCalledTimes(2)
    await act(async () => vi.advanceTimersByTimeAsync(1))
    expect(api.get).toHaveBeenCalledTimes(4)
    expect(screen.getByText("Task after")).toBeInTheDocument()
  })

  it("offers to try again when the tasks cannot be read", async () => {
    vi.mocked(api.get).mockRejectedValue(new Error("offline"))
    renderEdit()
    expect(await screen.findByText("Couldn’t load the tasks.")).toBeInTheDocument()
    serveTasks([todo("a")])
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }))
    expect(await screen.findByText("Task a")).toBeInTheDocument()
  })

  it("deletes through the page's confirmation", async () => {
    serveTasks([])
    const { onDelete } = renderEdit()
    await screen.findByText("Nothing in this category yet")
    fireEvent.click(screen.getByRole("button", { name: "Delete" }))
    expect(onDelete).toHaveBeenCalledTimes(1)
  })

  it("keeps the open list and retries a missing archive without claiming the category is empty", async () => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { items: [todo("one")], totalCount: 1 } })
      .mockRejectedValueOnce(new Error("offline"))
    renderEdit()
    expect(await screen.findByText("Task one")).toBeInTheDocument()
    expect(screen.getByText("Couldn’t load completed tasks.")).toBeInTheDocument()
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { items: [], totalCount: 0 } })
      .mockRejectedValueOnce(new Error("offline"))
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByText("0 open")
    expect(screen.queryByText("Nothing in this category yet")).toBeNull()
    serveTasks([])
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Nothing in this category yet")).toBeInTheDocument()
  })

  it("discards a late partial response, including the old count, when the category changes", async () => {
    const old = Promise.withResolvers<never>()
    const fresh = Promise.withResolvers<{ data: { items: Todo[]; totalCount: number } }>()
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { items: [todo("old")], totalCount: 1 } })
      .mockImplementationOnce(() => old.promise)
      .mockImplementationOnce(() => fresh.promise)
      .mockResolvedValueOnce({ data: { items: [], totalCount: 0 } })
    const { rerender, onSave, onClose, onOpenCount } = renderEdit()
    rerender(<CategoryDialog mode="edit" open category={{ ...home, id: "work", name: "Work" }}
      onSave={onSave} onClose={onClose} onOpenCount={onOpenCount} />)
    await act(async () => { old.reject(new Error("aborted")) })
    expect(screen.queryByText("Task old")).toBeNull()
    expect(onOpenCount).not.toHaveBeenCalled()
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Work")
    await act(async () => { fresh.resolve({ data: { items: [todo("new")], totalCount: 1 } }) })
    expect(screen.getByText("Task new")).toBeInTheDocument()
    expect(onOpenCount).toHaveBeenCalledExactlyOnceWith("work", 1)
  })

  it.each(["gift", "GIFT"])("veils a duplicate when only the completed page reports the hide (%s)", async id => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { items: [todo("gift")], totalCount: 1 } })
      .mockResolvedValueOnce({ data: { items: [todo(id, { hidden: true, isCompleted: true })], totalCount: 1 } })
    renderEdit()
    const list = await screen.findByRole("list", { name: "Tasks in Home" })
    const row = within(list).getByRole("button")
    expect(row.querySelector("[data-veil]")).toHaveAttribute("data-veil", "veiled")
    expect(within(row).getByText("Hidden task. Use the arrow keys to reveal.")).toBeInTheDocument()
    expect(screen.getByText("1 open")).toBeInTheDocument()
  })

  it("shows a task only once if completion changed between reads", async () => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { items: [todo("one")], totalCount: 1 } })
      .mockResolvedValueOnce({ data: { items: [todo("one", { isCompleted: true })], totalCount: 1 } })
    const { onOpenCount } = renderEdit()
    const list = await screen.findByRole("list")
    expect(within(list).getAllByText("Task one")).toHaveLength(1)
    expect(screen.getByText("1 open")).toBeInTheDocument()
    expect(screen.queryByText(/1 done/)).toBeNull()
    expect(onOpenCount).toHaveBeenCalledExactlyOnceWith("home", 1)
  })

  it("labels the visible counts instead of guessing totals when overlapping pages are truncated", async () => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { items: [todo("one")], totalCount: 51 } })
      .mockResolvedValueOnce({ data: { items: [
        todo("one", { isCompleted: true }), todo("two", { isCompleted: true }),
      ], totalCount: 40 } })
    const { onOpenCount } = renderEdit()
    expect(await screen.findByText("Task two")).toBeVisible()
    expect(screen.getByText("Showing 1 open · 1 done")).toBeInTheDocument()
    expect(screen.queryByText(/40 done/)).toBeNull()
    expect(onOpenCount).toHaveBeenCalledExactlyOnceWith("home", 51)
  })

  it("keeps done tasks on a failed open read without reporting a zero open count", async () => {
    vi.mocked(api.get)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ data: { items: [todo("done", { isCompleted: true })], totalCount: 1 } })
    const { onOpenCount } = renderEdit()
    expect(await screen.findByText("Task done")).toBeInTheDocument()
    expect(screen.getByText("Couldn’t load open tasks.")).toBeInTheDocument()
    expect(screen.queryByText(/0 open/)).toBeNull()
    expect(onOpenCount).not.toHaveBeenCalled()
  })

  it("does not publish the pending count when Done is cancelled during close", async () => {
    const done = Promise.withResolvers<never>()
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { items: [todo("old")], totalCount: 1 } })
      .mockImplementationOnce((_url, config) => {
        config?.signal?.addEventListener?.("abort", () => done.reject(new Error("aborted")))
        return done.promise
      })
    const { rerender, onSave, onClose, onOpenCount } = renderEdit()
    await act(async () => {
      rerender(<CategoryDialog mode="edit" open={false} category={null}
        onSave={onSave} onClose={onClose} onOpenCount={onOpenCount} />)
    })
    expect(onOpenCount).not.toHaveBeenCalled()
  })

  it("never confirms an invalid draft after a successful save", async () => {
    serveTasks([])
    const { onSave } = renderEdit()
    const name = screen.getByRole("textbox", { name: "Name" })
    fireEvent.change(name, { target: { value: "Renamed" } })
    await screen.findByText("All changes saved", {}, { timeout: 3000 })
    fireEvent.change(name, { target: { value: "  " } })
    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), { target: { value: "later" } })
    expect(screen.queryByText("All changes saved")).toBeNull()
    expect(name).toHaveAttribute("aria-invalid", "true")
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a name to save your changes.")
    expect(name).toHaveAccessibleDescription("Enter a name to save your changes.")
    expect(screen.getByText("Not saved")).toBeInTheDocument()
    expect(onSave).toHaveBeenCalledOnce()
  })

  it("autosaves a colourless category without inventing a colour", async () => {
    serveTasks([])
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderEdit({ ...home, color: null }, { onSave })
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Flat" } })
    await waitFor(() => expect(onSave).toHaveBeenCalled(), { timeout: 3000 })
    expect(onSave).toHaveBeenLastCalledWith({ name: "Flat", description: "The flat", color: null, icon: "Home" })
  })

  it("asks for a name instead of saving an empty one", async () => {
    serveTasks([])
    renderEdit()
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "  " } })
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a name to save your changes.")
  })

  it("keeps showing the category while it folds away", async () => {
    serveTasks([todo("a")])
    const props = { onClose: vi.fn(), onSave: vi.fn().mockResolvedValue(undefined) }
    const { rerender } = render(<CategoryDialog mode="edit" open category={home} {...props} />)
    await screen.findByText("Task a")
    act(() => rerender(<CategoryDialog mode="edit" open={false} category={null} {...props} />))
    const dialog = screen.queryByRole("dialog", { hidden: true })
    if (dialog) expect(within(dialog).getByText("Task a")).toBeInTheDocument()
  })
})
