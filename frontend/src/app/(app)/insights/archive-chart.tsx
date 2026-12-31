import { useState, type KeyboardEvent } from "react"
import { ArrowUpRight, ChevronDown } from "lucide-react"
import { useEnter } from "@/components/animated/entrance"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { formatDay } from "@/lib/calendar-date"
import { UI_LOCALE } from "@/lib/datetime"
import { countFor, type StatisticsFilter, type TaskStatistics } from "@/lib/task-statistics"
import { cn } from "@/lib/utils"

export const panel = "min-w-0 rounded-xl border border-line bg-paper p-4 shadow-sm sm:p-6 lg:p-8"
export const linkStyle = "inline-flex min-h-11 items-center gap-1 rounded-sm text-body-sm font-semibold text-accent hover:underline"
export const shortDate = (d: string) => formatDay(d, { month: "short", day: "numeric" })
export const fullDay = (d: string) => formatDay(d, { weekday: "long", month: "short", day: "numeric" })

type Props = {
  report: TaskStatistics
  filter: StatisticsFilter
  select: (filter: StatisticsFilter) => void
}

function ArchiveBar({ index, active, filled }: { index: number; active: boolean; filled: boolean }) {
  const entrance = useEnter("chip", { at: 180, index, motion: "grow", ready: filled })
  return <span className={cn("block h-full origin-bottom rounded-t-sm transition-colors duration-fast forced-colors:border-2",
    filled && entrance.className, active ? "bg-ink" : filled ? "bg-ink-subtle group-hover:bg-ink-muted" : "bg-line-strong")}
    style={filled ? entrance.style : undefined} />
}

export function ArchiveChart({ report, filter, select }: Props) {
  const [table, showTable] = useState(false)
  const [calendar, showCalendar] = useState(false)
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
          key: first, label: shortDate(first), name: shortDate(first) + " – " + shortDate(last),
          value: countFor(report, query), query,
          active: filter.bucket === "closedWindow" ? filter.weekIndex === i
            : filter.bucket === "closedDay" && filter.date >= first && filter.date <= last,
        }
      })
    : days.map(({ date, closed }) => ({
        key: date, label: formatDay(date, { weekday: "short" }), name: fullDay(date),
        value: closed, query: { bucket: "closedDay", date } as const,
        active: filter.bucket === "closedDay" && filter.date === date,
      }))
  const max = Math.max(1, ...groups.map(g => g.value))
  const jump = (event: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return
    const n = groups.length
    const index = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[event.key]
    if (index === undefined) return
    event.preventDefault()
    event.currentTarget.parentElement?.querySelectorAll("button")[index]?.focus()
    select(groups[index].query)
  }

  return (
    <section className={panel} aria-labelledby="archive-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={FIELD_LABEL_CLASS} id="archive-heading">Closed in my archive</h2>
        <span className="text-caption font-medium text-ink-muted">{days.length} full days</span>
      </div>
      <div className="mt-4 flex flex-wrap items-baseline gap-x-3">
        <span className="break-all text-display font-bold tabular-nums tracking-tight sm:text-hero">{report.closedInWindow}</span>
        <span className="text-body font-semibold">{report.closedInWindow === 1 ? "task" : "tasks"} still closed</span>
      </div>
      <p className="mt-2 text-body-sm text-ink-muted">
        {shortDate(report.from)} – {shortDate(days[days.length - 1].date)} · {weekly ? "Weeks starting" : "Daily totals"}
      </p>
      <div className="relative my-4">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-11 top-8 grid grid-rows-4 border-b border-line-strong">
          {[0, 1, 2, 3].map(n => <div key={n} className="border-t border-line" />)}
        </div>
        <div className="relative flex gap-1" role="group" aria-label={weekly ? "Select a week" : "Select a day"}>
          {groups.map((g, i) => (
            <button type="button" key={g.key} aria-pressed={g.active} aria-controls="task-detail"
              aria-label={g.name + ", " + g.value + " closed " + (g.value === 1 ? "task" : "tasks")}
              className={cn("group flex min-w-0 flex-1 flex-col items-center rounded-md pt-8 transition-colors duration-fast",
                g.active ? "bg-accent-surface/60 text-accent" : "text-ink hover:bg-paper-sunken")}
              onClick={() => select(g.query)} onKeyDown={e => jump(e, i)}>
              <span className="relative flex h-36 w-full items-end justify-center sm:h-44" aria-hidden>
                <span className="relative w-2/3 max-w-10" style={{ height: Math.max(1, 100 * g.value / max) + "%" }}>
                  <span className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 text-caption font-bold tabular-nums sm:text-body-sm">
                    {g.value > 999 ? new Intl.NumberFormat(UI_LOCALE, { notation: "compact" }).format(g.value) : g.value}
                  </span>
                  <ArchiveBar index={i} active={g.active} filled={g.value > 0} />
                </span>
              </span>
              <span aria-hidden className={cn("inline-flex min-h-11 items-center text-caption font-semibold sm:text-body-sm",
                g.active && "underline underline-offset-4")}>{g.label}</span>
            </button>
          ))}
        </div>
      </div>
      <dl className="mb-4 flex flex-wrap items-baseline justify-between gap-2 text-caption font-medium text-ink-muted">
        <div className="flex items-baseline gap-2">
          <dt>Days with closed tasks</dt>
          <dd className="font-bold tabular-nums text-ink">{represented} of {days.length}</dd>
        </div>
        <div className="flex items-baseline gap-2">
          <dt>Daily peak</dt>
          <dd className="font-bold tabular-nums text-ink">{dailyPeak}</dd>
        </div>
      </dl>
      {weekly && (
        <div className="mb-2 border-t border-line">
          <button type="button" className={linkStyle} aria-expanded={calendar} aria-controls="archive-calendar"
            onClick={() => showCalendar(!calendar)}>
            {calendar ? "Hide daily map" : "Explore 28 days"}
            <ChevronDown size={16} aria-hidden className={cn("transition-transform duration-fast motion-reduce:transition-none",
              calendar && "rotate-180")} />
          </button>
          <div id="archive-calendar" hidden={!calendar}>
            {calendar && <div className="mb-4 grid grid-cols-7 gap-1" role="group" aria-label="Daily map">
              {days.slice(0, 7).map(d => (
                <span key={d.date} className="py-1 text-center text-caption font-medium text-ink-muted">
                  {formatDay(d.date, { weekday: "narrow" })}
                </span>
              ))}
              {days.map(({ date, closed }) => {
                const active = filter.bucket === "closedDay" && filter.date === date
                return (
                  <button type="button" key={date} aria-pressed={active} aria-controls="task-detail"
                    aria-label={fullDay(date) + " · " + closed + " closed"} onClick={() => select({ bucket: "closedDay", date })}
                    className={cn("relative flex min-h-14 min-w-0 flex-col items-center justify-center rounded-md text-caption tabular-nums transition-transform duration-fast motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-95",
                      active && "outline outline-2 outline-accent forced-colors:underline")}>
                    <span aria-hidden className="absolute inset-0 rounded-md bg-accent"
                      style={{ opacity: closed === 0 ? 0.035 : 0.08 + 0.21 * closed / dailyPeak }} />
                    <span aria-hidden className="relative">{formatDay(date, { day: "numeric" })}</span>
                    <strong aria-hidden className="relative">{closed > 999
                      ? new Intl.NumberFormat(UI_LOCALE, { notation: "compact" }).format(closed) : closed}</strong>
                  </button>
                )
              })}
            </div>}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-line pt-2">
        <button className={linkStyle} onClick={() => select({ bucket: "closedWindow" })}>
          All {report.closedInWindow} {report.closedInWindow === 1 ? "task" : "tasks"} <ArrowUpRight size={16} aria-hidden />
        </button>
        <button className={linkStyle} aria-expanded={table} aria-controls="archive-table" onClick={() => showTable(!table)}>
          {table ? "Hide table" : "View table"} <ChevronDown size={16} aria-hidden className={table ? "rotate-180" : ""} />
        </button>
      </div>
      <div id="archive-table" hidden={!table}>
        {table && <table className="w-full text-left text-body-sm tabular-nums">
          <caption className="sr-only">Daily archive totals in {report.timeZone}</caption>
          <thead><tr><th scope="col">Date</th><th scope="col" className="text-right">Closed</th></tr></thead>
          <tbody>{days.map(d => (
            <tr key={d.date} className="border-t border-line">
              <th scope="row"><button className={linkStyle} onClick={() => select({ bucket: "closedDay", date: d.date })}>
                {fullDay(d.date)}
              </button></th>
              <td className="text-right">{d.closed}</td>
            </tr>
          ))}</tbody>
          <tfoot><tr className="border-t border-line"><th scope="row" className="py-3">Total</th>
            <td className="text-right font-bold">{report.closedInWindow}</td></tr></tfoot>
        </table>}
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-x-4">
        <button className={linkStyle} onClick={() => select({ bucket: "closedDay", date: report.untilExclusive })}>
          Today · {report.closedToday} closed
        </button>
        {report.closedWithoutTime > 0 && <button className={linkStyle} onClick={() => select({ bucket: "closedWithoutTime" })}>
          No completion date · {report.closedWithoutTime}
        </button>}
      </div>
    </section>
  )
}
