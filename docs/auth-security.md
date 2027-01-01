# Authentication And Security

This document describes the implementation inspected on **2026-10-06** at commit
`8b072a9f3da0e57e1aecfce0e814d780506b3078`. It separates implemented controls from
their limits; it does not certify a deployed environment.
The rate-limiting section was updated on **2026-10-28** against server commit `eae74a7`.
Session/reset/recovery-code persistence and avatar publication below were reconciled on
**2026-11-06** against `e96f97e2`; the remaining security gaps still apply.

Use the [API contract](API.md), [authorization coverage map](security-idor-coverage.md),
[secret operations](secrets-management.md), and [known limitations](known-limitations.md)
for endpoint details, known findings, configuration, and validation evidence.

<!-- contents:start -->
## Sign-in history visibility

Clearing the profile timeline advances a per-account boundary through the
newest displayed sign-in. The server resolves the submitted event ID within
the caller’s own records. Later sign-ins remain visible. Clearing neither
revokes sessions nor deletes audit records. See the [API contract](API.md).

## Contents

- [Authentication Model](#authentication-model)
- [Login / Register Cookie Contract](#login--register-cookie-contract)
- [CSRF Protection](#csrf-protection)
- [Email Verification Delivery](#email-verification-delivery)
- [JWT Validation](#jwt-validation)
- [gRPC Inter-Service Authentication](#grpc-inter-service-authentication)
- [Authorization And Roles](#authorization-and-roles)
- [Password Security](#password-security)
- [Two-Factor Authentication](#two-factor-authentication)
- [Access Token Invalidation (Security Stamp)](#access-token-invalidation-security-stamp)
- [Rate Limiting](#rate-limiting)
- [SignalR Topic Subscription](#signalr-topic-subscription)
- [Security Headers](#security-headers)
- [CORS](#cors)
- [Hidden Shared Todo Privacy](#hidden-shared-todo-privacy)
- [Avatar File Pipeline](#avatar-file-pipeline)
- [Logging And Sensitive Data](#logging-and-sensitive-data)
- [Security-Sensitive Configuration](#security-sensitive-configuration)
- [Vulnerability Disclosure](#vulnerability-disclosure)
- [Known Security Gaps / Clarifications](#known-security-gaps--clarifications)
- [XML cryptography dependency correction](#xml-cryptography-dependency-correction)
- [Frontend dependency review](#frontend-dependency-review)
- [Frozen All friends Authorization](#frozen-all-friends-authorization)
<!-- contents:end -->

## Authentication Model

Planora uses JWT access tokens and server-side refresh tokens.

| Credential | Storage | Lifetime | Code |
|---|---|---|---|
| Access token | frontend memory only | configured in `JwtSettings:AccessTokenExpirationMinutes` | `frontend/src/store/auth.ts`, `AuthenticationController.cs` |
| Refresh token | httpOnly `refresh_token` cookie; DB stores the SHA-256 `RefreshTokenHash`, not the raw token | registration and refresh use `JwtSettings:RefreshTokenExpirationDays`; initial remembered login uses 30 days | `AuthenticationController.cs`, login/refresh handlers, `RefreshToken` entity |
| CSRF token | readable `XSRF-TOKEN` cookie and `X-CSRF-Token` header | 1 hour | `AuthenticationController.GetCsrfToken`, `CsrfProtectionMiddleware.cs` |

The frontend persists user metadata, roles, email-verification state and expiry timestamps
in `sessionStorage` (`planora-auth`), but not raw access or refresh tokens. Access expiry
comes from JWT `exp`; register/login/refresh JSON `expiresAt` is **refresh-token expiry**.

Refresh tokens are 32-byte random base64url values. The server hashes them with SHA-256,
rotates them on refresh, and detects replay of tokens revoked as `Replaced by new token`:
that path revokes all active refresh tokens and rotates the account's security stamp.
An initial remembered login gets a 30-day refresh lifetime, but subsequent refresh uses
the configured lifetime (7 days by settings-class default), preserving `rememberMe` only
for cookie persistence. Non-remembered sessions and registration use session cookies.
Logout and single-session revocation revoke refresh credentials; they do not directly
invalidate already-issued access JWTs. See [the exact HTTP failure behavior](API.md#post-authapiv1authrefresh).

Login, refresh rotation, password reset/change and account-wide session revocation share a
per-user PostgreSQL transaction advisory lock. Refresh consumes the expected active token
generation and inserts its successor in one transaction; only one competing rotation can win.
Login rechecks the password hash that was verified and any reused device-session generation
inside its commit, so a concurrent password change or session replacement can reject the login.
Expired non-revoked device rows are retired before replacement to respect the partial unique index.
Replay revocation takes its active-session snapshot after acquiring the same lock. A concurrent
legitimate refresh can still trigger the deliberate account-wide replay response; serialization
does not distinguish a racing client from a stolen token.

Password reset/change, revoke-all and refresh replay perform their Redis stamp callback
after SQL mutation and before commit, while holding the user lock. A failed callback rolls
back SQL; a later commit failure can conservatively leave the stamp. Logout and single-session revoke use a conditional
update matching token ID, owner, hash and active lifetime. A delayed request cannot overwrite or
revoke a newer token generation; single-session revoke reports an inactive-session conflict when
the expected generation no longer matches. Redis and PostgreSQL are separate stores;
this ordering does not make a successful Redis write durable against later Redis data loss.
ChangeEmail, Disable2FA and DeleteUser use the same locked pre-commit ordering.
Deletion stages its cleanup outbox row in that transaction and removes the avatar
only after commit. A failed stamp write preserves the account, avatar and SQL state.

### The landing page's sandbox session

The landing page (`/`) runs the product's real task list and command palette against an in-memory
transport, and those components require a session, so it seeds one: an unsigned `alg: none` JWT
the client decodes and never verifies (`frontend/src/lib/demo/enable.ts`). The server never sees it,
and three rules keep it that way:

- **It installs only after `restoreSession()` has finished, and only when there is no real
  session** (`frontend/src/app/_landing/demo-sandbox.tsx`). Installing on mount raced the restore:
  an anonymous visitor's failed refresh called `clearAuth()`, which broadcasts a logout to every
  other tab over `BroadcastChannel`; a seeded token already in the store was POSTed to the real
  `validate-token` endpoint; and a signed-in visitor's real token was overwritten, then erased when
  the sandbox tore down. A signed-in visitor now keeps their session and the block links to
  `/tasks`.
- **Teardown is silent and complete.** `disableDemo()` restores the previous axios adapter, calls
  `clearAuth(true)` (no broadcast), restores the page's real `XSRF-TOKEN` cookie, and removes the
  persisted identity — as does `pagehide`, so a reload never starts from a made-up user.
- **It never reaches the auth endpoints.** Every call the sandbox makes goes through `api`, whose
  transport is the in-memory adapter; realtime is off for a demo session; and the only code that
  talks to `lib/auth-public.ts` — the restore — has already run before the seed exists.

### Reading the user id from claims — always check `sub` AND `NameIdentifier`

The access token carries the user id in the JWT `sub` claim, but every service's JWT handler runs with the default inbound claim mapping (`JwtBearerOptions.MapInboundClaims = true`), which **remaps `sub` to `ClaimTypes.NameIdentifier`** on the validated principal. Server code must therefore resolve the subject as `User.FindFirst("sub") ?? User.FindFirst(ClaimTypes.NameIdentifier)` (the SignalR hub is unaffected — `Context.UserIdentifier` already derives from `NameIdentifier`). Reading only the raw `"sub"` claim returns null against a real token and 401s every call.

This fallback is the standing convention — `CurrentUserContext`, `CurrentUserService`, and the rate-limit `PartitionKey` all use it. A handler that reads only `"sub"` is a latent bug: it returns `401`/`403` where the id is required (it broke the realtime notification REST endpoints with `401` — `NotificationsController`/`ConnectionsController`/`PresenceHub` — and the Auth friendship lookups `GetFriendIds`/`AreFriends` with `403`, since the null id fails their self-scoped guard).

### The client's 401 handling stops at the anonymous auth endpoints

`frontend/src/lib/api.ts` answers a 401 by refreshing once and replaying the request, and clears
auth — broadcasting a logout to every open tab — when that fails. That is right for an expired
session and wrong for an endpoint whose 401 means something else. Login, register, logout, refresh
**and the two password-reset endpoints** (`/auth/reset-password`, `/auth/request-password-reset`)
pass their 401 straight to the caller. The reset endpoints were added after an expired reset link
(401 `INVALID_TOKEN`) was found to start a refresh and a broadcast logout, and — for a visitor
signed in in another tab, where the refresh succeeds and the replay 401s again — to sign them out
of every tab.

## Login / Register Cookie Contract

Auth API sets:

```text
refresh_token=<opaque-token>; HttpOnly; SameSite=Strict; Path=/auth/api/v1/auth
```

`Secure` is selected by `Security:RequireHttps` when explicitly configured; otherwise
it defaults to `!IWebHostEnvironment.IsDevelopment()`. It does not depend on the backend's
`Request.IsHttps`, so the default remains correct behind a TLS-terminating proxy.
An explicit `Security__RequireHttps=false` disables this flag even outside Development;
reserve that override for local HTTP runs. Production must enforce HTTPS at the edge.
The cookie is host-only (no `Domain`), HttpOnly, SameSite=Strict and path-scoped as above.
Logout deletes it after the action executes; authentication/CSRF rejection before the
action does not execute cookie cleanup.

Code:

- `Services/AuthApi/Planora.Auth.Api/Controllers/AuthenticationController.cs`
- `docs/DECISIONS/0002-http-only-refresh-cookies.md`

## CSRF Protection

State-changing HTTP requests to **Auth, Todo, Category, Messaging and Collaboration** require the double-submit token, including bearer-authenticated requests and public login/register:

1. frontend calls `GET /auth/api/v1/auth/csrf-token`;
2. Auth API sets readable `XSRF-TOKEN`;
3. frontend sends `X-CSRF-Token` on `POST`, `PUT`, `PATCH`, and `DELETE`;
4. middleware validates header/cookie equality using constant-time comparison.

Startup reuses an existing `XSRF-TOKEN` cookie through `getCsrfToken()`.
A pending refresh delay suppresses the optional initial CSRF fetch. A 429
from that fetch is carried forward into session restoration. Concurrent reads
share one request. Only an explicit CSRF rejection triggers a retry after
clearing the readable cookie. A CSRF 429 stops the mutation before transmission.

Silent refresh runs once per tab at a time. The Web Lock `planora:auth-refresh`
serializes refreshes across tabs so each request uses the rotated cookie
(INV-AUTH-6). Origins without Web Locks, including plain HTTP on a LAN IP,
fall back to per-tab coordination.

The CSRF helper retains only the status and retry metadata on failure.
When the header is unavailable on 429, it accepts a positive integer
`retryAfter` from JSON within the original ten-second timeout. An unreadable
body leaves the 429 intact. The [client retry rules](frontend.md#4-data-access)
cover the delay, the single retry and the specific pre-rotation failure
`REFRESH_UNAVAILABLE`. A generic 503 cannot establish whether the cookie
was rotated. A second temporary refusal keeps protected content hidden
on startup and offers sign-in or a later retry. On cold start, a transport error
or another 5xx response closes access in the new tab without broadcasting
logout. A 401 or 204 ends restoration and signs out the other tabs.

**Client-side refresh discipline (anti-storm).** The axios interceptor in `api.ts` enforces two rules so background traffic cannot stampede `/auth/refresh` into its `20/min` rate limit (which would otherwise cascade into spurious logouts):

1. **Best-effort background calls never drive refresh or logout.** A request marked `suppressErrorLog` (the notification-summary poll that runs while the WebSocket is down, and the subtask/comment polls) that receives a `401` rejects silently. The caller already keeps its last-known value; the access token is renewed by the scheduled refresh or the next foreground request — never by a background tick.
2. **Refresh limits preserve the session.** A 429 allows one delayed retry. A repeated limit publishes a bounded deadline for subsequent refreshes, including other tabs queued on the Web Lock. The [client retry rules](frontend.md#4-data-access) also distinguish an explicit pre-rotation outage from an ambiguous 503. Genuine invalid-session failures retain their existing handling.

Code:

- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Middleware/CsrfProtectionMiddleware.cs`
- `frontend/src/lib/csrf.ts`
- `frontend/src/lib/api.ts`
- `frontend/src/lib/auth-public.ts`
- `docs/DECISIONS/0003-csrf-double-submit.md`

The comparison applies to POST/PUT/PATCH/DELETE. GET/HEAD/OPTIONS are not checked,
and `application/grpc*` content types bypass the comparison so the internal gRPC
transport can use its service-key interceptor. Realtime and the gateway do not register
CSRF middleware. Realtime HTTP mutations use bearer authentication and role/self scope.

Failure is `403` JSON `{ "error": "CSRF_VALIDATION_FAILED", "message": "CSRF token validation failed" }`.
The readable cookie is Strict, path `/`, expires after one hour, and follows the same
Secure configuration as the refresh cookie. The token endpoint disables service rate
limiting; the gateway's global/auth windows still apply.

[ADR 0005](DECISIONS/0005-csrf-coverage-bounded-to-auth-api.md#current-implementation-audit-2026-10-06)
records the original Auth-only decision and the current divergence. The wider middleware
coverage does **not** mean those services accept cookie credentials: their protected REST
endpoints still require bearer JWTs.

## Email Verification Delivery

Registration, password reset, and account-security notifications use `IEmailService`. The default `Email__Provider=Log` does not deliver mail and logs only the server-defined subject, never recipients or action links. Exercise verification/reset links through SMTP; the disposable E2E overlay uses Mailpit. Real Gmail delivery is enabled with `Email__Provider=GmailSmtp`, `Email__Username=<gmail address>`, and `Email__Password=<Google App Password>`.

Gmail delivery uses `smtp.gmail.com:587` with TLS by default. The Gmail app password is a secret and must stay in `.env`, Docker/CI secrets, or a production secret manager. The service logs successful real sends by provider and subject, without SMTP passwords, recipient addresses or action links. Use actual delivery in production.

Email verification status is exposed in user DTOs as both `isEmailVerified` and `emailVerifiedAt`. The email verification frontend route automatically confirms `?token=...` links (once per token, guarded against StrictMode's double effect, since a second request would find the token spent) and refreshes the current access token when an authenticated session is present.

The reset and verification tokens are never displayed or editable in the frontend: both pages read them from the link's query string. The password-reset request page carries the address to the "check your inbox" step in `sessionStorage` (this tab only, cleared on a successful reset), and that step shows it masked (`a•••n@gmail.com`). Its copy says "If … has an account", because `request-password-reset` answers identically whether or not the address exists — the page must not undo the endpoint's protection against account enumeration.

Code:

- `Services/AuthApi/Planora.Auth.Infrastructure/Services/Messaging/EmailService.cs`
- `Services/AuthApi/Planora.Auth.Infrastructure/Services/Messaging/SmtpEmailMessageSender.cs`
- `Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserDto.cs`
- `frontend/src/app/auth/verify-email/page.tsx`

## JWT Validation

Every protected service validates JWT locally.

Required settings:

- `JwtSettings:Secret`
- `JwtSettings:Issuer`
- `JwtSettings:Audience`

Docker Compose injects:

- `JwtSettings__Secret`
- `JwtSettings__Issuer=Planora.Auth`
- `JwtSettings__Audience=Planora.Clients`

Code:

- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Configuration/ConfigurationValidator.cs`
- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/JwtAuthenticationExtensions.cs`
- `Planora.ApiGateway/Program.cs`
- service `Program.cs` files

## gRPC Inter-Service Authentication

Internal gRPC calls use `GrpcSettings:ServiceKey`. Compose maps the `GRPC_SERVICE_KEY` input to `GrpcSettings__ServiceKey`; a standalone process must set the configuration key itself. Every gRPC server in the system (Auth, Todo, Category, Messaging, Realtime) registers `ServiceKeyServerInterceptor`, which reads the `x-service-key` metadata header from each incoming call using a constant-time comparison and returns `StatusCode.Unauthenticated` if the header is missing or does not match. The client-side `ServiceKeyClientInterceptor` attaches the secret to every outbound call. Both interceptors reject a key shorter than 16 characters at startup. Collaboration is a gRPC client; the gateway is an HTTP/WebSocket proxy and needs no service key. The shared key authenticates a trusted service, not an end user; servers trust user ids in internal payloads. The key does not itself encrypt transport or provide per-service identity.

Configure with:

```text
GrpcSettings__ServiceKey=<random-value-at-least-32-characters>
```

Code:

- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Grpc/ServiceKeyServerInterceptor.cs`
- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Grpc/ServiceKeyClientInterceptor.cs`
- `docs/configuration.md` — environment variable reference

## Authorization And Roles

[Dot comment writes](API.md#verified-dot-comments) require the user's regular
authorization and an additional P-256 signature checked by Collaboration.
The server derives the requester from the authenticated identity. Each create
has a unique request ID. Each edit requires an attributed comment and matching
revision. The badge identifies the integration that submitted the post.
It provides no independent evidence of a human reviewing the content.
The Windows integration uses a dedicated sign-in. Keep the profile private
and disconnect the session before handing the machine to another person.

Most APIs require `[Authorize]`. Admin-only endpoints are marked with `[Authorize(Roles = "Admin")]`.

Confirmed admin-only routes:

- `GET /auth/api/v1/users`
- `GET /auth/api/v1/users/{userId}`
- `GET /auth/api/v1/users/statistics`
- `GET /realtime/api/v1/connections/stats`
- `POST /realtime/api/v1/notifications/send` (target is the caller)
- `POST /realtime/api/v1/notifications/broadcast`
- `GET /system/info`, on a service exposing the shared controller; no gateway route is committed

Role data is configured in Auth persistence. `RoleConfiguration` seeds `Admin` and `User` roles.

## Password Security

Registration enforces length and character complexity through FluentValidation. Change-password and reset additionally use the infrastructure password validator. These controls have different scope:

- 8-128 characters;
- uppercase, lowercase, digit, special character;
- common weak-password blocklist;
- sequential character detection;
- repeating character detection;
- optional HIBP k-anonymity check enabled by `Password:CheckCompromised` default true;
- previous-password reuse check, default history limit 5, **on change-password only**; reset does not check or append password history.

Code:

- validators under `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Validators`
- `Services/AuthApi/Planora.Auth.Infrastructure/Services/Authentication/PasswordValidator.cs`
- `Services/AuthApi/Planora.Auth.Infrastructure/Services/Authentication/PasswordHasher.cs`
- `Services/AuthApi/Planora.Auth.Domain/Entities/PasswordHistory.cs`

HIBP lookup failures are logged and do not block the password operation.

Reset and change-password additionally run `PasswordValidator.IsStrongPassword` (the common-password list, four ascending characters, four repeats); registration does not. The frontend mirrors this split: `PASSWORD_SCHEMA` for create-account, `NEW_PASSWORD_SCHEMA` (the same plus `isEasyToGuess`) for the reset form and the profile's change-password form, to give immediate pattern feedback. The server remains authoritative: the client cannot precompute a breached-password lookup or account-specific password history.

### Password Hashing

Passwords are hashed with **PBKDF2** (`Rfc2898DeriveBytes`, HMAC-SHA512, 210,000 iterations, 16-byte random salt, 32-byte derived key) in `PasswordHasher`. Each hash is stored as a self-describing string carrying its algorithm version, iteration count and salt, so the iteration count can be raised over time without breaking existing hashes. Verification is constant-time (`CryptographicOperations.FixedTimeEquals`). On a successful login the handler calls `IPasswordHasher.NeedsRehash`; any hash produced with an older iteration count is transparently re-hashed with the current parameters. The same hasher protects 2FA recovery codes.

Malformed versioned/legacy hashes fail verification: the parser requires exact decoded salt/key
lengths, the supported format version and an iteration count no greater than 1,000,000. A hash
upgrade at login is included in the guarded login commit rather than a stale whole-user update.

Password-reset requests persist a fresh hashed token before attempting email delivery. Reset
consumption locks the user, rechecks the expected token hash and expiry, then commits the new
password, token clearing and current refresh-session revocations together. Concurrent uses of
one reset link have one database winner. Clearing an expired token is conditional on its expected
hash, so an older request cannot clear a newer link. Email and Redis stamp operations remain
outside that PostgreSQL transaction.

## Two-Factor Authentication

TOTP 2FA is exposed through `UsersController`:

| Endpoint | Purpose |
|---|---|
| `POST /auth/api/v1/users/me/2fa/enable` | start pending setup; `secret` plus `qrCodeUrl` containing base64 PNG bytes, despite the field name |
| `POST /auth/api/v1/users/me/2fa/confirm` | confirm with TOTP code — activates 2FA, returns 10 recovery codes |
| `POST /auth/api/v1/users/me/2fa/disable` | disable with password |

Packages `Otp.NET` and `QRCoder` are centrally referenced in `Directory.Packages.props`.

**Two-phase enrolment (no self-lockout).** `enable` only *provisions* the secret — `User.BeginTwoFactorSetup` stores it while leaving `TwoFactorEnabled` **false** (`User.IsTwoFactorPending` is then true). The login gate keys off `TwoFactorEnabled`, so a user who scans the QR but never confirms is never asked for a TOTP they cannot yet produce. `confirm` verifies the first code against the pending secret and only then calls `User.ConfirmTwoFactor`, which flips the flag and persists it. Re-calling `enable` before confirmation simply overwrites the pending secret; calling `confirm` with no pending setup returns `2FA_NOT_SETUP`, and confirming an already-active account returns `2FA_ALREADY_ENABLED`.

### TOTP Secret Encryption

TOTP secrets are encrypted at rest using ASP.NET Core Data Protection (`IDataProtector`). The protector purpose is `"Planora.TwoFactorSecret.v1"`. Encryption and decryption are applied by an EF Core value converter registered in `AuthDbContext`. The Data Protection key ring is scoped to the application name `"Planora.Auth"` and persisted to Redis under `Planora:Auth:DataProtection-Keys`, so encrypted secrets stay decryptable across container restarts.

Code:

- `Services/AuthApi/Planora.Auth.Infrastructure/Persistence/AuthDbContext.cs` — value converter wires encryption into EF Core
- `Services/AuthApi/Planora.Auth.Infrastructure/DependencyInjection.cs` — registers `AddDataProtection().SetApplicationName(...).PersistKeysToStackExchangeRedis(...)`

### 2FA Recovery Codes

When 2FA is confirmed, the server generates 10 single-use recovery codes formatted `XXXXX-XXXXX` using a cryptographically secure alphabet (`A-Z0-9`). Codes are hashed with PBKDF2 (HMAC-SHA512, 210,000 iterations) before storage and can be used in place of a TOTP code at login. Consumption is an atomic conditional update of the matching unused, non-deleted code and its hash; one competing use succeeds. A consumed code stays spent if a later login step fails. The server prepares the code hashes before taking the account lock. It then checks that the verified setup is still pending and commits both enabled flags and the replacement set in one SQL transaction. A competing confirmation cannot overwrite the winning batch. The profile keeps the returned codes in component memory until acknowledgement, session change or navigation away. If the response is lost, check the current status before taking another action. Confirmation of an already-enabled
account returns `2FA_ALREADY_ENABLED`; these endpoints provide no separate regenerate operation.
To generate a new set, disable 2FA with the password, begin enrolment and confirm again.
The login validator accepts six decimal TOTP digits or an uppercase `XXXXX-XXXXX` recovery code.

TOTP uses a 20-byte Base32 secret, 30-second steps and a ±2-step verification window.
Successful verification reserves `totp:used:{userId}:{timeStep}` in Redis with `NX` and
a three-minute TTL. A reused step or Redis failure rejects the TOTP (fail closed);
an unused recovery code remains an alternative. Security-stamp lookup errors also
fail closed; an absent stamp after a successful lookup remains valid.

Code:

- `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IRecoveryCodeService.cs`
- `Services/AuthApi/Planora.Auth.Infrastructure/Services/Security/RecoveryCodeService.cs`
- `Services/AuthApi/Planora.Auth.Domain/Entities/UserRecoveryCode.cs`
- `Services/AuthApi/Planora.Auth.Domain/Repositories/IUserRecoveryCodeRepository.cs`

## Access Token Invalidation (Security Stamp)

The following successful commands write a per-user UTC stamp under
`security:stamp:{userId}` in Redis. All six backend JWT validators compare JWT `iat`
against that stamp in `OnTokenValidated`; Auth also has `TokenBlacklistFilter`.
A token issued before an available stamp is rejected with `401`.

| Command | Why the stamp rotates |
|---|---|
| `ChangePasswordCommandHandler` | Password is the primary credential — historical tokens become invalid. |
| `ResetPasswordCommandHandler` | Same reason; reset is just a different proof-of-ownership for the same password change. |
| `ChangeEmailCommandHandler` | Email change re-binds the identity; old tokens carry stale identity claims. |
| `Disable2FACommandHandler` | Disabling 2FA reduces the account's security posture — invalidate live sessions so the user re-authenticates on every device. |
| `RevokeAllSessionsCommandHandler` | The command's raison d'être. Refresh-token revocation alone leaves outstanding access tokens valid until their natural expiry; the stamp rotation makes "revoke all" actually do what the name says. |
| `DeleteUserCommandHandler` | Account is soft-deleted — outstanding tokens must not continue to hit endpoints whose handlers do not separately check `IsDeleted`. |
| `RefreshTokenCommandHandler` (reuse path) | A presented refresh token already revoked with reason `"Replaced by new token"` indicates either a buggy client racing its own refresh or an attacker presenting a stolen value; the server cannot distinguish these causes. The handler revokes the entire chain and rotates the stamp so any already-minted access tokens become invalid on next call. See INV-AUTH-6. |

Credential validation must succeed before stamp rotation: a wrong-password attempt does not invalidate active sessions. All seven shipped rotation paths write the stamp before SQL commit under the user lock. A failed commit can therefore conservatively invalidate access tokens even though SQL rolls back. Regression tests pin credential revalidation, credential-failure absence of stamp calls and this failure ordering.

The stamp is NOT rotated on 2FA enable / 2FA confirm because enabling strengthens the account; invalidating live sessions there would be friction without security benefit.

The stamp is NOT rotated on profile-only updates (`UpdateUserCommandHandler` — first name, last name, avatar) even though first name, last name and avatar claims can become stale until the next token is issued. It is NOT rotated on revoking a *single* refresh token (`RevokeSessionCommandHandler`) because the user chose that specific session — other sessions remain authorized by design.

### Forward-looking rotation policy

Any future command that mutates the security posture of an account MUST rotate the stamp. The exhaustive list of expected future rotation points — to be added when their handlers ship:

- **Role assignment / revocation** — adding or removing a `UserRole` row changes the claim set and therefore the access surface.
- **Admin force-logout** — an admin-initiated session-revocation against a target user must invalidate that user's access tokens, not just refresh tokens.
- **Manual lock / suspend** issued by an operator — same reason as `RevokeAllSessions` but driven by an admin command rather than the user.
- **Email change via admin override** — bypassing the standard confirmation flow still re-binds identity, so stamp rotation applies.
- Any new command that changes the set of access claims, the set of permitted scopes, or the set of resources the user can reach.

A narrower wiring contract is enforced by `SecurityStampUsageContractTests` (`tests/Planora.UnitTests/Services/AuthApi/Infrastructure/SecurityStampUsageContractTests.cs`): a source-file scan asserts that every handler injecting `ISecurityStampService` also invokes `SetStampAsync`. This source scan does not discover a new security-sensitive handler that never injects the interface; reviewers still need to assess rotation requirements.

### Stamp enforcement coverage

Every service that accepts JWT-authenticated requests must wire the stamp check into its `JwtBearerOptions.OnTokenValidated` event. Without it, a rotated token would still work against that service's endpoints until natural expiry — defeating the rotation. Current coverage:

| Service | Mechanism | Verified by |
|---|---|---|
| Auth API | inline `OnTokenValidated` calling `SecurityStampValidator.IsTokenRevokedAsync` in `Planora.Auth.Infrastructure.DependencyInjection.AddJwtAuthentication` | `tests/Planora.UnitTests/Services/AuthApi/Infrastructure/AuthJwtStampWiringTests.cs` |
| Category API | shared `AddJwtAuthenticationForConsumer` | `JwtAuthenticationExtensions.cs` |
| Todo API | shared `AddJwtAuthenticationForConsumer` | `JwtAuthenticationExtensions.cs` |
| Collaboration API | shared `AddJwtAuthenticationForConsumer` | `Services/CollaborationApi/Planora.Collaboration.Api/Program.cs` |
| Messaging API | inline `OnTokenValidated` | `Services/MessagingApi/Planora.Messaging.Api/Program.cs` |
| Realtime API | inline `OnTokenValidated` | `Services/RealtimeApi/Planora.Realtime.Api/Program.cs` |
| API Gateway | JWT signature, issuer, audience and lifetime; no Redis stamp check | downstream consumer enforces stamp |

Enforcement limits:

- The stamp TTL is hardcoded to **120 minutes**, not derived from access-token settings.
  An access lifetime longer than that can outlive the revocation marker. Keep lifetime
  below the marker lifetime until this relationship is enforced in code.
- Missing Redis, Redis errors, malformed/empty stored stamps and invalid principals
  fail closed. When a valid stamp exists, absent, unparseable or out-of-range `iat`
  rejects the token. A successful lookup returning no stamp remains valid: stamps
  record security events, not every login. These choices are pinned in
  [SecurityStampValidatorTests](../tests/Planora.UnitTests/BuildingBlocks/Security/SecurityStampValidatorTests.cs).
- JWT `iat` has second precision but the stamp includes fractions of a second; a token
  issued immediately after rotation in the same second can still compare as older.
- Realtime revalidates active hub calls before/after their authorization RPC and
  aborts revoked/expired sessions. Each node also checks its idle connections every
  15 seconds; the actual idle revocation delay includes Redis lookup and scheduling
  latency. Redis errors reject the connection. Native authentication-expiry closure
  is enabled. Task-room delivery resolves the current Todo audience rather than
  addressing every former room member. These are bounded checks, not instantaneous
  cancellation of already in-flight packets.
- The public body-token `validate-token` handler does not perform the Redis revocation
  checks used by the authenticated middleware/filter. It is not a revocation oracle.

Code:

- `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/ISecurityStampService.cs`
- `Services/AuthApi/Planora.Auth.Infrastructure/Services/Security/SecurityStampService.cs`
- `Services/AuthApi/Planora.Auth.Api/Filters/TokenBlacklistFilter.cs`
- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Security/SecurityStampValidator.cs`
- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/JwtAuthenticationExtensions.cs`
- Command handlers under `Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/` and `.../Authentication/Handlers/`.
- See [`INVARIANTS.md`](INVARIANTS.md) `INV-AUTH-4` for the closed-form rule.

## Rate Limiting

A `GlobalLimiter` caps each service at 250 requests/minute per partition, except endpoints marked `[DisableRateLimiting]`, such as CSRF-token issuance. Named policies add per-operation limits:

| Policy | Limit | Applied to |
|---|---:|---|
| global | 250/minute/partition/service | all services (default) |
| `register` | 6/minute/partition | `POST /auth/register` |
| `login` | 10/minute/partition | `POST /auth/login` |
| `auth` | 20/minute/partition | refresh, logout, token validation, reset operations; CSRF GET disables service limiting |
| `avatar-upload` | 10/hour/partition | `POST /users/me/avatar` |
| `data` | 125/minute/partition | reserved for data-heavy endpoints |
| `client-errors` | 50/minute/partition | `POST /client-errors` (anonymous client error reports) |

All six services call `UseRateLimiter()` after `UseAuthentication()`. A validated JWT
subject (`sub` / `NameIdentifier`) selects `u:<subject>`; anonymous requests use
`ip:<RemoteIpAddress>`, or `anon` when the connection has no IP. Previously the limiter
ran before authentication, so users behind the gateway shared its IP bucket and could
exhaust it within 15–30 seconds of ordinary use. The service configuration lives in
`AddConfiguredRateLimiting(IConfiguration)`. IPv4-mapped IPv6 addresses (`::ffff:1.2.3.4`)
are normalized to IPv4 so dual-stack listeners do not split a client's quota.
The backend is selected at startup:

- `RateLimiting:Backend = Redis` (production, set in `docker-compose.yml` for every service) — fixed-window counters are shared by replicas of the same service. Keys are `planora:rl:<service>:global:<partition>` and `planora:rl:<service>:<policy>:<partition>`. The service scope defaults to the lower-case application name, such as `planora.todo.api`; `RateLimiting:Scope` can override it. Previously `planora:rl:global:<partition>` pooled all services into one 100/minute allowance. Distinct service scopes now keep those budgets independent; replicas of one service must use the same scope.
- Unset or anything else (tests, local dev) — falls back to the in-memory `FixedWindowRateLimiter`. The integration test factory deliberately leaves it unset, so the in-memory path stays the default for tests.

Auth controller adds the stricter named policies on top via `[EnableRateLimiting("...")]`.

Redis limiter connection failures return `503` with
`INFRASTRUCTURE.EXTERNAL_SERVICE_UNAVAILABLE`; Redis timeouts use the existing
`503` timeout response. Requests remain blocked, including anonymous endpoints.
Authentication runs before the limiter and authorization after it, so a failed
stamp lookup can be followed by `503` when that same outage prevents checking the
rate limit. Redis server/command errors remain `500`; diagnostic details are not
included in the public response.

When the connection multiplexer already reports a disconnect, stamp validation
rejects the principal without queuing a lookup. The Redis limiter also checks
connectivity on each request, including cached partitions. It returns the same
dependency error without queuing a counter update. A disconnect after either
check can still incur the configured timeout. The in-memory limiter does not
depend on Redis, so a failed stamp check on a protected route can surface as
`401`. Reconnecting restores the usual stamp and quota checks.

Code:

- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/ServiceCollectionExtensions.cs`
- `Services/AuthApi/Planora.Auth.Api/Controllers/AuthenticationController.cs`

### Gateway edge rate limiting

The API Gateway throttles at the edge with the ASP.NET Core rate limiter (`AddRateLimiter` / `UseRateLimiter`), **not** with Ocelot's per-route `RateLimitOptions`. It also runs after authentication. Two chained fixed windows, each one minute long, apply:

| Scope | Limit | Applies to |
|---|---:|---|
| global | 250/minute/partition | every gateway request; `u:<subject>` with a valid JWT, otherwise `ip:<address>` (`anon` without an IP) |
| auth | 60/minute/IP | `POST/GET/... /auth/api/v1/auth/*`; keyed as `auth:<address>` (CORS `OPTIONS` preflights bypass this window) |

Auth traffic must satisfy both windows; this is a coarse edge layer on top of the stricter per-operation limits the Auth service enforces (`login` 10/min, `register` 6/min, `auth` 20/min). The gateway's counters are in-memory and process-local regardless of `RateLimiting:Backend`.

Both committed Ocelot route files disable their per-route limiter; the active gateway
throttle is the ASP.NET Core limiter. Gateway auth traffic must pass both 250/minute
global and 60/minute auth windows, then the stricter Auth service window.
Gateway and Auth validate all numbered `ForwardedHeaders:KnownProxies` entries at startup.
Set `ForwardedHeaders__KnownProxies__0` to the literal IP of the immediate proxy. Use
additional indices for other trusted peers. Any malformed entry, including a CIDR range,
stops startup. Both services process one hop. Gateway leaves forwarding disabled when
the list is absent or empty. Check the observed client address after deployment because
multiple clients behind a proxy can otherwise share the same anonymous quota.

Behind the gateway the Auth service sees the gateway's address, so its anonymous per-IP
windows (`auth` for refresh, `login`, `register`, `client-errors`) would otherwise be one
bucket for every client. The anonymous Auth routes in `ocelot.json` / `ocelot.Docker.json`
(`/auth/api/v1/auth/*`, `/auth/api/v1/users/verify-email`, `/auth/api/v1/client-errors`) set
`UpstreamHeaderTransform: { "X-Forwarded-For": "{RemoteIpAddress}" }`: the header is
replaced with the address the gateway itself resolved, so a client cannot spoof it. Auth
honours it only from a trusted proxy — loopback by default (the local launcher), and the
gateway's address in `ForwardedHeaders:KnownProxies` in Docker or on Fly.

Gateway and service rejections return `429` with `Retry-After` and JSON
`{ "error": "Too many requests. Please try again later.", "retryAfter": <seconds> }`.
Local limits round positive delays up to whole seconds. Redis limits include the
final blocked second, so zero seconds remaining in Redis means wait one second.
Without usable metadata the fallback is 60 seconds. This rule also applies
to the hourly avatar window. The `data` policy is defined but not attached to the inspected
controllers.

Code:

- `Planora.ApiGateway/Program.cs` (`AddRateLimiter`)
- `Planora.ApiGateway/ocelot.json`, `Planora.ApiGateway/ocelot.Docker.json`

## SignalR Topic Subscription

`NotificationHub.Subscribe()` validates the requested topic against a static allowlist before adding the connection to a group. Only `system`, `announcements`, and `todos` are permitted. Requests for any other topic are silently rejected and logged as warnings.

`JoinTask` uses Todo's `CheckTaskCommentAccess` through a fail-closed branch authorizer.
Typing requires local joined-room membership. A later removal of task access does not
evict existing task-room members or recheck each typing call. Query-string bearer
tokens are accepted on gateway `/realtime*` and backend `/hubs*` paths for WebSockets;
proxy and request-log configuration must avoid recording those query credentials.

Code:

- [NotificationHub](../Services/RealtimeApi/Planora.Realtime.Infrastructure/Hubs/NotificationHub.cs)
- [TaskBranchAuthorizer](../Services/RealtimeApi/Planora.Realtime.Infrastructure/Grpc/TaskBranchAuthorizer.cs)

## Security Headers

All backend services apply security headers through a single shared middleware. The middleware is registered with `app.UseSecurityHeaders()` which calls `SecurityHeadersMiddleware`. Headers set:

- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `X-XSS-Protection: 1; mode=block`
- `Content-Security-Policy: default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Strict-Transport-Security` outside development

Frontend static headers (set in `next.config.js`):

- `X-Frame-Options`
- `X-Content-Type-Options`
- `Referrer-Policy`
- `Permissions-Policy`
- **production only:** `Strict-Transport-Security` (HSTS), `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Resource-Policy: same-origin`. The two Cross-Origin-* headers are gated to production
  because browsers only honour them on a secure context (HTTPS / `localhost`) and ignore them — with
  a console warning — when the page is served over plain HTTP, e.g. a teammate opening the shared LAN
  dev URL `http://192.168.x.y:3000`. Emitting them in dev added only that warning, never protection.

> **LAN dev sharing.** When the dev server is shared with `next dev -H 0.0.0.0`, `next.config.js`
> auto-populates `allowedDevOrigins` with the host's own non-internal IPv4 addresses (plus anything
> in `NEXT_DEV_ALLOWED_ORIGINS`). Without it, Next 16 treats a teammate's `http://<lan-ip>:3000`
> as a cross-origin dev request and blocks the internal `/_next/*` resources — including the HMR
> websocket (`ws://<lan-ip>:3000/_next/webpack-hmr`). This is dev-only (ignored in production);
> for a fully clean shared experience, serve a production build (`next build` + `next start`), which
> has no HMR websocket or React-DevTools console notice at all.

Content-Security-Policy is set **per-request** with a unique nonce by `src/proxy.ts` (the Next.js 16 proxy, which replaced the deprecated `middleware.ts` convention and runs on the Node.js runtime) instead of a static header in `next.config.js`. Each request generates a `crypto.randomUUID()`-based nonce in base64, injected into the CSP `script-src` directive. The middleware sets the CSP on both the response and the forwarded request headers, and the root layout (`src/app/layout.tsx`) opts every route into dynamic rendering (`export const dynamic = "force-dynamic"`), so Next.js reads the nonce and stamps it onto its own inline bootstrap scripts. In development, `'unsafe-eval'` is added to support hot-module replacement.

`style-src 'unsafe-inline'` is retained because Tailwind CSS and Next.js SSR emit inline `<style>` tags that cannot be attributed with nonces without forking the framework internals.

Production `img-src` allows `'self'`, `data:` and the gateway origins only. It used to allow any `https:` host, which no image needed — the image optimizer serves from `'self'` and fetches only the API host — and which left an injected `<img>` free to carry data to any server. `next.config.js` sets `poweredByHeader: false`, so responses no longer announce `X-Powered-By: Next.js`.

Code:

- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Middleware/SecurityHeadersMiddleware.cs` — single source of truth for all backend services
- `frontend/src/proxy.ts` — per-request nonce CSP for the Next.js app
- `frontend/next.config.js` — static security headers only (CSP removed)

## CORS

Service CORS policies use configured origins with credentials where registered. The
gateway additionally accepts loopback and private IPv4 origins on any port in
**Development**; outside Development its policy uses the configured allow-list.
`AllowAnyOrigin()` with credentials is not used. CORS controls browser response access,
not authorization of non-browser clients.

Code:

- service `Program.cs` files
- `Planora.ApiGateway/Program.cs`
- `*/appsettings.json`

## Hidden Shared Todo Privacy

Hiding changes a viewer's display. Withdrawing a share changes authorization.
Default main-list and detail reads mask a hidden shared task, including the
owner's own hidden shared view. The [masked response](../Services/TodoApi/Planora.Todo.Application/Features/Todos/HiddenTodoDtoFactory.cs)
replaces the title with `Hidden task` and clears content, dates, tags, shared
users and completion metadata. The empty collections and default values do
not describe the underlying task. A non-owner also receives an empty owner
ID. The card retains `Priority`, `IsPublic`, `HasSharedAudience` and
`IsVisuallyUrgent`. The active list treats a hidden task as undated and excludes
its status, work and creation time from masked ordering. See the
[ordering fixtures](../tests/fixtures/active-list-order.json).

The [command palette](../frontend/src/components/command-palette/index.tsx)
requests `revealHidden=true` so an authorized viewer can search by content.
The [join handler](../Services/TodoApi/Planora.Todo.Application/Features/Todos/Commands/JoinTodo/JoinTodoCommandHandler.cs)
checks access for non-owners and omits the All friends audience IDs from
their response. It does not apply the hidden-card projection. An account
outside the [permitted audience](#frozen-all-friends-authorization) cannot
regain access through either operation.

Code:

- `Services/TodoApi/Planora.Todo.Application/Features/Todos/HiddenTodoDtoFactory.cs`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos/TodoViewerStateResolver.cs`
- `docs/DECISIONS/0004-viewer-specific-todo-visibility.md`

## Avatar File Pipeline

`POST /auth/api/v1/users/me/avatar` is the only file-upload endpoint in the system. It is defended in depth:

1. **Edge size cap** — `[RequestSizeLimit(6 MB)]` and `[RequestFormLimits(MultipartBodyLengthLimit = 6 MB)]` on the action reject oversized bodies before any handler runs. 6 MB allows 5 MB image + multipart overhead.
2. **Validation** — `UploadAvatarCommandValidator` (FluentValidation) enforces presence, size ≤ 5 MB, and MIME ∈ {`image/jpeg`, `image/png`, `image/webp`}.
3. **Bounded reads + magic-byte sniff** — `SkiaImageProcessor` enforces the actual stream limit of 5 MB even when the declared length is wrong, then checks the first 12 bytes against JPEG (`FF D8 FF`), PNG (`89 50 4E 47 0D 0A 1A 0A`), and WEBP (`RIFF…WEBP`) signatures. A spoofed `Content-Type` cannot bypass this.
4. **Header + decode checks** — Skia validates the JPEG/PNG/WebP codec and dimensions `64×64..4096×4096` before allocating the RGBA bitmap. A non-successful decode, including truncated input, returns `INVALID_IMAGE_CONTENT`. The image limit bounds that bitmap to 64 MiB; this does not establish a bound for every native parser allocation.
5. **Metadata stripping** — each output is drawn onto a fresh pixel surface. Uploaded EXIF, ICC and XMP container metadata, including EXIF GPS, are not copied to the new WebP stream.
6. **Re-encoding to WebP** — the decoded image is re-emitted as lossy WebP (quality 85). The result is a brand-new byte stream produced by Skia; original container metadata/trailing bytes are not copied. This does not prove that all malicious decoder inputs or information encoded in visible pixels are eliminated.
7. **Variants** — three sizes are produced server-side per upload: `64×64`, `128×128`, `512×512`, each cropped center with Mitchell cubic sampling. Clients pick the closest fit; bandwidth is saved by avoiding full-resolution downloads for thumbnail rendering.
8. **Storage** — `LocalAvatarStorage.PutAsync` writes variants to `{WebRoot}/avatars/{userId:N}/{contentHash}/{size}.webp`. The hash is the lowercase hex SHA-256 prefix (16 chars) of all variant bytes concatenated. Content-addressed paths make URL invalidation automatic when bytes change.
9. **Publication and cleanup** — avatar upload holds a filesystem mutation lock through file publication, the tracked user-profile save and pruning. Each variant is written to a temporary file in its target directory, then renamed, so an interrupted write does not truncate a published file. `PutAsync` preserves earlier revisions; the handler prunes them only after the database saves the new URL. Failed saves preserve the previously referenced files and can leave an unreferenced new revision. Pruning is best-effort, so older revisions may remain after cleanup failure. The lock coordinates processes sharing the same filesystem; it does not provide distributed ownership for separate container filesystems. Account deletion attempts `DeleteAsync` only after the SQL transaction and security-stamp write succeed; cleanup is best-effort and a failed stamp write preserves the account and avatar. Deleted-account purge retries avatar removal before deleting Auth-owned dependents or the account, preserving those rows on failure. Browser/proxy copies cached under the `immutable` header can outlive file deletion.
10. **Path-traversal guard** — storage refuses to write or delete anything that resolves outside the uploads root.
11. **Cache-Control** — `Services/AuthApi/Planora.Auth.Api/Program.cs` configures `UseStaticFiles` to emit `Cache-Control: public, max-age=31536000, immutable` and `X-Content-Type-Options: nosniff` for any URL under `/avatars/`. `ServeUnknownFileTypes` is `false` so only known content types ship.

Validation failures for declared size/MIME return `400` before image processing.
The body cap can return `413`; processor size failure maps to `413`, and an actual
signature failure with an allowed declared MIME maps to `415`. Decode/dimension
failures return `400`. See [the API table](API.md#avatar-upload).

Code: [UploadAvatarCommandHandler](../Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/UploadAvatar/UploadAvatarCommandHandler.cs), [SkiaImageProcessor](../Services/AuthApi/Planora.Auth.Infrastructure/Services/Common/SkiaImageProcessor.cs), [LocalAvatarStorage](../Services/AuthApi/Planora.Auth.Infrastructure/Services/Common/LocalAvatarStorage.cs).

## Logging And Sensitive Data

Structured logging uses Serilog and shared logging helpers. API Gateway explicitly avoids logging Authorization token details in JWT events. HTTP logging middleware is used across services and is described in shared infrastructure.

The service correlation middleware normalizes `X-Correlation-ID` before storing it in the request context or returning it in the response. It replaces control characters and Unicode line breaks with spaces, collapses repeated spaces and limits the ID to 2,048 characters. A missing or blank ID uses the current correlation ID or a newly generated one. Error responses and logs carry the same ID.

The global exception handler writes single-line diagnostics to structured fields. It keeps the exception type, error code, request context and, for server errors, bounded stack traces without passing the original exception object to log providers. Validation field names and messages are normalized for logging only. If field names normalize to the same key, their messages are grouped together.

The web client sends [error reports](API.md#post-authapiv1client-errors) without a bearer token. The browser can still send applicable cookies. The client redacts tokens in `describeError`, drops the page's query, deduplicates failures and sends at most ten reports per page load.

The anonymous endpoint requires CSRF and allows 50 reports per minute per partition (`client-errors`). `ClientErrorReportValidator` checks the kind, field lengths, digest and route. The controller normalizes line breaks and control characters in both warning text and structured fields before logging.

Code:

- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Logging`
- `Planora.ApiGateway/Program.cs`
- service `Program.cs` files

## Security-Sensitive Configuration

| Setting | Risk | Recommendation |
|---|---|---|
| `JWT_SECRET` / `JwtSettings__Secret` | token forgery if weak or leaked | generate strong secret, at least 32 chars, identical across services |
| `POSTGRES_PASSWORD` | database compromise | use strong local/prod values, do not commit `.env` |
| `REDIS_PASSWORD` | Redis access; required by Docker Redis | keep synchronized with Redis connection strings |
| `RABBITMQ_PASSWORD` | message broker access | use non-default values outside throwaway local dev |
| `GRPC_SERVICE_KEY` / `GrpcSettings__ServiceKey` | trusted internal caller impersonation | random shared value; restrict internal transport and rotate all participating clients/servers |
| `Cors:AllowedOrigins` | credentialed cross-origin access | explicit production origins; gateway LAN allowance is Development-only |
| HTTPS | token/cookie interception if absent in production | enforce HTTPS and HSTS in production |

Secret handling details are centralized in [`secrets-management.md`](secrets-management.md). Production rollout requirements are in [`production.md`](production.md).

## Vulnerability Disclosure

The repository has a root [`SECURITY.md`](../SECURITY.md) policy. The documented reporting channel is GitHub Private Vulnerability Reporting. No project-specific security email address was found in repository files, so maintainers must enable private vulnerability reporting in GitHub before public release or add a real contact owned by the project.

## Known Security Gaps / Clarifications

Backend Dockerfiles build with SDK `10.0.405` and target the ASP.NET Core
`10.0.16` runtime. Realtime uses
`Microsoft.AspNetCore.SignalR.StackExchangeRedis` `10.0.15`. Both updates address
the SignalR Redis group-removal denial-of-service issue described in
[CVE-2026-114147](https://github.com/advisories/GHSA-wr8v-9x5q-ggcm). Rebuild
running images and check `dotnet --list-runtimes` in each container after rollout.
AutoMapper `15.1.4` addresses recursion-related process crashes described in
[GHSA-gpwp-5797-mjff](https://github.com/LuckyPennySoftware/AutoMapper/security/advisories/GHSA-gpwp-5797-mjff)
and [GHSA-6vhm-j9h7-f9gh](https://github.com/LuckyPennySoftware/AutoMapper/security/advisories/GHSA-6vhm-j9h7-f9gh).

The [authorization coverage map](security-idor-coverage.md#known-findings-and-missing-regressions)
records remaining access-control gaps. Comment deletion now requires current
branch access; live task events recheck the current audience and sockets recheck
authentication periodically as described above.
The frozen-audience change closes public join friendship bypass, revoked-subtask-creator
mutation shortcuts and the cached Todo list authorization path.

| Topic | Observed behavior | Operational implication |
|---|---|---|
| Revocation | stamp errors fail closed; TTL is fixed at 120 minutes | retain Redis state and keep access-token lifetime within the stamp window |
| Live rooms | current audience checked for task events; JWT/stamp checked on calls and periodically for idle sockets | idle closure includes the 15-second monitor interval and dependency latency |
| Public token validation | no stamp/blacklist check; expiry computed from current time | use JWT `exp` and authenticated endpoint behavior, not this response, to infer access validity |
| Rate limiting | middleware runs after authentication; anonymous and gateway auth windows use IPs; trusted proxy parser accepts IPs only | verify actual client IP for anonymous quotas and keep Redis scopes distinct per service |
| Avatar decode | dimensions checked after decode | retain decoder updates and resource limits; re-encoding is not a universal payload guarantee |
| Email logs | default `Log` provider records the subject only | restrict log and test mailbox access and configure SMTP for delivery |
| Deployment | [CD workflow](../.github/workflows/cd.yml) exists, but route/listener/secret limitations remain | follow [deployment audit](deployment.md) before rollout; manifests alone do not prove a working deployment |
| Dependencies | the initial npm/NuGet scans reported vulnerable package versions; the XML cryptography dependency is explicitly pinned in `Directory.Packages.props` | scanner severity is an inventory result, not proof of reachability; see [known limitations](known-limitations.md) |
| Reporting | GitHub private reporting is policy; settings were not inspected | maintainers must enable the channel or publish a real owned contact |

## XML cryptography dependency correction

Auth Infrastructure explicitly references `System.Security.Cryptography.Xml`
through central package management; the version is declared in `Directory.Packages.props`. This overrides Data Protection's
vulnerable transitive version without suppressing NuGet auditing. Remove the
override only after the upstream dependency graph resolves a patched version
throughout the solution. See the [dated security note](../.github/security/cryptography-xml-2026-10.md)
for advisory references and verification commands.

## Frontend dependency review

The [October dependency review](../.github/security/frontend-dependencies-2026-10.md)
covers the package versions and registry advisories at that time, including
the distinction between production and development dependencies. For a current
assessment, use the [lockfile](../frontend/package-lock.json) and repeat the
[security checks](testing.md#security-checks) on the same revision.

zod moved to 4.6.7 and `@hookform/resolvers` to 5.9.2 for
[GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), which affects every zod
release before 4.6.6 and has no fixed 3.x release. zod runs only in the browser — the forms and the
response contract check — and every form message stays the same. The
[zod review](../.github/security/zod-2026-10.md) records the exposure, the behaviour checked and the
verification.

The `undici` override moved from 7.30.0 to 7.30.1 for three advisories the full audit reported
(GHSA-xjj6-f33q-929c high; GHSA-4qv8-2p9j-2685 and GHSA-f72v-6w45-q472 moderate). undici is used
only by jsdom in the unit tests; the production graph was already clean. The
[undici review](../.github/security/undici-2026-10.md) has the details. The same change moved
postcss-selector-parser, used by Tailwind 3, from 6.1.4 to 6.1.5 within Tailwind's range for
GHSA-rj75-hqrm-r3gf (moderate). The results in that review apply only to the
versions and advisory data tested then.

## Frozen All friends Authorization

`TodoAccessPolicy` applies the same rule to runtime guards and translated list predicates:
owner, or current accepted friend with a stored share. The dynamic `IsPublic` fallback is
restricted to legacy rows whose `AllFriendsSnapshotAt` is null while backfill is pending.
New All friends tasks and private-to-public transitions select an uncached server audience;
unchanged updates cannot expand it through client IDs. Subtasks inherit the parent's audience.
Public non-owner DTOs redact friend IDs on reads, mutations and internal branch replies.

Friendship removal denies content access immediately through live checks; content-free sync
signals may still reach a user who just lost access so their card can disappear. Existing
WebSocket membership is a separate documented limit and does not grant authorized refetches.

### Re-adding a friend

Auth issues a new access epoch on each acceptance. Todo binds each new share and worker
to that friendship. List reads check the owner and epoch together. Point reads and
branch writes request a live epoch check. Notification audience resolution uses the
same accepted relationships. A delayed removal only clears shares and worker seats
from the revoked epoch, in either direction. A later friendship alone grants nothing.

Existing accepted relationships, shares and old removal messages have a null epoch.
Null matches only another null. This rollout cannot reconstruct removals that predate
the migration. Review surviving historical grants before rollout if prior removal
delivery is uncertain. Upgrade every Auth replica before deploying Todo. Pause changes
to friendship and task audiences during a mixed-version rollout. New Todo instances
reject an Auth response that cannot confirm epoch support. Old Todo instances lack
the check, so do not roll back to those binaries after issuing versioned grants.

### Friend code lifecycle

The issuer and scanner must have active, verified accounts. Auth generates
32 random bytes, stores a SHA-256 digest and draws the QR locally using
QRCoder. The link uses the configured `Frontend:BaseUrl` origin and a
fragment. Use HTTPS on real devices. Loopback HTTP is for local testing.
Never forward the code, image, preview proof or request bodies to logs or
telemetry. The client clears the fragment before mounting the signed-in shell.
The scanner sees the issuer’s display name and must confirm the request.

The five-minute code is valid for one request. A new version replaces the
old one. A proof binds the displayed name, account, JWT ID, issuer and version
through Data Protection. All Auth replicas must share a protected key ring.
Auth rechecks the pair under the same advisory lock as an ordinary invitation,
then locks the active code row before consuming it and writing a pending
request in one transaction. Expired and consumed codes cannot be reused.
Someone holding a screenshot can still try to send a request before expiry.
Verify the sender before accepting and revoke unused codes.

### Contact blocks

A block is directional. Only the authenticated owner can list or remove it.
Either direction prevents new contact by ID, email or friend code. The scanner
receives no name when blocked. A random ID or one-sided outgoing request cannot
be used to add a user to the list and discover their name.

Block and unblock acquire the same PostgreSQL pair lock as request creation.
Block locks existing friendship rows in ID order, closes duplicate pending and
accepted records in both directions, and stages one removal message per accepted
epoch in the same transaction. An acceptance that read a pending row earlier
cannot overwrite the closure because PostgreSQL checks its original `xmin`.
Unblocking removes only the caller's restriction. It grants no other access.
Deploy every Auth replica with these checks before exposing the client action.

### Formatted comments

Only explicit `markdown-v1` comments enter the parser. Rendering builds React elements
from allowed tokens. HTML and embedded images cannot execute or fetch content.
Links must parse as absolute HTTP(S) destinations. Credentials, control characters,
direction overrides and malformed authorities are rejected. The displayed host is
the browser's canonical host, including any non-default port. HTTP, IP literals,
single-label hosts, non-default ports and internationalized hostnames require
inspection before navigation. The client never fetches a preview or contacts a
shortening service. A shortened label is visual only. URLs in the source remain
visible to authorized readers and must never carry secrets.
