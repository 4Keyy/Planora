import { describe, expect, it } from "vitest"
import { useState } from "react"
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react"
import { useFocusTrap } from "@/hooks/use-focus-trap"
import { ModalPortal } from "@/components/ui/modal-portal"

function Dialog({ active, empty = false }: { active: boolean; empty?: boolean }) {
  const ref = useFocusTrap<HTMLDivElement>(active)
  return (
    <div>
      <button>outside</button>
      {active && (
        <div ref={ref} role="dialog" aria-modal="true" tabIndex={-1} data-testid="dialog">
          {!empty && (
            <>
              <button>first</button>
              <button>last</button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Toggle({ initial = false }: { initial?: boolean }) {
  const [open, setOpen] = useState(initial)
  return (
    <div>
      <button onClick={() => setOpen((v) => !v)}>trigger</button>
      <Dialog active={open} />
    </div>
  )
}

describe("useFocusTrap", () => {
  it("skips a hidden preferred field and inert controls at both ends", async () => {
    function BusyDialog() {
      const ref = useFocusTrap<HTMLDivElement>(true, undefined, "#hidden-field")
      return (
        <div ref={ref} role="dialog" tabIndex={-1}>
          <div hidden><input id="hidden-field" /></div>
          <div inert><button>old view</button></div>
          <button>visible first</button>
          <button>visible last</button>
          <div inert><button>leaving view</button></div>
        </div>
      )
    }
    render(<BusyDialog />)
    const first = screen.getByText("visible first")
    const last = screen.getByText("visible last")
    await waitFor(() => expect(first).toHaveFocus())
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true })
    expect(last).toHaveFocus()
    fireEvent.keyDown(last, { key: "Tab" })
    expect(first).toHaveFocus()
  })

  it("keeps reverse Tab inside when the dialog holds focus before its actions appear", async () => {
    const { rerender } = render(<Dialog active empty />)
    const surface = screen.getByRole("dialog")
    await waitFor(() => expect(surface).toHaveFocus())
    rerender(<Dialog active />)
    fireEvent.keyDown(surface, { key: "Tab", shiftKey: true })
    expect(screen.getByText("last")).toHaveFocus()
  })

  it("does nothing while inactive", () => {
    render(<Dialog active={false} />)
    expect(screen.queryByTestId("dialog")).not.toBeInTheDocument()
  })

  it("moves focus to the first focusable on activation", async () => {
    render(<Dialog active />)
    await waitFor(() => expect(screen.getByText("first")).toHaveFocus())
  })

  it("keeps a control chosen before the opening frame even without a preferred selector", async () => {
    render(<Dialog active />)
    const last = screen.getByText("last")
    act(() => last.focus())
    await act(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
    expect(last).toHaveFocus()
  })

  it("wraps Tab from the last element back to the first", async () => {
    render(<Dialog active />)
    await waitFor(() => expect(screen.getByText("first")).toHaveFocus())

    act(() => screen.getByText("last").focus())
    fireEvent.keyDown(document, { key: "Tab" })
    expect(screen.getByText("first")).toHaveFocus()
  })

  it("wraps Shift+Tab from the first element to the last", async () => {
    render(<Dialog active />)
    await waitFor(() => expect(screen.getByText("first")).toHaveFocus())

    act(() => screen.getByText("first").focus())
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true })
    expect(screen.getByText("last")).toHaveFocus()
  })

  it("ignores non-Tab keys", async () => {
    render(<Dialog active />)
    await waitFor(() => expect(screen.getByText("first")).toHaveFocus())
    fireEvent.keyDown(document, { key: "Enter" })
    expect(screen.getByText("first")).toHaveFocus()
  })

  it("focuses the container itself when there are no focusable children", async () => {
    render(<Dialog active empty />)
    await waitFor(() => expect(screen.getByTestId("dialog")).toHaveFocus())
    // Tab with nothing focusable keeps focus on the container.
    fireEvent.keyDown(document, { key: "Tab" })
    expect(screen.getByTestId("dialog")).toHaveFocus()
  })

  it("restores focus to the trigger when it deactivates", async () => {
    render(<Toggle />)
    const trigger = screen.getByText("trigger")
    act(() => trigger.focus())
    fireEvent.click(trigger) // open
    await waitFor(() => expect(screen.getByText("first")).toHaveFocus())
    fireEvent.click(trigger) // close → focus returns to the trigger
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it("engages through a portal, which is how every modal in this product mounts", async () => {
    // ModalPortal renders null on its first pass and attaches the portal after
    // its first commit. With a plain useRef the trap ran too early, found null, and
    // never ran again — so every dialog shipped with a focus trap that did nothing.
    function WithPortal() {
      const ref = useFocusTrap<HTMLDivElement>(true)
      return (
        <ModalPortal>
          <div ref={ref} role="dialog" tabIndex={-1}>
            <button>first</button>
            <button>last</button>
          </div>
        </ModalPortal>
      )
    }
    render(<WithPortal />)
    await waitFor(() => expect(screen.getByText("first")).toHaveFocus())

    act(() => screen.getByText("last").focus())
    fireEvent.keyDown(document, { key: "Tab" })
    await waitFor(() => expect(screen.getByText("first")).toHaveFocus())
  })
})
