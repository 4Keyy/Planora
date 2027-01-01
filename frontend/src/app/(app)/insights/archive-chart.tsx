import { useRef, useState, type KeyboardEvent } from "react"
import { ArrowUpRight, CalendarDays, Table2 } from "lucide-react"
import { useEnter } from "@/components/animated/entrance"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { NumberRoll } from "@/components/ui/number-roll"
import { formatDay } from "@/lib/calendar-date"
import { UI_LOCALE } from "@/lib/datetime"
import { countFor, type StatisticsFilter, type TaskStatistics } from "@/lib/task-statistics"
import { cn } from "@/lib/utils"
import { chartKey } from "./chart-controls"

export const panel = "min-w-0 rounded-xl border border-line bg-paper p-4 shadow-sm sm:p-6"
export const linkStyle = "inline-flex min-h-11 items-center gap-1 rounded-sm text-body-sm font-semibold text-accent underline-offset-4 decoration-transparent underline transition-colors duration-fast hover:decoration-current focus-visible:decoration-current active:bg-paper-sunken motion-reduce:transition-none"
const archiveChoice = cn(linkStyle, "grow justify-center rounded-md bg-paper-sunken px-2 tabular-nums hover:bg-accent-surface aria-pressed:bg-accent-surface aria-pressed:decoration-current")
export const shortDate = (d: string) => formatDay(d, { month: "short", day: "numeric" })
export const fullDay = (d: string) => formatDay(d, { weekday: "long", month: "short", day: "numeric" })

type Props = {
  report: TaskStatistics
  filter: StatisticsFilter
  select: (filter: StatisticsFilter) => void
}

export const compact = new Intl.NumberFormat(UI_LOCALE, { notation: "compact" })

function ArchiveBar({ index, active, fraction }: { index: number; active: boolean; fraction: number }) {
  const filled = fraction > 0
  const entrance = useEnter("chip", { at: 180, index, motion: "grow", ready: filled })
  return (
    <span className="absolute inset-0 origin-bottom transition-transform duration-base motion-reduce:transition-none"
      style={{ transform: "scaleY(" + fraction + ")" }}>
      <span className={cn("block h-full origin-bottom rounded-t-sm transition-colors duration-fast forced-colors:border-2",
        filled && entrance.className, active ? "bg-ink" : "bg-ink-subtle group-hover:bg-ink-muted")}
        style={filled ? entrance.style : undefined} />
    </span>
  )
}

export function ArchiveChart({ report, filter, select }: Props) {
  // Alternate views share the plot, so a table never pushes the rest of the report down.
  const [mode, setMode] = useState<"chart" | "calendar" | "table">("chart")
  const table = useRef<HTMLButtonElement>(null)
  const calendar = useRef<HTMLButtonElement>(null)
  function escape(event: KeyboardEvent<HTMLButtonElement>) {
    if (mode === "chart" || event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    const trigger = mode === "table" ? table : calendar
    trigger.current?.focus()
    setMode("chart")
  }
  const weekly = report.days.length === 28
  const days = report.days
  const represented = days.filter(day => day.closed > 0).length
  const dailyPeak = Math.max(...days.map(day => day.closed))
  const groups = weekly
    ? Array.from({ length: 4 }, (_, i) => {
        const first = days[i * 7].date
        const last = days[i * 7 + 6].date
        const query = { bucket: "closedWindow", weekIndex: i } as const
        return {
          key: first, label: shortDate(first), detail: shortDate(last), name: shortDate(first) + " – " + shortDate(last),
          value: countFor(report, query), query,
          active: filter.bucket === "closedWindow" ? filter.weekIndex === i
            : filter.bucket === "closedDay" && filter.date >= first && filter.date <= last,
        }
      })
    : days.map(({ date, closed }) => ({
        key: date, label: formatDay(date, { weekday: "short" }), detail: formatDay(date, { day: "numeric" }), name: fullDay(date),
        value: closed, query: { bucket: "closedDay", date } as const,
        active: filter.bucket === "closedDay" && filter.date === date,
      }))
  const max = Math.max(1, ...groups.map(g => g.value))
  const activeColumn = Math.max(0, groups.findIndex(g => g.active))
  const dayIndex = filter.bucket === "closedDay" ? days.findIndex(d => d.date === filter.date) : -1
  const mapEntry = dayIndex >= 0 ? dayIndex : activeColumn * 7

  return (
    <section className={cn(panel, "flex flex-col lg:h-full")} aria-labelledby="archive-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={FIELD_LABEL_CLASS} id="archive-heading">Closed in my archive</h2>
        <span className="text-caption font-medium text-ink-muted">{days.length} full days</span>
      </div>
      <div className="my-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <strong className="break-all text-display tabular-nums tracking-tight sm:text-hero">
              {report.closedInWindow > 9999 ? report.closedInWindow : <NumberRoll value={report.closedInWindow} />}
            </strong>
            <span className="text-body-sm font-semibold">{report.closedInWindow === 1 ? "task" : "tasks"} still closed</span>
          </div>
          <p className="mt-1 text-body-sm text-ink-muted">{shortDate(report.from)} – {shortDate(days[days.length - 1].date)}</p>
        </div>
        <dl className="flex flex-wrap gap-4 text-caption font-medium text-ink-muted">
          <div>
            <dt>Active days</dt>
            <dd className="mt-1 text-title-sm font-bold tabular-nums text-ink">{represented} of {days.length}</dd>
          </div>
          <div>
            <dt>Daily peak</dt>
            <dd className="mt-1 break-all text-title-sm font-bold tabular-nums text-ink">{dailyPeak}</dd>
          </div>
        </dl>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-2 border-t border-line pt-1">
        <span className="text-caption font-medium text-ink-muted max-sm:sr-only">
          {mode === "chart" && weekly ? "Week start and end" : "Daily totals"}
        </span>
        <div className="flex flex-wrap items-center justify-between gap-x-2 max-sm:w-full">
          {weekly && <button type="button" ref={calendar} className={cn(linkStyle, "rounded-md px-1 text-caption aria-expanded:bg-accent-surface sm:text-body-sm")}
            aria-expanded={mode === "calendar"} aria-controls="archive-calendar" onKeyDown={escape}
            onClick={() => setMode(mode === "calendar" ? "chart" : "calendar")}>
            <CalendarDays size={16} aria-hidden /> {mode === "calendar" ? "Hide daily map" : "Explore 28 days"}
          </button>}
          <button type="button" ref={table} className={cn(linkStyle, "rounded-md px-1 text-caption aria-expanded:bg-accent-surface sm:text-body-sm")}
            aria-expanded={mode === "table"} aria-controls="archive-table" onKeyDown={escape}
            onClick={() => setMode(mode === "table" ? "chart" : "table")}>
            <Table2 size={16} aria-hidden /> {mode === "table" ? "Hide table" : "View table"}
          </button>
        </div>
      </div>
      <div className="relative my-2 min-h-64 flex-1">
        {mode === "chart" && <div className="absolute inset-0 motion-safe:animate-fade-in">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-11 top-8 grid grid-rows-4 border-b border-line-strong">
            {[0, 1, 2, 3].map(n => <div key={n} className="border-t border-dashed border-line" />)}
          </div>
          <div className="relative flex h-full sm:gap-1" role="group" aria-label={weekly ? "Select a week" : "Select a day"}>
            {groups.map((g, i) => (
              <button type="button" key={g.key} aria-pressed={g.active} aria-controls="task-detail"
                tabIndex={i === activeColumn ? 0 : -1}
                aria-label={g.name + ", " + g.value + " closed " + (g.value === 1 ? "task" : "tasks")}
                className={cn("group flex min-w-0 flex-1 flex-col items-center rounded-md pt-8 transition-colors duration-fast active:bg-accent-surface motion-reduce:transition-none",
                  g.active ? "bg-ink/5 text-accent" : "text-ink hover:bg-ink/[0.03]")}
                onClick={() => select(g.query)} onKeyDown={e => {
                  const next = chartKey(e, i, groups.length)
                  if (next !== undefined) select(groups[next].query)
                }}>
                <span className="relative flex w-full flex-1 items-end justify-center" aria-hidden>
                  <span className="relative h-full w-3/5 max-w-12">
                    <span className="absolute inset-0 rounded-t-sm bg-ink/[0.025] transition-colors duration-fast group-hover:bg-ink/5 group-focus-visible:bg-ink/5 motion-reduce:transition-none" />
                    <span className={cn("absolute left-1/2 mb-1 -translate-x-1/2 rounded-full px-1 text-caption font-bold tabular-nums transition-colors duration-fast motion-reduce:transition-none sm:px-2 sm:text-body-sm",
                      g.active ? "bg-ink text-paper" : "bg-paper text-ink-muted group-hover:text-ink")}
                      style={{ bottom: 100 * g.value / max + "%" }}>
                      {g.value > 999 ? compact.format(g.value) : g.value}
                    </span>
                    <ArchiveBar index={i} active={g.active} fraction={g.value / max} />
                  </span>
                </span>
                <span aria-hidden className="flex h-11 flex-col items-center justify-center text-caption font-semibold sm:text-body-sm">
                  <span className={g.active ? "underline underline-offset-2" : undefined}>{g.label}</span>
                  <span className="text-caption font-medium tabular-nums text-ink-muted">{g.detail}</span>
                </span>
              </button>
            ))}
          </div>
        </div>}
        {weekly && <div id="archive-calendar" inert={mode !== "calendar"}>
          {mode === "calendar" && <div className="absolute inset-0 grid grid-cols-7 grid-rows-[auto_repeat(4,1fr)] gap-1 overflow-y-auto p-1 motion-safe:animate-fade-in" role="group" aria-label="Daily map">
            {days.slice(0, 7).map(d => (
              <span key={d.date} className="text-center text-caption font-medium text-ink-muted">
                {formatDay(d.date, { weekday: "narrow" })}
              </span>
            ))}
            {days.map(({ date, closed }, i) => {
              const active = filter.bucket === "closedDay" && filter.date === date
              return (
                <button type="button" key={date} aria-pressed={active} aria-controls="task-detail"
                  tabIndex={i === mapEntry ? 0 : -1}
                  onKeyDown={e => {
                    escape(e)
                    const next = chartKey(e, i, days.length, 7)
                    if (next !== undefined) select({ bucket: "closedDay", date: days[next].date })
                  }}
                  aria-label={fullDay(date) + " · " + closed + " closed"} onClick={() => select({ bucket: "closedDay", date })}
                  className={cn("relative flex min-h-11 min-w-0 flex-col items-center justify-center rounded-md text-caption tabular-nums transition-colors duration-fast hover:bg-paper-sunken active:bg-accent-surface",
                    active && "outline outline-2 outline-accent forced-colors:underline")}>
                  <span aria-hidden className="absolute inset-0 rounded-md bg-accent transition-opacity duration-base motion-reduce:transition-none"
                    style={{ opacity: closed === 0 ? 0.035 : 0.08 + 0.21 * closed / dailyPeak }} />
                  <span aria-hidden className="relative">{formatDay(date, { day: "numeric" })}</span>
                  <strong aria-hidden className="relative">{closed > 999 ? compact.format(closed) : closed}</strong>
                </button>
              )
            })}
          </div>}
        </div>}
        <div id="archive-table" inert={mode !== "table"}>
          {mode === "table" && <div className="absolute inset-0 overflow-y-auto p-1 motion-safe:animate-fade-in">
            <table className="w-full text-left text-body-sm tabular-nums">
              <caption className="sr-only">Daily archive totals in {report.timeZone}</caption>
              <thead className="sticky top-0 bg-paper"><tr><th scope="col" className="py-2">Date</th><th scope="col" className="text-right">Closed</th></tr></thead>
              <tbody>{days.map(d => (
                <tr key={d.date} className="border-t border-line transition-colors duration-fast focus-within:bg-paper-sunken hover:bg-paper-sunken motion-reduce:transition-none">
                  <th scope="row"><button className={cn(linkStyle, "w-full scroll-mt-12 text-left aria-pressed:decoration-current")}
                    onKeyDown={escape}
                    aria-controls="task-detail" aria-pressed={filter.bucket === "closedDay" && filter.date === d.date}
                    onClick={() => select({ bucket: "closedDay", date: d.date })}>
                    {fullDay(d.date)}
                  </button></th>
                  <td className="text-right">{d.closed}</td>
                </tr>
              ))}</tbody>
              <tfoot><tr className="border-t border-line"><th scope="row" className="py-3">Total</th>
                <td className="text-right font-bold">{report.closedInWindow}</td></tr></tfoot>
            </table>
          </div>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2 border-t border-line pt-3">
        <button className={archiveChoice} aria-controls="task-detail"
          aria-pressed={filter.bucket === "closedWindow" && filter.weekIndex == null}
          onClick={() => select({ bucket: "closedWindow" })}>
          All {report.closedInWindow} {report.closedInWindow === 1 ? "task" : "tasks"} <ArrowUpRight size={16} aria-hidden />
        </button>
        <button className={archiveChoice} aria-controls="task-detail"
          aria-pressed={filter.bucket === "closedDay" && filter.date === report.untilExclusive}
          onClick={() => select({ bucket: "closedDay", date: report.untilExclusive })}>
          Today · {report.closedToday} closed
        </button>
        {report.closedWithoutTime > 0 && <button className={archiveChoice} aria-controls="task-detail"
          aria-pressed={filter.bucket === "closedWithoutTime"} onClick={() => select({ bucket: "closedWithoutTime" })}>
          No completion date · {report.closedWithoutTime}
        </button>}
      </div>
    </section>
  )
}
