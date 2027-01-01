import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useRef, useState } from "react"
import { Popover } from "@/components/todos/edit-todo-modal/popover"
import { PriorityPopover } from "@/components/todos/edit-todo-modal/popovers/priority"
import { DateFilterPopover } from "@/components/todos/date-filter-popover"
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { IconPicker } from "@/components/ui/icon-picker"

const observers = new Set<ViewportObserver>()

class ViewportObserver {
  readonly targets = new Set<Element>()
  constructor(readonly callback: IntersectionObserverCallback) { observers.add(this) }
  observe(target: Element) { this.targets.add(target) }
  unobserve(target: Element) { this.targets.delete(target) }
  disconnect() { this.targets.clear(); observers.delete(this) }
}

function intersection(visible: boolean, ratio = visible ? 0.5 : 0) {
  act(() => {
    for (const observer of observers) {
      const entries = [...observer.targets].map((target) => ({
        target, isIntersecting: visible, intersectionRatio: ratio,
        intersectionRect: { width: visible ? 30 : 0, height: visible ? 10 : 0 },
      } as IntersectionObserverEntry))
      observer.callback(entries, observer as unknown as IntersectionObserver)
    }
  })
}

function Picker({ portal = false }: { portal?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(true)
  return <div ref={ref}>
    <button aria-expanded={open}>Picker</button>
    <Popover open={open} onClose={() => setOpen(false)} containerRef={ref} portal={portal}>
      <button>Choices</button>
    </Popover>
  </div>
}

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", ViewportObserver)
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 100, 40))
})

afterEach(() => {
  observers.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("dropdowns follow their visible trigger", () => {
  it("focuses the selected priority inside a portal and returns on selection", () => {
    const change = vi.fn()
    function PortalPicker() {
      const ref = useRef<HTMLDivElement>(null)
      const [open, setOpen] = useState(true)
      return <div ref={ref}>
        <button aria-expanded={open}>Priority</button>
        <PriorityPopover open={open} containerRef={ref} portal value="Medium" onChange={change} onClose={() => setOpen(false)} />
      </div>
    }
    render(<PortalPicker />)
    const selected = screen.getByRole("button", { name: "Priority Medium" })
    expect(selected).toHaveFocus()
    fireEvent.keyDown(selected, { key: "5" })
    expect(change).toHaveBeenCalledExactlyOnceWith("Urgent")
    expect(screen.getByRole("button", { name: "Priority" })).toHaveFocus()
  })

  it.each([false, true])("returns Escape to its own picker without closing the outer editor (portal=%s)", portal => {
    render(<Picker portal={portal} />)
    const choice = screen.getByRole("button", { name: "Choices" })
    const trigger = screen.getByRole("button", { name: "Picker" })
    choice.focus()
    fireEvent.keyDown(choice, { key: "Escape", isComposing: true })
    fireEvent.keyDown(choice, { key: "Escape", keyCode: 229 })
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    const parent = vi.fn()
    window.addEventListener("keydown", parent)
    try {
      fireEvent.keyDown(choice, { key: "Escape" })
      expect(parent).not.toHaveBeenCalled()
      expect(trigger).toHaveFocus()
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(screen.getByRole("dialog")).toHaveAttribute("inert")
    } finally { window.removeEventListener("keydown", parent) }
  })

  it("respects a consumed Escape and leaves focus with another control on dismissal", () => {
    render(<><Picker /><button>Other</button></>)
    const choice = screen.getByRole("button", { name: "Choices" })
    choice.focus()
    choice.addEventListener("keydown", event => event.preventDefault(), { once: true })
    fireEvent.keyDown(choice, { key: "Escape" })
    expect(screen.getByRole("button", { name: "Picker" })).toHaveAttribute("aria-expanded", "true")
    const other = screen.getByRole("button", { name: "Other" })
    other.focus()
    fireEvent.mouseDown(other)
    expect(other).toHaveFocus()
    expect(screen.getByRole("dialog")).toHaveAttribute("data-state", "closed")
  })

  it.each([false, true])("closes an %s portal picker through its normal exit when the field leaves view", (portal) => {
    render(<Picker portal={portal} />)
    intersection(true)
    fireEvent.scroll(window)
    expect(screen.getByRole("dialog")).toHaveAttribute("data-state", "open")

    intersection(false)
    expect(screen.getByRole("button", { name: "Picker" })).toHaveAttribute("aria-expanded", "false")
    const surface = screen.getByRole("dialog")
    expect(surface).toHaveAttribute("data-state", "closed")
    fireEvent(surface, new Event("webkitAnimationEnd", { bubbles: true }))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  function openingPicker() {
    const motion = Promise.withResolvers<void>()
    const { unmount } = render(
      <div data-popover-reveal aria-hidden="false" ref={element => {
        if (element) Object.defineProperty(element, "getAnimations", {
          configurable: true,
          value: () => [{ transitionProperty: "grid-template-rows", playState: "running", finished: motion.promise }],
        })
      }}>
        <Picker portal />
      </div>,
    )
    return { motion, unmount }
  }

  it.each(["finished", "cancelled"])("checks an opening form after its grid transition is %s", async outcome => {
    const { motion } = openingPicker()
    intersection(false)
    expect(screen.getByRole("dialog")).toHaveAttribute("data-state", "open")
    await act(async () => {
      if (outcome === "cancelled") motion.reject(new Error("cancelled"))
      else motion.resolve()
    })
    intersection(false)
    expect(screen.getByRole("dialog")).toHaveAttribute("data-state", "closed")
  })

  it("does not reattach after a picker is closed during the reveal", async () => {
    const { motion, unmount } = openingPicker()
    intersection(false)
    unmount()
    await act(async () => { motion.resolve() })
    expect(observers.size).toBe(0)
  })

  it("closes even when the trigger merely touches the viewport edge with zero visible area", () => {
    render(<Picker />)
    intersection(true, 0)
    expect(screen.getByRole("dialog")).toHaveAttribute("data-state", "closed")
  })

  it("keeps a portalled picker at its last visible position while it folds away", () => {
    render(<Picker portal />)
    const surface = screen.getByRole("dialog")
    const position = surface.style.top
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(100, -100, 100, 40))
    fireEvent.scroll(window)
    intersection(false)
    expect(surface).toHaveAttribute("data-state", "closed")
    expect(surface.style.top).toBe(position)
  })

  it("closes the completion-date calendar through its normal fold", () => {
    render(<DateFilterPopover start="" end="" onChange={vi.fn()} onClear={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /By date/i }))
    intersection(false)
    expect(screen.getByRole("dialog")).toHaveAttribute("data-state", "closed")
  })

  it.each([false, true])("closes a %s controlled Radix menu through onOpenChange", (controlled) => {
    function Menu() {
      const [open, setOpen] = useState(true)
      return <DropdownMenu modal={false} defaultOpen={!controlled} open={controlled ? open : undefined} onOpenChange={setOpen}>
        <DropdownMenuTrigger>Options</DropdownMenuTrigger>
        <DropdownMenuContent><DropdownMenuItem>Choice</DropdownMenuItem></DropdownMenuContent>
      </DropdownMenu>
    }
    render(<Menu />)
    intersection(false)
    expect(screen.getByRole("button", { name: "Options" })).toHaveAttribute("aria-expanded", "false")
  })

  it("closes the Radix icon picker when its field is hidden", () => {
    render(<IconPicker selectedIcon={null} onIconSelect={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: "Icon" }))
    intersection(false)
    expect(screen.getByRole("button", { name: "Icon" })).toHaveAttribute("aria-expanded", "false")
  })

  it("does not restore Radix focus to a hidden trigger and scroll the page back", async () => {
    render(<DropdownMenu defaultOpen modal={false}>
      <DropdownMenuTrigger>Options</DropdownMenuTrigger>
      <DropdownMenuContent><DropdownMenuItem>Choice</DropdownMenuItem></DropdownMenuContent>
    </DropdownMenu>)
    const trigger = screen.getByRole("button", { name: "Options" })
    const focus = vi.spyOn(trigger, "focus")
    intersection(false)
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(focus).not.toHaveBeenCalled()
  })

  it("disconnects the visibility observer after unmount", () => {
    const { unmount } = render(<Picker />)
    expect(observers.size).toBe(1)
    unmount()
    expect(observers.size).toBe(0)
  })
})

describe("completion-date calendar stays inside the viewport", () => {
  it("opens above a field near the bottom edge without changing the filter plate", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(700)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(600, 620, 140, 40))
    render(<DateFilterPopover start="" end="" onChange={vi.fn()} onClear={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /By date/i }))
    const surface = screen.getByRole("dialog")
    expect(surface.style.position).toBe("fixed")
    expect(surface.style.bottom).toBe("88px")
    expect(surface).toHaveClass("dropdown-above")
    expect(surface.style.maxHeight).toBe("596px")
  })

  it("caps its width and height in a narrow, short viewport, scrolling inside its frame", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(280)
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(220, 80, 40, 40))
    render(<DateFilterPopover start="" end="" onChange={vi.fn()} onClear={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /By date/i }))
    const surface = screen.getByRole("dialog")
    expect(surface.style.position).toBe("fixed")
    expect(parseFloat(surface.style.left)).toBeGreaterThanOrEqual(16)
    expect(parseFloat(surface.style.left) + parseFloat(surface.style.width)).toBeLessThanOrEqual(264)
    // Taller than the whole screen: it takes all of it, inside the 16px margins, and scrolls.
    expect(surface.style.top).toBe("16px")
    expect(surface.style.maxHeight).toBe("168px")
    expect(surface).toHaveClass("dropdown-frame")
    expect(surface.firstElementChild).toHaveClass("dropdown-scroll")
  })

  it("slides a sheet that fits neither side over its trigger, whole, instead of scrolling it", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(900)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(600, 400, 140, 40))
    // A 520px calendar in a 2px frame: 436px below the field, 376px above it.
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(520)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(518)
    render(<DateFilterPopover start="" end="" onChange={vi.fn()} onClear={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /By date/i }))
    const surface = screen.getByRole("dialog")
    // Its bottom edge meets the 16px margin; it unfolds from the field's middle, 58px down it.
    expect(surface.style.top).toBe(`${900 - 16 - 522}px`)
    expect(surface.style.bottom).toBe("")
    expect(surface).not.toHaveClass("dropdown-above")
    expect(surface.style.transformOrigin).toBe("right 58px")
  })

  it("opens below when all of it fits there", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(900)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(600, 100, 140, 40))
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(520)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(518)
    render(<DateFilterPopover start="" end="" onChange={vi.fn()} onClear={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /By date/i }))
    const surface = screen.getByRole("dialog")
    expect(surface.style.top).toBe("148px")
    expect(surface.style.transformOrigin).toBe("top right")
  })
})
