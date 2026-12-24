import axios from "axios"
import { readRetryAfterMs } from "@/lib/retry-delay"

/** Waits before each retry of a transient failure. */
const RETRY_DELAYS_MS = [600, 1_500, 4_000] as const
/** List reads can hit a full one-minute data-policy window. */
const MAX_RETRY_AFTER_MS = 60_000

/** How long to wait before retrying `error`, or null when retrying cannot help. */
export function listRetryDelay(error: unknown, attempt: number): number | null {
  if (attempt >= RETRY_DELAYS_MS.length) return null
  if (axios.isCancel(error)) return null
  if (!axios.isAxiosError(error)) return null
  const status = error.response?.status
  if (status === undefined) return RETRY_DELAYS_MS[attempt]
  if (status === 429) {
    const after = readRetryAfterMs(error) ?? RETRY_DELAYS_MS[attempt]
    return after <= MAX_RETRY_AFTER_MS ? after : null
  }
  return status >= 500 ? RETRY_DELAYS_MS[attempt] : null
}
