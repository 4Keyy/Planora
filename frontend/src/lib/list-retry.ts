import axios from "axios"
import { readRetryAfterMs } from "@/lib/retry-delay"

/** Waits before each retry of a transient failure. */
const RETRY_DELAYS_MS = [600, 1_500, 4_000] as const
/** List reads can hit a full one-minute data-policy window. */
const MAX_RETRY_AFTER_MS = 60_000
/** Bound the effect of a malformed Retry-After, as for session refresh. */
const MAX_BACKOFF_MS = 300_000

/** A server deadline belongs to the viewer's list, even if a write replaces the current read. */
export function createListRetryPolicy() {
  let retryAt = 0

  function delay(error: unknown, attempt: number): number | null {
    if (axios.isCancel(error) || !axios.isAxiosError(error)) return null
    const status = error.response?.status
    const fallback = RETRY_DELAYS_MS[attempt]
    if (status === 429) {
      // Remember the last response even if this read has exhausted its retries.
      const after = readRetryAfterMs(error) ?? fallback
      if (after === undefined) return null
      retryAt = Date.now() + Math.min(after, MAX_BACKOFF_MS)
      return fallback !== undefined && after <= MAX_RETRY_AFTER_MS ? after : null
    }
    return status === undefined || status >= 500 ? fallback ?? null : null
  }

  function remainingMs(): number {
    const remaining = retryAt - Date.now()
    // Keep an oversized server delay out of setTimeout and leave the picker retryable.
    if (remaining > MAX_RETRY_AFTER_MS) throw new Error("List retry window exceeds one minute")
    return Math.max(remaining, 0)
  }

  return { delay, remainingMs, reset: () => { retryAt = 0 } }
}
