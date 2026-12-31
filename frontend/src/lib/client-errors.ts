import { getApiBaseUrl } from "@/lib/config"
import { CSRF_HEADER_NAME, getCsrfToken } from "@/lib/csrf"
import { isDemoSession } from "@/lib/demo/flag"
import { describeError } from "@/lib/errors"
import { newTraceparent } from "@/lib/trace"

/**
 * Failures the person sees, reported to the service logs (FE-16). Error screens and boundaries
 * existed, but nobody besides the person in front of the screen learned that anything broke: an
 * uncaught error, a rejected promise nobody handled, a crash a boundary caught.
 *
 * A report holds what `describeError` keeps — name, message and stack with tokens redacted — the
 * error screen's digest, and the page's path without its query. It is sent anonymously (no
 * `Authorization`), with CSRF like every write and a fresh `traceparent`, as a `keepalive` request
 * so a report from a page being left still arrives (`POST /auth/api/v1/client-errors`).
 */

export type ClientErrorKind = "error" | "unhandledrejection" | "boundary" | "segment" | "contract"

const ENDPOINT = "/auth/api/v1/client-errors"
/** At most this many reports leave one page load, and the same failure is reported once. */
const MAX_REPORTS = 10
const MAX_MESSAGE = 1000
const MAX_STACK = 8000
const DIGEST = /^[A-Za-z0-9_-]{1,120}$/

/**
 * Noise there is nothing to act on: an error in a script from another origin, which the browser
 * reduces to "Script error.", and the ResizeObserver notice browsers raise on a benign loop.
 */
const IGNORED = [/^Script error\.?$/, /^ResizeObserver loop/]

const reported = new Set<string>()

// A route template is sufficient for diagnosis. Error messages and stack frames
// can repeat the URL even when the report's own route excludes its query.
const scrub = (text: string) => text
  .replace(/(\/connect(?:\?[^#\s"']*)?#)[^\s"']+/gi, "$1[redacted]")
  .replace(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi, "{id}")
  .replace(/(\/branch\/)[^/?#\s)"']+/gi, "$1{id}")
  .replace(/([?&](?:taskId|friendId|cursor|token|code)=)[^&\s"'#]+/gi, "$1[redacted]")
  .replace(/(X-(?:Chat-Context|Statistics-(?:Snapshot|Cursor))["']?\s*[:=]\s*["']?)[^\s"']+/gi, "$1[redacted]")

/** Report a failure; never throws, and does nothing on the server or in the demo sandbox. */
export function reportClientError(error: unknown, kind: ClientErrorKind, digest?: string): void {
  if (typeof window === "undefined" || isDemoSession()) return

  const described = describeError(error)
  // A failed request says where it went: method, path (without its query) and status.
  const request = described.status
    ? ` [${[described.method, described.url?.split("?")[0], described.status].filter(Boolean).join(" ")}]`
    : ""
  const message = scrub(`${described.message || "Unknown error"}${request}`).slice(0, MAX_MESSAGE)
  if (IGNORED.some((pattern) => pattern.test(message))) return

  queue({
    kind,
    name: described.name ? scrub(described.name).slice(0, 120) : undefined,
    message,
    stack: described.stack ? scrub(described.stack).slice(0, MAX_STACK) : undefined,
    digest: digest && DIGEST.test(digest) && scrub(digest) === digest ? digest : undefined,
  })
}

/**
 * A response that does not have the shape the client reads (`lib/api-contract.ts`): which
 * endpoint, and which fields differ — paths and type names only, never values.
 */
export function reportContractMismatch(endpoint: string, issues: readonly string[]): void {
  if (typeof window === "undefined" || isDemoSession() || issues.length === 0) return
  queue({
    kind: "contract",
    name: "ContractMismatch",
    message: scrub(`${endpoint}: ${issues.join("; ")}`).slice(0, MAX_MESSAGE),
  })
}

type Report = { kind: ClientErrorKind; name?: string; message: string; stack?: string; digest?: string }

/** Send a report once per page load, at most `MAX_REPORTS` of them, stamped with the page and time. */
function queue(report: Report): void {
  const route = scrub(window.location.pathname).slice(0, 300) || "/"
  const key = `${report.kind}|${report.name ?? ""}|${report.message}|${route}`
  if (reported.has(key) || reported.size >= MAX_REPORTS) return
  reported.add(key)
  void send({ ...report, route, occurredAt: new Date().toISOString() })
}

/** Listen for what nothing else catches: uncaught errors and unhandled rejections. */
export function installClientErrorReporting(): () => void {
  const onError = (event: ErrorEvent) => reportClientError(event.error ?? event.message, "error")
  const onRejection = (event: PromiseRejectionEvent) => reportClientError(event.reason, "unhandledrejection")
  window.addEventListener("error", onError)
  window.addEventListener("unhandledrejection", onRejection)
  return () => {
    window.removeEventListener("error", onError)
    window.removeEventListener("unhandledrejection", onRejection)
  }
}

async function send(report: Record<string, unknown>): Promise<void> {
  try {
    const csrfToken = await getCsrfToken()
    await fetch(`${getApiBaseUrl()}${ENDPOINT}`, {
      method: "POST",
      credentials: "include",
      referrerPolicy: "no-referrer",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        [CSRF_HEADER_NAME]: csrfToken,
        traceparent: newTraceparent(),
      },
      body: JSON.stringify(report),
    })
  } catch {
    // A report must never become a failure of its own.
  }
}
