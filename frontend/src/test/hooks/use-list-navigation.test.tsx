import { startTransition, useState, type ReactNode } from "react"
import { act, render, renderHook, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  useListNavigation,
  type ListNavigation,
  type ListNavigationOptions,
} from "@/hooks/use-list-navigation"
import { KEY_ECHO_EVENT } from "@/lib/key-echo"
import { registerPriorityTarget, resetPriorityKeysForTests } from "@/lib/priority-keys"

const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView")
const originalElementFromPoint = Object.getOwnPropertyDescriptor(document, "elementFromPoint")
const pointerCards = new Set<HTMLElement>()

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({
    matches: false,
    media: "",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
  // jsdom has no layout, so it has no scrollIntoView; the cursor effect calls it
  // on every move and would throw on the first `j` without this.
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: vi.fn() })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalScrollIntoView) Object.defineProperty(Element.prototype, "scrollIntoView", originalScrollIntoView)
  else Reflect.deleteProperty(Element.prototype, "scrollIntoView")
  if (originalElementFromPoint) Object.defineProperty(document, "elementFromPoint", originalElementFromPoint)
  else Reflect.deleteProperty(document, "elementFromPoint")
  for (const card of pointerCards) card.remove()
  pointerCards.clear()
})

// ─── Harness ────────────────────────────────────────────────────────────────

/**
 * Real rows, not a bare `renderHook`: `getRowProps` hands out a callback ref and
 * a roving tabindex, and neither is honestly covered unless React actually
 * attaches them to nodes.
 */
type NavBox = { current: ListNavigation | null }

function Harness({ navBox, extras, ...options }: ListNavigationOptions & { navBox: NavBox; extras?: ReactNode }) {
  const nav = useListNavigation(options)
  navBox.current = nav
  return (
    <>
      {extras}
      <ul aria-label="rows">
        {options.ids.map((id) => (
          <li key={id} data-testid="row" {...nav.getRowProps(id)}>
            {id}
          </li>
        ))}
      </ul>
    </>
  )
}

function renderList(options: ListNavigationOptions, extras?: ReactNode) {
  const navBox: NavBox = { current: null }
  const view = render(<Harness navBox={navBox} extras={extras} {...options} />)
  const nav = (): ListNavigation => {
    if (!navBox.current) throw new Error("harness never rendered")
    return navBox.current
  }
  const update = (next: ListNavigationOptions) =>
    view.rerender(<Harness navBox={navBox} extras={extras} {...next} />)
  return { nav, update, rows: () => screen.getAllByTestId("row") }
}

/**
 * A real event, dispatched by hand, for the assertions userEvent cannot make:
 * whether the hook called `preventDefault`, and what happened at a Date.now the
 * test chose.
 */
function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = window): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

const IDS = ["a", "b", "c"]

// ─── Moving the cursor ──────────────────────────────────────────────────────

describe("moving the cursor", () => {
  it("moves down on j and on ArrowDown", async () => {
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("j")
    expect(nav().activeId).toBe("a")
    await userEvent.keyboard("{ArrowDown}")
    expect(nav().activeId).toBe("b")
  })

  it("moves up on k and on ArrowUp", async () => {
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("G")
    await userEvent.keyboard("k")
    expect(nav().activeId).toBe("b")
    await userEvent.keyboard("{ArrowUp}")
    expect(nav().activeId).toBe("a")
  })

  it("lands the first j on the first row", async () => {
    // With no cursor yet the move has to start from the edge it came from, or the
    // list opens by jumping the reader into the middle of itself.
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("j")
    expect(nav().activeId).toBe("a")
  })

  it("lands the first k on the last row", async () => {
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("k")
    expect(nav().activeId).toBe("c")
  })

  it("clamps at the first row instead of wrapping to the last", async () => {
    // Wrapping teleports the reader to the far end of a long list and makes them
    // hunt for the cursor again.
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("j")
    await userEvent.keyboard("k")
    expect(nav().activeId).toBe("a")
  })

  it("clamps at the last row instead of wrapping to the first", async () => {
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("G")
    await userEvent.keyboard("j")
    expect(nav().activeId).toBe("c")
  })

  it("prevents the arrow keys' own scroll, which would fight the cursor's", () => {
    renderList({ ids: IDS })
    expect(press("ArrowDown").defaultPrevented).toBe(true)
    expect(press("ArrowUp").defaultPrevented).toBe(true)
  })

  it("returns both arrows to the page whenever the list is empty", () => {
    const { nav, update } = renderList({ ids: [] })
    const arrow = (key: string) => press(key, {}, document.body).defaultPrevented
    expect([arrow("ArrowDown"), arrow("ArrowUp")]).toEqual([false, false])
    update({ ids: IDS })
    expect(arrow("ArrowDown")).toBe(true)
    expect(nav().activeId).toBe("a")
    update({ ids: [] })
    expect([arrow("ArrowDown"), arrow("ArrowUp")]).toEqual([false, false])
  })

  it("does nothing at all when there are no rows to move through", async () => {
    const { nav } = renderList({ ids: [] })
    await userEvent.keyboard("jkG")
    expect(nav().activeId).toBeNull()
  })
})

// ─── Jumps ──────────────────────────────────────────────────────────────────

describe("gg and G", () => {
  it("cancels a pending g on an arrow even when the list is empty", () => {
    const { update } = renderList({ ids: [] })
    press("g")
    press("ArrowDown")
    update({ ids: IDS })
    expect(press("g").defaultPrevented).toBe(false)
  })

  it("jumps to the first row when the two g presses are close enough together", async () => {
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("G")
    expect(nav().activeId).toBe("c")
    await userEvent.keyboard("gg")
    expect(nav().activeId).toBe("a")
  })

  it("treats two g presses further apart than the chord window as two g presses", async () => {
    // Otherwise a `g` pressed and abandoned minutes ago would hijack the next one.
    const now = vi.spyOn(Date, "now")
    now.mockReturnValue(1_000)
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("G")

    press("g")
    now.mockReturnValue(1_000 + 600)
    press("g")
    expect(nav().activeId).toBe("c")
  })

  it("cancels a pending g when any other key is pressed between the two", async () => {
    // `g` then `k` then `g` is a move and a fresh half-chord, not a jump to the top.
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("G")
    await userEvent.keyboard("g")
    await userEvent.keyboard("k")
    expect(nav().activeId).toBe("b")
    await userEvent.keyboard("g")
    expect(nav().activeId).toBe("b")
  })

  it("jumps to the last row on G", async () => {
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("G")
    expect(nav().activeId).toBe("c")
  })
})

// ─── Acting on the active row ───────────────────────────────────────────────

describe("acting on the active row", () => {
  const callbacks = () => ({
    onActivate: vi.fn(),
    onToggleComplete: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onPriority: vi.fn(),
  })

  it("opens the active row on Enter", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    await userEvent.keyboard("jj{Enter}")
    expect(cb.onActivate).toHaveBeenCalledWith("b")
  })

  it("edits the active row on e", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    await userEvent.keyboard("je")
    expect(cb.onEdit).toHaveBeenCalledWith("a")
  })

  it("deletes the active row on Delete and on Backspace", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    await userEvent.keyboard("G{Delete}")
    expect(cb.onDelete).toHaveBeenCalledWith("c")
    await userEvent.keyboard("{Backspace}")
    expect(cb.onDelete).toHaveBeenCalledTimes(2)
  })

  it("prevents Backspace, which still means 'back' in some browsers", () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    press("G", { shiftKey: true })
    expect(press("Backspace").defaultPrevented).toBe(true)
  })

  it("sets a priority from 1 to 5 on the active row", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    await userEvent.keyboard("j1")
    expect(cb.onPriority).toHaveBeenCalledWith("a", 1)
    await userEvent.keyboard("5")
    expect(cb.onPriority).toHaveBeenLastCalledWith("a", 5)
  })

  it("ignores digits outside the priority range", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    await userEvent.keyboard("j06")
    expect(cb.onPriority).not.toHaveBeenCalled()
  })

  it("does not act behind a card confirmation while focus is moving into the portal", () => {
    const onToggleComplete = vi.fn()
    const { nav } = renderList({ ids: IDS, onToggleComplete })
    press("j")
    const dialog = document.createElement("div")
    dialog.setAttribute("aria-modal", "true")
    document.body.appendChild(dialog)
    try {
      press("j")
      press(" ")
      expect(nav().activeId).toBe("a")
      expect(onToggleComplete).not.toHaveBeenCalled()
      dialog.dataset.state = "closed"
      press(" ")
      expect(onToggleComplete).toHaveBeenCalledExactlyOnceWith("a")
    } finally {
      dialog.remove()
    }
  })

  it("consumes held Space without completing the same row twice or the next row", () => {
    const onToggleComplete = vi.fn()
    const { update, nav } = renderList({ ids: IDS, onToggleComplete })
    press("j")
    press(" ")
    expect(press(" ", { repeat: true }).defaultPrevented).toBe(true)
    update({ ids: ["b", "c"], onToggleComplete })
    expect(nav().activeId).toBe("b")
    expect(press(" ", { repeat: true }).defaultPrevented).toBe(true)
    expect(onToggleComplete.mock.calls).toEqual([["a"]])
    press(" ")
    expect(onToggleComplete.mock.calls).toEqual([["a"], ["b"]])
  })

  it("completes the active row on Space and swallows the page-down that Space means", () => {
    // Without preventDefault the page jumps a screenful on every completion.
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    press("j")
    const event = press(" ")
    expect(cb.onToggleComplete).toHaveBeenCalledWith("a")
    expect(event.defaultPrevented).toBe(true)
  })

  it("does nothing when there is no cursor to act on", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    await userEvent.keyboard("{Enter}e{Delete}3")
    expect(cb.onActivate).not.toHaveBeenCalled()
    expect(cb.onEdit).not.toHaveBeenCalled()
    expect(cb.onDelete).not.toHaveBeenCalled()
    expect(cb.onPriority).not.toHaveBeenCalled()
  })

  it("stands down for a key another handler has already claimed", () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    press("j")
    const event = new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true })
    event.preventDefault()
    act(() => {
      window.dispatchEvent(event)
    })
    expect(cb.onEdit).not.toHaveBeenCalled()
  })
})

// ─── Keys that belong to somebody else ──────────────────────────────────────

describe("keys typed into a text field belong to the text field", () => {
  const callbacks = () => ({
    onActivate: vi.fn(),
    onToggleComplete: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onPriority: vi.fn(),
  })

  const nothingFired = (cb: ReturnType<typeof callbacks>) => {
    expect(cb.onActivate).not.toHaveBeenCalled()
    expect(cb.onToggleComplete).not.toHaveBeenCalled()
    expect(cb.onEdit).not.toHaveBeenCalled()
    expect(cb.onDelete).not.toHaveBeenCalled()
    expect(cb.onPriority).not.toHaveBeenCalled()
  }

  it("leaves an input alone", async () => {
    // Typing "extra jam" into the composer must not edit a task, toggle three
    // others and delete one.
    const cb = callbacks()
    const { nav } = renderList({ ids: IDS, ...cb }, <input aria-label="title" />)
    await userEvent.keyboard("j")
    await userEvent.type(screen.getByLabelText("title"), "ejx 1")
    expect(screen.getByLabelText("title")).toHaveValue("ejx 1")
    nothingFired(cb)
    expect(nav().activeId).toBe("a")
  })

  it("leaves a textarea alone", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb }, <textarea aria-label="notes" />)
    await userEvent.keyboard("j")
    await userEvent.type(screen.getByLabelText("notes"), "ejx 1")
    nothingFired(cb)
  })

  it("leaves a contenteditable region alone", async () => {
    // jsdom does not implement isContentEditable, which is exactly the gap the
    // closest("[contenteditable]") fallback exists to cover.
    const cb = callbacks()
    renderList(
      { ids: IDS, ...cb },
      <div contentEditable suppressContentEditableWarning tabIndex={0} data-testid="rich" />,
    )
    await userEvent.keyboard("j")
    act(() => {
      screen.getByTestId("rich").focus()
    })
    await userEvent.keyboard("ejx 1")
    nothingFired(cb)
  })

  it("leaves Enter and Space to a focused button inside a row", async () => {
    // The row carries a checkbox and an overflow menu; one Enter on the checkbox
    // used to both complete the task and open it.
    const cb = callbacks()
    renderList({ ids: IDS, ...cb }, <button type="button">toggle</button>)
    await userEvent.keyboard("j")
    act(() => {
      screen.getByRole("button", { name: "toggle" }).focus()
    })
    await userEvent.keyboard("{Enter}")
    await userEvent.keyboard(" ")
    expect(cb.onActivate).not.toHaveBeenCalled()
    expect(cb.onToggleComplete).not.toHaveBeenCalled()
  })

  it("still answers e and Delete while a button has focus — only Enter and Space are the control's", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb }, <button type="button">toggle</button>)
    await userEvent.keyboard("j")
    act(() => {
      screen.getByRole("button", { name: "toggle" }).focus()
    })
    await userEvent.keyboard("e")
    expect(cb.onEdit).toHaveBeenCalledWith("a")
  })
})

describe("modifiers the browser owns", () => {
  it("ignores Ctrl+D rather than deleting the active row", async () => {
    const onDelete = vi.fn()
    renderList({ ids: IDS, onDelete })
    await userEvent.keyboard("j")
    press("d", { ctrlKey: true })
    press("Backspace", { ctrlKey: true })
    press("Delete", { metaKey: true })
    expect(onDelete).not.toHaveBeenCalled()
  })

  it("ignores Alt combinations", async () => {
    const onEdit = vi.fn()
    const { nav } = renderList({ ids: IDS, onEdit })
    await userEvent.keyboard("j")
    press("e", { altKey: true })
    press("j", { altKey: true })
    expect(onEdit).not.toHaveBeenCalled()
    expect(nav().activeId).toBe("a")
  })
})

// ─── enabled ────────────────────────────────────────────────────────────────

describe("enabled: false", () => {
  it("is completely inert while something else owns the keyboard", async () => {
    const onEdit = vi.fn()
    const { nav, update } = renderList({ ids: IDS, onEdit })
    await userEvent.keyboard("j")

    update({ ids: IDS, onEdit, enabled: false })
    await userEvent.keyboard("jjeG")
    expect(onEdit).not.toHaveBeenCalled()
    expect(nav().activeId).toBe("a")
  })

  it("does not swallow keys it is not listening to", () => {
    const { update } = renderList({ ids: IDS })
    update({ ids: IDS, enabled: false })
    expect(press("ArrowDown").defaultPrevented).toBe(false)
  })

  it("returns the user to the row they left when it is enabled again", async () => {
    // Closing a dialog should not also cost you the place you were reading.
    const { nav, update } = renderList({ ids: IDS })
    await userEvent.keyboard("jj")
    expect(nav().activeId).toBe("b")

    update({ ids: IDS, enabled: false })
    update({ ids: IDS, enabled: true })
    expect(nav().activeId).toBe("b")

    await userEvent.keyboard("j")
    expect(nav().activeId).toBe("c")
  })

  it("does not let a g left pending across a disabled spell complete a chord", async () => {
    const { nav, update } = renderList({ ids: IDS })
    await userEvent.keyboard("G")
    await userEvent.keyboard("g")

    update({ ids: IDS, enabled: false })
    update({ ids: IDS, enabled: true })
    await userEvent.keyboard("g")
    expect(nav().activeId).toBe("c")
  })
})

// ─── The list changing under the cursor ─────────────────────────────────────

describe("the id list changing under the cursor", () => {
  it("moves the cursor to the nearest surviving row when its own row is removed", async () => {
    // Losing your place entirely is what makes keyboard navigation feel broken.
    const { nav, update } = renderList({ ids: IDS })
    await userEvent.keyboard("G")
    expect(nav().activeId).toBe("c")

    update({ ids: ["a", "b"] })
    expect(nav().activeId).toBe("b")
  })

  it("lets a deferred reorder settle when its confirmation arrives in the same turn", async () => {
    let renders = 0
    const { result } = renderHook(() => {
      if (++renders > 12) throw new Error("Unchanged selection keeps interrupting the reorder")
      const [rows, setRows] = useState(["a", "b"])
      const nav = useListNavigation({ ids: rows })
      return { rows, setRows, nav }
    })
    await act(async () => {
      startTransition(() => result.current.setRows(prev => [...prev].reverse()))
      result.current.setRows(prev => [...prev])
    })
    expect(result.current.rows).toEqual(["b", "a"])
    expect(result.current.nav.selectedIds).toEqual([])
  })

  it("keeps the cursor on its own row when the list merely reorders", async () => {
    // The cursor is an id, not an index: a realtime reorder must not hand the
    // user a different task than the one they were reading.
    const onDelete = vi.fn()
    const { nav, update, rows } = renderList({ ids: IDS, onDelete })
    await userEvent.keyboard("jj")
    expect(nav().activeId).toBe("b")

    update({ ids: ["c", "a", "b"], onDelete })
    expect(nav().activeId).toBe("b")
    expect(rows()[1]).not.toHaveAttribute("aria-current")
    expect(rows()[2]).toHaveAttribute("aria-current", "true")
    press("Delete")
    expect(onDelete).toHaveBeenCalledExactlyOnceWith("b")
  })

  it("has no cursor once the list is empty", async () => {
    const { nav, update } = renderList({ ids: IDS })
    await userEvent.keyboard("j")
    update({ ids: [] })
    expect(nav().activeId).toBeNull()
  })

  it("drops removed ids from the selection", async () => {
    // A bulk action sent for a task that is already deleted is a 404 per row.
    const { nav, update } = renderList({ ids: IDS })
    await userEvent.keyboard("jx")
    await userEvent.keyboard("jx")
    expect(nav().selectedIds).toEqual(["a", "b"])

    update({ ids: ["a", "c"] })
    expect(nav().selectedIds).toEqual(["a"])
  })
})

// ─── Selection ──────────────────────────────────────────────────────────────

describe("the selection", () => {
  it("toggles the active row in and out on x", async () => {
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("jx")
    expect(nav().selectedIds).toEqual(["a"])
    await userEvent.keyboard("x")
    expect(nav().selectedIds).toEqual([])
  })

  it("comes back in list order, not in the order the rows were picked", async () => {
    // The caller renders and submits this array; out of order it reads as a
    // shuffled list to anyone reviewing a bulk action before confirming it.
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("G")
    await userEvent.keyboard("x")
    await userEvent.keyboard("gg")
    await userEvent.keyboard("x")
    expect(nav().selectedIds).toEqual(["a", "c"])
  })

  it("extends on Shift+ArrowDown", async () => {
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("j")
    await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}")
    expect(nav().selectedIds).toEqual(["a", "b"])
    expect(nav().activeId).toBe("b")
  })

  it("extends on Shift+J, which arrives as the character 'J'", async () => {
    // Shift rewrites the character it produces, so reading event.shiftKey on the
    // 'j' branch matched nothing and the vim binding was dead code that compiled.
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("j")
    await userEvent.keyboard("{Shift>}J{/Shift}")
    expect(nav().selectedIds).toEqual(["a", "b"])
    expect(nav().activeId).toBe("b")
  })

  it("shrinks again when the extension is walked back", async () => {
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("j")
    await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}")
    await userEvent.keyboard("{Shift>}K{/Shift}")
    expect(nav().selectedIds).toEqual(["a"])
  })

  it("selects everything on Ctrl+A and keeps the browser out of it", () => {
    // Leaving ⌘A to select the page's text inside a task list is technically the
    // browser default and practically a bug.
    const { nav } = renderList({ ids: IDS })
    const event = press("a", { ctrlKey: true })
    expect(nav().selectedIds).toEqual(IDS)
    expect(event.defaultPrevented).toBe(true)
  })

  it("selects everything on Meta+A too, shifted or not", () => {
    const { nav } = renderList({ ids: IDS })
    const event = press("A", { metaKey: true, shiftKey: true })
    expect(nav().selectedIds).toEqual(IDS)
    expect(event.defaultPrevented).toBe(true)
  })

  it("gives the browser its select-all back when there is nothing to select", () => {
    // An empty list has no selection to make, so ⌘A should still select the page.
    const { nav } = renderList({ ids: [] })
    const event = press("a", { ctrlKey: true })
    expect(nav().selectedIds).toEqual([])
    expect(event.defaultPrevented).toBe(false)
  })

  it("clears the selection on the first Escape and the cursor only on the second", async () => {
    // Cancelling a ten-row selection must not also cost the ten presses it took
    // to reach the row you were on.
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("jx")
    await userEvent.keyboard("jx")

    await userEvent.keyboard("{Escape}")
    expect(nav().selectedIds).toEqual([])
    expect(nav().activeId).toBe("b")

    await userEvent.keyboard("{Escape}")
    expect(nav().activeId).toBeNull()
  })

  it("leaves Escape unprevented for whatever layer is outside the list", async () => {
    renderList({ ids: IDS })
    await userEvent.keyboard("j")
    expect(press("Escape").defaultPrevented).toBe(false)
  })

  it("is cleared by clearSelection without disturbing the cursor", async () => {
    const { nav } = renderList({ ids: IDS })
    await userEvent.keyboard("jx")
    act(() => nav().clearSelection())
    expect(nav().selectedIds).toEqual([])
    expect(nav().activeId).toBe("a")
  })
})

describe("onSelectionChange", () => {
  it("is not called with the empty selection every list starts with", () => {
    // A bulk-action bar that flickers open on mount is worse than a missed call.
    const onSelectionChange = vi.fn()
    renderList({ ids: IDS, onSelectionChange })
    expect(onSelectionChange).not.toHaveBeenCalled()
  })

  it("is called on a real change", async () => {
    const onSelectionChange = vi.fn()
    renderList({ ids: IDS, onSelectionChange })
    await userEvent.keyboard("jx")
    expect(onSelectionChange).toHaveBeenCalledWith(["a"])
  })

  it("is called with the empty array once a selection has been emptied again", async () => {
    const onSelectionChange = vi.fn()
    renderList({ ids: IDS, onSelectionChange })
    await userEvent.keyboard("jx")
    await userEvent.keyboard("{Escape}")
    expect(onSelectionChange).toHaveBeenLastCalledWith([])
  })
})

// ─── getRowProps ────────────────────────────────────────────────────────────

describe("getRowProps", () => {
  it("puts exactly one row in the tab order", async () => {
    const { rows } = renderList({ ids: IDS })
    await userEvent.keyboard("jj")
    expect(rows().filter((row) => row.tabIndex === 0)).toHaveLength(1)
    expect(rows()[1].tabIndex).toBe(0)
  })

  it("makes the first row tabbable before any cursor exists, so Tab can enter the list", () => {
    // A list where every row is tabIndex -1 is unreachable by keyboard, which is
    // the exact failure the roving pattern is usually introduced to cause.
    const { rows } = renderList({ ids: IDS })
    expect(rows()[0].tabIndex).toBe(0)
    expect(rows()[1].tabIndex).toBe(-1)
    expect(rows()[2].tabIndex).toBe(-1)
  })

  it("marks the active row for styling", async () => {
    const { rows } = renderList({ ids: IDS })
    await userEvent.keyboard("j")
    expect(rows()[0]).toHaveAttribute("data-active", "")
    expect(rows()[1]).not.toHaveAttribute("data-active")
  })

  it("names the cursor to assistive technology with aria-current, on one row only", async () => {
    // aria-selected would be illegal here: it needs option/row semantics, and an
    // option may not contain the checkbox and menu every row in this product has.
    const { rows } = renderList({ ids: IDS })
    for (const row of rows()) expect(row).not.toHaveAttribute("aria-current")

    await userEvent.keyboard("jj")
    expect(rows().filter((row) => row.getAttribute("aria-current") === "true")).toHaveLength(1)
    expect(rows()[1]).toHaveAttribute("aria-current", "true")
  })

  it("marks selected rows with data-selected and leaves the unselected ones bare", async () => {
    // Valueless and absent rather than "false": the selection is spoken by the
    // bulk-action bar's count, and a row carrying an invalid ARIA attribute would
    // only look handled.
    const { rows } = renderList({ ids: IDS })
    await userEvent.keyboard("jx")
    expect(rows()[0]).toHaveAttribute("data-selected", "")
    expect(rows()[1]).not.toHaveAttribute("data-selected")
  })

  it("makes a row active when it takes focus", async () => {
    const { nav, rows } = renderList({ ids: IDS })
    await userEvent.tab()
    expect(rows()[0]).toHaveFocus()
    expect(nav().activeId).toBe("a")
  })

  it("moves the cursor on setActiveId", () => {
    const { nav, rows } = renderList({ ids: IDS })
    act(() => nav().setActiveId("c"))
    expect(nav().activeId).toBe("c")
    expect(rows()[2].tabIndex).toBe(0)
  })

  it("hands back the mounted node for a row, so a keyboard open can animate from the same rect a click would", () => {
    const { nav, rows } = renderList({ ids: IDS })
    expect(nav().getRowNode("b")).toBe(rows()[1])
  })

  it("has no node for a row that is not in the list", () => {
    const { nav } = renderList({ ids: IDS })
    expect(nav().getRowNode("nope")).toBeNull()
  })

  it("forgets the node of a row that has left the list", async () => {
    // A long session must not accumulate a detached node per task it ever showed.
    const { nav, update } = renderList({ ids: IDS })
    await userEvent.keyboard("j")
    update({ ids: ["b", "c"] })
    expect(nav().getRowNode("a")).toBeNull()
  })

  it("scrolls the active row into view only as far as it has to", async () => {
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, "scrollIntoView")
    renderList({ ids: IDS })
    await userEvent.keyboard("j")
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "nearest" }))
  })
})

// ─── The ring is the keyboard's ─────────────────────────────────────────────

/**
 * A pointer press moves the place but never draws the ring; only the keyboard
 * reveals it. Every test here asserts on rendered attributes, because the
 * defect being guarded is a visible one: an outline around the card someone
 * just clicked.
 */
describe("the cursor ring appears only for the keyboard", () => {
  const OUTSIDE = <button type="button">outside</button>

  const callbacks = () => ({
    onActivate: vi.fn(),
    onToggleComplete: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onPriority: vi.fn(),
  })

  const ringed = (rows: HTMLElement[]) => rows.filter((row) => row.hasAttribute("data-active"))

  it("seats the cursor on a clicked row without drawing the ring", async () => {
    const { nav, rows } = renderList({ ids: IDS })
    await userEvent.click(rows()[1])

    expect(nav().activeId).toBe("b")
    expect(nav().cursorVisible).toBe(false)
    expect(ringed(rows())).toHaveLength(0)
    for (const row of rows()) expect(row).not.toHaveAttribute("aria-current")
    // The place is kept for the keyboard: Tab comes back to the row that was clicked.
    expect(rows()[1].tabIndex).toBe(0)
  })

  it("continues from the clicked row on j and shows the ring there", async () => {
    const { nav, rows } = renderList({ ids: IDS })
    await userEvent.click(rows()[1])
    await userEvent.keyboard("j")

    expect(nav().activeId).toBe("c")
    expect(nav().cursorVisible).toBe(true)
    expect(rows()[2]).toHaveAttribute("data-active", "")
  })

  it("shows the ring when Tab brings focus into the list", async () => {
    const { rows } = renderList({ ids: IDS })
    await userEvent.tab()

    expect(rows()[0]).toHaveFocus()
    expect(rows()[0]).toHaveAttribute("data-active", "")
    expect(rows()[0]).toHaveAttribute("aria-current", "true")
  })

  it("hides the ring on a click outside the list but keeps the place", async () => {
    const { nav, rows } = renderList({ ids: IDS }, OUTSIDE)
    await userEvent.keyboard("jj")
    expect(rows()[1]).toHaveAttribute("data-active", "")

    await userEvent.click(screen.getByRole("button", { name: "outside" }))
    expect(ringed(rows())).toHaveLength(0)
    expect(nav().activeId).toBe("b")
    expect(rows()[1].tabIndex).toBe(0)

    await userEvent.keyboard("j")
    expect(rows()[2]).toHaveAttribute("data-active", "")
  })

  it("hides the ring when the row that already has focus is pressed again", async () => {
    // A row that already holds focus gets no second focus event, so this is the
    // pointerdown path on its own.
    const { rows } = renderList({ ids: IDS })
    await userEvent.tab()
    expect(rows()[0]).toHaveAttribute("data-active", "")

    await userEvent.click(rows()[0])
    expect(rows()[0]).toHaveFocus()
    expect(ringed(rows())).toHaveLength(0)
  })

  it("shows the ring again when Tab returns to the list after a click elsewhere", async () => {
    const { rows } = renderList({ ids: IDS }, OUTSIDE)
    await userEvent.keyboard("jj")
    await userEvent.click(screen.getByRole("button", { name: "outside" }))

    await userEvent.tab()
    expect(rows()[1]).toHaveFocus()
    expect(rows()[1]).toHaveAttribute("data-active", "")
  })

  it("keeps the ring hidden when a script hands focus back to a clicked row", async () => {
    // What a focus trap does when a dialog opened by a click closes: the row is
    // focused again, and none of that was the keyboard's doing.
    const { rows } = renderList({ ids: IDS })
    await userEvent.click(rows()[1])
    act(() => rows()[1].blur())
    act(() => rows()[1].focus())

    expect(rows()[1]).toHaveFocus()
    expect(ringed(rows())).toHaveLength(0)
  })

  it("keeps the selection through a pointer press", async () => {
    // Selection only ever comes from the keyboard, and on /tasks the bulk bar is
    // clicked: rows losing their highlight while a delete is being confirmed
    // would be the worst moment to lose it.
    const { nav, rows } = renderList({ ids: IDS }, OUTSIDE)
    await userEvent.keyboard("jx")
    await userEvent.click(screen.getByRole("button", { name: "outside" }))

    expect(rows()[0]).toHaveAttribute("data-selected", "")
    expect(nav().selectedIds).toEqual(["a"])
  })

  it("does not act on a hidden cursor, and leaves every key to the page", async () => {
    // Space after a click is a mouse user scrolling, not a request to complete
    // the task they happened to click last.
    const cb = callbacks()
    const { nav, rows } = renderList({ ids: IDS, ...cb })
    await userEvent.click(rows()[1])

    const events = [" ", "Enter", "Delete", "Backspace", "e", "x", "3"].map((key) => press(key))
    for (const event of events) expect(event.defaultPrevented).toBe(false)
    expect(cb.onActivate).not.toHaveBeenCalled()
    expect(cb.onToggleComplete).not.toHaveBeenCalled()
    expect(cb.onEdit).not.toHaveBeenCalled()
    expect(cb.onDelete).not.toHaveBeenCalled()
    expect(cb.onPriority).not.toHaveBeenCalled()
    expect(nav().selectedIds).toEqual([])
  })

  it("reveals the cursor on select-all, so the next key has a target", async () => {
    // Otherwise ⌘A and then Space after a click would be a dead keystroke again.
    const cb = callbacks()
    const { rows } = renderList({ ids: IDS, ...cb })
    await userEvent.click(rows()[1])

    press("a", { ctrlKey: true })
    press(" ")
    expect(cb.onToggleComplete).toHaveBeenCalledWith("b")
    expect(rows()[1]).toHaveAttribute("data-active", "")
  })

  it("reveals a hidden cursor on the last row even when j has nowhere to go", async () => {
    // Clamped at the edge the move is a no-op; without this it would also be an
    // invisible one, and the key would look dead.
    const { nav, rows } = renderList({ ids: IDS })
    await userEvent.click(rows()[2])
    await userEvent.keyboard("j")

    expect(nav().activeId).toBe("c")
    expect(rows()[2]).toHaveAttribute("data-active", "")
  })

  it("moves a hidden cursor to the neighbour of a removed row without revealing it", async () => {
    // Completing a task with the mouse must not hand its ring to the task below.
    const { nav, rows, update } = renderList({ ids: IDS })
    await userEvent.click(rows()[1])

    update({ ids: ["a", "c"] })
    expect(nav().activeId).toBe("c")
    expect(ringed(rows())).toHaveLength(0)
  })

  it("scrolls for the keyboard and never for a click", async () => {
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, "scrollIntoView")
    // The spy can come back already holding earlier tests' calls; this test is
    // about a count of zero, so start it from zero.
    scrollIntoView.mockClear()
    const { rows } = renderList({ ids: IDS })
    await userEvent.click(rows()[2])
    expect(scrollIntoView).not.toHaveBeenCalled()

    await userEvent.keyboard("k")
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "nearest" }))
  })

  it("clears the cursor and its ring on Escape, and the next j starts from the top", async () => {
    const { nav, rows } = renderList({ ids: IDS })
    await userEvent.keyboard("jj")
    await userEvent.keyboard("{Escape}")

    expect(nav().activeId).toBeNull()
    expect(nav().cursorVisible).toBe(false)
    expect(ringed(rows())).toHaveLength(0)

    await userEvent.keyboard("j")
    expect(rows()[0]).toHaveAttribute("data-active", "")
  })

  it("treats a touch like a mouse", async () => {
    const { rows } = renderList({ ids: IDS })
    await userEvent.keyboard("j")
    expect(rows()[0]).toHaveAttribute("data-active", "")

    await userEvent.pointer({ keys: "[TouchA]", target: rows()[1] })
    expect(ringed(rows())).toHaveLength(0)
  })

  it("shows the ring for setActiveId and takes it away for setActiveId(null)", () => {
    const { nav, rows } = renderList({ ids: IDS })
    act(() => nav().setActiveId("b"))
    expect(rows()[1]).toHaveAttribute("data-active", "")

    act(() => nav().setActiveId(null))
    expect(nav().cursorVisible).toBe(false)
    expect(ringed(rows())).toHaveLength(0)
  })
})

// ─── The number keys, shared with the pointer ───────────────────────────────

describe("the number keys and the card under the pointer", () => {
  const callbacks = () => ({ onPriority: vi.fn() })

  /** A task card the pointer can rest on, the way `TodoCard` registers itself. */
  function pointAtCard() {
    const node = document.createElement("article")
    document.body.appendChild(node)
    pointerCards.add(node)
    const accepts = vi.fn(() => true)
    const apply = vi.fn()
    const unregister = registerPriorityTarget(node, { accepts, apply })
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => node })
    const move = (x: number) => {
      const event = new MouseEvent("pointermove", { clientX: x, clientY: 10 })
      Object.defineProperty(event, "pointerType", { value: "mouse" })
      act(() => {
        window.dispatchEvent(event)
      })
    }
    return { node, apply, unregister, move }
  }

  afterEach(() => {
    resetPriorityKeysForTests()
  })

  it("leaves 1-5 to the card under a pointer that moved after the cursor", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    await userEvent.keyboard("j")
    const card = pointAtCard()
    card.move(20)

    const event = press("4")

    expect(cb.onPriority).not.toHaveBeenCalled()
    expect(card.apply).toHaveBeenCalledWith(4)
    expect(event.defaultPrevented).toBe(true)
    card.unregister()
  })

  it("takes them back for the cursor as soon as the cursor moves again", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    const card = pointAtCard()
    card.move(20)
    await userEvent.keyboard("j")

    press("2")

    expect(cb.onPriority).toHaveBeenCalledWith("a", 2)
    expect(card.apply).not.toHaveBeenCalled()
    card.unregister()
  })

  it("reads a digit from the physical key on a layout that types a symbol there", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    await userEvent.keyboard("j")

    press("é", { code: "Digit2" })

    expect(cb.onPriority).toHaveBeenCalledWith("a", 2)
  })

  it("ignores a held digit's repeats", async () => {
    const cb = callbacks()
    renderList({ ids: IDS, ...cb })
    await userEvent.keyboard("j")

    press("3", { repeat: true })

    expect(cb.onPriority).not.toHaveBeenCalled()
  })
})

describe("selection: false", () => {
  it("leaves x, Shift-extend and Mod+A to the page", async () => {
    const { nav } = renderList({ ids: IDS, selection: false })
    await userEvent.keyboard("j")

    const x = press("x")
    press("ArrowDown", { shiftKey: true })
    const all = press("a", { ctrlKey: true })

    expect(nav().selectedIds).toEqual([])
    expect(x.defaultPrevented).toBe(false)
    expect(all.defaultPrevented).toBe(false)
    // Shift+Down still moves the cursor; it just gathers nothing.
    expect(nav().activeId).toBe("b")
  })
})

describe("echoing the keys it acted on", () => {
  it("says which legend key did something, and only then", async () => {
    const heard: string[] = []
    const listen = (event: Event) => heard.push((event as CustomEvent<string>).detail)
    window.addEventListener(KEY_ECHO_EVENT, listen)
    const cb = {
      onActivate: vi.fn(),
      onToggleComplete: vi.fn(),
      onEdit: vi.fn(),
      onDelete: vi.fn(),
      onPriority: vi.fn(),
    }
    renderList({ ids: IDS, ...cb })

    // A hidden cursor acts on nothing, so nothing is echoed for it.
    press(" ")
    press("j")
    press("e")
    press(" ")
    press("3")
    press("Delete")
    press("Enter")
    window.removeEventListener(KEY_ECHO_EVENT, listen)

    expect(heard).toEqual(["J K", "E", "Space", "1–5", "Delete", "⏎"])
  })
})
