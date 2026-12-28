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
| `docker compose` reports missing variable | `.env` missing or placeholders still present | copy `.env.example` to `.env` and fill required values | `docker-compose.yml` uses `${VAR:?message}` |
| PostgreSQL connection refused on `5432` | Compose maps PostgreSQL to host `5433` | use `localhost:5433` from host tools | `docker-compose.yml` |
| Redis auth failure | Redis started with `requirepass`, service connection string lacks password | set `REDIS_PASSWORD` and password-bearing Redis connection strings | `docker-compose.yml` |
| RabbitMQ login fails | wrong `RABBITMQ_USER` / `RABBITMQ_PASSWORD` | update `.env`, recreate RabbitMQ container if credentials were initialized differently | `docker-compose.yml` |
| Service exits on JWT config | `JwtSettings:Secret` missing or too short | set `JWT_SECRET` with at least 32 chars | `ConfigurationValidator.cs`, service startup |
| Service exits on gRPC service-key startup validation | `GrpcSettings:ServiceKey` (`GRPC_SERVICE_KEY`) is missing or shorter than 16 characters | generate a key (`openssl rand -base64 32`) and set it on every service AND the gateway to the same value | `ServiceKey*Interceptor.cs` |
| `/health/ready` returns 503 but `/health/live` returns 200 | a dependency failed on the service, including PostgreSQL for Realtime with durable notifications enabled. Gateway has no dependency checks | inspect registered health checks and dependency logs; the default probe response is aggregate plaintext, not a per-check JSON report | `BuildingBlocks/.../HealthCheckExtensions.cs`, `docs/deployment.md` |
| Probe traffic floods trace backend | `/health*` paths leaking into traces | the OpenTelemetry pipeline already filters paths beginning with the `/health` segment; verify the configured exporter is not adding its own instrumentation | `BuildingBlocks/.../Logging/TelemetryConfiguration.cs` |
| Docker launcher says `.env` missing | file was not copied from template | Follow the [first-run configuration steps](getting-started.md) and preserve any existing credentials. | `Start-Planora-Docker.ps1` |
| Every API call through the gateway returns `404` although the launcher reported the service as started | an **unrelated application** holds one of Planora's ports (e.g. `5100`). Windows grants both binds when the two servers land on different address families (one on `0.0.0.0`, the other on `[::]`), so both start "successfully" and the gateway's downstream call reaches the foreign server | the launcher now refuses to start and names the process/PID/executable holding the port; stop that application (`Stop-Process -Id <PID> -Force`) or change its port, then rerun `.\Start-Planora-Local.ps1`. Check by hand with `Get-NetTCPConnection -LocalPort 5100 -State Listen` — more than one `OwningProcess` means a conflict | `Start-Planora-Local.ps1` (`Stop-PlanoraProcesses`), `scripts/PortChecker.psm1` (`Test-PortFree`) |
| A neighbouring project's service dies whenever Planora starts or stops | the launcher used to decide what it may kill by process *name*: any `dotnet`/`node` on a Planora port counted as a stale Planora run | ownership is now decided by where the process was launched (`Test-ProcessUnderPath`, called with `-RepoRoot`), so a foreign owner is reported as a conflict instead of terminated. Keep the two projects on disjoint ports as well — EDU-ECON moved its backend off `5100` to `5198` for exactly this reason | `scripts/PortChecker.psm1` (`Test-ProcessUnderPath`, `Get-PortOwner`), `Start-Planora-Local.ps1` |
| Launcher sits silent for minutes after `[PidManager] No services are tracked. Nothing to stop.` | the port checks asked `Get-NetTCPConnection` — a CIM query that took ~8.5 s per call on a machine with a VPN, Docker/WSL adapters and thousands of sockets — twice for each of ~13 ports, so stopping old processes took ~157 s with nothing on screen | `scripts/PortChecker.psm1` now reads the OS listener table (`Get-ListeningTcpPorts`, ~30 ms) and one `netstat -ano` pass (`Get-TcpPortOwnerTable`, a listening row recognised by its `*:0` remote address, not by the state column Windows localises); the whole step takes a few seconds. Time it by hand with `Measure-Command { Get-NetTCPConnection -State Listen }` | `scripts/PortChecker.psm1`, `Start-Planora-Local.ps1` (`Stop-PlanoraProcesses`, `Test-PortListensOnLan`) |
| Launcher stops at `Shutting down .NET build servers...` and never moves on | a .NET build server (Roslyn's `VBCSCompiler`, an MSBuild worker node or the Razor server) stopped answering on its named pipe, and `dotnet build-server shutdown` waited for it forever; the old `& dotnet ... 2>&1 \| Out-Null` also waited for every process holding its output streams | the launcher now runs the shutdown through `Invoke-NativeWithTimeout` (output drained asynchronously, the process awaited, its tree killed after 20 s) and, on a timeout, stops the build server processes directly with `Stop-DotnetBuildServers` before building. They are disposable: the next build starts fresh ones. By hand: `dotnet build-server shutdown`, or `Get-Process VBCSCompiler \| Stop-Process -Force` | `Start-Planora-Local.ps1` (`Stop-PlanoraProcesses`, `Invoke-NativeWithTimeout`, `Stop-DotnetBuildServers`) |
| Launcher fails to import `PidManager`, `PortChecker`, or `HealthChecker` with a parser error | Windows PowerShell can misread UTF-8 script files that contain non-ASCII punctuation | keep `Start-Planora-*.ps1` and `scripts/*.psm1` ASCII-compatible, then rerun `.\Start-Planora-Local.ps1` or `.\Start-Planora-Docker.ps1` | `Start-Planora-Local.ps1`, `scripts/PidManager.psm1`, `scripts/PortChecker.psm1`, `scripts/HealthChecker.psm1` |
| Auth API exits with PostgreSQL `42P17: functions in index predicate must be marked IMMUTABLE` | a partial index filter contains a non-immutable expression such as `NOW()` | keep refresh-token partial indexes filtered only by immutable column predicates, preserve the original database, inspect the partial schema and validate the correction on a restored copy; recreate only explicitly disposable test data | `RefreshTokenConfiguration.cs`, `docs/database.md` |
| Frontend says `Cannot find module ...node_modules\next\dist\bin\next` | `node_modules` has a stale Next.js command shim but the Next package payload is incomplete | rerun the launcher; it removes the incomplete `node_modules/next` package and stale Next shims before reinstalling dependencies | `Start-Planora-Local.ps1`, `Start-Planora-Docker.ps1` |
| Todo startup rejects an existing schema | unknown/gapped migration history or a non-equivalent legacy schema | preserve the database, inspect the startup error and validate a restored copy; never reset the original as a workaround | `TodoDatabaseStartup.cs`, `docs/database.md` |
| Later local migrations fail against an existing clean-install DB | the DB was originally created through `EnsureCreatedAsync`, so EF migration history is absent | preserve the original database and use a reviewed baseline strategy validated on a restored copy; recreate only explicitly disposable test data | `docs/database.md` |

## Authentication Problems

| Symptom | Likely cause | Fix |
|---|---|---|
| Login works but todo/category calls return `401` | JWT secret/issuer/audience mismatch between Auth and consumers | ensure all services receive the same `JwtSettings__Secret`, issuer, and audience |
| `POST /auth/...` returns `403 CSRF_VALIDATION_FAILED` | missing or stale `X-CSRF-Token` / `XSRF-TOKEN` | call `GET /auth/api/v1/auth/csrf-token`, then retry mutation |
| Refresh returns `204 No Content` | no refresh cookie was sent; this is expected before login or after session expiry | log in again; use gateway URL consistently and inspect `refresh_token` cookie path `/auth/api/v1/auth` if a remembered session should exist |
| Profile email verification returns `400 Verification token is required` | old frontend called the token-confirm endpoint without a token | use the updated profile action, which sends a fresh verification link through `POST /auth/api/v1/users/me/verify-email` |
| Verification email only appears in logs | `Email__Provider` is still `Log` | set `Email__Provider=GmailSmtp`, `Email__Username`, and `Email__Password` in `.env`, then restart Auth API |
| Gmail SMTP send fails authentication | normal Google password used, 2-Step Verification disabled, or App Password revoked | enable 2-Step Verification and create a Google App Password for `Email__Password` |
| Verification link works on the laptop but not on phone/tablet in the same Wi-Fi | email link or frontend bundle still uses `localhost`, or the Windows Firewall has no inbound rule for `3000`/`5132` | run `.\Start-Planora-Local.ps1 -Lan` and **approve the one-time UAC prompt** — it auto-syncs `Frontend__BaseUrl` / `NEXT_PUBLIC_API_URL` to the current LAN IP, opens the firewall for `3000`/`5132` (inbound, LocalSubnet, all profiles) and **verifies the rule was actually created**. The closing banner states per port whether inbound is genuinely open; if it reports the firewall CLOSED, run the elevated `New-NetFirewallRule` command it prints, then re-run `-Lan` |
| The app times out **on this same PC** (localhost or the LAN IP) while a VPN/proxy is connected | a TUN-mode VPN or a system HTTP proxy on the host routes the host's own loopback / LAN IP into the tunnel and blackholes it — the server itself is healthy | this is a VPN-client setting, not an app bug: turn on the VPN's **Allow LAN / local-network** option (or add `<local>;127.*;10.*;172.16-31.*;192.168.*` to its proxy bypass), or stop the VPN while you work locally. The `-Lan` verdict self-tests and confirms whether the LAN IP is reachable from this host |
| Phone/tablet still cannot open `http://<laptop-lan-ip>:3000` | (1) the firewall rule was never created — the UAC prompt was declined or missed; (2) a strict-route TUN VPN on the host is blackholing the LAN subnet; (3) wrong/stale IP, Wi-Fi client isolation, or a VPN on the *phone* | Read the `-Lan` **verdict** — it actively self-tests and tells you which. If it says the firewall is CLOSED, run the `New-NetFirewallRule` line it prints from an elevated PowerShell (Win+X → "Terminal (Admin)") and re-run `-Lan`. If it says the VPN is intercepting the LAN, turn ON the VPN client's **Allow LAN / Bypass LAN** or stop it while sharing. Always open the **exact** URL it prints (the DHCP IP changes), on the same non-guest / non-AP-isolated Wi-Fi |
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
