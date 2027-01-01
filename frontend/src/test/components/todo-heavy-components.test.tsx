import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CreateTodoPanel } from "@/components/todos/create-todo-panel"
import { EditTodoModal } from "@/components/todos/edit-todo-modal"
import { TodoCard } from "@/components/todos/todo-card"
import { api } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import type { Category } from "@/types/category"
import { TodoPriority, TodoStatus, type Todo } from "@/types/todo"
import { localDay } from "@/lib/calendar-date"
import {
  getBoolPreference,
  setBoolPreference,
  SUPPRESS_INCOMPLETE_SUBTASK_WARNING,
} from "@/lib/ui-preferences"

// Editor interactions should never start a SignalR connection. The room
// lifecycle and typing indicators have their own realtime and feed suites.
vi.mock("@/lib/realtime/hooks", () => ({
  useBranchRoom: vi.fn(),
  useTyping: () => ({ typingNames: [], notifyTyping: vi.fn() }),
}))

vi.mock("@/hooks/use-friends", () => ({
  useFriendList: () => ({ friendStatus: "ready", retryFriends: vi.fn(), friends: [
    {
      id: "friend-1",
      email: "ada@example.com",
      firstName: "Ada",
      lastName: "Lovelace",
      friendsSince: "2026-05-01T00:00:00.000Z",
    },
  ] }),
}))

vi.mock("@/lib/api", () => ({
  api: {
    post: vi.fn(),
    get: vi.fn(),
    patch: vi.fn(),
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() },
    },
  },
  parseApiResponse: (response: any) => {
    if (response && typeof response === "object" && "value" in response) return response.value
    if (response && typeof response === "object" && "data" in response) return response.data
    return response
  },
}))

const categories: Category[] = [
  { id: "cat-1", name: "Work", color: "#111827", icon: "Briefcase" },
  { id: "cat-2", name: "Home", color: "#2563eb", icon: "Home" },
]

const baseTodo = (overrides: Partial<Todo> = {}): Todo => ({
  id: "todo-1",
  userId: "owner-1",
  title: "Write coverage tests",
  description: "Cover every important branch with focused behavior tests.",
  status: TodoStatus.Pending,
  categoryId: "cat-1",
  categoryName: "Work",
  categoryColor: "#111827",
  categoryIcon: "Briefcase",
  dueDate: "2000-01-01T00:00:00.000Z",
  expectedDate: "2099-01-01T00:00:00.000Z",
  actualDate: null,
  priority: TodoPriority.Urgent,
  isPublic: true,
  isCompleted: false,
  hidden: false,
  completedAt: null,
  isOnTime: null,
  delay: "2d",
  tags: ["coverage"],
  createdAt: "2026-05-01T00:00:00.000Z",
  updatedAt: "2026-05-01T00:00:00.000Z",
  authorName: "Owner User",
  sharedWithUserIds: ["friend-1"],
  ...overrides,
})

const resetAuthState = (userId = "owner-1") => {
  useAuthStore.setState({
    user: {
      userId,
      email: `${userId}@example.com`,
      firstName: "Test",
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

describe("TodoCard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetAuthState()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** jsdom lays nothing out: give the card's body the height a browser would measure. */
  function measureBodyAs(height: number) {
    return vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("flex-1") && this.classList.contains("min-w-0") ? height : 0
    })
  }

  it("centres the check in a 1fr auto 1fr rail and keeps the eye underneath on a tall card", () => {
    // Owner's ruling: the circle sits on the card's vertical centre at every height and the
    // eye 22px from the bottom, as far as it sits from the left — on a card with room for
    // both. jsdom cannot lay out, so this guards the structure that produces it.
    const offsetHeight = measureBodyAs(160)
    render(<TodoCard todo={baseTodo()} onComplete={vi.fn()} onDelete={vi.fn()} onEdit={vi.fn()} />)
    const check = screen.getByRole("button", { name: "Mark as complete" })
    const eye = screen.getByRole("button", { name: "Collapse task card" })
    const rail = check.parentElement!
    expect(rail).toHaveClass("grid", "grid-rows-[1fr_auto_1fr]", "self-stretch")
    // The smallest rail keeps the circle centred; the eye's 44px target is moved 6px down,
    // into the padding, so it meets the circle's target without overlapping it.
    expect(rail).toHaveClass("min-h-[106px]")
    expect(eye).toHaveClass("after:[transform:translate(-50%,calc(-50%_+_6px))]")
    expect(rail.parentElement).toHaveClass("items-center")
    expect(eye.parentElement).toBe(rail)
    expect(check).toHaveClass("row-start-2")
    expect(eye).toHaveClass("!absolute", "bottom-px", "touch-target")
    // One padding for every open card, so the eye's bottom inset never changes.
    expect(rail.closest(".p-5")).not.toBeNull()
    offsetHeight.mockRestore()
  })

  it("keeps the eye in the completion rail even with a short body", () => {
    const offsetHeight = measureBodyAs(63)
    render(<TodoCard todo={baseTodo()} onComplete={vi.fn()} onDelete={vi.fn()} onEdit={vi.fn()} />)
    const check = screen.getByRole("button", { name: "Mark as complete" })
    const eye = screen.getByRole("button", { name: "Collapse task card" })
    expect(eye.parentElement).toBe(check.parentElement)
    expect(eye.closest(".flex-wrap")).toBeNull()
    expect(eye).toHaveClass("h-7", "w-7", "touch-target")
    offsetHeight.mockRestore()
  })

  it("renders a completed card without an empty chip row or an eye", () => {
    render(
      <TodoCard todo={baseTodo()} variant="completed" onComplete={vi.fn()} onDelete={vi.fn()} onEdit={vi.fn()} />,
    )
    expect(screen.queryByRole("button", { name: "Collapse task card" })).toBeNull()
    // The title's column holds the title alone: an empty chip row used to take a 12px gap
    // and put the title 6px above the centred check.
    const column = screen.getByRole("heading", { level: 3 }).closest(".flex-col")!
    expect(column.children).toHaveLength(1)
  })

  it("renders owner metadata, completes, collapses, expands, edits, and deletes", async () => {
    const onComplete = vi.fn()
    const onDelete = vi.fn()
    const onEdit = vi.fn()
    const onToggleHidden = vi.fn().mockResolvedValue(undefined)

    const { container, rerender } = render(
      <TodoCard
        todo={baseTodo()}
        onComplete={onComplete}
        onDelete={onDelete}
        onEdit={onEdit}
        onToggleHidden={onToggleHidden}
      />,
    )

    expect(screen.getByText("Write coverage tests")).toBeInTheDocument()
    expect(container).toHaveTextContent("5/5")

    // The owner of a shared task gets the redaction arc, not a generic share icon:
    // the useful fact is who can see it, which they already know they shared.
    // This fixture is `isPublic: true` — the frozen friend circle — which outranks the shared list:
    // the widest reach, drawn as the most open ring and never called "public".
    expect(screen.getByRole("img", { name: "Shared with the friends you had when you shared it." })).toBeInTheDocument()
    expect(container.querySelector(".lucide-share2")).toBeNull()

    // Overdue outranks everything else: this task is shared (which would be the accent
    // graphite frame) and overdue, and the frame is alert. Work in progress is never the frame.
    const card = container.querySelector(".border-alert")
    expect(card).not.toBeNull()
    expect(card).not.toHaveClass("border-accent")
    // Not in progress, so no second edge and no inline override.
    expect((card as HTMLElement).style.borderLeftColor).toBe("")
    expect(card!.className).not.toMatch(/bg-alert/)
    expect(screen.getByText(/Overdue/i)).toBeInTheDocument()
    expect(screen.getByText(/^Expected /)).toBeInTheDocument()
    expect(screen.getByText("2d delay")).toBeInTheDocument()

    const completeButton = screen.getByRole("button", { name: "Mark as complete" })
    fireEvent.mouseEnter(completeButton)
    fireEvent.mouseLeave(completeButton)
    fireEvent.click(completeButton)
    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce())

    const collapseButton = screen.getByRole("button", { name: "Collapse task card" })
    fireEvent.mouseDown(collapseButton)
    fireEvent.mouseEnter(collapseButton)
    fireEvent.mouseLeave(collapseButton)
    fireEvent.click(collapseButton)
    expect(onToggleHidden).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "Expand task card" })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("button", { name: "Expand task card" })).toHaveAttribute("aria-disabled", "false"))
    // The pressed toggle unmounted; focus moved to its counterpart instead of <body>.
    expect(screen.getByRole("button", { name: "Expand task card" })).toHaveFocus()

    rerender(
      <TodoCard
        todo={baseTodo({ hidden: true })}
        onComplete={onComplete}
        onDelete={onDelete}
        onEdit={onEdit}
        onToggleHidden={onToggleHidden}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "Expand task card" }))
    expect(onToggleHidden).toHaveBeenCalledTimes(2)

    rerender(
      <TodoCard
        todo={baseTodo({ hidden: false })}
        onComplete={onComplete}
        onDelete={onDelete}
        onEdit={onEdit}
        onToggleHidden={onToggleHidden}
      />,
    )
    await waitFor(() => expect(screen.getByText("Write coverage tests")).toBeInTheDocument())
    // Wait until no pending operations (completion animation fully settled, visibility idle)
    await waitFor(() => expect(screen.getByRole("button", { name: "Collapse task card" })).toHaveAttribute("aria-disabled", "false"))

    fireEvent.click(screen.getByText("Write coverage tests"))
    expect(onEdit).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole("button", { name: "Delete task: Write coverage tests" }))
    expect(onDelete).toHaveBeenCalledOnce()
    expect(onEdit).toHaveBeenCalledOnce()
  })

  it("warns before completing a task that still has open subtasks, then persists opt-out", async () => {
    window.localStorage.clear()
    const onComplete = vi.fn()

    render(
      <TodoCard
        todo={baseTodo({ openSubtaskCount: 2 })}
        onComplete={onComplete}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
      />,
    )

    // Clicking complete surfaces the warning instead of finishing immediately.
    fireEvent.click(screen.getByRole("button", { name: "Mark as complete" }))
    expect(await screen.findByText("Some subtasks are still open")).toBeInTheDocument()
    expect(onComplete).not.toHaveBeenCalled()

    // Tick "don't show again" then confirm → completes AND records the opt-out preference.
    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.click(screen.getByRole("button", { name: "Complete anyway" }))

    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce())
    expect(getBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING)).toBe(true)
  })

  it("skips the subtask warning when the viewer has opted out", async () => {
    window.localStorage.clear()
    setBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING, true)
    const onComplete = vi.fn()

    render(
      <TodoCard
        todo={baseTodo({ openSubtaskCount: 3 })}
        onComplete={onComplete}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "Mark as complete" }))

    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce())
    expect(screen.queryByText("Some subtasks are still open")).not.toBeInTheDocument()
  })

  it("deletes without a preceding hover and keeps the editor separate", async () => {
    const onDelete = vi.fn()
    const onEdit = vi.fn()
    const { container } = render(
      <TodoCard
        todo={baseTodo({
          priority: TodoPriority.Low,
          isPublic: false,
          sharedWithUserIds: [],
          dueDate: "2099-05-01T00:00:00.000Z",
          expectedDate: null,
          delay: null,
          categoryColor: "",
        })}
        onComplete={vi.fn()}
        onDelete={onDelete}
        onEdit={onEdit}
        onToggleHidden={vi.fn()}
      />,
    )

    const cardRoot = container.querySelector(".group\\/card") as HTMLElement
    fireEvent.pointerEnter(cardRoot)
    fireEvent.pointerLeave(cardRoot)
    fireEvent.mouseEnter(cardRoot)
    fireEvent.mouseLeave(cardRoot)

    const remove = screen.getByRole("button", { name: /Delete task/ })
    await userEvent.setup({ skipHover: true }).click(remove)
    expect(onDelete).toHaveBeenCalledOnce()
    expect(onEdit).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText("Write coverage tests"))
    expect(onEdit).toHaveBeenCalledOnce()
  })

  it.each(["{Enter}", " "])("activates Delete exactly once from the keyboard with %s", async key => {
    const user = userEvent.setup()
    const onDelete = vi.fn()
    const onEdit = vi.fn()
    const onComplete = vi.fn()
    render(<TodoCard todo={baseTodo()} onComplete={onComplete} onDelete={onDelete} onEdit={onEdit} />)
    await user.tab() // The focusable card precedes its controls.
    await user.tab()
    expect(screen.getByRole("button", { name: /Delete task/ })).toHaveFocus()
    await user.keyboard(key)
    expect(onDelete).toHaveBeenCalledOnce()
    expect(onComplete).not.toHaveBeenCalled()
    expect(onEdit).not.toHaveBeenCalled()
  })

  it.each(["visibilityPending", "actionPending"])("blocks deletion during %s and permits retry", (pending) => {
    const todo = baseTodo()
    const onDelete = vi.fn()
    const onEdit = vi.fn()
    const card = (busy: boolean) => (
      <TodoCard todo={todo} onComplete={vi.fn()} onDelete={onDelete} onEdit={onEdit}
        visibilityPending={busy && pending === "visibilityPending"} actionPending={busy && pending === "actionPending"} />
    )
    const { rerender } = render(card(true))
    for (const button of screen.getAllByRole("button", { name: /Delete task/ })) fireEvent.click(button)
    expect(onDelete).not.toHaveBeenCalled()
    expect(onEdit).not.toHaveBeenCalled()
    rerender(card(false))
    fireEvent.click(screen.getByRole("button", { name: /Delete task/ }))
    expect(onDelete).toHaveBeenCalledOnce()
  })

  it.each(["default", "completed"] as const)("limits the delete control to the owner on a %s card", (variant) => {
    const todo = baseTodo(variant === "completed" ? { status: TodoStatus.Done, isCompleted: true } : {})
    const card = (viewerId: string) => (
      <TodoCard todo={todo} viewerId={viewerId} variant={variant}
        onComplete={vi.fn()} onDelete={vi.fn()} onEdit={vi.fn()} />
    )
    const { rerender } = render(card("owner-1"))
    const deletes = () => screen.queryAllByRole("button", { name: `Delete task: ${todo.title}` })
    const meters = () => screen.queryAllByRole("img", { name: /^Priority / })
    expect(deletes()).toHaveLength(1)
    expect(meters()).toHaveLength(variant === "completed" ? 0 : 1)
    rerender(card("friend-1"))
    expect(deletes()).toHaveLength(0)
    expect(meters()).toHaveLength(variant === "completed" ? 0 : 1)
  })

  it("renders completed and shared viewer states without owner-only delete control", async () => {
    resetAuthState("friend-1")
    const onComplete = vi.fn()
    render(
      <TodoCard
        todo={baseTodo({
          userId: "owner-1",
          authorName: "Ada Lovelace",
          isCompleted: true,
          status: TodoStatus.Done,
          dueDate: null,
          expectedDate: null,
          delay: null,
        })}
        variant="completed"
        onComplete={onComplete}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
      />,
    )

    expect(screen.getByRole("button", { name: "Mark as incomplete" })).toBeInTheDocument()
    expect(screen.queryByText(/Priority/)).not.toBeInTheDocument()
    expect(screen.queryByRole("img", { name: /^Priority / })).toBeNull()
    expect(screen.queryAllByRole("button", { name: /^Delete task:/ })).toHaveLength(0)

    fireEvent.click(screen.getByRole("button", { name: "Mark as incomplete" }))
    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce())
  })

  it("starts collapsed when the todo is hidden", async () => {
    const request = Promise.withResolvers<void>()
    const onToggleHidden = vi.fn(() => request.promise)
    const { container } = render(
      <TodoCard
        todo={baseTodo({ hidden: true, categoryName: null, categoryIcon: null })}
        onComplete={vi.fn()}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
        onToggleHidden={onToggleHidden}
      />,
    )

    // Two copies crossfade: the blurred one is decorative, the clear one carries the name.
    const [blurred, clear] = screen.getAllByText("No category")
    expect(blurred).toHaveClass("blur-[3px]")
    expect(blurred).toHaveAttribute("aria-hidden", "true")
    expect(clear).not.toHaveAttribute("aria-hidden")
    expect(container.querySelector(".border-alert")).not.toBeNull()
    expect(screen.queryByText("Write coverage tests")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Delete task/ })).not.toBeInTheDocument()

    const collapsed = container.querySelector(".group\\/collapsed") as HTMLElement
    fireEvent.pointerEnter(collapsed)
    fireEvent.pointerLeave(collapsed)
    fireEvent.mouseEnter(collapsed)
    fireEvent.mouseLeave(collapsed)
    fireEvent.click(container.querySelector(".group\\/card") as HTMLElement)
    expect(onToggleHidden).toHaveBeenCalledOnce()
    const expand = screen.getByRole("button", { name: "Expand task card" })
    expect(expand).toHaveAttribute("aria-disabled", "true")
    await act(async () => request.resolve())
    expect(expand).toHaveAttribute("aria-disabled", "false")
  })

  it.each([
    { urgent: true, dueDate: null, alert: true },
    { urgent: false, dueDate: null, alert: false },
    { urgent: false, dueDate: "2000-01-01T00:00:00.000Z", alert: false },
    { urgent: undefined, dueDate: "2000-01-01T00:00:00.000Z", alert: true },
  ])("keeps hidden refresh visual state with urgent=$urgent and dueDate=$dueDate", ({ urgent, dueDate, alert }) => {
    const { container } = render(
      <TodoCard
        todo={baseTodo({
          hidden: true,
          priority: "",
          dueDate,
          dueDateStart: null,
          expectedDate: null,
          delay: null,
          isPublic: false,
          sharedWithUserIds: [],
          hasSharedAudience: true,
          isVisuallyUrgent: urgent,
          categoryName: "Focus",
          categoryIcon: null,
        })}
        onComplete={vi.fn()}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
        onToggleHidden={vi.fn()}
      />,
    )

    // Only an absent verdict may fall back to the date.
    const card = container.querySelector("[data-task-card]")
    expect(card).toHaveClass(alert ? "border-alert" : "border-accent")
    expect(card).not.toHaveClass(alert ? "border-accent" : "border-alert")
    expect(screen.getAllByText("Focus")[0]).toHaveClass("blur-[3px]")
  })

  it("re-renders when only aria-current changes on its row props", () => {
    // The memo compares rowProps field by field; a field it forgot would leave the
    // card announcing a cursor it no longer has, or missing one it just gained.
    const handles = { ref: vi.fn(), onFocus: vi.fn() }
    const rowProps = (ariaCurrent: "true" | undefined) => ({
      ...handles,
      tabIndex: 0 as const,
      "data-active": undefined,
      "aria-current": ariaCurrent,
      "data-selected": undefined,
    })
    const todo = baseTodo()
    const card = (ariaCurrent: "true" | undefined) => (
      <TodoCard
        todo={todo}
        onComplete={vi.fn()}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
        rowProps={rowProps(ariaCurrent)}
      />
    )

    const { container, rerender } = render(card(undefined))
    const root = container.querySelector(".group\\/card")
    expect(root).not.toHaveAttribute("aria-current")

    rerender(card("true"))
    expect(container.querySelector(".group\\/card")).toHaveAttribute("aria-current", "true")
  })
})

/**
 * A plate's value crossfades, and the outgoing one stays mounted until its exit finishes. Alone
 * that takes a few hundred milliseconds; with the whole suite running in parallel it can take
 * longer than `waitFor`'s default second, so the waits for a settled plate allow for it.
 */
const CROSSFADE_WAIT = 4000

describe("CreateTodoPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.post).mockReset()
    Element.prototype.hasPointerCapture ??= vi.fn(() => false)
    Element.prototype.setPointerCapture ??= vi.fn()
    Element.prototype.releasePointerCapture ??= vi.fn()
    HTMLElement.prototype.scrollIntoView ??= vi.fn()
  })

  it("types into the title from nowhere, but leaves modifiers, Space, other fields and open popovers alone", async () => {
    const user = userEvent.setup()
    render(
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={categories}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )
    const title = screen.getByPlaceholderText("What needs to be done?")
    const details = screen.getByPlaceholderText("Add details — optional.")
    // Opening focuses nothing: the field must not light up by itself.
    expect(title).not.toHaveFocus()

    await user.keyboard("{Control>}k{/Control}")
    await user.keyboard(" ")
    expect(title).not.toHaveFocus()

    await user.keyboard("Fix")
    expect(title).toHaveFocus()
    expect(title).toHaveValue("Fix")

    // A key typed into another field belongs to that field.
    await user.click(details)
    await user.keyboard("x")
    expect(details).toHaveValue("x")
    expect(title).toHaveValue("Fix")

    // An open selector popover owns its keys.
    await user.click(screen.getByRole("button", { name: "Priority" }))
    expect(await screen.findByRole("button", { name: "Priority High" })).toBeVisible()
    await user.keyboard("z")
    expect(title).toHaveValue("Fix")
  })

  it("hands focus back to the header when the panel closes with focus inside the form", async () => {
    const user = userEvent.setup()
    const onToggle = vi.fn()
    const props = { categories, onSubmit: vi.fn(), onCreateCategory: vi.fn(), onDeleteCategory: vi.fn() }
    function Panel() {
      const [open, setOpen] = useState(true)
      return <CreateTodoPanel {...props} isOpen={open} onToggle={() => {
        onToggle()
        setOpen(value => !value)
      }} />
    }
    render(<Panel />)
    await user.keyboard("Fix")
    expect(screen.getByPlaceholderText("What needs to be done?")).toHaveFocus()
    expect(screen.getByPlaceholderText("What needs to be done?")).toHaveValue("Fix")

    await act(async () => { await user.keyboard("{Escape}") })
    expect(onToggle).toHaveBeenCalledOnce()
    // The collapsed body is inert; focus must not fall to <body>.
    expect(screen.getByRole("button", { name: "Open create task panel" })).toHaveFocus()
  })

  it("renders collapsed state and opens through the primary action", async () => {
    const user = userEvent.setup()
    const onToggle = vi.fn()

    render(
      <CreateTodoPanel
        isOpen={false}
        onToggle={onToggle}
        categories={categories}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    expect(screen.getByText("New task")).toBeInTheDocument()
    // No key advertised here: `C` belongs to quick capture, which is a different
    // surface with a different contract.
    expect(screen.getByText(/Date, category, audience/i)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Open create task panel" }))
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it("validates title, submits normalized payload, and resets form", async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const onToggle = vi.fn()

    render(
      <CreateTodoPanel
        isOpen
        onToggle={onToggle}
        categories={categories}
        onSubmit={onSubmit}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true })
    expect(screen.getByText("Title is required")).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "  Ship test suite  " },
    })
    fireEvent.change(screen.getByPlaceholderText("Add details — optional."), {
      target: { value: "  Regression coverage  " },
    })
    // Due date lives behind the selector plate — open its popover, then pick "Today"
    // via the calendar quick-pick and assert against the same ISO the component derives.
    // "Today" is the viewer's own day (lib/calendar-date): between local midnight and the zone's
    // UTC offset the UTC date is still yesterday, and the expectation used to fail then.
    const todayDueIso = new Date(localDay()).toISOString()
    fireEvent.click(screen.getByRole("button", { name: "Due date" }))
    fireEvent.click(await screen.findByRole("button", { name: "Today" }))
    // Priority plate → popover option
    fireEvent.click(screen.getByRole("button", { name: "Priority" }))
    fireEvent.click(await screen.findByRole("button", { name: "Priority High" }))
    expect(screen.queryByText("Visible to all friends")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Private task" }))
    await user.click(await screen.findByText("All friends"))

    fireEvent.click(screen.getByRole("button", { name: "Create task" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
    expect(onSubmit).toHaveBeenCalledWith({
      userId: null,
      title: "Ship test suite",
      description: "Regression coverage",
      categoryId: null,
      dueDate: todayDueIso,
      dueDateStart: null,
      priority: 4,
      isPublic: true,
      sharedWithUserIds: [],
      requiredWorkers: null,
    })
    await waitFor(() => expect(screen.getByPlaceholderText("What needs to be done?")).toHaveValue(""))
    // Heavier headroom: this flow drives many userEvent interactions plus the animation-rich
    // range calendar, which tips past the 5s default under v8 coverage instrumentation.
  }, 15000)

  it("shows task text counters and red warning state near input limits", () => {
    render(
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={categories}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    expect(screen.getByText("0/200")).toBeInTheDocument()
    expect(screen.getByText("0/2000")).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "x".repeat(160) },
    })
    fireEvent.change(screen.getByPlaceholderText("Add details — optional."), {
      target: { value: "x".repeat(1600) },
    })

    expect(screen.getByText("160/200")).toHaveClass("text-alert")
    expect(screen.getByText("1600/2000")).toHaveClass("text-alert")
  })

  it("closes on Escape while expanded and not creating", async () => {
    const user = userEvent.setup()
    const onToggle = vi.fn()

    render(
      <CreateTodoPanel
        isOpen
        onToggle={onToggle}
        categories={categories}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    await user.keyboard("{Escape}")
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it("closes from the expanded morphing action button", async () => {
    const user = userEvent.setup()
    const onToggle = vi.fn()

    render(
      <CreateTodoPanel
        isOpen
        onToggle={onToggle}
        categories={categories}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    await user.click(screen.getByRole("button", { name: "Close create task panel" }))
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it("returns to the collapsed create action after Escape", async () => {
    const user = userEvent.setup()

    function ControlledPanel() {
      const [open, setOpen] = useState(true)
      return (
        <CreateTodoPanel
          isOpen={open}
          onToggle={() => setOpen(prev => !prev)}
          categories={categories}
          onSubmit={vi.fn()}
          onCreateCategory={vi.fn()}
          onDeleteCategory={vi.fn()}
        />
      )
    }

    render(<ControlledPanel />)

    expect(screen.getByPlaceholderText("What needs to be done?")).toBeInTheDocument()

    await user.keyboard("{Escape}")

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open create task panel" })).toHaveAttribute("aria-expanded", "false")
    })
  })

  it("keeps task creation working when inline category creation fails", async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const onCreateCategory = vi.fn()
    vi.mocked(api.post).mockRejectedValue(new Error("category service unavailable"))

    render(
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={categories}
        onSubmit={onSubmit}
        onCreateCategory={onCreateCategory}
        onDeleteCategory={vi.fn()}
      />,
    )

    // Category creation now happens inside the selector popover: a failure surfaces
    // there and never blocks creating the task itself (which proceeds category-less).
    fireEvent.click(screen.getByRole("button", { name: "Category" }))
    await user.click(await screen.findByText("Create new category"))
    fireEvent.change(screen.getByRole("textbox", { name: "Category name" }), { target: { value: "Inbox" } })
    await user.click(screen.getByRole("button", { name: "Create" }))
    // The form keeps the draft and says so in its own words, never the transport's.
    expect(await screen.findByText("Couldn't create the category. Try again.")).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Category name" })).toHaveValue("Inbox")
    expect(onCreateCategory).not.toHaveBeenCalled()

    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "Fallback category task" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create task" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
    expect(onSubmit.mock.calls[0][0].categoryId).toBeNull()
  })

  it("creates a category inline, deletes an existing category option, and submits with the new category", async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const onCreateCategory = vi.fn().mockResolvedValue(undefined)
    const onDeleteCategory = vi.fn().mockResolvedValue(undefined)
    vi.mocked(api.post).mockResolvedValueOnce({
      data: {
        success: true,
        data: { id: "cat-new", name: "Inbox", color: "#262626", icon: "Briefcase" },
      },
    })

    render(
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={categories}
        onSubmit={onSubmit}
        onCreateCategory={onCreateCategory}
        onDeleteCategory={onDeleteCategory}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "Category" }))
    // Delete an existing option straight from the popover list
    await user.click(await screen.findByRole("button", { name: "Delete Work" }))
    expect(onDeleteCategory).toHaveBeenCalledWith("cat-1")

    await user.click(screen.getByText("Create new category"))
    fireEvent.change(screen.getByRole("textbox", { name: "Category name" }), { target: { value: "Inbox" } })
    await user.click(screen.getByRole("button", { name: "Create" }))

    // The popover creates the category at once on the first swatch, with no icon picked (Folder)
    await waitFor(() => expect(onCreateCategory).toHaveBeenCalledOnce())
    expect(api.post).toHaveBeenCalledWith("/categories/api/v1/categories", {
      name: "Inbox",
      color: "#262626",
      icon: null,
      displayOrder: 0,
    })

    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "Task with new category" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create task" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      title: "Task with new category",
      categoryId: "cat-new",
    })
  })

  it("shows a create failure message when task submission rejects", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("todo service unavailable"))

    render(
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={categories}
        onSubmit={onSubmit}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "Failing task" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create task" }))

    expect(await screen.findByText("Failed to create task. Please try again.")).toBeInTheDocument()
  })

  it("auto-selects All friends for the only friend, and lets the task go back to private", async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)

    render(
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={categories}
        onSubmit={onSubmit}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    // Picking the sole current friend on the map covers the whole audience.
    await user.click(screen.getByRole("button", { name: "Private task" }))
    await user.click(await screen.findByRole("button", { name: "Share with Ada Lovelace" }))
    expect(screen.getByRole("button", { name: "Shared with all friends" })).toBeInTheDocument()

    // Letting the only friend out of All friends leaves nobody: private again.
    await user.click(screen.getByRole("button", { name: "Share with Ada Lovelace" }))
    expect(screen.getByRole("button", { name: "Private task" })).toBeInTheDocument()

    // All friends straight from the map, then back to a private task with Only you.
    await user.click(screen.getByRole("button", { name: "All friends" }))
    expect(screen.getByRole("button", { name: "Shared with all friends" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Only you" }))
    expect(screen.getByRole("button", { name: "Private task" })).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "Pair task" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create task" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      isPublic: false,
      sharedWithUserIds: [],
      requiredWorkers: null,
    })
  })

  it("selects an existing category, clears it, and clears a picked due date", async () => {
    const user = userEvent.setup()

    render(
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={categories}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    // Category: pick "Work" from the popover, plate shows it, then clear
    fireEvent.click(screen.getByRole("button", { name: "Category" }))
    await user.click(await screen.findByText("Work"))
    // The plate crossfades: the outgoing value stays mounted for the exit
    // animation, so assert on the settled state rather than the next tick.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Category" })).toHaveTextContent("Work"),
    { timeout: CROSSFADE_WAIT })
    await user.click(screen.getByRole("button", { name: "Clear category" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Category" })).toHaveTextContent("None"),
    { timeout: CROSSFADE_WAIT })

    // Due date: pick "Today", plate leaves the "No date" placeholder, then clear via keyboard
    fireEvent.click(screen.getByRole("button", { name: "Due date" }))
    fireEvent.click(await screen.findByRole("button", { name: "Today" }))
    // The old value crossfades out — wait for the exiting "No date" span to unmount
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Due date" })).not.toHaveTextContent("No date"),
    { timeout: CROSSFADE_WAIT })
    /*
     * Focus it and press Enter, rather than dispatching a bare `keydown`.
     *
     * The clear control used to be a `role="button"` span nested inside the plate's
     * own `<button>`, carrying a hand-written key handler because a span has none —
     * and nesting one control inside another means the inner one is not in the
     * accessibility tree at all. It is a real sibling `<button>` now, so Enter
     * reaches it the way the platform delivers it. A raw `fireEvent.keyDown` would
     * pass against the old span and against nothing a browser actually does.
     */
    const clear = screen.getByRole("button", { name: "Clear due date" })
    clear.focus()
    await userEvent.keyboard("{Enter}")
    expect(screen.getByRole("button", { name: "Due date" })).toHaveTextContent("No date")
  })

  it.each(["failed", "changed"])("keeps the selection after a %s category deletion", async outcome => {
    const user = userEvent.setup()
    let finish!: () => void
    const submit = vi.fn().mockResolvedValue(undefined)
    const pending = new Promise<void>((resolve, reject) => {
      finish = () => outcome === "failed" ? reject(new Error("offline")) : resolve()
    })
    render(
      <CreateTodoPanel isOpen onToggle={vi.fn()} categories={categories}
        onSubmit={submit} onCreateCategory={vi.fn()} onDeleteCategory={() => pending} />,
    )
    const trigger = screen.getByRole("button", { name: "Category" })
    await user.click(trigger)
    await user.click(await screen.findByText("Work"))
    await user.click(trigger)
    await user.click(await screen.findByRole("button", { name: "Delete Work" }))
    if (outcome === "changed") await user.click(await screen.findByText("Home"))
    await act(async () => finish())
    if (outcome === "failed") {
      expect(await screen.findByText("Couldn't delete category. Please try again.")).toBeInTheDocument()
    }
    expect(trigger).toHaveTextContent(outcome === "failed" ? "Work" : "Home")
    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), { target: { value: "Try again" } })
    await user.click(screen.getByRole("button", { name: "Create task" }))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ categoryId: outcome === "failed" ? "cat-1" : "cat-2" }))
  })

  it("clears the selected category when it is deleted from the popover list", async () => {
    const user = userEvent.setup()
    const onDeleteCategory = vi.fn().mockResolvedValue(undefined)

    render(
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={categories}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={onDeleteCategory}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "Category" }))
    await user.click(await screen.findByText("Work"))
    expect(screen.getByRole("button", { name: "Category" })).toHaveTextContent("Work")

    fireEvent.click(screen.getByRole("button", { name: "Category" }))
    await user.click(await screen.findByRole("button", { name: "Delete Work" }))

    expect(onDeleteCategory).toHaveBeenCalledWith("cat-1")
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Category" })).toHaveTextContent("None"),
    )
  })

  it("Escape closes an open selector popover first and the panel only on the next press", async () => {
    const user = userEvent.setup()
    const onToggle = vi.fn()

    render(
      <CreateTodoPanel
        isOpen
        onToggle={onToggle}
        categories={categories}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "Priority" }))
    expect(await screen.findByRole("button", { name: "Priority High" })).toBeInTheDocument()

    await user.keyboard("{Escape}")
    expect(onToggle).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Priority High" })).not.toBeInTheDocument(),
    )

    await user.keyboard("{Escape}")
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it("updates the priority plate value from the popover", async () => {
    render(
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={categories}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    expect(screen.getByRole("button", { name: "Priority" })).toHaveTextContent("Medium")
    fireEvent.click(screen.getByRole("button", { name: "Priority" }))
    fireEvent.click(await screen.findByRole("button", { name: "Priority Urgent" }))
    expect(screen.getByRole("button", { name: "Priority" })).toHaveTextContent("Urgent")
  })
})

describe("EditTodoModal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.post).mockReset()
    resetAuthState()
  })

  it("autosaves owner edits with a normalized payload and exposes no Save/Cancel buttons", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()

    render(
      <EditTodoModal
        todo={baseTodo({ priority: "4", dueDate: "2026-05-01T00:00:00.000Z" })}
        categories={categories}
        onClose={onClose}
        onSave={onSave}
        onSaveViewerPreference={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    // Quick-save UX: every change autosaves, so there is no manual Save/Cancel (and the footer
    // status panel was removed — the modal closes via the header ✕ or Escape).
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    expect(screen.queryByText("Changes save automatically")).toBeNull()

    // Title is an <h1>; click it to enter edit mode, then change the textarea value
    await user.click(screen.getByRole("button", { name: "Edit task title" }))
    // Title textarea has no placeholder; compose textarea does — first textbox is the title
    const titleTextarea = screen.getAllByRole("textbox")[0]
    fireEvent.change(titleTextarea, { target: { value: "Updated task" } })
    fireEvent.blur(titleTextarea)

    // No button click — the change autosaves on its own (debounced)
    await waitFor(() => expect(onSave).toHaveBeenCalled(), { timeout: 2000 })
    expect(onSave).toHaveBeenLastCalledWith({
      title: "Updated task",
      description: "Cover every important branch with focused behavior tests.",
      priority: 4,
      dueDate: new Date("2026-05-01").toISOString(),
      dueDateStart: null,
      clearDueDate: false,
      categoryId: "cat-1",
      // The original circle and capacity may have changed on another device.
      // A rename must leave the entire audience untouched.
    })

    // Autosave keeps the modal open; closing is a separate, explicit action
    expect(onClose).not.toHaveBeenCalled()
    await user.keyboard("{Escape}")
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("lets the only friend out of an all-friends task, which then saves as private", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(
      <EditTodoModal
        todo={baseTodo({ isPublic: true, sharedWithUserIds: ["friend-1"] })}
        categories={categories}
        onClose={vi.fn()}
        onSave={onSave}
        onSaveViewerPreference={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )
    // The token says what the save will write: all friends, never "public".
    await user.click(screen.getByRole("button", { name: /all friends/i }))
    // Ada belongs to the saved audience. Pressing her lets her out.
    await user.click(await screen.findByRole("button", { name: "Share with Ada Lovelace" }))
    await waitFor(() => expect(onSave).toHaveBeenCalled(), { timeout: 2000 })
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isPublic: false,
        sharedWithUserIds: [],
        requiredWorkers: null,
        clearRequiredWorkers: true,
      }),
    )
  })

  it("autosaves only a shared viewer's private category preference", async () => {
    resetAuthState("friend-1")
    const user = userEvent.setup()
    const onSave = vi.fn()
    const onSaveViewerPreference = vi.fn().mockResolvedValue(undefined)

    render(
      <EditTodoModal
        todo={baseTodo({ isPublic: true, sharedWithUserIds: ["friend-1"] })}
        categories={categories}
        onClose={vi.fn()}
        onSave={onSave}
        onSaveViewerPreference={onSaveViewerPreference}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    // Non-owner sees title as a heading (not an editable input)
    expect(screen.getByRole("heading", { level: 1, name: "Write coverage tests" })).toBeInTheDocument()

    // Changing the viewer's own category autosaves a viewer preference — never the task
    await user.click(screen.getByRole("button", { name: "Work" }))
    await user.click(await screen.findByRole("button", { name: "Home" }))

    await waitFor(() => expect(onSaveViewerPreference).toHaveBeenCalled(), { timeout: 2000 })
    expect(onSaveViewerPreference).toHaveBeenLastCalledWith({ viewerCategoryId: "cat-2" })
    expect(onSave).not.toHaveBeenCalled()
  })

  it("is view-only and autosaves nothing when a non-owner cannot edit", async () => {
    resetAuthState("stranger-1")
    const onSave = vi.fn()
    const onSaveViewerPreference = vi.fn()
    const { unmount } = render(
      <EditTodoModal
        todo={baseTodo({ isPublic: false, sharedWithUserIds: [] })}
        categories={categories}
        onClose={vi.fn()}
        onSave={onSave}
        onSaveViewerPreference={onSaveViewerPreference}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    // A stranger sees the title as a read-only heading (no editable textbox) and the footer
    // status panel is gone, so the only signal is that nothing is editable / persisted.
    expect(await screen.findByRole("heading", { level: 1, name: "Write coverage tests" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    // Closing flushes any queued autosave. Neither channel may write for this viewer.
    unmount()
    expect(onSave).not.toHaveBeenCalled()
    expect(onSaveViewerPreference).not.toHaveBeenCalled()
  })

  it.each([
    ["Medium", 3],
    ["Unknown", undefined],
  ] as const)("autosaves a new inline category without rewriting %s priority", async (priority, expectedPriority) => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onCreateCategory = vi.fn().mockResolvedValue(undefined)
    vi.mocked(api.post).mockResolvedValueOnce({
      data: {
        success: true,
        data: { id: "cat-new", name: "Planning", color: "#654321", icon: null },
      },
    })

    render(
      <EditTodoModal
        todo={baseTodo({
          priority,
          dueDate: null,
          categoryId: null,
          description: "",
          isPublic: false,
          sharedWithUserIds: [],
        })}
        categories={categories}
        onClose={vi.fn()}
        onSave={onSave}
        onSaveViewerPreference={vi.fn()}
        onCreateCategory={onCreateCategory}
        onDeleteCategory={vi.fn()}
      />,
    )

    // Open the category popover via the category token
    await user.click(screen.getByRole("button", { name: "No category" }))
    // Navigate into the create form
    await user.click(await screen.findByText("Create new category"))
    // Fill in the name, then a custom colour from the wheel the custom swatch folds out
    fireEvent.change(screen.getByRole("textbox", { name: "Category name" }), { target: { value: "Planning" } })
    await user.click(screen.getByRole("radio", { name: "Custom colour" }))
    expect(screen.getByRole("radio", { name: "Custom colour" })).toHaveAttribute("aria-expanded", "true")
    fireEvent.change(screen.getByRole("textbox", { name: "Hex colour" }), {
      target: { value: "654321" },
    })
    // Submit category creation inside the popover
    await user.click(screen.getByRole("button", { name: "Create" }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/categories/api/v1/categories", {
      name: "Planning",
      color: "#654321",
      icon: null,
      displayOrder: 0,
    }))
    expect(onCreateCategory).toHaveBeenCalledOnce()

    // Selecting the freshly created category autosaves the owner payload — no Save click
    await waitFor(() => expect(onSave).toHaveBeenCalled(), { timeout: 2000 })
    expect(onSave).toHaveBeenLastCalledWith({
      title: "Write coverage tests",
      description: null,
      priority: expectedPriority,
      dueDate: null,
      dueDateStart: null,
      clearDueDate: true,
      categoryId: "cat-new",
    })
    const sent = JSON.parse(JSON.stringify(onSave.mock.lastCall?.[0]))
    expect(sent).not.toHaveProperty("sharedWithUserIds")
    expect(sent).not.toHaveProperty("isPublic")
    expect(sent.categoryId).toBe("cat-new")
    if (expectedPriority === undefined) expect(sent).not.toHaveProperty("priority")
    else expect(sent.priority).toBe(expectedPriority)
  })
})


describe("EditTodoModal — opened into title editing", () => {
  beforeEach(() => {
    const previous = useAuthStore.getState()
    resetAuthState()
    return () => {
      cleanup()
      vi.useRealTimers()
      useAuthStore.setState(previous, true)
    }
  })

  async function settleFocus() {
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    })
  }

  /**
   * The keyboard map prints "Edit it in place" beside `E`. For a while `E` opened
   * exactly what `Enter` opened, which is the same defect that was fixed for `C`:
   * a printed key doing something other than what it says teaches the wrong
   * binding, and the user only finds out from a surface that disagrees.
   */
  const open = (props: Partial<Parameters<typeof EditTodoModal>[0]> = {}) =>
    render(
      <EditTodoModal
        todo={baseTodo()}
        categories={categories}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onSaveViewerPreference={vi.fn()}
        onCreateCategory={vi.fn()}
        {...props}
      />,
    )

  it("ignores the request for a viewer who cannot rename it", async () => {
    resetAuthState("someone-else")
    open({ openInTitleEdit: true })
    await settleFocus()
    expect(screen.getByRole("button", { name: "Open page" })).toHaveFocus()
    expect(screen.queryByDisplayValue("Write coverage tests")).toBeNull()
  })

  it("puts the caret in the title when asked", async () => {
    const user = userEvent.setup()
    render(<button>Open task</button>)
    const trigger = screen.getByRole("button", { name: "Open task" })
    trigger.focus()
    const { unmount } = open({ openInTitleEdit: true })
    await settleFocus()
    const field = screen.getByDisplayValue<HTMLTextAreaElement>("Write coverage tests")
    expect(field.tagName).toBe("TEXTAREA")
    expect(field).toBeInTheDocument()
    expect(field).toHaveFocus()
    expect(field.selectionStart).toBe(field.value.length)
    expect(field.selectionEnd).toBe(field.value.length)
    await user.keyboard("!")
    expect(field).toHaveValue("Write coverage tests!")
    unmount()
    expect(trigger).toHaveFocus()
  })

  it("opens read-only by default, the way a click does", async () => {
    open()
    await settleFocus()
    expect(screen.queryByDisplayValue("Write coverage tests")).toBeNull()
    expect(screen.getByRole("heading", { name: "Write coverage tests" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Open page" })).toHaveFocus()
  })

  it("keeps an explicit focus choice made before the first frame", async () => {
    open()
    const close = screen.getByRole("button", { name: "Close task" })
    close.focus()
    await settleFocus()
    expect(close).toHaveFocus()
  })

  it.each(["Enter", "Escape"])("keeps the title draft during IME %s until a normal key", async (key) => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()
    open({ onSave, onClose })
    await settleFocus()
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    fireEvent.click(screen.getByRole("button", { name: "Edit task title" }))
    const field = screen.getByDisplayValue("Write coverage tests")
    fireEvent.compositionStart(field)
    fireEvent.change(field, { target: { value: "新しい題名" } })
    expect(fireEvent.keyDown(field, { key, isComposing: true })).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(720) })
    expect(field).toHaveFocus()
    expect(field).toHaveValue("新しい題名")
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.compositionEnd(field)
    expect(fireEvent.keyDown(field, { key: "Enter", shiftKey: true })).toBe(true)
    expect(field).toHaveFocus()
    fireEvent.keyDown(field, { key })
    await act(async () => { await vi.advanceTimersByTimeAsync(720) })
    expect(field).not.toBeInTheDocument()
    expect(screen.getByRole("heading", {
      name: key === "Enter" ? "新しい題名" : "Write coverage tests",
    })).toBeInTheDocument()
    if (key === "Enter") {
      expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "新しい題名" }))
    } else {
      expect(onSave).not.toHaveBeenCalled()
    }
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: "Escape" })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("leaves a claimed Escape and IME cancellation to the focused control", async () => {
    const onClose = vi.fn()
    open({ onClose })
    await settleFocus()
    const button = screen.getByRole("button", { name: "Open page" })
    fireEvent.keyDown(button, { key: "Escape", isComposing: true })
    expect(onClose).not.toHaveBeenCalled()
    button.addEventListener("keydown", (event) => event.preventDefault(), { once: true })
    fireEvent.keyDown(button, { key: "Escape" })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(button, { key: "Escape" })
    expect(onClose).toHaveBeenCalledOnce()
  })
})
