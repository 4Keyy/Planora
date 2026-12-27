import { create } from "zustand"
import { canRetryRefresh, getAuthRetryAfterMs } from "@/lib/refresh-retry"
import { getResponseStatus, isServerUnavailableError } from "@/lib/errors"
import { persist, createJSONStorage } from "zustand/middleware"
import { decodeJwt, getJwtEmailVerified, getJwtRoles } from "@/lib/jwt"
import { refreshAccessToken, validateAccessToken } from "@/lib/auth-public"
import { advanceSessionEpoch, sessionEpoch } from "@/lib/session-epoch"
import { PRODUCT_EVENTS, flushQueuedProductEvents, queueProductEvent, trackProductEvent } from "@/lib/analytics"
import { broadcastLogout } from "@/lib/auth-broadcast"
import { isDemoSession } from "@/lib/demo/flag"
import type { AuthTokenDto } from "@/types/auth"

/**
 * Authentication user information
 */
export type AuthUser = {
  userId: string
  email: string
  firstName: string
  lastName: string
  profilePictureUrl?: string | null
}

/**
 * Authentication payload from API
 */
export type AuthPayload = {
  accessToken: string
  // refreshToken deliberately omitted — stored in httpOnly cookie, never in JS
  refreshTokenExpiresAt?: string | Date
  userId?: string
  email?: string
  firstName?: string
  lastName?: string
  profilePictureUrl?: string | null
}

/**
 * Auth store state and actions
 */
type AuthState = {
  user?: AuthUser
  // SECURITY: Raw JWT tokens are NOT stored in client-accessible storage.
  // The access token is held only in memory (this store's non-persisted state).
  // The refresh token is stored in an httpOnly cookie set by the backend;
  // it is never written to sessionStorage or localStorage.
  accessToken?: string
  accessTokenExpiresAt?: string
  /** In-memory deadline for this access token. Re-arming a timer must not move it. */
  automaticRefreshAt?: number
  refreshTokenExpiresAt?: string
  roles: string[]
  emailVerified?: boolean
  isAuthenticated: boolean
  hasHydrated: boolean
  hasRestoredSession: boolean
  /** In-memory only. A failed cold refresh must not unlock a protected route. */
  restoreRetryAt?: number
  setAuth: (payload: AuthPayload) => void
  applyRefresh: (payload: AuthTokenDto) => void
  updateUser: (patch: Partial<AuthUser>) => void
  /** Clear auth. Pass `silent=true` to skip the cross-tab broadcast (used by the
   *  initializer when *receiving* a logout from another tab — otherwise the tabs
   *  would echo the message back and forth indefinitely). */
  clearAuth: (silent?: boolean) => void
  isTokenValid: () => boolean
  isRefreshTokenValid: () => boolean
  restoreSession: () => Promise<void>
  scheduleTokenRefresh: () => (() => void) | undefined
}

const STORAGE_KEY = "planora-auth"

/** Maximum lead time. Short-lived tokens renew halfway through their lifetime. */
const REFRESH_LEAD_MS = 5 * 60 * 1000
const MAX_TIMEOUT_MS = 2_147_483_647
/** After a scheduled refresh fails, the next attempt waits this long. */
const REFRESH_RETRY_MS = 5 * 60 * 1000

/**
 * This tab's one pending scheduled refresh. Every path that schedules (login, a refresh, the
 * retry after a failure) replaces it, so a single timer is ever pending and logout cancels it.
 * It used to be one timer per call: the next refresh and the retry were never handed back,
 * outlived logout, and a login without a reload scheduled nothing at all.
 */
let refreshTimer: ReturnType<typeof setTimeout> | null = null

function cancelScheduledRefresh(): void {
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = null
}

/**
 * Storage adapter.
 * On the server, use a no-op storage to satisfy zustand persist typings (and avoid SSR crashes).
 * SECURITY: We only persist non-sensitive identity fields (user profile, roles, expiry timestamps).
 * The raw access token and refresh token are intentionally excluded from persisted storage.
 * The refresh token lives exclusively in an httpOnly, Secure, SameSite=Strict cookie set by the
 * /auth/api/v1/auth/login and /auth/api/v1/auth/refresh endpoints.
 * The access token is kept only in this in-memory Zustand store (lost on page reload, re-obtained
 * via the httpOnly-cookie-based refresh flow through the API refresh endpoint).
 */
const noopStorage = {
  getItem: (_name: string) => null,
  setItem: (_name: string, _value: string) => { },
  removeItem: (_name: string) => { },
}

/**
 * A session has started or renewed: send the events an ended one could not (FE-17,
 * `flushQueuedProductEvents`). The demo sandbox never reaches the network.
 */
function sendWhatEndedSessionsLeft(accessToken: string, userId: string | undefined): void {
  if (isDemoSession()) return
  flushQueuedProductEvents(accessToken, userId)
}

const storage = createJSONStorage<Partial<AuthState>>(() => {
  if (typeof window === "undefined") return noopStorage
  try {
    sessionStorage.getItem("test")
    return sessionStorage
  } catch {
    console.warn("sessionStorage is not available, using memory storage")
    return noopStorage
  }
})

function accessSchedule(decoded: ReturnType<typeof decodeJwt>, refreshed: boolean) {
  const expires = Number(decoded?.exp) * 1000
  if (!expires || !Number.isFinite(new Date(expires).getTime())) {
    return { accessTokenExpiresAt: undefined, automaticRefreshAt: undefined }
  }
  const now = Date.now()
  // Use the issue time on login. A refresh starts a new wait even if the
  // issuer omits iat or returns a token with an unexpectedly short lifetime.
  const issued = refreshed ? now : Math.min(now, Number(decoded?.iat) * 1000)
  let automaticRefreshAt = expires - REFRESH_LEAD_MS
  if (refreshed && expires - now < 1000) {
    // An unusable response must not rotate the cookie in a zero-delay loop.
    automaticRefreshAt = now + REFRESH_RETRY_MS
  } else if (Number.isFinite(issued)) {
    automaticRefreshAt = Math.max(automaticRefreshAt, issued + (expires - issued) / 2)
  }
  return { accessTokenExpiresAt: new Date(expires).toISOString(), automaticRefreshAt }
}

function resolveUser(payload: AuthPayload, decoded: ReturnType<typeof decodeJwt>, previous?: AuthUser): AuthUser | undefined {
  const subject = typeof decoded?.sub === "string" ? decoded.sub : undefined
  const userId = payload.userId || subject || previous?.userId
  if (!userId) return undefined
  const prior = previous?.userId === userId ? previous : undefined
  const claims = subject && subject !== userId ? null : decoded
  return {
    userId,
    email: payload.email ?? (typeof claims?.email === "string" ? claims.email : prior?.email ?? ""),
    firstName: payload.firstName ?? (typeof claims?.firstName === "string" ? claims.firstName : prior?.firstName ?? ""),
    lastName: payload.lastName ?? (typeof claims?.lastName === "string" ? claims.lastName : prior?.lastName ?? ""),
    // The locally edited avatar can be more recent than the JWT.
    profilePictureUrl: payload.profilePictureUrl !== undefined ? payload.profilePictureUrl : prior?.profilePictureUrl,
  }
}

/**
 * Zustand auth store with sessionStorage persistence
 */
export const useAuthStore = create(
  persist<AuthState, [], [], Partial<AuthState>>(
    (set, get) => ({
      user: undefined,
      // accessToken is in-memory only — not persisted to sessionStorage
      accessToken: undefined,
      accessTokenExpiresAt: undefined,
      refreshTokenExpiresAt: undefined,
      roles: [],
      emailVerified: undefined,
      isAuthenticated: false,
      hasHydrated: false,
      hasRestoredSession: false,

      /**
       * Set authentication state from API payload
       */
      setAuth: (payload) => {
        advanceSessionEpoch()
        set((state) => {
          const decoded = decodeJwt(payload.accessToken)
          const roles = getJwtRoles(decoded)
          const emailVerified = getJwtEmailVerified(decoded)

          return {
            user: resolveUser(payload, decoded, state.user),
            // SECURITY: accessToken kept in-memory only; never written to sessionStorage
            accessToken: payload.accessToken,
            // refreshToken is deliberately omitted here — it lives in an httpOnly cookie
            ...accessSchedule(decoded, false),
            refreshTokenExpiresAt:
              payload.refreshTokenExpiresAt instanceof Date
                ? payload.refreshTokenExpiresAt.toISOString()
                : payload.refreshTokenExpiresAt,
            roles,
            emailVerified,
            isAuthenticated: true,
            hasRestoredSession: true,
            restoreRetryAt: undefined,
          }
        })
        get().scheduleTokenRefresh()
        sendWhatEndedSessionsLeft(payload.accessToken, get().user?.userId)
      },

      /**
       * Apply refreshed token payload.
       * SECURITY: Only the in-memory accessToken is updated here.
       * The new refreshToken is set as an httpOnly cookie by the backend on the /refresh response;
       * we do not receive or store it in JavaScript.
       */
      applyRefresh: (payload) => {
        const decoded = decodeJwt(payload.accessToken)
        const previous = get().user
        const user = resolveUser(payload, decoded, previous)
        // A different tab may have replaced the shared refresh cookie.
        const switched = Boolean(previous && previous.userId !== user?.userId)
        if (switched) advanceSessionEpoch()
        set((state) => {
          const roles = getJwtRoles(decoded)
          const emailVerified = getJwtEmailVerified(decoded)

          return {
            accessToken: payload.accessToken,
            // refreshToken intentionally omitted — lives in httpOnly cookie
            ...accessSchedule(decoded, true),
            refreshTokenExpiresAt: payload.expiresAt ?? (switched ? undefined : state.refreshTokenExpiresAt),
            roles: roles.length || switched ? roles : state.roles,
            emailVerified: emailVerified ?? (switched ? undefined : state.emailVerified),
            user,
            isAuthenticated: true,
            hasRestoredSession: switched || state.hasRestoredSession,
            restoreRetryAt: undefined,
          }
        })
        get().scheduleTokenRefresh()
        sendWhatEndedSessionsLeft(payload.accessToken, get().user?.userId)
      },

      updateUser: (patch) =>
        set((state) => {
          if (!state.user) return {}
          return { user: { ...state.user, ...patch } }
        }),

      /**
       * Clear all authentication state.
       * SECURITY: Also clears the httpOnly refresh-token cookie via the logout proxy route.
       * The cookie itself cannot be cleared from JS — the backend must expire it (Set-Cookie: Max-Age=0).
       * When `silent` is omitted (or false) this also broadcasts a logout message
       * across tabs so other open tabs drop their in-memory access token immediately.
       */
      clearAuth: (silent?: boolean) => {
        advanceSessionEpoch()
        cancelScheduledRefresh()
        set({
          user: undefined,
          accessToken: undefined,
          accessTokenExpiresAt: undefined,
          automaticRefreshAt: undefined,
          refreshTokenExpiresAt: undefined,
          roles: [],
          emailVerified: undefined,
          isAuthenticated: false,
          hasRestoredSession: true,
          restoreRetryAt: undefined,
        })
        if (!silent) {
          broadcastLogout()
        }
      },

      /**
       * Check if current access token is still valid
       */
      isTokenValid: () => {
        const state = get()
        if (!state.isAuthenticated || !state.accessToken) return false
        if (!state.accessTokenExpiresAt) return true
        const expiresAt = new Date(state.accessTokenExpiresAt)
        if (expiresAt > new Date()) return true
        // Allow session if refresh token cookie is still within its known expiry window
        return state.isRefreshTokenValid()
      },

      /**
       * Check if the refresh token (httpOnly cookie) is likely still valid.
       * We cannot read the httpOnly cookie from JS — we rely on the persisted
       * refreshTokenExpiresAt timestamp set when the token was last issued.
       */
      isRefreshTokenValid: () => {
        const state = get()
        if (!state.refreshTokenExpiresAt) return false
        const expiresAt = new Date(state.refreshTokenExpiresAt)
        return expiresAt > new Date()
      },

      /**
       * Restore session on app start.
       * - If access token is missing (e.g. after page reload), attempt a silent refresh via
       *   the httpOnly refresh-token cookie (the cookie is sent automatically by the browser).
       * - If access token is still valid, optionally validate with server.
       */
      restoreSession: async () => {
        const epoch = sessionEpoch()
        const state = get()

        const accessValid = state.accessToken &&
          (!state.accessTokenExpiresAt || new Date(state.accessTokenExpiresAt) > new Date())

        if (accessValid && state.accessToken) {
          try {
            const validation = await validateAccessToken(state.accessToken)
            if (epoch !== sessionEpoch()) return
            if (!validation?.isValid) {
              get().clearAuth()
            } else if (validation?.roles?.length) {
              set({ roles: validation.roles as string[] })
            }
            if (validation?.isValid) {
              trackProductEvent(PRODUCT_EVENTS.sessionRestored, { method: "validate" }, state.accessToken)
            }
          } catch {
            if (epoch !== sessionEpoch()) return
            // Keep session if validation fails (network); user will be challenged on API calls
            trackProductEvent(PRODUCT_EVENTS.sessionRestored, { method: "validate_unavailable" }, state.accessToken)
          }
          if (epoch === sessionEpoch()) set({ hasRestoredSession: true })
          return
        }

        // Always attempt silent refresh — the httpOnly cookie is sent automatically via withCredentials.
        // Do NOT gate on isRefreshTokenValid(): sessionStorage is cleared on browser restart,
        // but a persistent refresh_token cookie may still be valid. Let the server decide.
        try {
          const refreshed = await refreshAccessToken()
          if (epoch !== sessionEpoch()) return
          get().applyRefresh(refreshed)
          if (epoch !== sessionEpoch()) return
          trackProductEvent(PRODUCT_EVENTS.sessionRestored, { method: "refresh" }, refreshed.accessToken)
        } catch (error) {
          if (epoch !== sessionEpoch()) return
          // Temporary failures must not broadcast logout. On cold start there is
          // no access token, so keep the guard closed and allow a later retry.
          const status = getResponseStatus(error)
          if (canRetryRefresh(error)) {
            if (!state.isAuthenticated) set({ restoreRetryAt: Date.now() + getAuthRetryAfterMs(error) })
            const surface = status === 429 ? "restore_session_rate_limited" : "restore_session"
            queueProductEvent(PRODUCT_EVENTS.tokenRefreshFailed, { surface }, state.user?.userId)
          } else {
            queueProductEvent(PRODUCT_EVENTS.tokenRefreshFailed, { surface: "restore_session" }, state.user?.userId)
            // An outage during cold startup says nothing about a session in another tab.
            // Close this tab's guard without replaying a possibly rotated refresh cookie.
            const outage = isServerUnavailableError(error) || (status !== undefined && status >= 500 && status < 600)
            get().clearAuth(!state.isAuthenticated && outage)
          }
        } finally {
          if (epoch === sessionEpoch()) set({ hasRestoredSession: true })
        }
      },

      /**
       * Schedule automatic token refresh.
       * SECURITY: No refresh token string is passed — the httpOnly cookie is sent automatically.
       */
      scheduleTokenRefresh: () => {
        cancelScheduledRefresh()
        const epoch = sessionEpoch()
        const state = get()
        // The sandbox's session is seeded locally and has no refresh cookie to renew.
        if (!state.accessTokenExpiresAt || isDemoSession()) return undefined

        const due = state.automaticRefreshAt ?? Date.parse(state.accessTokenExpiresAt) - REFRESH_LEAD_MS
        if (!Number.isFinite(due)) return undefined
        const refreshInMs = Math.max(0, Math.ceil(due - Date.now()))

        const timer = setTimeout(async () => {
          if (epoch !== sessionEpoch()) return
          if (refreshTimer === timer) refreshTimer = null
          // Larger setTimeout delays wrap to an immediate callback in browsers.
          if (refreshInMs > MAX_TIMEOUT_MS) {
            get().scheduleTokenRefresh()
            return
          }
          try {
            // No token argument — backend reads httpOnly cookie. applyRefresh schedules the next one.
            const refreshed = await refreshAccessToken()
            if (epoch !== sessionEpoch()) return
            get().applyRefresh(refreshed)
          } catch {
            if (epoch !== sessionEpoch()) return
            console.warn("Auto-refresh failed")
            trackProductEvent(PRODUCT_EVENTS.tokenRefreshFailed, { surface: "scheduled_refresh" }, get().accessToken)
            // Retry later — unless the session ended meanwhile or something else (a request's own
            // refresh) already scheduled the next one.
            if (!get().isAuthenticated || refreshTimer) return
            refreshTimer = setTimeout(() => {
              refreshTimer = null
              get().scheduleTokenRefresh()
            }, REFRESH_RETRY_MS)
          }
        }, Math.min(refreshInMs, MAX_TIMEOUT_MS))
        refreshTimer = timer

        // Stops this tab's scheduled refreshing, whichever timer is pending by then.
        return cancelScheduledRefresh
      },
    }),
    {
      name: STORAGE_KEY,
      storage,
      // SECURITY: Only non-sensitive identity metadata is persisted to sessionStorage.
      // Raw JWT strings (accessToken, refreshToken) are intentionally excluded.
      // - accessToken: kept in memory only; lost on page reload (re-obtained via silent refresh)
      // - refreshToken: stored exclusively in httpOnly cookie; JS cannot read it
      // - isAuthenticated: intentionally NOT persisted — on rehydration the access token is
      //   gone from memory, so persisting true would create a false-positive authenticated state
      //   before restoreSession() completes its silent refresh.
      partialize: (state) => ({
        user: state.user,
        accessTokenExpiresAt: state.accessTokenExpiresAt,
        refreshTokenExpiresAt: state.refreshTokenExpiresAt,
        roles: state.roles,
        emailVerified: state.emailVerified,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.hasHydrated = true
          // SECURITY: on rehydrate the access token is gone from memory (it was never
          // persisted). Explicitly pin isAuthenticated=false until restoreSession()
          // either re-issues a token from the httpOnly refresh cookie or fails and
          // calls clearAuth(). This prevents a brief render window where guarded
          // pages see isAuthenticated=true but state.accessToken is undefined.
          if (!state.accessToken) {
            state.isAuthenticated = false
          }
        }
      },
    }
  )
)
