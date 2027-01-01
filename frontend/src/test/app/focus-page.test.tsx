import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Focus from "@/app/(app)/focus/page"
import { useFeedSync } from "@/lib/realtime/hooks"
import * as calendar from "@/lib/calendar-date"
import { addDays, endOfWeek, localDay, viewerTimeZone } from "@/lib/calendar-date"
import { getFocus, sendFocusCommand, type FocusReport, type FocusSession } from "@/lib/focus"
import { getTaskStatistics, getStatisticsItems, type TaskStatistics } from "@/lib/task-statistics"
import { setDemoSession } from "@/lib/demo/flag"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"

vi.mock("@/lib/focus", async original => ({
  ...await original<typeof import("@/lib/focus")>(), getFocus: vi.fn(), sendFocusCommand: vi.fn(),
}))
vi.mock("@/lib/task-statistics", async original => ({
  ...await original<typeof import("@/lib/task-statistics")>(), getTaskStatistics: vi.fn(), getStatisticsItems: vi.fn(),
}))
vi.mock("@/lib/realtime/hooks", () => ({ useFeedSync: vi.fn(), useRealtimeResync: vi.fn() }))

const open = { overdue: 0, today: 2, later: 0, undated: 0 }
const zone = viewerTimeZone()!
function report(active: FocusSession | null = null): FocusReport {
  const end = localDay()
  return {
    active, asOfUtc: new Date().toISOString(), timeZone: zone, revision: 3, totalSeconds: 30,
    from: addDays(end, -6), untilExclusive: addDays(end, 1),
    days: Array.from({ length: 7 }, (_, i) => ({ date: addDays(end, i - 6), seconds: i === 6 ? 30 : 0 })),
    sessions: [], hasMore: false, plan: null,
  }
}
function session(): FocusSession {
  return {
    id: "session-a", taskId: "task-a", displayTitle: "Draft", status: "running", canResume: false,
    startedAtUtc: new Date().toISOString(), runningSinceUtc: new Date().toISOString(), endedAtUtc: null, seconds: 61,
  }
}
const read = vi.mocked(getFocus)
const write = vi.mocked(sendFocusCommand)
const stats = vi.mocked(getTaskStatistics)
const items = vi.mocked(getStatisticsItems)
const button = (name: string) => screen.findByRole("button", { name })
beforeEach(() => {
  useAuthStore.setState({
    user: { userId: "viewer", firstName: "Alex", lastName: "T", email: "viewer@example.test" }, isAuthenticated: true,
  })
  read.mockResolvedValue(report())
  write.mockResolvedValue({ revision: 4, replayed: false })
  stats.mockResolvedValue({ open, snapshot: "private-version" } as TaskStatistics)
  items.mockImplementation(async (r, f, signal, cursor) => ({
    ...f, total: 2, snapshot: r.snapshot, nextCursor: cursor ? null : "private-cursor",
    items: [{ id: cursor ? "task-b" : "task-a", displayTitle: cursor ? "Review" : "Draft",
      dueDay: localDay(), completedAt: null }],
  }))
})
afterEach(() => {
  cleanup()
  setDemoSession(false)
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.useRealTimers()
})

describe("private focus and weekly plan", () => {
  it("only requests eligible tasks when choosing one and never leaks cursors into the page", async () => {
    render(<Focus />)
    const choose = await button("Choose task")
    expect(stats).not.toHaveBeenCalled()
    fireEvent.click(choose)
    fireEvent.click(await screen.findByRole("radio", { name: /Draft/ }))
    fireEvent.click(await button("Start timer"))
    await waitFor(() => expect(write).toHaveBeenCalledWith({
      action: "start", taskId: "task-a", commandId: expect.any(String), expectedRevision: 3,
    }, zone, expect.any(AbortSignal)))
    expect(read).toHaveBeenCalledTimes(2)
    expect(document.body.innerHTML + location.href).not.toContain("private-")
  })

  it("freezes both selections across pages of the same snapshot", async () => {
    render(<Focus />)
    fireEvent.click(await button("Plan this week"))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Draft/ }))
    fireEvent.click(await button("Load more"))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Review/ }))
    expect(items).toHaveBeenLastCalledWith(expect.anything(), { bucket: "today" }, expect.any(AbortSignal), "private-cursor")
    fireEvent.click(await button("Save plan"))
    await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({
      action: "plan", taskIds: ["task-a", "task-b"], expectedRevision: 3,
    }), zone, expect.any(AbortSignal)))
  })

  it("reviews the whole draft across deadlines and can undo a removal before saving", async () => {
    stats.mockResolvedValue({ open: { ...open, today: 1, undated: 1 }, snapshot: "live" } as TaskStatistics)
    items.mockImplementation(async (r, f) => ({
      ...f, total: 1, snapshot: r.snapshot, nextCursor: null,
      items: [{ id: f.bucket, displayTitle: f.bucket === "today" ? "Draft" : "Review", dueDay: null, completedAt: null }],
    }))
    render(<Focus />)
    fireEvent.click(await button("Plan this week"))
    fireEvent.click(await screen.findByRole("checkbox", { name: "Draft" }))
    fireEvent.click(await button("No due date · 1"))
    fireEvent.click(await screen.findByRole("checkbox", { name: "Review" }))
    fireEvent.click(await button("Review selection"))
    const first = screen.getByRole("checkbox", { name: "Draft" })
    const second = screen.getByRole("checkbox", { name: "Review" })
    first.focus()
    fireEvent.click(first)
    expect(first).toHaveFocus()
    fireEvent.click(second)
    expect(await button("Save plan")).toBeDisabled()
    fireEvent.click(first)
    fireEvent.click(await button("Back to tasks"))
    expect(screen.queryByRole("checkbox", { name: "Draft" })).toBeNull()
    expect(screen.getByRole("checkbox", { name: "Review" })).not.toBeChecked()
    expect(items).toHaveBeenCalledTimes(2)
    fireEvent.click(await button("Save plan"))
    await waitFor(() => expect(write.mock.calls[0][0]).toMatchObject({ action: "plan", taskIds: ["today"] }))
  })

  it("revalidates expired selections by ID and discards titles from the old snapshot", async () => {
    render(<Focus />)
    fireEvent.click(await button("Plan this week"))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Draft/ }))
    items.mockRejectedValueOnce({ response: { status: 409 } })
    fireEvent.click(await button("Load more"))
    const refresh = await button("Reload tasks")
    expect(screen.queryByText("Draft")).toBeNull()
    items.mockResolvedValueOnce({ bucket: "today", snapshot: "fresh", total: 2, nextCursor: "second",
      items: [{ id: "task-c", displayTitle: "Draft", dueDay: localDay(), completedAt: null }] })
    fireEvent.click(refresh)
    expect(await screen.findByRole("checkbox", { name: /Draft/ })).not.toBeChecked()
    expect(stats).toHaveBeenCalledTimes(2)
  })

  it.each([true, false])("rechecks the timer choice after a failed page and only restores a live match (%s)", async eligible => {
    render(<Focus />)
    fireEvent.click(await button("Choose task"))
    fireEvent.click(await screen.findByRole("radio", { name: /Draft/ }))
    items.mockRejectedValueOnce(new Error("offline"))
    const more = await button("Load more")
    more.focus()
    fireEvent.click(more)
    const reload = await button("Reload tasks")
    await waitFor(() => expect(reload).toHaveFocus())
    expect(screen.queryByText(/Draft/)).toBeNull()
    expect(await button("Start timer")).toBeDisabled()

    stats.mockResolvedValueOnce({ open: { ...open, today: 1 }, snapshot: "fresh" } as TaskStatistics)
    items.mockResolvedValueOnce({ bucket: "today", snapshot: "fresh", total: 1, nextCursor: null,
      items: [{ id: eligible ? "task-a" : "other", displayTitle: "Revised", dueDay: localDay(), completedAt: null }] })
    fireEvent.click(reload)
    const row = await screen.findByRole("radio", { name: /Revised/ })
    expect(screen.queryByText(/Draft/)).toBeNull()
    expect(write).not.toHaveBeenCalled()
    if (eligible) {
      expect(row).toBeChecked()
      fireEvent.click(await button("Start timer"))
      await waitFor(() => expect(write).toHaveBeenCalledWith(
        expect.objectContaining({ action: "start", taskId: "task-a" }), zone, expect.any(AbortSignal)))
    } else {
      expect(row).not.toBeChecked()
      expect(await button("Start timer")).toBeDisabled()
      expect(screen.getByText(/selected task is no longer available/i)).toBeInTheDocument()
      fireEvent.click(row)
      expect(screen.queryByText(/selected task is no longer available/i)).toBeNull()
      expect(await button("Start timer")).toBeEnabled()
    }
  })

  it("switches directly to another task without issuing a separate stop", async () => {
    read.mockResolvedValue(report(session()))
    render(<Focus />)
    fireEvent.click(await button("Switch task"))
    expect(await screen.findByRole("radio", { name: /Draft/ })).toBeDisabled()
    fireEvent.click(await button("Load more"))
    fireEvent.click(await screen.findByRole("radio", { name: /Review/ }))
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Switch timer" }))
    await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({
      action: "switch", taskId: "task-b", sessionId: "session-a",
    }), zone, expect.any(AbortSignal)))
    expect(write).toHaveBeenCalledTimes(1)
  })

  it("reuses the command id after an unknown result and disables repeated clicks", async () => {
    read.mockResolvedValue(report(session()))
    write.mockRejectedValueOnce(new Error("network"))
    render(<Focus />)
    const pause = await button("Pause")
    fireEvent.click(pause)
    fireEvent.click(pause)
    fireEvent.click(await button("Retry save"))
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
    expect(write).toHaveBeenCalledTimes(2)
    expect(write.mock.calls[0][0]).toEqual(write.mock.calls[1][0])
    expect(write.mock.calls[1][0]).toMatchObject({ action: "pause", sessionId: "session-a" })
  })

  it("keeps the active task visible in the plan and marks only its pending pause as busy", async () => {
    const value = report(session())
    value.plan = { id: "p", from: value.from, untilExclusive: value.untilExclusive, timeZone: zone, completed: 0, total: 1,
      items: [{ taskId: "TASK-A", displayTitle: "Draft", completed: false }] }
    read.mockResolvedValueOnce(value)
    write.mockImplementationOnce(() => new Promise(() => {}))
    render(<Focus />)
    expect(await screen.findByRole("link", { name: /Draft.*Running/i })).toBeInTheDocument()
    const pause = await button("Pause")
    fireEvent.click(pause)
    expect(pause).toHaveAttribute("aria-busy", "true")
    expect(pause).toBeDisabled()
    expect(await button("Stop")).not.toHaveAttribute("aria-busy")
    expect(write).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])("restores keyboard focus after pause unless the reader moved on (moved: %s)", async moved => {
    let finish!: (value: FocusReport) => void
    read.mockResolvedValueOnce(report(session())).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(<Focus />)
    const pause = await button("Pause")
    pause.focus()
    fireEvent.click(pause)
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
    const dashboard = screen.getByRole("link", { name: /Dashboard/ })
    if (moved) dashboard.focus()
    const paused = report({ ...session(), status: "paused", canResume: true, runningSinceUtc: null })
    await act(async () => finish({ ...paused, revision: 4 }))
    const resume = await button("Resume")
    expect(moved ? dashboard : resume).toHaveFocus()
  })

  it.each([404, 409])("reconciles a %i without replaying or retaining the old title", async status => {
    read.mockResolvedValueOnce(report(session()))
    write.mockRejectedValueOnce({ isAxiosError: true, response: { status } })
    render(<Focus />)
    fireEvent.click(await button("Stop"))
    expect(await button("Choose task")).toBeInTheDocument()
    expect(screen.queryByText("Draft")).toBeNull()
    expect(write).toHaveBeenCalledTimes(1)
  })

  it("shows a fixed plan denominator and asks before deleting the plan", async () => {
    const value = report()
    value.plan = {
      id: "plan-1", from: value.from, untilExclusive: value.untilExclusive, timeZone: zone, completed: 1, total: 2,
      items: [{ taskId: "a", displayTitle: "Draft", completed: true }, { taskId: "b", displayTitle: "Review", completed: false }],
    }
    read.mockResolvedValueOnce(value)
    render(<Focus />)
    expect(await screen.findByText(/1 of 2 closed/)).toBeInTheDocument()
    fireEvent.click(await button("Delete plan"))
    expect(write).not.toHaveBeenCalled()
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(write.mock.calls[0][0].action).toBe("deletePlan"))
    expect(await button("Plan this week")).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("heading", { name: "Weekly plan" })).toHaveFocus())
  })

  it("brings focus to the timer after deleting the active session", async () => {
    read.mockResolvedValueOnce(report(session()))
    render(<Focus />)
    fireEvent.click(await button("Delete active session"))
    const confirm = within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" })
    confirm.focus()
    fireEvent.click(confirm)
    await button("Choose task")
    await waitFor(() => expect(screen.getByRole("heading", { name: /What will you focus on/ })).toHaveFocus())
    expect(write.mock.calls[0][0]).toMatchObject({ action: "delete", sessionId: "session-a" })
  })

  it("hides private titles after a denied save and offers an explicit refresh", async () => {
    read.mockResolvedValueOnce(report(session()))
    write.mockRejectedValueOnce({ isAxiosError: true, response: { status: 403 } })
    render(<Focus />)
    fireEvent.click(await button("Pause"))
    const retry = await button("Try again")
    expect(screen.queryByText("Draft")).toBeNull()
    expect(read).toHaveBeenCalledTimes(1)
    fireEvent.click(retry)
    expect(await button("Choose task")).toBeInTheDocument()
    expect(write).toHaveBeenCalledTimes(1)
  })

  it("resyncs a suspended timer on return and does not advance paused seconds", async () => {
    read.mockResolvedValueOnce(report({ ...session(), status: "paused", canResume: true, runningSinceUtc: null }))
    render(<Focus />)
    await button("Resume")
    vi.useFakeTimers()
    await act(() => vi.advanceTimersByTimeAsync(4000))
    expect(screen.getByRole("timer")).toHaveTextContent("00:01:01")
    vi.useRealTimers()
    fireEvent(document, new Event("visibilitychange"))
    expect(await button("Choose task")).toBeInTheDocument()
  })

  it("discards a delayed private report on account change", async () => {
    let finish!: (value: FocusReport) => void
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(<Focus />)
    const signal = read.mock.calls[0][1]
    await act(async () => {
      advanceSessionEpoch()
      useAuthStore.setState({ user: { ...useAuthStore.getState().user!, userId: "other" } })
      finish(report(session()))
    })
    expect(signal.aborted).toBe(true)
    expect(screen.queryByText("Draft")).toBeNull()
    expect(await button("Choose task")).toBeInTheDocument()
  })

  it("restores 15 selections across Sunday midnight and requires a new-week confirmation before posting", async () => {
    const day = vi.spyOn(calendar, "localDay").mockReturnValue("2026-03-08")
    read.mockImplementation(async () => report())
    const rows = Array.from({ length: 15 }, (_, i) => ({
      id: "task-" + i, displayTitle: "Page " + (i + 1), dueDay: null, completedAt: null,
    }))
    stats.mockResolvedValue({ open: { ...open, today: 15 }, snapshot: "live" } as TaskStatistics)
    items.mockResolvedValue({ bucket: "today", items: rows, snapshot: "live", total: 15, nextCursor: null })
    render(<Focus />)
    fireEvent.click(await button("Plan this week"))
    for (const control of await screen.findAllByRole("checkbox")) fireEvent.click(control)
    expect(await screen.findByText("15 of 50 selected")).toBeInTheDocument()
    day.mockReturnValue("2026-03-09")
    fireEvent.click(await button("Save plan"))
    const confirm = await button("Save for new week")
    await waitFor(() => expect(confirm).toBeEnabled())
    expect(write).not.toHaveBeenCalled()
    expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(15)
    fireEvent.click(confirm)
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    expect(write.mock.calls[0][0]).toMatchObject({
      action: "plan", taskIds: rows.map(r => r.id), expectedWeekStart: "2026-03-09",
    })
  })

  it("returns to the plan trigger when a tap opened it without first focusing the button", async () => {
    render(<Focus />)
    const trigger = await button("Plan this week")
    fireEvent.click(trigger)
    const cancel = await button("Cancel")
    act(() => cancel.focus())
    fireEvent.click(cancel)
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(write).not.toHaveBeenCalled()
  })

  it("keeps only draft IDs on a failed second page and restores them after fresh validation", async () => {
    render(<Focus />)
    fireEvent.click(await button("Plan this week"))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Draft/ }))
    items.mockRejectedValueOnce({ response: { status: 503 } })
    fireEvent.click(await button("Load more"))
    const refresh = await button("Reload tasks")
    expect(screen.queryByText("Draft")).toBeNull()
    items.mockResolvedValueOnce({ bucket: "today", snapshot: "fresh", total: 2, nextCursor: "second",
      items: [{ id: "task-a", displayTitle: "Updated task", dueDay: localDay(), completedAt: null }] })
    fireEvent.click(refresh)
    expect(await screen.findByRole("checkbox", { name: /Updated task/ })).toBeChecked()
    expect(screen.queryByText("Draft")).toBeNull()
    expect(write).not.toHaveBeenCalled()
    fireEvent.click(await button("Save plan"))
    await waitFor(() => expect(write.mock.calls[0][0]).toMatchObject({ taskIds: ["task-a"] }))
  })

  it("rechecks a plan draft after hiding and restores only eligible items without storing their titles", async () => {
    render(<Focus />)
    fireEvent.click(await button("Plan this week"))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Draft/ }))
    fireEvent.click(await button("Load more"))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Review/ }))
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    fireEvent(document, new Event("visibilitychange"))
    expect(screen.queryByText("Review")).toBeNull()
    items.mockResolvedValueOnce({ snapshot: "fresh", bucket: "today", total: 1, nextCursor: null,
      items: [{ id: "task-a", displayTitle: "Revised", dueDay: localDay(), completedAt: null }] })
    stats.mockResolvedValueOnce({ open: { ...open, today: 1 }, snapshot: "fresh" } as TaskStatistics)
    visibility.mockReturnValue("visible")
    fireEvent(document, new Event("visibilitychange"))
    expect(await screen.findByRole("checkbox", { name: /Revised/ })).toBeChecked()
    expect(screen.queryByText("Review")).toBeNull()
    expect(await screen.findByText(/Unavailable selections removed: 2/)).toBeInTheDocument()
    expect(write).not.toHaveBeenCalled()
    fireEvent.click(await button("Save plan"))
    await waitFor(() => expect(write.mock.calls[0][0]).toMatchObject({
      action: "plan", taskIds: ["task-a"], expectedWeekStart: addDays(endOfWeek(localDay()), -6),
    }))
  })

  it("restores selection across pages on an unrelated feed event but never across accounts", async () => {
    render(<Focus />)
    fireEvent.click(await button("Plan this week"))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Draft/ }))
    fireEvent.click(await button("Load more"))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Review/ }))
    await act(async () => vi.mocked(useFeedSync).mock.calls.at(-1)![0]({
      actorId: "other", action: "updated", taskId: "unrelated", timestamp: new Date().toISOString(),
    }))
    expect(await screen.findByText("2 of 50 selected")).toBeInTheDocument()
    expect(await screen.findByRole("checkbox", { name: /Draft/ })).toBeChecked()
    await act(async () => {
      advanceSessionEpoch()
      useAuthStore.setState({ user: { ...useAuthStore.getState().user!, userId: "someone-else" } })
    })
    expect(await button("Plan this week")).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(write).not.toHaveBeenCalled()
  })

  it("offers stop and switch for a closed task and resume only once it reopens", async () => {
    const paused = { ...session(), status: "paused" as const, runningSinceUtc: null }
    read.mockResolvedValueOnce(report(paused)).mockResolvedValue(report({ ...paused, canResume: true }))
    render(<Focus />)
    expect(await button("Stop")).toBeEnabled()
    expect(await button("Switch task")).toBeEnabled()
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull()
    fireEvent.click(await button("Refresh"))
    expect(await button("Resume")).toBeEnabled()
    expect(write).not.toHaveBeenCalled()
  })

  it("retries a plan with the original week and command id and never resubmits after a conflict", async () => {
    write.mockRejectedValueOnce(new Error("lost")).mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    render(<Focus />)
    fireEvent.click(await button("Plan this week"))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Draft/ }))
    fireEvent.click(await button("Save plan"))
    fireEvent.click(await button("Retry save"))
    expect(await screen.findByText(/plan changed/)).toBeInTheDocument()
    expect(await screen.findByRole("checkbox", { name: /Draft/ })).toBeChecked()
    expect(write).toHaveBeenCalledTimes(2)
    expect(write.mock.calls[0][0]).toEqual(write.mock.calls[1][0])
    expect(write.mock.calls[0][0]).toMatchObject({ expectedWeekStart: addDays(endOfWeek(localDay()), -6) })
  })

  it("jumps to the most recent peak and returns to today without another read", async () => {
    const value = report()
    value.days[2].seconds = value.days[4].seconds = 300
    value.totalSeconds = 630
    read.mockResolvedValue(value)
    render(<Focus />)
    const days = within(await screen.findByRole("group", { name: "Time by day" })).getAllByRole("button")
    fireEvent.click(screen.getByRole("button", { name: /Most time/ }))
    expect(days[4]).toHaveFocus()
    expect(days[4]).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(screen.getByRole("button", { name: "Jump to today" }))
    expect(days[6]).toHaveFocus()
    expect(read).toHaveBeenCalledOnce()
  })

  it("uses the keyboard to inspect complete days, leaving today out of comparisons", async () => {
    const value = report()
    value.days[4].seconds = 600
    value.days[5].seconds = 900
    value.totalSeconds = 1530
    read.mockResolvedValue(value)
    render(<Focus />)
    const days = within(await screen.findByRole("group", { name: "Time by day" })).getAllByRole("button")
    expect(days).toHaveLength(7)
    expect(days[6]).toHaveAttribute("aria-current", "date")
    expect(screen.getByText(/Today is still in progress/)).toBeInTheDocument()
    expect(fireEvent.keyDown(days[6], { key: "ArrowLeft", altKey: true })).toBe(true)
    expect(days[6]).toHaveAttribute("aria-pressed", "true")
    fireEvent.keyDown(days[6], { key: "ArrowLeft" })
    expect(days[5]).toHaveFocus()
    expect(days[5]).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByText(/00:05:00 more than the previous day/)).toBeInTheDocument()
    fireEvent.keyDown(days[5], { key: "Home" })
    expect(days[0]).toHaveFocus()
    expect(screen.queryByText(/more than the previous day/)).toBeNull()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it("keeps the active timer and focus while switching periods and rejects late responses", async () => {
    let finish!: (value: FocusReport) => void
    const today = report(session())
    today.days = today.days.slice(-1)
    today.from = today.days[0].date
    read.mockResolvedValueOnce(report(session())).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValue(today)
    render(<Focus />)
    fireEvent.click(await button("28 days"))
    expect(screen.getByRole("timer")).toBeInTheDocument()
    expect(screen.getByText(/Updating report/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Pause" })).toBeDisabled()
    const control = await button("Today")
    control.focus()
    fireEvent.click(control)
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3))
    expect(read.mock.calls[1][1].aborted).toBe(true)
    await act(async () => finish(report()))
    expect(control).toHaveFocus()
    expect(control).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByRole("group", { name: "Time by day" })).toBeNull()
    expect(await button("Pause")).toBeEnabled()
  })

  it("groups only finished durations by task ID and allows filtering equal titles independently", async () => {
    const value = report()
    const ended = { ...session(), status: "stopped" as const, runningSinceUtc: null, endedAtUtc: value.asOfUtc }
    value.sessions = [ended, { ...ended, id: "session-b" }, { ...ended, id: "session-c", taskId: "task-b" }]
    read.mockResolvedValue(value)
    render(<Focus />)
    const groups = within(await screen.findByRole("group", { name: "Filter sessions by task" }))
    const top = groups.getByRole("button", { name: /Draft.*2 sessions.*00:02:02/ })
    fireEvent.click(top)
    expect(top).toHaveAttribute("aria-pressed", "true")
    expect(screen.getAllByRole("button", { name: /Delete session/ })).toHaveLength(2)
    fireEvent.click(groups.getByRole("button", { name: /All sessions/ }))
    expect(screen.getAllByRole("button", { name: /Delete session/ })).toHaveLength(3)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it("distinguishes a subsecond finished session from an empty session", async () => {
    const value = report()
    value.sessions = [{ ...session(), status: "stopped", runningSinceUtc: null, endedAtUtc: value.asOfUtc, seconds: 0.6 }]
    read.mockResolvedValue(value)
    render(<Focus />)
    expect(await screen.findByRole("listitem")).toHaveTextContent("<1 s")
  })

  it("can start only open plan items directly, using the current revision", async () => {
    const value = report()
    value.plan = { id: "p", from: value.from, untilExclusive: value.untilExclusive, timeZone: zone, completed: 1, total: 2,
      items: [{ taskId: "a", displayTitle: "Draft", completed: true }, { taskId: "b", displayTitle: "Review", completed: false }] }
    read.mockResolvedValueOnce(value)
    render(<Focus />)
    expect(await screen.findByRole("progressbar", { name: "Weekly plan" })).toHaveAttribute("aria-valuenow", "1")
    expect(screen.queryByRole("button", { name: /Start timer for Draft/ })).toBeNull()
    fireEvent.click(await button("Start timer for Review"))
    await waitFor(() => expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ action: "start", taskId: "b", expectedRevision: 3 }), zone, expect.any(AbortSignal)))
    expect(stats).not.toHaveBeenCalled()
  })

  it.each([false, true])("only shows a pending start at the pressed control (from plan: %s)", async fromPlan => {
    const value = report()
    value.plan = { id: "p", from: value.from, untilExclusive: value.untilExclusive, timeZone: zone, completed: 0, total: 1,
      items: [{ taskId: "task-a", displayTitle: "Draft", completed: false }] }
    read.mockResolvedValueOnce(value)
    write.mockImplementationOnce(() => new Promise(() => {}))
    render(<Focus />)
    const choose = await button("Choose task")
    const direct = await button("Start timer for Draft")
    if (fromPlan) fireEvent.click(direct)
    else {
      fireEvent.click(choose)
      fireEvent.click(await screen.findByRole("radio", { name: /Draft/ }))
      fireEvent.click(await button("Start timer"))
    }
    expect(fromPlan ? direct : choose).toHaveAttribute("aria-busy", "true")
    expect(fromPlan ? choose : direct).not.toHaveAttribute("aria-busy")
    expect(write).toHaveBeenCalledTimes(1)
  })

  it("keeps the demo offline", async () => {
    setDemoSession(true)
    render(<Focus />)
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })
})
