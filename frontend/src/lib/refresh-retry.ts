import { readRetryAfterMs } from "@/lib/retry-delay"

/** Keep the pre-rotation outage delay in sync with AuthenticationController. */
export const getAuthRetryAfterMs = (error: unknown): number => {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response
  const fallback = response?.status === 503 && response.data?.code === "REFRESH_UNAVAILABLE" ? 5000 : 60000
  return Math.min(readRetryAfterMs(error) ?? fallback, 300000)
}

/** A generic gateway 503 cannot tell us whether the refresh cookie was rotated. */
export function canRetryRefresh(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response
  return response?.status === 429 ||
    (response?.status === 503 && response.data?.code === "REFRESH_UNAVAILABLE")
}
