"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ArrowLeft, ArrowRightLeft, Check, Circle, Pause, Play, RefreshCw, Square, Trash2 } from "lucide-react"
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
import { Activity, TaskFilters } from "./activity"
import { TaskPicker } from "./task-picker"
import { useFocusJournal } from "./use-focus-journal"

const panel = "min-w-0 rounded-xl border border-line bg-paper p-4 shadow-sm sm:p-6 lg:p-8"
const link = "inline-flex min-h-11 items-center gap-1 rounded-sm text-body-sm font-semibold text-accent hover:underline"
const shortDate = (d: string) => formatDay(d, { month: "short", day: "numeric" })
const secondsLabel = new Intl.NumberFormat(UI_LOCALE, { maximumFractionDigits: 7 })
const clock = "break-all font-bold tracking-tight tabular-nums text-ink"

type Journal = ReturnType<typeof useFocusJournal>
type Remove = Extract<FocusAction, { action: "deletePlan" }> | { action: "delete"; sessionId: string }

// Only this text changes every second. A paused or hidden timer schedules no work.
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

  return <p role="timer" aria-label="Session time" aria-live="off"
    className={cn(clock, "my-4 text-display-sm sm:text-display")}>{focusClock(elapsed)}</p>
}

function TimeLog({ report, journal, remove }: {
  report: FocusReport
  journal: Journal
  remove: (action: Remove) => void
}) {
  const [filter, setFilter] = useState<{ from: string; id: string }>()
  const task = filter?.from === report.from ? filter.id : undefined
  const sessions = task ? report.sessions.filter(s => s.taskId.toLowerCase() === task) : report.sessions
  const disabled = journal.phase !== "ready"
  return (
    <section className={panel} aria-labelledby="time-log">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="time-log" className="text-title-sm font-bold">Recorded time</h2>
        <div className="flex flex-wrap gap-1 rounded-xl bg-paper-sunken p-1" role="group" aria-label="Report period">
          {([1, 7, 28] as const).map(days => (
            <button key={days} aria-pressed={days === journal.period} onClick={() => journal.choosePeriod(days)}
              disabled={journal.phase === "saving"}
              className={cn("min-h-11 rounded-lg px-3 text-body-sm font-semibold transition-colors duration-fast",
                days === journal.period ? "bg-paper shadow-sm forced-colors:underline" : "text-ink-muted hover:text-ink")}>
              {days === 1 ? "Today" : days + " days"}
            </button>
          ))}
        </div>
      </div>
      {journal.phase === "reading" && <p role="status" className="mt-2 text-body-sm text-ink-muted">Updating report… Previous dates shown below.</p>}
      <p className={cn(clock, "mt-3 text-title")}>{report.totalSeconds > 0 && report.totalSeconds < 1 ? "<1 s" : focusClock(report.totalSeconds)}</p>
      <p className="mt-1 text-body-sm text-ink-muted [overflow-wrap:anywhere]">
        {shortDate(report.from)} – {shortDate(addDays(report.untilExclusive, -1))} · {report.timeZone}
        <span className="block">Includes active time up to {formatDateTime(report.asOfUtc)}.</span>
      </p>
      <Activity key={report.from} days={report.days} />
      <details className="mt-2">
        <summary className="min-h-11 cursor-pointer py-3 text-body-sm font-semibold text-accent">Daily breakdown</summary>
        <p className="text-caption text-ink-muted">Exact total · {secondsLabel.format(report.totalSeconds)} seconds</p>
        <dl className="mt-2 grid gap-2 text-body-sm">
          {report.days.map(day => (
            <div key={day.date} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <dt className="w-24">{shortDate(day.date)}</dt>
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
              <li key={s.id} className="flex items-center gap-2 py-2">
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <p className="font-semibold">{s.displayTitle}</p>
                  <p className="text-caption text-ink-muted">
                    {formatDateTime(s.startedAtUtc)} – {formatDateTime(s.endedAtUtc)}
                  </p>
                </div>
                <span className="break-all text-body-sm font-semibold tabular-nums">{focusClock(s.seconds)}</span>
                <Button variant="ghost" size="icon" className="shrink-0" disabled={disabled}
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

function Workspace({ journal, removed, draft, setDraft, draftWeek, setDraftWeek }: {
  journal: Journal
  removed: (target: string) => void
  draft?: string[]
  draftWeek?: string
  setDraftWeek: (monday: string) => void
  setDraft: (ids?: string[]) => void
}) {
  const [choosingTimer, setChoosingTimer] = useState(false)
  const [removal, setRemoval] = useState<Remove>()
  const snapshot = journal.snapshot!
  const { active, plan } = snapshot.report
  const [dialogRun, setDialogRun] = useState(0)
  const timerPicker = useExitPresence(choosingTimer)
  const monday = addDays(endOfWeek(addDays(snapshot.report.untilExclusive, -1)), -6)
  const editingPlan = !!draft && !plan && journal.phase === "ready"
  const planPicker = useExitPresence(editingPlan)
  function choose(mode: "timer" | "plan") {
    setDialogRun(n => n + 1)
    if (mode === "timer") setChoosingTimer(true)
    else {
      setDraftWeek(monday)
      setDraft([])
    }
  }
  const saving = journal.phase !== "ready"
  const planDelete = removal?.action === "deletePlan"
  function submit(action: FocusAction) {
    if (action.action === "deletePlan") removed("plan-heading")
    if (action.action === "delete") removed(action.sessionId === active?.id ? "timer-heading" : "finished-heading")
    setChoosingTimer(false)
    setRemoval(undefined)
    journal.run(action)
  }

  return (
    <>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Enter tier="panel" at={120} className="min-w-0">
          <section aria-labelledby="timer-heading" className={panel}>
            <p className={cn(FIELD_LABEL_CLASS, "inline-flex items-center gap-2 rounded-full bg-paper-sunken px-3 py-1")}>
              <span aria-hidden className={cn("size-2 rounded-full", active?.status === "running" ? "bg-accent" : "bg-ink-subtle")} />
              {active?.status ?? "Timer"}
            </p>
            <h2 tabIndex={-1} className="mt-3 scroll-mt-[var(--bar-clearance)] text-title-sm font-bold [overflow-wrap:anywhere]" id="timer-heading">
              {active?.displayTitle ?? "What will you focus on?"}
            </h2>
            <Timer key={snapshot.at} active={active} at={snapshot.at} />
            <p className="mb-4 text-body-sm text-ink-muted">
              {active?.status === "running" ? "The timer keeps running when you leave this page."
                : active?.canResume ? "Paused. Resume to record more time."
                  : active ? "This task is closed. Reopen it to resume, or stop or switch tasks."
                    : "Choose one open task to start a private session."}
            </p>
            <div className="flex flex-wrap gap-2">
              {active ? (
                <>
                  {active.status === "running" ? (
                    <Button disabled={saving} onClick={() => submit({ action: "pause", sessionId: active.id })}>
                      <Pause size={16} aria-hidden /> Pause
                    </Button>
                  ) : active.canResume ? (
                    <Button disabled={saving} onClick={() => submit({ action: "resume", sessionId: active.id })}>
                      <Play size={16} aria-hidden /> Resume
                    </Button>
                  ) : null}
                  <Button variant="outline" disabled={saving} onClick={() => submit({ action: "stop", sessionId: active.id })}>
                    <Square size={16} aria-hidden /> Stop
                  </Button>
                  <Button variant="ghost" disabled={saving} onClick={() => choose("timer")}>
                    <ArrowRightLeft size={16} aria-hidden /> Switch task
                  </Button>
                  <Button variant="ghost" size="icon" aria-label="Delete active session" disabled={saving}
                    onClick={() => setRemoval({ action: "delete", sessionId: active.id })}><Trash2 size={16} aria-hidden /></Button>
                </>
              ) : (
                <Button disabled={saving} onClick={() => choose("timer")}><Play size={16} aria-hidden /> Choose task</Button>
              )}
            </div>
          </section>
        </Enter>
        <Enter tier="panel" at={170} className="min-w-0">
          <section aria-labelledby="plan-heading" className={panel}>
            <h2 tabIndex={-1} className="scroll-mt-[var(--bar-clearance)] text-title-sm font-bold" id="plan-heading">Weekly plan</h2>
            {plan ? (
              <>
                {draft && (
                  <div className="mt-2 rounded-md bg-paper-sunken p-3 text-body-sm">
                    A plan already exists. Your unsaved selection is still in this tab.
                    <button className={link} type="button" onClick={() => setDraft(undefined)}>Discard draft</button>
                  </div>
                )}
                <p className="mt-2 text-caption text-ink-muted [overflow-wrap:anywhere]">
                  {shortDate(plan.from)} – {shortDate(addDays(plan.untilExclusive, -1))} · {plan.timeZone}
                </p>
                <p className="mt-4 font-bold tabular-nums">{plan.completed} of {plan.total} closed now</p>
                <div role="progressbar" aria-labelledby="plan-heading" aria-valuenow={plan.completed}
                  aria-valuemin={0} aria-valuemax={plan.total} className="mt-2 h-2 rounded-full bg-paper-sunken">
                  <div className="h-full origin-left rounded-full bg-accent motion-safe:transition-transform"
                    style={{ transform: "scaleX(" + plan.completed / plan.total + ")" }} />
                </div>
                <ul className="mt-3 divide-y divide-line">
                  {plan.items.map(item => (
                    <li key={item.taskId} className="flex items-center gap-2">
                      <Link href={"/branch/" + item.taskId} prefetch={false}
                        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 py-1 text-body-sm [overflow-wrap:anywhere] hover:underline">
                        {item.completed ? <Check size={18} aria-hidden className="shrink-0" />
                          : <Circle size={16} aria-hidden className="shrink-0 text-ink-muted" />}
                        <span className="sr-only">{item.completed ? "Closed" : "Open"}</span>
                        {item.displayTitle}
                      </Link>
                      {!active && !item.completed && (
                        <Button variant="ghost" size="icon" className="shrink-0 text-accent" disabled={saving}
                          aria-label={"Start timer for " + item.displayTitle} title="Start timer"
                          onClick={() => submit({ action: "start", taskId: item.taskId })}>
                          <Play size={16} aria-hidden />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
                <Button variant="ghost" className="mt-2" disabled={saving} onClick={() => setRemoval({ action: "deletePlan" })}>
                  <Trash2 size={16} aria-hidden /> Delete plan
                </Button>
              </>
            ) : (
              <>
                <p className="my-4 text-body-sm text-ink-muted">
                  Pick your tasks for Monday through Sunday. The list stays fixed, even if a deadline moves.
                </p>
                <Button variant="outline" disabled={saving} onClick={() => choose("plan")}>Plan this week</Button>
              </>
            )}
          </section>
        </Enter>
      </div>
      <TimeLog report={snapshot.report} journal={journal} remove={setRemoval} />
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
  const afterRemoval = useRef<string | null>(null)
  useEffect(() => {
    if (!afterRemoval.current || phase !== "ready") return
    // The trigger was deleted. Return to the heading of the list that replaced it.
    if (notice === "Saved.") document.getElementById(afterRemoval.current)?.focus()
    afterRemoval.current = null
  }, [notice, phase])
  return (
    <>
      <PageHeader title="Focus" description="Your private timer and weekly plan" actions={
        <button className={link} disabled={phase !== "ready"} onClick={refresh}>
          <RefreshCw size={16} aria-hidden /> Refresh
        </button>
      } />
      <p role="status" className={cn("text-body-sm text-ink-muted", (!notice || notice === "Saved.") && "sr-only")}>
        {phase === "saving" ? "Saving…" : notice}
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
          draftWeek={draftWeek} setDraftWeek={setDraftWeek} removed={id => { afterRemoval.current = id }} />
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
    <div className="mx-auto max-w-6xl space-y-5 pb-8 text-ink">
      <Link href="/dashboard" className={link}><ArrowLeft size={16} aria-hidden /> Dashboard</Link>
      {viewer && !isDemoSession() ? <PersonalJournal key={viewer + ":" + epoch} />
        : <PageHeader title="Focus" description="Sign in to record time and plan your week." />}
    </div>
  )
}
