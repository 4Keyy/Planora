/** Respect the gateway window while bounding malformed or excessive Retry-After values. */
export const getAuthRetryAfterMs = (error: unknown): number => {
  const header = (error as { response?: { headers?: Record<string, unknown> } } | null)?.response?.headers?.["retry-after"]
  const raw = typeof header === "string" ? header : ""
  const seconds = /^\d+(?:\.\d+)?$/.test(raw)
    ? Number(raw)
    : (Date.parse(raw) - Date.now()) / 1000
  return (Number.isFinite(seconds) ? Math.min(Math.max(seconds, 1), 300) : 60) * 1000
}

/** A generic gateway 503 cannot tell us whether the refresh cookie was rotated. */
export function canRetryRefresh(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response
  return response?.status === 429 ||
    (response?.status === 503 && response.data?.code === "REFRESH_UNAVAILABLE")
}
