import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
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
    const response = (id: string, nextCursor: string | null) => ({
      bucket: "later" as const, snapshot: "sensitive-snapshot", total: 2, nextCursor,
      items: [{ id, displayTitle: id, completedAt: null, dueDay: "2026-03-16" }],
    })
    vi.mocked(getStatisticsItems).mockResolvedValueOnce(response("One", "sensitive-cursor"))
      .mockResolvedValueOnce(response("Two", null))
    render(<Insights />)
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }))
    const second = await screen.findByRole("link", { name: /^Two/ })
    expect(second).toHaveTextContent("Due Mar 16")
    await waitFor(() => expect(second).toHaveFocus())
    expect(screen.getByText("2 of 2 tasks")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull()
    expect(location.search).not.toContain("sensitive")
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
