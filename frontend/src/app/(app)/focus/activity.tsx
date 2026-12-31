import { useRef, useState } from "react"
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
  const count = days.filter(d => d.seconds > 0).length
  const delta = selected > 0 ? Math.round((day.seconds - days[selected - 1].seconds) * 1e7) / 1e7 : 0
  const keys: Record<string, number> = {
    ArrowLeft: selected - 1, ArrowRight: selected + 1, ArrowUp: selected - 7, ArrowDown: selected + 7, Home: 0, End: today,
  }
  if (!today) return null
  return (
    <div className="mt-4 rounded-lg bg-paper-sunken p-2 sm:p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 px-1 text-body-sm">
        <h3 className="font-semibold">Time by day</h3>
        <span className="text-caption text-ink-muted">Recorded on {count} of {days.length} days</span>
      </div>
      <div className="grid grid-cols-7 gap-x-0.5 gap-y-1 sm:gap-x-2" role="group" aria-label="Time by day">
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
              setSelected(next)
              controls.current[next]?.focus()
            }}
            className={cn("group flex min-w-0 flex-col items-center gap-1 rounded-md border py-2 text-caption tabular-nums motion-safe:transition-colors",
              index === selected ? "border-accent bg-paper font-bold text-accent shadow-sm forced-colors:underline"
                : "border-transparent text-ink-muted hover:bg-paper hover:text-ink")}>
            {index < 7 && <span>{formatDay(d.date, { weekday: "short" }).slice(0, 2)}</span>}
            <span aria-hidden className={cn("relative flex w-1/2 max-w-10 items-end rounded-sm bg-line",
              days.length > 7 ? "h-8" : "h-20 sm:h-24")}>
              <span className={cn("block h-full w-full origin-bottom rounded-sm motion-safe:transition-transform forced-colors:bg-[CanvasText]",
                index === selected ? "bg-accent" : "bg-ink-subtle group-hover:bg-ink")}
                style={{ transform: "scaleY(" + (peak ? d.seconds / peak : 0) + ")" }} />
            </span>
            <span>{Number(d.date.slice(-2))}</span>
          </button>
        ))}
      </div>
      <div role="status" aria-atomic="true" className="mt-3 px-1">
        <p className="flex flex-wrap justify-between gap-x-2 text-body-sm font-semibold">
          <span>{dateLabel(day.date)}</span><span className="tabular-nums">{duration(day.seconds)}</span>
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
    <div className="mt-3" role="group" aria-label="Filter sessions by task">
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-body-sm font-semibold">
        <h4>{tasks.length > 3 ? "Top 3 by session time" : "Time by task"}</h4>
        <button type="button" aria-pressed={!selected} onClick={() => select()}
          className="min-h-11 rounded-sm text-accent hover:underline aria-pressed:underline">
          All sessions ({sessions.length})
        </button>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {tasks.slice(0, 3).map(task => (
          <button key={task.taskId} type="button" aria-pressed={selected === task.taskId}
            onClick={() => select(selected === task.taskId ? undefined : task.taskId)}
            className={cn("min-w-0 rounded-lg border p-3 text-left text-body-sm motion-safe:transition-colors",
              selected === task.taskId ? "border-accent bg-accent-surface forced-colors:underline" : "border-line hover:bg-paper-sunken")}>
            <span className="block font-semibold [overflow-wrap:anywhere]">{task.displayTitle}</span>
            <span className="mt-1 flex flex-wrap items-center justify-between gap-x-1 text-caption">
              <span className="text-ink-muted">{task.count} {task.count === 1 ? "session" : "sessions"}</span>
              <span className="font-semibold tabular-nums">{duration(task.seconds)}</span>
            </span>
            <span aria-hidden className="mt-2 block h-1 rounded-full bg-line">
              <span className="block h-full origin-left rounded-full bg-accent motion-safe:transition-transform"
                style={{ transform: "scaleX(" + (peak ? task.seconds / peak : 0) + ")" }} />
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
