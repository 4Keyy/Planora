import { formatDay } from "@/lib/calendar-date"

export type WeekDay = { date: string; closed: number }
export interface WeekChart {
  total: number
  description: string
  days: (WeekDay & { label: string; title: string })[]
}

// Keep the total even when the server could not deliver enough rows to explain it.
// The renderer never receives a partial series or reinterprets the calendar.
export function weekChart(total: number, days: WeekDay[], archive = false): WeekChart {
  const title = archive ? "still closed from the previous seven full days" : "completed in the last seven days"
  const description = total === 0
    ? archive ? "No tasks still closed from the previous seven full days." : "Nothing completed in the last seven days."
    : `${total} ${title}: ` + days.map(d => `${formatDay(d.date, { weekday: "short" })} ${d.closed}`).join(", ")
  return {
    total,
    description,
    days: days.map(d => ({
      ...d,
      label: formatDay(d.date, { weekday: "narrow" }),
      title: `${formatDay(d.date, { weekday: "long", month: "short", day: "numeric" })} · ${d.closed}`,
    })),
  }
}
