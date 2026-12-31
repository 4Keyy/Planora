import axios, { AxiosInstance, AxiosError } from "axios"
import { canRetryRefresh, getAuthRetryAfterMs } from "@/lib/refresh-retry"
import { useAuthStore } from "@/store/auth"
import { getCsrfToken, shouldIncludeCsrfToken, clearCsrfToken, isCsrfRejection, CSRF_HEADER_NAME } from "@/lib/csrf"
import { refreshAccessToken } from "@/lib/auth-public"
import { sessionEpoch } from "@/lib/session-epoch"
import { PRODUCT_EVENTS, queueProductEvent } from "@/lib/analytics"
import { getApiBaseUrl } from "@/lib/config"
import { newTraceparent, extractTraceId, traceparentForExistingTrace } from "@/lib/trace"
import { TIME_ZONE_HEADER, viewerTimeZone } from "@/lib/calendar-date"
import type { ReplyTargetType, Todo, TodoComment } from "@/types/todo"
import { describeError } from "@/lib/errors"
import type * as ApiContract from "@/lib/api-contract"
import { reportContractMismatch } from "@/lib/client-errors"

const BASE_URL = getApiBaseUrl()
/**
 * Epoch-ms until which token refresh is backed off after a 429. A 429 on /auth/refresh is a
 * transient per-IP rate-limit ("retry later"), NOT a sign the session is invalid — so while this
 * window is open we must NOT re-initiate a refresh (that is exactly what tripped the limit) and must
 * NOT log the user out (the httpOnly refresh cookie is still good). The session is preserved; the
 * triggering request just fails once.
 */
let refreshBackoff: { epoch: number; until: number } | undefined

type RetriableRequestConfig = NonNullable<AxiosError["config"]> & {
  _sessionEpoch?: number
  _retry?: boolean
  _csrfRetry?: boolean
  /** Best-effort calls (e.g. background polling) set this so a transient failure does not spam
      the console — the caller already handles the rejection gracefully. */
  suppressErrorLog?: boolean
}

/** Axios request options that allow marking a call as best-effort (no error logging). */
type SilentRequestConfig = { params?: Record<string, unknown>; suppressErrorLog?: boolean }
type HiddenStateResponse = {
  hidden: boolean
  categoryName?: string | null
  categoryId?: string | null
}
type ViewerPreferenceResponse = {
  todoId?: string
  hiddenByViewer: boolean
  viewerCategoryId?: string | null
  completedByViewer?: boolean | null
  ownerCompleted?: boolean | null
}

/**
 * Generic API Response wrapper handling
 */
type WrappedApiResponse<T> = {
  value?: T
  status?: number
  message?: string
  /** A serialized `Result<T>` carries these beside its value. */
  isSuccess?: boolean
  isFailure?: boolean
  error?: unknown
}

type DataApiResponse<T> = {
  success?: boolean
  data?: T
  error?: unknown
  meta?: unknown
}

export type ApiResponse<T> = WrappedApiResponse<T> | DataApiResponse<T> | T

/**
 * An envelope is recognised by its whole key set, not by one key: a DTO that has a `value` or a
 * `data` field of its own is a DTO, and unwrapping it handed the screen a fragment (FE-09). The
 * `{ value }` wrapper (friend-ids, are-friends) and a serialized `Result<T>` use the first set;
 * `ApiResponse<T>` (`BuildingBlocks/Planora.BuildingBlocks.Domain/ApiResponse.cs`) the second.
 */
const VALUE_ENVELOPE_KEYS = new Set(["value", "status", "message", "isSuccess", "isFailure", "error"])
const DATA_ENVELOPE_KEYS = new Set(["success", "data", "error", "meta"])

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)

const hasWrappedValue = <T>(response: ApiResponse<T>): response is WrappedApiResponse<T> =>
  isPlainObject(response) &&
  "value" in response &&
  Object.keys(response).every((key) => VALUE_ENVELOPE_KEYS.has(key))

const hasWrappedData = <T>(response: ApiResponse<T>): response is DataApiResponse<T> =>
  isPlainObject(response) &&
  "data" in response &&
  ("success" in response || "meta" in response || "error" in response) &&
  Object.keys(response).every((key) => DATA_ENVELOPE_KEYS.has(key))

/**
 * Extract data from API response (handles both wrapped and unwrapped responses)
 */
export const parseApiResponse = <T>(response: ApiResponse<T>): T => {
  if (hasWrappedValue(response)) {
    return response.value as T
  }
  if (hasWrappedData(response)) {
    return response.data as T
  }
  return response as T
}

export const getApiErrorMessage = (error: unknown, fallback = "Something went wrong"): string => {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      | { message?: string; error?: string | { message?: string }; title?: string; detail?: string }
      | undefined
    return data?.message ??
      (typeof data?.error === "string" ? data.error : data?.error?.message) ??
      data?.detail ??
      data?.title ??
      error.message ??
      fallback
  }

  if (error instanceof Error) {
    return error.message
  }

  return fallback
}

const logApiHttpError = (error: AxiosError): void => {
  const status = error.response?.status
  if (!status) return

  // Best-effort calls (background polling) opt out of console logging — the caller swallows the
  // failure and retries on the next tick, so logging would just spam the console/overlay.
  if ((error.config as RetriableRequestConfig | undefined)?.suppressErrorLog) return

  const details = {
    status,
    method: error.config?.method,
    url: error.config?.url,
  }

  if (status >= 500) {
    console.error("[API Error]", details)
    return
  }

  // 401/403 are expected control-flow cases handled below. In Next dev, console.error
  // raises an overlay even when the request is caught and handled by UI state.
  if (status !== 401 && status !== 403 && process.env.NODE_ENV !== "production") {
    console.warn("[API Response]", details)
  }
}

/**
 * Initialize Axios instance
 * SECURITY: withCredentials: true causes the browser to include the httpOnly
 * refresh-token cookie on every request to the API origin. This is required for
 * the silent token refresh flow and for logout to clear the server-side cookie.
 */
export const api: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
  timeout: 10000,
  withCredentials: true,
})

/**
 * Request interceptor - Add authorization token and CSRF token
 * 
 * SECURITY: 
 * - Authorization header contains JWT token for authentication
 * - CSRF token header prevents cross-site request forgery for state-modifying requests
 */
/**
 * Leaving the page (FE-19). A save still on its way when the tab closes or reloads is cut off with
 * the page: an XHR does not outlive it. While the page is hidden — `pagehide`, or the tab going to
 * the background, which on a phone may be the last thing it ever does — writes go out through
 * axios's fetch adapter with `keepalive`, which the browser finishes after the page is gone, with
 * the same headers as any other request. Reads, and everything once the page is shown again, keep
 * the default adapter. `useAutosave` sends its pending edit at that moment. Axios names its own
 * network adapters (`["xhr", "http", "fetch"]`, copied into every request's config); a request on
 * an adapter function — the demo sandbox's in-memory one (`lib/demo/enable.ts`) — never touches
 * the network and is left alone.
 */
let pageHidden = false

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => { pageHidden = true })
  window.addEventListener("pageshow", () => { pageHidden = false })
  document.addEventListener("visibilitychange", () => { pageHidden = document.visibilityState === "hidden" })
}

api.interceptors.request.use(async (config: RetriableRequestConfig) => {
  config._sessionEpoch ??= sessionEpoch()
  if (config._sessionEpoch !== sessionEpoch()) throw new axios.CanceledError("Session changed")
  const token = useAuthStore.getState().accessToken
  if (token) {
    config.headers = config.headers ?? {}
    config.headers.Authorization = `Bearer ${token}`
  }

  // OBSERVABILITY: emit a W3C traceparent on every outbound request so the
  // backend OpenTelemetry pipeline stitches the resulting spans into a
  // single end-to-end trace (frontend -> gateway -> service -> DB).
  // Each request gets its own trace-id; per-action correlation (one user
  // click fanning out into N requests) can be layered on top later by passing
  // an explicit trace-id through axios `headers.traceparent`.
  config.headers = config.headers ?? {}
  if (!config.headers.traceparent) {
    config.headers.traceparent = newTraceparent()
  }

  // A due date is a calendar day, and "due today" depends on whose today it is: the Todo API
  // judges urgency and the urgent band against the viewer's own day (ViewerCalendar), not UTC's.
  const timeZone = viewerTimeZone()
  if (timeZone && !config.headers[TIME_ZONE_HEADER]) {
    config.headers[TIME_ZONE_HEADER] = timeZone
  }

  // Add CSRF token to state-modifying requests
  if (shouldIncludeCsrfToken(config.method || 'GET')) {
    try {
      const csrfToken = await getCsrfToken()
      config.headers[CSRF_HEADER_NAME] = csrfToken
    } catch (error) {
      // A limited token fetch must not turn into a second mutation lacking its CSRF header.
      if (axios.isAxiosError(error) && error.response?.status === 429) throw error
      console.error('[API] Failed to add CSRF token:', describeError(error))
      // Continue anyway - server will reject if CSRF is required
    }

    if (pageHidden && typeof config.adapter !== "function") {
      config.adapter = "fetch"
      config.fetchOptions = { ...config.fetchOptions, keepalive: true }
    }
  }

  if (config._sessionEpoch !== sessionEpoch()) throw new axios.CanceledError("Session changed")
  return config
}, (error) => {
  return Promise.reject(error)
})

/**
 * Response interceptor - Handle errors consistently
 * 
 * SECURITY:
 * - 401: Token expired or invalid - clear auth and redirect to login
 * - 403: Forbidden - CSRF token failed or insufficient permissions
 */
/**
 * FE-09: the body of a well-known GET is compared with the shape the client reads
 * (`lib/api-contract.ts`), and a difference is reported to the service logs. The response passes
 * on unchanged either way, and the check can never fail a request.
 *
 * The schemas load with the first GET answer instead of with every page's first-load JS. Until
 * they arrive a check waits for them; from then on it runs before the response is handed on.
 */
let contracts: typeof ApiContract | null = null
let loadingContracts: Promise<typeof ApiContract> | null = null
const loadContracts = (): Promise<typeof ApiContract> => {
  loadingContracts ??= import("@/lib/api-contract").then(
    (module) => {
      contracts = module
      return module
    },
    (error: unknown) => {
      loadingContracts = null
      throw error
    },
  )
  return loadingContracts
}

type CheckedRequest = { method?: string; url?: string } | undefined

function compareWithContract(module: typeof ApiContract, config: CheckedRequest, body: unknown): void {
  try {
    const mismatch = module.describeContractMismatch(config?.method, config?.url, parseApiResponse(body))
    if (mismatch) reportContractMismatch(mismatch.endpoint, mismatch.issues)
  } catch {
    // A check of the response must never become a failure of the request.
  }
}

function checkResponseContract(config: CheckedRequest, body: unknown): void {
  if ((config?.method ?? "get").toLowerCase() !== "get") return
  if (contracts) {
    compareWithContract(contracts, config, body)
    return
  }
  loadContracts().then(
    (module) => compareWithContract(module, config, body),
    () => {
      // Without the schemas there is nothing to compare; the next GET answer loads them again.
    },
  )
}

api.interceptors.response.use(
  (response) => {
    checkResponseContract(response.config, response.data)
    return response
  },
  async (error: AxiosError) => {
    // Request cancellation is normal control flow, not an error: React effects
    // abort in-flight requests on unmount/dependency change, and a newer fetch
    // supersedes an older one. axios rejects these with ERR_CANCELED. Swallow
    // them silently so they never reach console.error (which raises the Next.js
    // dev error overlay) — the awaiting component already ignores cancellations.
    if (axios.isCancel(error) || error.code === "ERR_CANCELED") {
      return Promise.reject(error)
    }

    if (error.response) {
      const epoch = (error.config as RetriableRequestConfig | undefined)?._sessionEpoch ?? sessionEpoch()
      if (epoch !== sessionEpoch()) return Promise.reject(error)
      logApiHttpError(error)
      
      // Handle 401 Unauthorized
      if (error.response.status === 401) {
        const originalRequest = error.config as RetriableRequestConfig | undefined
        const url = originalRequest?.url as string | undefined

        // SECURITY: Do NOT clear auth or redirect when the 401 comes from the
        // login or refresh endpoint itself. A 401 from /auth/login just means
        // wrong credentials — the form should handle it, not the interceptor.
        const requestUrl = url ?? ""
        //
        // The two password-reset endpoints are anonymous by design and answer a spent or
        // expired reset link with 401 INVALID_TOKEN. Treated as an expired session, that
        // 401 started a refresh, cleared auth WITH a cross-tab logout broadcast — and when
        // the visitor was signed in elsewhere, the refresh succeeded, the retry 401'd again,
        // and the second branch below signed them out of every tab. The page reading the
        // 401 is the reset form, and it knows what an invalid link means.
        const isAuthEndpoint =
          requestUrl.includes("/auth/login") ||
          requestUrl.includes("/auth/register") ||
          requestUrl.includes("/auth/logout") ||
          requestUrl.includes("/auth/refresh") ||
          requestUrl.includes("/auth/reset-password") ||
          requestUrl.includes("/auth/request-password-reset")
        if (isAuthEndpoint) {
          return Promise.reject(error)
        }

        if (!originalRequest) {
          return Promise.reject(error)
        }

        // A slower request can report a 401 after another request (or the timer)
        // has already rotated the token. Only compare within the recorded session.
        const currentToken = useAuthStore.getState().accessToken
        const sent = originalRequest.headers?.Authorization
        const rotatedToken = originalRequest._sessionEpoch === epoch && currentToken &&
          typeof sent === "string" && sent.startsWith("Bearer ") && sent !== `Bearer ${currentToken}`
          ? currentToken : undefined

        if (!originalRequest._retry) {
          // RESILIENCE: best-effort background calls (notification-summary polling while the
          // WebSocket is down, subtask/comment polling) must NOT drive the global refresh/logout
          // flow. A transient 401 on a 20s poll would otherwise stampede /auth/refresh, trip the
          // per-IP "auth" rate limit (429), and log the user out mid-session. Let them reject — the
          // caller already swallows the failure and keeps the last-known value, and the scheduled
          // refresh / next foreground request renews the token.
          if (originalRequest.suppressErrorLog) {
            return Promise.reject(error)
          }

          // Honor a prior 429 back-off: while rate-limited, do not re-initiate a refresh (that is
          // exactly what tripped the limit). The session is still valid — surface the error so the
          // caller can retry once the window clears.
          if (!rotatedToken && refreshBackoff?.epoch === epoch && Date.now() < refreshBackoff.until) {
            return Promise.reject(error)
          }

          originalRequest._retry = true
          try {
            let retryToken = rotatedToken
            if (!retryToken) {
              const refreshed = await refreshAccessToken()
              if (epoch !== sessionEpoch()) return Promise.reject(error)
              useAuthStore.getState().applyRefresh(refreshed)
              if (epoch !== sessionEpoch()) return Promise.reject(error)
              retryToken = refreshed.accessToken
            }
            originalRequest.headers = originalRequest.headers ?? {}
            originalRequest.headers.Authorization = `Bearer ${retryToken}`
            // OBSERVABILITY: keep the original trace-id but issue a fresh span-id so
            // the backend collector groups the retry under the same trace. The span-id
            // must change because span-ids are unique-per-span by W3C spec.
            const originalTraceparent = originalRequest.headers.traceparent as string | undefined
            const traceId = extractTraceId(originalTraceparent ?? null)
            originalRequest.headers.traceparent = traceId
              ? traceparentForExistingTrace(traceId)
              : newTraceparent()
            return api(originalRequest)
          } catch (refreshError) {
            if (epoch !== sessionEpoch()) return Promise.reject(error)
            // A 429 on refresh is a transient rate-limit, not an invalid session. Logging the user
            // out here is wrong (the httpOnly refresh cookie is still good) and feeds a re-login
            // loop that keeps the limit tripped. Back off for the Retry-After window and preserve
            // the session; only the triggering request fails this once.
            if (axios.isAxiosError(refreshError) && canRetryRefresh(refreshError)) {
              refreshBackoff = { epoch, until: Date.now() + getAuthRetryAfterMs(refreshError) }
              console.warn(refreshError.response?.status === 429
                ? "[API] Token refresh rate-limited (429) — backing off, session preserved"
                : "[API] Session lookup unavailable — backing off, session preserved")
              return Promise.reject(error)
            }
            console.warn("[API] Token refresh failed, clearing auth")
            // The session's token is the one just rejected: the event waits for the next session.
            queueProductEvent(
              PRODUCT_EVENTS.tokenRefreshFailed,
              { surface: "api_interceptor", url: requestUrl },
              useAuthStore.getState().user?.userId,
            )
            useAuthStore.getState().clearAuth()
            clearCsrfToken()
            if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/auth/')) {
              window.location.href = '/auth/login'
            }
          }
        } else {
          // A replay still has a one-attempt limit. Its stale rejection says
          // nothing about the token that replaced it while it was in flight.
          if (rotatedToken) return Promise.reject(error)
          console.warn('[API] Unauthorized - clearing auth')
          useAuthStore.getState().clearAuth()
          clearCsrfToken()
          if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/auth/')) {
            window.location.href = '/auth/login'
          }
        }
      }

      // Handle 403 Forbidden. Only a CSRF rejection (the middleware's own code) is recoverable:
      // retry it ONCE on a state-mutating request with a fresh token — the request interceptor
      // fetches a new one because the old one was cleared. Any other 403 is a genuine denial and
      // surfaces at once; retrying it sent the same mutation twice and dropped a good token.
      if (error.response.status === 403 && isCsrfRejection(error)) {
        clearCsrfToken()
        const originalRequest = error.config as RetriableRequestConfig | undefined
        if (
          originalRequest &&
          !originalRequest._csrfRetry &&
          shouldIncludeCsrfToken(originalRequest.method || "GET")
        ) {
          originalRequest._csrfRetry = true
          console.warn("[API] 403 — retrying with fresh CSRF token")
          return api(originalRequest)
        }
        console.warn("[API] 403 — not retried (non-mutating, retry already attempted, or no config)")
      }
    } else if (error.request) {
      // No response received (backend unreachable, DNS failure, timeout). In dev
      // this is common during hot-reload/backend restarts and would otherwise
      // spam the error overlay, so downgrade to a warning outside production.
      if (process.env.NODE_ENV === "production") {
        console.error("[Network Error]", error.message)
      } else {
        console.warn("[Network Error]", error.message)
      }
    } else {
      console.error("[Request Error]", error.message)
    }
    
    return Promise.reject(error)
  }
)

/**
 * Toggle the hidden state of a todo item.
 * Calls PATCH /todos/api/v1/todos/{id}/hidden with { hidden: bool }.
 */
export const setTaskHidden = async (id: string, hidden: boolean): Promise<{ hidden: boolean; categoryName: string | null; categoryId: string | null }> => {
  const { data } = await api.patch<ApiResponse<HiddenStateResponse>>(`/todos/api/v1/todos/${id}/hidden`, { hidden })
  const parsed = parseApiResponse(data)
  return {
    hidden: parsed.hidden,
    categoryName: parsed.categoryName ?? null,
    categoryId: parsed.categoryId ?? null,
  }
}

/**
 * Set the viewer-specific hidden preference for a shared task.
 * Calls PATCH /todos/api/v1/todos/{id}/viewer-preferences.
 * Only valid for non-owner viewers of a shared task.
 */
export const setViewerPreference = async (
  id: string,
  payload: {
    hiddenByViewer?: boolean
    viewerCategoryId?: string | null
    updateViewerCategory?: boolean
    completedByViewer?: boolean
  }
): Promise<{ todoId: string; hiddenByViewer: boolean; viewerCategoryId: string | null; completedByViewer: boolean | null; ownerCompleted: boolean }> => {
  const { data } = await api.patch<ApiResponse<ViewerPreferenceResponse>>(`/todos/api/v1/todos/${id}/viewer-preferences`, payload)
  const parsed = parseApiResponse(data)
  return {
    todoId: parsed.todoId ?? id,
    hiddenByViewer: parsed.hiddenByViewer,
    viewerCategoryId: parsed.viewerCategoryId ?? null,
    completedByViewer: parsed.completedByViewer ?? null,
    ownerCompleted: parsed.ownerCompleted ?? false,
  }
}

/**
 * Fetch a single todo item by ID.
 * Used after revealing a hidden task to hydrate the full DTO (description, dates, etc.).
 */
export const fetchTaskById = async (id: string, signal?: AbortSignal): Promise<Todo> => {
  const url = `/todos/api/v1/todos/${id}`
  const { data } = signal
    ? await api.get<ApiResponse<Todo>>(url, { signal })
    : await api.get<ApiResponse<Todo>>(url)
  return parseApiResponse(data)
}

export const joinTodo = async (id: string): Promise<Todo> => {
  const { data } = await api.post<ApiResponse<Todo>>(`/todos/api/v1/todos/${id}/join`)
  return parseApiResponse(data)
}

/**
 * Duplicates a task into a fresh active task owned by the caller. Open to any participant — the
 * owner or a friend who can see a public/shared task — so a non-owner can fork a completed task
 * instead of reopening it (returning a task to work is author-only). The server copies title,
 * description, priority, category, visibility, shared audience, tags and required workers — but
 * not the dates, completion state, or the branch (comments/subtasks) — and emits the normal
 * creation events. Returns the newly created task.
 */
export const duplicateTodo = async (id: string): Promise<Todo> => {
  const { data } = await api.post<ApiResponse<Todo>>(`/todos/api/v1/todos/${id}/duplicate`)
  return parseApiResponse(data)
}

// ── Subtasks ── child tasks that live only inside a parent task's branch ──────────

/** Lists a task's subtasks (oldest first). Visible to anyone who can see the parent.
 *  Pass `{ silent: true }` for background polling so transient failures don't log. */
export const fetchSubtasks = async (parentTodoId: string, opts?: { silent?: boolean }): Promise<Todo[]> => {
  const url = `/todos/api/v1/todos/${parentTodoId}/subtasks`
  const { data } = opts?.silent
    ? await api.get<ApiResponse<Todo[]>>(url, { suppressErrorLog: true } as SilentRequestConfig)
    : await api.get<ApiResponse<Todo[]>>(url)
  const list = parseApiResponse(data)
  // Fail inside the read, before a queued React update iterates malformed data.
  // An invalid response must not clear the last good rows or the open-step warning.
  if (!Array.isArray(list) || list.some(row => !row || typeof row.id !== "string" || !row.id || typeof row.title !== "string")) {
    throw new TypeError("Invalid subtask list")
  }
  return list
}

/**
 * Creates a subtask under a task (owner-only). Category/visibility are inherited server-side.
 * Priority is intentionally not part of the subtask UX — when omitted the server defaults it.
 */
export const createSubtask = async (
  parentTodoId: string,
  payload: { title: string; description?: string | null; priority?: number },
): Promise<Todo> => {
  const { data } = await api.post<ApiResponse<Todo>>(
    `/todos/api/v1/todos/${parentTodoId}/subtasks`,
    payload,
  )
  return parseApiResponse(data)
}

/** Updates a subtask's own fields (title, priority, status). Reuses the todo update endpoint. */
export const updateSubtask = async (
  id: string,
  payload: { title?: string; description?: string | null; priority?: number; status?: "todo" | "inprogress" | "done" },
): Promise<Todo> => {
  const { data } = await api.put<ApiResponse<Todo>>(`/todos/api/v1/todos/${id}`, payload)
  return parseApiResponse(data)
}

/** Deletes a subtask. */
export const deleteSubtask = async (id: string): Promise<void> => {
  await api.delete(`/todos/api/v1/todos/${id}`)
}

export const leaveTodo = async (id: string): Promise<void> => {
  await api.post(`/todos/api/v1/todos/${id}/leave`)
}

type PagedCommentsResponse = { items: TodoComment[]; totalCount: number }

export const fetchComments = async (
  todoId: string,
  pageNumber = 1,
  pageSize = 50,
  opts?: { silent?: boolean },
): Promise<PagedCommentsResponse> => {
  const { data } = await api.get<ApiResponse<PagedCommentsResponse>>(
    `/collaboration/api/v1/comments/${todoId}`,
    { params: { pageNumber, pageSize }, ...(opts?.silent ? { suppressErrorLog: true } : {}) } as SilentRequestConfig,
  )
  return parseApiResponse(data)
}

/**
 * Adds a branch message. Pass `replyTo` to make it a reply quoting another
 * comment/reply (`type: "comment"`) or a subtask card (`type: "subtask"`).
 * The server validates the target and captures the quote snapshot — the client
 * never sends preview text.
 */
export const addComment = async (
  todoId: string,
  content: string,
  replyTo?: { type: ReplyTargetType; id: string },
  format?: NonNullable<TodoComment["format"]>,
): Promise<TodoComment> => {
  const { data } = await api.post<ApiResponse<TodoComment>>(
    `/collaboration/api/v1/comments/${todoId}`,
    { content, ...(replyTo && { replyTo }), ...(format && { format }) },
  )
  return parseApiResponse(data)
}

export const updateComment = async (
  todoId: string,
  commentId: string,
  content: string,
  options?: { format: NonNullable<TodoComment["format"]>; expectedRevision: number },
): Promise<TodoComment> => {
  const { data } = await api.put<ApiResponse<TodoComment>>(
    `/collaboration/api/v1/comments/${todoId}/${commentId}`,
    { content, ...options },
  )
  return parseApiResponse(data)
}

export const deleteComment = async (todoId: string, commentId: string): Promise<void> => {
  await api.delete(`/collaboration/api/v1/comments/${todoId}/${commentId}`)
}
