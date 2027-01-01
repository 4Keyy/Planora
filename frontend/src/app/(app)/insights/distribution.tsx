import { useId, useMemo, useState } from "react"
import { ArrowUpRight } from "lucide-react"
import { Enter } from "@/components/animated/entrance"
import { OPEN_BUCKETS, type OpenBucket, type StatisticsFilter, type TaskStatistics } from "@/lib/task-statistics"
import { cn } from "@/lib/utils"
import { compact, fullDay, linkStyle, panel, shortDate } from "./archive-chart"
import { deadlineLabels } from "./task-detail"

interface Props {
  report: TaskStatistics
  filter: StatisticsFilter
  inspect: (filter: StatisticsFilter) => void
}

// Each step belongs to a complete local date in the same snapshot. Moving the
// cursor is a local preview. Only the explicit action fetches the day's tasks.
function cumulativeSeries({ days, closedInWindow }: TaskStatistics) {
  const last = days.length - 1
  let total = 0
  const points = days.map(({ date, closed }, i) => {
    total += closed
    return { date, closed, total, x: i * 100 / last, y: 100 - total * 100 / Math.max(1, closedInWindow) }
  })
  const line = points.map(({ x, y }, i) => i === 0 ? "M0 " + y : "H" + x + "V" + y).join(" ")
  return { points, line, last, startLabel: shortDate(days[0].date), endLabel: shortDate(days[last].date) }
}

export function RunningTotal({ report, inspect }: Pick<Props, "report" | "inspect">) {
  const { points, line, last, startLabel, endLabel } = useMemo(() => cumulativeSeries(report), [report])
  const [index, setIndex] = useState(last)
  const fill = useId()
  const point = points[index]
  const label = fullDay(point.date)
  const value = point.closed + " closed · " + point.total + " in total"

  return (
    <Enter tier="panel" at={200} as="section" className={cn(panel, "flex flex-col")} aria-labelledby="insights-total">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-title-sm font-bold" id="insights-total">Running total</h2>
        <span className="text-caption font-medium text-ink-muted">Drag or use arrow keys</span>
      </div>
      <div className="group relative my-3 min-h-32 flex-1 rounded-md has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus">
        <div aria-hidden className="pointer-events-none absolute inset-x-2 inset-y-3">
          <svg className="h-full w-full overflow-visible text-ink" viewBox="0 0 100 100" preserveAspectRatio="none">
            <defs>
              <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity=".16" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
              </linearGradient>
            </defs>
            <path d="M0 0H100 M0 50H100 M0 100H100" fill="none" stroke="currentColor"
              vectorEffect="non-scaling-stroke" className="text-line" strokeDasharray="4 4" />
            <path d={line + "V100H0Z"} fill={"url(#" + fill + ")"} />
            <path d={line} fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="2"
              vectorEffect="non-scaling-stroke" />
          </svg>
          {report.closedInWindow === 0 && <span className="absolute inset-0 grid place-items-center text-center text-caption font-medium text-ink-muted">
            No tasks remain closed in this window.
          </span>}
          <span className="absolute inset-y-0 border-l border-dashed border-line-strong" style={{ left: point.x + "%" }} />
          <span className="absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-ink bg-paper shadow-sm transition-transform duration-fast motion-safe:group-hover:scale-125 motion-safe:group-focus-within:scale-125 motion-reduce:transition-none"
            style={{ top: point.y + "%", left: point.x + "%" }} />
        </div>
        <input type="range" min={0} max={last} step={1} value={index} aria-label="Running total by day"
          aria-valuetext={label + " · " + value} onChange={event => setIndex(event.currentTarget.valueAsNumber)}
          className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0" />
      </div>
      <div aria-hidden className="flex justify-between text-caption font-medium text-ink-muted">
        <span>{startLabel}</span>
        <span>{endLabel}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 border-t border-line pt-2">
        <div className="min-w-0 break-words text-body-sm tabular-nums">
          <p className="font-semibold">{label}</p>
          <p className="text-ink-muted">{value}</p>
        </div>
        <button type="button" className={linkStyle} aria-label={"Open " + label} aria-controls="task-detail"
          onClick={() => inspect({ bucket: "closedDay", date: point.date })}>
          Open day <ArrowUpRight size={16} aria-hidden />
        </button>
      </div>
    </Enter>
  )
}

const shades = { overdue: "text-alert", today: "text-ink", later: "text-ink-subtle", undated: "text-gray-300" }

export function OpenDistribution({ report: { open }, filter, inspect }: Props) {
  const [preview, setPreview] = useState<OpenBucket>()
  const total = OPEN_BUCKETS.reduce((n, k) => n + open[k], 0)
  const selected = OPEN_BUCKETS.find(k => filter.bucket === k)
  const active = preview ?? selected
  const value = active ? open[active] : total
  let offset = 0
  return (
    <Enter as="section" tier="panel" at={230} className={cn(panel, "flex flex-col")} aria-labelledby="insights-open">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="scroll-mt-[var(--bar-clearance)] text-title-sm font-bold" id="insights-open" tabIndex={-1}>Open tasks</h2>
        <span className="break-all text-body-sm font-semibold tabular-nums text-ink-muted">{total} in total</span>
      </div>
      <div className="mt-3 flex flex-1 flex-wrap items-center justify-center gap-4">
        <div aria-hidden className="relative grid size-36 place-items-center">
          <svg className="absolute inset-0 size-full -rotate-90" viewBox="0 0 100 100" fill="none" strokeWidth="10">
            <circle cx="50" cy="50" r="43" stroke="currentColor" className="text-line" />
            {OPEN_BUCKETS.map(bucket => {
              const share = total ? open[bucket] / total : 0
              const start = offset
              offset += share
              return <circle key={bucket} cx="50" cy="50" r="43" pathLength={1} stroke="currentColor"
                strokeDasharray={share + " 1"} strokeDashoffset={-start}
                className={cn(shades[bucket], "transition-[opacity,stroke-width] duration-base motion-reduce:transition-none",
                  active === bucket && "stroke-[12]", active && open[active] && active !== bucket && "opacity-30")} />
            })}
          </svg>
          <div className="text-center">
            <div className={cn("font-bold tabular-nums", value > 999 ? "text-title" : "text-display-sm")}>
              {value > 999 ? compact.format(value) : value}
            </div>
            <div className="text-caption font-medium text-ink-muted">{active ? deadlineLabels[active] : "All open"}</div>
          </div>
        </div>
        <div className="min-w-0 flex-[1_1_10rem] divide-y divide-line">
          {OPEN_BUCKETS.map(bucket => (
            <button type="button" key={bucket} aria-pressed={selected === bucket} aria-controls="task-detail"
              onMouseEnter={() => setPreview(bucket)} onMouseLeave={() => setPreview(undefined)}
              onFocus={() => setPreview(bucket)} onBlur={() => setPreview(undefined)}
              onClick={() => inspect({ bucket })}
              className="group flex min-h-12 w-full items-center gap-2 rounded-md px-2 text-left text-body-sm font-semibold transition-colors duration-fast hover:bg-paper-sunken active:bg-accent-surface aria-pressed:bg-accent-surface aria-pressed:underline aria-pressed:underline-offset-4 motion-reduce:transition-none">
              <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full bg-current forced-colors:border", shades[bucket])} />
              <span className="flex-1">{deadlineLabels[bucket]}</span>
              <strong className="min-w-0 break-all tabular-nums">{open[bucket]}</strong>
              <ArrowUpRight aria-hidden size={14} className="shrink-0 text-ink-muted transition-transform duration-fast motion-safe:group-hover:-translate-y-0.5 motion-safe:group-hover:translate-x-0.5 motion-reduce:transition-none" />
            </button>
          ))}
        </div>
      </div>
    </Enter>
  )
}
