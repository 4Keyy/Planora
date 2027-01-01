import { useRef, useState } from "react"
import { Enter } from "@/components/animated/entrance"
import { formatDay } from "@/lib/calendar-date"
import { finishedByTask, focusClock, type FocusReport } from "@/lib/focus"
import { cn } from "@/lib/utils"

const dateLabel = (date: string) => formatDay(date, { weekday: "long", month: "short", day: "numeric" })
export const duration = (seconds: number) => seconds > 0 && seconds < 1 ? "<1 s" : focusClock(seconds)

export function Activity({ days }: Pick<FocusReport, "days">) {
  const today = days.length - 1
  const [selected, setSelected] = useState(today)
  const controls = useRef<(HTMLButtonElement | null)[]>([])
  const day = days[selected]
  const peak = Math.max(...days.map(d => d.seconds))
  const peakIndex = days.map(d => d.seconds).lastIndexOf(peak)
  const jump = (index: number) => {
    setSelected(index)
    controls.current[index]?.focus()
  }
  const count = days.filter(d => d.seconds > 0).length
  const delta = selected > 0 ? Math.round((day.seconds - days[selected - 1].seconds) * 1e7) / 1e7 : 0
  const keys: Record<string, number> = {
    ArrowLeft: selected - 1, ArrowRight: selected + 1, ArrowUp: selected - 7, ArrowDown: selected + 7, Home: 0, End: today,
  }
  if (!today) return null
  return (
    <div className="-mx-4 mt-5 space-y-3 bg-paper-sunken py-4 min-[420px]:mx-0 min-[420px]:rounded-lg sm:space-y-4 sm:py-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 text-body-sm sm:px-5">
        <div>
          <h3 className="font-semibold">Time by day</h3>
          <p className="mt-1 text-caption text-ink-muted">Recorded on {count} of {days.length} days</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-caption font-semibold">
          {selected !== today && (
            <button type="button" className="min-h-11 rounded-full px-3 text-ink-muted hover:bg-paper hover:text-ink" onClick={() => jump(today)}>
              Jump to today
            </button>
          )}
          {peak > 0 && (
            <button type="button" onClick={() => jump(peakIndex)}
              className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-paper px-3 tabular-nums transition-colors duration-fast hover:border-ink active:bg-accent-surface">
              <span className="text-ink-muted">Most time</span>
              {formatDay(days[peakIndex].date, { month: "short", day: "numeric" })}
              <span aria-hidden>·</span> {duration(peak)}
            </button>
          )}
        </div>
      </div>
      {/* Keep a week across on phones. A narrow window with a scrollbar may
          still need to pan, so contain it here and leave room for the focus halo. */}
      <div className="grid grid-cols-[repeat(7,minmax(44px,1fr))] gap-y-2 overflow-x-auto scroll-p-1 p-1 min-[380px]:gap-x-0.5 sm:gap-x-2 sm:px-5" role="group" aria-label="Time by day">
        {days.map((d, index) => (
          <button key={d.date} type="button" ref={el => { controls.current[index] = el }}
            aria-label={dateLabel(d.date) + ", " + duration(d.seconds)}
            aria-current={index === today ? "date" : undefined} aria-pressed={index === selected}
            tabIndex={index === selected ? 0 : -1}
            onClick={() => setSelected(index)}
            onKeyDown={event => {
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !Object.hasOwn(keys, event.key)) return
              event.preventDefault()
              const next = Math.max(0, Math.min(today, keys[event.key]))
              jump(next)
            }}
            className={cn("group flex min-w-0 scroll-mt-[var(--bar-clearance)] flex-col items-center gap-1 rounded-md border py-2 text-caption tabular-nums focus-visible:z-10 motion-safe:transition-colors duration-fast active:bg-accent-surface",
              index === selected ? "border-accent bg-paper font-bold text-accent shadow-sm forced-colors:underline"
                : "border-transparent text-ink-muted hover:bg-paper hover:text-ink")}>
            {index < 7 && <span>{formatDay(d.date, { weekday: "short" }).slice(0, 2)}</span>}
            <span aria-hidden className={cn("relative flex w-1/2 max-w-10 items-end justify-center",
              days.length > 7 ? "h-8" : peak ? "h-20 sm:h-24" : "h-9")}>
              {d.seconds > 0 ? (
                <Enter as="span" tier="chip" motion="grow" index={index % 7} className="flex size-full items-end justify-center">
                  <span className={cn("block size-full origin-bottom rounded-sm motion-safe:transition-[transform,background-color] duration-base ease-emphasized forced-colors:bg-[CanvasText]",
                    index === selected ? "bg-accent" : "bg-ink-subtle group-hover:bg-ink")}
                    style={{ transform: "scaleY(" + Math.max(0.04, d.seconds / peak) + ")" }} />
                </Enter>
              ) : (
                <span className="mb-1 h-0.5 w-3 rounded-full bg-ink-faint transition-transform duration-fast motion-safe:group-hover:scale-x-150" />
              )}
            </span>
            <span>{Number(d.date.slice(-2))}</span>
          </button>
        ))}
      </div>
      <div role="status" aria-atomic="true" className="mx-4 border-t border-line pt-3 sm:mx-5">
        {!peak && (
          <p className="mb-3 text-body-sm font-medium text-ink-muted">No time recorded yet. Start a timer to see your daily rhythm here.</p>
        )}
        <p className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-body-sm font-semibold">
          <span>{dateLabel(day.date)}</span>
          <span key={day.date} className="tabular-nums motion-safe:animate-fade-in">{duration(day.seconds)}</span>
        </p>
        <p className="mt-1 text-caption text-ink-muted">
          {selected === today ? "Today is still in progress."
            : !selected ? "First day in this period." : !delta ? "Same time as the previous day."
              : duration(Math.abs(delta)) + (delta > 0 ? " more" : " less") + " than the previous day."}
        </p>
      </div>
    </div>
  )
}

export function TaskFilters({ sessions, selected, select }: Pick<FocusReport, "sessions"> & {
  selected?: string
  select: (id?: string) => void
}) {
  const tasks = finishedByTask(sessions)
  const peak = tasks[0]?.seconds
  return (
    <div className="mt-4" role="group" aria-label="Filter sessions by task">
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-body-sm font-semibold">
        <h4>{tasks.length > 3 ? "Top 3 by session time" : "Time by task"}</h4>
        <button type="button" aria-pressed={!selected} onClick={() => select()}
          className="min-h-11 rounded-md px-2 text-accent underline-offset-4 hover:bg-paper-sunken hover:underline active:bg-accent-surface aria-pressed:underline">
          All sessions ({sessions.length})
        </button>
      </div>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        {tasks.slice(0, 3).map(task => (
          <button key={task.taskId} type="button" aria-pressed={selected === task.taskId}
            onClick={() => select(selected === task.taskId ? undefined : task.taskId)}
            className={cn("flex min-w-0 scroll-mt-[var(--bar-clearance)] flex-col rounded-lg border p-4 text-left text-body-sm motion-safe:transition-[background-color,border-color,box-shadow] duration-fast active:shadow-none",
              selected === task.taskId ? "border-accent bg-accent-surface shadow-sm forced-colors:underline" : "border-line hover:border-line-strong hover:bg-paper-sunken active:bg-accent-surface")}>
            <span className="mb-2 block font-semibold [overflow-wrap:anywhere]">{task.displayTitle}</span>
            <span className="mt-auto flex flex-wrap items-center justify-between gap-x-1 gap-y-1 text-caption">
              <span className="text-ink-muted">{task.count} {task.count === 1 ? "session" : "sessions"}</span>
              <span className="font-semibold tabular-nums">{duration(task.seconds)}</span>
            </span>
            <span aria-hidden className="mt-3 block h-1 rounded-full bg-line">
              <span className="block h-full origin-left rounded-full bg-accent motion-safe:transition-transform"
                style={{ transform: "scaleX(" + (peak ? task.seconds / peak : 0) + ")" }} />
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
