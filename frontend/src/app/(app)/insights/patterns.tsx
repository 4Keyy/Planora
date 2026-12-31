import { Enter } from "@/components/animated/entrance"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { formatDay } from "@/lib/calendar-date"
import { UI_LOCALE } from "@/lib/datetime"
import { SCHEDULE, TIMING, type StatisticsFilter, type TaskStatistics } from "@/lib/task-statistics"
import { cn } from "@/lib/utils"
import { compact, fullDay, panel, shortDate } from "./archive-chart"
import { deadlineLabels } from "./task-detail"
import styles from "./timing.module.css"

const decimal = new Intl.NumberFormat(UI_LOCALE, { maximumFractionDigits: 2 })
const metricRow = "group flex min-h-12 w-full items-center rounded-md px-2 text-left text-body-sm font-semibold transition-colors duration-fast hover:bg-paper-sunken focus-visible:bg-paper-sunken active:bg-accent-surface motion-reduce:transition-none"

// Rounding must not erase the only on-time or only late task in a large window.
function onTimeRate(timely: number, dated: number) {
  const rate = 100 * timely / dated
  if (timely > 0 && rate < 0.01) return "<0.01%"
  if (timely < dated && rate > 99.99) return ">99.99%"
  return decimal.format(rate) + "%"
}

export function rhythm(report: TaskStatistics) {
  const values = report.days.map(d => d.closed)
  const sorted = [...values].sort((a, b) => a - b)
  const n = values.length
  let longest = 0
  let current = 0
  for (const value of values) {
    current = value ? current + 1 : 0
    longest = Math.max(longest, current)
  }
  return {
    average: report.closedInWindow / n,
    median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    longest, current,
  }
}

export function Rhythm({ report }: { report: TaskStatistics }) {
  const r = rhythm(report)
  const metrics = [
    ["Mean per day", r.average], ["Median per day", r.median],
    ["Longest run", r.longest], ["Through yesterday", r.current],
  ] as const
  return (
    <section className={cn(panel, "mt-4")} aria-labelledby="insights-rhythm">
      <h2 className={cn(FIELD_LABEL_CLASS, "scroll-mt-[var(--bar-clearance)]")} id="insights-rhythm" tabIndex={-1}>Daily rhythm</h2>
      <dl className="my-5 grid grid-cols-2 gap-x-3 gap-y-5">
        {metrics.map(([title, n], i) => <div key={title} className="min-w-0">
          <dt className="text-caption font-medium text-ink-muted">{title}</dt>
          <dd className="mt-1 break-words text-title-sm font-bold tabular-nums">
            {decimal.format(n)}{i > 1 ? n === 1 ? " day" : " days" : ""}
            {i > 1 && <span aria-hidden className="mt-2 block h-1 overflow-hidden rounded-full bg-paper-sunken">
              <span className="block h-full origin-left rounded-full bg-ink-muted transition-transform duration-base motion-reduce:transition-none"
                style={{ transform: "scaleX(" + n / report.days.length + ")" }} />
            </span>}
          </dd>
        </div>)}
      </dl>
      <p className="text-caption text-ink-muted">All {report.days.length} days count, including zeroes. A run counts consecutive days with at least one task still closed in this window.</p>
    </section>
  )
}

interface Props {
  report: TaskStatistics
  filter: StatisticsFilter
  inspect: (f: StatisticsFilter) => void
}

const shades = ["bg-ink", "bg-ink-muted", "bg-ink-faint", "bg-line"] as const

export function DeadlinePanels({ report, filter, inspect }: Props) {
  const d = report.deadlines
  if (!d) return null
  const dated = d.closedEarly + d.closedOnDay + d.closedLate
  const timely = d.closedEarly + d.closedOnDay
  const scheduled = report.open.later - d.beyondWeek
  const peak = Math.max(...d.upcoming.map(day => day.due))
  const busiest = d.upcoming.filter(day => day.due === peak)
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Enter tier="panel" at={200} className="min-w-0">
        <section className={cn(panel, "h-full")} aria-labelledby="insights-due">
          <h2 className="scroll-mt-[var(--bar-clearance)] text-title-sm font-bold" id="insights-due" tabIndex={-1}>Next 7 days</h2>
          <p className="mt-2 text-body-sm text-ink-muted">
            {scheduled === 0 ? "No deadlines from tomorrow through " + shortDate(d.upcoming[6].date) + "."
              : scheduled + " due from tomorrow. " + (busiest.length === 1
                ? shortDate(busiest[0].date) + " has the most due (" + peak + ")."
                : busiest.length + " days share the peak of " + peak + ".")}
          </p>
          <div className="my-5 grid grid-cols-7 sm:gap-1">
            {d.upcoming.map(({ date, due }) => {
              const selected = filter.bucket === "dueDay" && filter.date === date
              const height = peak ? due / peak : 0
              return (
                <button key={date} aria-label={fullDay(date) + " · " + due + " due"} aria-pressed={selected}
                  aria-controls="task-detail" onClick={() => inspect({ bucket: "dueDay", date })}
                  className={cn("group flex min-w-0 flex-col items-center gap-1 rounded-lg py-2 text-caption font-semibold tabular-nums transition-colors duration-fast active:bg-accent-surface motion-reduce:transition-none",
                    selected ? "bg-accent-surface text-accent ring-2 ring-inset ring-accent forced-colors:underline" : "hover:bg-paper-sunken")}>
                  <span>{formatDay(date, { weekday: "short" })}</span>
                  <span className="text-ink-muted">{formatDay(date, { day: "numeric" })}</span>
                  <span className="relative my-1 h-16 w-2 overflow-hidden rounded-full bg-paper-sunken forced-colors:border">
                    <span className={cn("absolute inset-0 origin-bottom rounded-full transition-[transform,background-color] duration-base motion-reduce:transition-none",
                      selected || (due && due === peak) ? "bg-ink" : "bg-ink-subtle group-hover:bg-ink group-focus-visible:bg-ink")}
                      style={{ transform: "scaleY(" + height + ")" }} />
                  </span>
                  <span className="text-ink group-hover:text-accent">{due > 999 ? compact.format(due) : due}</span>
                </button>
              )
            })}
          </div>
          <div className="-mx-2 divide-y divide-line border-t border-line">
            {SCHEDULE.map(k => <button key={k} aria-controls="task-detail" aria-pressed={filter.bucket === k}
              className={cn(metricRow, "justify-between gap-2",
                filter.bucket === k && "text-accent underline underline-offset-4")}
              onClick={() => inspect({ bucket: k })}>
              {deadlineLabels[k]} <span className="tabular-nums">{d[k]}</span>
            </button>)}
          </div>
        </section>
      </Enter>
      <Enter tier="panel" at={240} className="min-w-0">
        <section className={cn(panel, "h-full", styles.timing)} aria-labelledby="insights-timing">
          <h2 id="insights-timing" className="scroll-mt-[var(--bar-clearance)] text-title-sm font-bold" tabIndex={-1}>Deadline timing</h2>
          {dated > 0 ? (
            <p className="mt-3 flex flex-wrap items-baseline gap-x-3">
              <strong className="break-words text-title tabular-nums sm:text-display">{onTimeRate(timely, dated)}</strong>
              <span className="text-body-sm font-semibold">{timely} of {dated} dated tasks closed on time</span>
            </p>
          ) : <p className="mt-4 text-body-sm text-ink-muted">No dated tasks closed in this window.</p>}
          <div aria-hidden className="my-5 flex h-4 overflow-hidden rounded-full bg-paper-sunken">
            {TIMING.map((k, i) => <span key={k} data-band={k} className={cn(shades[i], "transition-[flex-grow,opacity] duration-base motion-reduce:transition-none")}
              style={{ flexGrow: d[k] }} />)}
          </div>
          <div className="-mx-2 divide-y divide-line border-t border-line">
            {TIMING.map((k, i) => <button key={k} data-legend={d[k] ? k : undefined} aria-controls="task-detail" aria-pressed={filter.bucket === k}
              className={cn(metricRow, "gap-3",
                filter.bucket === k && "text-accent underline underline-offset-4")}
              onClick={() => inspect({ bucket: k })}>
              <span aria-hidden className={cn("size-2 shrink-0 rounded-full motion-safe:transition-transform motion-safe:duration-fast motion-safe:group-hover:scale-125 motion-safe:group-focus-visible:scale-125", shades[i])} />
              <span className="flex-1">{deadlineLabels[k]}</span>
              <span className="tabular-nums">{d[k]}</span>
            </button>)}
          </div>
          <p className="mt-4 text-caption text-ink-muted">Uses the current due date and the local day of completion. The bar includes all {report.closedInWindow} tasks in the window. Only dated tasks enter the percentage.</p>
        </section>
      </Enter>
    </div>
  )
}
