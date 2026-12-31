import { StrictMode, type ReactNode } from "react"
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AlertTriangle, Users } from "lucide-react"
import { StatRow } from "@/components/ui/stat-row"
import { WeekBars } from "@/components/ui/week-bars"
import { legacyWeekChart } from "@/app/(app)/dashboard/legacy-week"
import { UndoBar, useUndoableAction, UNDO_WINDOW_MS } from "@/components/ui/undo-bar"
import { Toaster } from "@/components/ui/toast"
import { useToastStore } from "@/store/toast"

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
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// ─── StatRow ────────────────────────────────────────────────────────────────

describe("StatRow", () => {
  it("renders a pressable filter for each stat", async () => {
    const onSelect = vi.fn()
    render(<StatRow stats={[{ id: "overdue", label: "overdue", value: 3, icon: AlertTriangle, onSelect }]} />)
    const button = screen.getByRole("button")
    await userEvent.click(button)
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it("renders a plain element when there is nothing to filter by", () => {
    render(<StatRow stats={[{ id: "shared", label: "shared", value: 4, icon: Users }]} />)
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.getByText("shared")).toBeInTheDocument()
  })

  it("marks the active filter with aria-pressed", () => {
    render(
      <StatRow
        stats={[{ id: "overdue", label: "overdue", value: 3, icon: AlertTriangle, onSelect: vi.fn(), active: true }]}
      />
    )
    expect(screen.getByRole("button")).toHaveAttribute("aria-pressed", "true")
  })

  it("saves the alert tone for work that is genuinely late", () => {
    // An alert tone on a zero is a dashboard that shouts about nothing.
    const { container, rerender } = render(
      <StatRow stats={[{ id: "overdue", label: "overdue", value: 0, icon: AlertTriangle, tone: "alert" }]} />
    )
    expect(container.querySelector(".text-alert")).toBeNull()

    rerender(<StatRow stats={[{ id: "overdue", label: "overdue", value: 2, icon: AlertTriangle, tone: "alert" }]} />)
    expect(container.querySelector(".text-alert")).not.toBeNull()
  })
})

// ─── WeekBars ───────────────────────────────────────────────────────────────

describe("WeekBars", () => {
  const chart = (...dates: number[]) => legacyWeekChart(
    dates.length,
    dates.map((day, i) => ({ id: String(i), completedAt: `2026-03-${String(day).padStart(2, "0")}T09:00:00Z` })),
    "2026-03-11", "UTC", Date.parse("2026-03-11T12:00:00Z"),
  )!

  it("summarises the whole week in one sentence for assistive tech", () => {
    // Seven separately-labelled bars would make a screen-reader user tab through a
    // week of numbers to learn what a sighted user takes in at a glance.
    const { container } = render(<WeekBars chart={chart(11, 11, 8)} />)
    expect(container.querySelector(".sr-only")).toHaveTextContent("3 completed in the last seven days")
  })

  it("says so when the week is empty", () => {
    const { container } = render(<WeekBars chart={chart()} />)
    expect(container.querySelector(".sr-only")).toHaveTextContent("Nothing completed in the last seven days")
  })

  it("always draws seven bars, so the week reads as a week", () => {
    const { container } = render(<WeekBars chart={chart(10)} />)
    expect(container.querySelectorAll(".origin-bottom")).toHaveLength(7)
  })

  it("uses the supplied calendar for weekday labels, titles and the accessible summary", () => {
    const { container } = render(<WeekBars chart={chart(5, 11, 11)} />)
    expect(container.querySelector(".sr-only")).toHaveTextContent("Thu 1, Fri 0, Sat 0, Sun 0, Mon 0, Tue 0, Wed 2")
    expect(container.querySelectorAll("[title]")).toHaveLength(7)
    expect(container.querySelectorAll<HTMLElement>("[title]")[6].title).toMatch(/Wed.*11.*2/)
  })

  it("hides the bars themselves from assistive tech", () => {
    const { container } = render(<WeekBars chart={chart(11)} />)
    expect(container.querySelector('[aria-hidden="true"]')).toBeInTheDocument()
  })
})

// ─── UndoBar ────────────────────────────────────────────────────────────────

// The offer is a notice: the bar puts it into the stack, and the `Toaster` draws it.
function UndoHarness({ onCommit, onRollback }: { onCommit: () => void; onRollback: () => void }) {
  const undoable = useUndoableAction()
  return (
    <>
      <button onClick={() => undoable.run({ label: "Task deleted", commit: onCommit, rollback: onRollback })}>
        delete
      </button>
      <UndoBar pending={undoable.pending} onUndo={undoable.undo} onHold={undoable.hold} onRelease={undoable.release} onDismiss={undoable.settle} />
      <Toaster />
    </>
  )
}

describe("UndoBar", () => {
  afterEach(() => act(() => useToastStore.getState().clear()))

  it("shows nothing until something is pending", () => {
    render(<UndoBar pending={null} onUndo={vi.fn()} />)
    expect(screen.queryByRole("status")).toBeNull()
  })

  it("keeps an offer created during an existing pause actionable after returning to the tab", () => {
    vi.useFakeTimers()
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    const commit = vi.fn()
    const rollback = vi.fn()
    render(<UndoHarness onCommit={commit} onRollback={rollback} />)
    expect(useToastStore.getState().paused).toBe(true)
    act(() => screen.getByText("delete").click())
    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS * 2))
    expect(commit).not.toHaveBeenCalled()
    visibility.mockReturnValue("visible")
    act(() => { document.dispatchEvent(new Event("visibilitychange")) })
    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS - 100))
    act(() => screen.getByRole("button", { name: /Undo/ }).click())
    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS))
    expect(rollback).toHaveBeenCalledTimes(1)
    expect(commit).not.toHaveBeenCalled()
  })

  it("preserves each remaining deadline and Undo across a hidden tab and a sibling dismissal", () => {
    vi.useFakeTimers()
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
    const commit = vi.fn()
    const rollback = vi.fn()
    const dismissed = vi.fn()
    const store = useToastStore.getState
    const titles = () => store().toasts.map(t => t.title)
    const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
    render(<UndoHarness onCommit={commit} onRollback={rollback} />)
    act(() => screen.getByText("delete").click())
    act(() => {
      store().addToast({ title: "Short", type: "success", duration: 2000 })
      store().addToast({ title: "Long", type: "warning", duration: 6000 })
      store().addToast({ title: "Close me", type: "info", duration: 3000, onDismiss: dismissed })
    })
    advance(750)
    visibility.mockReturnValue("hidden")
    act(() => { document.dispatchEvent(new Event("visibilitychange")) })
    advance(60_000)
    expect(titles()).toEqual(["Task deleted", "Short", "Long", "Close me"])
    expect(commit).not.toHaveBeenCalled()

    visibility.mockReturnValue("visible")
    act(() => { document.dispatchEvent(new Event("visibilitychange")) })
    const front = screen.getByText("Close me").closest<HTMLElement>("[data-toast-id]")!
    act(() => within(front).getByRole("button", { name: "Dismiss notification" }).click())
    expect(dismissed).toHaveBeenCalledOnce()
    advance(1249)
    expect(titles()).toEqual(["Task deleted", "Short", "Long"])
    advance(1)
    expect(titles()).toEqual(["Task deleted", "Long"])

    const undo = screen.getByRole("button", { name: "Undo" })
    advance(UNDO_WINDOW_MS - 2001)
    expect(undo).toBeEnabled()
    expect(undo.tabIndex).toBe(0)
    expect(commit).not.toHaveBeenCalled()
    act(() => undo.click())
    expect(rollback).toHaveBeenCalledOnce()
    expect(titles()).toEqual(["Long"])
    advance(1000)
    expect(titles()).toEqual(["Long"])
    advance(1)
    expect(titles()).toEqual([])
    expect(commit).not.toHaveBeenCalled()
    expect(dismissed).toHaveBeenCalledOnce()
  })

  it("defers the commit until the window closes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const commit = vi.fn()
    const rollback = vi.fn()
    render(<UndoHarness onCommit={commit} onRollback={rollback} />)

    await userEvent.click(screen.getByText("delete"))
    expect(await screen.findByRole("status")).toHaveTextContent("Task deleted")
    // The whole point: nothing has happened yet.
    expect(commit).not.toHaveBeenCalled()

    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS + 50) })
    expect(commit).toHaveBeenCalledTimes(1)
    expect(rollback).not.toHaveBeenCalled()
  })

  it("cancels the commit entirely when undone", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const commit = vi.fn()
    const rollback = vi.fn()
    render(<UndoHarness onCommit={commit} onRollback={rollback} />)

    await userEvent.click(screen.getByText("delete"))
    await userEvent.click(await screen.findByRole("button", { name: /Undo/ }))
    expect(rollback).toHaveBeenCalledTimes(1)

    // Past the window, and the request still never happens — this is what makes
    // the undo honest rather than an optimistic lie. Asserting on the bar's
    // disappearance would test framer-motion's exit animation, which does not run
    // to completion in jsdom; the commit is the behaviour that matters.
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS + 50) })
    expect(commit).not.toHaveBeenCalled()
  })

  it("commits the first action when a second one starts", async () => {
    // Dropping it would lose a deletion silently; queueing would stack bars the
    // user cannot read.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const commit = vi.fn()
    render(<UndoHarness onCommit={commit} onRollback={vi.fn()} />)

    await userEvent.click(screen.getByText("delete"))
    await userEvent.click(screen.getByText("delete"))
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1))
  })

  it("commits anything still pending when it unmounts", async () => {
    // Navigating away is not taking it back.
    const commit = vi.fn()
    const view = render(<UndoHarness onCommit={commit} onRollback={vi.fn()} />)
    await userEvent.click(screen.getByText("delete"))
    view.unmount()
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1))
  })

  it("announces itself politely", async () => {
    render(<UndoHarness onCommit={vi.fn()} onRollback={vi.fn()} />)
    await userEvent.click(screen.getByText("delete"))
    expect(await screen.findByRole("status")).toHaveAttribute("aria-live", "polite")
  })

  it("holds the window open while the notice stack is being read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const commit = vi.fn()
    render(<UndoHarness onCommit={commit} onRollback={vi.fn()} />)
    await userEvent.click(screen.getByText("delete"))
    const notice = await screen.findByRole("status")

    // Reading it (focus inside the stack) stops the clock: nothing is sent, however long.
    act(() => screen.getByRole("button", { name: /Undo/ }).focus())
    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS * 2))
    expect(commit).not.toHaveBeenCalled()
    expect(notice).toBeInTheDocument()

    // Leaving it starts the clock again from where it stopped.
    act(() => (document.activeElement as HTMLElement).blur())
    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS + 50))
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1))
  })

  // Closing the offer — the ✕, Escape or a flick — accepts the deletion. Reading the stack had
  // stopped the window's clock, and a notice that is gone never resumes it: the deletion used to
  // wait for the page to unmount, and closing the tab lost it.
  it.each([
    ["the close button", async () => { await userEvent.click(screen.getByRole("button", { name: "Dismiss notification" })) }],
    ["Escape", async () => { await userEvent.keyboard("{Escape}") }],
  ])("sends the deletion at once when the notice is closed with %s", async (_how, close) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const commit = vi.fn()
    const rollback = vi.fn()
    render(<UndoHarness onCommit={commit} onRollback={rollback} />)
    await userEvent.click(screen.getByText("delete"))
    await screen.findByRole("status")

    act(() => screen.getByRole("button", { name: /Undo/ }).focus())
    await close()

    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1))
    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS * 2))
    expect(commit).toHaveBeenCalledTimes(1)
    expect(rollback).not.toHaveBeenCalled()
  })

  it("sends a superseded deletion once and leaves the new one its window", async () => {
    // The first offer's notice leaves when the second deletion replaces it; that is not the
    // person closing the second one.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const commit = vi.fn()
    render(<UndoHarness onCommit={commit} onRollback={vi.fn()} />)

    await userEvent.click(screen.getByText("delete"))
    await userEvent.click(screen.getByText("delete"))
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1))
    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS - 500))
    expect(commit).toHaveBeenCalledTimes(1)

    act(() => vi.advanceTimersByTime(600))
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(2))
  })
})

/**
 * StrictMode calls state updaters twice in development, so a commit or rollback
 * made from inside one ran twice: an Undo re-inserted the task twice and a
 * superseded delete was sent twice. Every count here is exactly one, under the
 * same StrictMode the app runs in.
 */
describe("useUndoableAction under StrictMode", () => {
  const strict = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>
  const action = (label = "Task deleted") => ({ label, commit: vi.fn(), rollback: vi.fn() })

  const mount = () => renderHook(() => useUndoableAction(), { wrapper: strict })

  it("rolls back exactly once on undo and never commits what it rolled back", () => {
    vi.useFakeTimers()
    const { result, unmount } = mount()
    const deleted = action()

    act(() => result.current.run(deleted))
    act(() => result.current.undo())
    expect(deleted.rollback).toHaveBeenCalledTimes(1)
    expect(result.current.pending).toBeNull()

    // A second press on a bar that is already leaving must not roll back again.
    act(() => result.current.undo())
    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS * 2))
    unmount()
    expect(deleted.rollback).toHaveBeenCalledTimes(1)
    expect(deleted.commit).not.toHaveBeenCalled()
  })

  it("commits exactly once when the window closes", () => {
    vi.useFakeTimers()
    const { result, unmount } = mount()
    const deleted = action()

    act(() => result.current.run(deleted))
    expect(result.current.pending).toBe(deleted)
    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS - 1))
    expect(deleted.commit).not.toHaveBeenCalled()

    act(() => vi.advanceTimersByTime(1))
    expect(deleted.commit).toHaveBeenCalledTimes(1)
    expect(result.current.pending).toBeNull()

    unmount()
    expect(deleted.commit).toHaveBeenCalledTimes(1)
    expect(deleted.rollback).not.toHaveBeenCalled()
  })

  it("commits the first action exactly once when a second one supersedes it", () => {
    vi.useFakeTimers()
    const { result } = mount()
    const first = action("Task deleted")
    const second = action("2 tasks deleted")

    act(() => result.current.run(first))
    act(() => result.current.run(second))
    expect(first.commit).toHaveBeenCalledTimes(1)
    expect(second.commit).not.toHaveBeenCalled()
    expect(result.current.pending).toBe(second)

    // The first action's timer must not fire a second commit later, and the
    // second action still gets its own full window.
    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS))
    expect(first.commit).toHaveBeenCalledTimes(1)
    expect(second.commit).toHaveBeenCalledTimes(1)
  })

  it("commits exactly once on unmount", () => {
    vi.useFakeTimers()
    const { result, unmount } = mount()
    const deleted = action()

    act(() => result.current.run(deleted))
    unmount()
    expect(deleted.commit).toHaveBeenCalledTimes(1)

    act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS * 2))
    expect(deleted.commit).toHaveBeenCalledTimes(1)
    expect(deleted.rollback).not.toHaveBeenCalled()
  })
})
