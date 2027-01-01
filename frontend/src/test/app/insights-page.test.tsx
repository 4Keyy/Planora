import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRealtimeResync } from "@/lib/realtime/hooks"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Insights from "@/app/(app)/insights/page"
import { rhythm } from "@/app/(app)/insights/patterns"
import { getTaskStatistics, getStatisticsItems, type TaskStatistics } from "@/lib/task-statistics"
import { addDays } from "@/lib/calendar-date"

vi.mock("@/lib/task-statistics", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/task-statistics")>(),
  getTaskStatistics: vi.fn(),
  getStatisticsItems: vi.fn(),
}))
vi.mock("@/lib/realtime/hooks", () => ({ useFeedSync: vi.fn(), useRealtimeResync: vi.fn() }))
const viewer = vi.hoisted(() => ({ isAuthenticated: true, user: { userId: "owner" } }))
vi.mock("@/store/auth", () => ({ useAuthStore: (read: (s: typeof viewer) => unknown) => read(viewer) }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(location.search) }))
function report(n: 7 | 28): TaskStatistics {
  const end = "2026-03-11"
  return {
    metricVersion: "owner-stock.v2", scope: "ownedVisibleRoots", basis: "currentState", coverage: "snapshot",
    timeZone: "UTC", asOfUtc: end + "T12:00:00Z", from: addDays(end, -n), untilExclusive: end,
    closedInWindow: n, closedToday: 2, closedWithoutTime: 3,
    open: { overdue: 1, today: 0, later: 2, undated: 0 },
    days: Array.from({ length: n }, (_, i) => ({ date: addDays(end, i - n), closed: 1 })),
    snapshot: "sensitive-snapshot",
  }
}
function weeklyReport(closed: number[], end = "2026-03-11", timeZone = "UTC"): TaskStatistics {
  return {
    ...report(28), timeZone, untilExclusive: end, from: addDays(end, -28),
    days: closed.map((n, i) => ({ date: addDays(end, i - 28), closed: n })),
    closedInWindow: closed.reduce((a, b) => a + b, 0),
  }
}
function laterPage(id: string, nextCursor: string | null) {
  return {
    bucket: "later" as const, snapshot: "sensitive-snapshot", total: 2, nextCursor,
    items: [{ id, displayTitle: id, completedAt: null, dueDay: "2026-03-16" }],
  }
}
beforeEach(() => {
  viewer.user.userId = "owner"
  vi.mocked(getTaskStatistics).mockImplementation(async days => report(days))
  vi.mocked(getStatisticsItems).mockImplementation(async (r, filter) => ({
    ...filter, total: 1, snapshot: r.snapshot, nextCursor: null,
    items: [{ id: "task-1", displayTitle: filter.bucket === "overdue" ? "Late draft" : "Archive draft",
      completedAt: null, dueDay: null }],
  }))
})
afterEach(() => {
  cleanup()
  history.replaceState(null, "", "/insights")
  vi.resetAllMocks()
})
describe("Insights", () => {
  it("uses one archive view at a time and returns to the selected week without extra reads", async () => {
    history.replaceState(null, "", "/insights?days=28&bucket=closedDay&date=2026-03-03")
    render(<Insights />)
    await screen.findByText("Archive draft")
    const map = screen.getByRole("button", { name: "Explore 28 days" })
    const table = screen.getByRole("button", { name: "View table" })
    fireEvent.click(map)
    expect(screen.queryByRole("group", { name: "Select a week" })).toBeNull()
    fireEvent.click(table)
    expect(map).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("group", { name: "Daily map" })).toBeNull()
    const day = within(screen.getByRole("table")).getByRole("button", { name: /Mar 3$/ })
    expect(day).toHaveAttribute("aria-pressed", "true")
    fireEvent.keyDown(day, { key: "Escape" })
    expect(table).toHaveFocus()
    const chart = within(screen.getByRole("group", { name: "Select a week" }))
    expect(chart.getByRole("button", { pressed: true })).toHaveAccessibleName(/Feb 25 – Mar 3/)
    expect(getStatisticsItems).toHaveBeenCalledOnce()
  })

  it("scrubs running totals locally, counts only complete days and opens the exact day", async () => {
    const r = report(7)
    r.days = r.days.map((row, i) => ({ ...row, closed: [2, 0, 3, 0, 1, 0, 1][i] }))
    vi.mocked(getTaskStatistics).mockResolvedValue(r)
    render(<Insights />)
    const scrub = await screen.findByRole("slider", { name: "Running total by day" })
    expect(scrub).toHaveAttribute("aria-valuetext", "Tuesday, Mar 10 · 1 closed · 7 in total")
    fireEvent.change(scrub, { target: { value: "2" } })
    expect(scrub).toHaveAttribute("aria-valuetext", "Friday, Mar 6 · 3 closed · 5 in total")
    fireEvent.change(scrub, { target: { value: "3" } })
    expect(scrub).toHaveAttribute("aria-valuetext", "Saturday, Mar 7 · 0 closed · 5 in total")
    expect(location.search).toBe("")
    expect(getStatisticsItems).toHaveBeenCalledOnce()
    fireEvent.change(scrub, { target: { value: "4" } })
    fireEvent.click(screen.getByRole("button", { name: /Open Sunday, Mar 8/ }))
    expect(await screen.findByRole("heading", { name: "Sunday, Mar 8" })).toBeVisible()
    expect(location.search).toBe("?days=7&bucket=closedDay&date=2026-03-08")
    expect(getStatisticsItems).toHaveBeenLastCalledWith(r, { bucket: "closedDay", date: "2026-03-08" },
      expect.any(AbortSignal), undefined)
  })

  it("keeps running totals finite with no tasks, including on an empty open queue", async () => {
    const r = weeklyReport(Array(28).fill(0))
    r.open = { overdue: 0, today: 0, later: 0, undated: 0 }
    vi.mocked(getTaskStatistics).mockResolvedValue(r)
    history.replaceState(null, "", "/insights?days=28")
    render(<Insights />)
    const scrub = await screen.findByRole("slider", { name: "Running total by day" })
    expect(scrub).toHaveAttribute("max", "27")
    fireEvent.change(scrub, { target: { value: "0" } })
    expect(scrub).toHaveAttribute("aria-valuetext", "Wednesday, Feb 11 · 0 closed · 0 in total")
    expect(document.body.innerHTML).not.toMatch(/NaN|Infinity/)
    expect(getStatisticsItems).not.toHaveBeenCalled()
  })

  it("keeps the active report during manual refresh and removes it if access changes", async () => {
    let reject!: () => void
    const pending = new Promise<TaskStatistics>((_, fail) => { reject = () => fail({ response: { status: 403 } }) })
    vi.mocked(getTaskStatistics).mockResolvedValueOnce(report(7)).mockReturnValueOnce(pending)
    render(<Insights />)
    const task = await screen.findByText("Archive draft")
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
    expect(task).toBeVisible()
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled()
    await act(async () => reject())
    expect(screen.queryByText("Archive draft")).toBeNull()
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible()
  })

  it.each([false, true])("moves focus with one explicit scroll, reduced motion %s", async reduced => {
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockClear()
    vi.stubGlobal("matchMedia", () => ({ matches: reduced }))
    try {
      render(<Insights />)
      fireEvent.click(await screen.findByRole("button", { name: /Overdue/ }))
      await waitFor(() => expect(screen.getByRole("heading", { name: "Overdue" })).toHaveFocus())
      expect(scroll).toHaveBeenCalledTimes(1)
      expect(scroll).toHaveBeenCalledWith({ block: "start", behavior: reduced ? "instant" : "smooth" })
    } finally {
      scroll.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it("returns to report navigation without discarding the chosen archive shortcut", async () => {
    vi.mocked(getTaskStatistics).mockResolvedValueOnce({ ...report(7), closedToday: 1 })
    render(<Insights />)
    const today = await screen.findByRole("button", { name: "Today · 1 closed" })
    fireEvent.click(today)
    const back = screen.getByRole("button", { name: "Back to top" })
    back.focus()
    fireEvent.click(back)
    expect(screen.getByRole("navigation", { name: "Report navigation" })).toHaveFocus()
    expect(today).toHaveAttribute("aria-pressed", "true")
    expect(location.search).toBe("?days=7&bucket=closedDay&date=2026-03-11")
    expect(getTaskStatistics).toHaveBeenCalledOnce()
  })

  it("uses one Tab stop per chart and moves by week in the daily map without intercepting shortcuts", async () => {
    history.replaceState(null, "", "/insights?days=28&bucket=closedDay&date=2026-03-03")
    render(<Insights />)
    const chart = await screen.findByRole("group", { name: "Select a week" })
    expect(within(chart).getAllByRole("button").map(b => b.tabIndex)).toEqual([-1, -1, 0, -1])
    fireEvent.click(screen.getByRole("button", { name: "Explore 28 days" }))
    const map = within(screen.getByRole("group", { name: "Daily map" }))
    const days = map.getAllByRole("button")
    expect(days.filter(b => b.tabIndex === 0)).toEqual([days[20]])
    days[20].focus()
    fireEvent.keyDown(days[20], { key: "ArrowUp" })
    expect(days[13]).toHaveFocus()
    expect(location.search).toContain("date=2026-02-24")
    expect(fireEvent.keyDown(days[13], { key: "ArrowLeft", altKey: true })).toBe(true)
    expect(days[13]).toHaveFocus()
    fireEvent.keyDown(days[13], { key: "ArrowDown" })
    expect(days[20]).toHaveFocus()
    fireEvent.keyDown(days[20], { key: "End" })
    expect(days[27]).toHaveFocus()
    expect(days[27].tabIndex).toBe(0)
    expect(days[20].tabIndex).toBe(-1)
    fireEvent.keyDown(days[27], { key: "ArrowRight" })
    expect(days[0]).toHaveFocus()
    expect(location.search).toContain("date=2026-02-11")
    fireEvent.click(screen.getByRole("button", { name: "Hide daily map" }))
    expect(screen.queryByRole("group", { name: "Daily map" })).toBeNull()
  })

  it("compares the same weekdays and drills into the baseline day without changing the pair", async () => {
    const r = weeklyReport([...Array(14).fill(0), 1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0])
    vi.mocked(getTaskStatistics).mockResolvedValue(r)
    history.replaceState(null, "", "/insights?days=28&bucket=closedDay&date=2026-03-04")
    render(<Insights />)
    const compare = within(await screen.findByRole("region", { name: "Compare weeks" }))
    fireEvent.click(compare.getByRole("button", { name: "Compare weekdays" }))
    const rows = compare.getAllByRole("row")
    expect(rows).toHaveLength(8)
    expect(rows[1]).toHaveTextContent(/Wed.*Mar 4.*Feb 25.*−1/)
    expect(rows[2]).toHaveTextContent(/Thu.*Mar 5.*Feb 26.*\+2/)
    expect(rows[3]).toHaveTextContent(/Fri.*0$/)
    expect(getStatisticsItems).not.toHaveBeenCalled()
    fireEvent.click(within(rows[1]).getByRole("button", { name: /Feb 25/ }))
    expect(await screen.findByText("Archive draft")).toBeInTheDocument()
    expect(location.search).toBe("?days=28&bucket=closedDay&date=2026-02-25")
    expect(compare.getByRole("radio", { name: "Mar 4" })).toBeChecked()
    expect(getStatisticsItems).toHaveBeenCalledTimes(1)
  })

  it("returns focus from each expanded chart on Escape without resetting the chosen day", async () => {
    history.replaceState(null, "", "/insights?days=28&bucket=closedDay&date=2026-03-03")
    render(<Insights />)
    for (const name of ["Explore 28 days", "View table", "Compare weekdays"]) {
      const trigger = await screen.findByRole("button", { name })
      fireEvent.click(trigger)
      const region = document.getElementById(trigger.getAttribute("aria-controls")!)!
      const row = region.querySelector("button")!
      row.focus()
      fireEvent.keyDown(row, { key: "Escape" })
      expect(trigger).toHaveFocus()
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(region).toHaveAttribute("inert")
      expect(location.search).toContain("date=2026-03-03")
    }
  })

  it("shows a closure in the report zone and compares calendar dates across the spring clock change", async () => {
    const r = { ...report(7), timeZone: "America/Los_Angeles" }
    vi.mocked(getTaskStatistics).mockResolvedValue(r)
    vi.mocked(getStatisticsItems).mockResolvedValue({
      bucket: "closedDay", date: "2026-03-08", snapshot: r.snapshot, total: 1, nextCursor: null,
      items: [{ id: "local", displayTitle: "Local finish", completedAt: "2026-03-09T06:30:00Z", dueDay: "2026-03-07" }],
    })
    history.replaceState(null, "", "/insights?bucket=closedDay&date=2026-03-08")
    render(<Insights />)
    const row = await screen.findByRole("link", { name: /Local finish/ })
    expect(row).toHaveTextContent("Closed Mar 8")
    expect(row).toHaveTextContent("Due Mar 7")
    expect(row).toHaveTextContent("1 day late")
  })

  it.each([[1, "<0.01%"], [99999, ">99.99%"], [100000, "100%"], [0, "0%"]] as const)(
    "keeps the on-time percentage honest with %i timely and 100000 dated tasks",
    async (timely, label) => {
      const r = report(7)
      r.closedInWindow = 100000
      r.days = r.days.map((row, i) => ({ ...row, closed: i === 0 ? 100000 : 0 }))
      r.deadlines = {
        closedEarly: 0, closedOnDay: timely, closedLate: 100000 - timely, closedUndated: 0,
        overdueOlder: 1, overdueRecent: 0, beyondWeek: 2,
        upcoming: Array.from({ length: 7 }, (_, i) => ({ date: addDays(r.untilExclusive, 1 + i), due: 0 })),
      }
      history.replaceState(null, "", "/insights?bucket=today")
      vi.mocked(getTaskStatistics).mockResolvedValue(r)
      render(<Insights />)
      expect(await screen.findByText(label)).toBeInTheDocument()
    },
  )

  it("compares adjacent full weeks, including zero days, without fetching either list until requested", async () => {
    const user = userEvent.setup()
    const r = weeklyReport([
      0, 0, 0, 0, 0, 0, 0,
      0, 0, 2, 0, 0, 0, 0,
      0, 2, 2, 1, 0, 0, 0,
      1, 0, 0, 0, 0, 0, 1,
    ])
    history.replaceState(null, "", "/insights?days=28&bucket=closedWindow&weekIndex=2")
    vi.mocked(getTaskStatistics).mockResolvedValue(r)
    render(<Insights />)
    const comparison = within(await screen.findByRole("region", { name: "Compare weeks" }))
    const chosen = comparison.getByRole("radio", { name: "Feb 25" })
    expect(chosen).toBeChecked()
    expect(comparison.getByRole("status")).toHaveTextContent("3 more tasks")
    const current = comparison.getByRole("button", { name: /Feb 25 – Mar 3/ })
    expect(current).toHaveTextContent("0.71 per day")
    expect(current).toHaveTextContent("3 active days")
    expect(current).toHaveAttribute("aria-pressed", "true")
    chosen.focus()
    await user.keyboard("{ArrowLeft}")
    expect(comparison.getByRole("radio", { name: "Feb 18" })).toBeChecked()
    expect(comparison.getByRole("status")).toHaveTextContent("2 more tasks")
    expect(comparison.getByRole("button", { name: /Feb 18 – Feb 24/ })).toHaveTextContent("1 active day")
    expect(comparison.getByRole("button", { name: /Feb 11 – Feb 17/ })).toHaveTextContent("0 per day")
    expect(comparison.getByRole("status")).not.toHaveTextContent(/%|NaN|Infinity/)
    await user.click(comparison.getByRole("radio", { name: "Mar 4" }))
    expect(comparison.getByRole("status")).toHaveTextContent("3 fewer tasks")
    expect(getTaskStatistics).toHaveBeenCalledTimes(1)
    expect(getStatisticsItems).toHaveBeenCalledTimes(1)
    for (const [weekIndex, label] of [[3, "Mar 4 – Mar 10"], [2, "Feb 25 – Mar 3"]] as const) {
      await user.click(comparison.getByRole("button", { name: new RegExp(label) }))
      expect(location.search).toBe("?days=28&bucket=closedWindow&weekIndex=" + weekIndex)
      expect(getStatisticsItems).toHaveBeenLastCalledWith(r, { bucket: "closedWindow", weekIndex },
        expect.any(AbortSignal), undefined)
      await waitFor(() => expect(screen.getByRole("heading", { name: label })).toHaveFocus())
      expect(comparison.getByRole("radio", { name: "Mar 4" })).toBeChecked()
    }
    expect(getTaskStatistics).toHaveBeenCalledTimes(1)
  })

  it("keeps an empty week pair honest and follows archive bar selections", async () => {
    const r = weeklyReport(Array(28).fill(0))
    vi.mocked(getTaskStatistics).mockResolvedValue(r)
    history.replaceState(null, "", "/insights?days=28")
    render(<Insights />)
    const comparison = within(await screen.findByRole("region", { name: "Compare weeks" }))
    expect(comparison.getAllByRole("radio")).toHaveLength(3)
    expect(comparison.getByRole("status")).toHaveTextContent("No tasks remain closed in either week")
    fireEvent.click(within(screen.getByRole("group", { name: "Select a week" })).getAllByRole("button")[0])
    expect(comparison.getByRole("radio", { name: "Feb 18" })).toBeChecked()
    const first = comparison.getByRole("button", { name: /Feb 11 – Feb 17/ })
    expect(first).toHaveTextContent("0 active days")
    expect(first).toHaveAttribute("aria-pressed", "true")
    expect(getStatisticsItems).not.toHaveBeenCalled()
    expect(screen.getByText("No tasks in this selection.")).toBeVisible()
  })

  it("recalculates the comparison from the replacement snapshot when the report zone changes", async () => {
    history.replaceState(null, "", "/insights?days=28&bucket=closedWindow&weekIndex=3")
    const next = weeklyReport([...Array(21).fill(0), 1, 0, 0, 0, 0, 0, 0], "2026-03-12", "Pacific/Kiritimati")
    vi.mocked(getTaskStatistics).mockResolvedValueOnce(report(28)).mockResolvedValueOnce({ ...next, snapshot: "replacement" })
    render(<Insights />)
    const panel = await screen.findByRole("region", { name: "Compare weeks" })
    expect(within(panel).getByRole("status")).toHaveTextContent("7 tasks")
    fireEvent.click(within(panel).getByRole("radio", { name: "Feb 18" }))
    act(() => vi.mocked(useRealtimeResync).mock.lastCall![0]())
    const radio = await screen.findByRole("radio", { name: "Mar 5" })
    expect(radio).toBeChecked()
    const replacement = within(screen.getByRole("region", { name: "Compare weeks" }))
    expect(replacement.getByRole("status")).toHaveTextContent("1 more task")
    expect(replacement.getByRole("button", { name: /Mar 5 – Mar 11/ })).toHaveTextContent("0.14 per day")
    expect(screen.queryByRole("radio", { name: "Feb 18" })).toBeNull()
  })

  it("keeps the comparison after hiding private rows and returning to the same calendar", async () => {
    history.replaceState(null, "", "/insights?days=28&bucket=closedWindow&weekIndex=3")
    const visibility = vi.spyOn(document, "visibilityState", "get")
    try {
      render(<Insights />)
      const radio = await screen.findByRole("radio", { name: "Feb 18" })
      fireEvent.click(radio)
      expect(radio).toBeChecked()
      visibility.mockReturnValue("hidden")
      fireEvent(document, new Event("visibilitychange"))
      expect(screen.queryByRole("region", { name: "Compare weeks" })).toBeNull()
      visibility.mockReturnValue("visible")
      fireEvent(document, new Event("visibilitychange"))
      expect(await screen.findByRole("radio", { name: "Feb 18" })).toBeChecked()
      expect(getTaskStatistics).toHaveBeenCalledTimes(2)
    } finally { visibility.mockRestore() }
  })

  it.each([7, 28] as const)("keeps a deadline that rolled into today and corrects the URL (%i days)", async days => {
    history.replaceState(null, "", "/insights?days=" + days + "&bucket=dueDay&date=2026-03-11")
    render(<Insights />)
    expect(await screen.findByText("The selected deadline is today.")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Due today" })).toBeVisible()
    expect(location.search).toBe("?days=" + days + "&bucket=today")
  })

  it("rebuilds the whole expanded list in the new snapshot after a background refresh", async () => {
    history.replaceState(null, "", "/insights?bucket=later")
    let revision = "first"
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    vi.mocked(getTaskStatistics).mockImplementation(async () => ({ ...report(7), snapshot: revision }))
    vi.mocked(getStatisticsItems).mockImplementation(async (r, filter, _signal, cursor) => {
      if (cursor && cursor !== r.snapshot) throw new Error("mixed snapshots")
      if (cursor && r.snapshot === "second") await pending
      const id = r.snapshot + (cursor ? "-2" : "-1")
      return { ...filter, total: 2, snapshot: r.snapshot, nextCursor: cursor ? null : r.snapshot,
        items: [{ id, displayTitle: id, dueDay: null, completedAt: null }] }
    })
    render(<Insights />)
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }))
    await screen.findByText("first-2")
    revision = "second"
    act(() => vi.mocked(useRealtimeResync).mock.lastCall![0]())
    await waitFor(() => expect(getStatisticsItems).toHaveBeenCalledTimes(4))
    expect(screen.queryByText("first-1")).toBeNull()
    expect(screen.queryByText("first-2")).toBeNull()
    expect(document.querySelector('a[href="/branch/first-1"]')).toBeNull()
    await act(async () => release())
    expect(await screen.findByText("second-2")).toBeInTheDocument()
    expect(screen.getByText("second-1")).toBeInTheDocument()
    expect(screen.queryByText("first-1")).toBeNull()
  })

  it("removes old task titles on an account switch before the second report arrives", async () => {
    const { rerender } = render(<Insights />)
    await screen.findByText("Archive draft")
    vi.mocked(getTaskStatistics).mockReturnValueOnce(new Promise(() => {}))
    viewer.user.userId = "another"
    rerender(<Insights />)
    expect(screen.queryByText("Archive draft")).toBeNull()
    expect(screen.getByText("Loading archive…")).toBeInTheDocument()
  })

  it("counts zeros in the median and keeps runs within the window", () => {
    const r = report(7)
    r.days = r.days.map((row, i) => ({ ...row, closed: [2, 1, 2, 0, 0, 0, 2][i] }))
    expect(rhythm(r)).toEqual({ average: 1, median: 1, longest: 3, current: 1 })
    const month = report(28)
    month.days = month.days.map((row, i) => ({ ...row, closed: i < 14 ? 3 : 0 }))
    month.closedInWindow = 42
    expect(rhythm(month)).toEqual({ average: 1.5, median: 1.5, longest: 14, current: 0 })
  })

  it("uses only dated closures in the on-time fraction and opens the corresponding list", async () => {
    const r = report(7)
    r.deadlines = {
      closedEarly: 2, closedOnDay: 1, closedLate: 1, closedUndated: 3, overdueOlder: 1, overdueRecent: 0,
      beyondWeek: 1, upcoming: Array.from({ length: 7 }, (_, i) => ({
        date: addDays(r.untilExclusive, 1 + i), due: Number(i === 6),
      })),
    }
    vi.mocked(getTaskStatistics).mockResolvedValue(r)
    render(<Insights />)
    expect(await screen.findByText("75%")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /After the due date/ }))
    expect(location.search).toContain("bucket=closedLate")
    fireEvent.click(screen.getByRole("button", { name: /Mar 18 · 1 due/ }))
    await waitFor(() => expect(getStatisticsItems).toHaveBeenLastCalledWith(
      r, { bucket: "dueDay", date: "2026-03-18" }, expect.any(AbortSignal), undefined,
    ))
    expect(location.search).toContain("date=2026-03-18")
  })

  it("does not display a percentage for an empty denominator", async () => {
    const r = report(7)
    r.deadlines = {
      closedEarly: 0, closedOnDay: 0, closedLate: 0, closedUndated: 7, overdueOlder: 1, overdueRecent: 0,
      beyondWeek: 2, upcoming: Array.from({ length: 7 }, (_, i) => ({ date: addDays(r.untilExclusive, 1 + i), due: 0 })),
    }
    history.replaceState(null, "", "/insights?bucket=overdueOlder")
    vi.mocked(getTaskStatistics).mockResolvedValue(r)
    render(<Insights />)
    expect(await screen.findByText("No dated tasks closed in this window.")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "7+ days late" })).toBeVisible()
    expect(screen.queryByText(/\d%/)).toBeNull()
  })

  it("appends variable pages and focuses the first item on the next page", async () => {
    history.replaceState(null, "", "/insights?bucket=later")
    vi.mocked(getStatisticsItems).mockResolvedValueOnce(laterPage("One", "sensitive-cursor"))
      .mockResolvedValueOnce(laterPage("Two", null))
    render(<Insights />)
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }))
    const second = await screen.findByRole("link", { name: /^Two/ })
    expect(second).toHaveTextContent("Due Mar 16")
    await waitFor(() => expect(second).toHaveFocus())
    expect(screen.getByText("2 of 2 tasks")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull()
    expect(location.search).not.toContain("sensitive")
  })

  it("cancels the next page without losing rows and ignores its late response", async () => {
    history.replaceState(null, "", "/insights?bucket=later")
    let finish!: (value: ReturnType<typeof laterPage>) => void
    const request = vi.mocked(getStatisticsItems).mockResolvedValueOnce(laterPage("One", "next"))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce(laterPage("Two", null))
    render(<Insights />)
    const button = await screen.findByRole("button", { name: "Show more" })
    button.focus()
    fireEvent.click(button)
    fireEvent.click(screen.getByRole("button", { name: "Cancel loading" }))
    expect(request.mock.calls[1][2].aborted).toBe(true)
    expect(button).toHaveFocus()
    expect(button).toHaveAccessibleName("Show more")
    expect(screen.getByText("1 of 2 tasks")).toBeInTheDocument()
    fireEvent.click(button)
    expect(await screen.findByText("Two")).toBeInTheDocument()
    await act(async () => finish(laterPage("Cancelled task", null)))
    expect(screen.queryByText("Cancelled task")).toBeNull()
    expect(screen.getByText("One")).toBeInTheDocument()
    expect(request.mock.calls.map(call => call[3])).toEqual([undefined, "next", "next"])
  })

  it("retries the next page in place without stealing focus from a previous row", async () => {
    history.replaceState(null, "", "/insights?bucket=later")
    const request = vi.mocked(getStatisticsItems).mockResolvedValueOnce(laterPage("One", "next"))
      .mockRejectedValueOnce({ response: { status: 503 } })
      .mockResolvedValueOnce(laterPage("Two", null))
    render(<Insights />)
    const first = await screen.findByRole("link", { name: /^One/ })
    fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    const retry = await screen.findByRole("button", { name: "Retry loading" })
    expect(first).toBeInTheDocument()
    expect(screen.getByText(/1 of 2 tasks.*load more/)).toBeInTheDocument()
    fireEvent.click(retry)
    first.focus()
    expect(await screen.findByText("Two")).toBeInTheDocument()
    await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
    expect(first).toHaveFocus()
    expect(request.mock.calls.map(call => call[3])).toEqual([undefined, "next", "next"])
  })

  it("removes all pages if access changes while loading more", async () => {
    history.replaceState(null, "", "/insights?bucket=later")
    vi.mocked(getStatisticsItems).mockResolvedValueOnce(laterPage("Private", "next"))
      .mockRejectedValueOnce({ response: { status: 403 } })
    render(<Insights />)
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }))
    expect(await screen.findByRole("button", { name: "Refresh report" })).toBeInTheDocument()
    expect(screen.queryByText("Private")).toBeNull()
    expect(screen.queryByRole("button", { name: "Retry loading" })).toBeNull()
  })

  it("drops the entire selection on a repeated row between pages", async () => {
    history.replaceState(null, "", "/insights?bucket=later")
    const first = { bucket: "later" as const, snapshot: "sensitive-snapshot", total: 2,
      items: [{ id: "a", displayTitle: "Old task", completedAt: null, dueDay: "2026-03-16" }] }
    vi.mocked(getStatisticsItems).mockResolvedValueOnce({ ...first, nextCursor: "next" })
      .mockResolvedValueOnce({ ...first, nextCursor: null })
    render(<Insights />)
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }))
    expect(await screen.findByRole("button", { name: "Refresh report" })).toBeInTheDocument()
    expect(screen.queryByText("Old task")).toBeNull()
  })

  it("skips an empty selection and moves focus to the next requested list", async () => {
    history.replaceState(null, "", "/insights?bucket=today")
    render(<Insights />)
    expect(await screen.findByText("No tasks in this selection.")).toBeInTheDocument()
    expect(getStatisticsItems).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /Overdue/ }))
    expect(await screen.findByText("Late draft")).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("heading", { name: "Overdue" })).toHaveFocus())
  })

  it("uses the chosen deadline, navigates by keyboard and keeps capability headers out of browser history", async () => {
    history.replaceState(null, "", "/insights?bucket=overdue")
    render(<Insights />)
    const link = await screen.findByRole("link", { name: /Late draft/ })
    expect(link).toHaveAttribute("href", "/branch/task-1")
    const bar = screen.getAllByRole("button", { name: /1 closed task/ })[0]
    expect(fireEvent.keyDown(bar, { key: "ArrowLeft", altKey: true })).toBe(true)
    expect(fireEvent.keyDown(bar, { key: "ArrowRight", altKey: true })).toBe(true)
    expect(location.search).toBe("?bucket=overdue")
    fireEvent.click(bar)
    fireEvent.keyDown(bar, { key: "End" })
    await waitFor(() => expect(getStatisticsItems).toHaveBeenLastCalledWith(
      expect.anything(), { bucket: "closedDay", date: "2026-03-10" }, expect.any(AbortSignal), undefined,
    ))
    expect(location.search).not.toContain("sensitive")
    expect(screen.queryByText("Late draft")).toBeNull()
  })
  it("requests four full weeks and exposes the same 28 daily values in the table", async () => {
    render(<Insights />)
    await screen.findByText("Archive draft")
    expect(screen.queryByRole("region", { name: "Compare weeks" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "28 days" }))
    await waitFor(() => expect(getTaskStatistics).toHaveBeenCalledWith(28, expect.any(AbortSignal)))
    fireEvent.click(await screen.findByRole("button", { name: "Explore 28 days" }))
    const grid = screen.getByRole("group", { name: "Daily map" })
    expect(grid.querySelectorAll("button")).toHaveLength(28)
    fireEvent.click(grid.querySelectorAll("button")[27])
    expect(location.search).toContain("date=2026-03-10")
    fireEvent.click(await screen.findByRole("button", { name: "View table" }))
    expect(screen.getByText("28 of 28")).toBeInTheDocument()
    expect(screen.getByText("Daily peak").nextElementSibling).toHaveTextContent("1")
    expect(screen.getAllByRole("row")).toHaveLength(30)
    expect(screen.queryByText(/previous period/i)).toBeNull()
  })
  it("does not present a network failure as an empty period", async () => {
    vi.mocked(getTaskStatistics).mockRejectedValueOnce(new Error("network"))
    render(<Insights />)
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Archive draft")).toBeInTheDocument()
  })
  it("drops stale detail and requires a fresh summary even if the total did not change", async () => {
    vi.mocked(getStatisticsItems).mockRejectedValueOnce({ response: { status: 409 } })
    render(<Insights />)
    fireEvent.click(await screen.findByRole("button", { name: "Refresh report" }))
    expect(await screen.findByText("Archive draft")).toBeVisible()
    expect(getTaskStatistics).toHaveBeenCalledTimes(2)
  })
})
