import { ArrowRight, ArrowUpRight, ChevronDown } from "lucide-react"
import { formatDay } from "@/lib/calendar-date"
import { UI_LOCALE } from "@/lib/datetime"
import { countFor, type StatisticsFilter, type TaskStatistics } from "@/lib/task-statistics"
import { cn } from "@/lib/utils"
import { ArchiveChart, fullDay, linkStyle, panel, shortDate } from "./archive-chart"
import { Disclosure, SegmentMarker, useDisclosure } from "./chart-controls"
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

function Weekdays({ report, filter, inspect, index }: Omit<Props, "select" | "change">) {
  const { open, button, panel, onEscape } = useDisclosure("comparison-days")
  const start = index * 7
  return (
    <div className="mt-3 border-t border-line">
      <button type="button" className={cn(linkStyle, "w-full justify-between")} {...button}>
        {open ? "Hide weekdays" : "Compare weekdays"}
        <ChevronDown size={16} aria-hidden className={cn("transition-transform duration-fast motion-reduce:transition-none",
          open && "rotate-180")} />
      </button>
      <Disclosure {...panel}>
        {open !== undefined && <div className="p-1">
          <table className="w-full table-fixed text-left text-caption tabular-nums sm:text-body-sm">
            <caption className="sr-only">Closed by weekday. Change is selected minus previous.</caption>
            <thead className="text-ink-muted">
              <tr>
                <th scope="col" className="w-[16%] py-2 font-medium">Day</th>
                <th scope="col" className="text-center font-medium">Selected</th>
                <th scope="col" className="text-center font-medium">Previous</th>
                <th scope="col" className="w-[22%] text-right font-medium">Change</th>
              </tr>
            </thead>
            <tbody>{report.days.slice(start, start + 7).map((current, i) => {
              const previous = report.days[start - 7 + i]
              const delta = current.closed - previous.closed
              return (
                <tr key={i} className="border-t border-line">
                  <th scope="row" className="font-semibold">{formatDay(current.date, { weekday: "short" })}</th>
                  {[current, previous].map(({ date, closed }, position) => (
                    <td key={position} className="py-1">
                      <button type="button" aria-controls="task-detail" aria-label={fullDay(date) + ", " + closed + " closed"}
                        onKeyDown={onEscape}
                        aria-pressed={filter.bucket === "closedDay" && filter.date === date}
                        onClick={() => inspect({ bucket: "closedDay", date })}
                        className="flex min-h-11 w-full flex-wrap items-center justify-center gap-x-2 rounded-md p-1 transition-colors duration-fast hover:bg-paper-sunken active:bg-accent-surface aria-pressed:bg-accent-surface aria-pressed:underline aria-pressed:underline-offset-2 motion-reduce:transition-none">
                        <span className="text-ink-muted">{shortDate(date)}</span>
                        <strong className="break-all">{closed}</strong>
                      </button>
                    </td>
                  ))}
                  <td className={cn("break-all text-right font-semibold", !delta && "text-ink-muted")}>
                    {delta > 0 ? "+" : delta < 0 ? "−" : ""}{Math.abs(delta)}
                  </td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>}
      </Disclosure>
    </div>
  )
}

export function WeekComparison({ report, filter, inspect, index, change }: Omit<Props, "select">) {
  const current = week(report, index)
  const previous = week(report, index - 1)
  const peak = Math.max(1, ...current.values, ...previous.values)

  return (
    <section className={panel} aria-labelledby="insights-comparison">
      <div className="grid items-center gap-3 sm:grid-cols-2">
        <h2 className="text-title-sm font-bold" id="insights-comparison">Compare weeks</h2>
        <fieldset className="min-w-0">
          <legend className="mb-1 text-caption font-medium text-ink-muted">Week starting</legend>
          <div className="relative grid grid-cols-3 rounded-full bg-paper-sunken p-1">
            <SegmentMarker index={index - 1} count={3} />
            {[1, 2, 3].map(i => (
              <label key={i} className="relative min-w-0 cursor-pointer">
                <input className="peer sr-only" type="radio" name="comparison-week" checked={index === i}
                  aria-controls="week-comparison" onChange={() => change(i)} />
                <span className={cn("flex min-h-11 items-center justify-center rounded-full text-caption font-semibold tabular-nums sm:text-body-sm",
                  "transition-colors duration-fast motion-reduce:transition-none peer-focus-visible:outline-2 peer-focus-visible:outline-accent",
                  index === i ? "forced-colors:underline" : "text-ink-muted hover:text-ink active:bg-accent-surface")}>
                  {shortDate(report.days[i * 7].date)}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <div id="week-comparison">
        <p role="status" aria-atomic="true" className="my-4 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <strong className="break-words text-title-sm tabular-nums">{difference(current.total, previous.total)}</strong>
          {(current.total > 0 || previous.total > 0) && current.total !== previous.total &&
            <span className="text-body-sm text-ink-muted">than the previous week</span>}
          <span className="sr-only">{current.dates} compared with {previous.dates}.</span>
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {[current, previous].map(({ query, values, total, dates, active, average }, position) => {
            const pressed = filter.bucket === "closedWindow" && filter.weekIndex === query.weekIndex
            return (
              <button key={position} type="button" aria-controls="task-detail" aria-pressed={pressed}
                onClick={() => inspect(query)}
                className={cn("group min-w-0 rounded-lg border p-4 text-left transition-colors duration-fast active:bg-accent-surface motion-reduce:transition-none",
                  pressed ? "border-accent bg-accent-surface" : "border-line hover:bg-paper-sunken")}>
                <span className="flex items-center justify-between gap-1 text-caption font-medium text-ink-muted">
                  {position === 0 ? "Selected week" : "Previous week"}
                  <ArrowUpRight size={16} aria-hidden className="shrink-0 text-accent transition-transform duration-fast motion-safe:group-hover:-translate-y-0.5 motion-reduce:transition-none" />
                </span>
                <span className={cn("mt-1 block text-body-sm font-semibold tabular-nums",
                  pressed && "underline underline-offset-4")}>{dates}</span>
                <span aria-hidden className="mt-3 grid h-16 grid-cols-7 justify-items-center gap-1 border-b border-line-strong">
                  {values.map((n, day) => (
                    <span key={day} className={cn("w-3/4 max-w-10 origin-bottom rounded-t-sm transition-transform duration-base motion-reduce:transition-none forced-colors:border",
                      position === 0 ? "bg-ink" : "bg-ink-muted")}
                      style={{ transform: "scaleY(" + n / peak + ")" }} />
                  ))}
                </span>
                <span aria-hidden className="mb-3 mt-1 grid grid-cols-7 gap-1 text-center text-caption font-medium text-ink-muted">
                  {values.map((_, day) => <span key={day}>
                    {formatDay(report.days[query.weekIndex * 7 + day].date, { weekday: "short" })}
                  </span>)}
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
        <Weekdays report={report} filter={filter} inspect={inspect} index={index} />
      </div>
      <p className="mt-2 text-caption text-ink-muted">
        Only tasks still closed count. An active day has at least one. Both averages include all seven days.
      </p>
    </section>
  )
}

export function ArchiveExplorer({ report, filter, select, inspect, change }: Omit<Props, "index">) {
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
        className="group mt-2 flex min-h-12 w-full items-center justify-between gap-2 rounded-md px-3 text-left text-body-sm font-semibold text-accent transition-colors duration-fast hover:bg-paper-sunken active:bg-accent-surface motion-reduce:transition-none lg:hidden">
        <span className="min-w-0 break-words">{selectionTitle(report, filter)} · {countFor(report, filter)}</span>
        <ArrowRight size={16} aria-hidden className="shrink-0 transition-transform duration-fast motion-safe:group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </button>
    </>
  )
}
