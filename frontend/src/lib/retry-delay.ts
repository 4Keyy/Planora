/** Axios normalizes response headers to lowercase. A proxy may only forward the JSON body. */
export function readRetryAfterMs(error: unknown): number | undefined {
  const response = (error as { response?: {
    status?: number
    headers?: Record<string, unknown>
    data?: { retryAfter?: unknown }
  } } | null)?.response
  const header = response?.headers?.["retry-after"]
  if (typeof header === "string") {
    const raw = header.trim()
    // Date.parse also accepts plain negative numbers as dates.
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      const ms = Number(raw) * 1000
      if (Number.isFinite(ms)) return Math.max(ms, 1000)
    } else if (/^[A-Za-z]{3,9}[, ]/.test(raw)) {
      const date = Date.parse(raw)
      if (Number.isFinite(date)) return Math.max(date - Date.now(), 1000)
    }
  }

  const seconds = response?.data?.retryAfter
  if (response?.status === 429 && typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds > 0) {
    return seconds * 1000
  }
}

/** Release the timer as soon as the request or its session is superseded. */
export function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel)
      resolve()
    }, ms)
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener("abort", cancel, { once: true })
  })
}
