# Troubleshooting

Use this guide from the symptom outward. Prefer gateway URLs for browser/API checks unless you are debugging a specific service directly.

<!-- contents:start -->
## Contents

- [Startup Problems](#startup-problems)
- [Authentication Problems](#authentication-problems)
- [Todo And Category Problems](#todo-and-category-problems)
- [Messaging And Realtime Problems](#messaging-and-realtime-problems)
- [Frontend Problems](#frontend-problems)
- [CI Problems](#ci-problems)
- [Diagnostic Commands](#diagnostic-commands)
<!-- contents:end -->

## Startup Problems

| Symptom | Likely cause | Fix | Evidence |
|---|---|---|---|
| `docker compose` reports missing variable | missing configuration or unset required variable | Follow [initial setup](getting-started.md) for a new installation. Preserve existing credentials and confirm the project and volumes before any restart. | `docker-compose.yml` |
| Launcher rejects a restore or cannot confirm its mount | missing or conflicting selection, unavailable volume or mismatched avatar verification | Stop and verify the Docker context, backup and [restore selection](deployment.md#local-startup). Keep originals offline. Do not remove markers or bypass the checks with plain Compose. | `scripts/LocalPostgresVolume.psm1`, `scripts/LocalAvatarVolume.psm1` |
| PostgreSQL connection refused on `5432` | Compose maps PostgreSQL to host `5433` | use `localhost:5433` from host tools | `docker-compose.yml` |
| Redis auth failure | Redis started with `requirepass`, service connection string lacks password | set `REDIS_PASSWORD` and password-bearing Redis connection strings | `docker-compose.yml` |
| RabbitMQ login fails | client credentials differ from the initialized broker | Verify the intended project, broker volume and existing credentials. Preserve broker data before any recovery. | `docker-compose.yml` |
| Service exits on JWT config | `JwtSettings:Secret` missing or too short | set `JWT_SECRET` with at least 32 chars | `ConfigurationValidator.cs`, service startup |
| Service exits on gRPC service-key startup validation | `GrpcSettings:ServiceKey` (`GRPC_SERVICE_KEY`) is missing or shorter than 16 characters | generate a key (`openssl rand -base64 32`) and set it on every service AND the gateway to the same value | `ServiceKey*Interceptor.cs` |
| `/health/ready` returns 503 but `/health/live` returns 200 | a dependency failed on the service, including PostgreSQL for Realtime with durable notifications enabled. Gateway has no dependency checks | inspect registered health checks and dependency logs; the default probe response is aggregate plaintext, not a per-check JSON report | `BuildingBlocks/.../HealthCheckExtensions.cs`, `docs/deployment.md` |
| Probe traffic floods trace backend | `/health*` paths leaking into traces | the OpenTelemetry pipeline already filters paths beginning with the `/health` segment; verify the configured exporter is not adding its own instrumentation | `BuildingBlocks/.../Logging/TelemetryConfiguration.cs` |
| Docker launcher says `.env` missing | file was not copied from template | Follow the [first-run configuration steps](getting-started.md) and preserve any existing credentials. | `Start-Planora-Docker.ps1` |
| Local launcher reports a busy or unverifiable port | a required port is occupied or the listener cannot be identified | Inspect the listener, for example `Get-NetTCPConnection -LocalPort 5100 -State Listen`. Verify ownership before using the matching launcher's `-Stop`. Coordinate other processes with their owner. | `Start-Planora-Local.ps1`, `scripts/PortChecker.psm1` (`Wait-PortFree`) |
| Host cleanup fails on a legacy PID file | a numeric PID cannot prove ownership | Check the previous run independently before archiving a stale record. The launchers track Windows Job Objects. Leave shared build servers running. | `scripts/PidManager.psm1` |
| A new service fails before its log opens | Windows can return an empty module list immediately after starting the wrapper. The launcher checks the executable through the original process handle before releasing it. | If verification fails, check the Windows PowerShell path and the service record under `.pids`. Preserve the record until you have established which run owns it. Never stop a process by PID alone. | `scripts/PidManager.psm1`, `tests/PidManager.Tests.ps1` |
| Launcher fails to import `PidManager`, `PortChecker`, or `HealthChecker` with a parser error | Windows PowerShell can misread UTF-8 script files that contain non-ASCII punctuation | keep `Start-Planora-*.ps1` and `scripts/*.psm1` ASCII-compatible, then rerun `.\Start-Planora-Local.ps1` or `.\Start-Planora-Docker.ps1` | `Start-Planora-Local.ps1`, `scripts/PidManager.psm1`, `scripts/PortChecker.psm1`, `scripts/HealthChecker.psm1` |
| Auth API exits with PostgreSQL `42P17: functions in index predicate must be marked IMMUTABLE` | a partial index filter contains a non-immutable expression such as `NOW()` | keep refresh-token partial indexes filtered only by immutable column predicates, preserve the original database, inspect the partial schema and validate the correction on a restored copy; recreate only explicitly disposable test data | `RefreshTokenConfiguration.cs`, `docs/database.md` |
| Frontend says `Cannot find module ...node_modules\next\dist\bin\next` | `node_modules` has a stale Next.js command shim but the Next package payload is incomplete | rerun the launcher; it removes the incomplete `node_modules/next` package and stale Next shims before reinstalling dependencies | `Start-Planora-Local.ps1`, `Start-Planora-Docker.ps1` |
| Todo startup rejects an existing schema | unknown/gapped migration history or a non-equivalent legacy schema | preserve the database, inspect the startup error and validate a restored copy; never reset the original as a workaround | `TodoDatabaseStartup.cs`, `docs/database.md` |
| Later local migrations fail against an existing clean-install DB | the DB was originally created through `EnsureCreatedAsync`, so EF migration history is absent | preserve the original database and use a reviewed baseline strategy validated on a restored copy; recreate only explicitly disposable test data | `docs/database.md` |

## Authentication Problems

| Symptom | Likely cause | Fix |
|---|---|---|
| Request returns `429` | gateway or service quota exhausted | Wait for [`Retry-After`](API.md#rate-limits). The JSON `retryAfter` gives the same delay in seconds. A one-minute Redis window can require 61 seconds. Avoid replaying writes automatically. |
| Login works but todo/category calls return `401` | JWT secret/issuer/audience mismatch between Auth and consumers | ensure all services receive the same `JwtSettings__Secret`, issuer, and audience |
| `POST /auth/...` returns `403 CSRF_VALIDATION_FAILED` | missing or stale `X-CSRF-Token` / `XSRF-TOKEN` | call `GET /auth/api/v1/auth/csrf-token`, then retry mutation |
| Refresh returns `204 No Content` | no refresh cookie was sent; this is expected before login or after session expiry | log in again; use gateway URL consistently and inspect `refresh_token` cookie path `/auth/api/v1/auth` if a remembered session should exist |
| Profile email verification returns `400 Verification token is required` | old frontend called the token-confirm endpoint without a token | use the updated profile action, which sends a fresh verification link through `POST /auth/api/v1/users/me/verify-email` |
| Verification email only appears in logs | `Email__Provider` is still `Log` | set `Email__Provider=GmailSmtp`, `Email__Username`, and `Email__Password` in `.env`, then restart Auth API |
| Gmail SMTP send fails authentication | normal Google password used, 2-Step Verification disabled, or App Password revoked | enable 2-Step Verification and create a Google App Password for `Email__Password` |
| Verification link or site works on the host but fails on a phone | loopback link, stale LAN address, firewall or network isolation | Use [LAN mode](getting-started.md#stopping-and-help) only on an approved test network with disposable credentials. Verify the printed address on the client. A host probe cannot establish remote reachability. |
| Local access times out with a VPN or proxy | traffic may be routed away from the local listener | Check the listener and proxy routing with the network owner before changing network policy. |
| In-app notifications / unread bell never populate (no error shown) | the gateway lacked an HTTP route for the notification REST API — `GET/POST /realtime/api/v1/notifications/*` was being matched by the WebSocket route and failing with `503`, silently (calls are best-effort) | fixed in `ocelot.json` / `ocelot.Docker.json` (HTTP route `/realtime/api/v1/{everything}` → RealtimeApi); pull latest and restart the gateway, then log in fresh so a valid token is sent |
| `Error: Failed to start the connection: WebSocket failed to connect … proxy blocking WebSockets` | the browser's WebSocket upgrade to the SignalR hub (`/realtime/hubs/notifications`) is being intercepted by a system proxy / VPN tunnel on the host | turn on your VPN client's **Allow LAN / local-network** option (or stop the VPN) so the same-host hub connection goes direct, then refresh. Even if the WS stays down, the bell still catches up over REST on tab focus/reload (see the row above) |
| Browser blocks `https://<laptop-lan-ip>:5132/...` with a CSP `connect-src` error | frontend CSP is upgrading local HTTP API calls to HTTPS | use the updated frontend CSP, restart Next.js, and confirm the response header no longer contains `upgrade-insecure-requests` in development |
| Browser opened on `localhost:3000` gets CSRF/CORS failures while API points at `<laptop-lan-ip>:5132` | frontend and API hosts are mixed, so CSRF/auth cookies are scoped to a different browser host | use the updated frontend config; it maps `localhost:3000` to `localhost:5132` and `<laptop-lan-ip>:3000` to `<laptop-lan-ip>:5132`; restart Next.js after config changes |
| Verified email status stays stale after clicking link | browser is using an older frontend bundle or token refresh failed | hard-refresh the frontend; current `/auth/verify-email?token=...` auto-verifies and refreshes the session when possible |
| Session does not restore after reload | refresh cookie absent/expired, or an old frontend build is racing CSRF or refresh-token rotation | log in again; verify `rememberMe` behavior, hard-refresh the frontend, and confirm `frontend/src/lib/auth-public.ts` is serializing refresh calls |
| 2FA code rejected | code missing/invalid or setup not confirmed; login accepts six digits or a recovery code in XXXXX-XXXXX format | restart enable/confirm flow |

## Todo And Category Problems

| Symptom | Likely cause | Fix |
|---|---|---|
| Todo create/update rejects category | category does not belong to current user or Category gRPC unavailable | verify category id and `GrpcServices__CategoryApi` |
| Shared user cannot be added | users are not accepted friends | send and accept friend request first |
| Public/shared todo not visible to friend | friendship check failed, task is not `isPublic`, and no direct share row exists | verify accepted friendship, `isPublic`, and `sharedWithUserIds` |
| Hidden shared task shows `Hidden task` with empty metadata | expected redaction | reveal/unhide explicitly to fetch full detail |
| Long todo description fails persistence | validator/EF length mismatch | keep descriptions <= 2000 until code is reconciled |
| Category list response shape surprises frontend | controller returns wrapper/result shape | use `parseApiResponse` / `toCategoryList` |

## Messaging And Realtime Problems

| Symptom | Likely cause | Fix |
|---|---|---|
| Message send fails validation | missing recipient/subject/body or subject/body too long | subject <= 200, body <= 10000, recipient id required |
| Message pagination fails | page/pageSize invalid | page > 0, pageSize 1-100 |
| SignalR auth fails | missing/expired token or wrong gateway URL | use the SignalR accessTokenFactory for gateway `/realtime/hubs/notifications`; do not reuse query tokens for ordinary REST calls |
| Notifications never appear anywhere (empty bell, no card/branch badges, no live toast) even though `GET /realtime/api/v1/notifications/summary` returns `200 {"totalUnread":0,...}` | RealtimeApi consumes `NotificationEvent` from RabbitMQ but cannot resolve the handler, so it skips + ACKs the message and persists nothing. Symptom of registering the event handler by its interface instead of its concrete type (the bus resolves `GetService(typeof(THandler))`) | fixed by registering handlers by concrete type in `AddRealtimeInfrastructure` (`AddScoped<NotificationEventHandler>()` / `AddScoped<RealtimeSyncEventHandler>()`); restart RealtimeApi. Diagnose: realtime log shows `Handler NotificationEventHandler could not be resolved`; TodoApi outbox rows are `Processed` but `planora_realtime.Notifications` is empty |
| Live notification toast fires but the bell/badge unread counts never populate, and `planora_realtime.Notifications` stays empty (host-process / `Start-Planora-Local.ps1` mode) | RealtimeApi has no `RealtimeDatabase` connection string, so `AddRealtimeInfrastructure` registers the no-op `NullNotificationStore` — it pushes over SignalR but persists nothing, and the read store always returns empty | ensure the launcher injects `ConnectionStrings__RealtimeDatabase` (it now includes `RealtimeDatabase = planora_realtime` in `Set-LocalPostgresConnectionEnvironment`); restart. Diagnose: realtime log shows `📬 Handling NotificationEvent … delivered to user` yet the DB table count never increases |
| `Failed to start the connection: WebSocket failed to connect` at login | realtime service still booting / momentary gateway WS-upgrade hiccup; `withAutomaticReconnect()` does NOT retry a failed *initial* connect | the frontend client now retries the initial connect with backoff (2s/5s/10s/30s) and self-heals; if it keeps failing, verify RealtimeApi is up and the gateway `/realtime` ws route is reachable |
| Active connections empty | user has no active hub connection or different token/user | reconnect frontend and verify bearer token |
| Broadcast rejected | user is not Admin | use an admin account |

## Frontend Problems

| Symptom | Likely cause | Fix |
|---|---|---|
| API URL falls back to localhost | `NEXT_PUBLIC_API_URL` invalid | set origin-only URL, no path/query/hash |
| Browser requests `/favicon.ico` | some browsers and cached tabs still probe the legacy ICO path | `/favicon.ico` rewrites to `/favicon.svg`; hard-refresh if the browser cached the old 404 |
| Frontend build fails on lint separately | lint is explicit CI gate, Next build ignores build-time lint hook | run `npm --prefix frontend run lint` |
| Windows says `next` is unrecognized even though `frontend/node_modules/.bin/next.cmd` exists | `cmd.exe` drops an inherited `PATH` over 8191 characters. npm adds its own bin directories before running scripts. | Start with the local launcher. For long paths it reserves space for npm by limiting the frontend job to 6144 characters, keeping Windows, Node, npm and Git first. The parent shell and API jobs retain their paths. |
| Auth interceptor loops | public auth calls accidentally used main API client | use `frontend/src/lib/auth-public.ts` for refresh/validate/auth bootstrap |
| Category filter stuck | Stored per-account filter may reference stale category IDs | Clear only `todos-cat-filter:<currentUserId>`, or clear that account's filters in the UI. The unscoped legacy key is not read by the current implementation |
| `ChunkLoadError`, and JS/CSS served as `text/plain` | `.next` was rebuilt out from under a reader: a running `next dev` / `next start` holding the old manifest, `class-audit.mjs` reading `.next/static`, or `live-scan.mjs` / `focus-scan.mjs` driving the running server over HTTP. The client asks for a chunk the previous build named and the new build no longer has, and what comes back is not JavaScript | stop the server and any running scan first, then `Remove-Item -Recurse -Force frontend/.next`, rebuild, restart. It presents as an application crash but nothing in the source is wrong. Never start a build while a scan is mid-run |
| `next-env.d.ts` shows as modified with no edit | it is generated, and dev and production builds write different paths into it (`.next/dev/types` vs `.next/types`) | `git checkout -- frontend/next-env.d.ts`; never commit the flip |
| A dev-server page renders blank with no error | the HMR websocket is blocked (a VPN or local proxy), so React never hydrates | verify against a production build (`npm run build && npm start`); the blank page is a dev-environment artefact, not a product defect |
| A Tailwind class has no visual effect and no error | the class names something the theme does not define. `frontend/tailwind.config.ts` REPLACES rather than extends five scales — `colors`, `fontSize`, `fontWeight`, `boxShadow` and `borderRadius` — so a class Tailwind normally ships emits no CSS at all: `bg-primary-600`, `text-orange-700`, `text-sm` / `text-lg` / `text-2xl` (the scale is semantic — `caption`, `body`, `title`, `display`, `hero`), `font-light`, `font-black`, `shadow-2xl`, `rounded-3xl`. Nothing errors: the element is simply invisible, or unstyled, or the same size as its neighbour | `npm --prefix frontend run build` then `node tools/ui-audit/class-audit.mjs`; it extracts every utility-looking token from `className` strings in `src` and lists the ones that emitted no rule into the built stylesheet |
| A size class disappears when combined with a colour class | `tailwind-merge` treats an unrecognised `text-*` as a colour and drops the size | every custom scale must be registered in `extendTailwindMerge` in `frontend/src/lib/utils.ts` |
| A `.touch-target` hit area accepts no taps | `pointer-events` is inherited, or an ancestor/self has `overflow: hidden` clipping the pseudo-element | keep the explicit `pointer-events: auto` in the utility; remove `overflow-hidden` from the control itself |
| A control has no visible focus ring, and the computed style says it has an outline | Tailwind's `outline-none` / `focus:outline-none` does not remove an outline — it compiles to `outline: 2px solid transparent` for forced-colors mode. That beats the deliberately zero-specificity `:where(a, button, input, …):focus-visible` rule in `frontend/src/app/globals.css`, leaving two pixels of nothing. An inline `outline: "none"` beats the stylesheet outright | delete the `outline-none` and let the global rule apply; it is the one focus indicator in the product. A text field is the exception: give it `field-box` (boxed) or `field-naked` inside a `field-rule` / `field-shell` container, which draw the indicator on its own shape. Re-measure with `node tools/ui-audit/focus-scan.mjs`, which reports presence and contrast separately |
| A modal's focus trap does nothing: focus stays on the page behind, Tab walks out, focus never returns to the trigger | a `useRef` was read in an effect against content that mounts a tick later. `ModalPortal` renders `null` on its first pass and creates the portal from its own effect, so the effect sees `ref.current === null`, returns, and — since its dependencies never change again — never runs a second time | use a callback ref backed by state, as `frontend/src/hooks/use-focus-trap.ts` does: storing the node in state re-runs the effect at the moment the element attaches. A hook test that mounts without a portal will pass either way, so cover the portalled configuration |
| A bare-letter shortcut (`c`, `j`, `?`) fires while the user is typing in a rich-text field | the guard reads `target.isContentEditable`. A caret inside a nested node of an editable region reports the property on an ANCESTOR, not on the node the event came from, so the guard is false for the real target | add `target.closest("[contenteditable]:not([contenteditable='false'])")` alongside the tag and `isContentEditable` checks. The three-way test lives in `frontend/src/hooks/use-list-navigation.ts` and `frontend/src/components/ui/shortcuts-overlay.tsx`; they must not drift |
| React logs a hydration mismatch and throws away the server render on a page that shows a ⌘/Ctrl shortcut hint | `navigator` was read during render to choose the spelling. The server has no `navigator`, so it emits "Ctrl" and the client emits "⌘" | resolve it in an effect with `false` (the Ctrl spelling) as the pre-effect default, as `useIsApplePlatform` in `frontend/src/components/ui/shortcuts-overlay.tsx` does; the command palette and the app bar both read it |
| Removing a task field does not clear it | Omitted fields are merged rather than cleared | Priority shortcuts send only `{ priority }`. Use the endpoint's explicit clear flags or documented clear values when removing dates, categories or description; see [the update contract](API.md#put-todosapiv1todosid-is-a-merge-not-a-replace). Do not reconstruct a full task from a redacted list DTO for a priority edit |
| A component disappears on a frame instead of playing its exit animation | the component returns `null` above its own `AnimatePresence`. Unmounting the subtree takes the presence boundary with it, so there is nothing left to run the exit | keep the boundary above the thing that animates. `UpdatePill` has no early return: at a count of zero it still renders its zero-height sticky strip, which occupies nothing, holds nothing focusable and says nothing |

## CI Problems

| Symptom | Likely cause | Fix |
|---|---|---|
| Backend build fails on warnings | repo treats warnings as errors | fix warning or update project-wide rules intentionally |
| npm audit fails | HIGH or CRITICAL vulnerability | update dependency or document accepted risk |
| Gitleaks fails | secret-like value committed | rotate secret if real; replace committed value with placeholder |

## Diagnostic Commands

```powershell
docker compose --env-file .env config --quiet
docker compose ps
docker compose logs api-gateway --tail=100
docker compose logs auth-api --tail=100
Invoke-WebRequest http://localhost:5132/health
Invoke-WebRequest http://localhost:5132/auth/health
```

Frontend:

```powershell
npm --prefix frontend run lint
npm --prefix frontend run type-check
npm --prefix frontend run test
```

Backend:

```powershell
dotnet build Planora.sln
dotnet test Planora.sln --settings coverage.runsettings
```
