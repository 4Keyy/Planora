import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, Check, Circle } from "lucide-react"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { StatusPanel } from "@/components/ui/status-panel"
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

function inspectStatus(error: unknown) {
  if (!error || typeof error !== "object" || !("response" in error)) return
  const response = error.response
  if (response && typeof response === "object" && "status" in response) return response.status
}

type DetailProps = {
  report: TaskStatistics
  filter: StatisticsFilter
  refresh: () => void
}

export function TaskDetail({ report, filter, refresh }: DetailProps) {
  const title = selectionTitle(report, filter)
  const total = countFor(report, filter)
  const closed = filter.bucket.startsWith("closed")
  const [rows, setRows] = useState<StatisticsItem[]>([])
  const [verified, setVerified] = useState(report.snapshot)
  const checking = verified !== report.snapshot
  const [cursor, setCursor] = useState<string>()
  const [phase, setPhase] = useState<"loading" | "ready" | "failed" | "stale">(total ? "loading" : "ready")
  const request = useRef<AbortController | null>(null)
  const firstNewRow = useRef<HTMLAnchorElement | null>(null)
  const depth = useRef(0)
  const [firstIndex, setFirstIndex] = useState(0)
  const load = useCallback(async (after?: string, current: StatisticsItem[] = []) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setPhase("loading")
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
        if (!controller.signal.aborted) firstNewRow.current?.focus()
      })
    } catch (error) {
      if (controller.signal.aborted) return
      const status = inspectStatus(error)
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
    <section className={panel} id="task-detail" aria-labelledby="detail-heading">
      <p className={FIELD_LABEL_CLASS}>{closed ? "Archive selection" : "Open tasks"}</p>
      <h2 id="detail-heading" tabIndex={-1} className="mt-3 scroll-mt-[var(--bar-clearance)] text-title-sm font-bold">{title}</h2>
      <p className="mt-1 text-body-sm text-ink-muted" role="status">
        {phase === "stale" ? "The selection is out of date." : total === 0 ? "No tasks in this selection."
          : phase === "loading" ? "Loading tasks…" : phase === "failed" ? "Details unavailable."
            : rows.length + " of " + total + (total === 1 ? " task" : " tasks")}
      </p>
      {phase === "stale" || phase === "failed" ? (
        <StatusPanel as="p" tone="alert" size="compact" className="mt-5"
          title={phase === "stale" ? "Your archive needs a refresh" : "Couldn’t load this list"}
          action={phase === "stale" ? { label: "Refresh report", onClick: refresh }
            : { label: "Retry list", onClick: () => void load() }} />
      ) : (
        <>
          <ul className="mt-4 max-h-80 divide-y divide-line overflow-y-auto p-1" inert={checking}
            aria-busy={checking} aria-hidden={checking || undefined}>
            {rows.map((row, i) => (
              <li key={row.id}>
                {checking ? <span className="block min-h-12 rounded-md bg-paper-sunken" /> : <Link href={"/branch/" + row.id} prefetch={false}
                  ref={i === firstIndex ? firstNewRow : undefined}
                  className="group flex min-h-12 items-center gap-3 rounded-sm py-3 text-body-sm font-semibold transition-colors duration-fast hover:bg-paper-sunken active:bg-accent-surface motion-reduce:transition-none">
                  {closed ? <Check size={20} aria-hidden className="shrink-0 rounded-full bg-paper-sunken p-1" />
                    : <Circle aria-hidden size={16} className="shrink-0 text-ink-subtle" />}
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><span className="underline-offset-4 group-hover:underline group-focus-visible:underline">{row.displayTitle}</span>
                    {row.dueDay && <span className="mt-1 block text-caption font-medium text-ink-muted">
                      Due {shortDate(row.dueDay)}
                    </span>}
                  </span>
                  <ArrowUpRight size={16} aria-hidden className="shrink-0 text-ink-muted" />
                </Link>}
              </li>
            ))}
          </ul>
          {cursor && <button className={linkStyle} disabled={checking || phase === "loading"} onClick={() => void load(cursor, rows)}>
            Show more
          </button>}
        </>
      )}
    </section>
  )
}
