import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TodoCard } from "@/components/todos/todo-card"
import { useAuthStore } from "@/store/auth"
import { useNotificationStore } from "@/store/notifications"
import { TodoPriority, TodoStatus, type Todo } from "@/types/todo"

const hidden: Todo = {
  id: "hidden-card",
  userId: "owner",
  title: "Adaptive layout",
  status: TodoStatus.Pending,
  priority: TodoPriority.High,
  isPublic: false,
  isCompleted: false,
  hidden: true,
  tags: [],
  createdAt: "2026-10-07T00:00:00Z",
  categoryName: "Home",
}

function renderCard(props: Partial<Parameters<typeof TodoCard>[0]> = {}) {
  const onRevealIntent = vi.fn()
  const onToggleHidden = vi.fn(async () => {})
  const view = render(
    <TodoCard
      todo={hidden}
      onComplete={vi.fn()}
      onDelete={vi.fn()}
      onEdit={vi.fn()}
      onToggleHidden={onToggleHidden}
      onRevealIntent={onRevealIntent}
      {...props}
    />,
  )
  const root = view.container.querySelector("[data-task-card]")!.parentElement as HTMLElement
  return { ...view, root, onRevealIntent, onToggleHidden }
}

describe("TodoCard — about to be opened", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useAuthStore.setState({ user: { userId: "owner", email: "owner@example.test" } } as never)
    useNotificationStore.setState({ items: [], perTask: {}, totalUnread: 0, listLoaded: false, seen: new Set() })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("says so once the pointer has rested on a hidden card, not as it sweeps past", () => {
    const { root, onRevealIntent } = renderCard()
    fireEvent.pointerEnter(root)
    act(() => vi.advanceTimersByTime(40))
    fireEvent.pointerLeave(root)
    act(() => vi.advanceTimersByTime(200))
    expect(onRevealIntent).not.toHaveBeenCalled()

    fireEvent.pointerEnter(root)
    act(() => vi.advanceTimersByTime(120))
    expect(onRevealIntent).toHaveBeenCalledTimes(1)
  })

  it("says so at once on a press or on focus", () => {
    const { root, onRevealIntent } = renderCard()
    fireEvent.pointerDown(root)
    expect(onRevealIntent).toHaveBeenCalledTimes(1)
    fireEvent.focus(screen.getByRole("button", { name: "Expand task card" }))
    expect(onRevealIntent).toHaveBeenCalledTimes(2)
  })

  it("keeps the list's own focus handling", () => {
    const onFocus = vi.fn()
    const rowProps = { ref: vi.fn(), onFocus, tabIndex: 0 as const, "data-active": undefined, "aria-current": undefined }
    const { root } = renderCard({ rowProps } as never)
    fireEvent.focus(root)
    expect(onFocus).toHaveBeenCalledTimes(1)
  })

  it("says nothing for an open card", () => {
    const { root, onRevealIntent } = renderCard({ todo: { ...hidden, hidden: false } })
    fireEvent.pointerEnter(root)
    act(() => vi.advanceTimersByTime(200))
    fireEvent.pointerDown(root)
    expect(onRevealIntent).not.toHaveBeenCalled()
  })

  it("forgets a pending rest when it unmounts", () => {
    const { root, onRevealIntent, unmount } = renderCard()
    fireEvent.pointerEnter(root)
    unmount()
    act(() => vi.advanceTimersByTime(200))
    expect(onRevealIntent).not.toHaveBeenCalled()
  })

  it("comes back from pending though the task's copy has not changed", async () => {
    // A friend's task hidden on the dashboard: the page's write ends with no new copy of the
    // task, so the memo must still let the end of pending through.
    const onToggleHidden = vi.fn(async () => {})
    const props = { todo: hidden, onComplete: vi.fn(), onDelete: vi.fn(), onEdit: vi.fn(), onToggleHidden }
    const { rerender } = render(<TodoCard {...props} visibilityPending />)
    expect(screen.getByRole("button", { name: "Expand task card" })).toHaveAttribute("aria-busy", "true")
    rerender(<TodoCard {...props} visibilityPending={false} />)
    const expand = screen.getByRole("button", { name: "Expand task card" })
    expect(expand).toHaveAttribute("aria-busy", "false")
    await act(async () => { fireEvent.click(expand) })
    expect(onToggleHidden).toHaveBeenCalledTimes(1)
    expect(expand).toHaveAttribute("aria-busy", "false")
  })

  it("returns focus to the existing toggle when reversing a fold before exit ends", async () => {
    const card = (collapsed: boolean) => (
      <TodoCard todo={{ ...hidden, hidden: collapsed }} onComplete={vi.fn()} onDelete={vi.fn()}
        onEdit={vi.fn()} onToggleHidden={vi.fn(async () => {})} />
    )
    const view = render(card(false))
    const collapse = screen.getByRole("button", { name: "Collapse task card" })
    act(() => collapse.focus())
    await act(async () => { fireEvent.click(collapse) })
    view.rerender(card(true))
    const expand = screen.getByRole("button", { name: "Expand task card" })
    expect(expand).toHaveFocus()
    await act(async () => { fireEvent.click(expand) })
    view.rerender(card(false))
    expect(screen.getByRole("button", { name: "Collapse task card" })).toHaveFocus()
  })

  it.each([false, true])("returns focus on hide rollback unless it moved to a draft (%s)", async moved => {
    const request = Promise.withResolvers<void>()
    const onToggleHidden = vi.fn(() => request.promise)
    const card = (collapsed: boolean) => (
      <>
        <TodoCard todo={{ ...hidden, hidden: collapsed }} onComplete={vi.fn()} onDelete={vi.fn()}
          onEdit={vi.fn()} onToggleHidden={onToggleHidden} />
        <input aria-label="Draft" />
      </>
    )
    const { rerender } = render(card(false))
    const collapse = screen.getByRole("button", { name: "Collapse task card" })
    act(() => collapse.focus())
    fireEvent.click(collapse)
    rerender(card(true))
    const expand = screen.getByRole("button", { name: "Expand task card" })
    expect(expand).toHaveFocus()
    expect(expand).toHaveAttribute("aria-busy", "true")
    fireEvent.click(expand)
    expect(onToggleHidden).toHaveBeenCalledOnce()
    const draft = screen.getByRole("textbox", { name: "Draft" })
    if (moved) act(() => draft.focus())
    // The visibility hook handles the error and restores the previous row.
    rerender(card(false))
    await act(async () => request.resolve())
    const restored = screen.getByRole("button", { name: "Collapse task card" })
    expect(restored).toHaveAttribute("aria-busy", "false")
    expect(moved ? draft : restored).toHaveFocus()
  })

  it("does not steal focus from a draft when a slow reveal finishes", async () => {
    const request = Promise.withResolvers<void>()
    const onToggleHidden = vi.fn(() => request.promise)
    const card = (collapsed: boolean) => (
      <>
        <TodoCard todo={{ ...hidden, hidden: collapsed }} onComplete={vi.fn()} onDelete={vi.fn()}
          onEdit={vi.fn()} onToggleHidden={onToggleHidden} />
        <input aria-label="Draft" />
      </>
    )
    const { rerender } = render(card(true))
    const toggle = screen.getByRole("button", { name: "Expand task card" })
    act(() => toggle.focus())
    fireEvent.click(toggle)
    expect(onToggleHidden).toHaveBeenCalledOnce()
    const draft = screen.getByRole("textbox", { name: "Draft" })
    act(() => draft.focus())
    await act(async () => request.resolve())
    rerender(card(false))
    await act(() => vi.advanceTimersByTimeAsync(50))
    expect(screen.getByRole("button", { name: "Collapse task card" })).toHaveAttribute("aria-expanded", "true")
    expect(draft).toHaveFocus()
  })

  it.each([false, true])("hands grid focus to the next toggle unless the user moved on (%s)", async moved => {
    render(
      <div data-masonry-card="">
        <TodoCard todo={{ ...hidden, hidden: false }} onComplete={vi.fn()} onDelete={vi.fn()}
          onEdit={vi.fn()} onToggleHidden={vi.fn(async () => {})} />
        <input aria-label="Draft" />
      </div>,
    )
    const collapse = screen.getByRole("button", { name: "Collapse task card" })
    const draft = screen.getByRole("textbox", { name: "Draft" })
    act(() => collapse.focus())
    fireEvent.click(collapse)
    if (moved) act(() => draft.focus())
    await act(() => vi.advanceTimersByTimeAsync(32))
    expect(moved ? draft : screen.getByRole("button", { name: "Expand task card" })).toHaveFocus()
  })

  it("shows a page-side opening as pending and refuses another press meanwhile", () => {
    const { onToggleHidden } = renderCard({ visibilityPending: true })
    const expand = screen.getByRole("button", { name: "Expand task card" })
    expect(expand).toHaveAttribute("aria-busy", "true")
    fireEvent.click(expand)
    expect(onToggleHidden).not.toHaveBeenCalled()
  })
})
