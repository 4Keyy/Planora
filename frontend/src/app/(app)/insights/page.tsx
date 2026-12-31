"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, ArrowUp, RefreshCw, Timer } from "lucide-react"
import { Enter } from "@/components/animated/entrance"
import { PageHeader } from "@/components/layout/page-header"
import { StatusPanel } from "@/components/ui/status-panel"
import { formatDay, localDay, viewerTimeZone } from "@/lib/calendar-date"
import { useFeedSync, useRealtimeResync } from "@/lib/realtime/hooks"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"
import {
  getTaskStatistics, OPEN_BUCKETS, SCHEDULE, TIMING, validateDeadlines,
  type StatisticsFilter, type StatisticsPeriod, type TaskStatistics,
} from "@/lib/task-statistics"
import { cn } from "@/lib/utils"
import { linkStyle, panel } from "./archive-chart"
import { SegmentMarker } from "./chart-controls"
import { deadlineLabels, TaskDetail } from "./task-detail"
import { DeadlinePanels, Rhythm } from "./patterns"
import { ArchiveExplorer, comparableWeek } from "./week-comparison"

function initialFilter(params: URLSearchParams, report: TaskStatistics): StatisticsFilter {
  const name = params.get("bucket")
  if (report.deadlines) {
    const detail = [...TIMING, ...SCHEDULE].find(k => k === name)
    if (detail) return { bucket: detail }
    const due = params.get("date")
    if (name === "dueDay" && due && report.deadlines.upcoming.some(d => d.date === due)) return { bucket: name, date: due }
  }
  const bucket = OPEN_BUCKETS.find(k => k === name)
  if (bucket) return { bucket }
  if (name === "closedWithoutTime") return { bucket: name }
  if (name === "closedDay") {
    const date = params.get("date")
    if (date && (date === report.untilExclusive || report.days.some(d => d.date === date))) return { bucket: name, date }
  }
  if (name === "closedWindow") {
    const index = params.get("weekIndex")
    return index && /^[0-3]$/.test(index) && report.days.length === 28
      ? { bucket: name, weekIndex: Number(index) } : { bucket: name }
  }
  const last = report.days.findLastIndex(d => d.closed > 0)
  const i = last < 0 ? report.days.length - 1 : last
  return report.days.length === 7 ? { bucket: "closedDay", date: report.days[i].date }
    : { bucket: "closedWindow", weekIndex: Math.floor(i / 7) }
}

function queryFor(days: StatisticsPeriod, filter?: StatisticsFilter) {
  const q = new URLSearchParams({ days: String(days) })
  if (filter) {
    q.set("bucket", filter.bucket)
    if ("date" in filter) q.set("date", filter.date)
    if (filter.bucket === "closedWindow" && filter.weekIndex != null) q.set("weekIndex", String(filter.weekIndex))
  }
  return "/insights?" + q.toString()
}

type View = {
  report: TaskStatistics
  filter: StatisticsFilter
  notice?: string
}

export default function Insights() {
  const owner = useAuthStore(s => s.isAuthenticated && s.user?.userId ? sessionEpoch() + "/" + s.user.userId : null)
  return owner ? <PersonalInsights key={owner} /> : null
}

function PersonalInsights() {
  const params = useSearchParams()
  const [period, setPeriod] = useState<StatisticsPeriod>(params.get("days") === "28" ? 28 : 7)
  const [view, setView] = useState<View>()
  const [comparison, setComparison] = useState({ calendar: "", index: 3 })
  const [error, setError] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const selection = useRef<Partial<Record<StatisticsPeriod, StatisticsFilter>>>({})
  const request = useRef<AbortController | null>(null)
  const read = useCallback(async (background = false) => {
    request.current?.abort()
    const controller = new AbortController()
    const lifetime = sessionSignal()
    request.current = controller
    if (!background) setView(undefined)
    setError(false)
    try {
      const report = await getTaskStatistics(period, controller.signal)
      if (controller.signal.aborted || lifetime.aborted) return
      validateDeadlines(report)
      const params = new URLSearchParams(window.location.search)
      const movedToToday = params.get("bucket") === "dueDay" && params.get("date") === report.untilExclusive
      const filter: StatisticsFilter = movedToToday ? { bucket: "today" } : initialFilter(params, report)
      const moved = (params.get("bucket") === "dueDay" || params.get("bucket") === "closedDay")
        && (params.get("bucket") !== filter.bucket || !("date" in filter) || params.get("date") !== filter.date)
      if (moved) window.history.replaceState(null, "", queryFor(period, filter))
      selection.current[period] = filter
      if (period === 28) {
        const calendar = report.timeZone + "/" + report.from
        setComparison(previous => previous.calendar === calendar ? previous
          : { calendar, index: comparableWeek(report, filter) ?? 3 })
      }
      setView({ report, filter, notice: movedToToday ? "The selected deadline is today."
        : moved ? "That date is outside this report. Showing the latest available selection." : undefined })
    } catch {
      if (!controller.signal.aborted && !lifetime.aborted) {
        setView(undefined)
        setError(true)
      }
    } finally {
      if (request.current === controller) setRefreshing(false)
    }
  }, [period])

  useEffect(() => {
    void read()
    const onVisibility = () => {
      if (document.visibilityState === "visible") void read()
      else {
        request.current?.abort()
        setView(undefined)
      }
    }
    const zone = viewerTimeZone()
    const date = localDay()
    let lastZone = zone
    let lastDate = date
    const clock = setInterval(() => {
      if (document.visibilityState !== "visible") return
      const nextDate = localDay()
      const nextZone = viewerTimeZone()
      if (nextDate !== lastDate || lastZone !== nextZone) {
        lastDate = nextDate
        lastZone = nextZone
        void read()
      }
    }, 30_000)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      request.current?.abort()
      clearInterval(clock)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [read])
  useFeedSync(() => { if (document.visibilityState === "visible") void read(true) })
  useRealtimeResync(() => { if (document.visibilityState === "visible") void read(true) })

  function selectPeriod(days: StatisticsPeriod) {
    if (days === period) return
    request.current?.abort()
    setView(undefined)
    setError(false)
    window.history.replaceState(null, "", queryFor(days, selection.current[days]))
    setPeriod(days)
  }

  function select(filter: StatisticsFilter) {
    if (!view || queryFor(period, view.filter) === queryFor(period, filter)) return
    selection.current[period] = filter
    window.history.replaceState(null, "", queryFor(period, filter))
    setView({ report: view.report, filter })
  }

  const refresh = () => {
    if (refreshing) return
    // Keep the current report in place until its replacement arrives. A
    // visibility or account change still removes the old report immediately.
    setRefreshing(true)
    void read(true)
  }
  const jump = (id: string) => {
    const target = document.getElementById(id)
    if (!target) return
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: "start",
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" })
  }
  const inspect = (filter: StatisticsFilter) => {
    select(filter)
    requestAnimationFrame(() => jump("detail-heading"))
  }
  const totalOpen = view ? OPEN_BUCKETS.reduce((n, k) => n + view.report.open[k], 0) : 0

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-8 text-ink sm:space-y-5">
      <nav id="insights-start" aria-label="Report navigation" tabIndex={-1}
        className="flex scroll-mt-[var(--bar-clearance)] items-center justify-between gap-2 rounded-md">
        <Link href="/dashboard" className={linkStyle}><ArrowLeft size={16} aria-hidden /> Dashboard</Link>
        <Link href="/focus" className={linkStyle}><Timer size={16} aria-hidden /> Focus</Link>
      </nav>
      <PageHeader title="Insights" description="Your visible top-level tasks · Subtasks and hidden tasks excluded"
        actions={
          <div className="relative grid w-full grid-cols-2 rounded-full bg-paper-sunken p-1 sm:w-auto" role="group" aria-label="Period">
            <SegmentMarker index={period === 7 ? 0 : 1} count={2} />
            {([7, 28] as const).map(days => (
              <button key={days} aria-pressed={days === period} onClick={() => selectPeriod(days)}
                className={cn("relative min-h-11 rounded-full px-5 text-body-sm font-semibold transition-colors duration-fast motion-reduce:transition-none",
                  days === period ? "forced-colors:underline" : "text-ink-muted hover:text-ink active:bg-accent-surface")}>
                {days} days
              </button>
            ))}
          </div>
        } />
      {error ? (
        <StatusPanel tone="alert" title="Couldn’t load your archive" description="Your tasks are still available."
          action={{ label: "Try again", onClick: refresh }} secondaryAction={{ label: "Go to tasks", href: "/tasks" }} />
      ) : view ? (
        <>
          {view.notice && <p className="text-body-sm text-ink-muted" role="status">{view.notice}</p>}
          {view.report.deadlines && (
            <nav aria-label="Report sections" className="grid grid-cols-4 items-center border-y border-line py-1 lg:hidden">
              {(["Rhythm", "Open", "Due", "Timing"] as const).map(label => (
                <button key={label} onClick={() => jump("insights-" + label.toLowerCase())}
                  className="min-h-11 rounded-md text-caption font-semibold text-accent transition-colors duration-fast hover:bg-paper-sunken active:bg-accent-surface motion-reduce:transition-none">
                  {label}
                </button>
              ))}
            </nav>
          )}
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
            <Enter tier="panel" at={120} className="min-w-0">
              <ArchiveExplorer report={view.report} filter={view.filter} select={select} inspect={inspect}
                index={comparison.index} change={index => setComparison({ ...comparison, index })} />
            </Enter>
            <Enter tier="panel" at={170} className="min-w-0">
              <TaskDetail key={queryFor(period, view.filter)} {...view} refresh={refresh} refreshing={refreshing} />
              <Rhythm report={view.report} />
            </Enter>
          </div>
          <section aria-labelledby="insights-open" className={panel}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="scroll-mt-[var(--bar-clearance)] text-title-sm font-bold" id="insights-open" tabIndex={-1}>Open tasks</h2>
              <span className="text-body-sm font-semibold tabular-nums text-ink-muted">
                {totalOpen} in total
              </span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              {OPEN_BUCKETS.map(bucket => (
                <button key={bucket} aria-pressed={view.filter.bucket === bucket} aria-controls="task-detail"
                  className={cn("group flex min-w-0 flex-col rounded-lg border p-3 text-left transition-colors duration-fast active:bg-accent-surface motion-reduce:transition-none sm:p-4",
                    view.filter.bucket === bucket ? "border-accent bg-accent-surface text-accent forced-colors:underline"
                      : "border-line hover:bg-paper-sunken")}
                  onClick={() => inspect({ bucket })}>
                  <span className="mb-auto block text-body-sm font-semibold">{deadlineLabels[bucket]}</span>
                  <span className="mt-1 block max-w-full break-all text-title font-bold tabular-nums">{view.report.open[bucket]}</span>
                  <span aria-hidden className="mt-3 h-1 w-full overflow-hidden rounded-full bg-line">
                    <span className="block h-full origin-left rounded-full bg-ink-muted transition-[transform,background-color] duration-base group-hover:bg-ink group-aria-pressed:bg-ink motion-reduce:transition-none"
                      style={{ transform: "scaleX(" + (totalOpen ? view.report.open[bucket] / totalOpen : 0) + ")" }} />
                  </span>
                </button>
              ))}
            </div>
          </section>
          {view.report.deadlines && <DeadlinePanels report={view.report} filter={view.filter} inspect={inspect} />}
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 text-body-sm text-ink-muted">
            <div className="min-w-0 max-w-2xl">
              <p className="break-words font-semibold">As of {formatDay(view.report.untilExclusive,
                { day: "numeric", month: "long", year: "numeric" })} · {view.report.timeZone}</p>
              <p className="mt-1">Each task counts once on its latest completion date. Reopening, hiding or removing a task
                can change past totals. Today and tasks without a completion date are counted separately.</p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 max-lg:w-full">
              <button className={cn(linkStyle, "min-w-32 justify-center rounded-full border border-line bg-paper px-3 hover:bg-paper-sunken")}
                disabled={refreshing} onClick={refresh}>
                <RefreshCw size={16} aria-hidden className={refreshing ? "motion-safe:animate-spin" : undefined} />
                {refreshing ? "Refreshing…" : "Refresh"}
              </button>
              <button className={cn(linkStyle, "group px-2")} onClick={() => jump("insights-start")}>
                Back to top
                <ArrowUp size={16} aria-hidden className="motion-safe:transition-transform motion-safe:duration-fast motion-safe:group-hover:-translate-y-0.5" />
              </button>
            </div>
          </div>
        </>
      ) : (
        <div role="status" className="grid gap-4 sm:gap-y-5 lg:grid-cols-[1.55fr_1fr]">
          <div aria-hidden className="border-y border-line py-1 lg:hidden">
            <div className="skeleton h-11 rounded-md" />
          </div>
          <div className={cn(panel, "min-h-96")}>
            <span className="text-body-sm text-ink-muted">Loading archive…</span>
            <div aria-hidden className="skeleton mt-4 h-10 w-32 rounded-md" />
            <div aria-hidden className="skeleton mt-8 h-44 rounded-lg" />
          </div>
          <div className={cn(panel, "min-h-80")} aria-hidden>
            <div className="skeleton h-5 w-1/2 rounded-sm" />
            <div className="skeleton mt-4 h-8 w-2/3 rounded-md" />
            <div className="skeleton mt-8 h-40 rounded-lg" />
          </div>
        </div>
      )}
    </div>
  )
}
