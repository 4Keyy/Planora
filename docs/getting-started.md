# Getting Started

This guide explains the supported local launch commands and first-user flow. Startup prepares configured databases; an existing database must satisfy its service's schema and migration-history checks. See [known limitations](known-limitations.md) and [database initialization](database.md#startup-and-schema-initialization).

<!-- contents:start -->
## Contents

- [Prerequisites](#prerequisites)
- [1. Create .env](#1-create-env)
- [2. Choose A Launch Mode](#2-choose-a-launch-mode)
- [3. Verify The System](#3-verify-the-system)
- [4. First Successful User Flow](#4-first-successful-user-flow)
- [Manual Commands](#manual-commands)
- [Known Startup Caveats](#known-startup-caveats)
<!-- contents:end -->

## Prerequisites

| Requirement | Recommended version | Used by |
|---|---:|---|
| .NET SDK | 10.x | backend services and xUnit tests |
| Node.js | 22.22.2+ on the 22.x line or 24.15+ on the 24.x line for development and tests. CI requests 22. | frontend |
| npm | bundled with Node | frontend dependencies/scripts |
| Docker Desktop | recent stable | PostgreSQL, Redis, RabbitMQ, optional backend containers |
| PowerShell | 7.x recommended; Windows PowerShell can run the scripts when launcher/helper files remain ASCII-compatible | launch scripts |

Evidence:

- `Directory.Build.props` sets `TargetFramework` to `net10.0`.
- `frontend/package.json` uses `next` and `eslint-config-next` `^16.5.3`, React `^19.3.1` and TypeScript `^5.7.2`. Use the checked-in lockfile for the [December security release](https://nextjs.org/blog/december-2026-security-release) and subsequent fixes.
- `docker-compose.yml` defines PostgreSQL 16, Redis 7, RabbitMQ 3.13, and backend containers.
- `Start-Planora-*.ps1` imports helper modules from `scripts/*.psm1`; those files avoid non-ASCII punctuation so Windows PowerShell can parse them reliably.

## 1. Create `.env`

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

Keep existing credentials when reusing local data. Changing `POSTGRES_PASSWORD`
in the file does not reset the password on an existing PostgreSQL volume.
For a new installation, replace the placeholders with separate values.
Docker Compose requires at least these settings.

```env
POSTGRES_PASSWORD=<strong-password>
REDIS_PASSWORD=<strong-password>
RABBITMQ_USER=<user>
RABBITMQ_PASSWORD=<strong-password>
JWT_SECRET=<at-least-32-characters>
GRPC_SERVICE_KEY=<at-least-16-characters>
```

`JWT_SECRET` must be shared by every backend service. If it differs between services, login can succeed but downstream calls return `401`.

## 2. Choose A Launch Mode

### Option A: Docker Backend + Local Frontend

```powershell
.\Start-Planora-Docker.ps1
```

What the script does:

- loads `.env` into the process environment;
- verifies Docker, `.env`, `JWT_SECRET`, Node, and npm;
- stops existing Planora processes;
- starts `postgres`, `redis`, `rabbitmq`, all backend services, and the API Gateway through Docker Compose;
- runs the Next.js frontend locally on port `3000`;
- checks health endpoints.

Evidence: `Start-Planora-Docker.ps1`, `docker-compose.yml`.

### Option B: Docker Infrastructure + Local .NET Services

```powershell
.\Start-Planora-Local.ps1
```

What the script does:

- starts PostgreSQL, Redis, and RabbitMQ containers;
- runs each .NET service locally with `dotnet run`;
- rewrites Docker-style env values to local host/port values where needed;
- runs the frontend locally, installing dependencies first when the Next.js command shim or runtime package is missing.

Use this mode when actively debugging backend services.

Evidence: `Start-Planora-Local.ps1`, `scripts/PidManager.psm1`, `scripts/PortChecker.psm1`, `scripts/HealthChecker.psm1`.

### Clean Mode

Both launch scripts support `-Clean`:

```powershell
.\Start-Planora-Docker.ps1 -Clean
.\Start-Planora-Local.ps1 -Clean
```

The scripts describe `-Clean` as a rebuild/cleanup of code artifacts or images. They explicitly do not wipe database volumes.

### Stopping and help

Both launchers also accept `-Stop` and `-Help`:

- `Start-Planora-Local.ps1 -Stop` stops every process the launcher started and
  frees their ports, leaving infrastructure containers and data volumes untouched.
- `Start-Planora-Docker.ps1 -Stop` stops the host frontend and runs
  `docker compose down` (containers + network only); data volumes are preserved.
- `-Help` on either prints the full option list and exits. Both also support
  `-SkipFrontend`, `-NoBrowser`, and `-ExitAfterHealthCheck`.

`-SkipBuild`, `-Lan`, and `-Prod` exist on `Start-Planora-Local.ps1` only.
`-Lan` opens the Windows Firewall for ports `3000` and `5132` (inbound, LocalSubnet
only — it asks for elevation once), self-tests that the LAN IP actually answers, and
prints a share URL another device on the same Wi-Fi can open.

### Production-config run (`-Prod`)

`Start-Planora-Local.ps1 -Prod` shares on the LAN exactly like `-Lan`, but runs the whole stack in a
production configuration: Release backend builds, `ASPNETCORE_ENVIRONMENT=Production` (production
error handling, logging and middleware), the Redis-backed distributed rate limiter, and a real
Next.js production build (`next build` + `next start`) instead of the dev server. Because a local run
terminates no TLS it serves plain HTTP on the LAN and sets `Security__RequireHttps=false` so the
browser still accepts the auth cookies; real deployments keep `Secure` cookies behind their HTTPS
front door. The first production frontend build adds about a minute to startup.

### Schema Bootstrap On First Start

All six services prepare their configured stores during startup. Todo uses guarded migration-history/schema validation; Realtime prepares its optional durable log before subscriptions start. `DatabaseStartup.EnsureReadyAsync` looks at what the assembly ships: if it
carries EF migrations it applies the pending ones with `MigrateAsync`, and if it carries none it
creates the schema from the current EF model with `EnsureCreatedAsync` and logs a warning saying so.

Which path each service takes today:

| Service | Migrations in the repository | Startup path |
|---|---|---|
| Todo | reviewed historical chain and snapshot migration | `TodoDatabaseStartup`; validates history/schema before migration or compatible baseline adoption |
| Realtime | yes — `20260615211750_InitialRealtimeNotifications` | `RealtimeDatabaseStartup`; initializes the configured durable log |
| Auth, Category, Messaging, Collaboration | no | `EnsureCreatedAsync` |

`.gitignore` carries `**/Migrations/**`, so a migration you generate locally stays yours by default;
the Todo and Realtime files predate that rule, are tracked, and must not be deleted in a cleanup.
Do not mix the two paths on one persistent database — see
[`database.md`](database.md#startup-and-schema-initialization).

## 3. Verify The System

Expected local URLs:

| Target | URL |
|---|---|
| Frontend | `http://localhost:3000` |
| API Gateway | `http://localhost:5132` |
| Gateway liveness probe | `http://localhost:5132/health/live` |
| Gateway readiness probe | `http://localhost:5132/health/ready` |
| Gateway aggregate health | `http://localhost:5132/health` |
| Auth aggregate health via gateway | `http://localhost:5132/auth/health` |
| Todo aggregate health via gateway | `http://localhost:5132/todos/health` |
| Category aggregate health via gateway | `http://localhost:5132/categories/health` |
| Messaging aggregate health via gateway | `http://localhost:5132/messaging/health` |
| Collaboration aggregate health via gateway | `http://localhost:5132/collaboration/health` |
| Realtime aggregate health via gateway | `http://localhost:5132/realtime/health` |
| RabbitMQ UI | `http://localhost:15672` |

A `503` on `/health/ready` means a registered ready-tagged check failed. Gateway has no dependency checks. Realtime checks connectivity to its configured database. Without `RealtimeDatabase`, a healthy Realtime process can still have an empty notification history. Probe the relevant service and exercise a real API flow. See
[`docs/architecture.md`](architecture.md) "Health Probe Architecture".

The frontend calls the gateway through `NEXT_PUBLIC_API_URL`, defaulting to `http://localhost:5132` in `frontend/next.config.js`.

## 4. First Successful User Flow

1. Confirm the Todo schema/migration baseline is ready, then open `http://localhost:3000`.
2. Register a new user.
3. Create a category.
4. Create a todo assigned to that category with the New task panel; `C` opens it and requests title focus on Dashboard or Tasks.
5. Mark the todo as done or move it through status changes.
6. Press `?` to confirm the shortcut map renders; the task list should answer `J`/`K`.
7. Open the profile/security page and confirm the user profile loads.

Relevant implementation:

- frontend routes: `frontend/src/app/auth/register/page.tsx`, `frontend/src/app/(app)/tasks/page.tsx`, `frontend/src/app/(app)/categories/page.tsx`, `frontend/src/app/(app)/profile/page.tsx`
- API client: `frontend/src/lib/api.ts`
- auth store: `frontend/src/store/auth.ts`
- backend controllers: `AuthenticationController.cs`, `TodosController.cs`, `CategoriesController.cs`, `UsersController.cs`

## Manual Commands

Use these when you do not need the full launcher.

```powershell
dotnet restore Planora.sln
dotnet build Planora.sln
dotnet test Planora.sln --settings coverage.runsettings
```

```powershell
Push-Location frontend
npm ci
Pop-Location
npm --prefix frontend run dev
npm --prefix frontend run lint
npm --prefix frontend run type-check
npm --prefix frontend run test
npm --prefix frontend run build
```

The frontend script names are defined in `frontend/package.json`.

## Known Startup Caveats

| Caveat | Why it matters | Source |
|---|---|---|
| `.env.example` placeholders must be replaced before Compose can resolve required variables. | Compose uses `${VAR:?message}` for required secrets. | `docker-compose.yml` |
| Compose exposes PostgreSQL on host port `5433`. | The local launcher keeps explicit loopback ports. Set the target for standalone API and EF commands. | [Local database targets](development.md), `Start-Planora-Local.ps1` |
| Auth service local REST routing goes through port `5030` in Ocelot, while Docker host mapping exposes auth on `5031`. | Use gateway URLs for browser/API testing to avoid mixing internal service ports. | `Planora.ApiGateway/ocelot.json`, `docker-compose.yml` |
| State-changing auth requests require CSRF even when anonymous. | Login/register/refresh/reset can fail with `403` if the frontend CSRF bootstrap is bypassed. | `CsrfProtectionMiddleware.cs`, `frontend/src/lib/csrf.ts` |

More fixes: [`troubleshooting.md`](troubleshooting.md).
