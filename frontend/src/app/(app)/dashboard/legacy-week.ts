import { addDays } from "@/lib/calendar-date"
import { UI_LOCALE } from "@/lib/datetime"
import { readTaskPage } from "@/lib/task-pages"
import type { Todo } from "@/types/todo"
import { buildCompletionWindow } from "@/utils/completion-window"
import { weekChart, type WeekChart } from "@/utils/dashboard-week"

// Only loaded after a confirmed missing statistics route on an older gateway.
const PAGE_SIZE = 100

// .NET emits UTC or offset-qualified instants, with up to seven fractional digits.
// Date.parse alone accepts local times and rolls e.g. 31 February into March.
const timestamp = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,7})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/

export function legacyWeekChart(
  total: number,
  rows: Pick<Todo, "id" | "completedAt">[],
  today: string,
  timeZone: string | undefined,
  now: number,
): WeekChart | null {
  if (!Array.isArray(rows) || rows.length !== total || !timeZone) return null
  const days = Array.from({ length: 7 }, (_, i) => ({ date: addDays(today, i - 6), closed: 0 }))
  const local = new Intl.DateTimeFormat(UI_LOCALE, { timeZone, day: "2-digit", month: "2-digit", year: "numeric" })
  const ids = new Set<string>()
  for (const row of rows) {
    if (typeof row?.id !== "string" || !row.id.trim() || row.id.trim() !== row.id) return null
    const id = row.id.toLowerCase()
    if (ids.has(id)) return null
    ids.add(id)
    const iso = row.completedAt
    const match = typeof iso === "string" && timestamp.exec(iso)
    if (!match || !iso) return null
    const instant = Date.parse(iso)
    const calendar = Date.parse(match[1] + "T00:00:00Z")
    if (!Number.isFinite(instant) || instant > now || !Number.isFinite(calendar)
        || new Date(calendar).toISOString().slice(0, 10) !== match[1]) return null
    const parts = local.formatToParts(instant)
    const get = (kind: string) => parts.find(part => part.type === kind)?.value
    const date = `${get("year")}-${get("month")}-${get("day")}`
    const bucket = days.find(d => d.date === date)
    if (!bucket) return null
    bucket.closed++
  }
  if (days.reduce((sum, d) => sum + d.closed, 0) !== total) return null
  return weekChart(total, days)
}

export async function readLegacyWeek(
  { today, zone }: { today: string; zone?: string },
  signal: AbortSignal,
  current: () => boolean,
): Promise<{ total: number; chart: WeekChart | null }> {
  if (!current()) throw new DOMException("Read superseded", "AbortError")
  const range = buildCompletionWindow(addDays(today, -6), today)
  const read = (pageNumber: number) => readTaskPage({
    params: { pageNumber, pageSize: PAGE_SIZE, isCompleted: true, includeSubtasks: true, ...range },
    signal,
    timeout: 30_000,
  }, current)
  const { data: { items, totalCount } } = await read(1)
  if (!Number.isSafeInteger(totalCount) || totalCount < 0 || !Array.isArray(items) || items.length > totalCount) {
    throw new Error("Invalid weekly count")
  }
  const unavailable = { total: totalCount, chart: null }
  if (totalCount > 2 * PAGE_SIZE || items.length !== Math.min(totalCount, PAGE_SIZE)) return unavailable
  let rows = items
  if (totalCount > PAGE_SIZE) {
    if (!current()) return unavailable
    const second = await read(2).catch(() => null)
    if (!current() || second?.data?.totalCount !== totalCount || !Array.isArray(second.data.items)) return unavailable
    rows = items.concat(second.data.items)
  }
  return { total: totalCount, chart: legacyWeekChart(totalCount, rows, today, zone, Date.now()) }
}
