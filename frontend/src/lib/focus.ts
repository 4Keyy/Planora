import { api, parseApiResponse, type ApiResponse } from "@/lib/api"
import { addDays, calendarDayOf, endOfWeek, TIME_ZONE_HEADER } from "@/lib/calendar-date"

export type FocusPeriod = 1 | 7 | 28

export interface FocusSession {
  id: string
  taskId: string
  displayTitle: string
  status: "running" | "paused" | "stopped"
  startedAtUtc: string
  canResume: boolean
  runningSinceUtc: string | null
  endedAtUtc: string | null
  seconds: number
}

export interface WeekPlan {
  id: string
  from: string
  untilExclusive: string
  timeZone: string
  items: { taskId: string; displayTitle: string; completed: boolean }[]
  completed: number
  total: number
}

export interface FocusReport {
  revision: number
  asOfUtc: string
  timeZone: string
  from: string
  untilExclusive: string
  active: FocusSession | null
  sessions: FocusSession[]
  hasMore: boolean
  days: { date: string; seconds: number }[]
  totalSeconds: number
  plan: WeekPlan | null
}

export type FocusAction =
  | { action: "start"; taskId: string }
  | { action: "switch"; sessionId: string; taskId: string }
  | { action: "pause" | "resume" | "stop" | "delete"; sessionId: string }
  | { action: "plan"; taskIds: string[]; expectedWeekStart?: string }
  | { action: "deletePlan" }

export type FocusCommand = FocusAction & { commandId: string; expectedRevision: number }
type Receipt = { revision: number; replayed: boolean }

const invalid = () => new Error("Inconsistent focus report")
const uuid = (s: unknown) => typeof s === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(s)
const count = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0
const duration = (n: number) => Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER
const unique = (ids: string[]) => new Set(ids.map(id => id.toLowerCase())).size === ids.length

function instant(utc: string) {
  if (typeof utc !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,7})?(?:Z|\+00:00)$/.test(utc)
      || calendarDayOf(utc) !== utc.slice(0, 10)) throw invalid()
  return Date.parse(utc)
}

function dayAt(ms: number, timeZone: string) {
  if (typeof timeZone !== "string" || !timeZone) throw invalid()
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(ms)
}

function validSession(s: FocusSession, asOf: number, active: boolean) {
  if (!s || !uuid(s.id) || !uuid(s.taskId) || typeof s.displayTitle !== "string" || !duration(s.seconds)) return false
  if (typeof s.canResume !== "boolean" || (s.canResume && s.status !== "paused")) return false
  const start = instant(s.startedAtUtc)
  if (start > asOf) return false
  if (!active) {
    if (s.status !== "stopped" || s.runningSinceUtc !== null || !s.endedAtUtc) return false
    const end = instant(s.endedAtUtc)
    return end >= start && end <= asOf
  }
  if (s.endedAtUtc !== null) return false
  if (s.status === "paused") return s.runningSinceUtc === null
  if (s.status !== "running" || !s.runningSinceUtc) return false
  const since = instant(s.runningSinceUtc)
  return since >= start && since <= asOf
}

function validPlan(p: WeekPlan, asOf: number) {
  if (!p || !uuid(p.id) || !Array.isArray(p.items) || p.items.length !== p.total || p.total < 1 || p.total > 50
    || p.items.some(i => !i || !uuid(i.taskId) || typeof i.displayTitle !== "string" || typeof i.completed !== "boolean")
    || !unique(p.items.map(i => i.taskId)) || p.completed !== p.items.filter(i => i.completed).length) return false
  const sunday = endOfWeek(dayAt(asOf, p.timeZone))
  return p.from === addDays(sunday, -6) && p.untilExclusive === addDays(sunday, 1)
}

export async function getFocus(days: FocusPeriod, signal: AbortSignal): Promise<FocusReport> {
  const { data } = await api.get<ApiResponse<FocusReport>>("/todos/api/v1/todos/focus", { params: { days }, signal })
  const r = parseApiResponse(data)
  if (!r || !count(r.revision) || !duration(r.totalSeconds)) throw invalid()
  const asOf = instant(r.asOfUtc)
  const tomorrow = addDays(dayAt(asOf, r.timeZone), 1)
  if (r.untilExclusive !== tomorrow || r.from !== addDays(tomorrow, -days)
    || !Array.isArray(r.days) || r.days.length !== days
    || r.days.some((d, i) => d?.date !== addDays(r.from, i) || !duration(d.seconds))
    // A server microsecond matters. Only tolerate the rounding from summing binary fractions.
    || Math.abs(r.days.reduce((n, d) => n + d.seconds, 0) - r.totalSeconds) > 1e-7
    || typeof r.hasMore !== "boolean" || !Array.isArray(r.sessions) || r.sessions.length > 50
    || r.sessions.some(s => !validSession(s, asOf, false))
    || (r.active !== null && !validSession(r.active, asOf, true))
    || !unique([...r.sessions.map(s => s.id), ...(r.active ? [r.active.id] : [])])
    || (r.plan !== null && !validPlan(r.plan, asOf))) throw invalid()
  return r
}

export async function sendFocusCommand(body: FocusCommand, timeZone: string, signal: AbortSignal): Promise<Receipt> {
  const { data } = await api.post<ApiResponse<Receipt>>("/todos/api/v1/todos/focus/commands", body, {
    signal, headers: { [TIME_ZONE_HEADER]: timeZone },
  })
  const receipt = parseApiResponse(data)
  if (!count(receipt?.revision) || typeof receipt.replayed !== "boolean") throw invalid()
  return receipt
}

// These are whole sessions ending in the period, never the clipped time-by-day totals.
export function finishedByTask(sessions: FocusSession[]) {
  const groups = new Map<string, { taskId: string; displayTitle: string; count: number; seconds: number }>()
  for (const session of sessions) {
    if (session.status !== "stopped") continue
    const taskId = session.taskId.toLowerCase()
    const group = groups.get(taskId) ?? { taskId, displayTitle: session.displayTitle, count: 0, seconds: 0 }
    group.count++
    group.seconds = Math.round((group.seconds + session.seconds) * 1e7) / 1e7
    groups.set(taskId, group)
  }
  return [...groups.values()].sort((a, b) => b.seconds - a.seconds)
}

export function focusClock(seconds: number) {
  const s = Math.floor(seconds)
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, "0")).join(":")
}
