# Planora Frontend

How the Next.js client handles sessions, data, keyboard input and rendering.
Two examples connect implementation choices to repeatable checks —
[keeping a draft through a failed restore](#two-tabs-one-draft) and
[responding to a search before every dependency is ready](#search-timing).

For every visual value — colour, type, space, motion, elevation — see
[`design-system.md`](design-system.md). This page covers the architecture around it.

| Area | Implementation |
|---|---|
| Framework | Next.js 16 App Router (exact version in the lockfile) |
| React | React / React DOM 19 |
| Language | TypeScript 5.9, `strict`, `@/*` → `src/*` |
| Styling | Tailwind 3.4, semantic scales derived from `lib/design-tokens.ts` |
| Motion | framer-motion 11 |
| Primitives | Radix Slot, Dropdown Menu and Popover; custom modal/focus-management components |
| State | Zustand 5 |
| Realtime | SignalR over the gateway |
| Tests | Vitest and Testing Library for the client, Playwright for browser scenarios |

See [declared ranges](../frontend/package.json) and the [resolved graph](../frontend/package-lock.json).
Use `npm ci` in an isolated checkout to reproduce the locked versions.

---

<!-- contents:start -->
## Contents

- [1. Directory map](#1-directory-map)
- [2. Rendering model](#2-rendering-model)
- [3. Authentication and the invariants](#3-authentication-and-the-invariants)
- [4. Data access](#4-data-access)
- [5. State](#5-state)
- [6. Realtime](#6-realtime)
- [6b. Short route aliases](#6b-short-route-aliases)
- [7. The keyboard](#7-the-keyboard)
- [8. Component conventions](#8-component-conventions)
- [9. Testing](#9-testing)
- [10. Performance](#10-performance)
- [11. Local development](#11-local-development)
- [12. The checklist before a frontend commit](#12-the-checklist-before-a-frontend-commit)
- [13. Personal reports, focus and chats](#13-personal-reports-focus-and-chats)
- [See also](#see-also)
<!-- contents:end -->

## 1. Directory map

```text
frontend/src/
  app/              route segments; one folder per URL
    layout.tsx      root: fonts, providers, force-dynamic; framework applies the nonce
    globals.css     the focus indicator, utilities, --pl-* variables
  components/
    ui/             the primitives. No product knowledge lives here
    todos/          the task domain: cards, the editor, the branch feed
    layout/         navbar, shells
    notifications/  the bell and its dropdown
    backgrounds/    the WebGL gradient and its static fallback
  hooks/            cross-cutting behaviour (focus trap, scroll lock, autosave, task actions)
  lib/              shared API/auth/configuration, formatting, tokens, geometry and realtime support
  store/            zustand stores (auth, notifications, toast)
  types/            DTO shapes shared with the backend
  utils/            pure helpers
  test/             mirrors the tree above; `test/quality/` holds contract tests
```

Most `lib/` utilities are non-React; `lib/realtime/hooks.ts` contains React lifecycle hooks.

The rule that keeps this honest: **`components/ui/` knows nothing about tasks.** A
primitive that imports a `Todo` type has stopped being a primitive.

---

### Brand assets and metadata

`components/ui/wordmark.tsx` renders the shared private-ring geometry from `lib/brand-mark.ts`.
It is already used by the application navbar, landing navbar/footer and auth frame; keep those
callers on `Wordmark`. The root layout advertises the adaptive `/favicon.svg`, a 32px PNG fallback,
the 180px Apple touch icon and `/manifest.webmanifest`. `app/manifest.ts` references the same 192px
and 512px paper-tile PNGs, including a maskable entry; it adds installation metadata, not offline
support or a service worker. `/favicon.ico` retains its existing rewrite to the SVG.

`npm run brand:generate` (Node 22.18+) regenerates the public SVG/PNGs and `docs/assets/logo.svg`
from that geometry and `design-tokens.ts`. It uses the Sharp version bundled with Next.js; no new
runtime package or remote font is needed. `npm run brand:check` verifies the generated files.
SVG uses the normalized arc lengths from `Wordmark`; PNG export converts those lengths to the
same physical circumference because raster SVG readers do not consistently support `pathLength`.
See the [product mark contract](design-system.md#product-mark) for geometry and colour rules.

## 2. Rendering model

The whole App Router is `force-dynamic`, declared once in `app/layout.tsx` and
cascading to every route. This is deliberate and documented in
[`DECISIONS/0006-force-dynamic-and-csp-nonce.md`](DECISIONS/0006-force-dynamic-and-csp-nonce.md):
`proxy.ts` mints a per-request CSP nonce. Reusing cached HTML with a fresh
response policy would leave its script nonces mismatched; caching the policy and
HTML together would reuse a nonce across requests. The current design avoids
both by rendering dynamically.

[`slo.md`](slo.md) defines performance targets; it is not evidence that every
current route meets them. Re-measure TTFB against a running production build.

Two consequences that bite:

- Client Components can contribute server-rendered HTML and are then hydrated in the
  browser; Server Components do not all execute again in the browser. Browser-only
  values belong in effects or an explicit client-only boundary. `Date.now()`,
  `Math.random()`, `window`, locale and timezone differences can produce mismatches.
- **`toLocaleDateString()` with no locale is a bug here.** It resolves to the host's
  locale, which is the container's on the server and the visitor's in the browser. All
  shared date-formatting helpers in `lib/datetime.ts` pin `en-US`. They do not pin
  the timezone; an instant near midnight can still format differently on server and
  client. Date pickers and completion windows intentionally use browser-local dates.
- **A task's dates are calendar days, not instants** (`lib/calendar-date.ts`). The editor
  stores a due day, an interval start or an expected day as its midnight UTC, so its UTC date
  is the day the person picked. Read it with `calendarDayOf` and write it with `formatDay`
  (which formats in UTC); compare it with `localDay()`, the viewer's own day. Read in local
  time the stored instant fell on the evening before west of UTC: cards showed the wrong day
  and called tasks overdue a day early. Real timestamps (created, completed, last login) keep
  the local formatting of `lib/datetime.ts`. The server answers urgency by the same rule: the
  client sends its time zone in `X-Time-Zone`, and the Todo API's `isVisuallyUrgent` and urgent
  band use the viewer's day, so the card's red frame, the sort's urgent band and a priority key's
  instant repaint (`priorityFields`) agree with what the server returns.

The route layouts own metadata and shared framing. Interactive route pages, controls,
hooks and stores form explicit client boundaries. Do not infer the rendering model
from a stale count of `"use client"` directives.

### Route ownership

| URL | Responsibility |
|---|---|
| `/` | Public landing page, interactive product explanations and anonymous in-memory sandbox |
| `/auth/login`, `/auth/register` | Credential forms; successful sign-in/registration navigates to `/dashboard` |
| `/auth/forgot-password`, `/auth/forgot-password/sent` | Reset-link request, masked address and resend cooldown |
| `/auth/reset-password`, `/auth/verify-email` | Token-driven recovery and verification |
| `/dashboard` | Active-task overview, statistics and the New task panel |
| `/insights` | Personal task totals and the tasks behind each day, week or due-date bucket |
| `/focus` | Private session timer, recorded time and weekly plan |
| `/chats`, `/chats?friendId=…` | Friends, unread counts, direct messages and reply threads |
| `/connect` | One-time friend code creation, revocation and scan confirmation. The page consumes the fragment in memory before rendering the authenticated shell. |
| `/tasks` | Active feed, category filters, completed preview, keyboard selection and editor |
| `/tasks/completed` | Paginated archive with local-day completion-window filters |
| `/categories` | Category creation, edit/autosave and deletion |
| `/profile` | Identity, friends, account security, sessions, history and role-gated administration |
| `/branch/[id]` | Standalone instance of the same task editor/branch used in the modal |

The `(app)` route group changes layout ownership, not the URL. `AppShell` keeps
the navbar mounted across these routes and places guarded content inside `main#main`.
`AuthGuard` waits for hydration and session restoration before rendering that content.
The phone menu and notification bell stay disabled until the navbar has hydrated.
Both can open while session restoration runs. An open bell loads the list when
the user is verified. Profile and sign-out actions also wait for verification.

The dashboard waits for a successful active-task read before displaying a zero
in the active list or automatically opening the first task panel. The personal
summary loads independently. On the profile page, the email
verification status and security score each need their own data. A confirmed
address change still offers a verification retry if reloading the profile fails.

---

## 3. Authentication and the invariants

Rules from [`INVARIANTS.md`](INVARIANTS.md) constrain the frontend directly, and
none may be relaxed for convenience:

| Invariant | What it means here |
|---|---|
| `INV-AUTH-1` | The access token lives **in memory only**. `store/auth.ts` explicitly excludes it from the persisted slice |
| `INV-AUTH-2` | The refresh token is an httpOnly cookie. The frontend never reads it and cannot |
| `INV-AUTH-3` | The shared API client attempts to attach `X-CSRF-Token` on POST/PUT/PATCH/DELETE; `auth-public.ts` requires successful token preparation. Server enforcement is service-specific; see `auth-security.md` |
| `INV-AZ-3` | Redaction is **server-side**. The client never receives a field it is not allowed to see, so hiding something in the UI is never the security boundary |

Identity is derived from the token's claims by `store/auth.ts` decoding it with
`lib/jwt.ts` — the client only *decodes*, never verifies. Verification is the gateway's
job. This is also why the audit harness can reach an authenticated state by stubbing a
single refresh response.

Login and registration share one dashboard redirect per mounted form.
Submitting successfully adds the dashboard to browser history. Restoring
an existing session on either form replaces the current entry. The state
change caused by a successful submit cannot start a second navigation.

`SecurityInitializer` listens for cross-tab logout, restores the session after
Zustand hydration and enriches a missing avatar. It prefetches CSRF immediately
unless an earlier response requires waiting. In that case the restore request
will get a missing CSRF cookie after the deadline. A 429 from prefetch can
also set the deadline before restoration starts. Restoration always
tries the httpOnly-cookie refresh when no valid access token is available; it does
not treat missing sessionStorage metadata as proof that the cookie is absent.
The store persists only `user`, token expiry metadata, `roles` and `emailVerified`
under the per-tab sessionStorage key `planora-auth`. Neither authentication flags
nor token strings are part of the persisted slice.

The persistence adapter uses no-op storage during SSR and when sessionStorage access
throws. In that fallback, Zustand still holds current identity in memory, but metadata
is not persisted; cookie-based restoration remains the reload path.

`lib/auth-broadcast.ts` uses `BroadcastChannel` for best-effort logout notification
to other tabs. `clearAuth()` clears local state and broadcasts; it does not itself
revoke a server session or expire the cookie. The navbar calls the logout endpoint
first. It coalesces pending requests within one session and clears that session
even on failure, with a warning when the server could not confirm sign-out.
A later login invalidates the old request and its local effects, including the
redirect and broadcast, even when both logins belong to the same account.

`scheduleTokenRefresh()` keeps one timer per tab: it plans a refresh five minutes
before the access-token expiry, and `setAuth` (a login) and `applyRefresh` (any
refresh) re-arm it, so a login without a reload is covered as well. A failed
scheduled refresh is retried after five minutes; `clearAuth()` cancels the timer and
any pending retry, and the landing sandbox's seeded session schedules nothing.
Foreground API requests also have a separate 401-triggered refresh path. Every
refresh — scheduled, restore or 401 — runs single-flight inside the tab and under the
origin-wide Web Lock `planora:auth-refresh` (`lib/auth-public.ts`), so the tabs of one
browser refresh one after another; where Web Locks are unavailable (an insecure origin
such as a LAN IP over plain http) it runs directly.

Each explicit login or logout starts a new in-memory session lifetime, including
a second login with the same user ID. An ordinary token renewal keeps that lifetime.
If the shared refresh cookie returns a different user, the store starts a new
lifetime and drops the previous user's profile, roles and verification metadata.
The interceptor never replays the old request with the new user's token.

`lib/session-epoch.ts` exposes a counter and an abort signal for this boundary.
Refresh callers check ownership after asynchronous work. Pending rate-limit waits
end on a session change, and a new session cannot join an old refresh promise.
These checks protect client state. They cannot undo a write already accepted by
the server.

### Two tabs, one draft

A new tab has a refresh cookie but no in-memory token. If its refresh request
loses the connection, signing out every tab could discard a draft in a working
session. Retrying blindly could reuse a cookie the server already rotated.

The [auth store](../frontend/src/store/auth.ts) closes the new tab's guard on
a transport failure or ordinary `503` without broadcasting logout. A `401`
or an empty `204` ends the session across tabs. Rate limiting and an explicit
`REFRESH_UNAVAILABLE` have their own retry rules in the
[store tests](../frontend/src/test/store/auth.test.ts).

The [two-tab browser check](../tools/ui-audit/session-isolation.mjs) enters
a draft first, then intercepts refresh in the second tab. All four cases
require a single attempt and block the protected screen in the new tab.
For an outage, the check also types another character into the original draft.
For a rejected or absent session, it checks that both tabs return to sign-in.

On 28 December 2026 the local Chromium check passed two of four cases before
the change. The frontend at `76ea9e5b` passed four of four in Chromium
Headless Shell and four of four in Chrome. These runs used controlled
responses. They test browser behaviour, not live token rotation. See the
[local commands and prerequisites](../tools/ui-audit/README.md).

---

## 4. Data access

`lib/api.ts` owns the shared Axios instance and named task/comment wrappers.
Pages and hooks also call that instance directly for auth, categories, friends and
task lists. The instance has a 10-second timeout and `withCredentials: true`.
Rules and current behavior:

- Use the shared instance so Authorization, trace context and CSRF handling remain
  consistent. Axios is also imported for cancellation/error predicates.
- Response bodies include bare DTOs as well as `value` and `data` wrappers.
  `parseApiResponse` unwraps those shapes; it does not validate a DTO or throw just
  because an envelope contains `success: false`. HTTP failures reject through Axios.
- `getApiErrorMessage` returns the first available server `message`, nested error,
  `detail`, `title` or exception message. It does **not** sanitize or redact that text.
  Auth forms use the status/code-based mappings in `lib/errors.ts`; other call sites
  may show returned server text. Prefer controlled user copy and an opaque reference
  id when adding error surfaces; `StatusPanel` supports `referenceId`.
- `lib/errors.ts` holds the predicates that classify a failure (`isAuthorAlreadyCompletedError`
  and friends) and the copy for refusals a user cannot act their way out of.
- `getApiBaseUrl()` validates `NEXT_PUBLIC_API_URL`, then the legacy
  `NEXT_PUBLIC_API_GATEWAY_URL`. A local/LAN browser can retarget a local gateway to
  the browser's host on port 5132. A public browser host paired with a configured local
  gateway uses the frontend origin; `NEXT_PUBLIC_API_SAME_ORIGIN=1` explicitly selects
  this proxy path in the browser. Server-side calls still use the configured gateway.

The interceptor attaches a W3C `traceparent` and the viewer's IANA time zone in `X-Time-Zone`
(`viewerTimeZone()` in `lib/calendar-date.ts`; a value already on the request wins), so the Todo
API judges "due today" by the viewer's day. A foreground 401 may share one
refresh request and retry once, preserving the trace id with a new span id.
Auth/login/register/logout/refresh/password-reset failures remain with their forms.
Best-effort calls marked `suppressErrorLog` do not drive the global 401-refresh flow.
A refresh 429 preserves the session. The client reads `Retry-After` in seconds or
as an HTTP date, then the gateway's numeric `retryAfter` on 429. The delay is
bounded to 1–300 seconds with a 60-second fallback. A 503 is retryable only with
`REFRESH_UNAVAILABLE`, which defaults to five seconds. The client retries once.

If the retry is also rate-limited or explicitly unavailable, the next caller
checks the new deadline after acquiring the refresh lock and before preparing
CSRF. Tabs share only a millisecond timestamp in `localStorage` under
`planora:auth-refresh-until`. The client discards expired or invalid values,
including deadlines over five minutes ahead. Without storage the deadline
applies within the tab. A new session lifetime resets the delay and cancels
the previous session's wait.

A cold tab that loses the connection or receives a 5xx without the explicit
retry signal returns to sign-in. It sends no second refresh and leaves drafts
in signed-in tabs intact. A rejected or missing refresh cookie (401 or 204)
still signs out the other tabs.

Only a CSRF rejection — a 403 carrying
the middleware's `CSRF_VALIDATION_FAILED` code (`isCsrfRejection` in `lib/csrf.ts`) — clears
the readable CSRF cookie and gets one retry, on a mutating request or in the public auth
client's refresh; any other 403 (a denied action, a locked account on sign-in) surfaces at once,
so a mutation or a password is never sent twice.

### Task actions

`hooks/use-task-actions.ts` handles task mutations on Dashboard, Tasks, the
archive, the branch page and the landing console. Each surface supplies an
`apply` callback that merges the server response into its own view. It runs
before the success notice so the notice never describes a list that has not changed yet. Whatever
`apply` throws is the action's failure. An action takes the task as the page holds it now and
does nothing when that is `undefined` — a card removed while its handler was on its way — so pages
pass their lookup straight in instead of guarding it. Where pages have always behaved
differently — the archive only reopens, the branch page reads a non-owner's own mark — the page
says so in options it passes to the hook (`completion`, `work`, `log`, `describe`), and
`docs/features.md` § Task actions on every page lists each one. The returned actions never change identity and read the latest options through a
ref, so a memoized `TodoCard` holding an old handler still acts for today's viewer. A new page that
acts on tasks uses this hook rather than calling `lib/api.ts` for these actions itself, and names
friends' tasks with `hooks/use-author-names.ts`. Whether an id is the viewer's is always
`sameUserId` (case-insensitive), never `===`.

### The error-state contract

The preferred contract is a stable loading footprint, a retryable error and an
actionable empty state. Skeletons cover loading; `StatusPanel` covers many empty/error
panels. This is not universal: the branch page uses its own loading/not-found markup,
while optional enrichment and some background polls retain old data or fail silently.

### Logging a failure

Never pass a caught error to `console.*` as it is: an Axios error carries its request
config — the `Authorization` bearer token, the CSRF header and the body. Log
`describeError(error)` (`lib/errors.ts`) instead. It keeps an Axios error's status, method,
URL and code, keeps an `Error`'s name, message and stack, reduces anything else to text, and
redacts `access_token=` values and `Bearer` tokens in whatever text it keeps. `lib/api.ts`
logs HTTP failures the same way (`logApiHttpError`: status, method, URL).

### Reporting a failure

What the console sees, the service logs see too (`lib/client-errors.ts`). `ClientErrorReporter`,
mounted once in the root layout, reports uncaught errors and unhandled rejections; `CrashScene`
(every route and segment error screen, with the digest it shows) and the root `ErrorBoundary`
report the crashes they catch. A report is `describeError`'s name, message and stack, a failed
request's method, path and status, the digest, and the page's path without its query, sent to
`POST /auth/api/v1/client-errors` (`docs/API.md`). The reporter replaces UUIDs with
`{id}`, groups task pages under `/branch/{id}` and redacts chat and statistics context
headers in diagnostic text. The `keepalive` request omits the bearer token and referrer,
allows cookies for CSRF and carries a fresh `traceparent`. The client sends each failure once
and limits reports to ten per page load.
"Script error." from another origin and the ResizeObserver loop notice are ignored; the demo
sandbox sends nothing, and a report that cannot be sent is dropped silently.

### Checking what the API sends

TypeScript types on `api.get<T>` are assertions, not checks: a field the server renamed or dropped
used to arrive as `undefined` and show up only as a broken screen. The bodies of the most-read GETs
— the task list and a task, the current user, the friend list, the categories — are checked when
they arrive against zod schemas that mirror the server's DTOs field for field
(`lib/api-contract.ts`, run by the response interceptor in `lib/api.ts`). The schemas load with the
first GET answer, not with the page, so the check adds nothing to a route's first-load JS; until they
arrive a check waits for them. A difference is reported
to the service logs as a `contract` report naming the endpoint and the drifted fields — paths and
type names, never values, with list indices folded (`items.*.priority`) — and the response is handed
on unchanged: the check never fails a request or changes what a screen receives. It costs about
1 ms for a page of 100 tasks. `test/quality/api-contract.contract.test.ts` fails when a schema and its
C# DTO disagree on a field, its kind or its nullability, and the schemas' `satisfies` checks fail
type-checking when they stop matching the types the screens use. Unknown extra fields pass, so the
server can add a field before the client reads it.

Validation in the app — these schemas and the forms (`lib/password-policy.ts`, the auth pages, the
profile name) — uses zod 4 through `zod/mini`, whose checks are plain functions and tree-shake. The
full `zod` costs about 17 KB gzip more on each form page, and about 30 KB on every route when it sat
in the API client. Each check carries its own message, so nothing on screen depends on zod's default
wording, and `test/quality/api-contract.contract.test.ts` fails when app code imports the full
`zod` or `lib/api.ts` imports the schemas eagerly.

---

## 5. State

| Store | Holds | Persisted |
|---|---|---|
| `store/auth.ts` | User identity, in-memory access token, expiry, roles and lifecycle flags | Only user, expiry metadata, roles and email-verification state |
| `store/notifications.ts` | Unread counts, the notification list | No |
| `store/toast.ts` | The transient message queue | No |

Task lists and open forms mostly use component state. There is no query-cache
framework. `use-categories.ts` keeps the viewer's category list in memory per account,
read once when the session is restored, shared by every screen and dropped on sign-out
(see `docs/features.md` § Categories). The 60-second lifetime starts with a successful
full read. A confirmed edit updates the visible selection and keeps the original
timestamp. If a stale refresh fails offline, opening New task again retries the read
without discarding the draft. A duplicate confirmation leaves that request running.

`use-friends.ts` shares a 60-second cache and in-flight read within the current viewer.
It pages at 100 entries, bounded to 50 pages. A viewer change hides the old list immediately;
responses from an old viewer or an invalidated generation are discarded before caching or
paging further. `invalidateFriends()` is called after relevant profile mutations. Category-filter preferences in `localStorage` are separately
keyed by user id. Lightweight warning preferences use `planora:pref:*`.

In the task editor and the branch page, the selected category ID belongs to
the viewer. Until the catalog is ready, the editor can use the task's saved
label for that same ID. A matching catalog entry takes precedence, including
when its ID differs only by letter case. A selected ID without a label shows
a loading or unavailable state. The author's labelled hint appears only on
someone else's task when the viewer has no category. Reading or refreshing
the catalog does not write a viewer preference.

The category editor fetches its own open and completed task pages. A deletion
or potential loss of access invalidates the displayed pair, including a late
response that would report an outdated count. On reconnect after missed events,
both pages are read again. Search and category details use the same batching
and spacing rules for audience changes. Each keeps its own request lifetime.
The category form keeps the draft. If focus was in the outgoing list it moves
to the Tasks heading, leaving a focused editor control undisturbed.

New task keeps its field pickers usable during the opening transition. The
form marks the expanding grid row with `data-popover-reveal`. Keyboard
activation opens a picker immediately. Visibility tracking for its trigger
starts once that row finishes opening or the transition is cancelled.
Escape and outside clicks remain active throughout the transition.

`useFriendAffinity` shares a separate module-level 60-second cache and one in-flight
request across audience maps. `invalidateFriendAffinity()` clears its cached result
and request reference; it does not cancel an ongoing request or update already mounted
hooks. TTL is checked on reads rather than by background polling. With no cached
affinity, a failed read leaves the map ordering friends by name. The cache is scoped to the current viewer; late responses from an old viewer or
invalidated generation cannot populate it or clear a newer in-flight request. Disabled
hooks and hooks belonging to a different viewer expose no cached affinity.

The task dialog reuses the editor body when the portal attaches the focus
trap and the editor's props are unchanged. The editor initializes its local
fields once per task. Refreshing the same task keeps the draft intact.
When a different task replaces it, the outgoing autosave hooks flush pending
edits through their original callbacks. The next task gets its own owner and
viewer baselines. A late note response cannot replace the next draft's description.

Owner field saves and Author's Note writes run in submission order within
an open editor. A note enters the queue immediately. After a note is submitted,
field saves omit the description so an older value cannot replace the note.
Clearing a note still sends an empty string. A rejected write leaves independent
queued changes eligible to run. Pending owner and viewer edits are bound to
the session in which the draft was opened.

When the editor closes with writes in progress, reopening the same task
in that session waits for the earlier queue before sending more changes.
That editor sends changed fields relative to its opening snapshot and
subsequent successful edits. Date bounds and audience settings travel as
groups. Independent tasks and new logins do not wait for the old queue.
This ordering applies within one browser context. A closed branch cannot
start a new comment read on completion of an earlier note save.

The branch feed and task comments use `CommentAuthor` for verified Dot messages.
A server-issued `planora.dot` identity must match the requester and the comment author.
The label includes the requester's name. The ordinary editor is hidden for these posts.
Quotes use the live attribution supplied by Collaboration.

Branch events refresh the conversation immediately. For comment creation,
edits and deletions the editor reuses a successful subtask read less than
nine seconds old while regular polling is active. It refreshes both lists
after a failed or stale read, during a poll pause, on subtask or activity
events and on unknown actions. The nine-second reconciliation interval stays
in place when no message or note is being edited.

The editor reports confirmed open subtask counts to the active card in Tasks
and Dashboard. A room update and a successful create response for the same
child count once. An overlapping list or detail read can still update the
rest of the card, including its visibility. A confirmed count also survives
an earlier parent save that returns after the editor closes and reopens.
A later save uses its own response. These updates add no HTTP requests.

`useAutosave` debounces by 600 ms by default, serializes writes, compares against
the last saved baseline and sends a newer value after the current save succeeds.
It exposes `idle`, `saving`, `saved` and `error`; errors retry on a later edit or
explicit flush. Closing/unmounting attempts a final flush, and so does leaving the page:
closing or reloading the tab never unmounts the editor and the debounce never fires, so on
`pagehide`, or when the tab goes to the background, the pending edit is sent at once. While the page
is hidden, `lib/api.ts` sends writes through axios's fetch adapter with `keepalive` (same headers,
`credentials: "include"`), so the browser finishes them after the page is gone; reads, the demo
sandbox's in-memory adapter and everything once the page is shown again are untouched. This is
best-effort network persistence, not a durable offline queue.

**Guard every async action against re-entry.** Ten places once fired a mutation with no
in-flight guard, including *delete account*, so a second click sent a second request.
`Button`'s `loading` prop blocks the button, announces `aria-busy`, and swaps the label
for a spinner **without changing the button's width**, so the layout around it does not
jump.

---

## 6. Realtime

SignalR, wired through `lib/realtime/`, is loaded on demand: the realtime client imports
`@microsoft/signalr` with `import()` on its first `start()`, which only a signed-in user reaches, so the
landing page, the sign-in screens and the error pages — all of which render the root layout and the
realtime module — no longer download it (13.4 KB gzip per route). The module is fetched once per page;
a failed fetch is retried with the connect backoff below, and a sign-out while it loads builds nothing.
`next/dynamic` is deliberately not used: it would hold the first render. The connection shares one
WebSocket connection to
`/realtime/hubs/notifications`, using `skipNegotiation: true` and an access-token
factory that reads the current in-memory token. There is no long-polling transport
fallback in this client. Initial connection failures use 2/5/10/30-second backoff;
SignalR handles automatic reconnect after a successful connection with its
installed default delays of 0/2/10/30 seconds, then stops retrying. When that closes
the connection, the client's `onclose` handler starts it again on the same 2/5/10/30-second
backoff (a logout ends it). A session change retires the socket and its pending
handshake. Events from a retired connection are ignored. Each mounted branch
subscriber releases only its own registration. A view closed before connection
never joins. Reconnect restores the remaining rooms. The server does not replay what it pushed while the socket was down, so
after a reconnect or a connect that follows a failure the client raises `onResync` (never on
the first connect of a session), and the task feeds read their data again.

| Hook | Purpose |
|---|---|
| `useRealtimeLifecycle()` | Connects and reconnects the hub against auth state |
| `useNotificationsLifecycle()` | Keeps the bell's counts live |
| `useFeedSync(onChange)` | A task list changed somewhere else |
| `useRealtimeResync(onResync)` | The feed may have missed changes: the socket came back, or it has been down another 30 s while the tab is visible and online (not in the sandbox) |
| `useBranchRoom(...)` | Presence and updates inside one task's branch |
| `useTyping(taskId, enabled)` | Ephemeral "is typing" presence |

The standalone branch listens for changes to its parent task as well as messages
in the room. When the audience can change, a viewer's page batches matching
feed events and rechecks access after 250 ms, at most once per three seconds
during a burst. Reconnection refreshes the task too. Deletion or a confirmed
403/404 removes the editor. A transient failure leaves the editor and its
draft in place with a retry action.

Dashboard, Tasks and Completed check access to an open task dialog separately
from list refreshes. An item can still be accessible even if a filter or a
page boundary removes its row. Only a deletion or a confirmed 403/404 closes
the dialog and removes the card. Other tasks keep their queued updates.
A successful access check never overwrites an open draft.

Typing signals are throttled to two seconds, stop after three seconds of idle,
expire after six seconds and are swept every two seconds.

The notification store hydrates on authentication, reconnect, focus and visible-tab return.
The current account and session own the list, unread counts and live subscription.
Changing either drops old responses and removes that session's notification toasts.
An older summary cannot overwrite a live event or a pending read action. The store
coalesces overlapping requests and reconciles the counts once pending actions settle.
Mark all read clears the badges immediately. A nonzero response can include
concurrent deliveries. The store accepts that summary and checks matching late
pushes against the server before adding to the count. The check is bounded by
the number of unread notifications in that response. Summary failures leave
the last known count until reconciliation.

When visibility and focus signal the same return, they share an in-flight
summary request. A request started before the tab lost focus or while it was
in the background may already be stale. On return the client schedules one
fresh read after it settles. A reconnect or live delivery still triggers
reconciliation, and all reads respect the session's 429 deadline.

While the socket is down and the tab is visible, the client polls every
20 seconds. A tick during a pending summary request shares that read.
The next tick still runs on schedule. A second 429 defers further reads
until the server deadline without starting another automatic retry.

The bell deduplicates live IDs and keeps up to 100 items in memory. The latest
page merges concurrent pushes by descending event time, then descending ID,
matching the server cursor even within a millisecond. A late unread event adds
to its type count without moving that type's last event backwards. Browsing
history keeps the current page in place. Read actions are optimistic and
reconcile from a later summary on failure. When the focused Mark all read
button disappears, focus moves to the first list action or back to the bell
if the list is scrolled or empty. Opening a general notification returns
focus to the bell. The dropdown is inert during its exit. OS notifications
require browser permission and a background or unfocused tab. They belong to the
session that received them. On logout, a new login or a change of account, the
tab revokes pending clicks and asks the browser to close those notifications.
A silent token rotation for the same account preserves them. There is no service
worker push subsystem. The open branch merges comments/subtasks every nine seconds
as well as reacting to room signals and short post-action catch-up timers.

When a realtime event arrives while the user is working, **reconcile — do not replace**.
Swapping the list wholesale moves the row under the user's cursor and loses their scroll
position.

---

## 6b. Short route aliases

`/login`, `/signin` → `/auth/login`; `/register`, `/signup` → `/auth/register`;
`/reset-password` → `/auth/reset-password`; `/verify-email` → `/auth/verify-email`.
These are permanent **308 redirects** in `next.config.js`; query parameters are
preserved by the redirect behavior.

They exist because those are the paths people type, bookmark and paste into emails, and
without them every one of those is a hard 404 — the pages live under `/auth/*` and nothing
else in the config mapped to them. 308 rather than 302 because the destination is not going
to move, and 308 preserves the method if anything ever POSTs to one by mistake.

Note the ordering constraint this shares with `rewrites()`: the API proxies are deliberately
scoped to `/auth/api/*` so they never shadow the frontend's own `/auth/*` pages.

## 7. The keyboard

The keyboard is a first-class interface here, not an accessibility obligation. On a
desktop this is where an experienced user lives.

| Key | Does | Where |
|---|---|---|
| `Cmd/Ctrl + K` | Command palette — search tasks, categories, people and shortcuts; `#` `@` `>` narrow the search, `Tab` narrows into a row, a query that matches nothing becomes a task | Anywhere, signed in |
| `?` | The keyboard map itself | Anywhere |
| `C` | New task — open the existing panel and focus its title; physical KeyC works in any layout | Dashboard, Tasks |
| `C` | New category — open the creation dialog with the same typing and overlay guards | Categories |
| `F` | Open the category filter | Tasks |
| `Escape` | Close the topmost layer | Everywhere |
| `J` `K` / `↑` `↓` | Move the cursor | Every list of task cards: dashboard, Tasks, archive, landing console |
| `G` `G` / `Shift + G` | First / last task | Every list of task cards |
| `Enter` | Open the task under the cursor (a hidden card opens itself instead) | Every list of task cards, palette |
| `Space` | Complete or reopen it | Every list of task cards |
| `E` | Edit it, starting in the title | Every list of task cards |
| `1`–`5` | Set the priority of the card under the pointer, or of the cursor's — whichever was aimed last (owner's open cards only) | Any task card; the cursor's on every list |
| `X` | Add it to the selection | Tasks |
| `Shift + J/K` / `Shift + ↑/↓` | Extend the selection | Tasks |
| `Cmd/Ctrl + A` | Select everything visible | Tasks |
| `Delete` / `Backspace` | Delete it, with a five-second undo (the archive asks first) | Every list of task cards |

The dashboard also shows the card keys in place: a glass droplet in the bottom-right corner
opens into the landing console's legend, which lights the row of a key that just did something
(`components/todos/keyboard-hints.tsx`; `docs/features.md` § The dashboard's key dock).

`SHORTCUT_GROUPS` in `components/ui/shortcuts-overlay.tsx` defines the `?` map.
The palette and some control hints also declare shortcut labels locally; they do
not all derive them from that array. When a binding changes, check the handler,
the map, palette labels and this table together. Shared `Kbd`/platform helpers
keep spelling and accessibility consistent, but do not synchronize the bindings.

**The `⌘` vs `Ctrl` spelling is resolved after mount, never during render.** The server
has no `navigator`, so reading the platform in render emits `Ctrl` from the server and
`⌘` from the client and React discards the entire server pass as a hydration mismatch.
`useIsApplePlatform()` defaults to the `Ctrl` spelling and corrects itself in an effect.

Four rules keep this coherent:

1. **A single letter never fires while the user is typing.** Every bare-letter handler
   checks that the event target is not an `input`, a `textarea` or a `contenteditable`,
   and that no modifier is held. Without that, typing "category" into a title field
   opens the composer four times.
2. **Escape peels one layer.** Handlers live on the layer that owns them and listen in
   the bubble phase, so a popover inside a dialog can keep the key by calling
   `stopPropagation()`. Escape closes the date picker, not the dialog under it.
3. **A visible hint is `aria-hidden`, and the shortcut is declared with
   `aria-keyshortcuts`.** A `<kbd>C</kbd>` left in the accessibility tree joins the
   button's name, and "New Category" gets announced as "New Category c".
4. **A destructive key acts on the cursor, never on the selection.** `Delete` removes
   the one task under the cursor. Deleting a gathered selection is a press on the
   selection bar, which states the count first — a keystroke that silently took twelve
   tasks because an `x` scrolled out of view is not one anybody can take back.

The command palette shows the shortcut for every command it lists, so it teaches the
rest of the keyboard rather than replacing it; its footer shows the keys for the row under
the highlight, and `?` shows the whole map, the palette's own keys included.

When the hub reports missed events, an open palette cancels both task reads,
clears the old rows and fetches open and completed tasks again. This keeps
the query and focus in place. If the selected task is gone, Enter waits for
a new selection. A failed page can be retried on its own. A closed palette
only discards any prepared results and waits for the next search.

An update, completion or reopening can also change who may see the task.
If the viewer does not own it, search removes the affected match immediately,
including copies that arrive late. It checks access by reloading both pages
after a 250 ms batching window. During sustained edits these checks start
at least three seconds apart. Unrelated signals and updates to the viewer's
own tasks do not trigger this check. Closing search cancels the pending check.

On desktop, Details joins the Tab order when its content needs scrolling.
Tab and Shift+Tab check the latest height before focus moves, even if the
browser has yet to report a size change for the new selection.

### The list cursor is an id, not an index

`useListNavigation` keys the cursor on the task's id. An index survives nothing the
list does to itself — completing a task removes a row, a filter replaces the array, a
realtime update reorders it — and an index-based cursor then points at a different task
than the one being read. When the active id genuinely disappears the cursor falls back
to the nearest surviving position rather than to nothing; losing your place entirely is
what makes keyboard navigation feel broken.

The cursor is a place plus a visibility (`cursorVisible`). A pointer press anywhere hides it
and leaves the place, so the keyboard resumes from the clicked row; `Tab` into the list and
every navigation key show it. Only `Tab` counts as keyboard focus — it is the one key that
moves DOM focus onto a row — so a dialog opened by a click and closed with `Escape` does not
bring the ring back when focus is returned by script. A hidden cursor is not a target: the row
keys return before any `preventDefault`, and the scroll-into-view effect waits for a shown
cursor so a click never makes the page jump away from the pointer.

The cursor is exposed as `aria-current="true"`, **not** `aria-selected`, and only while it
is shown. Earning
`aria-selected` would mean making rows `role="option"` inside a `role="listbox"`, and an
`option` may not contain focusable descendants — every row here carries a checkbox and a
menu. Claiming listbox semantics anyway would leave a screen reader announcing controls
that, by its own model of the page, cannot exist. Multi-selection is therefore a
`data-selected` attribute for styling, and the fact is spoken by the count on the
selection bar.

The hook is single-instance per page, and that falls out of the design rather than being
configured: the first listener's `preventDefault()` trips the second's
`defaultPrevented` guard. That is correct for a list nested in a list; two independent
lists on one screen would need a scope, and nothing asks for one today.

---

## 8. Component conventions

### Composition

- Primitives in `components/ui/` take `className` last and merge with `cn()`.
- `cn()` is `clsx` + a `tailwind-merge` instance that has been **taught every custom
  scale** (`lib/utils.ts`). This is not optional: `tailwind-merge` treats an unrecognised
  `text-*` as a colour, so `cn("text-body-sm", "text-ink-subtle")` silently dropped the
  size across the whole product until the scales were registered.
- `asChild` (Radix `Slot`) is how a `Button` becomes a `Link` without nesting an anchor
  inside a button.

### Inline styles

Tailwind utilities are the default. Theme values in inline styles should use the
tokens or `--pl-*` CSS variables declared in `globals.css`. Runtime geometry,
progress values and user-provided category colours are data rather than palette
tokens; current code also contains explicit numeric geometry. Prefer shared
tokens for repeated design values without treating every inline value as a token.

An inline style is **never** the right place for a colour literal, a font size below
12px, or a global z-index.

### Page entrances

A block on a signed-in page arrives through `components/animated/entrance.tsx`, never
with its own `initial={{ opacity: 0 }}`: `useEnter(tier, { at, index, ready })` (or
`<Enter>`) on the element itself, `useEnterEach`/`<EnterEach>` on a container whose
children arrive one by one, `<EnterInView>` for what sits below the first screen, and
`SkeletonSwap` around content that has a placeholder. `at` is ms on the page's timeline
(started by `(app)/template.tsx`), the tier is the element's size (`tokens.motion.entrance`).
Pass `ready={false}` while a figure is still on its way, and key a `NumberRoll` or ring
by readiness so it arrives with its value instead of rolling up from 0. Outside the
`(app)` template there is no timeline and these return nothing, so a component used on
the landing page or in a test renders as before. Three things to keep: a plain inline
element does not move (the rise needs a block, an inline-block or a flex item); never put
an entrance on an ancestor of a `position: fixed` control (design-system § 9.11); and a
component that animates its own arrival must stand down inside one that does
(`useArrivalHandled`). On the landing page the shared board enters as one section.
Both list cards keep their full size on first render. A card returning from the
hidden archive runs its own entrance. The choreography is design-system § 9.13.

### Icons

`lucide-react`. A decorative icon takes `aria-hidden="true"`. An icon that is the only
content of a control needs `aria-label` on the control — `title` is not an accessible
name, because several screen readers do not announce it and it never appears on touch.

### Accessibility lint

`npm run lint` checks `src/**` with `eslint-plugin-jsx-a11y`'s recommended rules and allows no
warning (`--max-warnings 0`, which CI runs too). A rule is set aside only on one element, with an
`eslint-disable-next-line` that names the rule and says why: focus that follows a step or an edit
box the person just asked for (`autoFocus` on the sign-in code and on comment edits), the command
palette's options (a combobox keeps focus in its field and points at the row with
`aria-activedescendant`), keys that bubble up through the category dialog's list from its rows,
the editor title's pointer shortcut (the keyboard's is E on a focused task), and the Custom colour
swatch — one of the colour radios that also says whether the wheel is open, which no ARIA role
covers. A wrapper that only stops a click from reaching the card behind it is
`role="presentation"`, and a caption over a row of buttons names a `role="group"`, not a
`<label>`. Tests are linted too, with a lighter profile: hook rules and unused code count; `any` in
a test double and the markup rules do not.

Each task button in the category dialog uses `aria-labelledby` to reference its
own row content. A veiled task announces only the reveal hint. Reaching it by
keyboard or pointer exposes the title and metadata together. The loading search
dialog keeps focus in its field. Its backdrop stays outside the tab order, and
both Escape and a backdrop click restore focus to the previous control.

---

## 9. Testing

| Suite | Command | Covers |
|---|---|---|
| Unit + component | `npm --prefix frontend run test:coverage` | V8 gates: ≥85% outside the pages and the task editor; each page directory and the editor held at its measured level (ratchet) |
| Lint | `npm --prefix frontend run lint` | ESLint with jsx-a11y on `src/**` and the light test profile; no warning allowed |
| Design-system contract | `src/test/quality/design-tokens.contract.test.ts` | The five rules, read from source |
| Usability contract | `src/test/quality/usability-contract.test.tsx` | Copy and affordances that must not regress |
| Dead-CSS scan | `node tools/ui-audit/class-audit.mjs` | Classes that emit no rule. **Needs a build first** |
| Static a11y | `node tools/ui-audit/a11y-static.mjs` | Names, keyboard paths, tab order |
| Focus indicators | `node tools/ui-audit/focus-scan.mjs` | Reached focus stops and contrast. **Needs a running production server**; this does not establish complete WCAG conformance |
| Live matrix | `node tools/ui-audit/live-scan.mjs` | Fixture-backed routes/viewports/modes configured in the script. Web vitals are read before the full-page screenshot; preserve the report's actual reached cells and date |
| E2E | `npx playwright test` | Real flows against a live stack |

The final 2026-10-06 coverage run at `b2e9c70` passed **100 test files / 1,231 tests**: statements
94.48%, branches 86.46%, functions 94.20%, lines 96.34%. This is a dated
measurement, not a fixed test-count gate. Since 2026-10-27 coverage counts the pages
and the task editor too: they are held at their measured level per directory (a ratchet),
and the rest of the code keeps its 85% gates — see [`testing.md`](testing.md#coverage-configuration)
for the thresholds, commands, artifacts and integration-test limits.

### Testing associations, not appearance

The tests that earn their keep here assert **relationships**: that a label names its
control, that an error describes rather than names it, that a dialog traps Tab. Every
one of those was broken at some point while the UI looked perfectly fine.

A test that re-derives its expectation from the same mechanism it is testing proves
nothing. `formatDate` is asserted against a literal string, not against
`toLocaleDateString()` — otherwise removing the locale pinning would keep the test green.

### Never suppress the focus indicator

`globals.css` declares it once, through a `:where()` selector with zero specificity so
a component can add to it and nothing needs to fight it. Two idioms take it away
silently: Tailwind's `outline-none` sets `2px solid transparent` rather than removing
anything, and an inline `outline: "none"` beats the stylesheet outright. Both shipped
here, leaving six auth routes and every Button variant with no visible focus at all.
See [`design-system.md`](design-system.md) for the measured figures.

Text fields are the one place the ring is replaced rather than kept, because an input
matches `:focus-visible` on every click: give a boxed field `field-box` (the `<Input>`
and `<Textarea>` primitives already do), and a naked field `field-naked` inside a
`field-rule` or `field-shell` container that draws the indicator. Those classes make the
outline transparent in `globals.css`; a component still never writes `outline-none`.

### The lesson from the focus trap

`useFocusTrap` had a full test suite and every test passed. It also did nothing in
production, because the tests mounted it directly while every real caller mounts it
through `ModalPortal`, which renders `null` on its first pass. The portal attaches
during the browser's layout effect, before paint. The trap follows the actual
node through its callback ref. **Test the composition the product actually ships**.

The opening frame sets initial focus only when focus is still outside the
dialog. A control selected earlier keeps focus even if the dialog has no
preferred initial field.

The trap skips controls with a negative `tabindex`, including native buttons.
In a narrowed search with results, Shift+Tab from the field wraps to **All results**
or to **Details** when the preview scrolls. The chip’s remove button and the
**Show all** shortcut stay outside the Tab order.

---

## 10. Performance

The root layout mounts `ui/toast-host.tsx` on every route. Its dynamic import
keeps the animated notification stack in a separate chunk while retaining server
rendering of the live region. The host mounts immediately, before the first toast.
Check the per-route and total gzip limits together when adjusting chunk sizes.

Measure the current production build with the [bundle report](testing.md#bundle-size-report-and-budgets).
Record the commit, environment and command alongside measurements; old counts do not establish release performance.

Turbopack uses an 8 KiB minimum chunk size to reduce repeated UI code across
pages and asynchronous imports. This trades more small requests on a cold
visit for smaller shared bundles. Check both route sizes and the static total
when changing the threshold.

Build configuration keeps import optimization scoped to installed Framer Motion,
Lucide and Radix Dropdown Menu/Popover packages. It disables `X-Powered-By` and has no
Server Actions override while there are no `use server` actions. `tw-animate-css` was
unused and removed; the existing Tailwind animation plugin is retained. A paired
2026-10-20 build comparison on identical sources showed zero byte growth for every
route and the static JS/CSS total. See [the bundle report](testing.md#bundle-size-report-and-budgets).

Decisions worth knowing:

- **The background uses raw WebGL.** One fullscreen quad runs the fragment shader.
  The static gradient stays visible until rendering can start and remains available
  if context creation, shader compilation or program setup fails.
- **It is lazy and scoped to `/`.** `ColorBendsLayer` starts with the static
  gradient and upgrades on that route after load/idle. Coarse pointers, viewports
  ≤768 px, Save-Data, reported `deviceMemory ≤ 2` or `hardwareConcurrency ≤ 2`
  retain the static gradient. Other routes remain static even on capable desktops.
- **Slow frames reduce only the background resolution.** For smooth bands
  (`noise = 0`), consecutive frame intervals over 40 ms count towards a
  240 ms window. Each contributes at most 120 ms so one stall cannot trigger
  a change. Each completed window quarters the backing pixel budget, down to
  0.25 pixels per CSS pixel on each axis. Resizing reuses the budget. Pausing
  clears the streak and restoring the WebGL context resets the budget. CSS
  dimensions, pointer coordinates and animation time stay the same.
- **The render loop stops when the tab is hidden.** Context loss restores the static
  gradient and stops the loop. A restored context rebuilds resources with the
  current palette and motion preferences before drawing again.

The tasks page fetches active pages of 100 up to a 100-page safety bound and
progressively mounts 24 more cards as its sentinel enters view. Mounted cards
are not evicted, so this is incremental rendering, not a fixed-size virtualization
window. Category filtering and smart sorting run over the fetched data; the
completed preview uses 20 items and the separate archive paginates at 20.
The palette searches up to 100 active and 30 completed tasks locally. Hovering
over or focusing Search prepares a single-use snapshot valid for up to three
seconds. Otherwise the palette requests both pages in parallel when it opens.

`MasonryColumns` uses a plain CSS grid on the server and during hydration.
Grids mounted after hydration start at the current breakpoint so newly fetched
cards measure their height at the final column width on the first layout pass.
A zero-height child tracks grid width. The same observer reads each card’s
fractional height. Writing the total back to the grid therefore leaves the
observed width and card sizes alone, avoiding a resize loop in WebKit.
The grid re-deals every card on each change of the list or of the
column count: in list order, each card to the shortest column, the leftmost of
those within a row of it (`ROW_PX`, 24px), by measured height (`dealColumns`).
Reading the grid left to right and top to bottom therefore reads the sorted list
— a row of near-equal columns is dealt left to right — and DOM and keyboard order
are the list's. Cards are children of one box, placed by `x`/`y` motion values;
every move glides on `SPRING_LAYOUT` from the card's current speed, a leaving
card fades in place under one `AnimatePresence`, and a card whose height changes
pushes the cards below it in step and is re-dealt around 180ms after it settles.
Each row passes the current card through a local React context. Its memoized
motion frame can skip content-only updates while the card receives fresh
props and event handlers. The grid owns placement, so changes to other rows
do not need to invalidate every presence context.
During pending visibility or completion changes, the card suppresses its hover
lift while still handling pointer exit. Leaving the card before the request
finishes must not lift it when the response arrives.
If saving visibility fails, the restored card takes keyboard focus back from
the departing toggle. Focus stays put if the user moved to a different control
while the request was pending.
The Dashboard grid's `HeightGlide` limits the change in its painted height to
40 CSS pixels per frame, so a large page-to-page difference cannot move the
pager by a large step even when two response transitions overlap. It retargets
from the height already shown and preserves the immediate reduced-motion path.
During a card transition the scroll hold also limits focus and bottom correction
to 20 CSS pixels per frame. Explicit paging and reduced-motion scrolling keep
their existing behavior.
The first (server) paint is a CSS grid; the cards are measured and placed in a
layout effect before the first client paint. The entrance stagger applies to the
first paint and to a new `deal` (a dashboard page), not to later insertions.

HTML motion surfaces import `motion` from `@/components/ui/motion`; hooks, controls,
types and `AnimatePresence` still come from `framer-motion`. The shared facade gives
animated opacity an externally created `MotionValue`, keeping it on Framer's frame
renderer to avoid Framer 11's native-animation cancellation resetting opacity for
one frame. Existing transform targets, transitions and layout projection remain
unchanged. Geometry-only elements keep their CSS opacity; caller-owned motion
values and SVG tags retain native behavior. Do not bypass the facade for a new
HTML fade without checking its native-animation completion in the browser.

### Search timing

When someone presses Ctrl+K and types, waiting for the friend list would
delay a title match. Reusing the last task list instead could expose an
old match after a share was withdrawn. The [palette](../frontend/src/components/command-palette/index.tsx)
refreshes open and completed tasks independently and uses available category
and friend data as it arrives. [Visibility rules](design-system.md#search-visibility-and-input)
still apply.

**Cost of the choice.** In the controlled workload each opening used one
open-task read and one completed-task read, with no request per keystroke.
Four openings in one scenario meant eight task reads plus one category and
one friend read. That is ten requests for these four resources, compared with
four if every list were reused after the first opening. The latter is a
hypothetical request count with stale task visibility. It was not the
timing baseline. Retries and live invalidations can add reads.

**Local comparison, 28 December 2026.** The two frontend trees correspond
to `d7afcba3` and `60ff8550`. The sample contained 320 openings, split
equally across builds. Rows below show **baseline → candidate p95 in ms**.
The first-input measure includes Playwright's focus check and key dispatch.
The frame gap is the longest interval between sampled callbacks, including
the first frame. Neither measures physical display latency.

| Width | Input | Opening | First input | Last result change | Longest frame gap |
|---|---|---|---:|---:|---:|
| 390 px | Keyboard | First | 33 → 29 | 116 → 114 | 31 → 33 |
| 390 px | Keyboard | Repeat | 16 → 20 | 69 → 65 | 22 → 19 |
| 390 px | Pointer | First | 50 → 50 | 114 → 109 | 30 → 25 |
| 390 px | Pointer | Repeat | 24 → 24 | 66 → 66 | 23 → 23 |
| 1440 px | Keyboard | First | 33 → 30 | 175 → 166 | 100 → 105 |
| 1440 px | Keyboard | Repeat | 20 → 19 | 143 → 135 | 57 → 62 |
| 1440 px | Pointer | First | 62 → 58 | 204 → 206 | 95 → 109 |
| 1440 px | Pointer | Repeat | 31 → 33 | 133 → 141 | 77 → 55 |

Each build used two runs. For each width and input method, five scenarios
(empty, populated, delayed categories, delayed friends and unavailable data)
gave 10 first and 30 repeat observations. In both builds the matching task
appeared before the delayed response in all 16 applicable first openings.
The comparison additionally measured panel visibility, focus and time to
enter the full query. All 48 p95 comparisons met the limit for an increase,
the larger of 16 ms and 10% of baseline. For example, 95 → 109 ms passed
by 2 ms even though
the gap exceeded 100 ms. This does not establish smooth 60 FPS or a
speedup on every interaction.

To repeat the experiment, use two isolated production builds, the same
browser and controlled API fixtures. Run [search-timing.mjs](../tools/ui-audit/search-timing.mjs)
from the repository root with `--base` pointing to the appropriate local
frontend, `--width 390` and then `--width 1440`, each with
`--fresh-browser --settle-ms 750 --trace-driver checked`. The recorded
browser was Chromium Headless Shell 160.0.8195.19. The delayed response
waited 600 ms after both the request and opening action. Collect two
independent pairs using the [comparison instructions](../tools/ui-audit/README.md).
Pool samples per row, sort each measurement and take rank `ceil(0.95 × n)`
counting from one. With ten samples p95 is the maximum. Recompute from
fresh samples when evaluating a new build.

### Landing sandbox boundary

`DemoSandbox` waits for hydration and real-session restoration. A signed-in
visitor keeps their session and sees a link to their own tasks. An anonymous
visitor receives invented data via an in-memory Axios adapter and a synthetic
client-decoded token. The demo suppresses realtime/notification lifecycle and
seeds a readable CSRF value for its local writes; teardown restores the prior
adapter/cookie, silently clears the demo auth and removes its persisted identity.
Demo actions are local; initial page load/session-restoration and static assets
can still make network requests. Do not describe the whole landing page as offline.

---

## 11. Local development

```powershell
npm ci --prefix frontend
npm --prefix frontend run dev          # http://localhost:3000
npm --prefix frontend run type-check
npm --prefix frontend run test:coverage
npm --prefix frontend run build
```

Use `next build` followed by `next start` for the production CSP, chunk-loading
and browser-audit checks. Development mode is useful for editing, but has different
HMR, CSP and rendering timing. Wait for an observable page state rather than relying
on `networkidle` for a page with long-lived realtime/background work.

Two traps this machine has hit before, recorded in
[`troubleshooting.md`](troubleshooting.md):

- **Rebuilding under a running server** leaves a torn `.next`; the browser then gets
  `text/plain` for JS and CSS and the page dies with a `ChunkLoadError` that looks like
  an application crash. Stop the server before replacing its build, or use the
  separate `NEXT_DIST_DIR` workflow in [`development.md`](development.md).
- **`next-env.d.ts` churns** between dev and production builds. It is generated; do not
  commit the flip.

---

## 12. The checklist before a frontend commit

1. `npx tsc --noEmit` and `npm run lint` — clean, with no warning.
2. `npm run build` — clean.
3. `npm run test:coverage` — green across every configured threshold; raise a page's or the editor's numbers when your tests raise its coverage.
4. `node ../tools/ui-audit/class-audit.mjs` — every class emits a rule.
5. `node ../tools/ui-audit/a11y-static.mjs` — no unnamed control, no unreachable one.
6. If you touched anything focusable, `node ../tools/ui-audit/focus-scan.mjs` against a
   running production server — every focus stop still clears 3:1.
7. If the change is visible, look at it in a real browser at 390px and at 1440px,
   including keyboard, reduced-motion and relevant error states.
8. Docs updated — this page, [`design-system.md`](design-system.md), or
   [`features.md`](features.md), whichever the change touched.

---

## 13. Personal reports, focus and chats

**Focus after asynchronous work.** Keep the opener for an expanded chart,
pending task picker or message action. A retry or late response must respect
a user who has moved to another field. The next statistics page uses an
abortable request tied to the active snapshot. A transient append failure keeps
the verified rows and cursor. An expired snapshot or denied access drops them.
In a branch, the title is a button for editors. Enter commits the edit, Escape
discards it, and either key restores focus to that button. Tab continues to the
next control. Composition events stay with the text input.

**Profile.** Navigation, numbered sections and scroll tracking put Friends after
Profile. Clearing sign-in history captures the newest ID from page one, even
when a later page is open. The client confirms before posting, retains the list
on failure and reloads page one after success to show new events.

**Dashboard.** The personal headline adds the four open buckets returned by
`getTaskStatistics(7)`. They cover the viewer’s visible top-level tasks.
The list below also includes shared work and has its own count. Each bucket
links to the matching selection in `/insights`. The seven bars count tasks
still closed from the previous seven complete local dates. The seven links
share a single tab stop that follows arrow-key focus. Two more links open
the report date for today's closures and the separate list of closures without
a timestamp. Reopening or hiding a task can change these counts.

An older gateway can return 404 or 405 for statistics. Only then does
`dashboard/use-dashboard-week.ts` read the legacy seven-day window including
today and subtasks. Its three shortcuts describe the current page and open
the task list. The legacy chart requires up to two complete pages of 100
rows each, distinct IDs and valid timestamps in the same window. When the
breakdown cannot be verified, a verified total can still stand alone.
Other summary failures offer a retry. The weekly panel reserves space for
loading, results and failure. The fallback counts in `dashboard/page-stats.tsx`
load separately when the personal report is unavailable.

**Insights.** The chart, map and table share one slot. The running total sums
the closed counts from the start of the selected window to the indicated day.
Scrubbing does no I/O. Only opening a selection requests its tasks. The open
distribution and its interactive legend use the four counts from the same
snapshot. The 28-day report groups the server's ordered dates into four
sets of seven. Choose group 1, 2 or 3 to compare it with its predecessor
(indices start at 0). Both charts use the same peak. Changing the comparison
uses the summary already in memory. Opening either card loads that group's
tasks while keeping the pair in place. The selection survives a background
refresh with the same report zone and start date. The weekday comparison
uses those same fourteen dates. Either column opens a `closedDay` filter.
The daily map and weekly chart share `insights/chart-controls.tsx` for
keyboard navigation. The detail list uses the report zone for closure
dates and compares calendar dates to avoid fractional days around DST.

**Focus.** `lib/focus.ts` reads a 1-, 7- or 28-day report through today.
The active clock uses the server’s session duration plus monotonic time
since the read. The report stays labelled with its snapshot time. Whole
sessions can start before the report period. Daily totals use the clipped
intervals and expose fractional seconds in the breakdown.

The timer and weekly plan picker request open tasks from the same
owner-scoped statistics pages. An expired selection requires a new snapshot.
The Monday-to-Sunday plan retains its original members and zone, with
current completion status. The picker warns before replacing a hidden or
expired plan. Deleting a plan or session requires confirmation and leaves
the tasks intact. Commands carry a revision and a unique request ID. A lost
response offers a retry with the same body and zone. After a successful
change the client reads the journal again and signals other open journal
tabs to refresh without sending task details. Review selection reuses
the picker’s selected rows across buckets without another list request.
The live clock can show a moving seconds indicator. Reduced motion keeps
the numeric duration and a static dial. Empty days use a baseline. The peak
shortcut selects the latest maximum and moves keyboard focus to its day.

**Chats.** The directory combines the friend list with paginated activity.
Opening a conversation reads up to 30 messages. Earlier and later pages
use sequence numbers. A thread filters on the root sequence and replies
reference their parent by sequence. Marking a conversation read is explicit
and unavailable while viewing a single thread. Visible conversations reconcile on a
`MessageReceived` notification, `ChatChanged` hint, resync, return to the tab
or network recovery. A fallback runs every 30 seconds while connected and
every six seconds while disconnected. Messaging wakes its outbox processor
after the chat transaction commits. Search follows the selected
sequence through incoming updates. Earlier messages, the filter and the
retry control stay together if pagination fails. Keyboard submission
keeps focus in the composer. Quotes use the visible message text.

The composer and message list reuse the comment Markdown profile and its
2,000 UTF-16 code unit limit. A task attachment sends only its ID alongside
the user’s text. It never grants access or assigns work. The server checks
current visibility for both participants. An unavailable card has no link
or title. Deleting one's own message leaves a placeholder for existing
replies. After an uncertain send the same command can be retried. The composer
records the command before awaiting a receipt, including when navigation
interrupts delivery. `chats/drafts.ts` keeps drafts in tab memory for the current
sign-in, keyed by viewer, friend and thread. A successful read with the same
binding is required before restoration. A resumed attachment needs review
against the current task. The draft keeps only its ID. Reloading clears memory.
Subsequent reads and all writes carry the current friendship context in
`X-Chat-Context`. A write conflict triggers a history read with the same
binding. A 409 on that read clears all drafts for that friendship before
loading a new conversation. The old command is never replayed into it.
An incomplete or paginated friend list can hide a conversation but cannot
prove removal, since membership may change while pages are loading.

**Invite a friend** is a separate action in the private task editor’s + menu.
The editor drains pending changes before a guarded, direct audience update.
A single recipient stays a named share even if that is the only friend.
The dialog checks the friendship context and rereads the task before sending.
Uncertain delivery retries the message with the same command ID and context.

On `/branch/[id]`, **Share in chat** is available to owners of open,
visible top-level tasks with a stored audience. The recipient picker
intersects that audience with current friends, including when the original
choice was All friends. Choosing a recipient requests only the friendship
context, without reading message history. After explicit confirmation the client rereads
the task and sends a card with an empty message body. Opening the chat
is a separate step. **Manage friends** opens `/profile#friends` from
either the directory or a conversation.

### Keeping a place while data changes

The dashboard loads its fixed keyboard guide only for a pointer that supports
hover. A media query change handles a mouse connected later. The branch loads
the chat sharing controls only for eligible owners and reserves their row
while the module arrives. Sending still rechecks the audience.

On the public page, preserve the server's element types and initial styles
through hydration. Apply reduced motion in CSS where possible. If a widget
needs different markup, read the preference after hydration. The toast stack
uses the same initial transitions in both renders and CSS zeroes their duration.

In the profile, **Sections** returns focus to the active navigation item and
preserves the section hash. The friends section
can search across result pages and filter contacts by state. The chat search
works within loaded messages. The reply preview leads back to its source.
Uncertain sends keep their original command ID and friendship context across
rate limits. A retry with a task card asks for confirmation again.

Comment updates from the same account on another device also count. Deleting a
comment removes its displayed text and quotations immediately. Reconciliation
rereads loaded pages and the tail while skipping the gaps. A delete and a new
comment can otherwise leave the count unchanged while invalidating older pages.

Dashboard coalesces feed updates, including the same account on another device.
A calendar change refreshes its active page and its weekly report. Insights
rebuilds expanded selections from the first cursor of each new snapshot and
keeps the previous depth. A deadline that becomes today's moves to the Today
selection with a matching URL. Login changes discard the whole workspace.

Focus shows the daily distribution, with dates and exact seconds available
without relying on colour. The plan picker retains draft IDs in memory while
the report refreshes and rechecks eligibility. Weekly retries keep the local
Monday on which the plan was created. Closing a task disables Resume.
The category grid warms its editor on idle or first press, sharing one import
across create and edit to avoid loading the task picker on the initial render.

---

## See also

- [`design-system.md`](design-system.md) — every token, rule and primitive
- [Interface checks](../tools/ui-audit/README.md) — source, CSS and browser measurement tools
- [`architecture.md`](architecture.md) — the services behind the API
- [`API.md`](API.md) — endpoint reference
- [`INVARIANTS.md`](INVARIANTS.md) — the rules that outrank convenience
- [`testing.md`](testing.md) — the full test strategy
