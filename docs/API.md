# HTTP API Reference

Base URL for the browser/frontend is the API Gateway:

```text
http://localhost:5132
```

Audited against repository implementation on **2026-10-06**. HTTP status descriptions below distinguish controller returns, MVC validation, and exception middleware; Swagger attributes alone are not the wire contract.

Navigation: [conventions](#conventions) · [gateway routes](#gateway-route-map) · [authentication](#authentication) · [users](#users) · [friendships](#friendships) · [categories](#categories) · [todos](#todos) · [collaboration](#collaboration) · [messaging](#messaging) · [realtime](#realtime).

Route evidence:

- `Planora.ApiGateway/ocelot.json`
- `Planora.ApiGateway/ocelot.Docker.json`
- service controllers under `Services/*/Planora.*.Api/Controllers`

<!-- contents:start -->
## Contents

- [Conventions](#conventions)
- [Gateway Route Map](#gateway-route-map)
- [Authentication](#authentication)
- [Users](#users)
- [Friendships](#friendships)
- [Analytics Events](#analytics-events)
- [Categories](#categories)
- [Todos](#todos)
- [Collaboration](#collaboration)
- [Messaging](#messaging)
- [Realtime](#realtime)
- [Health Endpoints](#health-endpoints)
- [Public API Not Found](#public-api-not-found)
<!-- contents:end -->

## Conventions

### Auth

Protected routes require:

```http
Authorization: Bearer <access-token>
```

State-changing HTTP routes in **Auth, Todo, Category, Messaging and Collaboration** also require CSRF:

```http
X-CSRF-Token: <value from XSRF-TOKEN cookie>
```

The frontend sends CSRF headers for state-changing API calls. `UseCsrfProtection()` is registered in Auth, Todo, Category, Messaging and Collaboration; Realtime and the gateway do not register it. The middleware requires the matching cookie/header pair even for a bearer-authenticated caller. It exempts requests whose content type starts with `application/grpc`; `GET`, `HEAD` and `OPTIONS` do not run the comparison. A rejection is `403` with `{ "error": "CSRF_VALIDATION_FAILED", "message": "CSRF token validation failed" }`. See [authentication and security](auth-security.md#csrf-protection) and the implementation divergence recorded in [ADR 0005](DECISIONS/0005-csrf-coverage-bounded-to-auth-api.md#current-implementation-audit-2026-10-06).

### Viewer time zone

Todo requests may name the viewer's IANA time zone:

```http
X-Time-Zone: Europe/Moscow
```

A due date is a calendar day stored as its midnight UTC, so whether a task is due today depends on
whose today it is. The Todo service makes the header's zone the request's viewer zone
(`ViewerCalendar`, set by middleware in `Services/TodoApi/Planora.Todo.Api/Program.cs`) and judges
`isVisuallyUrgent` and the active list's urgent band against the viewer's calendar day there. The
header is optional: without it, or with an id the host cannot resolve — unknown, longer than 64
characters, or holding anything but ASCII letters, digits, `/`, `_`, `-`, `+` and spaces — the day
is the UTC day. The web client sends it on every API request (`frontend/src/lib/api.ts`); the
gateway and every service allow any request header in CORS, so it passes a cross-origin preflight.
Ids resolve against the host's time-zone database: the Debian-based `mcr.microsoft.com/dotnet/aspnet`
image the Todo Dockerfile builds on ships `tzdata`, and Windows resolves IANA ids through ICU. On a
host without either, every id is unknown and the day stays UTC.

### Response Shapes

Which wrapper you get is decided by one rule: `ResultToActionResultFilter` (registered globally in
the Auth, Todo, Category, Collaboration and Messaging services) rewrites an action result **only when the object it
carries is still a `Result<T>`**. A controller that unwraps the handler itself — `Ok(result.Value)` —
never meets the filter, so its payload is the bare DTO.

| Shape | Returned by | Code |
|---|---|---|
| raw DTO or `PagedResult<T>` | every action that unwraps the handler itself: Todo reads/mutations other than `GET /todos/public`, all of `CommentsController`, messaging, realtime, and most auth actions | controller return code |
| `ApiResponse<T>` envelope (`success` / `data` / `meta`) | every action that hands the filter an unopened `Result<T>`: category `GET`/`POST`/`PUT`, `GET /todos/public`, and friendship accept/reject | `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Filters/ResultToActionResultFilter.cs` |
| bare `Error` object | explicit `BadRequest(result.Error)` / `NotFound(result.Error)` in `TodosController`, `CommentsController` and `CategoriesController.DeleteCategory` | controller return code |
| `ApiResponse<object>` failure, `Content-Type: application/problem+json` | anything that **throws**: `ForbiddenException`, `EntityNotFoundException`, `BusinessRuleViolationException`, FluentValidation failures, gRPC faults | `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Middleware/EnhancedGlobalExceptionMiddleware.cs` |

`ApiResponse<T>` envelope skeleton (`data` is replaced by the endpoint's complete DTO or collection):

```json
{
  "success": true,
  "data": {},
  "meta": {
    "correlationId": "0HN7…",
    "timestamp": "2026-09-15T12:00:00Z",
    "version": "v1"
  }
}
```

`error` replaces `data` on failure; both are omitted when null.

Bare `Error` object — what a controller's own `BadRequest(result.Error)` writes. `type` is the
`ErrorType` enum as a number (`1` Validation, `2` NotFound, `3` Conflict, `4` Unauthorized,
`5` Forbidden, `6` Failure):

```json
{ "code": "AUTHOR_ALREADY_COMPLETED", "message": "Автор уже отметил…", "type": 6 }
```

`PagedResult<T>` fields:

```json
{
  "items": [],
  "pageNumber": 1,
  "pageSize": 10,
  "totalCount": 0,
  "totalPages": 0,
  "hasPreviousPage": false,
  "hasNextPage": false
}
```

Page arguments are normalised server-side by
`BuildingBlocks/Planora.BuildingBlocks.Application/Pagination/PaginationParameters.cs`: a page number
below 1 becomes 1, a page size below 1 becomes 10, and anything above 100 is clamped to 100. The
echoed `pageNumber` / `pageSize` are the normalised values, so a client that asked for 500 rows can
tell from the response that it got 100. This is a shared pagination primitive, not a universal promise to accept out-of-range input: Messaging's query validator rejects `page < 1` or `pageSize` outside `1..100` before its handler; Auth pagination queries normalize during property binding before their validators execute.

Frontend unwrapping code:

- `frontend/src/lib/api.ts:parseApiResponse` — accepts a raw body, a `value` wrapper or a `data` wrapper, so it works against all three success shapes. A wrapper is recognised by its whole key set — `value` with nothing but `status`, `message`, `isSuccess`, `isFailure` or `error` beside it, or `data` with `success`, `error` or `meta` and nothing else — so a DTO that has a `value` or `data` field of its own is returned whole, not cut down to that field
- `frontend/src/lib/api-contract.ts` — after unwrapping, the bodies of `GET /todos/api/v1/todos`, `GET /todos/api/v1/todos/{id}`, `GET /auth/api/v1/users/me`, `GET /auth/api/v1/friendships` (and the legacy `/friendships`) and `GET /categories/api/v1/categories` are checked against the DTOs above (`TodoItemDto`, `PagedResult<T>`, `UserDto`, `FriendDto`, `CategoryDto`); a difference is reported as a `contract` client error (`POST /auth/api/v1/client-errors`) and the response is used unchanged
- `frontend/src/types/category.ts:toCategoryList`

### Rate Limits

Service-level rate limiting policies are configured in `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/ServiceCollectionExtensions.cs`.

| Policy | Limit | Applied |
|---|---:|---|
| `register` | 6 requests/minute/partition | `POST /auth/api/v1/auth/register` |
| `login` | 10 requests/minute/partition | `POST /auth/api/v1/auth/login` |
| `auth` | 20 requests/minute/partition | refresh/logout/validate-token/password reset |
| `avatar-upload` | 10 requests/hour/partition | `POST /auth/api/v1/users/me/avatar` |
| global | 250 requests/minute/partition/service | service routes, except an endpoint marked `[DisableRateLimiting]` such as CSRF-token issuance |
| `data` | 125 requests/minute/partition | configured but no controller usage found in inspected routes |
| `client-errors` | 50 requests/minute/partition | `POST /auth/api/v1/client-errors` |

All six service pipelines invoke `UseRateLimiter()` after `UseAuthentication()`. Validated
JWTs select `u:<sub>` (with `NameIdentifier` as the claim fallback); anonymous requests
select `ip:<address>` after IPv4-mapped IPv6 normalization, or `anon` without an IP.
Previously every user behind the gateway shared its IP bucket because limiting ran before
authentication. Redis counters are shared across replicas of one service, with separate
keys `planora:rl:<service>:global:<partition>` and `planora:rl:<service>:<policy>:<partition>`.
The scope defaults to the lower-case application name (for example `planora.todo.api`),
with an optional `RateLimiting:Scope` override. The former unscoped global key pooled all
services into one 100/minute allowance. The gateway remains a separate in-memory,
per-process layer.

Every route in both Ocelot files carries `"RateLimitOptions": { "EnableRateLimiting": false }` — Ocelot
throttles nothing. All gateway throttling comes from the ASP.NET Core limiter in
`Planora.ApiGateway/Program.cs`, applied by `app.UseRateLimiter()` after authentication and before
Ocelot, so a rejected request never reaches a downstream service. It is a **chained**
partitioned limiter — a request must satisfy every window that applies to it:

| Window | Limit | Partition | Applies to |
|---|---:|---|---|
| global | 250 requests/minute | `u:<sub>` for a valid JWT, otherwise `ip:<address>` (`anon` without an IP) | every gateway request |
| auth | 60 requests/minute | `auth:` + client IP | paths under `/auth/api/v1/auth` only; `OPTIONS` preflights bypass it |

Both gateway windows are fixed windows of one minute. Gateway and service rejections are
`429 Too Many Requests` with matching `Retry-After` and JSON `retryAfter` seconds.
The server rounds a positive local `TimeSpan` up to whole seconds. For Redis
it adds one to the nonnegative whole-second value because the expiry second
is still blocked. A Redis value of `0` gives a one-second wait. Without usable
metadata the server returns 60 seconds.

For a local delay of 12 seconds the response has `Retry-After: 12` and
`{ "error": "Too many requests. Please try again later.", "retryAfter": 12 }`.
A Redis value of 12 gives 13 in both places.

The gateway and browser-facing API policies expose `Retry-After` to allowed origins.
The web client prefers the header (seconds or HTTP date). If it is unavailable on
a 429, the CSRF, category, friend list and token refresh clients also accept a positive integer
`retryAfter` from the JSON body. Category and friend list reads stop automatic retries for delays
over 61 seconds. Refresh waits between one second and five minutes, with a one-minute
fallback when the delay is unknown. The CSRF helper retains only status and retry metadata.

## Gateway Route Map

| Gateway route | Downstream service | Auth |
|---|---|---|
| `/health`, `/health/live`, `/health/ready` | gateway inline health branch | public |
| `GET /auth/health` | Auth API | public |
| `GET /todos/health` | Todo API | public |
| `GET /categories/health` | Category API | public |
| `GET /messaging/health` | Messaging API | public |
| `GET /collaboration/health` | Collaboration API | public |
| `GET /realtime/health` | Realtime API | public |
| `GET /avatars/{everything}` | Auth API static avatar files | public |
| `/auth/api/v1/auth/{everything}` | Auth `AuthenticationController` | mixed |
| `GET /auth/api/v1/users/verify-email` | Auth `UsersController.VerifyEmailByToken` | public — a dedicated route declared *before* the catch-all below, with no `AuthenticationOptions` |
| `/auth/api/v1/users/{everything}` | Auth `UsersController` | bearer at gateway |
| `GET /auth/api/v1/users` | Auth `UsersController.GetUsers` (admin user list) | bearer at gateway — a route of its own, because `{everything}` needs a segment after `users` |
| `/auth/api/v1/friendships*` | Auth `FriendshipsController` | bearer |
| `/friendships*` | Auth `FriendshipsController` legacy route | bearer |
| `/auth/api/v1/analytics/{everything}` | Auth `AnalyticsController` | bearer |
| `POST /auth/api/v1/client-errors` | Auth `ClientErrorsController` | public — anonymous, CSRF, rate-limited |
| `/todos/api/v1/{everything}` | Todo API | bearer |
| `/categories/api/v1/{everything}` | Category API | bearer |
| `/messaging/api/v1/{everything}` | Messaging API | bearer |
| `/collaboration/api/v1/{everything}` | Collaboration API (task comment timeline) | bearer |
| `/realtime/api/v1/{everything}` | Realtime API HTTP route (notifications + connections REST) | bearer |
| `GET /realtime/{everything}` | Realtime API websocket route (SignalR hub `/hubs/notifications`) | bearer at gateway and hub |

The local downstream prefix for authentication is `/api/v1/Authentication`; `/auth/api/v1/auth` is the gateway rewrite. Other REST controllers use `/api/v1/<controller>` locally. The refresh cookie is scoped to the **gateway** auth path, so direct service calls do not automatically receive it. The Ocelot user catch-all is `/users/{everything}`, which needs a segment after `users`; the controller's admin `GET /api/v1/Users` collection has its own `GET /auth/api/v1/users` route in both gateway files, and `frontend/src/test/quality/gateway-routes.contract.test.ts` fails when a path the client calls has no route.

`POST /realtime/hubs/notifications/negotiate` has no matching POST hub route in these Ocelot files. The frontend uses WebSockets with `skipNegotiation: true`; an external client requiring negotiation/long polling needs additional routing.

## Authentication

Controller: `Services/AuthApi/Planora.Auth.Api/Controllers/AuthenticationController.cs`

### `GET /auth/api/v1/auth/csrf-token`

Public. Issues the double-submit CSRF token.

Response:

```json
{
  "token": "<base64-random-token>",
  "expiresIn": 3600
}
```

Side effect: sets readable `XSRF-TOKEN` cookie with `SameSite=Strict`, `Path=/`, one-hour expiry.

### `POST /auth/api/v1/auth/register`

Public, CSRF, rate limit `register`.

Body:

```json
{
  "email": "user@example.com",
  "password": "StrongPass123!",
  "confirmPassword": "StrongPass123!",
  "firstName": "Jane",
  "lastName": "Doe"
}
```

Validation:

- email required, valid, max 255;
- password required, 8-128, uppercase, lowercase, digit, special char;
- confirmation must match;
- first and last name required, max 100, letters/spaces/hyphen/apostrophe.

Success `200` (exact controller projection):

```json
{
  "accessToken": "<jwt>",
  "userId": "11111111-1111-1111-1111-111111111111",
  "email": "user@example.com",
  "firstName": "Jane",
  "lastName": "Doe",
  "expiresAt": "2026-10-13T12:00:00Z"
}
```

`expiresAt` is the **refresh-token** expiry, not JWT expiry. Read the JWT `exp` claim for access-token lifetime. Registration sets a session-only httpOnly refresh cookie (no `Expires`); the database token uses the configured refresh lifetime. The raw refresh token is omitted from JSON.

Errors:

- `400` validation or command failure;
- `409` duplicate/already-existing user.

### `POST /auth/api/v1/auth/login`

Public, CSRF, rate limit `login`.

Body:

```json
{
  "email": "user@example.com",
  "password": "StrongPass123!",
  "rememberMe": true,
  "twoFactorCode": "123456"
}
```

`twoFactorCode` is optional. When supplied it must match either six digits (`^[0-9]{6}$`) or an uppercase recovery code (`^[A-Z0-9]{5}-[A-Z0-9]{5}$`). For an account with active 2FA it is required by the handler; pending setup does not impose this gate.

Success `200` (exact controller projection; `profilePictureUrl` from the internal `LoginResponse` is not included):

```json
{
  "accessToken": "<jwt>",
  "userId": "11111111-1111-1111-1111-111111111111",
  "email": "user@example.com",
  "firstName": "Jane",
  "lastName": "Doe",
  "expiresAt": "2026-11-05T12:00:00Z",
  "twoFactorEnabled": true
}
```

`expiresAt` describes the refresh token. `rememberMe=true` creates a persistent cookie and an initial 30-day database token; false creates a session-only cookie with the configured refresh lifetime. Rotation preserves the persistence flag but recalculates lifetime from `JwtSettings:RefreshTokenExpirationDays` (it does not preserve the initial 30 days). Login deduplicates an active session with the same SHA-256 fingerprint of `User-Agent|IP`.

Errors: `400` validation; `401` incorrect credentials/missing or invalid 2FA; `403` locked account; `409` optimistic-concurrency failures; `429` rate limiting. The failed-credentials handler throws `UnauthorizedAccessException`, which the shared middleware currently labels `error.code=AUTHORIZATION.FORBIDDEN` despite HTTP `401`; use the HTTP status and context, not that code alone.

Login also returns `401` with `{ "error": "Session changed during sign-in.",
"code": "LOGIN_SESSION_CHANGED" }` when its guarded commit observes a newer password
or session generation. It does not publish a refresh cookie for that rejected login.

### `POST /auth/api/v1/auth/refresh`

Public, CSRF, rate limit `auth`.

Reads `refresh_token` from the httpOnly cookie. No JSON body is required.

Success `200`:

```json
{
  "accessToken": "<jwt>",
  "expiresAt": "2026-05-03T12:00:00Z",
  "tokenType": "Bearer",
  "rememberMe": true
}
```

Side effect: rotates the refresh cookie.

Errors:

- `204 No Content` if the refresh cookie is absent (this is an anonymous restore result, not an error);
- `400` + `{ error, code: "INVALID_REFRESH_TOKEN" }` for missing/expired/revoked/reused tokens: the controller tests the `INVALID` code substring rather than the semantic `ErrorType`;
- `401` + `{ error, code: "USER_LOCKED" }` for an account locked at refresh time;
- `503` with `code: "REFRESH_UNAVAILABLE"` and `Retry-After: 5` when the initial session lookup fails before rotation. The response leaves the cookie untouched. For this specific error, the client waits five seconds when the header is unavailable. Generic 503 responses do not authorize a refresh retry.
- `401` with `code: "REFRESH_ERROR"` for a caught failure after lookup, including uncertain rotation outcomes.

The client shares one delayed retry for a rate limit or a confirmed lookup outage. After a second refusal, protected pages stay closed and offer a retry after the cooldown. The browser does not automatically retry an arbitrary 503. Other handler failures expire the cookie.

Re-presenting an already-rotated token revokes every active refresh token for that user and rotates the security stamp. The success `expiresAt` remains the new refresh expiry; the raw replacement is sent only in `Set-Cookie`.

### `POST /auth/api/v1/auth/logout`

Bearer, CSRF, rate limit `auth`.

Body may be empty. Controller also accepts legacy body with refresh token, but current frontend relies on cookie.

Success `200`:

```json
{ "message": "Logged out successfully" }
```

Side effect: after the action executes, deletes `refresh_token` regardless of the handler's revocation result. Authorization/CSRF rejection occurs before the action and does not run cookie deletion. Logout revokes the presented refresh token only if it belongs to the caller; it does not invalidate already-issued access tokens or rotate the account stamp. A caught revocation failure returns `500 LOGOUT_ERROR`.

### `POST /auth/api/v1/auth/validate-token`

Public, CSRF, rate limit `auth`.

Token can be provided through `Authorization: Bearer <token>` or legacy body:

```json
{ "token": "<jwt>" }
```

Returns the raw [`TokenValidationDto`](../Services/AuthApi/Planora.Auth.Application/Common/DTOs/TokenValidationDto.cs): `isValid`, `userId`, `email`, `expiresAt`, `message`, `roles`. Invalid signature/expiry normally returns `200` with `isValid=false`; missing input is `400` validation. For a valid token, `expiresAt` is the UTC instant from the validated JWT's `exp` claim. Repeated validation does not extend its lifetime. The handler leaves `roles` null. Stamp/blacklist rejection of a bearer token occurs in the Auth pipeline; the legacy body-token path is validated cryptographically by the handler and is not independently checked against those revocation stores.

### `POST /auth/api/v1/auth/request-password-reset`

Public, CSRF, rate limit `auth`.

Body:

```json
{ "email": "user@example.com" }
```

Success is intentionally generic:

```json
{ "message": "If the email exists, a password reset link has been sent." }
```

### `POST /auth/api/v1/auth/reset-password`

Public, CSRF, rate limit `auth`.

Body:

```json
{
  "resetToken": "<token>",
  "newPassword": "NewStrongPass123!",
  "confirmPassword": "NewStrongPass123!"
}
```

Success `200`:

```json
{ "message": "Password has been reset successfully", "notificationFailed": false }
```

`confirmPassword` is checked when nonblank; the backend permits it to be omitted, although the UI requires confirmation. Returned handler failures (including `INVALID_TOKEN`, `WEAK_PASSWORD`, `COMPROMISED_PASSWORD` and `RESET_PASSWORD_ERROR`) are `400` with a bare `Error`. A successful reset clears the one-time token, revokes refresh sessions and rotates the stamp; unlike change-password, this handler does not consult or append password history.

## Users

Controller: `Services/AuthApi/Planora.Auth.Api/Controllers/UsersController.cs`

Canonical prefix: `/auth/api/v1/users`

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/me` | bearer | current user profile |
| `PUT` | `/me` | bearer + CSRF | update profile |
| `DELETE` | `/me` | bearer + CSRF | soft-delete account and atomically queue its cross-service cleanup; broker delivery is asynchronous |
| `POST` | `/me/change-password` | bearer + CSRF | change password |
| `POST` | `/me/change-email` | bearer + CSRF | request email change |
| `GET` | `/verify-email?token=...` | public | verify email by token |
| `POST` | `/me/verify-email` | bearer + CSRF | send/resend verification link; legacy body token also verifies |
| `GET` | `/me/security` | bearer | security summary |
| `POST` | `/me/2fa/enable` | bearer + CSRF | start TOTP setup |
| `POST` | `/me/2fa/confirm` | bearer + CSRF | confirm TOTP — returns 10 single-use recovery codes |
| `POST` | `/me/2fa/disable` | bearer + CSRF | disable TOTP |
| `GET` | `/me/sessions` | bearer | list sessions |
| `DELETE` | `/me/sessions/{tokenId}` | bearer + CSRF | revoke session |
| `POST` | `/me/sessions/revoke-all` | bearer + CSRF | revoke all sessions |
| `GET` | `/me/login-history?pageNumber=&pageSize=` | bearer | visible profile sign-in events, newest first |
| `POST` | `/me/login-history/clear` | bearer | `{throughEventId}` advances the profile visibility boundary to the caller’s event, inclusive. Returns 204 on success or repeat, 400 for an empty ID, 404 for an unknown or foreign event |
| `POST` | `/me/avatar` | bearer + CSRF + `multipart/form-data` | upload profile avatar |
| `GET` | `/statistics` | admin | user statistics |
| `GET` | service root `/api/v1/Users` | admin | paged users; see gateway root-route caveat above |
| `GET` | `/{userId}` | admin | user detail |

A successful password reset, password change or email change returns 200 with `message` and `notificationFailed`. A true flag means the account change committed but the follow-up mail attempt failed or timed out. Do not retry the account mutation. For a changed address, use the verification resend action instead. A false flag does not guarantee inbox delivery. A password change revokes all refresh sessions including the initiating device, so the profile clears local authentication and opens sign-in.

When no token is supplied, `POST /me/verify-email` returns 200 with `alreadyVerified: true` if the address is confirmed and no email was requested from the mail provider. A successful send attempt returns `alreadyVerified: false`. An overlapping update to the address, verification state or token returns 409 with `VERIFICATION_CHANGED` if it wins before the resend can commit. Refresh the profile or use the latest link. Verification only activates accounts in `PendingVerification`. It preserves `Locked` and `Inactive` states.

Email verification by query or body token returns 400 for an invalid, expired or spent link. A verification service failure returns 500 with `VERIFY_EMAIL_ERROR`. Responses are marked `no-store`. The verification page lets the visitor manually retry the same link on service, network or rate-limit errors. A failed response does not guarantee that a write did not commit.

Clear history accepts an event ID from the caller’s first results page. It uses
the stored time and ID in profile sort order. A stale request cannot move the
boundary backwards. The security overview, administrative records and checks of
failed attempts retain access to the original events.

The private GET routes `/me`, `/me/security`, `/me/sessions` and `/me/login-history` set `no-store`. Missing caller identity returns 401. These routes and the admin detail endpoint return 404 for `USER_NOT_FOUND` and 500 on a read failure. The internal `GetUserInfo` RPC uses `NotFound` and `Internal` respectively. Its `is_active` field is true only for the `Active` account status.

The admin user list accepts `createdFrom` and `createdTo` in UTC. An ISO calendar end date (`yyyy-MM-dd`) includes the entire day. An explicit time, including midnight, is an exact inclusive upper bound. An offset is converted to UTC. The start must precede an explicit end time. The `status` filter accepts a single case-insensitive status name or its defined numeric value. Omit it or leave it blank for all statuses. Unknown values fail validation.

Admin registration counts use calendar periods in UTC. The week starts Monday and the month starts on day one. The user list and login history use ascending ID to break ties when paging.

The device list marks `isCurrent` only if the signed access token identifies an active refresh row and its current login count for this user. The IP address is display data. Older tokens without this metadata and tokens superseded by a rotation or re-login may show no current device until the next successful refresh. The identifier and count do not grant access or replace the refresh cookie. `lastActivityAt` reflects the login or rotation that issued the row, falling back to creation time for older rows. It does not track page activity.

Revoking all sessions includes the calling device. After success the profile clears local authentication, broadcasts logout and opens sign-in. A rejected password leaves the session in place.

Single-session revocation checks the observed token generation under the session lock.
A concurrent refresh or an already inactive session returns `SESSION_INACTIVE`; this
controller maps returned handler failures to HTTP `400` with a bare `Error`, including
this domain conflict. It preserves the newer session rather than revoking its replacement.

### Avatar upload

`POST /auth/api/v1/users/me/avatar` accepts a single `file` field as `multipart/form-data`.

| Limit | Value | Enforced by |
|---|---|---|
| Max body size | 6 MB (5 MB payload + multipart overhead) | `[RequestSizeLimit]` on the action |
| Max image bytes | 5 MB | `UploadAvatarCommandValidator` + `SkiaImageProcessor` |
| Allowed MIME | `image/jpeg`, `image/png`, `image/webp` | content-type whitelist + magic-byte sniff |
| Min dimensions | 64×64 | Skia header check before bitmap allocation |
| Max dimensions | 4096×4096 | Skia header check before bitmap allocation |
| Output format | always `image/webp` (re-encoded server-side, lossy q=85) | `SkiaImageProcessor` |
| Metadata stripping | fresh pixel surfaces; uploaded EXIF / ICC / XMP not copied | `SkiaImageProcessor` |

Error codes:

| HTTP | Error code | Cause |
|---|---|---|
| `400` | `INVALID_IMAGE_CONTENT` | File is not a decodable image, or fails min-dimension check |
| `400` | validation error | Declared image bytes > 5 MB or disallowed declared MIME are rejected by `UploadAvatarCommandValidator` before processing |
| `413` | `INVALID_FILE_SIZE` / server body limit | Processor detects excessive size, or multipart body exceeds the 6 MB cap |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | Declared MIME passed validation, but actual magic bytes fail the processor whitelist |
| `401` | bearer challenge | Missing/invalid access token is rejected before the action |
| `400` | `NOT_AUTHENTICATED` / `USER_NOT_FOUND` | A returned handler context/user failure is mapped by this action to `BadRequest(Error)` |

Success returns `UserDto` with `profilePictureUrl` pointing at the canonical (medium, 128px) WebP variant. Three variants are persisted for every upload — the URL scheme is `/avatars/{userId:N}/{contentHash}/{size}.webp` where `size ∈ {64, 128, 512}`. Clients build other variant URLs by swapping the size segment.

The path is content-addressed: changing the avatar produces a new hash subdirectory.
The handler commits the profile reference before pruning previous variants; a cleanup
failure does not remove the newly published avatar. This makes
`Cache-Control: public, max-age=31536000, immutable` safe for `/avatars/*` — the URL itself
changes when the bytes change. Static-file serving is configured in
`Services/AuthApi/Planora.Auth.Api/Program.cs` with `X-Content-Type-Options: nosniff` and
`ServeUnknownFileTypes = false`.

`GET /me` and admin user detail responses include `isEmailVerified` and `emailVerifiedAt`. `isEmailVerified` is the direct boolean status; `emailVerifiedAt` is present when the verification timestamp is known.

The profile form sends the editable values and their last observed state together.

```json
{
  "firstName": "Jane",
  "lastName": "Doe",
  "profilePictureUrl": "https://example.com/avatar.png",
  "expectedProfile": {
    "firstName": "Janet",
    "lastName": "Doe",
    "profilePictureUrl": "https://example.com/avatar.png"
  }
}
```

With `expectedProfile`, the server compares the three fields with the locked account
row before applying the replacement. Send the original photo URL or JSON null for
a previously absent photo. A mismatch or unavailable row returns HTTP 409
(`PROFILE_CHANGED`) without changing the profile. Read the current profile, retain local
drafts and let the user review before retrying. The web client also stops a removal
if the photo changed before that first read.

Existing callers that omit `expectedProfile` or send null retain unconditional PUT
semantics. Deploy the Auth service before relying on this comparison in the frontend.

`PUT /auth/api/v1/users/me` accepts an absolute HTTP/HTTPS `profilePictureUrl` or
the canonical relative storage path `/avatars/{userId:N}/{contentHash}/{size}.webp`: the user
id is 32 lowercase hexadecimal characters, the hash is the first 16 lowercase hexadecimal
characters of SHA-256, and size is exactly 64, 128 or 512. Relative paths with traversal,
backslashes, query strings or fragments, protocol-relative URLs and other schemes are rejected.
Null and the empty string retain their existing meaning: remove the profile picture.

Delete/revoke-all/disable-2FA bodies require `password`. Confirm 2FA body requires `code`.

Setup and confirmation responses disable caching. Confirmation checks the pending setup again under the account lock and commits activation and the replacement recovery codes in one transaction. If the pending setup changes during verification, the controller returns HTTP 400 with `2FA_SETUP_CHANGED`. Read the current security settings before starting again. A lost success response cannot be replayed to retrieve the codes.

Confirm 2FA success response shape:

```json
{
  "message": "Two-factor authentication enabled successfully",
  "recoveryCodes": [
    "ABCDE-12345",
    "FGHIJ-67890",
    "KLMNO-13579",
    "PQRST-24680",
    "UVWXY-31415",
    "Z1234-27182",
    "56789-16180",
    "AB123-CD456",
    "EF789-GH012",
    "JK345-LM678"
  ]
}
```

The `recoveryCodes` array contains exactly 10 codes formatted `XXXXX-XXXXX`. Each code is single-use and can be entered in place of a TOTP code at login. Store them securely — they are only returned once. A successful pending-setup confirmation replaces the stored set. An already-enabled account cannot re-confirm or request another set through these endpoints; it must disable and enrol again.

### Complete User Response Members

The controller unwraps these results. Names below include serialized computed
properties such as `fullName`; they are not a reduced UI projection.

| DTO / route | Complete JSON members |
|---|---|
| [UserDto](../Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserDto.cs) — `GET/PUT /me`, avatar upload | `id`, `email`, `firstName`, `lastName`, `profilePictureUrl`, `status`, `isEmailVerified`, `emailVerifiedAt`, `lastLoginAt`, `twoFactorEnabled`, `createdAt` |
| [UserDetailDto](../Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserDetailDto.cs) — admin user detail | `id`, `email`, `firstName`, `lastName`, `fullName`, `profilePictureUrl`, `status`, `isEmailVerified`, `emailVerifiedAt`, `lastLoginAt`, `twoFactorEnabled`, `failedLoginAttempts`, `lockedUntil`, `createdAt`, `updatedAt`, `recentLogins` |
| [UserListDto](../Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserListDto.cs) — admin collection items | `id`, `email`, `firstName`, `lastName`, `fullName`, `status`, `lastLoginAt`, `createdAt` |
| [UserSecurityDto](../Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserSecurityDto.cs) — `GET /me/security` | `userId`, `twoFactorEnabled`, `activeSessionsCount`, `lastPasswordChange`, `lastEmailChange`, `failedLoginAttempts`, `lockedUntil`, `activeTokens`, `recentLogins` |
| [SessionDto](../Services/AuthApi/Planora.Auth.Application/Common/DTOs/SessionDto.cs) — `GET /me/sessions` items | `id`, `deviceName`, `browser`, `ipAddress`, `location`, `isCurrent`, `createdAt`, `lastActivityAt`, `expiresAt` |
| [LoginHistoryDto](../Services/AuthApi/Planora.Auth.Application/Common/DTOs/LoginHistoryDto.cs) — nested recent logins | `id`, `ipAddress`, `userAgent`, `isSuccessful`, `loginAt`, `failureReason` |
| [LoginHistoryPagedDto](../Services/AuthApi/Planora.Auth.Application/Common/DTOs/LoginHistoryPagedDto.cs) — `GET /me/login-history` items | `id`, `ipAddress`, `userAgent`, `isSuccessful`, `loginAt`, `failureReason`, `location`, `device`, `browser` |
| [RefreshTokenDetailDto](../Services/AuthApi/Planora.Auth.Application/Common/DTOs/RefreshTokenDetailDto.cs) — `activeTokens` items | `id`, `token`, `expiresAt`, `createdAt`, `createdByIp`, `isActive`, `isExpired`, `isRevoked`, `revokedAt`, `revokedByIp`, `revokedReason`, `replacedByToken` |
| [UserStatisticsDto](../Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserStatisticsDto.cs) — admin statistics | `totalUsers`, `activeUsers`, `inactiveUsers`, `lockedUsers`, `usersWithTwoFactor`, `newUsersToday`, `newUsersThisWeek`, `newUsersThisMonth`, `lastUpdated` |

`GET /me/sessions` is an array, login history is a `PagedResult`, and admin
collection uses `PagedResult<UserListDto>`. The security response contains session metadata.
For compatibility, the `token` and `replacedByToken` properties on `activeTokens` default to
an empty string and null respectively. Neither exposes stored token hashes.
`lastPasswordChange` is the recorded password set time, including the initial password.
A profile edit or sign-in leaves it unchanged. The account has no independent email change
timestamp, so `lastEmailChange` remains null. `POST /me/2fa/enable` returns exactly `secret` and `qrCodeUrl`.
These enrolment values and the confirmation recovery codes are sensitive
account data and should not be written to client logs.

## Friendships

Controller: `Services/AuthApi/Planora.Auth.Api/Controllers/FriendshipsController.cs`

Canonical prefix: `/auth/api/v1/friendships`

Legacy prefix also routed by the gateway: `/friendships`

The web client shares one paginated read across pickers and name lookups after
sign-in. It retries the failed page on a temporary network or server error, or
after the 429 delay, up to three retries across the entire list. An account
switch or friendship change cancels pending reads and delays. Open sharing
controls distinguish loading, failed and empty lists and allow an explicit retry.
A failed read does not change the selected audience.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/requests` | send request by user id |
| `POST` | `/requests/by-email` | send request by email |
| `POST` | `/requests/{friendshipId}/accept` | accept incoming request |
| `POST` | `/requests/{friendshipId}/reject` | reject incoming request |
| `DELETE` | `/{friendId}` | remove friend |
| `GET` | `?pageNumber=1&pageSize=10` | list friends |
| `GET` | `/requests?incoming=true` | list incoming or outgoing requests |
| `GET` | `/friend-ids?userId=<guid>` | internal friend id helper |
| `GET` | `/are-friends?userId1=<guid>&userId2=<guid>` | internal friendship helper |
| `GET` | `/blocks` | List contacts blocked by the caller |
| `PUT` | `/blocks/{userId}` | Block a known contact and close current requests and friendships |
| `DELETE` | `/blocks/{userId}` | Remove the caller's block only |

Block operations derive the owner from the authenticated subject. GET returns an
array of `{ userId, displayName, blockedAt }` ordered newest first. Unavailable
accounts have the label `Unavailable account`. The two write operations take no
body and return `204` on success, including retries. An empty or self target returns
`400`. PUT returns `404` for an unknown contact. A previous friendship or a request
from the target counts as contact. An outgoing request alone does not.

While either block exists, a request by ID receives the same response as a missing
target. Requests by email keep the normal generic response. A blocked QR preview
returns no name. Unblocking never restores a request, friendship or task grant.

Send by id:

```json
{ "friendId": "00000000-0000-0000-0000-000000000000" }
```

Send by email:

```json
{ "email": "friend@example.com" }
```

`DELETE /{friendId}` removes all accepted rows for the pair, preserving unrelated and previously rejected rows. A successful response means Auth committed the change and queued one cleanup event for Todo. Downstream processing is asynchronous.

The friend list counts each friend once before pagination, including historical reciprocal accepted rows. It sorts by the earliest `acceptedAt ?? createdAt` per friend, then by friend ID. An out-of-range page is empty and retains the total. The ID helper also returns one ID per friend. The separate gRPC friendship snapshot preserves an unknown acceptance time when any accepted row lacks that timestamp.

The by-email response is generic by design. All friendship routes require bearer authentication and their HTTP mutations require CSRF. `friend-ids` requires `userId` to equal the caller; `are-friends` requires `userId1` to equal the caller. Mismatch returns `403` with the bearer forbid response. Lookup exceptions are logged and fail closed to `{ "value": [] }` / `{ "value": false }`.

Success: by-id request `201` with body `{ "incoming": true }`; by-email `200` with its generic message; accept/reject `200` with the `ApiResponse` success envelope; remove `204`; friends `PagedResult<FriendDto>`; request list `FriendRequestDto[]`.

The friend list is paged with the normalised page size it reports (at most 100) and ordered by when each friendship began — `acceptedAt`, else `createdAt`, as `friendsSince` — oldest first, then by friend id, so pages read one after another neither repeat nor skip a friend. It used to slice by the requested size: `pageSize=200` returned 200 rows under a reported `pageSize` of 100, and the rows came in whatever order the database returned them. Returned handler failures are normally `400` with bare `Error`, independently of the semantic error type.

| DTO | Complete JSON members |
|---|---|
| `FriendDto` | `id`, `email`, `firstName`, `lastName`, `profilePictureUrl`, `friendsSince` |
| `FriendRequestDto` | `friendshipId`, `userId`, `email`, `firstName`, `lastName`, `profilePictureUrl`, `requestedAt`, `status` |

### One-time friend codes

The same authenticated prefixes also expose the following POST operations.
The web client uses `/friendships/codes`. Send the normal CSRF header for
writes. The action rate policy is `auth` and responses disallow caching.

| Suffix | Body | Success |
|---|---|---|
| `/codes` | `{}` | 200 with `version` (UUID), `image` (PNG data URL) and `expiresAtUtc` |
| `/codes/preview` | `{code}` | 200 with `displayName` and a temporary `proof` for the caller |
| `/codes/send` | `{code, proof}` | 204 after a pending friend request commits |
| `/codes/revoke` | `{version}` | 204, including an already replaced version |

Use the same signed-in access token for preview and confirmation. A refreshed
token requires a fresh preview. An unavailable scan returns 404. Treat it as
unavailable without inferring the reason. After an uncertain send check the
outgoing requests. The issuer must accept independently. Revoking a code
does not withdraw a request already sent.

## Analytics Events

Controller: `Services/AuthApi/Planora.Auth.Api/Controllers/AnalyticsController.cs`

### `POST /auth/api/v1/analytics/events`

Bearer + CSRF.

Body:

```json
{
  "eventName": "SESSION_RESTORED",
  "properties": {
    "source": "frontend"
  },
  "occurredAt": "2026-05-03T12:00:00Z"
}
```

Rules:

- `eventName` is required and must be allowlisted by `BusinessEvents.IsAllowedProductEvent`.
- `properties` must be a JSON object when present.
- serialized properties must be <= 4096 bytes.
- the frontend only dispatches analytics when it has an access token, because the endpoint is authenticated.

Success: `202 Accepted`.

Errors:

- `400 EVENT_NAME_REQUIRED`
- `400 UNKNOWN_ANALYTICS_EVENT`
- `400 INVALID_PROPERTIES`
- `400 PROPERTIES_TOO_LARGE`

### `POST /auth/api/v1/client-errors`

Anonymous + CSRF. Rate-limited per caller (`client-errors`, 50 a minute). The web client reports a
failure the person saw — an uncaught error, an unhandled rejection, or a crash an error boundary
caught (`frontend/src/lib/client-errors.ts`) — and the Auth service writes it to its log as one
warning line (`ClientErrorsController`). The client omits the `Authorization` header and uses
`credentials: "include"` so the browser can send the applicable cookies for CSRF validation.

Body:

```json
{
  "kind": "unhandledrejection",
  "name": "TypeError",
  "message": "Cannot read properties of undefined (reading 'title')",
  "stack": "TypeError: Cannot read properties of undefined\n    at TodoCard (…)",
  "digest": "1742815393",
  "route": "/dashboard",
  "occurredAt": "2026-10-20T21:30:00Z"
}
```

Rules (`ClientErrorReportValidator`):

- `kind` is `error`, `unhandledrejection`, `boundary`, `segment` or `contract` (a response that did not have the shape the client reads, `frontend/src/lib/api-contract.ts`);
- `message` is required, at most 1000 characters; `name` at most 120; `stack` at most 8000;
- `digest`, when present, is letters, digits, `_` and `-`, at most 120 characters;
- `route` is a path starting with `/`, without a query or fragment, at most 300 characters.

The logger replaces control characters and Unicode line and paragraph separators with spaces.
Stack line breaks become ` | ` to preserve frame boundaries on one line. The digest validator
rejects a trailing newline as well as any other character outside the allowed set.

Success: `202 Accepted`.

Errors:

- `400 INVALID_CLIENT_ERROR_REPORT`
- `403 CSRF_VALIDATION_FAILED`
- `429` when the caller's `client-errors` limit is spent

## Categories

Controller: `Services/CategoryApi/Planora.Category.Api/Controllers/CategoriesController.cs`

Gateway prefix: `/categories/api/v1/categories`

All routes require bearer auth. `POST`, `PUT` and `DELETE` also require the matching CSRF cookie/header pair in the Category pipeline.

| Method | Path | Success | Purpose |
|---|---|---|---|
| `GET` | `/` | `200` | list current user's categories |
| `POST` | `/` | `201` + `Location` | create category |
| `PUT` | `/{id}` | `200` | update category |
| `DELETE` | `/{id}` | `204` | delete category |

HTTP creation always uses the signed-in user. A body field cannot select
another owner. The internal `CreateCategory` RPC requires service authentication
and a nonempty `user_id`. If a user principal is present as well, it must agree
with that ID. A conflict returns `PermissionDenied` before insertion. The RPC
creates a category by name with the existing defaults. Update and deletion
remain HTTP-only.

On update, omitting `description` or sending `null` preserves its current value.
Send an empty string to clear it. A non-null description accepts up to 500 characters.

Successful category reads, creations and updates currently return an application result.
For example, the body for a successful update is

```json
{
  "value": {
    "id": "00000000-0000-0000-0000-000000000000",
    "userId": "00000000-0000-0000-0000-000000000000",
    "name": "Work",
    "description": "Work tasks",
    "color": "#007BFF",
    "icon": "Briefcase",
    "displayOrder": 0,
    "createdAt": "2026-05-03T12:00:00Z",
    "updatedAt": null
  },
  "isSuccess": true,
  "isFailure": false,
  "error": null
}
```

`GET /` returns the array of `CategoryDto` under `value`. The client unwraps
the result with `parseApiResponse` before passing the list to `toCategoryList`.

Create body:

```json
{
  "userId": null,
  "name": "Work",
  "description": "Work tasks",
  "color": "#007BFF",
  "icon": "Briefcase",
  "displayOrder": 0
}
```

The controller overwrites `userId` with current user context by sending `UserId = null` to the handler.

Validation:

- `name` required, max 50;
- `description` max 500;
- `color` on creation defaults to `#000000` when omitted or null. Otherwise it must be
  `#` plus six hexadecimal digits. Empty and whitespace-only strings return `400 VALIDATION.INVALID_INPUT`.

For `PUT /{id}`, the route selects the category. Its owner can update individual fields.
A body of `{"color":"#654321"}` preserves the stored icon. Use `{"icon":null}` to clear it
or `{"icon":"calendar"}` to replace it. Either icon update can also include a new color.

The controller maps handler failures before serializing a result. For `PUT` and
`DELETE`, an unknown or deleted ID returns `404` with `CATEGORY_NOT_FOUND`.
A different owner receives `403` with an empty body. A missing user context
on a list query returns `401`. Query, create and update storage failures
return `500` with `QUERY_FAILED`, `CREATE_FAILED` or `UPDATE_FAILED`. The
existing delete failure contract returns `400` for `DELETE_FAILED`. Errors
with a body expose `code` and `message` at the top level.

## Todos

Controller: `Services/TodoApi/Planora.Todo.Api/Controllers/TodosController.cs`

Gateway prefix: `/todos/api/v1/todos`

All routes require bearer auth.

| Method | Path | Success | Body type | Purpose |
|---|---|---|---|---|
| `GET` | `?pageNumber=1&pageSize=10&status=&categoryId=&isCompleted=&includeSubtasks=false&completedFrom=&completedTo=` | `200` | `PagedResult<TodoItemDto>` | list own and friend-visible todos |
| `GET` | `/public?pageNumber=1&pageSize=10&friendId=` | `200` | `ApiResponse<PagedResult<TodoItemDto>>` | list public or directly shared friend todos |
| `GET` | `/category-counts` | `200` | `CategoryTaskCountDto[]` | open top-level tasks per caller category (the category cards' counts) |
| `GET` | `/friend-affinity` | `200` | `FriendAffinityDto[]` | rank current friends by explicitly shared tasks in both directions |
| `GET` | `/{id}` | `200` | `TodoItemDto` | get one todo |
| `POST` | `/` | `201` + `Location` | `TodoItemDto` | create todo |
| `PUT` | `/{id}` | `200` | `TodoItemDto` | update todo — a field-wise merge, not a replace |
| `DELETE` | `/{id}` | `204` | — | soft-delete a task and its whole subtask subtree |
| `PATCH` | `/{id}/hidden` | `200` | `TodoHiddenResponseDto` | owner hidden toggle |
| `PATCH` | `/{id}/viewer-preferences` | `200` | `ViewerPreferenceResponseDto` | non-owner viewer hidden/category/completion preference (viewer reopen allowed unless author completed globally — see below) |
| `POST` | `/{id}/join` | `200` | `TodoItemDto` | join task as a worker |
| `POST` | `/{id}/leave` | `204` | — | leave task (stop being a worker) |
| `POST` | `/{id}/duplicate` | `201` + `Location` | `TodoItemDto` | duplicate a task into a fresh active copy (any participant) |
| `GET` | `/{id}/subtasks` | `200` | `TodoItemDto[]` | list a task's subtasks (anyone with parent access) |
| `POST` | `/{id}/subtasks` | `201` + `Location` | `TodoItemDto` | create a subtask (owner **or any participant**; category/visibility inherited) |

`GET /public` is the only Todo route that returns the `ApiResponse` envelope — its controller action
hands the filter an unopened `Result<T>`, so the page sits under `data`. Every other route on this
table unwraps itself and answers with the bare DTO.

> **Comments (the task timeline) moved to the Collaboration service** — see the
> [Collaboration](#collaboration) section. The old `/{id}/comments*` and `/{id}/genesis`
> routes under `/todos/api/v1/todos` no longer exist.

### Todo status codes and error bodies

Two different failure paths serve this controller, and they produce different bodies.

Handlers **throw** for every access and existence failure. The exception middleware turns those into
the `ApiResponse` failure envelope with `Content-Type: application/problem+json`:

| Thrown by a handler | Status | `error.code` |
|---|---:|---|
| `EntityNotFoundException` — task missing, soft-deleted, or a subtask where one is not addressable | `404` | `NOT_FOUND.RESOURCE` |
| `ForbiddenException` — no access, non-friend, foreign category, non-owner editing more than `status` | `403` | `AUTHORIZATION.FORBIDDEN` |
| `BusinessRuleViolationException` — worker capacity full, owner leaving their own task | `409` | `BUSINESS.RULE_VIOLATION` |
| `InvalidValueObjectException` — `requiredWorkers` out of range, due-range inversion | `400` | `VALIDATION.INVALID_INPUT` |
| FluentValidation failure on the command | `400` | validator's code |
| gRPC `Unavailable` from Category or Auth | `503` | `INFRASTRUCTURE.*` |

Handlers **return** a failure `Result` only for the two per-viewer conflicts below, and the controller
writes those with `BadRequest(result.Error)` — so they arrive as **`400` with the bare `Error`
object**, not the envelope, regardless of how conflict-shaped they are:

| `code` | Route |
|---|---|
| `OWNER_MUST_USE_HIDDEN_ENDPOINT` | `PATCH /{id}/viewer-preferences` called by the owner |
| `INVALID_VIEWER_PREFERENCE_REQUEST` | `PATCH /{id}/viewer-preferences` with no field set |
| `AUTHOR_ALREADY_COMPLETED` | `PATCH /{id}/viewer-preferences` and `PUT /{id}` viewer-reopen |
| `AUTH_REQUIRED`, `NOT_FRIENDS`, `QUERY_FAILED` | `GET /public` (these three go through the filter instead, so they arrive as an envelope) |

The `[ProducesResponseType]` attributes on `TodosController` advertise `403`/`404` on some actions
whose own failure branch writes `400`. Trust the table above: the `403`s and `404`s really do come
from the middleware, not from those branches.

### List filters

Use `categoryId=<guid>` for one category or repeat `categoryIds=<guid>&categoryIds=<guid>`
for multiple categories. Both parameters contribute to the same set. A match in any selected
category counts. For shared tasks only the viewer's own assignment counts. The server applies
this filter before calculating `totalCount` and selecting a page, including in the completed archive.

`status` accepts a **comma-separated list** (`status=Todo,InProgress`). Each entry is parsed
case-insensitively with spaces stripped, and an unparseable entry is dropped rather than rejected —
`status=nonsense` is the same request as no filter at all.

On successful completed-list reads (`isCompleted=true`), Todo exposes
`X-Completed-Task-Retention`. A decimal integer gives the effective window in days.
`paused` covers disabled retention, a disabled completed-task policy or dry run.
An absent or invalid header means the window is unknown. A cutoff indicates
eligibility for the next cleanup pass. The list response body stays unchanged.

For the active list (`GET /todos/api/v1/todos?status=Todo,InProgress&isCompleted=false`),
the server applies these ordering keys in SQL before pagination:

1. Band ascending: urgent (0), High priority (1), shared (2), regular (3). Urgent means
   `Status != Done` and either `Priority == Urgent` or `DueDate < nextViewerDay`, where
   `nextViewerDay` is the stored form (midnight UTC) of the day after the viewer's today — see
   [Viewer time zone](#viewer-time-zone); without the header it is the start of tomorrow UTC.
   A shared task has `IsPublic` or any direct shares;
   a High-priority shared task belongs to band 1.
2. Effective hidden state ascending: open before hidden **within each band**.
3. Working state descending — the viewer's own work: `Status == InProgress` for the owner;
   membership in `Workers` for another viewer. A masked row (below) is never working.
4. Day ascending, on the viewer's calendar: before today (0), today (1), tomorrow (2), later or
   undated (3).
5. Up to tomorrow: `Priority DESC`, then `DueDate ASC`. Later and undated: `DueDate ASC` with
   `NULL` last, then `Priority DESC`.
6. Masked rows after the others; `CreatedAt DESC` for the others.
7. `Id ASC` as the stable tie-breaker.

These are the client's keys (`sortTasks`, `frontend/src/utils/sort-tasks.ts`) applied to what the
caller is sent. A hidden row is sent without its due date, so it sorts as undated (day 3, by
priority); a masked row — hidden, and someone else's or with an audience (`HiddenTodoDtoFactory`) —
is sent without status, work or creation time, so none of those order it, and masked rows that tie
go by `Id`. A page of the Dashboard therefore holds exactly the tasks Tasks shows in that place, and
the position of a hidden task tells nothing about its date or when it was made.
`tests/fixtures/active-list-order.json` holds one list and its expected order; the PostgreSQL suite
and the client's contract test both reproduce it (`docs/testing.md`).

Effective hidden state uses the owner's `Hidden` flag for their own tasks, plus the caller's
`HiddenByViewer` preference for tasks with an audience (`IsPublic` or any direct shares);
another owner's `Hidden` flag does not hide a shared task for the caller.

`revealHidden` (default `false`) changes only the projection of hidden rows in
`GET /todos/api/v1/todos`. With `revealHidden=true`, the palette and category-detail list receive the normal
`TodoItemDto` with `hidden: true`: real title, description, dates, tags, viewer category and worker
metadata, subject to the ordinary sharing and viewer-specific DTO rules. Access checks, filters,
ordering, totals, paging and completed-archive exclusions are unchanged; the flag cannot add an
otherwise inaccessible task. The palette and category-detail list blur hidden rows until reached
for. Ordinary task feeds omit the flag; detail reads retain their usual redaction behavior.

`includeSubtasks` (default `false`) is the only way to see subtasks in a task list: every list query
filters to `parentTodoId == null` unless it is set. Only the compatibility dashboard fetch against
an older API opts in. Current `owner-stock.v2` statistics always exclude subtasks.
`GET /public` also excludes subtasks.

`completedFrom` / `completedTo` are an **optional, inclusive completion-date window** (ISO 8601
instants) used by the completed archive's "find a task by roughly when it was finished" search. Each
bound is normalized to UTC server-side and compared against `CompletedAt`; either may stand alone
(open-ended on the missing side). A friend's task the caller completed only for themselves has no
`CompletedAt` until its owner closes it and is compared by the caller's own completion time instead; any
other task with no completion time is excluded the moment either bound is set. The bounds combine with `isCompleted=true` and the other filters. The frontend sends the local
day edges (start-of-day → end-of-day) so a single calendar day matches every task finished that day
regardless of the stored time-of-day.

Ordering is newest-first by `createdAt`, except when the query asks only for completed tasks
(`isCompleted=true`, or a `status` list containing nothing but `Done`) — then it is newest-first by
`completedAt` (for a friend's task the caller completed only for themselves, the caller's own completion
time), falling back to `updatedAt` and `createdAt`.

`completedAt` in a list row is when the task became completed **for the caller**: the owner's global
completion, or — while the owner has not closed it — the moment the caller completed it for themselves
(`isCompletedByViewer: true`, `ownerCompleted: false`). The completed archive's deletion countdown and the
retention pass both count from it. The `PUT /{id}` viewer-completion response reports it the same way.

Completed-only requests exclude masked shared/public tasks before counting and paging:
viewer-hidden preferences (including personal completions past the retention window) and the owner's
legacy global hidden flag keep those rows out of the archive, so they never appear as "Hidden task"
placeholders there. Personal completion stays set, so
retention-hidden tasks do not return to Active. A private owner's hidden completed task
remains readable; another owner's legacy global hidden flag does not hide their task from
a viewer. Active/mixed lists retain the existing hidden-task projection.

### `GET /category-counts`

The count on each category card, for every category at once instead of one list request per
category. Each `openCount` equals the `totalCount` of
`GET /todos/api/v1/todos?categoryId={categoryId}&isCompleted=false`: the same access rule, top-level
tasks only, nothing globally done and nothing the caller completed for themselves. Hidden tasks count,
as they appear in the active list. The caller's own task counts under its stored category; a friend's
shared task counts under the category the caller filed it in, and nowhere until they do. Categories
with no open task are omitted — read a missing id as `0`.

```json
[
  { "categoryId": "3f1c9a52-7d0e-4b7a-9a61-2f4c8e0b5d11", "openCount": 4 },
  { "categoryId": "a8e2d417-0c3b-4f6e-8d29-71b5c6e9f034", "openCount": 1 }
]
```

### `GET /friend-affinity`

Returns a bare JSON array for the authenticated caller's current accepted friends. Friends with no
qualifying interaction are omitted; clients treat a missing friend as zero affinity.

```json
[
  { "friendId": "3f1c9a52-7d0e-4b7a-9a61-2f4c8e0b5d11", "score": 3.42, "sharedByMe": 4, "sharedWithMe": 2 }
]
```

Only non-deleted, top-level tasks with `isPublic == false` count. All friends tasks are excluded,
including legacy public tasks and frozen snapshots with explicit stored shares. Completed and hidden
tasks still count, regardless of viewer preferences. `sharedByMe` counts the caller's tasks with an
explicit share naming that friend; `sharedWithMe` counts that friend's tasks explicitly shared with
the caller. Former friends, non-friends and shares between other people contribute nothing.

Each qualifying task contributes `1 / (1 + ageDays / 30)`, where
`ageDays = max(0, (UtcNow - (updatedAt ?? createdAt)).TotalDays)`. One UTC instant is used for the
whole response, fractional days count, and future timestamps have age zero. Weights from both
directions are summed with decimal arithmetic, then rounded to two decimal places (midpoints away
from zero). There is no age cutoff: an old interaction remains in the counts and the response even
if its returned score rounds to `0`.

Order is returned `score` descending, then `sharedByMe + sharedWithMe` descending, then `friendId`
ascending. A single untracked SQL query projects only task id, owner, last activity and share recipient;
grouping and scoring happen in memory without loading task content.

### Which fields are populated on which read

`TodoItemDto` is one record served by nine handlers, and four of its members are explicitly
`Ignore()`d in the AutoMapper profile (`Services/TodoApi/Planora.Todo.Application/DTOs/TodoItemDto.cs`)
because they cannot be read off the entity — they are resolved live, and only by the handlers that
need them. On every other endpoint the field is present in the JSON at its **zero value**, which is
indistinguishable from "this task genuinely has none". A client that reads `workers: []` off a list
row and concludes nobody is working on the task is wrong.

| Field | Populated by | Value everywhere else |
|---|---|---|
| `workers` (`[{ userId, name, avatarUrl }]`) | `GET /{id}/subtasks` only — resolved from Auth in the same batch call as the author labels, ordered oldest-join first | `[]` |
| `authorName`, `authorAvatarUrl` | `GET /{id}/subtasks` (batch lookup keyed by `createdByUserId ?? userId`) and `POST /{id}/subtasks` (from the caller's own JWT — the creator is the caller) | `null` |
| `openSubtaskCount` | `GET /todos` and `GET /todos/{id}` use a grouped count. An owner editing a visible parent also receives the count in `PUT /todos/{id}`. Subtasks and masked tasks return `0`. | `0` |

Two consequences worth stating plainly:

- **Worker identities do not exist outside the subtask read.** A top-level task carries only
  `workerUserIds` and `workerCount`. That is why the frontend resolves worker names client-side from
  the already-loaded friend list (`frontend/src/components/todos/edit-todo-modal/modal.tsx`) instead
  of reading `workers` — enriching a 100-row page server-side would be an identity lookup per task.
- **Author labels do not exist outside subtask reads either.** The Auth batch call is failure-tolerant:
  if Auth is down the read still succeeds and the labels are simply `null`.

The detail response keeps the author's status and global completion. A reader who has finished
their part can therefore receive `isCompletedByViewer: true` together with `isCompleted: false`.
Use the completed list for that reader's effective completion date and archive position.

Three more fields depend on the read path.

| Field | Populated by | Value everywhere else |
|---|---|---|
| `isCompletedByViewer` | Unmasked non-owner rows in `GET /todos` and `GET /todos/{id}`, plus the `PUT /{id}` viewer-completion path | `null` for owner reads and masked rows |
| `categoryName` / `categoryColor` / `categoryIcon` | `GET /todos`, `GET /todos/{id}`, `GET`/`POST /{id}/subtasks`, `POST /todos`, `POST /{id}/duplicate`, and `PUT /{id}` for the owner | `null` — `POST /{id}/join` does no category lookup at all, and every non-owner branch of `PUT /{id}` blanks `categoryId` along with the three labels, because the owner's category is not the viewer's to see |
| `authorCategoryName` / `authorCategoryColor` / `authorCategoryIcon` | `GET /todos` and `GET /todos/{id}`, and only for a task the caller does not own | `null` |

`GET /public` is the thinnest projection of all: it hides the owner's `categoryId` (always `null`),
and drops `dueDateStart`, `createdByUserId`, `parentTodoId`, `isCompletedByViewer` and every field in
both tables above. It does carry `ownerCompleted`, `workerCount`, `workerUserIds`, `requiredWorkers`
and the viewer-relative `isWorking`.

Create body:

```json
{
  "userId": null,
  "title": "Pay bills",
  "description": "Electricity and internet",
  "categoryId": "00000000-0000-0000-0000-000000000000",
  "dueDate": "2026-05-10T12:00:00Z",
  "dueDateStart": "2026-05-08T12:00:00Z",
  "expectedDate": "2026-05-09T12:00:00Z",
  "priority": 3,
  "isPublic": false,
  "sharedWithUserIds": [],
  "requiredWorkers": 3
}
```

The all-zero GUID stands in for a real id in these examples, but it is not inert: both create and
update read `00000000-0000-0000-0000-000000000000` in `categoryId` as "no category", the same as
`null` on create and as an explicit clear on update.

`userId` is overwritten with the caller's JWT subject before the command reaches the handler; send
`null` or omit it. `dueDate` is the estimated-completion date — a single target date, or the
**later** bound (deadline) of an interval. `dueDateStart` is the optional **earlier** bound: omit it
(or send `null`) for a single date; when present it must be `≤ dueDate`. A create never sets
`actualDate` or `status`; a new task starts `Todo`.

Direct sharing (`isPublic: false`) accepts at most **12 distinct, non-empty**
`sharedWithUserIds`. Duplicate IDs and `Guid.Empty` do not count. POST and PUT return `400`
with `A task can be shared with at most 12 friends` when this limit is exceeded. On PUT,
the cap applies only when the list is supplied and the resulting task is direct-shared;
omitting `isPublic` uses the stored mode after authorization. All friends (`isPublic: true`)
has no audience limit and uses the server's frozen friend snapshot instead of client IDs.
Existing larger audiences remain readable; metadata-only updates, audience synchronization
and inherited subtask audiences keep working. gRPC writes report the same validation failure
as `InvalidArgument`.

`priority` must be sent as a **number**: `VeryLow` = 1, `Low` = 2, `Medium` = 3 (the default),
`High` = 4, `Urgent` = 5. No service registers a `JsonStringEnumConverter`, so `"priority": "Medium"`
fails model binding. The DTO nonetheless **returns the name** as a string — the AutoMapper profile
projects `Priority.ToString()`. Task creation, subtask creation and updates reject numeric values
outside 1–5 with HTTP 400 before any write. Omission defaults to 3 on creation and leaves the
stored value unchanged on update. This also applies to legacy rows with an unknown priority,
returned as a numeric string. The editor displays these as “Unset” and omits the field on other
edits. Explicitly choosing a supported level repairs the value. Duplicating an accessible task
with an unknown priority returns HTTP 400 (`INVALID_PRIORITY`) until its owner corrects it.

Update body fields are optional:

```json
{
  "title": "Updated title",
  "description": "Updated description",
  "categoryId": null,
  "dueDate": "2026-05-10T12:00:00Z",
  "dueDateStart": "2026-05-08T12:00:00Z",
  "clearDueDate": false,
  "expectedDate": null,
  "actualDate": null,
  "priority": 4,
  "isPublic": true,
  "sharedWithUserIds": ["00000000-0000-0000-0000-000000000000"],
  "status": "InProgress",
  "requiredWorkers": 3,
  "clearRequiredWorkers": false
}
```

### `PUT /todos/api/v1/todos/{id}` is a merge, not a replace

The handler tests each field of `UpdateTodoCommand` on its own and applies only the ones that carry a
value. **An omitted field leaves the stored value alone.** There is no branch that writes a default
over an unsent field, so a body of `{ "priority": 4 }` changes the priority and nothing else.

What that means per field — and, where a field can be cleared, how:

| Field | Omitted / `null` | Cleared by |
|---|---|---|
| `title` | unchanged (empty string is also treated as unchanged, so a title can never be blanked here) | — |
| `description` | unchanged | `""` — the check is `!= null`, so an empty string writes an empty description |
| `categoryId` | unchanged | `"00000000-0000-0000-0000-000000000000"` (all-zero GUID) |
| `dueDate`, `dueDateStart` | unchanged | `clearDueDate: true` — wipes both bounds together |
| `expectedDate`, `actualDate` | unchanged | nothing: these have no clear flag and cannot be removed through this endpoint |
| `priority`, `isPublic`, `requiredWorkers` | unchanged | `clearRequiredWorkers: true` for the last one |
| `sharedWithUserIds` | unchanged | `[]` — a non-null array **replaces** the whole audience |
| `expectedSharedWithUserIds` | legacy edit | the prior direct audience from the loaded task, or `[]` for no prior direct audience |
| `expectedIsPublic` | boolean, optional for compatibility | the mode before this edit, including when both the old and new direct lists are empty |
| `status` | unchanged (empty string too) | — |

Send `expectedIsPublic` and `expectedSharedWithUserIds` when changing the audience. A changed mode or direct list returns a conflict. Omit both lists and the expected mode on unrelated
edits. The server compares the previous direct audience as a set. A changed set returns
`409 TODO_AUDIENCE_CHANGED`. Refresh and ask the owner to confirm the new selection.
For All friends → direct, send `[]` as the expected direct audience. The frozen public
snapshot is server-owned. Adding a person whose current friendship started after task
creation requires the expected list. An unchanged direct list never renews old grants.

`clearDueDate` and `clearRequiredWorkers` exist because `null` already means "unchanged" for those
fields, leaving no way to express "remove it". They are the explicit erase signal, and they win over
any value sent alongside them.

The owner's editor omits `status` on field saves. Replaying a status from a stale card
can reopen or complete a task that changed elsewhere. Explicit work and completion
actions still change the status. The editor uses `todoToOwnerPayload` for its initial
comparison. When reopened during an earlier save, it sends only the groups of fields
edited since that snapshot. A note edit can clear the description with an empty string.

When updating a named audience, an empty `sharedWithUserIds` array removes the named
shares. For a public task the server manages the frozen audience. Omit unrelated
fields on partial updates and send date bounds together when changing a range.

A **non-owner** with friend-visible access may send `status` and nothing else. Any other field in the
body — including `clearDueDate` or `clearRequiredWorkers` set to `true` — is rejected with `403`
before anything is written. On a top-level task their `status` change does not touch the owner's
record: it writes `UserTodoViewPreference.CompletedByViewer` instead, and the response reports
`isCompletedByViewer` with `categoryId` and the category labels blanked. On a **subtask** the same
call is global — subtask completion lives on the entity and is the same for every viewer, so a
collaborator marking a subtask done marks it done for everyone.

A **subtask** rejects `categoryId`, `isPublic`, `sharedWithUserIds`, both due-date fields,
`expectedDate` and both `requiredWorkers` fields with `403` — it inherits all of them from its parent.
Its owner, or the collaborator who created it, may still change `title`, `description`, `priority` and
`status`.

Rules:

- title required on create, max 200 for a regular task; **subtask titles allow up to 1500** (a subtask's whole content lives in its title — see `POST /todos/{id}/subtasks`). The shared update endpoint (`PUT /todos/{id}`) also accepts up to 1500 because subtask renames go through it;
- description optional, max 2000 (validators and the EF column agree);
- expected date cannot be after due date;
- `dueDateStart` (interval start) requires `dueDate` to be set and must be `≤ dueDate`; the later bound is always the deadline. On update, a bare `dueDate: null` means **unchanged** (the full-payload autosave always sends it) — send `clearDueDate: true` to actually remove the date/interval, mirroring `clearRequiredWorkers`;
- category must belong to current user;
- shared users must be accepted friends;
- `isPublic` marks a frozen All friends audience. The server selects accepted friends when enabled; unchanged public updates preserve the snapshot, and private-to-public updates ignore client IDs and take a fresh snapshot. Direct shares require current accepted friendship;
- non-owner friend-visible viewer can only change `status`;
- `requiredWorkers` must be ≥ 1 when set, and **whenever the task has any direct shares** it cannot
  exceed `1 + sharedWith.Count` (the owner occupies one slot). All friends creation and mode
  transitions clear capacity; its stored audience is not a capacity denominator. Lowering it evicts the
  most-recently-joined workers until the count fits;
- set `clearRequiredWorkers: true` to remove the capacity limit on update.

`status` on the wire is asymmetric. **Accepted on input**, case-insensitively and with spaces
stripped: `todo`, `pending`, `inprogress`, `done`, `completed`. An unrecognised value is **ignored**,
not rejected — the task keeps its status and the call still returns `200`. **Returned in the DTO** is
the display form: `"Todo"`, `"In Progress"` (with a space) or `"Done"`. A client that round-trips
`status` gets `"In Progress"` back, which parses correctly on the way in again.

On an owner edit (including a subtask edited by its creator), a non-null
`actualDate` completes the item even without a status. Supplying `Done` as
well produces a single completion. The activity, participant notifications
and live update are saved together with the task. Correcting a completed
item's date keeps its completion timestamp and sends only a live update.
An explicit `Todo` retains the supplied date and leaves the item open.
Other viewers cannot set `actualDate`.

`TodoItemDto` worker fields: `requiredWorkers`, `workerCount`, `isWorking`,
`workerUserIds` and `workers`. The complete response example is below.

On a **top-level task the owner is never counted**: they are implicitly the primary worker and hold
no worker row, so `workerCount` and `workerUserIds` cover collaborators only. Capacity follows from
that — a task with `requiredWorkers: 3` is full at `workerCount == 2`, because the owner already
occupies one of the three slots. On a **subtask** every participant including the owner opts in
individually, so the owner does appear in both fields.

`isWorking` is viewer-relative and computed differently per endpoint, so do not read it as a property
of the task:

| Endpoint | `isWorking` means |
|---|---|
| `GET /todos`, `GET /todos/{id}`, `GET /public` | the caller is a **non-owner** holding a worker row — always `false` for the owner of a top-level task, even though they are working on it |
| `GET /{id}/subtasks` | the caller holds a worker row, owner included |
| `POST /{id}/join` | always `true` — including the owner short-circuit, where no row was written |

`TodoItemDto` subtask aggregate: `openSubtaskCount`.

- `openSubtaskCount` counts undeleted children whose status differs from `Done`.
  The list and detail queries group counts by parent. On an owner update of a
  visible parent, the handler counts children already loaded for category or
  audience changes. Otherwise it reads the count for that parent before saving.
  The result reflects the children at the time of the read. A subtask, a masked
  task or an endpoint without this enrichment returns `0`.
- An owner who hides a shared parent can still have an earlier edit in flight.
  The update response applies the same masking rule as the normal detail read,
  retaining the owner's category without revealing the title or subtask count.

Hidden toggle body — owner only, `403` for anyone else:

```json
{ "hidden": true }
```

The response is **not** a `TodoItemDto`. It is `TodoHiddenResponseDto`:

```json
{
  "id": "00000000-0000-0000-0000-000000000000",
  "hidden": true,
  "categoryName": "Work",
  "categoryId": "00000000-0000-0000-0000-000000000000"
}
```

Where the flag is written depends on the task's audience. A task that is public or has any direct
share stores the owner's hidden state in their own `UserTodoViewPreference` row — and clears any
legacy global `Hidden` flag on the way, so an old value cannot leak to other viewers. A task with no
audience at all sets `TodoItem.Hidden` directly.

Viewer preference body (non-owner only; the owner gets `OWNER_MUST_USE_HIDDEN_ENDPOINT`):

```json
{
  "hiddenByViewer": true,
  "viewerCategoryId": "00000000-0000-0000-0000-000000000000",
  "updateViewerCategory": true,
  "completedByViewer": true
}
```

- `completedByViewer: true` marks the shared/public task done **for this viewer only** (writes
  `UserTodoViewPreference.CompletedByViewer` and `CompletedByViewerAt`; never touches the owner's task
  fields) and ends the viewer's participation: their worker row is removed in the same save, as on the
  `PUT /{id}` status path.
- `completedByViewer: false` (reopen) is **allowed** — a viewer may return *their own* completion to
  active — **unless the author has completed the whole task globally** (`Status == Done`). In that
  case the task is closed for everyone and the request fails with
  `{ "code": "AUTHOR_ALREADY_COMPLETED" }` ("Автор уже отметил задачу выполненной …"); the viewer's
  path on an author-closed task is `POST /{id}/duplicate`. The same rule is enforced on the
  `PUT /todos/{id}` status path (a non-owner sending `status: "todo"`), so neither route can bypass it.
- At least one of `hiddenByViewer`, `updateViewerCategory` or `completedByViewer` must be present, or
  the call fails with `INVALID_VIEWER_PREFERENCE_REQUEST`. `viewerCategoryId` is only read when
  `updateViewerCategory` is `true`, which is how "set my category to none" (an all-zero GUID or
  `null`) is told apart from "leave my category alone".
- The category, when set, must belong to the **caller**, not the task's author — a foreign one is
  `403`.

The response is `ViewerPreferenceResponseDto`, not a `TodoItemDto`:

```json
{
  "todoId": "00000000-0000-0000-0000-000000000000",
  "hiddenByViewer": true,
  "viewerCategoryId": "00000000-0000-0000-0000-000000000000",
  "completedByViewer": true,
  "ownerCompleted": false
}
```

- It carries **`ownerCompleted`** — the author's real completion truth (the entity's global
  `Status == Done`), independent of any per-viewer completion. Clients use it to show the correct
  reopen affordance and avoid sending a request the server will reject. `TodoItemDto` carries the
  same field, mapped straight from the entity, on every read that goes through the AutoMapper profile.

### Complete Todo Response

An ordinary private, top-level task returned by `GET /todos/{id}` has the
following complete [`TodoItemDto`](../Services/TodoApi/Planora.Todo.Application/DTOs/TodoItemDto.cs) members. Nullable enrichment
values and empty arrays below are intentional. Other endpoints use the same
DTO with the projection differences described above.

```json
{
  "id": "11111111-1111-1111-1111-111111111111",
  "userId": "22222222-2222-2222-2222-222222222222",
  "createdByUserId": null,
  "title": "Pay bills",
  "description": null,
  "status": "Todo",
  "categoryId": null,
  "dueDate": null,
  "dueDateStart": null,
  "expectedDate": null,
  "actualDate": null,
  "priority": "Medium",
  "isPublic": false,
  "hidden": false,
  "isCompleted": false,
  "completedAt": null,
  "isOnTime": null,
  "delay": null,
  "tags": [],
  "createdAt": "2026-10-06T12:00:00Z",
  "updatedAt": null,
  "categoryName": null,
  "categoryColor": null,
  "categoryIcon": null,
  "authorCategoryName": null,
  "authorCategoryColor": null,
  "authorCategoryIcon": null,
  "sharedWithUserIds": [],
  "hasSharedAudience": false,
  "isVisuallyUrgent": false,
  "requiredWorkers": null,
  "workerCount": 0,
  "isWorking": false,
  "workerUserIds": [],
  "workers": [],
  "isCompletedByViewer": null,
  "ownerCompleted": false,
  "parentTodoId": null,
  "openSubtaskCount": 0,
  "authorName": null,
  "authorAvatarUrl": null
}
```

`workers` contains `TodoWorkerDto` objects with exactly `userId`, `name` and
`avatarUrl`; name/avatar are nullable and resolved from Auth. `delay` is a
nullable serialized .NET `TimeSpan` string. Dates use the serializer's
ISO 8601 representation; the presence of `Z` depends on the value's `DateTime` kind.

### `POST /{id}/join`

Join the task as a worker. A non-owner requires current accepted friendship and a stored share; only legacy public rows without a snapshot retain dynamic friend visibility. This is the same access rule as list, detail and comment access. Non-owner public responses redact audience IDs.

The call is **idempotent**, and two cases that look like errors are not:

- Joining a task you already work on returns `200` with the current state, not a conflict.
- The **owner** of a top-level task gets `200` with `isWorking: true` without a worker row being
  written — the owner is implicitly the primary worker and never holds one.
- A **subtask** is different: its in-work state is per-user for everybody, the owner included, so an
  owner joining a subtask really does take a worker row.

Success `200`: the updated `TodoItemDto` with `isWorking: true`. Category labels are not resolved on
this path, so `categoryName` / `categoryColor` / `categoryIcon` come back `null`.

Errors: `403` if the task is not visible to the caller or friendship is missing; `404` if the task
does not exist; `409 BUSINESS.RULE_VIOLATION` when the task is already at `requiredWorkers` capacity.
A capacity race is caught a second time at the database: joining touches the parent row so the loser
of two simultaneous joins fails the optimistic-concurrency check rather than overfilling the task.

### `POST /{id}/leave`

Leave a task. The owner of a top-level task cannot leave it (`409`), because they were never a worker
row to begin with; the owner of a **subtask** can, since subtask membership is per-user for everyone.

Success `204 No Content`, with no body.

Errors: `404` if the task does not exist **or the caller holds no worker row on it** — the domain
raises `EntityNotFoundException` for the missing membership, so a redundant leave is a `404`, not a
no-op; `409` for a top-level owner trying to leave.

### `POST /{id}/duplicate`

Duplicate a task into a brand-new **active** task owned by the caller. **Open to any participant** —
the owner, or a friend who can see the task (public or directly shared) — so a non-owner can fork a
author-completed task instead of reopening it (viewers may reopen their own completion while the author has not completed globally). The server authors
the copy and copies the task's content — title, description, priority, category (re-validated against
the duplicator; dropped if not theirs or since-deleted), visibility (`isPublic`), shared audience
(re-validated against the **duplicator's** current friendships — others dropped), tags, and
`requiredWorkers`. It deliberately does **not** copy any of the dates (`dueDate`, `dueDateStart`,
`expectedDate`, `actualDate`), the completion state (the copy starts active), or the **branch**
(comments / subtasks). The copy emits the same `TaskCreatedIntegrationEvent` a normal create does, so
the new branch's "created" system comment and all participant notifications fire.

No request body. Success `201 Created`: the new `TodoItemDto` (with category info populated). Errors:
`403` if the caller cannot access the task (not the owner and not a friend who can see a public/shared
task); `404` if the task does not exist or is a subtask (subtasks have no standalone existence to
duplicate); `400` with `A task can be shared with at most 12 friends` if the direct audience
still contains more than 12 friends after revalidation; `503` if the Category/Auth gRPC checks
are unavailable. All friends duplicates have no audience limit.

### Subtasks

A subtask is a `TodoItem` with `parentTodoId` set. It inherits its parent's category, `isPublic` flag
and shared audience, and re-inherits them whenever the parent's change; it never has dates of its own.
The branch endpoints `GET` and `POST /{id}/subtasks` resolve that inherited
category under the parent owner's ID, including when a collaborator creates a step.
This does not assign a category to the collaborator's personal copy of the parent.
Subtasks are excluded from every task list unless `includeSubtasks=true`, and cannot nest — a subtask
may not have subtasks.

`GET /{id}/subtasks` returns a plain `TodoItemDto[]` (no paging). Access mirrors `GET /{id}`: the
owner, or a friend who can see a public/shared parent. `404` when the parent does not exist **or is
itself a subtask**; `403` when the caller has no access. This is the only read that resolves live
identities — `workers[]`, `authorName` and `authorAvatarUrl` — in one batched Auth call per request.
The call is failure-tolerant: if Auth is unavailable the subtasks still come back and the labels are
`null`.

The author shown for a subtask is whoever **added** it (`createdByUserId`), not the parent's owner —
a collaborator's subtask is filed under the parent owner for access purposes but attributed to its
creator. Rows created before `createdByUserId` was recorded fall back to `userId`.

`POST /{id}/subtasks` is open to the **owner or any participant** who can see the parent, because
collaborators contribute steps to a task they are working on. The parent id comes from the route; any
`parentTodoId` in the body is overwritten.

```json
{ "title": "Call the supplier", "description": null, "priority": 3 }
```

`title` is required and may run to **1500 characters** — a subtask's whole content lives in its title,
which is also why `PUT /todos/{id}` accepts 1500 (subtask renames go through it) while a regular task
is capped at 200 by the create validator. Success `201 Created`, with `authorName` /
`authorAvatarUrl` taken from the caller's own JWT claims, and the parent's category resolved for
display. Errors: `403` if the caller cannot see the parent or the parent is itself a subtask; `404`
if the parent does not exist.

Creating a subtask queues a branch refresh without adding a system comment. Todo queues
`subtask.added` for other members of the parent task’s current content audience. If Auth
cannot list accepted friendships, only the owner remains in that audience.

Deleting a parent soft-deletes its whole subtask subtree in the same unit of work. A subtask can also
be deleted on its own by its creator as well as by the parent's owner, and that removes exactly the
announcement comments it left in the parent's branch — not a branch of its own, which it never had.

Hidden shared/public todos may return a redacted `TodoItemDto`; see [`features.md`](features.md#shared-todos-and-hidden-viewer-preferences).

### The redacted shape of a hidden todo

When a task is hidden and either the viewer is not its owner or the task has an audience, the read
handlers return a **masked** `TodoItemDto` instead of the real one
(`Services/TodoApi/Planora.Todo.Application/Features/Todos/HiddenTodoDtoFactory.cs`). The list-only `revealHidden=true` option explicitly bypasses this
projection for the command palette; it does not change access or detail reads. The mask is not
a flag the client should interpret — the data is genuinely not in the response:

| Field | Masked value |
|---|---|
| `title` | `"Hidden task"` |
| `userId` | all-zero GUID for a non-owner; the real owner id for the owner |
| `status` | `""` |
| `isCompleted` | `false` |
| `createdAt` | `0001-01-01T00:00:00` (`DateTime.MinValue`) |
| `description`, `tags`, `sharedWithUserIds`, every date, every worker field | empty, null or zero |
| `ownerCompleted`, `isCompletedByViewer`, `openSubtaskCount` | `false` / `null` / `0` regardless of the truth |
| `hidden`, `isPublic`, `priority`, `hasSharedAudience`, `isVisuallyUrgent` | real values |
| `categoryId` + labels | the **viewer's own** category for the task, not the author's |

## Collaboration

Gateway prefix: `/collaboration/api/v1/comments`. All routes require bearer auth.

Collaboration owns the task **comment timeline**. It checks access through
`TodoService.CheckTaskCommentAccess` for reads, additions, updates and deletions.
A non-owner needs an accepted friendship and a stored share. Legacy public tasks without
a frozen audience allow current friends. Deletion also requires the comment author or
task owner. See [IDOR coverage](security-idor-coverage.md#known-findings-and-missing-regressions).

The pinned **"Author's Note"** (the task description) is **not** stored here. It is the single
source of truth on the task (`TodoItem.Description`, owned by Todo) and is synthesised into the
timeline on read from the same `CheckTaskCommentAccess` call (so it appears instantly, always
matches the task card, and is present for tasks created before this service existed). Edit the
description via the task itself (`PUT /todos/api/v1/todos/{id}`), not through a comment endpoint.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/{taskId}?pageNumber=1&pageSize=50` | get a page of the task timeline, starting with the Author's Note when present |
| `POST` | `/{taskId}` | add a comment, optionally as a **reply** quoting another comment/reply or a subtask |
| `PUT` | `/{taskId}/{commentId}` | edit a regular comment (author only) |
| `DELETE` | `/{taskId}/{commentId}` | soft-delete a comment (author or task owner) |

### `GET /collaboration/api/v1/comments/{taskId}`

Get paginated comments for a task. The owner is allowed directly; a non-owner needs task visibility (public/shared) and friendship
with the owner — enforced by the Todo gRPC access check. The default page size is 50.

A nonblank task description supplies the first item on page 1 and uses one slot of the
normalised `pageSize`. Live stored comments follow in ascending `createdAt` order, with
ascending `id` breaking ties. A blank description leaves every slot available for comments.
Every page reports the total for the whole timeline, including the note when present.
For example, with a note, 50 stored comments and `pageSize=50`, page 1 returns the note and
49 comments, page 2 returns the last comment, and both report `totalCount=51` and `totalPages=2`.
A page past the end returns an empty `items` array with the same totals for an unchanged timeline.

Success `200`: `PagedResult<CommentDto>`.

`CommentDto` shape (wire-compatible with the former `TodoCommentDto` — the `todoItemId` field name
is kept so frontend timeline components are unchanged):

```json
{
  "id": "00000000-0000-0000-0000-000000000000",
  "todoItemId": "00000000-0000-0000-0000-000000000000",
  "authorId": "00000000-0000-0000-0000-000000000000",
  "authorName": "Alice",
  "authorAvatarUrl": null,
  "content": "Looks good!",
  "format": "plain",
  "revision": 0,
  "createdAt": "2026-05-10T14:00:00Z",
  "updatedAt": null,
  "isOwn": true,
  "isEdited": false,
  "isSystemComment": false,
  "isGenesisComment": false,
  "replyToType": null,
  "replyToId": null,
  "replyToAuthorId": null,
  "replyToAuthorName": null,
  "replyToAuthorAvatarUrl": null,
  "replyToPreview": null,
  "replyToDeleted": false,
  "sourceSubtaskId": null
}
```

`sourceSubtaskId` is an additive nullable UUID for identity-backed subtask activity.
It is absent on older responses and null on legacy activity, ordinary comments and
genesis entries. Clients associate completion attribution and deletion suppression
with this ID; display text and current subtask titles do not establish identity.

**Reply block** (`replyTo*` — all `null`/`false` on a plain comment): when the comment is a reply,
`replyToType` is `"comment"` (a user comment or another reply) or `"subtask"`, `replyToId` is the
quoted target's id and `replyToPreview` is a one-line excerpt of the quoted text. The 300 UTF-16
code unit limit includes the ellipsis. Truncation keeps complete Unicode scalar values in both
the stored snapshot and the live preview of an edited comment.
The quoted author (`replyToAuthorId` / `replyToAuthorName` / `replyToAuthorAvatarUrl`) is resolved
**live** from Auth on every read — the stored name is only a fallback. For **comment** targets the
preview is refreshed from the live target on read (edits propagate) and `replyToDeleted` flips to
`true` the moment the target is gone. Deleted targets and Markdown sources return no
preview text. For **subtask**
targets the preview is the title snapshot taken at reply time and `replyToDeleted` is maintained by
the `SubtaskDeletedIntegrationEvent` consumer. Reply chains are just replies whose target is itself
a reply — there is no nesting limit and no extra endpoint.

Account deletion has a separate rule. When Collaboration handles `UserDeletedIntegrationEvent`,
it soft-deletes the account's comments and detaches matching comment and subtask quotes.
The respondent's message stays intact and returns the plain comment fields above. This does
not change the respondent's edit time. Ordinary deletion retains the reference but hides the excerpt.

`isOwn` is `true` for a regular comment by the caller. The synthesised genesis is the exception: it is a system comment but reports `isOwn=true` to its task owner. `isEdited` is
`true` when `updatedAt > createdAt + 5 seconds` for a regular user comment; system comments
(including the synthesised genesis) never report `isEdited`.

System comments (`isSystemComment: true`) are materialised automatically from Todo task-lifecycle
integration events (created / completed / started / left). They have `authorId = Guid.Empty`,
`authorName = ""`, `isOwn = false`. The **genesis** entry (`isGenesisComment: true`, only on page 1)
is the synthesised Author's Note: it is **not stored** — its `content` is the live task description,
its author is the task owner, and its `id` equals the task id. Author identity (name + avatar) for
both regular comments and the genesis is resolved **live** from Auth (`GetUserProfilesBatch`, 60 s
cache) — never a stored copy, so a profile rename is reflected everywhere.

Errors: `401` missing/invalid bearer; `400 AUTH_REQUIRED` when an authenticated principal has no usable user context; `403` no access / non-friend; `404` task not found; `503` if the Todo
access check is unavailable.

### `POST /collaboration/api/v1/comments/{taskId}`

Add a comment with current task access. Collaboration stages the comment and its
sync and notification outbox records in one save. External delivery is asynchronous.

```json
{
  "content": "**Great** progress!",
  "format": "markdown-v1",
  "replyTo": { "type": "comment", "id": "00000000-0000-0000-0000-000000000000" }
}
```

`content` is required and limited to 2000 UTF-16 code units. Creating or editing
a comment with an embedded null character (U+0000) returns 400 for both formats.
The six literal characters `\u0000` in decoded text remain ordinary text.
The optional `format`
accepts `plain` (default) or `markdown-v1`. Markdown stores source with LF line endings,
including indentation. Plain text retains its legacy trimming behavior. Unknown formats
return 400. A new comment starts at `revision: 0`. The optional `replyTo` creates a
**reply** quoting the target. `type` is `"comment"` (a user comment or another reply in the same
branch) or `"subtask"` (a subtask of this task). The target is validated **server-side** and the
quote snapshot (author + preview) is captured there — preview text from the client is never
accepted. Comment targets must live in the same task branch and may not be system events or the
genesis note; subtask targets are verified live via the `TodoService.GetSubtaskBrief` gRPC call
(exists, not deleted, child of this exact task).

For comment targets, the write transaction checks the original again after profile lookup.
If the original has disappeared, the request returns `404` without creating a reply or
queuing notifications. If the reply commits first, subsequent account cleanup detaches
the quote and preserves the respondent's message.

A successful request returns `201 Created` and a `CommentDto` with the reply details.
Collaboration queues one event for each other member of the audience returned by Todo.
A quoted author in that audience receives `comment.reply` instead of `comment.added`.

If Auth cannot list accepted friendships, Todo limits notification recipients to the
owner. The owner can still post. An otherwise eligible collaborator can post only if a
separate current friendship check succeeds. That check adds no recipients. The owner’s
own comment then queues no recipient events. A collaborator’s comment queues one for
the owner. Realtime checks task access again on each delivery attempt. Retrying delivery
cannot recreate a notification that was never queued.

Invalid input or an invalid reply type returns `400`. Denied access returns `403`. A
missing task, comment or subtask returns `404`, including targets in another branch.
An unavailable required Todo validation returns `503`.

> **The task description (Author's Note) is edited on the task, not here.** Use
> `PUT /todos/api/v1/todos/{id}` with the new `description` (owner only). There is no genesis
> comment endpoint — the description is a single source of truth in Todo, synthesised into the
> timeline on read.

### Verified Dot comments

`POST /collaboration/api/v1/comments/{taskId}/agents/dot` and
`PUT /collaboration/api/v1/comments/{taskId}/{commentId}/agents/dot` use the ordinary
comment bodies with camelCase keys, no unknown or duplicate fields and a 32 KiB limit.
Edits always require a revision. The same bearer account, CSRF pair,
live task access and quote checks apply. The service additionally verifies
`X-Planora-Dot` against the P-256 public key configured as `AgentComments__DotPublicKey`.
Requests without a valid proof fail closed. An ordinary edit cannot change a Dot post
and Dot cannot edit an ordinary post. The requester retains ordinary delete rights.
Repeating a committed create request ID returns HTTP 409 (`DOT_REQUEST_ALREADY_APPLIED`)
without creating another message or notification. Reload the discussion to reconcile.

The proof is `requestUuid.unixSeconds.base64Signature`. The P1363 ES256 signature covers
the following UTF-8 lines joined with LF, without a trailing newline. Use
`planora.dot.v1`, requester UUID, task UUID, comment UUID (or `-` on creation),
request UUID, Unix seconds and the exact JSON element. UUIDs are lowercase in D format.
Proofs expire after 60 seconds with 15 seconds of forward skew. Keep the signing key
on the trusted MCP service. Treat that key as a privileged application credential.

An attributed comment includes `agent` with `id=planora.dot`, `name=Dot`, `verified=true`,
`requestedById` and `requestedByName`. The requester stays in `authorId` for ownership,
auditing and deletion. Display the verified mark only for that server-issued object.
The designation authenticates the integration that submitted the message.
Live quotes of these comments show `Dot (requester)` without the requester's avatar,
including on the create and edit responses.

### `PUT /collaboration/api/v1/comments/{taskId}/{commentId}`

Only the author may edit a regular comment. Send the original format and latest revision
with the replacement source.

```json
{ "content": "**Updated** text", "format": "markdown-v1", "expectedRevision": 0 }
```

Plain comments still accept `{ "content": "Updated text" }`. The format is immutable.
An edit returns `200` with the updated `CommentDto`, incremented revision and the same
live quote rules as GET. A stale revision, format change or missing Markdown revision
returns `409 COMMENT_REVISION_CONFLICT`. Concurrent database writes may also return
`409`. Reload before retrying. Validation errors return `400`, missing or cross-branch
targets return `404`, and unauthorized edits return `403`.

### `DELETE /collaboration/api/v1/comments/{taskId}/{commentId}`

Soft-delete a comment. Allowed for the comment author or the task owner. Plain system comments
cannot be deleted (the Author's Note is cleared by editing the task description to empty). Success
`204 No Content`. Errors: `403` not allowed; `404` not found.

## Messaging

Controller: `Services/MessagingApi/Planora.Messaging.Api/Controllers/MessagesController.cs`

Gateway prefix: `/messaging/api/v1/messages`

| Method | Path | Auth | Success | Purpose |
|---|---|---|---|---|
| `POST` | `/` | bearer | `201` + `Location` | send message |
| `GET` | `?otherUserId=&page=1&pageSize=20` | bearer | `200` | get messages |
| `GET` | `/health` | public at service route | `200` | service-local health helper |

The Messaging controller health helper returns `{ "status": "ok" }`. Its
successful `200` response is explicitly registered in OpenAPI metadata so the
strict contract lint can distinguish it from the controller's inherited
`401`/`403` responses. This service-local helper is separate from the aggregate
`/messaging/health` gateway route.

Send body:

```json
{
  "senderId": null,
  "subject": "Hello",
  "body": "Message body",
  "recipientId": "00000000-0000-0000-0000-000000000000"
}
```

The controller overwrites sender with current user context by sending `SenderId = null`.

Validation:

- `recipientId` required;
- `subject` required, max 200;
- `body` required, max 10000;
- `pageSize` max 100;
- the request validator checks explicit `senderId != recipientId`, but the controller replaces `senderId` with null; the effective sender is always the caller and the handler also requires an accepted friendship. Self-send consequently fails the friendship check rather than relying on the body validator.

Send returns `201 Created` with a `Location` header and the bare `SendMessageResponse` — the handler
returns a plain DTO, not a `Result<T>`, so the filter leaves it alone:

```json
{
  "messageId": "00000000-0000-0000-0000-000000000000",
  "createdAt": "2026-05-03T12:00:00Z"
}
```

`GET` returns `PagedResult<MessageDto>`, also unwrapped, newest-first by `createdAt`. A `MessageDto`
carries `id`, `subject`, `body`, `senderId`, `recipientId`, `readAt`, `isArchived` and `createdAt`.
Sending is allowed only to an accepted friend (`403 MESSAGING.FRIENDSHIP_REQUIRED` otherwise). Reading an existing conversation is scoped to the caller plus `otherUserId` and does not recheck friendship, so previous messages remain readable after removal.

The query is strictly one conversation — messages between the caller and `otherUserId` in either
direction — so omitting `otherUserId` substitutes an all-zero GUID and returns an empty page rather
than every message the caller has.

## Realtime

Controllers:

- `Services/RealtimeApi/Planora.Realtime.Api/Controllers/ConnectionsController.cs`
- `Services/RealtimeApi/Planora.Realtime.Api/Controllers/NotificationsController.cs`

Gateway prefix for HTTP/websocket route: `/realtime/{everything}`

Service-local protected routes:

| Method | Service path | Gateway path | Auth | Purpose |
|---|---|---|---|---|
| `GET` | `/api/v1/connections/active` | `/realtime/api/v1/connections/active` | bearer | current user's active SignalR connections |
| `GET` | `/api/v1/connections/stats` | `/realtime/api/v1/connections/stats` | admin | total connection count |
| `GET` | `/api/v1/notifications/summary` | `/realtime/api/v1/notifications/summary` | bearer | unread total + per-task breakdown (card dots, branch badges, bell count) |
| `GET` | `/api/v1/notifications` | `/realtime/api/v1/notifications` | bearer | paged notification list, newest first (bell dropdown), `?take=&cursor=` |
| `POST` | `/api/v1/notifications/read` | `/realtime/api/v1/notifications/read` | bearer | mark read by `{ all }`, `{ taskId }`, or `{ ids }`; returns fresh summary |
| `POST` | `/api/v1/notifications/send` | `/realtime/api/v1/notifications/send` | admin | operator/diagnostic self-notify; admin-only, non-security types only |
| `POST` | `/api/v1/notifications/broadcast` | `/realtime/api/v1/notifications/broadcast` | admin | broadcast notification |

List/summary/read endpoints derive their recipient from the JWT subject, so callers read/mark only their own rows. `send` is admin-only self-notify; `broadcast` is admin-only and targets all connected users. The database read store uses `AsNoTracking`. Hosts without `ConnectionStrings:RealtimeDatabase` use `NullNotificationReadStore`, returning empty lists/summaries and no-op mark-read.

The list response is a raw `NotificationPayload[]`. The default page size is 30, clamped to 1–100.
Pass the opaque `X-Next-Cursor` response header as `cursor` on the next request. The cursor
uses the timestamp and ID to preserve ties. The header is absent on the last page. Legacy
`before` excludes every row at the supplied timestamp. Combining the two modes returns HTTP 400.

Both summary and mark-read return the exact `totalUnread` and a breakdown of the newest
1,000 unread task rows from the same database snapshot. Mark-read takes that snapshot
after updating matching rows, so a concurrent delivery can leave a nonzero total even
after marking everything read. If `perTaskTruncated` is true, counts can be partial and tasks can be
absent from the breakdown. Send a task-scoped read on viewing such a branch and use the returned
total. General notifications contribute to the total without affecting the truncation flag.

`GET /notifications/summary` response (drives every inline indicator in one round trip):

```json
{
  "totalUnread": 4,
  "perTaskTruncated": false,
  "perTask": [
    {
      "taskId": "11111111-1111-1111-1111-111111111111",
      "count": 3,
      "latestType": "task.review",
      "groups": [
        { "type": "task.review",  "count": 1, "latestOccurredOnUtc": "2026-06-24T12:05:00Z" },
        { "type": "comment.added", "count": 2, "latestOccurredOnUtc": "2026-06-24T12:01:00Z" }
      ]
    }
  ]
}
```

`groups` is the per-type breakdown that drives the card's notification badge cluster, ordered by
`latestOccurredOnUtc` descending (newest type first). `count` / `latestType` are retained for
backward compatibility — `latestType === groups[0].type`.

`POST /notifications/read` request (the highest-priority supplied selector wins: `all=true` → `taskId` → nonempty `ids`; multiple selectors are not rejected, and no selector returns the existing summary without mutation):

```json
{ "taskId": "11111111-1111-1111-1111-111111111111" }
```

`GET /connections/active` returns `{ userId, connectionCount, connections: [{ connectionId, connectedAt }] }`; `connectedAt` is the response generation time, not the actual connection creation time. `GET /connections/stats` returns `{ totalConnections, timestamp }`. Connection tracking is local to the responding Realtime process, even with a Redis SignalR backplane.

`POST /notifications/send` body (admin-only operator tool — the production path is the gRPC/bus
channel). `type` must be a non-security UI type (`info`, `success`, `warning`, `error`,
`TodoCreated`/`TodoUpdated`/`TodoDeleted`, `FriendRequest`, `FriendAccepted`); security types such as
`PasswordChanged` and `AccountLocked` are rejected with `400 INVALID_NOTIFICATION_TYPE` so a client can
never spoof a security alert into a session:

```json
{ "message": "Saved", "type": "info" }
```

`POST /notifications/broadcast` accepts the same `{ message, type }` shape but does **not** apply the self-send type allowlist. Both manual actions return `{ success: true, message }`; neither is the durable database-list contract described above.

SignalR:

- Hub path inside service: `/hubs/notifications`
- Gateway path: `/realtime/hubs/notifications`
- Downstream Realtime accepts `access_token` only on `/hubs` paths. Gateway extraction is broader (`/realtime`), but normal Realtime REST still requires the header at the service. Avoid logging query strings containing credentials.
- Client hub methods: `Subscribe(topic)`, `Unsubscribe(topic)`, `JoinTask(taskId)`, `LeaveTask(taskId)`, `StartTyping(taskId)`, `StopTyping(taskId)`. Topics are allowlisted; branch joins ask Todo for access and fail closed on RPC failure. Start/stop typing require local joined-room membership.
- Branch and typing sends resolve the current task audience and address only eligible per-user groups. A revoked user may still be registered until another invocation or disconnect. A stale membership alone cannot receive new sends. An unavailable authorization check suppresses delivery.
- SignalR closes connections on authentication expiry. The [session monitor](../Services/RealtimeApi/Planora.Realtime.Infrastructure/Services/RealtimeSessionMonitor.cs) also rechecks idle sessions every 15 seconds plus scheduling and lookup time. Expiry, revocation or failure to verify the security stamp ends the connection.
- The hub carries `ReceiveNotification`, `TaskFeedChanged`, `BranchChanged`,
  `ChatChanged`, `UserTyping` and `UserStoppedTyping` on one socket.
- `ChatChanged` carries no peer, message or task information. Sends invalidate the
  sender’s views, read advances invalidate the reader’s views and deletions
  invalidate both participants’ views. The recipient of a new message also
  receives the existing `MessageReceived` notification. Re-read the authorized
  chat endpoint to obtain current data.

Example of a SignalR `ReceiveNotification` payload

```json
{
  "id": "11111111-1111-1111-1111-111111111111",
  "userId": "22222222-2222-2222-2222-222222222222",
  "taskId": "33333333-3333-3333-3333-333333333333",
  "actorId": "44444444-4444-4444-4444-444444444444",
  "type": "task.review", "title": "Ready for review",
  "message": "Everyone finished \"Launch plan\" — it's ready for your review",
  "occurredOnUtc": "2026-06-16T09:00:00Z", "isRead": false, "isReplay": false
}
```

Only SignalR sends `isReplay`. The [REST list](../Services/RealtimeApi/Planora.Realtime.Application/Response/NotificationPayload.cs)
omits it. A retry of a pending delivery carries `isReplay: true`, the stored ID
and current read state. The client refreshes durable counts without adding another
unread item to the counter. Older pushes without this flag remain supported.

Every push has exactly these fields, built in one place (`NotificationService.Wire`). A notification
that is neither stored nor about a task — the admin `POST /realtime/api/v1/notifications/send` and the
gRPC broadcast and group sends — carries its text as `title`, an empty `message`, the empty GUID as
`taskId` and `actorId` (and as `userId` for a broadcast or a group), the time it was sent and
`isRead: false`. Those sends used to push only `id`, `message`, `type` and `timestamp`, and stored
notifications named their time `occurredOn`; the client still reads `occurredOn` from an older server.
`frontend/src/test/quality/api-contract.contract.test.ts` fails when the pushed fields and the
client's `NotificationPayload` differ.

The notification types below list eligible recipients. The actor is always excluded.
Task events use the current content audience, which can narrow to the owner when Auth
is unavailable. Realtime checks access again before each task delivery attempt.

| `type` | Raised when | Recipients | OS notification |
|---|---|---|---|
| `comment.added` | new branch message | other participants | no |
| `comment.reply` | a reply targets you | the quoted author | yes |
| `subtask.added` | subtask created | other participants | no |
| `subtask.completed` | subtask marked done | other participants | no |
| `task.started` | someone takes the task into work | other participants | no |
| `task.completed` | a collaborator/owner completes a public/shared task | the others | yes |
| `task.review` | **all** participants (≠author) done **and all subtasks done** | author only | yes |
| `task.participants_done` | all participants (≠author) done **but subtasks remain** | author only | yes |

Two details the `taskId` field makes easy to get wrong:

- `subtask.added` and `subtask.completed` carry the **parent's** id in `taskId`, never the subtask's.
  A subtask has no branch of its own, so its events belong to the parent's.
- When a collaborator's completion is the one that triggers `task.review` or `task.participants_done`,
  the author is **excluded** from the accompanying `task.completed` fan-out — one completion never
  produces two notifications for the same person.

`task.started` fires only for top-level tasks. Joining or leaving a **subtask** posts no notification
and no branch entry at all; its in-work state is carried by the live `SubtaskChanged` sync instead.

## Health Endpoints

| URL | Expected response |
|---|---|
| `/health` | gateway health |
| `/auth/health` | Auth API health |
| `/todos/health` | Todo API health |
| `/categories/health` | Category API health |
| `/messaging/health` | Messaging API health |
| `/collaboration/health` | Collaboration API health |
| `/realtime/health` | Realtime API health |

Service aggregate `/health` routes are explicitly mapped in both Ocelot files without `AuthenticationOptions`. Gateway `/health*` is an inline `200 { "status": "Healthy" }` branch and does not test downstream readiness. Service-local `/health/live` and `/health/ready` exist through `MapPlanoraHealthEndpoints`, but the gateway route files expose only each service's aggregate `/health`.

The shared admin-only `/system/info` controller describes process/runtime metadata when included by the service MVC application parts; it is outside `/api/v1` and has no explicit Ocelot route. Do not assume the gateway exposes it.

## Public API Not Found

No unauthenticated public CRUD API for todos, categories, messages, users, or realtime notifications
exists. Nine routes carry no `AuthenticationOptions`, identically in both Ocelot files — the six
health checks, `GET /avatars/{everything}` (static avatar files), the whole
`/auth/api/v1/auth/{everything}` prefix, and `GET /auth/api/v1/users/verify-email`, a dedicated route
declared before the bearer-protected `/auth/api/v1/users/{everything}` catch-all so it matches the
`[AllowAnonymous]` on `UsersController.VerifyEmailByToken`.

The auth prefix being unauthenticated *at the gateway* is not the same as being public: the gateway
simply does not validate a token there, and `AuthenticationController` still applies `[Authorize]`
where it must — `logout` is the one that needs it. Everything else on that prefix is genuinely public
by design (CSRF token, register, login, refresh, validate-token, password reset request and reset).

### Internal Friendship Snapshot Contract

`auth.AuthService/GetFriendships` is additive and protected by the existing service-key
interceptor. It returns accepted `friend_id` values with nullable UTC `accepted_at`. Todo
snapshot creation/backfill and list/share validation call it without the friend-ID cache.
Malformed IDs or dates fail the entire lookup. A failed lookup cannot create an empty
stored snapshot. A temporary owner-only audience for notifications leaves stored shares intact.
The snapshot stamp is persisted internally, not supplied by the HTTP client.

Auth advertises `supports_access_epochs` and returns each accepted relationship's
`access_epoch` (empty only for pre-migration friendships). Todo requests
`check_access_epoch=true` on `AreFriends` and passes the stored grant's
`expected_access_epoch`, including the empty legacy value. Auth must acknowledge
`access_epoch_checked=true`. Missing capability flags or malformed epoch values fail
the lookup. Internal epochs are absent from browser DTOs.

## Personal task statistics and focus

Both resources require a signed-in user and return private, non-cacheable data.
`X-Time-Zone` accepts a single supported time-zone ID (default `UTC`). Use the same
zone across a summary and its pages. Dates are local calendar labels in
`YYYY-MM-DD` form. Instants are UTC.

### Statistics

`GET /todos/api/v1/todos/statistics?days=7` accepts 7 (default) or 28 completed
calendar days. The result includes `metricVersion=owner-stock.v2`,
`basis=currentState`, `coverage=snapshot`, `scope=ownedVisibleRoots`,
`asOfUtc`, `timeZone`, `from`, `untilExclusive` (today), `snapshot`,
`open.{overdue,today,later,undated}`, `closedInWindow`, `closedToday`,
`closedWithoutTime` and `days[]` with `date` and `closed`.
Today has its own counter. A missing completion instant never enters a dated bucket.

The `deadlines` object partitions the same rows. The sum of `closedEarly`, `closedOnDay`,
`closedLate` and `closedUndated` equals `closedInWindow`. Compare the local completion
day with the current end of the due range. `overdueRecent` (1–6 days) and
`overdueOlder` (7 days or more) sum to `open.overdue`. `upcoming` always contains
seven ordered `{date, due}` rows starting tomorrow. Their sum plus `beyondWeek`
equals `open.later`. The client checks all three sums before showing these panels.

`GET /todos/api/v1/todos/statistics/items?days=7&bucket=closedWindow&limit=20`
requires `X-Statistics-Snapshot` from the summary. Pass the previous
`nextCursor` in `X-Statistics-Cursor` for subsequent pages. Limit is 1–50, default
20. The response includes `snapshot`, `bucket`, nullable `date` and `weekIndex`,
`total`, `items[]` with `id`, `displayTitle`, nullable `dueDay` and `completedAt`,
and nullable `nextCursor`.

| Bucket | Extra parameters |
| --- | --- |
| `overdue`, `today`, `later`, `undated`, `closedWithoutTime` | None |
| `closedDay` | Required `date` in the window or today |
| `closedEarly`, `closedOnDay`, `closedLate`, `closedUndated` | None. Only completed days in the selected window count |
| `overdueRecent`, `overdueOlder`, `beyondWeek` | None |
| `dueDay` | Required `date` from tomorrow to seven days from today, inclusive |
| `closedWindow` | Optional `weekIndex=0..3` only with 28 days, consecutive seven-day blocks from oldest to newest |

Each page rechecks the authorized projection against the summary digest. The protected
snapshot is bound to the owner, login, zone and period. It expires at the earlier of
five minutes and the next local day. A cursor additionally binds the selection and
page size. On `409 STATISTICS_SNAPSHOT_STALE`, discard all pages and reload the summary.
Inconsistent task dates or statuses fail the report instead of producing partial counts.

### Focus

`GET /todos/api/v1/todos/focus?days=7` accepts 1, 7 (default) or 28 days **including**
today. The result includes `revision`, `asOfUtc`, `timeZone`, `from`,
`untilExclusive` (tomorrow), nullable `active`, `sessions[]`, `hasMore`,
`days[]` with `date` and `seconds`, `totalSeconds` and nullable `plan`.
A session has `id`, `taskId`, `displayTitle`, `status` (`running`, `paused`,
`stopped`), `startedAtUtc`, nullable `runningSinceUtc` and `endedAtUtc`, and
`seconds` and `canResume`. Resume is available only for a paused session on an
open eligible task. Stop and switch remain available after completion.
A plan has `id`, `from`, `untilExclusive`, `timeZone`,
`items[]` with `taskId`, `displayTitle` and `completed`, plus `completed` and `total`.

`POST /todos/api/v1/todos/focus/commands` requires `commandId` (a fresh UUID),
`expectedRevision` from the report and `action`. Only these additions are allowed.

| Action | Required fields |
| --- | --- |
| `start` | `taskId` |
| `pause`, `resume`, `stop`, `delete` | `sessionId` |
| `switch` | Current `sessionId` and a different `taskId` |
| `plan` | `taskIds` with 1–50 distinct open root task IDs. Send `expectedWeekStart` with the local Monday as `YYYY-MM-DD` on new clients |
| `deletePlan` | None |

Only `plan` accepts `expectedWeekStart`. Keep it unchanged on retries. An accepted
command can be replayed after midnight. An unreceived command for another week
returns 409. This prevents a Sunday draft from silently becoming Monday's plan.

The acknowledgement contains `revision` and `replayed`. Reload the report after
acceptance. Retry an uncertain command with the same UUID and parameters. Replays
require continued visibility of referenced sessions or plans. Invalid input returns
400, unavailable items return 404, stale revisions and incompatible transitions return
409. Refresh before making a new decision.

## Direct chats

Gateway path `/messaging/api/v1/chats` requires authentication. The endpoints below
are relative to this path. Both list and history accept `limit=1..50`, default 30.

| Method and suffix | Result |
| --- | --- |
| `GET` with optional `cursor` | `items[]` with `friendId`, `lastSeq`, `lastAtUtc`, `unread` count and a top-level nullable `nextCursor` |
| `GET /{friendId}/context` | `{context}` for sending a card without loading message history |
| `GET /{friendId}` | `{items,hasMore,lastSeq,readThroughSeq,context}` |
| `POST /{friendId}` | Send `{commandId,body,replyToSeq?,taskId?}` to receive `{id,seq,replayed}` |
| `POST /{friendId}/read` | Send `{throughSeq}` to receive the monotonic `{readThroughSeq}` |
| `DELETE /{friendId}/{seq}` | 204 for an own message. Other people's messages return 404 |

Supply the opaque `context` in **X-Chat-Context** for every POST or DELETE and for
history requests using any of `beforeSeq`, `afterSeq` or `threadSeq`. Reuse it for
refreshes while a conversation is open. It binds the viewer, peer and current
friendship epoch. A missing required context or unreadable or outdated binding returns
409. Drop cached pages, clear the prior selection and reopen the conversation before
confirming a new action. The index cursor binds the user and page size for ten minutes.
Neither value grants access. Replicas of a service need a shared, persistent ASP.NET
Data Protection key ring and application identity for their protected values.

History items contain `id`, `seq`, `senderId`, `body`, `createdAtUtc`,
nullable `replyToSeq`, `rootSeq`, `kind` (`text` or `task`), nullable
`task` with `id` and `displayTitle`, and `deleted`. History starts at the latest
page and returns each page in ascending sequence order. `beforeSeq` and `afterSeq`
are exclusive and mutually exclusive. `afterSeq=0` starts with the oldest message.
`threadSeq` selects the entire thread of any member message. Sequence numbers are
positive integers up to 9,007,199,254,740,991. Empty history and unread positions
start at zero.

Send a fresh UUID per message and at most 2,000 UTF-16 code units of text. A task
card allows an empty body. Retrying the identical command reuses the saved receipt.
A conflicting reuse returns 409. Replies require an existing, undeleted message.
A missing friendship or inaccessible target returns 404. Verification failures,
including missing Auth epoch support, return 503. On an uncertain send, retain the
original command ID and conversation context.
