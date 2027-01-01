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

First check [storage and restore selection](deployment.md#local-startup).
Both launchers can reuse existing Compose volumes. For a verified PostgreSQL
restore, both require the selected volume and Docker mode also requires
[verified avatars](deployment.md#restored-avatars). Keep the originals offline.

> **Inspecting a restore?** Keep the recovered stack offline and run API and UI
> checks on a [separate disposable stack](backup-recovery.md). Selecting a volume
> alone leaves retention enabled. Even with a
> [retention hold](deployment.md#pause-retention-on-a-restored-copy), launching
> for a health check can run migrations and start message consumers.

### Option A: Docker Backend + Local Frontend

```powershell
.\Start-Planora-Docker.ps1
```

What the script does:

- loads `.env` into the process environment;
- verifies Docker, `.env`, `JWT_SECRET`, Node, and npm;
- stops tracked host jobs for the selected services in this checkout and checks the frontend port when enabled;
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

For a clean rebuild, use the command for your launch mode.

```powershell
.\Start-Planora-Docker.ps1 -Clean
.\Start-Planora-Local.ps1 -Clean
```

`-Clean` rebuilds artifacts or images and preserves data volumes.
It does not protect uploads stored only in a container's writable layer.

### Optional MCP integration

Install the [official Planora MCP server](https://github.com/4Keyy/Planora-MCP)
once for this checkout, then start Planora locally as usual. On Windows the
launcher waits for the gateway and Auth health checks and reports how many tools
the service exposes. Complete the first sign-in in a separate terminal with
`windows/Manage.ps1 Connect` from the MCP checkout. Use `windows/Manage.ps1 Status`
to check discovery. The local service works with `-Prod` and `-SkipFrontend`.
It has no LAN listener. Pass `-SkipMcp` to skip it for this run.
The Docker launcher stays independent.

### Stopping and help

Both launchers also accept `-Stop` and `-Help`:

- `Start-Planora-Local.ps1 -Stop` stops this checkout's tracked Local jobs.
  Infrastructure containers and data volumes stay in place.
- `Start-Planora-Docker.ps1 -Stop` stops the tracked Docker frontend and runs
  `docker compose down --remove-orphans` for the project. Named volumes remain.
- Ctrl+C and `-ExitAfterHealthCheck` stop this run's host jobs and leave containers running.
- `-Help` on either prints the full option list and exits. Both also support
  `-SkipFrontend`, `-NoBrowser`, and `-ExitAfterHealthCheck`.

`-SkipBuild`, `-Lan`, and `-Prod` exist on `Start-Planora-Local.ps1` only.
`-Lan` checks Windows Firewall rules for ports `3000` and `5132` and may request
elevation to allow inbound connections from the local subnet. A successful host
probe still needs verification from the intended client.

### Production-config run (`-Prod`)

`Start-Planora-Local.ps1 -Prod` implies `-Lan` and serves plain HTTP with
`Security__RequireHttps=false`. Use only a trusted test network and disposable
credentials. It runs Release builds with `ASPNETCORE_ENVIRONMENT=Production`,
Redis-backed service limits, in-memory gateway limits and `next build` + `next start`.
This local mode provides no TLS or [deployment readiness check](deployment.md#confirmed-rollout-blockers).

### Schema Bootstrap On First Start

All six services have tracked EF migrations and snapshots. Normal startup may
change the configured databases. Preserve backups and inspect schema or history
errors on a restored copy before attempting an upgrade.

| Service | Startup path |
|---|---|
| Auth, Category, Messaging, Collaboration | Service-specific guards use `VersionedDatabaseStartup` to check history and schema before migration or compatible adoption |
| Todo | `TodoDatabaseStartup` validates its reviewed chain and legacy schema before migration or adoption |
| Realtime | `RealtimeDatabaseStartup` prepares the optional durable store and verifies compatible model-created schemas without adopting their history |

List new migration files and their designers in both `.gitignore` and `.dockerignore`.
Run `tests/PublishConfiguration.Tests.ps1` to check the lists. Pass `-DockerContext`
with the name of a local Docker context to verify the resulting copy as well.
Review the [database startup rules](database.md#startup-and-schema-initialization).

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
