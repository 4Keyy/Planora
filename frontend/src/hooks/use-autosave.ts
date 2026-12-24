"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

/**
 * Lifecycle of a single autosave channel.
 *
 * - `idle`   — no confirmed save for this draft (also during debounce).
 * - `saving` — a persist request is in flight (or about to be retried).
 * - `saved`  — the latest value has been successfully persisted.
 * - `error`  — the last attempt failed; the next change retries automatically.
 */
export type AutosaveStatus = "idle" | "saving" | "saved" | "error"

export interface UseAutosaveOptions<T> {
  /** The live value to persist. Compared against the last-saved baseline on every change. */
  value: T
  /** Persist routine. Must reject (throw) on failure so the hook can surface `error`. */
  onSave: (value: T) => Promise<void>
  /** When false the hook is dormant: it never schedules or fires a save. */
  enabled?: boolean
  /** Debounce window in ms — coalesces bursts (typing, color-picker drags). Default 600. */
  delay?: number
  /** Equality test between two values. Default: identity then a structural JSON compare. */
  isEqual?: (a: T, b: T) => boolean
  /** Guard run against the pending value; returning false skips the save (e.g. empty name). */
  validate?: (value: T) => boolean
}

export interface UseAutosaveResult<T> {
  status: AutosaveStatus
  /** Persist any pending change immediately (cancels the debounce). Safe to call on close. */
  flush: () => Promise<void>
  /** Re-anchor the saved baseline without persisting — call when the edited entity changes. */
  reset: (value: T) => void
}

const defaultIsEqual = <T,>(a: T, b: T): boolean =>
  Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b)

/**
 * Debounced, single-flight autosave for modal forms.
 *
 * Design guarantees:
 * - **No lost edits** — a change made while a save is in flight re-fires once that
 *   save settles; a pending debounce is flushed on unmount, on explicit `flush()`, and as the
 *   page is left (`pagehide`, or the tab going to the background).
 * - **No redundant writes** — every persist is gated by an equality check against the
 *   last successfully saved snapshot, so reverting a field or re-flushing is a no-op.
 * - **No overlap** — at most one request is in flight at a time.
 * - **Safe after unmount** — status updates are suppressed once unmounted; the final
 *   flush is fire-and-forget and idempotent.
 */
export function useAutosave<T>({
  value,
  onSave,
  enabled = true,
  delay = 600,
  isEqual = defaultIsEqual,
  validate,
}: UseAutosaveOptions<T>): UseAutosaveResult<T> {
  const [status, setStatus] = useState<AutosaveStatus>("idle")

  // A reset starts a new editor. A closing editor keeps its own last requested
  // write and callback, even when the next render disables or replaces it.
  type Draft = { value: T; onSave: typeof onSave; isEqual: typeof isEqual; validate: typeof validate }
  type Channel = { saved: T; pending?: Draft; running?: Promise<void> }
  const channelRef = useRef<Channel>({ saved: value })
  const live = useRef({ value, onSave, isEqual, validate, enabled })
  const tail = useRef<Promise<void> | undefined>(undefined)
  const mountedRef = useRef(true)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useLayoutEffect(() => {
    live.current = { value, onSave, isEqual, validate, enabled }
  })

  const cancelTimer = useCallback(() => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  const run = useCallback(async () => {
    const channel = channelRef.current
    if (!live.current.enabled) return
    if (channel.running) {
      channel.pending = live.current
      return channel.running
    }
    const current = live.current
    if (current.isEqual(current.value, channel.saved) || current.validate?.(current.value) === false) return

    const report = (next: AutosaveStatus) => {
      if (mountedRef.current && channelRef.current === channel) setStatus(next)
    }
    const drain = async () => {
      // Serialize even a quick reopen of the same record behind its final PUT.
      if (tail.current) {
        await tail.current
        // A still-open form may have changed again (or reverted) while waiting.
        if (channelRef.current === channel && live.current.enabled) {
          cancelTimer()
          channel.pending = live.current
        }
      }
      while (channel.pending) {
        const draft = channel.pending
        channel.pending = undefined
        if (draft.validate?.(draft.value) === false || draft.isEqual(draft.value, channel.saved)) {
          report("idle")
          break
        }
        report("saving")
        let failed = false
        try {
          await draft.onSave(draft.value)
          channel.saved = draft.value
        } catch {
          failed = true
        }
        if (channelRef.current === channel && live.current.enabled) {
          cancelTimer()
          channel.pending = live.current
        }
        // A failure is retried on a new edit or explicit flush, never in a loop.
        if (!channel.pending || draft.isEqual(channel.pending.value, draft.value)) {
          channel.pending = undefined
          report(failed ? "error" : "saved")
          break
        }
      }
    }
    channel.pending = current
    const work = drain()
    channel.running = work
    tail.current = work
    try {
      await work
    } finally {
      channel.running = undefined
      if (tail.current === work) tail.current = undefined
    }
  }, [cancelTimer])

  useEffect(() => {
    // The active drain already picks up the latest edit when the request settles.
    if (!enabled || channelRef.current.running || live.current.isEqual(value, channelRef.current.saved)) return
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      void run()
    }, delay)
    return cancelTimer
  }, [value, enabled, delay, run, cancelTimer])

  const flush = useCallback(() => {
    cancelTimer()
    return run()
  }, [run, cancelTimer])

  const reset = useCallback((next: T) => {
    cancelTimer()
    channelRef.current = { saved: next }
    live.current = { ...live.current, value: next }
    setStatus("idle")
  }, [cancelTimer])

  // Closing or reloading the tab never unmounts the editor, and the debounce would never fire:
  // send a pending edit as the page is left. A write made while the page is hidden goes out with
  // `keepalive` (lib/api.ts), so it outlives the page. `run` is a no-op when nothing is pending.
  useEffect(() => {
    const saveNow = () => { void flush() }
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") saveNow()
    }
    window.addEventListener("pagehide", saveNow)
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => {
      window.removeEventListener("pagehide", saveNow)
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [flush])

  // On unmount, flush a pending edit so nothing is lost when the modal closes. The
  // equality guard inside `run` makes this a no-op when everything is already saved.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      void flush()
    }
  }, [flush])

  const matchesSaved = isEqual(value, channelRef.current.saved)
  const stale = (status === "saved" && !matchesSaved) || (status === "error" && matchesSaved)
  return { status: stale || validate?.(value) === false ? "idle" : status, flush, reset }
}
