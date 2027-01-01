"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ArrowLeft, ArrowRightLeft, CalendarDays, Check, Circle, Pause, Play, RefreshCw, Square, Trash2 } from "lucide-react"
import { Enter } from "@/components/animated/entrance"
import { PageHeader } from "@/components/layout/page-header"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { StatusPanel } from "@/components/ui/status-panel"
import { useExitPresence } from "@/hooks/use-exit-presence"
import { addDays, endOfWeek, formatDay } from "@/lib/calendar-date"
import { formatDateTime, UI_LOCALE } from "@/lib/datetime"
import { isDemoSession } from "@/lib/demo/flag"
import { focusClock, type FocusAction, type FocusReport, type FocusSession } from "@/lib/focus"
import { sessionEpoch } from "@/lib/session-epoch"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/store/auth"
import { Activity, duration, TaskFilters } from "./activity"
import { TaskPicker } from "./task-picker"
import { useFocusJournal } from "./use-focus-journal"

const panel = "min-w-0 rounded-xl border border-line bg-paper p-4 shadow-sm sm:p-6 lg:p-8"
const link = "group inline-flex min-h-11 items-center gap-2 rounded-md text-body-sm font-semibold text-accent underline-offset-4 hover:underline active:opacity-70 disabled:pointer-events-none disabled:opacity-50"
const shortDate = (d: string) => formatDay(d, { month: "short", day: "numeric" })
const secondsLabel = new Intl.NumberFormat(UI_LOCALE, { maximumFractionDigits: 7 })
const clock = "font-bold tracking-tight tabular-nums [overflow-wrap:anywhere]"

type Journal = ReturnType<typeof useFocusJournal>
type Remove = Extract<FocusAction, { action: "deletePlan" }> | { action: "delete"; sessionId: string }

// The clock and second hand share one tick. A paused or hidden timer schedules no work.
function Timer({ active, at }: { active: FocusSession | null; at: number }) {
  const [elapsed, setElapsed] = useState(active?.seconds ?? 0)
  useEffect(() => {
    if (active?.status !== "running") return
    let timer: ReturnType<typeof setTimeout>
    const update = () => {
      const now = active.seconds + Math.max(0, performance.now() - at) / 1000
      setElapsed(Math.floor(now))
      timer = setTimeout(update, Math.ceil(1000 * (1 - now % 1)))
    }
    update()
    return () => clearTimeout(timer)
  }, [active, at])

  const time = focusClock(elapsed)
  return (
    <div className="relative isolate my-5 flex flex-wrap items-center justify-between gap-2 overflow-hidden rounded-lg bg-ink px-3 py-5 text-paper min-[360px]:gap-3 min-[360px]:px-4 sm:p-6">
      <div aria-hidden className="pointer-events-none absolute -right-4 top-1/2 -z-10 size-40 -translate-y-1/2 rounded-full border border-paper/10 sm:-right-8 sm:size-48">
        <div className="absolute inset-4 rounded-full border border-paper/10" />
        <div className="absolute inset-8 rounded-full border border-paper/10" />
      </div>
      <p role="timer" aria-label="Session time" aria-live="off"
        className={cn(clock, "min-w-0", time.length > 9 ? "text-title sm:text-display-sm" : "text-display-sm sm:text-display xl:text-hero",
          time.length === 9 && "max-[359px]:text-title")}>
        {time}
      </p>
      <svg aria-hidden="true" viewBox="0 0 64 64" className="size-10 shrink-0 min-[360px]:size-12 sm:size-16" fill="none" stroke="currentColor">
        <circle cx="32" cy="32" r="30" className="text-paper/20" />
        <circle cx="32" cy="32" r="30" strokeWidth="2" pathLength="60" transform="rotate(-90 32 32)"
          strokeDasharray={Math.floor(elapsed) % 60 + " 60"} className="motion-reduce:hidden" />
        <circle cx="32" cy="32" r="25" pathLength="12" strokeDasharray="0.14 0.86" strokeWidth="4" className="text-paper-muted" />
        <path d="M32 17V32L41 36" strokeWidth="2" strokeLinecap="round" className="motion-safe:hidden" />
        <g className="origin-center motion-reduce:hidden motion-safe:transition-transform motion-safe:duration-base motion-safe:ease-emphasized"
          style={{ transform: "rotate(" + Math.floor(elapsed) * 6 + "deg)" }}>
          <path d="M32 37V12" strokeWidth="2" strokeLinecap="round" />
          <circle cx="32" cy="32" r="2" fill="currentColor" />
        </g>
      </svg>
    </div>
  )
}

function TimeLog({ report, journal, remove, deleting }: {
  report: FocusReport
  journal: Journal
  remove: (action: Remove) => void
  deleting?: string
}) {
  const [filter, setFilter] = useState<{ from: string; id: string }>()
  const task = filter?.from === report.from ? filter.id : undefined
  const sessions = task ? report.sessions.filter(s => s.taskId.toLowerCase() === task) : report.sessions
  const disabled = journal.phase !== "ready"
  return (
    <section className={cn(panel, "max-[359px]:-mx-4 max-[359px]:rounded-none max-[359px]:border-x-0")} aria-labelledby="time-log">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="time-log" className="text-title-sm font-bold">Recorded time</h2>
        <div className="grid w-full grid-cols-3 gap-1 rounded-xl bg-paper-sunken p-1 sm:w-auto" role="group" aria-label="Report period">
          {([1, 7, 28] as const).map(days => (
            <button key={days} aria-pressed={days === journal.period} onClick={() => journal.choosePeriod(days)}
              disabled={journal.phase === "saving"}
              className={cn("min-h-11 rounded-lg px-1 text-body-sm font-semibold focus-visible:z-10 motion-safe:transition-[color,background-color,box-shadow] duration-fast enabled:active:bg-accent-surface disabled:opacity-50 sm:px-4",
                days === journal.period ? "bg-paper shadow-sm forced-colors:underline" : "text-ink-muted enabled:hover:bg-paper enabled:hover:text-ink")}>
              {days === 1 ? "Today" : days + " days"}
            </button>
          ))}
        </div>
      </div>
      {journal.phase === "reading" && <p role="status" className="mt-2 text-body-sm text-ink-muted">Updating report… Previous dates shown below.</p>}
      <p className={cn(clock, "mt-3 text-title")}>{duration(report.totalSeconds)}</p>
      <p className="mt-1 text-body-sm text-ink-muted [overflow-wrap:anywhere]">
        {shortDate(report.from)} – {shortDate(addDays(report.untilExclusive, -1))} · {report.timeZone}
        <span className="block">Includes active time up to {formatDateTime(report.asOfUtc)}.</span>
      </p>
      <Activity key={report.from} days={report.days} />
      <details className="mt-3">
        <summary className="-mx-2 min-h-11 cursor-pointer scroll-mt-[var(--bar-clearance)] rounded-md px-2 py-3 text-body-sm font-semibold text-accent hover:bg-paper-sunken active:bg-accent-surface">Daily breakdown</summary>
        <p className="text-caption text-ink-muted">Exact total · {secondsLabel.format(report.totalSeconds)} seconds</p>
        <dl className="mt-3 grid gap-x-6 text-body-sm sm:grid-cols-2 lg:grid-cols-4">
          {report.days.map(day => (
            <div key={day.date} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line py-2">
              <dt className="text-ink-muted">{shortDate(day.date)}</dt>
              <dd className="break-all tabular-nums">{secondsLabel.format(day.seconds)} s</dd>
            </div>
          ))}
        </dl>
      </details>

      <h3 id="finished-heading" tabIndex={-1} className="mt-4 scroll-mt-[var(--bar-clearance)] border-t border-line pt-5 font-semibold">Finished sessions</h3>
      {report.sessions.length ? (
        <>
          <p className="mt-1 text-caption text-ink-muted">
            {report.hasMore ? "Showing the 50 most recent sessions. " : ""}
            Sessions that ended in this period, including time before it. Active sessions are excluded.
          </p>
          <TaskFilters sessions={report.sessions} selected={task} select={id => setFilter(id ? { from: report.from, id } : undefined)} />
          <p role="status" className="sr-only">Showing {sessions.length} of {report.sessions.length} sessions.</p>
          <ul className="mt-2 divide-y divide-line">
            {sessions.map(s => (
              <li key={s.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <p className="font-semibold">{s.displayTitle}</p>
                  <p className="text-caption text-ink-muted">
                    {formatDateTime(s.startedAtUtc)} – {formatDateTime(s.endedAtUtc)}
                  </p>
                </div>
                <span className="col-start-1 text-body-sm font-semibold tabular-nums sm:col-start-2">{duration(s.seconds)}</span>
                <Button variant="ghost" size="icon" className="col-start-2 row-span-2 row-start-1 sm:col-start-3 sm:row-span-1"
                  disabled={disabled} loading={deleting === s.id}
                  aria-label={`Delete session for ${s.displayTitle}, ${formatDateTime(s.startedAtUtc)}`}
                  onClick={() => remove({ action: "delete", sessionId: s.id })}>
                  <Trash2 size={16} aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : <p className="mt-2 text-body-sm text-ink-muted">No sessions finished in this period.</p>}
    </section>
  )
}

function Workspace({ journal, afterSave, draft, setDraft, draftWeek, setDraftWeek }: {
  journal: Journal
  afterSave: (target: string) => void
  draft?: string[]
  draftWeek?: string
  setDraftWeek: (monday: string) => void
  setDraft: (ids?: string[]) => void
}) {
  const [choosingTimer, setChoosingTimer] = useState(false)
  const [removal, setRemoval] = useState<Remove>()
  const [submitted, setSubmitted] = useState<{ request: FocusAction; viaPicker: boolean }>()
  const snapshot = journal.snapshot!
  const { active, plan } = snapshot.report
  const [dialogRun, setDialogRun] = useState(0)
  const timerPicker = useExitPresence(choosingTimer)
  const today = addDays(snapshot.report.untilExclusive, -1)
  const monday = addDays(endOfWeek(today), -6)
  const editingPlan = !!draft && !plan && journal.phase === "ready"
  const planPicker = useExitPresence(editingPlan)
  function choose(mode: "timer" | "plan", trigger: HTMLButtonElement) {
    // Preserve a return target even when tapping a button does not focus it.
    trigger.focus({ preventScroll: true })
    setDialogRun(n => n + 1)
    if (mode === "timer") setChoosingTimer(true)
    else {
      setDraftWeek(monday)
      setDraft([])
    }
  }
  const saving = journal.phase !== "ready"
  const pending = journal.phase === "saving" ? submitted?.request : undefined
  const deleting = pending?.action === "delete" ? pending.sessionId : undefined
  const planDelete = removal?.action === "deletePlan"
  function submit(action: FocusAction) {
    if (action.action === "deletePlan" || action.action === "plan") afterSave("plan-heading")
    else if (action.action === "delete" && action.sessionId !== active?.id) afterSave("finished-heading")
    else if (action.action === "pause" || action.action === "resume") afterSave("timer-control")
    else afterSave("timer-heading")
    setSubmitted({ request: action, viaPicker: choosingTimer })
    setChoosingTimer(false)
    setRemoval(undefined)
    journal.run(action)
  }

  return (
    <>
      <div className={cn("grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-6", !active && !plan && "lg:items-stretch")}>
        <Enter tier="panel" at={120} className="min-w-0">
          <section aria-labelledby="timer-heading" className={cn(panel, "flex h-full flex-col")}>
            <p className={cn(FIELD_LABEL_CLASS, "inline-flex items-center gap-2 self-start rounded-full px-3 py-1.5",
              active?.status === "running" ? "bg-accent text-accent-ink" : "bg-accent-surface text-accent")}>
              {active?.status === "paused" ? <Pause size={12} aria-hidden /> : <span aria-hidden className="size-2 rounded-full bg-current" />}
              {active?.status ?? "Timer"}
            </p>
            <h2 tabIndex={-1} className="mt-3 scroll-mt-[var(--bar-clearance)] text-title-sm font-bold [overflow-wrap:anywhere]" id="timer-heading">
              {active?.displayTitle ?? "What will you focus on?"}
            </h2>
            <Timer key={snapshot.at} active={active} at={snapshot.at} />
            <p className="mb-5 min-h-10 text-body-sm text-ink-muted sm:min-h-0">
              {active?.status === "running" ? "The timer keeps running when you leave this page."
                : active?.canResume ? "Paused. Resume to record more time."
                  : active ? "This task is closed. Reopen it to resume, or stop or switch tasks."
                    : "Choose one open task to start a private session."}
            </p>
            <div role="group" aria-label="Session controls" className="mt-auto flex flex-wrap items-center gap-3">
              {active ? (
                <>
                  <div className="flex flex-1 flex-wrap gap-3">
                    {(active.status === "running" || active.canResume) && (
                      <Button id="timer-control" className="min-w-28 flex-1 px-3" disabled={saving}
                        loading={pending?.action === "pause" || pending?.action === "resume"}
                        onClick={() => submit({ action: active.status === "running" ? "pause" : "resume", sessionId: active.id })}>
                        {active.status === "running" ? <><Pause size={16} aria-hidden /> Pause</> : <><Play size={16} aria-hidden /> Resume</>}
                      </Button>
                    )}
                    <Button variant="outline" className="flex-1 px-3" disabled={saving} loading={pending?.action === "stop"}
                      onClick={() => submit({ action: "stop", sessionId: active.id })}>
                      <Square size={16} aria-hidden /> Stop
                    </Button>
                  </div>
                  <div className="flex w-full items-center justify-between gap-3 sm:w-auto">
                    <Button variant="ghost" className="px-3" disabled={saving} loading={pending?.action === "switch"} onClick={event => choose("timer", event.currentTarget)}>
                      <ArrowRightLeft size={16} aria-hidden /> Switch task
                    </Button>
                    <Button variant="ghost" size="icon" aria-label="Delete active session" disabled={saving} loading={deleting === active.id}
                      onClick={() => setRemoval({ action: "delete", sessionId: active.id })}><Trash2 size={16} aria-hidden /></Button>
                  </div>
                </>
              ) : (
                <Button disabled={saving} className="w-full sm:w-auto" loading={pending?.action === "start" && submitted?.viaPicker}
                  onClick={event => choose("timer", event.currentTarget)}><Play size={16} aria-hidden /> Choose task</Button>
              )}
            </div>
          </section>
        </Enter>
        <Enter tier="panel" at={170} className="min-w-0">
          <section aria-labelledby="plan-heading" className={cn(panel, "flex h-full flex-col")}>
            <h2 tabIndex={-1} className="flex scroll-mt-[var(--bar-clearance)] items-center gap-2 text-title-sm font-bold" id="plan-heading">
              <CalendarDays size={20} aria-hidden /> Weekly plan
            </h2>
            <p className="mt-2 text-body-sm text-ink-muted [overflow-wrap:anywhere]">
              {shortDate(plan?.from ?? monday)} – {shortDate(plan ? addDays(plan.untilExclusive, -1) : addDays(monday, 6))} · {plan?.timeZone ?? snapshot.report.timeZone}
            </p>
            {plan ? (
              <>
                {draft && (
                  <div className="mt-2 rounded-md bg-paper-sunken p-3 text-body-sm">
                    A plan already exists. Your unsaved selection is still in this tab.
                    <button className={link} type="button" onClick={() => setDraft(undefined)}>Discard draft</button>
                  </div>
                )}
                <p className="mt-5 flex flex-wrap items-baseline justify-between gap-2 font-bold tabular-nums">
                  {plan.completed} of {plan.total} closed now
                  <span aria-hidden className="text-body-sm text-ink-muted">{Math.round(plan.completed / plan.total * 100)}%</span>
                </p>
                <div role="progressbar" aria-labelledby="plan-heading" aria-valuenow={plan.completed}
                  aria-valuemin={0} aria-valuemax={plan.total} className="mt-2 h-2 rounded-full bg-paper-sunken">
                  <div className="h-full origin-left rounded-full bg-accent motion-safe:transition-transform motion-safe:duration-base forced-colors:bg-[CanvasText]"
                    style={{ transform: "scaleX(" + plan.completed / plan.total + ")" }} />
                </div>
                <ul className="-mx-1 mt-4 max-h-96 scroll-py-1 divide-y divide-line overflow-y-auto p-1">
                  {plan.items.map(item => {
                    const current = item.taskId.toLowerCase() === active?.taskId.toLowerCase()
                    return (
                      <li key={item.taskId} className="flex items-center gap-3 py-1.5">
                        <Link href={"/branch/" + item.taskId} prefetch={false}
                          className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md p-2 text-body-sm underline-offset-4 hover:underline active:bg-accent-surface motion-safe:transition-colors duration-fast",
                            current ? "bg-accent-surface" : "hover:bg-paper-sunken")}>
                          {item.completed ? <Check size={16} aria-hidden className="shrink-0" />
                            : <Circle size={16} aria-hidden className="shrink-0 text-ink-muted" />}
                          <span className="sr-only">{item.completed ? "Closed" : "Open"}</span>
                          <span className={cn("min-w-0 [overflow-wrap:anywhere]", item.completed ? "text-ink-muted line-through" : "font-semibold")}>
                            {item.displayTitle}
                          </span>
                          {current && <span className="ml-auto shrink-0 rounded-full bg-paper px-2 py-1 text-caption font-semibold capitalize">{active?.status}</span>}
                        </Link>
                        {!active && !item.completed && (
                          <Button variant="ghost" size="icon" className="shrink-0 rounded-full bg-paper-sunken text-accent hover:bg-accent-surface" disabled={saving}
                            loading={pending?.action === "start" && !submitted?.viaPicker && pending.taskId === item.taskId}
                            aria-label={"Start timer for " + item.displayTitle} title="Start timer"
                            onClick={() => submit({ action: "start", taskId: item.taskId })}>
                            <Play size={16} aria-hidden />
                          </Button>
                        )}
                      </li>
                    )
                  })}
                </ul>
                <Button variant="ghost" className="mt-3 self-start" disabled={saving} loading={pending?.action === "deletePlan"} onClick={() => setRemoval({ action: "deletePlan" })}>
                  <Trash2 size={16} aria-hidden /> Delete plan
                </Button>
              </>
            ) : (
              <>
                <div className="mt-5 grid grid-cols-7 gap-1 rounded-lg bg-paper-sunken p-2 sm:p-3">
                  {Array.from({ length: 7 }, (_, index) => {
                    const date = addDays(monday, index)
                    return (
                      <time key={date} dateTime={date} aria-current={date === today ? "date" : undefined}
                        className="flex flex-col items-center gap-1 rounded-md py-2 text-caption text-ink-muted motion-safe:animate-fade-in aria-[current=date]:bg-ink aria-[current=date]:text-paper forced-colors:aria-[current=date]:underline sm:gap-2 sm:py-3">
                        {formatDay(date, { weekday: "short" }).slice(0, 2)}
                        <span className="text-body-sm font-bold tabular-nums">{Number(date.slice(-2))}</span>
                      </time>
                    )
                  })}
                </div>
                <p className="my-5 text-body-sm text-ink-muted">
                  Pick open tasks for the week. Your list stays fixed, even if a deadline moves.
                </p>
                <Button variant="outline" className="mt-auto w-full self-start sm:w-auto" disabled={saving} loading={pending?.action === "plan"}
                  onClick={event => choose("plan", event.currentTarget)}>Plan this week</Button>
              </>
            )}
          </section>
        </Enter>
      </div>
      <TimeLog report={snapshot.report} journal={journal} remove={setRemoval} deleting={deleting} />
      {timerPicker.mounted && <TaskPicker key={"timer-" + dialogRun} open={choosingTimer} mode="timer" active={active} onCancel={() => setChoosingTimer(false)} submit={submit} />}
      {planPicker.mounted && <TaskPicker key={"plan-" + dialogRun} open={editingPlan} mode="plan" active={active}
        newWeek={draftWeek && draftWeek !== monday ? monday : undefined} draft={draft} onDraft={setDraft}
        onCancel={() => setDraft(undefined)} submit={submit} />}
      <ConfirmDialog isOpen={!!removal} title={planDelete ? "Delete this plan?" : "Delete this session?"}
        description={planDelete ? "This removes the weekly selection. Your tasks stay unchanged."
          : "This removes all time recorded in this session. Your task stays unchanged."}
        confirmText="Delete" onClose={() => setRemoval(undefined)} onConfirm={() => { if (removal) submit(removal) }} />
    </>
  )
}

function PersonalJournal() {
  // Owned by this signed-in account only. Titles and page cursors disappear with Workspace.
  const [draft, setDraft] = useState<string[]>()
  const [draftWeek, setDraftWeek] = useState<string>()
  const journal = useFocusJournal(() => setDraft(undefined))
  const { snapshot, phase, notice, refresh } = journal
  const afterSave = useRef<string | null>(null)
  useEffect(() => {
    if (!afterSave.current || phase !== "ready") return
    // A fast save can finish while the closing dialog still owns focus. A new
    // revision removes the trigger. Leave focus alone if the reader moved elsewhere.
    const focused = document.activeElement
    if (notice === "Saved." && (focused === document.body || focused?.closest('[role="dialog"][data-state="closed"]'))) {
      const target = document.getElementById(afterSave.current) ?? document.getElementById("timer-heading")
      target?.focus()
    }
    afterSave.current = null
  }, [notice, phase])
  return (
    <>
      <PageHeader title="Focus" description="Your private timer and weekly plan" actions={
        <div className="flex items-center gap-3">
          <span role="status" className={cn("text-body-sm text-ink-muted", phase !== "saving" && "sr-only")}>
            {phase === "saving" ? "Saving…" : notice === "Saved." ? notice : ""}
          </span>
          <button className={cn(link, "order-first sm:order-last")} disabled={phase !== "ready"} onClick={refresh}>
            <RefreshCw size={16} aria-hidden className="motion-safe:transition-transform duration-base motion-safe:group-hover:rotate-45" /> Refresh
          </button>
        </div>
      } />
      <p role="status" className={cn("text-body-sm text-ink-muted", (!notice || notice === "Saved.") && "sr-only")}>
        {notice !== "Saved." && notice}
      </p>
      {phase === "uncertain" ? (
        <StatusPanel tone="alert" title="Save not confirmed"
          description="Retry the same change safely or check the current timer and plan."
          action={{ label: "Retry save", onClick: journal.retry }}
          secondaryAction={{ label: "Check status", onClick: refresh }} />
      ) : phase === "failed" ? (
        <StatusPanel tone="alert" title="Couldn’t load your journal"
          description="If a timer was running, it may still be recording."
          action={{ label: "Try again", onClick: refresh }} />
      ) : snapshot ? (
        <Workspace key={snapshot.report.revision} journal={journal} draft={draft} setDraft={setDraft}
          draftWeek={draftWeek} setDraftWeek={setDraftWeek} afterSave={id => { afterSave.current = id }} />
      ) : (
        <div role="status" className={cn(panel, "min-h-64 text-body-sm text-ink-muted")}>
          {phase === "saving" ? "Checking your change…" : "Loading journal…"}
        </div>
      )}
    </>
  )
}

export default function Focus() {
  const viewer = useAuthStore(s => s.isAuthenticated ? s.user?.userId : undefined)
  const epoch = useAuthStore(() => sessionEpoch())
  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-8 text-ink lg:space-y-6">
      <Link href="/dashboard" className={link}><ArrowLeft size={16} aria-hidden className="motion-safe:transition-transform duration-fast motion-safe:group-hover:-translate-x-1" /> Dashboard</Link>
      {viewer && !isDemoSession() ? <PersonalJournal key={viewer + ":" + epoch} />
        : <PageHeader title="Focus" description="Sign in to record time and plan your week." />}
    </div>
  )
}
