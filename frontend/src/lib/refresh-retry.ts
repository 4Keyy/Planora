import { readRetryAfterMs } from "@/lib/retry-delay"

const MAX_DELAY_MS = 300_000
const RETRY_KEY = "planora:auth-refresh-until"
let retryAt = 0

/** Keep the pre-rotation outage delay in sync with AuthenticationController. */
export const getAuthRetryAfterMs = (error: unknown): number => {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response
  const fallback = response?.status === 503 && response.data?.code === "REFRESH_UNAVAILABLE" ? 5000 : 60000
  return Math.min(Math.ceil(readRetryAfterMs(error) ?? fallback), MAX_DELAY_MS)
}

// Only a bounded timestamp crosses tabs. Keep the fallback in memory when
// the browser denies storage, and never serialize the response or identity.
export function refreshDelayMs(now = Date.now()): number {
  const valid = (value: number) => Number.isSafeInteger(value) && value > now && value <= now + MAX_DELAY_MS
  if (!valid(retryAt)) retryAt = 0
  try {
    const stored = window.localStorage.getItem(RETRY_KEY)
    if (stored !== null) {
      const shared = Number(stored)
      if (valid(shared)) return Math.max(shared, retryAt) - now
      // Discard oversized timestamps before they can drift into the valid range.
      window.localStorage.removeItem(RETRY_KEY)
    }
  } catch {
    // Private browsing can deny even the localStorage getter.
  }
  return Math.max(0, retryAt - now)
}

export function rememberRefreshDelay(error: unknown) {
  const now = Date.now()
  retryAt = now + Math.max(refreshDelayMs(now), getAuthRetryAfterMs(error))
  try {
    window.localStorage.setItem(RETRY_KEY, String(retryAt))
  } catch {
    // The local deadline still protects this tab.
  }
}

export function clearRefreshDelay() {
  retryAt = 0
  try {
    window.localStorage.removeItem(RETRY_KEY)
  } catch {
    // No shared storage.
  }
}

/** A generic gateway 503 cannot tell us whether the refresh cookie was rotated. */
export function canRetryRefresh(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response
  return response?.status === 429 ||
    (response?.status === 503 && response.data?.code === "REFRESH_UNAVAILABLE")
}
