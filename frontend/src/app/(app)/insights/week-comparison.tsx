import { ArrowRight, ArrowUpRight } from "lucide-react"
import { UI_LOCALE } from "@/lib/datetime"
import { countFor, type StatisticsFilter, type TaskStatistics } from "@/lib/task-statistics"
import { cn } from "@/lib/utils"
import { ArchiveChart, panel, shortDate } from "./archive-chart"
import { selectionTitle } from "./task-detail"

type Props = {
  report: TaskStatistics
  filter: StatisticsFilter
  index: number
  change: (index: number) => void
  select: (filter: StatisticsFilter) => void
  inspect: (filter: StatisticsFilter) => void
}

const pace = new Intl.NumberFormat(UI_LOCALE, { maximumFractionDigits: 2 })

// The API groups complete local dates, independent of DST or the browser's current zone.
// The oldest week can only serve as the baseline of the first pair.
export function comparableWeek(report: TaskStatistics, filter: StatisticsFilter) {
  if (filter.bucket === "closedWindow" && filter.weekIndex != null) return Math.max(1, filter.weekIndex)
  if (filter.bucket === "closedDay") {
    const day = report.days.findIndex(d => d.date === filter.date)
    if (day >= 0) return Math.max(1, Math.floor(day / 7))
  }
}

function week(report: TaskStatistics, weekIndex: number) {
  const query = { bucket: "closedWindow", weekIndex } as const
  const values = report.days.slice(weekIndex * 7, weekIndex * 7 + 7).map(d => d.closed)
  const total = countFor(report, query)
  return {
    query, values, total, dates: selectionTitle(report, query),
    active: values.filter(n => n > 0).length,
    average: pace.format(total / 7),
  }
}

function difference(current: number, previous: number) {
  if (!current && !previous) return "No tasks remain closed in either week."
  if (current === previous) return current === 1 ? "1 task in each week" : current + " tasks in each week"
  const n = Math.abs(current - previous)
  return n + (current > previous ? " more " : " fewer ") + (n === 1 ? "task" : "tasks")
}

function WeekComparison({ report, filter, inspect, index, change }: Omit<Props, "select">) {
  const current = week(report, index)
  const previous = week(report, index - 1)
  const peak = Math.max(1, ...current.values, ...previous.values)

  return (
    <section className={cn(panel, "mt-4")} aria-labelledby="insights-comparison">
      <h2 className="text-title-sm font-bold" id="insights-comparison">Compare weeks</h2>
      <fieldset className="mt-3 min-w-0">
        <legend className="mb-1 text-caption font-medium text-ink-muted">Week starting</legend>
        <div className="grid grid-cols-3 gap-1 rounded-full bg-paper-sunken p-1">
          {[1, 2, 3].map(i => (
            <label key={i} className="relative min-w-0 cursor-pointer">
              <input className="peer sr-only" type="radio" name="comparison-week" checked={index === i}
                aria-controls="week-comparison" onChange={() => change(i)} />
              <span className={cn("flex min-h-11 items-center justify-center rounded-full text-caption font-semibold tabular-nums sm:text-body-sm",
                "transition-colors duration-fast motion-reduce:transition-none peer-focus-visible:outline-2 peer-focus-visible:outline-accent",
                index === i ? "bg-paper shadow-sm forced-colors:underline" : "text-ink-muted hover:text-ink")}>
                {shortDate(report.days[i * 7].date)}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div id="week-comparison">
        <p role="status" aria-atomic="true" className="my-4 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <strong className="break-words text-title-sm tabular-nums">{difference(current.total, previous.total)}</strong>
          {(current.total > 0 || previous.total > 0) && current.total !== previous.total &&
            <span className="text-body-sm text-ink-muted">than the previous week</span>}
          <span className="sr-only">{current.dates} compared with {previous.dates}.</span>
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {[current, previous].map(({ query, values, total, dates, active, average }, position) => {
            const pressed = filter.bucket === "closedWindow" && filter.weekIndex === query.weekIndex
            return (
              <button key={position} type="button" aria-controls="task-detail" aria-pressed={pressed}
                onClick={() => inspect(query)}
                className={cn("group min-w-0 rounded-lg border p-3 text-left transition-colors duration-fast motion-reduce:transition-none",
                  pressed ? "border-accent bg-accent-surface" : "border-line hover:bg-paper-sunken")}>
                <span className="flex items-center justify-between gap-1 text-caption font-medium text-ink-muted">
                  {position === 0 ? "Selected week" : "Previous week"}
                  <ArrowUpRight size={16} aria-hidden className="shrink-0 text-accent transition-transform duration-fast motion-safe:group-hover:-translate-y-0.5 motion-reduce:transition-none" />
                </span>
                <span className={cn("mt-1 block text-body-sm font-semibold tabular-nums",
                  pressed && "underline underline-offset-4")}>{dates}</span>
                <span aria-hidden className="my-3 grid h-8 grid-cols-7 gap-1 border-b border-line-strong">
                  {values.map((n, day) => (
                    <span key={day} className={cn("origin-bottom rounded-t-sm transition-transform duration-base motion-reduce:transition-none forced-colors:border",
                      position === 0 ? "bg-ink" : "bg-ink-muted")}
                      style={{ transform: "scaleY(" + n / peak + ")" }} />
                  ))}
                </span>
                <span className="block break-words text-body-sm font-bold tabular-nums">{total} closed</span>
                <span className="mt-1 block break-words text-caption text-ink-muted tabular-nums">
                  {average} per day · {active} active {active === 1 ? "day" : "days"}
                </span>
                <span className="sr-only">Show tasks</span>
              </button>
            )
          })}
        </div>
      </div>
      <p className="mt-3 text-caption text-ink-muted">
        Only tasks still closed count. An active day has at least one. Both averages include all seven days.
      </p>
    </section>
  )
}

export function ArchiveExplorer({ report, filter, select, inspect, index, change }: Props) {
  // Selecting a column moves the comparison. Inspecting its baseline must keep the pair in place.
  function choose(next: StatisticsFilter) {
    const weekIndex = comparableWeek(report, next)
    if (report.days.length === 28 && weekIndex !== undefined) change(weekIndex)
    select(next)
  }

  return (
    <>
      <ArchiveChart report={report} filter={filter} select={choose} />
      <button onClick={() => inspect(filter)}
        className="flex min-h-12 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-body-sm font-semibold text-accent lg:hidden">
        {selectionTitle(report, filter)} · {countFor(report, filter)}
        <ArrowRight size={16} aria-hidden />
      </button>
      {report.days.length === 28 &&
        <WeekComparison report={report} filter={filter} inspect={inspect} index={index} change={change} />}
    </>
  )
}
