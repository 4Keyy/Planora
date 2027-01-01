import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, Check, Circle, ListFilter } from "lucide-react"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { StatusPanel } from "@/components/ui/status-panel"
import { daysBetween, formatDay } from "@/lib/calendar-date"
import { getResponseStatus, isServerUnavailableError } from "@/lib/errors"
import { localDate } from "@/lib/task-statistics-summary"
import {
  countFor, getStatisticsItems, type DeadlineBucket, type OpenBucket, type StatisticsFilter, type StatisticsItem, type TaskStatistics,
} from "@/lib/task-statistics"
import { fullDay, linkStyle, panel, shortDate } from "./archive-chart"

export const deadlineLabels: Record<OpenBucket | DeadlineBucket, string> = {
  overdue: "Overdue", today: "Due today", later: "Due later", undated: "No due date",
  closedEarly: "Before the due date", closedOnDay: "On the due date",
  closedLate: "After the due date", closedUndated: "Closed without a due date",
  overdueRecent: "1–6 days late", overdueOlder: "7+ days late", beyondWeek: "Due after next 7 days",
}

export function selectionTitle(r: TaskStatistics, f: StatisticsFilter): string {
  switch (f.bucket) {
    case "closedDay": return fullDay(f.date)
    case "dueDay": return "Due " + fullDay(f.date)
    case "closedWithoutTime": return "No completion date"
    case "closedWindow": {
      if (f.weekIndex === undefined) return "All closed tasks"
      const index = f.weekIndex * 7
      return shortDate(r.days[index].date) + " – " + shortDate(r.days[index + 6].date)
    }
    default: return deadlineLabels[f.bucket]
  }
}

type DetailProps = {
  report: TaskStatistics
  filter: StatisticsFilter
  refresh: () => void
  refreshing: boolean
}

function taskDates(row: StatisticsItem, report: TaskStatistics, closed: boolean) {
  const completed = row.completedAt ? localDate(row.completedAt, report.timeZone) : null
  const due = row.dueDay
  const label = (day: string) => day.slice(0, 4) === report.untilExclusive.slice(0, 4)
    ? shortDate(day) : formatDay(day, { month: "short", day: "numeric", year: "numeric" })
  const parts: string[] = []
  if (completed) parts.push("Closed " + label(completed))
  if (due) {
    parts.push("Due " + label(due))
    const gap = daysBetween(due, completed ?? report.untilExclusive)
    if (completed && !gap) parts.push("On the due date")
    else if (completed || (!closed && gap > 0)) {
      const n = Math.abs(gap)
      parts.push(n + (n === 1 ? " day" : " days") + (gap > 0 ? " late" : " early"))
    }
  }
  return parts.join(" · ")
}

export function TaskDetail({ report, filter, refresh, refreshing }: DetailProps) {
  const title = selectionTitle(report, filter)
  const total = countFor(report, filter)
  const closed = filter.bucket.startsWith("closed")
  const [rows, setRows] = useState<StatisticsItem[]>([])
  const [verified, setVerified] = useState(report.snapshot)
  const checking = verified !== report.snapshot
  const [cursor, setCursor] = useState<string>()
  const [phase, setPhase] = useState<"loading" | "appending" | "retry" | "ready" | "failed" | "stale">(total ? "loading" : "ready")
  const appending = phase === "appending"
  const request = useRef<AbortController | null>(null)
  const firstNewRow = useRef<HTMLAnchorElement | null>(null)
  const depth = useRef(0)
  const [firstIndex, setFirstIndex] = useState(0)
  const load = useCallback(async (after?: string, current: StatisticsItem[] = [], trigger?: HTMLButtonElement) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setPhase(after ? "appending" : "loading")
    try {
      // Rebuild an expanded list from page one when the snapshot changes.
      // Commit the new rows together so the scroll container never collapses.
      const next = [...current]
      const ids = new Set(current.map(row => row.id))
      const target = Math.min(depth.current, total)
      let cursor = after
      do {
        const page = await getStatisticsItems(report, filter, controller.signal, cursor)
        if (controller.signal.aborted) return
        next.push(...page.items)
        page.items.forEach(row => ids.add(row.id))
        if (!page.items.length || ids.size !== next.length || next.length > total
          || !!page.nextCursor !== (next.length < total)) {
          setRows([])
          setCursor(undefined)
          setPhase("stale")
          return
        }
        cursor = page.nextCursor ?? undefined
      } while (cursor && next.length < target)
      depth.current = next.length
      setCursor(cursor)
      setFirstIndex(current.length)
      setRows(next)
      setVerified(report.snapshot)
      setPhase("ready")
      if (after) requestAnimationFrame(() => {
        // The user may already be reading another row or navigating the report.
        if (!controller.signal.aborted && (document.activeElement === trigger || document.activeElement === document.body)) {
          firstNewRow.current?.focus()
        }
      })
    } catch (error) {
      if (controller.signal.aborted) return
      const status = getResponseStatus(error)
      // Only a transient append failure can reuse a verified page and its cursor.
      if (after && (isServerUnavailableError(error) || status === 408 || status === 429 || (status ?? 0) >= 500)) {
        setPhase("retry")
        return
      }
      setRows([])
      setCursor(undefined)
      setPhase(status === 409 || status === 401 || status === 403 ? "stale" : "failed")
    }
  }, [report, filter, total])

  // The parent keys this list by selection and login. A new snapshot starts with no cursor.
  useEffect(() => {
    if (total) void load()
    else {
      depth.current = 0
      setVerified(report.snapshot)
      setRows([])
      setCursor(undefined)
      setPhase("ready")
    }
    return () => request.current?.abort()
  }, [load, total, report.snapshot])

  return (
    <section className={panel + " grow"} id="task-detail" aria-labelledby="detail-heading">
      <p className={FIELD_LABEL_CLASS}>{closed ? "Archive selection" : "Open tasks"}</p>
      <h2 id="detail-heading" tabIndex={-1} className="mt-3 scroll-mt-[calc(var(--bar-clearance)+3rem)] text-title-sm font-bold">{title}</h2>
      <p className="mt-1 text-body-sm text-ink-muted" role="status">
        {phase === "stale" ? "The selection is out of date." : total === 0 ? "No tasks in this selection."
          : phase === "loading" ? "Loading tasks…" : phase === "failed" ? "Details unavailable."
            : rows.length + " of " + total + (total === 1 ? " task" : " tasks")
              + (appending ? " · Loading more…" : phase === "retry" ? " · Couldn’t load more." : "")}
      </p>
      {total === 0 && <p className="mt-4 flex items-center gap-3 rounded-lg bg-paper-sunken p-3 text-body-sm text-ink-muted">
        <ListFilter size={20} aria-hidden className="shrink-0" />
        Choose another date or group to see its tasks.
      </p>}
      {phase === "stale" || phase === "failed" ? (
        <StatusPanel as="p" tone="alert" size="compact" className="mt-5"
          title={phase === "stale" ? "Your archive needs a refresh" : "Couldn’t load this list"}
          action={phase === "stale" ? { label: "Refresh report", onClick: refresh, loading: refreshing }
            : { label: "Retry list", onClick: () => void load() }} />
      ) : (
        <>
          <ul className="mt-3 max-h-80 divide-y divide-line overflow-y-auto p-1 empty:hidden lg:max-h-56" inert={checking}
            aria-busy={phase === "loading" || appending || checking} aria-hidden={checking || undefined}>
            {!rows.length && phase === "loading" &&
              Array.from({ length: Math.min(total, 5) }, (_, i) => <li key={i} aria-hidden className="py-2">
                <span className="skeleton block h-12 rounded-md" />
              </li>)}
            {rows.map((row, i) => {
              const details = checking ? "" : taskDates(row, report, closed)
              return (
              <li key={row.id}>
                {checking ? <span className="block min-h-12 rounded-md bg-paper-sunken" /> : <Link href={"/branch/" + row.id} prefetch={false}
                  ref={i === firstIndex ? firstNewRow : undefined}
                  className="group flex min-h-12 items-center gap-2 rounded-sm px-1 py-3 text-body-sm font-semibold transition-colors duration-fast hover:bg-paper-sunken active:bg-accent-surface motion-safe:animate-fade-in motion-reduce:transition-none sm:gap-3 sm:px-2">
                  {closed ? <Check size={20} aria-hidden className="shrink-0 rounded-full bg-paper-sunken p-1" />
                    : <Circle aria-hidden size={16} className="shrink-0 text-ink-subtle" />}
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><span className="underline-offset-4 group-hover:underline group-focus-visible:underline">{row.displayTitle}</span>
                    {details && <span className="mt-1 block text-caption font-medium text-ink-muted">
                      {details}
                    </span>}
                  </span>
                  <ArrowUpRight size={16} aria-hidden className="shrink-0 text-ink-muted transition-transform duration-fast motion-safe:group-hover:-translate-y-0.5 motion-safe:group-hover:translate-x-0.5 motion-reduce:transition-none" />
                </Link>}
              </li>
              )
            })}
          </ul>
          {cursor && <button type="button" className={linkStyle + " mt-2 min-w-32 justify-center border border-line px-3 hover:bg-paper-sunken"}
            disabled={checking || phase === "loading"} onClick={event => {
              if (appending) {
                request.current?.abort()
                setPhase("ready")
              } else void load(cursor, rows, event.currentTarget)
            }}>
            {appending ? "Cancel loading" : phase === "retry" ? "Retry loading" : "Show more"}
          </button>}
        </>
      )}
    </section>
  )
}
