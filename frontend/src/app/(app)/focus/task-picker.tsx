import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowLeft, ListChecks } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Overlay } from "@/components/ui/overlay"
import { formatDay } from "@/lib/calendar-date"
import type { FocusAction, FocusSession } from "@/lib/focus"
import {
  getStatisticsItems, getTaskStatistics, type OpenBucket, type StatisticsItem, type TaskStatistics,
} from "@/lib/task-statistics"
import { cn } from "@/lib/utils"

const filters = [
  ["today", "Due today"], ["overdue", "Overdue"], ["later", "Due later"], ["undated", "No due date"],
] as const
const sameTask = (id: string, other?: string) => id.toLowerCase() === other?.toLowerCase()

type List = {
  report: TaskStatistics
  bucket: OpenBucket
  rows: StatisticsItem[]
  cursor?: string
}

// Rebuild a draft solely from one fresh access-checked snapshot. Only its IDs survived.
// Yield between small batches so an account with many tasks never triggers an unbounded scan.
async function* restore(list: List, ids: string[], signal: AbortSignal) {
  const wanted = new Set(ids.map(id => id.toLowerCase()))
  const found = new Map<string, StatisticsItem>()
  let pages = 0
  for (const [bucket] of filters) {
    const total = list.report.open[bucket]
    if (!total) continue
    let cursor: string | undefined
    let loaded = 0
    do {
      if (pages >= 4) {
        yield found.size
        pages = 0
      }
      if (signal.aborted) return found
      const page = list.bucket === bucket && !loaded
        ? { items: list.rows, nextCursor: list.cursor }
        : await getStatisticsItems(list.report, { bucket }, signal, cursor)
      pages++
      loaded += page.items.length
      if (!page.items.length || loaded > total || !!page.nextCursor !== (loaded < total)) throw new Error("Selection changed")
      for (const item of page.items) {
        const id = item.id.toLowerCase()
        if (wanted.has(id)) found.set(id, item)
      }
      if (found.size === wanted.size) return found
      cursor = page.nextCursor ?? undefined
    } while (cursor)
  }
  return found
}

type Props = {
  open: boolean
  draft?: string[]
  newWeek?: string
  onDraft?: (ids: string[]) => void
  mode: "plan" | "timer"
  active: FocusSession | null
  onCancel: () => void
  submit: (action: FocusAction) => void
}

export function TaskPicker({ open, mode, active, onCancel, submit, draft, onDraft, newWeek }: Props) {
  const draftIds = useRef(draft)
  const review = useRef<ReturnType<typeof restore> | null>(null)
  const [unavailable, setUnavailable] = useState<number[]>([])
  const [progress, setProgress] = useState(0)
  const [restoring, setRestoring] = useState(!!draft?.length)
  const multiple = mode === "plan"
  const [selected, setSelected] = useState<StatisticsItem[]>([])
  // Keep the reviewed rows stable while a checkbox changes so it can be rechecked in place.
  const [reviewRows, setReviewRows] = useState<StatisticsItem[]>()
  const [list, setList] = useState<List>()
  const [phase, setPhase] = useState<"loading" | "ready" | "failed" | "checking">("loading")
  const request = useRef<AbortController | null>(null)
  const firstNewRow = useRef<HTMLInputElement | null>(null)
  const retry = useRef<HTMLButtonElement>(null)
  const [first, setFirst] = useState(0)

  const recheck = useCallback(async (signal: AbortSignal) => {
    if (!review.current || !draftIds.current || signal.aborted) return
    setPhase("loading")
    try {
      const result = await review.current.next()
      if (signal.aborted) return
      if (!result.done) {
        setProgress(result.value)
        setPhase("checking")
        return
      }
      const removed: number[] = []
      const valid = draftIds.current.flatMap((id, index) => {
        const item = result.value.get(id.toLowerCase())
        if (!item) removed.push(index + 1)
        return item ? [item] : []
      })
      setRestoring(false)
      setUnavailable(removed)
      setSelected(valid)
      draftIds.current = valid.map(item => item.id)
      onDraft?.(draftIds.current)
      review.current = null
      setPhase("ready")
    } catch {
      if (signal.aborted) return
      setList(undefined)
      setPhase("failed")
    }
  }, [onDraft])

  const load = useCallback(async (current?: List) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    setPhase("loading")
    setReviewRows(undefined)
    setList(current)
    try {
      const report = current?.report ?? await getTaskStatistics(7, signal)
      if (signal.aborted) return
      const bucket = current?.bucket ?? filters.find(([id]) => report.open[id] > 0)?.[0] ?? "today"
      const previous = current?.rows ?? []
      const total = report.open[bucket]
      const page = total ? await getStatisticsItems(report, { bucket }, signal, current?.cursor) : undefined
      if (signal.aborted) return
      const rows = [...previous, ...(page?.items ?? [])]
      if (rows.length > total || !!page?.nextCursor !== (rows.length < total)
        || new Set(rows.map(i => i.id.toLowerCase())).size !== rows.length) throw new Error("Selection changed")
      setFirst(previous.length)
      const next = { report, bucket, rows, cursor: page?.nextCursor ?? undefined }
      setList(next)
      if (!current && draftIds.current?.length) {
        review.current = restore(next, draftIds.current, signal)
        await recheck(signal)
      } else setPhase("ready")
      if (previous.length) requestAnimationFrame(() => { if (!signal.aborted) firstNewRow.current?.focus() })
    } catch {
      if (signal.aborted) return
      // Never retain titles from an expired snapshot.
      setSelected([])
      // A transport failure does not invalidate the user's choices. Hide all names
      // until a fresh snapshot can verify these IDs, including choices made in this dialog.
      setRestoring(!!draftIds.current?.length)
      review.current = null
      setList(undefined)
      setPhase("failed")
    }
  }, [recheck])

  useEffect(() => {
    if (!open) return
    void load()
    return () => request.current?.abort()
  }, [open, load])

  useEffect(() => {
    // A failed read removes the focused row or paging control. Respect a move to Cancel.
    if (open && phase === "failed" && document.activeElement === document.body) retry.current?.focus()
  }, [open, phase])

  const blocked = !open || phase !== "ready" || !selected.length
  function save() {
    if (blocked) return
    const taskId = selected[0].id
    if (multiple) submit({ action: "plan", taskIds: selected.map(item => item.id) })
    else if (active) submit({ action: "switch", taskId, sessionId: active.id })
    else submit({ action: "start", taskId })
  }

  return (
    <Overlay open={open} onClose={onCancel} className="max-w-xl overscroll-contain" title={multiple ? "Plan this week" : active ? "Switch task" : "Choose task"}
      description={multiple ? "Pick up to 50 open top-level tasks. Saving replaces any hidden or expired plan and leaves your tasks unchanged."
        : "Your open top-level tasks. Subtasks and hidden tasks are excluded."}>
      <div inert={!open} className="space-y-4 p-4 sm:p-6">
        {newWeek && (
          <p role="status" className="rounded-lg border border-line bg-paper-sunken p-3 text-body-sm">
            The week changed. Review the selection before saving for the week of {formatDay(newWeek, {
              month: "long", day: "numeric", year: "numeric",
            })}.
          </p>
        )}
        {list && !restoring && (
          <>
            {multiple && (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <p role="status" className="text-body-sm font-semibold tabular-nums">{selected.length} of 50 selected</p>
                <Button variant="ghost" className="px-2 text-accent" disabled={phase !== "ready" || (!reviewRows && !selected.length)}
                  onClick={() => setReviewRows(reviewRows ? undefined : selected)}>
                  {reviewRows ? <><ArrowLeft size={16} aria-hidden /> Back to tasks</> : <><ListChecks size={16} aria-hidden /> Review selection</>}
                </Button>
              </div>
            )}
            {reviewRows ? (
              <p role="status" className="rounded-lg bg-paper-sunken p-3 text-body-sm text-ink-muted">
                Only checked tasks will be saved. You can check a task again to keep it.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-paper-sunken p-1 sm:grid-cols-4" role="group" aria-label="Deadline">
                {filters.map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={id === list.bucket} disabled={!list.report.open[id]}
                    className={cn("min-h-11 rounded-md px-1 text-caption font-semibold tabular-nums focus-visible:z-10 motion-safe:transition-[color,background-color,box-shadow] duration-fast enabled:active:bg-accent-surface disabled:opacity-50",
                      id === list.bucket ? "bg-paper text-ink shadow-sm forced-colors:underline" : "text-ink-muted enabled:hover:bg-paper enabled:hover:text-ink")}
                    onClick={() => { if (id !== list.bucket) void load({ report: list.report, bucket: id, rows: [] }) }}>
                    {label} · {list.report.open[id]}
                  </button>
                ))}
              </div>
            )}
            {reviewRows || list.rows.length > 0 ? (
              <div key={reviewRows ? "review" : list.bucket} className="-mx-1 max-h-[36vh] scroll-py-2 space-y-2 overflow-y-auto p-1">
                {(reviewRows ?? list.rows).map((item, index) => {
                  const picked = selected.some(s => sameTask(s.id, item.id))
                  const current = !multiple && sameTask(item.id, active?.taskId)
                  const disabled = current || (multiple && !picked && selected.length >= 50)
                  const control = {
                    ref: index === first ? firstNewRow : undefined,
                    disabled, checked: picked, name: "focus-task", className: "size-4 shrink-0 accent-ink",
                  }
                  return (
                    <label key={item.id} className={cn(
                      "flex min-h-12 items-center gap-3 rounded-lg border px-3 py-3 text-body-sm focus-within:border-ink motion-safe:transition-colors duration-fast",
                      disabled ? "cursor-default text-ink-muted" : "cursor-pointer hover:border-line-strong active:bg-accent-surface",
                      picked ? "border-accent bg-accent-surface" : "border-line",
                      !disabled && !picked && "hover:bg-paper-sunken",
                    )}>
                      {multiple ? (
                        <input type="checkbox" {...control} onChange={() => {
                          const next = picked ? selected.filter(s => !sameTask(s.id, item.id)) : [...selected, item]
                          setSelected(next)
                          draftIds.current = next.map(s => s.id)
                          onDraft?.(draftIds.current)
                        }} />
                      ) : (
                        <input type="radio" {...control} onChange={() => {
                          // Keep only the ID for a failed page retry, scoped to this open picker.
                          draftIds.current = [item.id]
                          setUnavailable([])
                          setSelected([item])
                        }} />
                      )}
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {item.displayTitle}
                        {current ? <span className="mt-1 block text-caption">Current task</span>
                          : item.dueDay && <span className="mt-1 block text-caption text-ink-muted">
                            {formatDay(item.dueDay, { day: "numeric", month: "short", year: "numeric" })}
                          </span>}
                      </span>
                    </label>
                  )
                })}
                {!reviewRows && list.cursor && (
                  <Button variant="ghost" loading={phase === "loading"} onClick={() => void load(list)}>Load more</Button>
                )}
              </div>
            ) : phase === "ready" && <p role="status" className="text-body-sm">No open tasks to choose from.</p>}
          </>
        )}
        {phase === "loading" && <p role="status" className="text-body-sm text-ink-muted">Loading tasks…</p>}
        {phase === "checking" && (
          <div className="space-y-2 text-body-sm">
            <p role="status">{multiple
              ? `Verified ${progress} of ${draft?.length} selections. More tasks need checking.`
              : "More tasks need checking to verify your timer selection."}</p>
            <Button onClick={() => { if (request.current) void recheck(request.current.signal) }}>Check more tasks</Button>
          </div>
        )}
        {unavailable.length > 0 && (
          <p role="status" className="text-body-sm">{multiple
            ? `Unavailable selections removed: ${unavailable.join(", ")} (positions in your original draft).`
            : "The selected task is no longer available. Choose another task."}</p>
        )}
        {phase === "failed" && (
          <div role="status" className="space-y-2 text-body-sm">
            <p>Couldn’t verify this selection. Reload to check which tasks are still available.</p>
            <Button ref={retry} variant="outline" onClick={() => void load()}>Reload tasks</Button>
          </div>
        )}
        {!multiple && selected.length > 0 && <p role="status" className="text-body-sm [overflow-wrap:anywhere]">Selected · {selected[0].displayTitle}</p>}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
          <Button variant="ghost" className="px-3" onClick={onCancel}>Cancel</Button>
          <Button disabled={blocked} className="px-4" onClick={save}>{multiple ? newWeek ? "Save for new week" : "Save plan" : active ? "Switch timer" : "Start timer"}</Button>
        </div>
      </div>
    </Overlay>
  )
}
