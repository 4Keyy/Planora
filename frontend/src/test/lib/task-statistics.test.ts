import { afterEach, describe, expect, it, vi } from "vitest"
import { api } from "@/lib/api"
import { addDays } from "@/lib/calendar-date"
import { countFor, getTaskStatistics, getStatisticsItems, validateDeadlines, type TaskStatistics } from "@/lib/task-statistics"

const controller = new AbortController()
const today = "2026-03-11"
function summary(): TaskStatistics {
  return {
    metricVersion: "owner-stock.v2", scope: "ownedVisibleRoots", basis: "currentState", coverage: "snapshot",
    timeZone: "UTC", asOfUtc: today + "T12:00:00Z", from: "2026-03-04", untilExclusive: today,
    closedInWindow: 2, closedToday: 1, closedWithoutTime: 0,
    open: { overdue: 1, today: 0, later: 0, undated: 0 },
    days: Array.from({ length: 7 }, (_, i) => ({ date: addDays(today, i - 7), closed: i === 3 ? 2 : 0 })),
    snapshot: "version-one",
  }
}
const item = { id: "3be98a6e-010f-45cd-b75e-51624e2bc49c", displayTitle: "Draft", completedAt: null, dueDay: "2026-03-09" }
function page() {
  return { snapshot: "version-one", bucket: "overdue", date: null, weekIndex: null, items: [item], total: 1, nextCursor: null }
}

describe("task statistics transport", () => {
  afterEach(() => vi.restoreAllMocks())

  const deadlines = {
    closedEarly: 0, closedOnDay: 1, closedLate: 1, closedUndated: 0,
    overdueRecent: 1, overdueOlder: 0, beyondWeek: 0,
    upcoming: Array.from({ length: 7 }, (_, i) => ({ date: addDays(today, i + 1), due: 0 })),
  }
  it("balances deadlines against the same open and closed totals, excluding today", () => {
    expect(() => validateDeadlines(summary())).not.toThrow()
    expect(() => validateDeadlines({ ...summary(), deadlines })).not.toThrow()
    for (const change of [{ closedEarly: 2 }, { overdueRecent: 0 }, { beyondWeek: 1 }, { upcoming: [] },
      { upcoming: deadlines.upcoming.map(day => ({ ...day, date: today })) }, { closedOnDay: -1, closedLate: 3 }]) {
      expect(() => validateDeadlines({ ...summary(), deadlines: { ...deadlines, ...change } })).toThrow()
    }
  })

  it("uses the current due day and the viewer's local completion date for drill-down", async () => {
    const r = { ...summary(), deadlines, timeZone: "America/New_York" }
    const closed = { ...item, completedAt: "2026-03-10T03:59:59Z" }
    const response = { ...page(), bucket: "closedOnDay", items: [closed] }
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: response })
    await expect(getStatisticsItems(r, { bucket: "closedOnDay" }, controller.signal)).resolves.toMatchObject(response)
    get.mockResolvedValue({ data: { ...response, bucket: "closedLate" } })
    await expect(getStatisticsItems(r, { bucket: "closedLate" }, controller.signal)).rejects.toThrow()
    get.mockResolvedValue({ data: { ...page(), bucket: "overdueRecent" } })
    await expect(getStatisticsItems(r, { bucket: "overdueRecent" }, controller.signal)).resolves.toMatchObject({ total: 1 })
    expect(() => countFor(r, { bucket: "dueDay", date: today })).toThrow()
    const date = addDays(today, 7)
    const future = { ...r, open: { ...r.open, later: 1 }, deadlines: { ...deadlines,
      upcoming: deadlines.upcoming.map(row => ({ ...row, due: Number(row.date === date) })) } }
    const data = { ...page(), bucket: "dueDay", date, items: [{ ...item, dueDay: date }] }
    get.mockResolvedValue({ data })
    await expect(getStatisticsItems(future, { bucket: "dueDay", date }, controller.signal)).resolves.toMatchObject(data)
    get.mockResolvedValue({ data: { ...data, items: [{ ...item, dueDay: addDays(date, 1) }] } })
    await expect(getStatisticsItems(future, { bucket: "dueDay", date }, controller.signal)).rejects.toThrow()
  })

  it("assigns the local midnight after a DST transition to exactly one week", async () => {
    const days = Array.from({ length: 28 }, (_, i) => ({ date: addDays(today, i - 28), closed: i === 26 ? 1 : 0 }))
    const r = { ...summary(), timeZone: "America/New_York", days, from: days[0].date, closedInWindow: 1 }
    const f = { bucket: "closedWindow", weekIndex: 3 } as const
    const row = { ...item, completedAt: "2026-03-10T03:59:59.999999Z" }
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: { ...page(), ...f, items: [row] } })
    await expect(getStatisticsItems(r, f, controller.signal)).resolves.toMatchObject({ items: [row] })
    const day = { bucket: "closedDay", date: "2026-03-09" } as const
    get.mockResolvedValueOnce({ data: { ...page(), ...day, items: [{ ...row, completedAt: "2026-03-10T04:00:00Z" }] } })
    await expect(getStatisticsItems(r, day, controller.signal)).rejects.toThrow()
    expect(countFor(r, { bucket: "closedDay", date: today })).toBe(r.closedToday)
    expect(countFor(r, { bucket: "closedWithoutTime" })).toBe(r.closedWithoutTime)
    expect(countFor(r, { bucket: "closedWindow" })).toBe(1)
    expect(() => countFor(r, { bucket: "closedDay", date: "2026-03-12" })).toThrow()
    expect(() => countFor(r, { bucket: "closedWindow", weekIndex: 4 })).toThrow()
    expect(() => countFor(summary(), f)).toThrow()
  })

  it("reads a bounded interval without putting viewer identity in the request", async () => {
    const report = summary()
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: { value: report } })
    await expect(getTaskStatistics(7, controller.signal)).resolves.toEqual(report)
    expect(get).toHaveBeenCalledWith("/todos/api/v1/todos/statistics", expect.objectContaining({
      params: { days: 7 }, signal: controller.signal,
    }))
  })

  it("uses the supplied zone for the partial day and permits a DST change", async () => {
    const report = { ...summary(), timeZone: "America/New_York", asOfUtc: "2026-03-12T02:25:00.193518Z" }
    vi.spyOn(api, "get").mockResolvedValue({ data: report })
    await expect(getTaskStatistics(7, controller.signal)).resolves.toEqual(report)
  })

  it.each([
    { closedInWindow: 3 }, { closedToday: -1 }, { snapshot: "" }, { coverage: "complete" },
    { from: "2026-03-03" }, { timeZone: "Unknown/Zone" }, { asOfUtc: "2026-03-10T12:00:00Z" },
    { days: summary().days.slice(1) }, { days: summary().days.reverse() }, { open: { overdue: -1 } },
  ])("rejects inconsistent summaries %j", async change => {
    vi.spyOn(api, "get").mockResolvedValue({ data: { ...summary(), ...change } })
    await expect(getTaskStatistics(7, controller.signal)).rejects.toThrow()
  })

  it("keeps snapshot and cursor out of URLs and pins the report zone", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: page() })
    const response = await getStatisticsItems(summary(), { bucket: "overdue" }, controller.signal, "after")
    expect(response.items).toEqual([item])
    expect(get).toHaveBeenCalledWith("/todos/api/v1/todos/statistics/items", expect.objectContaining({
      headers: { "X-Statistics-Snapshot": "version-one", "X-Statistics-Cursor": "after", "X-Time-Zone": "UTC" },
      params: { days: 7, bucket: "overdue", limit: 20 },
    }))
  })

  it.each([{ snapshot: "changed" }, { total: 2 }, { bucket: "today" }, { items: [item, item] },
    { items: [{ ...item, dueDay: today }] }, { items: [{ ...item, id: "../../elsewhere" }] },
    { items: [], nextCursor: "loop" },
  ])("refuses an inconsistent page %j", async change => {
    vi.spyOn(api, "get").mockResolvedValue({ data: { ...page(), ...change } })
    await expect(getStatisticsItems(summary(), { bucket: "overdue" }, controller.signal)).rejects.toThrow()
  })
})
