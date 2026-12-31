import { api, parseApiResponse, type ApiResponse } from "@/lib/api"
import { addDays, calendarDayOf } from "@/lib/calendar-date"

export type StatisticsPeriod = 7 | 28
export const OPEN_BUCKETS = ["overdue", "today", "later", "undated"] as const
export type OpenBucket = (typeof OPEN_BUCKETS)[number]
export const TIMING = ["closedEarly", "closedOnDay", "closedLate", "closedUndated"] as const
export const SCHEDULE = ["overdueRecent", "overdueOlder", "beyondWeek"] as const
export type DeadlineBucket = (typeof TIMING)[number] | (typeof SCHEDULE)[number]
type Deadlines = Record<DeadlineBucket, number> & { upcoming: { date: string; due: number }[] }
export type StatisticsFilter =
  | { bucket: OpenBucket | "closedWithoutTime" | DeadlineBucket }
  | { bucket: "closedDay" | "dueDay"; date: string }
  | { bucket: "closedWindow"; weekIndex?: number }

export interface TaskStatistics {
  metricVersion: "owner-stock.v2"
  scope: "ownedVisibleRoots"
  basis: "currentState"
  coverage: "snapshot"
  snapshot: string
  from: string
  untilExclusive: string
  asOfUtc: string
  timeZone: string
  closedInWindow: number
  closedToday: number
  closedWithoutTime: number
  open: Record<OpenBucket, number>
  deadlines?: Deadlines
  days: { date: string; closed: number }[]
}

export const isCount = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0
export const isToken = (s: unknown) => typeof s === "string" && /^[!-~]{1,8192}$/.test(s)
export const isDay = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && calendarDayOf(s) === s
export const invalid = () => new Error("Inconsistent task statistics")

// A completedAt instant belongs to a day in the report zone. A dueDay is already a calendar date.
export function localDate(utc: string, zone: string): string {
  if (typeof utc !== "string" || !/^\d{4}-\d{2}-\d{2}T[0-2]\d:[0-5]\d:[0-5]\d(?:\.\d{1,7})?(?:Z|\+00:00)$/.test(utc)
    || !isDay(utc.slice(0, 10)) || Number(utc.slice(11, 13)) >= 24) throw invalid()
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, calendar: "iso8601", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(utc))
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-")
}

export async function getTaskStatistics(days: StatisticsPeriod, signal: AbortSignal): Promise<TaskStatistics> {
  const { data } = await api.get<ApiResponse<TaskStatistics>>("/todos/api/v1/todos/statistics", {
    params: { days }, signal,
  })
  const r = parseApiResponse(data)
  if (r?.metricVersion !== "owner-stock.v2" || r.scope !== "ownedVisibleRoots"
    || r.basis !== "currentState" || r.coverage !== "snapshot" || !isToken(r.snapshot)
    || !isDay(r.from) || !isDay(r.untilExclusive) || r.untilExclusive !== addDays(r.from, days)
    || typeof r.timeZone !== "string" || r.timeZone.length === 0 || localDate(r.asOfUtc, r.timeZone) !== r.untilExclusive
    || !OPEN_BUCKETS.every(k => isCount(r.open?.[k]))
    || ![r.closedToday, r.closedInWindow, r.closedWithoutTime].every(isCount)
    || !Array.isArray(r.days) || r.days.length !== days
    || r.days.some((row, i) => row?.date !== addDays(r.from, i) || !isCount(row.closed))
    || r.days.reduce((n, d) => n + d.closed, 0) !== r.closedInWindow) throw invalid()
  return r
}
