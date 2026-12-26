"use client"

import { startTransition, useCallback, useLayoutEffect, useRef, useState } from "react"
import { fetchTaskById, setTaskHidden, setViewerPreference } from "@/lib/api"
import { sessionSignal } from "@/lib/session-epoch"
import { beginVisibilityChange } from "@/lib/task-list-visibility"
import { isTodoOwner, type Todo } from "@/types/todo"
import { keepPlace } from "@/utils/sort-tasks"

/**
 * How long an opening waits for the task's content before it opens with what it has. Long
 * enough for an answer that was not fetched ahead (a keyboard, a touch screen) to arrive with the
 * write it races; short enough that a slow network still answers the press. Whatever comes
 * later is one more glide of the card's height, never a snap.
 */
export const REVEAL_WAIT_MS = 350

/** A fetch made ahead of an opening is used within this long, or made again. */
const PREFETCH_TTL_MS = 20_000

export interface TaskVisibilityOptions {
  /** The task as the page holds it now. */
  find: (id: string) => Todo | undefined
  /** Applies a change to the task in every list the page holds it in. */
  update: (id: string, change: (todo: Todo) => Todo) => void
  /** Who is looking. */
  viewerId: string | null | undefined
  /** The author's display name, when the page knows it (a friend's task). */
  authorName?: (userId: string) => string | null | undefined
  /** A change could not be saved; the card is back as it was. */
  onError: () => void
  /** Let a long, progressively mounted grid reorder after the card starts folding. */
  deferHideReorder?: boolean
  /**
   * What a task hidden by its viewer looks like in memory once the server has it. The tasks list
   * drops the details there, as the server will on the next load.
   */
  redactViewerHidden?: (todo: Todo) => Todo
}

export interface TaskVisibility {
  /** Hides an open task, or opens a hidden one. */
  toggle: (id: string) => Promise<void>
  /**
   * Starts fetching what opening a hidden task will show — called when a card is about to be
   * opened. Only the owner's own private tasks: those the server answers in full while hidden.
   */
  prefetch: (id: string) => void
  /** Whether a hide or an opening of this task is still on its way. */
  isPending: (id: string) => boolean
}

/**
 * The server answers a hidden task masked ("Hidden task", nothing else) when it has an audience
 * or is someone else's — the rule in `HiddenTodoDtoFactory.ShouldMask`. A masked task's content
 * can only be fetched once the server has been told it is open.
 */
const isMasked = (todo: Todo, viewerId: string | null | undefined) =>
  !isTodoOwner(todo, viewerId) || !!todo.hasSharedAudience

type Settled = { ok: true; value: Todo } | { ok: false } | null

// A private card can already be editable while the read is travelling. Take its missing
// details, but leave fields changed since the read (including the writer's confirmation) alone.
function mergeDetails(before: Todo, current: Todo, details: Todo): Todo {
  const next = { ...details }
  const retainChange = <K extends keyof Todo>(key: K) => {
    if (current[key] !== before[key]) next[key] = current[key]
  }
  for (const key of Object.keys(details) as (keyof Todo)[]) retainChange(key)
  // The frame can stay true across a priority change, e.g. for an overdue task.
  if (current.priority !== before.priority) next.isVisuallyUrgent = current.isVisuallyUrgent
  return next
}

/** The fetch's outcome if it settles within `ms`; `null` if it is still on its way. */
function within(promise: Promise<Todo>, ms: number, signal: AbortSignal): Promise<Settled> {
  return new Promise(resolve => {
    const finish = (result: Settled) => {
      clearTimeout(timer)
      signal.removeEventListener("abort", stop)
      resolve(result)
    }
    const stop = () => finish(null)
    const timer = setTimeout(stop, ms)
    signal.addEventListener("abort", stop, { once: true })
    promise.then(
      value => finish({ ok: true, value }),
      () => finish({ ok: false }),
    )
  })
}

/**
 * Hiding a task and opening it again, the same on every list.
 *
 * **Data before motion.** Opening a hidden card used to open it at once with the copy the list
 * had — which for a hidden task holds no description and no dates — and fetch the rest after the
 * write: the card glided to the height of what it had and snapped 135px taller when the rest came,
 * then moved to its date's place in the list (measured, 2026-10-12). Now the card opens once, with
 * everything it will show:
 *
 * - **The owner's own private task** reads in full even while hidden, so its content is fetched
 *   ahead — when the card is hovered, focused or pressed (`prefetch`) — and, if it was not, at
 *   the press, beside the write instead of after it. The card opens when the content is there, or
 *   after `REVEAL_WAIT_MS` with what it has; the write's failure closes it again.
 * - **A masked task** (an audience, or someone else's) is only readable once the server knows it
 *   is open, so the card stays folded, pending, until the write and the read are both back.
 *
 * Either way the opened card keeps the place it had in its list (`keepPlace`).
 */
export function useTaskVisibility({
  find,
  update,
  viewerId,
  authorName,
  onError,
  deferHideReorder,
  redactViewerHidden,
}: TaskVisibilityOptions): TaskVisibility {
  const ahead = useRef(new Map<string, { at: number; todo: Todo; promise: Promise<Todo> }>())
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set())
  const inFlight = useRef(new Set<string>())
  const reads = useRef<AbortSignal | null>(null)
  const options = useRef({ find, update, viewerId, authorName, onError, deferHideReorder, redactViewerHidden })
  options.current = { find, update, viewerId, authorName, onError, deferHideReorder, redactViewerHidden }

  // The write belongs to the user. Follow-up reads and messages belong only
  // to the page and session that initiated it.
  useLayoutEffect(() => {
    const page = new AbortController()
    const session = sessionSignal()
    const cache = ahead.current
    reads.current = page.signal
    const stop = () => {
      page.abort()
      cache.clear()
    }
    session.addEventListener("abort", stop, { once: true })
    return () => {
      session.removeEventListener("abort", stop)
      stop()
    }
  }, [])

  const prefetch = useCallback((id: string) => {
    const signal = reads.current
    if (!signal || signal.aborted) return
    const { find, viewerId } = options.current
    const todo = find(id)
    if (!todo?.hidden || isMasked(todo, viewerId)) return
    const held = ahead.current.get(id)
    if (held?.todo === todo && Date.now() - held.at < PREFETCH_TTL_MS) return
    const promise = fetchTaskById(id, signal)
    const entry = { at: Date.now(), todo, promise }
    ahead.current.set(id, entry)
    promise.catch(() => {
      if (ahead.current.get(id) === entry) ahead.current.delete(id)
    })
  }, [])

  /** The fetch made ahead for this task, if it is fresh — handed over once. */
  const takeAhead = (todo: Todo): Promise<Todo> | null => {
    const held = ahead.current.get(todo.id)
    ahead.current.delete(todo.id)
    return held?.todo === todo && Date.now() - held.at < PREFETCH_TTL_MS ? held.promise : null
  }

  /** The copy in the list, opened: everything that arrived, in the place the hidden copy had. */
  const opened = (todo: Todo, full: Todo | null): Todo => {
    const name = full ? options.current.authorName?.(full.userId) : null
    const next: Todo = full ? { ...todo, ...full, ...(name ? { authorName: name } : {}), hidden: false } : { ...todo, hidden: false }
    return { ...next, heldPlace: keepPlace(todo, next, options.current.viewerId) }
  }

  const hide = async (todo: Todo, isOwner: boolean, signal: AbortSignal) => {
    const { update, onError, redactViewerHidden } = options.current
    const id = todo.id
    // The card folds immediately. Reordering the list can invalidate styles on
    // every sibling, so let React schedule that separately from the first frame.
    const reorder = () => update(id, (t) => ({ ...t, hidden: true }))
    if (options.current.deferHideReorder) startTransition(reorder)
    else reorder()
    try {
      if (isOwner) {
        const response = await setTaskHidden(id, true)
        if (signal.aborted) return
        update(id, (t) => ({
          ...t,
          hidden: response.hidden,
          categoryName: response.categoryName ?? t.categoryName,
          categoryId: response.categoryId ?? t.categoryId,
        }))
      } else {
        await setViewerPreference(id, { hiddenByViewer: true })
        if (!signal.aborted && redactViewerHidden) update(id, redactViewerHidden)
      }
    } catch {
      if (signal.aborted) return
      update(id, (t) => ({ ...t, hidden: false }))
      onError()
    }
  }

  const revealPrivate = async (todo: Todo, signal: AbortSignal) => {
    const { update, onError } = options.current
    const id = todo.id
    const full = takeAhead(todo) ?? fetchTaskById(id, signal)
    const write = setTaskHidden(id, false)
    // A failed or slow write must not leave an unhandled rejection behind while the read is awaited.
    write.catch(() => {})
    const first = await within(full, REVEAL_WAIT_MS, signal)
    if (signal.aborted) return
    update(id, (t) => opened(t, first?.ok ? mergeDetails(todo, t, first.value) : null))
    try {
      const response = await write
      if (signal.aborted) return
      update(id, (t) => ({
        ...t,
        hidden: response.hidden,
        categoryName: response.categoryName ?? t.categoryName,
        categoryId: response.categoryId ?? t.categoryId,
      }))
    } catch {
      if (signal.aborted) return
      update(id, (t) => ({ ...t, hidden: true }))
      onError()
      return
    }
    if (first?.ok) return
    // Opened with what it had: the rest is one more glide when it comes.
    try {
      const late = first === null ? await full : await fetchTaskById(id, signal)
      if (signal.aborted) return
      update(id, (t) => (t.hidden ? t : opened(t, mergeDetails(todo, t, late))))
    } catch {
      // The card stays open with what it has; the next load brings the rest.
    }
  }

  const revealMasked = async (todo: Todo, isOwner: boolean, signal: AbortSignal) => {
    const { update, onError } = options.current
    const id = todo.id
    try {
      if (isOwner) await setTaskHidden(id, false)
      else await setViewerPreference(id, { hiddenByViewer: false })
      if (signal.aborted) return
      const full = await fetchTaskById(id, signal)
      if (signal.aborted) return
      update(id, (t) => opened(t, full))
    } catch {
      if (!signal.aborted) onError()
    }
  }

  const toggle = useCallback(async (id: string) => {
    const signal = reads.current
    if (!signal || signal.aborted) return
    const { find, viewerId } = options.current
    const todo = find(id)
    if (!todo || inFlight.current.has(id)) return
    inFlight.current.add(id)
    const finishVisibilityChange = beginVisibilityChange(id, !todo.hidden)
    setPending((previous) => new Set(previous).add(id))
    try {
      const isOwner = isTodoOwner(todo, viewerId)
      if (!todo.hidden) await hide(todo, isOwner, signal)
      else if (isMasked(todo, viewerId)) await revealMasked(todo, isOwner, signal)
      else await revealPrivate(todo, signal)
    } finally {
      finishVisibilityChange()
      inFlight.current.delete(id)
      setPending((previous) => {
        const next = new Set(previous)
        next.delete(id)
        return next
      })
    }
    // hide/reveal read the latest options through a ref; the toggle itself never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const isPending = useCallback((id: string) => pending.has(id), [pending])

  return { toggle, prefetch, isPending }
}
