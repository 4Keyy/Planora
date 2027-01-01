import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { DateFilterPopover } from "@/components/todos/date-filter-popover"

describe("DateFilterPopover", () => {
  it("idle: shows the 'By date' trigger, no clear control, and no open popover", () => {
    render(<DateFilterPopover start="" end="" onChange={vi.fn()} onClear={vi.fn()} />)

    expect(screen.getByRole("button", { name: /By date/i })).toBeInTheDocument()
    expect(screen.queryByLabelText("Clear completion-date filter")).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("opens the floating calendar popover when the trigger is clicked", async () => {
    render(<DateFilterPopover start="" end="" onChange={vi.fn()} onClear={vi.fn()} />)

    fireEvent.click(screen.getByRole("button", { name: /By date/i }))

    const dialog = await screen.findByRole("dialog")
    expect(dialog).toBeInTheDocument()
    expect(screen.getByText(/Completed on/i)).toBeInTheDocument()
  })

  it("enters the calendar from the keyboard, ignores IME Escape and returns on Escape", async () => {
    const user = userEvent.setup()
    render(<DateFilterPopover start="" end="" onChange={vi.fn()} onClear={vi.fn()} />)
    const trigger = screen.getByRole("button", { name: /By date/i })
    trigger.focus()
    await user.keyboard("{Enter}")
    const dialog = await screen.findByRole("dialog")
    expect(dialog.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document, { key: "Escape", isComposing: true })
    fireEvent.keyDown(document, { key: "Escape", keyCode: 229 })
    expect(trigger).toHaveAttribute("aria-expanded", "true")

    fireEvent.keyDown(document, { key: "Escape" })
    expect(trigger).toHaveFocus()
    expect(dialog).toHaveAttribute("inert")
    // The surface stays mounted through its fold-away, so poll for removal.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("lets Tab leave the portal in trigger order and respects an outside press", async () => {
    const user = userEvent.setup()
    render(<>
      <DateFilterPopover start="" end="" onChange={vi.fn()} onClear={vi.fn()} />
      <button>Choose categories</button>
    </>)
    const trigger = screen.getByRole("button", { name: /By date/i })
    const next = screen.getByRole("button", { name: "Choose categories" })
    await user.click(trigger)
    const dialog = await screen.findByRole("dialog")
    const controls = within(dialog).getAllByRole("button")
    controls[0].focus()
    await user.tab({ shift: true })
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    await user.click(trigger)
    within(screen.getByRole("dialog")).getAllByRole("button").at(-1)!.focus()
    await user.tab()
    expect(next).toHaveFocus()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    await user.click(trigger)
    await user.click(next)
    expect(next).toHaveFocus()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
  })

  it("returns to the date trigger after finishing a range and guards the closing calendar", async () => {
    const onChange = vi.fn()
    render(<DateFilterPopover start="" end="2026-06-10" onChange={onChange} onClear={vi.fn()} />)
    const trigger = screen.getByRole("button", { expanded: false })
    fireEvent.click(trigger)
    const day = await screen.findByRole("button", { name: "2026-06-12" })
    day.focus()
    fireEvent.click(day)
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(day)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it("active: renders a clear control that calls onClear", () => {
    const onClear = vi.fn()
    render(<DateFilterPopover start="" end="2026-06-10" onChange={vi.fn()} onClear={onClear} />)

    // The idle hint is replaced by the formatted window, and a clear affordance appears.
    expect(screen.queryByText("By date")).toBeNull()
    fireEvent.click(screen.getByLabelText("Clear completion-date filter"))
    expect(onClear).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { expanded: false })).toHaveFocus()
  })
})
