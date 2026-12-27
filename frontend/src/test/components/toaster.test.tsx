import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, act, fireEvent, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Toaster } from "@/components/ui/toast"
import { TOAST_DURATIONS, useToastStore } from "@/store/toast"

describe("Toaster a11y", () => {
  afterEach(() => {
    act(() => useToastStore.setState({ toasts: [] }))
  })

  it("is a polite live region and announces errors assertively", () => {
    act(() => {
      useToastStore.getState().addToast({ type: "error", title: "Save failed" })
      useToastStore.getState().addToast({ type: "success", title: "Saved" })
    })

    render(<Toaster />)

    // The container is a labelled, polite live region.
    const region = screen.getByRole("region", { name: "Notifications" })
    expect(region).toHaveAttribute("aria-live", "polite")
    // Notices announce status/alert, so the layout list does not require listitem roles.
    expect(region.querySelector("ol")).toHaveAttribute("role", "presentation")

    // Errors get role="alert" (assertive); other toasts get role="status".
    expect(screen.getByRole("alert")).toHaveTextContent("Save failed")
    expect(screen.getByRole("status")).toHaveTextContent("Saved")
  })
})

describe("Toaster clocks", () => {
  beforeEach(() => {
    // Real time still moves, so user-event's own waits resolve; the notices' clocks are skipped
    // ahead by hand.
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  afterEach(() => {
    act(() => useToastStore.getState().clear())
    vi.useRealTimers()
  })

  const say = (title: string) => act(() => { useToastStore.getState().addToast({ type: "success", title }) })
  const expire = () => act(() => { vi.advanceTimersByTime(TOAST_DURATIONS.success + 50) })
  const setup = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })
  const pointer = (target: HTMLElement, type: string, pointerType = "mouse") =>
    fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true }), { pointerType }))

  // jsdom does not update :hover when dispatching pointer events.
  function hoveredNotice(title: string, hovered = () => true) {
    const notice = screen.getByText(title)
    const deck = notice.closest("ol")!
    const matches = deck.matches.bind(deck)
    vi.spyOn(deck, "matches").mockImplementation(selector => selector === ":hover" ? hovered() : matches(selector))
    return notice
  }

  it("expires when the deck slides under a stationary mouse after the user saves", () => {
    render(<Toaster />)
    say("Task created")
    // Layout can dispatch pointerover without any pointermove.
    pointer(hoveredNotice("Task created"), "pointerover")
    expect(useToastStore.getState().paused).toBe(false)
    expire()
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it("pauses on mouse movement over the notice and resumes on leaving", () => {
    render(<Toaster />)
    say("Task saved")
    const notice = hoveredNotice("Task saved")
    pointer(notice, "pointermove", "touch")
    expect(useToastStore.getState().paused).toBe(false)
    pointer(notice, "pointermove")
    expect(useToastStore.getState().paused).toBe(true)
    expire()
    expect(useToastStore.getState().toasts).toHaveLength(1)
    pointer(notice, "pointerout")
    expect(useToastStore.getState().paused).toBe(false)
    expire()
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it("rechecks a mouse pause when returning to the tab without a pointerleave", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
    const switchTab = (state: DocumentVisibilityState) => {
      visibility.mockReturnValue(state)
      fireEvent(document, new Event("visibilitychange"))
    }
    let hovering = true
    try {
      render(<Toaster />)
      say("Task saved")
      pointer(hoveredNotice("Task saved", () => document.visibilityState === "visible" && hovering), "pointermove")
      expect(useToastStore.getState().paused).toBe(true)
      switchTab("hidden")
      expire()
      switchTab("visible")
      expire()
      expect(useToastStore.getState().toasts).toHaveLength(1)

      switchTab("hidden")
      hovering = false
      expire()
      expect(useToastStore.getState().toasts).toHaveLength(1)
      switchTab("visible")
      expire()
      expect(useToastStore.getState().toasts).toHaveLength(0)
    } finally {
      visibility.mockRestore()
    }
  })

  it("lets the next notice expire after one was closed from the keyboard", async () => {
    const user = setup()
    render(<Toaster />)
    say("Task saved")

    // Tabbing into the stack stops every clock while it is read.
    await user.tab()
    expect(screen.getByRole("button", { name: "Dismiss notification" })).toHaveFocus()
    expect(useToastStore.getState().paused).toBe(true)

    // The focused button leaves with its notice. React runs no blur handler while it commits a
    // removal, so the stack used to stay "focused" and every later notice waited forever.
    await user.keyboard("{Enter}")
    expect(useToastStore.getState().toasts).toHaveLength(0)

    say("Task completed")
    expect(useToastStore.getState().paused).toBe(false)
    expire()
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it("lets the next notice expire after one was closed with the mouse", async () => {
    const user = setup()
    render(<Toaster />)
    say("Task saved")

    await user.click(screen.getByRole("button", { name: "Dismiss notification" }))
    await user.unhover(screen.getByRole("region", { name: "Notifications" }))
    say("Task completed")
    expire()

    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it("lets the next notice expire after Escape closed the focused one", async () => {
    const user = setup()
    render(<Toaster />)
    say("Task saved")
    await user.tab()

    await user.keyboard("{Escape}")
    say("Task completed")
    expire()

    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it("skips every exiting notice when two dismissals overlap", async () => {
    const user = setup()
    render(<><Toaster /><button>Continue</button></>)
    say("First")
    say("Second")
    say("Third")
    const close = (title: string) =>
      within(screen.getByText(title).closest<HTMLElement>("[data-toast-id]")!)
        .getByRole("button", { name: "Dismiss notification" })

    await user.tab()
    expect(close("Third")).toHaveFocus()
    fireEvent.keyDown(close("Third"), { key: "Escape" })
    expect(close("Second")).toHaveFocus()
    fireEvent.keyDown(close("Second"), { key: "Escape" })
    expect(close("First")).toHaveFocus()
    expect(useToastStore.getState().paused).toBe(true)

    await user.tab()
    expect(screen.getByRole("button", { name: "Continue" })).toHaveFocus()
    expect(useToastStore.getState().paused).toBe(false)
    expire()
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it("keeps Undo and dismiss on a leaving notice out of the tab order", async () => {
    const user = setup()
    render(<><Toaster /><button>Continue</button></>)
    act(() => {
      useToastStore.getState().addToast({
        type: "info", title: "Deleted", action: { label: "Undo", onClick: vi.fn() },
      })
    })
    say("Saved")
    await user.tab()
    const saved = screen.getByText("Saved").closest<HTMLElement>("[data-toast-id]")!
    expect(within(saved).getByRole("button")).toHaveFocus()
    const deleted = screen.getByText("Deleted").closest<HTMLElement>("[data-toast-id]")!
    act(() => useToastStore.getState().removeToast(deleted.dataset.toastId!))
    await user.tab()
    expect(screen.getByRole("button", { name: "Continue" })).toHaveFocus()
    expect(useToastStore.getState().paused).toBe(false)
  })

  it("keeps the keyboard in the stack, and the clocks stopped, when one of several is closed", async () => {
    const user = setup()
    render(<Toaster />)
    say("First")
    say("Second")

    await user.tab()
    await user.keyboard("{Enter}")

    expect(useToastStore.getState().toasts.map((t) => t.title)).toEqual(["First"])
    // "Second" is still playing its exit; the focus has moved on to the notice that stays.
    const first = screen.getByText("First").closest<HTMLElement>("[data-toast-id]")!
    expect(within(first).getByRole("button", { name: "Dismiss notification" })).toHaveFocus()
    act(() => { vi.advanceTimersByTime(TOAST_DURATIONS.success * 3) })
    expect(useToastStore.getState().toasts).toHaveLength(1)
  })
})
