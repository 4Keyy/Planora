import { api, parseApiResponse, type ApiResponse } from "@/lib/api"
import { addDays, TIME_ZONE_HEADER } from "@/lib/calendar-date"
import {
  isCount, isDay, isToken, invalid, localDate, TIMING, SCHEDULE,
  type TaskStatistics, type StatisticsFilter,
} from "./task-statistics-summary"

export {
  getTaskStatistics, OPEN_BUCKETS, TIMING, SCHEDULE,
  type OpenBucket, type DeadlineBucket, type StatisticsFilter, type StatisticsPeriod, type TaskStatistics,
} from "./task-statistics-summary"

export interface StatisticsItem {
  id: string
  displayTitle: string
  completedAt: string | null
  dueDay: string | null
}

export interface StatisticsPage {
  snapshot: string
  bucket: StatisticsFilter["bucket"]
  date?: string | null
  weekIndex?: number | null
  total: number
  items: StatisticsItem[]
  nextCursor: string | null
}

// Earlier owner-stock.v2 replies have no deadline breakdown. Show only sections actually supplied.
export function validateDeadlines(report: TaskStatistics) {
  const d = report.deadlines
  if (d === undefined) return
  if (!d || ![...TIMING, ...SCHEDULE].every(k => isCount(d[k]))
    || TIMING.reduce((n, k) => n + d[k], 0) !== report.closedInWindow
    || d.overdueRecent + d.overdueOlder !== report.open.overdue
    || !Array.isArray(d.upcoming) || d.upcoming.length !== 7
    || d.upcoming.some((row, i) => row?.date !== addDays(report.untilExclusive, i + 1) || !isCount(row.due))
    || d.upcoming.reduce((n, row) => n + row.due, d.beyondWeek) !== report.open.later) throw invalid()
}

export function countFor(report: TaskStatistics, filter: StatisticsFilter): number {
  switch (filter.bucket) {
    case "closedWithoutTime": return report.closedWithoutTime
    case "closedDay": {
      if (filter.date === report.untilExclusive) return report.closedToday
      const day = report.days.find(d => d.date === filter.date)
      if (!day) throw invalid()
      return day.closed
    }
    case "closedWindow": {
      const i = filter.weekIndex
      if (i === undefined) return report.closedInWindow
      if (report.days.length !== 28 || !Number.isInteger(i) || i < 0 || i > 3) throw invalid()
      return report.days.slice(7 * i, 7 * i + 7).reduce((n, row) => n + row.closed, 0)
    }
    case "dueDay": {
      const day = report.deadlines?.upcoming.find(d => d.date === filter.date)
      if (!day) throw invalid()
      return day.due
    }
    case "today": case "later": case "undated": case "overdue": return report.open[filter.bucket]
    default: {
      if (!report.deadlines) throw invalid()
      return report.deadlines[filter.bucket]
    }
  }
}

function matches(item: StatisticsItem, r: TaskStatistics, f: StatisticsFilter) {
  if (!item || typeof item.id !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(item.id)
    || typeof item.displayTitle !== "string" || (item.dueDay != null && !isDay(item.dueDay))) return false
  if (f.bucket !== "closedWithoutTime" && f.bucket.startsWith("closed")) {
    if (!item.completedAt || Date.parse(item.completedAt) > Date.parse(r.asOfUtc)) return false
    const day = localDate(item.completedAt, r.timeZone)
    if (f.bucket === "closedDay") return day === f.date
    if (f.bucket !== "closedWindow") {
      const due = item.dueDay
      return day >= r.from && day < r.untilExclusive &&
        f.bucket === (!due ? "closedUndated" : day < due ? "closedEarly" : day === due ? "closedOnDay" : "closedLate")
    }
    const start = f.weekIndex === undefined ? r.from : addDays(r.from, 7 * f.weekIndex)
    return day >= start && day < (f.weekIndex === undefined ? r.untilExclusive : addDays(start, 7))
  }
  if (item.completedAt != null) return false
  if (f.bucket === "closedWithoutTime") return true
  const d = item.dueDay
  if (f.bucket === "dueDay") return d === f.date
  if (f.bucket === "overdueOlder") return !!d && d <= addDays(r.untilExclusive, -7)
  if (f.bucket === "overdueRecent") return !!d && d > addDays(r.untilExclusive, -7) && d < r.untilExclusive
  if (f.bucket === "beyondWeek") return !!d && d > addDays(r.untilExclusive, 7)
  return f.bucket === (!d ? "undated" : d < r.untilExclusive ? "overdue" : d > r.untilExclusive ? "later" : "today")
}

export async function getStatisticsItems(
  report: TaskStatistics, filter: StatisticsFilter, signal: AbortSignal, cursor?: string,
): Promise<StatisticsPage> {
  const total = countFor(report, filter)
  const { data } = await api.get<ApiResponse<StatisticsPage>>("/todos/api/v1/todos/statistics/items", {
    signal, params: { days: report.days.length, ...filter, limit: 20 },
    headers: {
      [TIME_ZONE_HEADER]: report.timeZone,
      "X-Statistics-Snapshot": report.snapshot,
      ...(cursor && { "X-Statistics-Cursor": cursor }),
    },
  })
  const page = parseApiResponse(data)
  if (page?.snapshot !== report.snapshot || page.bucket !== filter.bucket || page.total !== total
    || (page.date ?? null) !== ("date" in filter ? filter.date : null)
    || (page.weekIndex ?? null) !== (filter.bucket === "closedWindow" ? filter.weekIndex ?? null : null)
    || !Array.isArray(page.items) || page.items.length > Math.min(total, 20)
    || (total > 0 && !page.items.length)
    || page.items.some(item => !matches(item, report, filter))
    || new Set(page.items.map(row => row.id)).size !== page.items.length
    || (page.nextCursor != null && (!isToken(page.nextCursor) || page.nextCursor === cursor))
    || (!cursor && !!page.nextCursor !== (page.items.length < total))) throw invalid()
  return page
}
