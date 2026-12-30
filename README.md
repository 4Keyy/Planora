<div align="center">

<img src="docs/assets/logo.svg" alt="Planora" width="96" height="96" />

# Planora

**Organise. Share. Collaborate — in real time.**

**Planora is a personal productivity & task-collaboration platform**, with six
**.NET 10 services** behind an **Ocelot API gateway** and a **Next.js 16** frontend.

The repository implements database-per-service, CQRS, gRPC contracts, event
dispatch, JWT authentication and optional telemetry. The [architecture reference](docs/architecture.md) distinguishes implemented behaviour
from architectural policies.

[![CI](https://github.com/4Keyy/Planora/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/4Keyy/Planora/actions/workflows/ci.yml)
[![Security Scan](https://github.com/4Keyy/Planora/actions/workflows/security.yml/badge.svg?branch=main)](https://github.com/4Keyy/Planora/actions/workflows/security.yml)
[![.NET 10](https://img.shields.io/badge/.NET-10.0-512BD4?logo=dotnet&logoColor=white)](https://dotnet.microsoft.com/)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![License: Source-Available](https://img.shields.io/badge/license-Source--Available%20(Study--Only)-red.svg)](LICENSE)

**Docs:** [Overview](docs/overview.md) · [Architecture](docs/architecture.md) ·
[API](docs/API.md) · [Database](docs/database.md) · [Features](docs/features.md) ·
[Invariants](docs/INVARIANTS.md) · [Configuration](docs/configuration.md) ·
[Observability](docs/observability.md) · [Operations](docs/OPERATIONS.md)

</div>

---

> **Before deployment:** review [known limitations](docs/known-limitations.md) and [backup and recovery](docs/backup-recovery.md). Release readiness requires verified infrastructure and a successful restore drill.

## ✨ Why Planora

Planora combines collaborative task management with a service-based backend
and a keyboard-oriented frontend.

- **Independent services.** Six APIs own separate stores and communicate through
  typed gRPC and RabbitMQ. Architecture tests check selected dependency rules;
  they do not prove every runtime data-access boundary.
- **Authentication controls.** Rotating refresh tokens, in-memory access tokens,
  httpOnly cookies, double-submit CSRF, service JWT validation, service keys,
  PBKDF2 password hashing and optional TOTP with recovery codes. Current access
  and revocation limits are recorded in the [security reference](docs/auth-security.md).
- **Observability support.** Serilog and OpenTelemetry registrations, correlation
  identifiers and custom instruments. Exported data depends on the configured
  collectors and service-specific logging setup.
- **Keyboard and collaboration.** Next.js 16 App Router, shared motion tokens,
  command palette, quick capture, live task branches, SignalR notifications and
  a WebGL ribbon background.
- **Windows development tooling.** The PowerShell launcher checks prerequisites,
  starts services, polls their endpoints and handles shutdown.
  Check [database prerequisites](docs/getting-started.md) and each service's startup
  logs before relying on a fresh stack.
- **Configured quality checks.** Backend unit/architecture/error-handling tests,
  frontend coverage gates, Playwright API/UI suites and security workflows.
  The [known limitations](docs/known-limitations.md) records actual results and open gaps.

## 🚀 Feature tour

| Area | What you get |
|---|---|
| **Accounts & sessions** | Email/password sign-up with verification, JWT access tokens + rotating refresh tokens, multi-device session lifecycle, and [session restore](docs/auth-security.md) with a valid refresh cookie. Temporary rate limits can delay restoration. Expired sessions require sign-in. |
| **Two-factor auth** | Opt-in TOTP 2FA with a scannable QR code (works with any authenticator app) and recovery flow. |
| **Profiles** | Editable profile, avatar upload (server-side image processing), and a security center. |
| **Friendships** | Send / accept / decline friend requests; sharing is friends-only by design. |
| **Tasks** | Create, prioritise, schedule, and categorise tasks with colour- and icon-coded categories and custom ordering. |
| **Sharing & privacy** | Share by name or with **All friends**. Planora snapshots the All friends audience on creation, duplication or a switch to that audience. Ordinary edits leave newer friends out. Legacy public tasks without a snapshot follow the live circle. Recipients still need a current friendship. Hiding and completion are per viewer. See [redaction and exceptions](docs/security-idor-coverage.md). |
| **"Take it into work" (In Progress)** | Collaborators can join and leave. On a regular task the owner counts towards capacity without a worker row and cannot leave. On a subtask everyone, including the owner, opts in and out individually. |
| **Branch timeline** | Page one draws the Author's Note from the current task description when present. Threaded comments and system events follow. See [Architecture](docs/architecture.md) for missing or duplicate events. |
| **Direct messaging** | Sending requires friendship. Both participants can still read their existing conversation after the friendship ends. |
| **Real-time notifications** | SignalR pushes live updates. On reconnect the client rejoins active rooms and requests the unread summary via REST. The bell loads stored notifications separately. Missed toasts have no replay guarantee. |
| **The keyboard** | `⌘K` / `Ctrl K` opens the palette and `?` shows shortcuts. Outside text fields and dialogs, `C` opens New task on Dashboard or Tasks, and New category on Categories. Navigate lists with `J`/`K` and select with `X` on Tasks only. Point to an unfinished task you own or move the list cursor to it, then use `1`–`5` to set priority. |
| **Undo instead of confirm** | Tasks and Dashboard offer one five-second Undo timer. Dismissing the notice, leaving the page or deleting again commits the pending action early. A batch shares one timer and only failed rows return. The completed archive asks for confirmation. |
| **Redaction as a shape** | An owner sees how far a shared task reaches as an arc that narrows with the audience; a viewer sees whose task it is instead. |

Full behaviour, rule by rule, lives in **[`docs/features.md`](docs/features.md)**; the design rules
behind it in **[`docs/design-system.md`](docs/design-system.md)**.

---

## 🏗️ Architecture

```text
                          ┌──────────────────┐
        Browser ───HTTP──▶│  Ocelot Gateway  │  JWT · rate limit · CORS · health
                          └────────┬─────────┘
             ┌─────────────┬───────┼────────────┬──────────────┬───────────────┐
             ▼             ▼       ▼            ▼              ▼               ▼
        ┌─────────┐  ┌─────────┐ ┌──────────┐ ┌───────────┐ ┌──────────────┐ ┌──────────┐
        │  Auth   │  │  Todo   │ │ Category │ │ Messaging │ │ Collaboration│ │ Realtime │
        │  API    │  │  API    │ │   API    │ │    API    │ │     API      │ │   API    │
        └────┬────┘  └────┬────┘ └────┬─────┘ └─────┬─────┘ └──────┬───────┘ └────┬─────┘
             │            │           │             │              │              │
          auth_db      todo_db     category_db   messaging_db  collaboration_db  realtime_db
             └────────── gRPC (x-service-key) ──────────┴──── RabbitMQ event bus ─┘
```

Each service is a **vertical slice** — `Domain → Application → Infrastructure → Api` — and shares
cross-cutting concerns (logging, telemetry, error handling, outbox/inbox, auth, caching) through
the `BuildingBlocks` projects.

| Service | Responsibility | Data store | Local port |
|---|---|---|---|
| **API Gateway** (`Planora.ApiGateway`) | Ocelot ingress: JWT validation, rate limiting, CORS, health routing | — | `5132` |
| **Auth API** | Identity, sessions, JWT + refresh rotation, 2FA, friendships, analytics intake | `planora_auth_db` | `5030` (gRPC `5031`) |
| **Todo API** | Tasks, sharing, hidden/viewer state, workers; publishes task-lifecycle events | `planora_todo` | `5100` (gRPC `5101`) |
| **Category API** | User categories with colour, icon, and ordering | `planora_category` | `5281` (gRPC `5282`) |
| **Messaging API** | Direct user-to-user messages | `planora_messaging` | `5058` |
| **Collaboration API** | Threaded comments, system events and notifications. The Author's Note comes from Todo. | `planora_collaboration` | `5060` |
| **Realtime API** | SignalR fan-out with an optional Redis backplane. REST history covers only persisted notifications. | `planora_realtime` (when configured) + optional Redis | `5032` |
| **Frontend** | Next.js 16 App Router, Zustand state, Axios API client | — | `3000` |

Compose publishes **PostgreSQL** (`5433`), **Redis** (`6379`) and **RabbitMQ** (`5672`,
management UI `15672`) on `127.0.0.1`. Host processes use their own bind settings.

### Engineering principles

Planora holds itself to a set of closed-form [architectural invariants](docs/INVARIANTS.md),
the most important being:

- **Database-per-service** — services should use gRPC or events for cross-service reads.
  [NetArchTest](https://www.nuget.org/packages/NetArchTest.Rules) checks selected static dependencies.
  Runtime data access needs separate verification.
- **Identity owned by Auth only** — every service validates the shared JWT locally and honours
  security-stamp revocation.
- **Event delivery** — a shared Outbox dispatcher combines signaling with polling. Transaction boundaries and Inbox registration vary by service; the [known limitations](docs/known-limitations.md) records duplicate-delivery and partial-write gaps. These patterns do not establish an exactly-once guarantee.
- **Defense in depth** — gateway JWT *plus* per-service JWT, an `x-service-key` header on every
  gRPC hop, CSRF double-submit, access tokens held in memory only, refresh tokens in httpOnly cookies.

---

## 🧰 Tech stack & packages

Backend versions come from [`Directory.Packages.props`](Directory.Packages.props).
The frontend table shows major or minor versions from the [lockfile](frontend/package-lock.json).
See [`frontend/package.json`](frontend/package.json) for the declared ranges.

### Backend — .NET 10

| Purpose | Packages |
|---|---|
| **Runtime / API** | [.NET 10](https://dotnet.microsoft.com/) · [ASP.NET Core](https://learn.microsoft.com/aspnet/core/) · [Swashbuckle.AspNetCore `6.9.0`](https://www.nuget.org/packages/Swashbuckle.AspNetCore) (OpenAPI/Swagger) |
| **API gateway** | [Ocelot `24.1.0`](https://www.nuget.org/packages/Ocelot) · [Ocelot.Provider.Polly `24.1.0`](https://www.nuget.org/packages/Ocelot.Provider.Polly) |
| **CQRS / validation / mapping** | [MediatR `12.5.0`](https://www.nuget.org/packages/MediatR) · [FluentValidation `11.12.0`](https://www.nuget.org/packages/FluentValidation) · [AutoMapper `15.1.4`](https://www.nuget.org/packages/AutoMapper) |
| **Data access** | [EF Core `10.0.8`](https://www.nuget.org/packages/Microsoft.EntityFrameworkCore) · [Npgsql.EntityFrameworkCore.PostgreSQL `10.0.2`](https://www.nuget.org/packages/Npgsql.EntityFrameworkCore.PostgreSQL) |
| **Messaging / events** | [RabbitMQ.Client `7.2.1`](https://www.nuget.org/packages/RabbitMQ.Client) — used directly; the outbox dispatcher and inbox live in `BuildingBlocks`, not in a bus framework |
| **Internal RPC** | [Grpc.AspNetCore `2.80.0`](https://www.nuget.org/packages/Grpc.AspNetCore) · [Google.Protobuf `3.34.1`](https://www.nuget.org/packages/Google.Protobuf) |
| **Caching / rate-limiting** | [StackExchange.Redis `2.12.14`](https://www.nuget.org/packages/StackExchange.Redis) · [Microsoft.Extensions.Caching.StackExchangeRedis `10.0.8`](https://www.nuget.org/packages/Microsoft.Extensions.Caching.StackExchangeRedis) · [RedisRateLimiting.AspNetCore `1.2.1`](https://www.nuget.org/packages/RedisRateLimiting.AspNetCore) |
| **Resilience** | [Polly `8.6.6`](https://www.nuget.org/packages/Polly) · [Microsoft.Extensions.Http.Resilience `10.5.0`](https://www.nuget.org/packages/Microsoft.Extensions.Http.Resilience) |
| **Auth / crypto** | [Microsoft.AspNetCore.Authentication.JwtBearer `10.0.8`](https://www.nuget.org/packages/Microsoft.AspNetCore.Authentication.JwtBearer) · [System.IdentityModel.Tokens.Jwt `8.18.0`](https://www.nuget.org/packages/System.IdentityModel.Tokens.Jwt) · PBKDF2 via `System.Security.Cryptography.Rfc2898DeriveBytes` (BCL) · [Otp.NET `1.4.1`](https://www.nuget.org/packages/Otp.NET) · [QRCoder `1.8.0`](https://www.nuget.org/packages/QRCoder) · [DataProtection `10.0.8`](https://www.nuget.org/packages/Microsoft.AspNetCore.DataProtection) |
| **Real-time** | [SignalR.StackExchangeRedis `10.0.15`](https://www.nuget.org/packages/Microsoft.AspNetCore.SignalR.StackExchangeRedis) |
| **Images** | [SkiaSharp](https://www.nuget.org/packages/SkiaSharp) (version pinned centrally) |
| **Observability** | [OpenTelemetry `1.15.3`](https://www.nuget.org/packages/OpenTelemetry) (+ ASP.NET Core / HTTP / EF Core / Runtime instrumentation & OTLP exporter) · [Serilog `4.3.1`](https://www.nuget.org/packages/Serilog) (+ [Console](https://www.nuget.org/packages/Serilog.Sinks.Console), [File](https://www.nuget.org/packages/Serilog.Sinks.File), [Seq](https://www.nuget.org/packages/Serilog.Sinks.Seq), [Grafana Loki](https://www.nuget.org/packages/Serilog.Sinks.Grafana.Loki) sinks) |
| **Health checks** | [AspNetCore.HealthChecks](https://www.nuget.org/packages?q=AspNetCore.HealthChecks) for [NpgSql](https://www.nuget.org/packages/AspNetCore.HealthChecks.NpgSql) · [Redis](https://www.nuget.org/packages/AspNetCore.HealthChecks.Redis) · [RabbitMQ](https://www.nuget.org/packages/AspNetCore.HealthChecks.RabbitMQ) `9.0.0` |
| **Testing** | [xUnit `2.9.3`](https://www.nuget.org/packages/xunit) · [Moq `4.20.72`](https://www.nuget.org/packages/Moq) · [FluentAssertions `6.12.2`](https://www.nuget.org/packages/FluentAssertions) · [NetArchTest.Rules `1.3.2`](https://www.nuget.org/packages/NetArchTest.Rules) · [Mvc.Testing `10.0.8`](https://www.nuget.org/packages/Microsoft.AspNetCore.Mvc.Testing) · [coverlet `6.0.4`](https://www.nuget.org/packages/coverlet.collector) |

### Frontend — Next.js 16

| Purpose | Packages |
|---|---|
| **Framework** | [next `16.5`](https://www.npmjs.com/package/next) · [react `19.3`](https://www.npmjs.com/package/react) · [react-dom `19.3`](https://www.npmjs.com/package/react-dom) · [typescript `5.9`](https://www.npmjs.com/package/typescript) |
| **State / data** | [zustand `5`](https://www.npmjs.com/package/zustand) · [axios `1.23`](https://www.npmjs.com/package/axios) |
| **Forms / validation** | [react-hook-form `7.93`](https://www.npmjs.com/package/react-hook-form) · [zod `4.6`](https://www.npmjs.com/package/zod) · [@hookform/resolvers `5.9`](https://www.npmjs.com/package/@hookform/resolvers) |
| **UI / styling** | [tailwindcss `3.4`](https://www.npmjs.com/package/tailwindcss) · Radix primitives — [dropdown-menu](https://www.npmjs.com/package/@radix-ui/react-dropdown-menu), [popover](https://www.npmjs.com/package/@radix-ui/react-popover), [slot](https://www.npmjs.com/package/@radix-ui/react-slot) · [lucide-react](https://www.npmjs.com/package/lucide-react) · [class-variance-authority](https://www.npmjs.com/package/class-variance-authority) · [tailwind-merge](https://www.npmjs.com/package/tailwind-merge) · [clsx](https://www.npmjs.com/package/clsx) · [Plus Jakarta Sans](https://www.npmjs.com/package/@fontsource/plus-jakarta-sans) |
| **Motion** | [framer-motion `11`](https://www.npmjs.com/package/framer-motion). The ribbon background is raw WebGL 1 — one fragment shader over one quad — and pulls in no 3D library. |
| **Realtime** | [@microsoft/signalr `11`](https://www.npmjs.com/package/@microsoft/signalr) |
| **Testing** | [vitest `5`](https://www.npmjs.com/package/vitest) · [@testing-library/react `16`](https://www.npmjs.com/package/@testing-library/react) · [@playwright/test `1.66`](https://www.npmjs.com/package/@playwright/test) |

### Infrastructure & delivery

[PostgreSQL](https://www.postgresql.org/) · [Redis](https://redis.io/) ·
[RabbitMQ](https://www.rabbitmq.com/) · [Docker](https://www.docker.com/) &
[Docker Compose](https://docs.docker.com/compose/) · [GitHub Actions](https://github.com/features/actions) ·
[Fly.io](https://fly.io/) manifests · [CodeQL](https://codeql.github.com/) ·
[Trivy](https://trivy.dev/) · [gitleaks](https://github.com/gitleaks/gitleaks) ·
[CycloneDX SBOM](https://cyclonedx.org/).

---

## ⚡ Getting started

### Prerequisites

- [.NET 10 SDK](https://dotnet.microsoft.com/) (the Windows launcher auto-installs a local copy if missing)
- [Node.js](https://nodejs.org/) & npm. For development and tests use 22.x from 22.22.2 or 24.x from 24.15.0. CI requests 22.x.
- [Docker & Docker Compose](https://docs.docker.com/)

### 1. Configure secrets

Keep your existing `.env` when restarting or upgrading. If you have an existing
PostgreSQL volume, keep its credentials. Editing `.env` does not reset the
database password.

On Linux, macOS or WSL, copy the template only for a new installation.

```bash
cp -n .env.example .env
```

On Windows, run this from the repository root.

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

For a new installation, fill in the [required values](docs/configuration.md).
Generate a separate value for each secret.

```bash
openssl rand -base64 48   # JWT_SECRET
openssl rand -base64 32   # GRPC_SERVICE_KEY
openssl rand -base64 24   # POSTGRES_PASSWORD / REDIS_PASSWORD
```

Without OpenSSL on the path, PowerShell generates the same lengths:

```powershell
$b = New-Object byte[] 48
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($b) } finally { $rng.Dispose() }
[Convert]::ToBase64String($b)          # 48 bytes → JWT_SECRET; use 32 / 24 for the others
```

### 2. Start the backend with Docker Compose

Use the command below only for a fresh, isolated installation. Check the Docker
context, Compose project, container names, ports and volumes first. Existing
volumes may be reused and startup can migrate data. The base file does not
persist Auth uploads outside its container. Before restarting an existing stack,
review [local storage and restore selection](docs/deployment.md#local-startup).
Use a Windows launcher when a verified restore is ready for service. Plain Compose bypasses that selection.

> **Inspecting recovered data?** Keep the recovered stack offline. Even a launch
> for health checks can apply migrations and start message consumers. A
> [retention hold](docs/deployment.md#pause-retention-on-a-restored-copy) only
> pauses retention. Use a [separate disposable stack](docs/backup-recovery.md)
> for API and UI checks.

```bash
docker compose -f docker-compose.yml up --build
```

Compose starts PostgreSQL, Redis, RabbitMQ, the six APIs and the gateway. A gateway response
only confirms gateway reachability. Check each API's `/health` and `/health/ready` and review
its startup logs. Readiness covers registered checks only. Verify store initialisation separately,
especially [Todo migration history](docs/database.md#startup-and-schema-initialization) on existing databases.

### 3. Run the frontend

```bash
cd frontend
npm install
npm run dev
```

- Frontend → <http://localhost:3000>
- API Gateway → <http://localhost:5132>
- RabbitMQ management → <http://localhost:15672>

### 🪟 One-command local stack (Windows)

On Windows, **`Start-Planora-Local.ps1`** orchestrates the whole stack for fast iteration: it runs a
preflight (auto-resolving a .NET 10 SDK and starting Docker if needed), brings up the infrastructure
containers, builds the solution, then launches every backend service + the gateway and the Next.js
frontend as host processes. It polls the APIs and gateway at `/health`, checks the frontend
when enabled and stops this run's host jobs on Ctrl+C. Both Windows launchers
use the [local storage checks](docs/deployment.md#local-startup). Data volumes survive `-Clean`.
Startup can still change their contents. Review the
[recovery precautions](docs/getting-started.md#2-choose-a-launch-mode) before starting a restored stack.

```powershell
.\Start-Planora-Local.ps1                 # restart with a rebuild
.\Start-Planora-Local.ps1 -SkipBuild      # fastest restart — reuse existing build output
.\Start-Planora-Local.ps1 -Clean          # clean rebuild, preserve data volumes
.\Start-Planora-Local.ps1 -Lan            # also share on your Wi-Fi/LAN (prints a share URL)
.\Start-Planora-Local.ps1 -Prod           # LAN share, but Release builds + a real `next build`
.\Start-Planora-Local.ps1 -SkipFrontend   # backend + gateway only
.\Start-Planora-Local.ps1 -Stop           # stop tracked Local jobs, keep infrastructure
.\Start-Planora-Local.ps1 -Help           # all options (Get-Help … -Full for annotated docs)
```

| Flag | Effect |
|---|---|
| *(none)* | Stop verified host jobs in this checkout, check required ports, rebuild the solution and start the stack. |
| `-Clean` | Clear `bin`/`obj`, run `dotnet restore` and request a `--no-cache` build for infrastructure. The three base services use prebuilt images. Both launchers try to clear `frontend/.next` unless `-SkipFrontend` is set. |
| `-SkipBuild` | Skip `dotnet build`; start from existing output (`--no-build`). |
| `-SkipFrontend` | Start the backend + gateway only. Leave any running frontend and its build directory alone. |
| `-NoBrowser` | Do not open the browser when the frontend is ready. |
| `-Lan` | Check firewall rules for `3000` and `5132` and probe LAN reachability from the host. |
| `-Prod` | Everything `-Lan` does, in a production configuration: Release backend builds, `ASPNETCORE_ENVIRONMENT=Production`, Redis-backed service rate limits (gateway counters stay in memory), and `next build` + `next start` instead of the dev server. A local run terminates no TLS, so it serves plain HTTP and sets `Security__RequireHttps=false` to keep the auth cookies usable. |
| `-ExitAfterHealthCheck` | Poll the gateway and API `/health` endpoints and the frontend when enabled, then stop this run's host jobs. |
| `-Stop` | Stop this checkout's tracked Local jobs. Infrastructure and volumes stay in place. |

`Start-Planora-Docker.ps1` takes `-Clean`, `-SkipFrontend`, `-NoBrowser`, `-ExitAfterHealthCheck`,
`-Stop`, and `-Help`. Only the local launcher accepts `-SkipBuild`, `-Lan` and `-Prod`.
Docker `-Stop` stops the tracked Docker frontend and runs Compose down, preserving volumes.
Failed host cleanup blocks startup. A failed host or Compose shutdown returns a nonzero exit code.
Ctrl+C and `-ExitAfterHealthCheck` stop the current run's Windows jobs and leave containers running.

The launchers track Windows Job Objects per run. They never stop a process just because
it owns a port. A busy or unverifiable required host port blocks startup. A legacy numeric
`.pids/<service>.pid` also blocks the affected operation. Verify that the previous run
has exited before archiving its record. A PID by itself cannot establish ownership.

Both launchers prune logs older than 14 days from `.\logs`. Next.js runs on the host unless you pass
`-SkipFrontend`. The Docker launcher runs the gateway, APIs and infrastructure in containers.

#### 📡 Sharing on your Wi-Fi/LAN

With `-Lan`, the local launcher selects a LAN IPv4 address, checks the Windows Firewall rule
for ports `3000` and `5132` on the local subnet and may request elevation to create it.
**READY** reflects listener and TCP checks on the host. Verify access from the intended
device using the printed URL. Network isolation or VPN routing can still prevent access.
See [troubleshooting](docs/troubleshooting.md).

---

## ⚙️ Configuration

Copy `.env.example` to `.env` and set the values below. Docker Compose **fails fast** if any
required secret is missing. The full annotated reference lives in
[`.env.example`](.env.example), [`docs/configuration.md`](docs/configuration.md), and
[`docs/secrets-management.md`](docs/secrets-management.md).

### Required

| Variable | Purpose |
|---|---|
| `JWT_SECRET` | Shared HMAC-SHA256 JWT signing key (**≥ 32 chars**). Every service must share the same value. |
| `GRPC_SERVICE_KEY` | Internal service-to-service gRPC auth key (**≥ 16 chars**), validated on every hop. |
| `POSTGRES_PASSWORD` | PostgreSQL password. Compose fixes the database user to `postgres` and ignores changes to `POSTGRES_USER` in the template. |
| `REDIS_PASSWORD` | Redis password (`requirepass` is enforced; bound to `127.0.0.1:6379`). |
| `RABBITMQ_USER` / `RABBITMQ_PASSWORD` | RabbitMQ credentials (management UI on `127.0.0.1:15672`). |

### Common optional settings

| Variable | Default | Purpose |
|---|---|---|
| `JwtSettings__AccessTokenExpirationMinutes` | Auth configuration | Direct ASP.NET override; the similarly named `JWT_ACCESS_TOKEN_EXPIRATION_MINUTES` template variable is not injected by Compose. |
| `JwtSettings__RefreshTokenExpirationDays` | `7` | Direct Auth override; `JWT_REFRESH_TOKEN_EXPIRATION_DAYS` is informational in current Compose. |
| `ASPNETCORE_ENVIRONMENT` | launcher / container | Local launcher selects Development (or Production with `-Prod`); Compose sets Docker. |
| `NEXT_PUBLIC_API_URL` | `http://localhost:5132` | Gateway origin the browser calls (auto-derived per host in dev). |
| `Frontend__BaseUrl` | `http://localhost:3000` | Origin used inside verification / password-reset emails. |
| `Email__Provider` | `Log` | `Log` records only the subject. Use `GmailSmtp` or `Smtp` for delivery. In [isolated E2E](frontend/e2e/README.md), verify the message and link in Mailpit even if the request succeeded. |
| `Email__Username` / `Email__Password` | — | Gmail App Password when `Email__Provider=GmailSmtp`. |
| `Cors__AllowedOrigins__N` | localhost | Extra credentialed CORS origins (numbered keys). |

Rate limiting runs after JWT authentication at the gateway and in all six services.
The gateway chains a global 250 requests/minute per user (`u:<sub>`, otherwise `ip:<address>`)
with 60/minute/IP on `/auth/api/v1/auth/*` except `OPTIONS`; both windows last one minute.
Each service has its own global 250/minute budget and stricter named policies.
`RateLimiting__Backend=Redis` shares service counters across replicas using
`planora:rl:<service>:global:<partition>` and `planora:rl:<service>:<policy>:<partition>`;
the scope defaults to the lower-case application name and supports `RateLimiting__Scope`
overrides. Gateway counters remain in-memory. A `429` returns matching `Retry-After`
and JSON `retryAfter` seconds. Local delays round up. Redis adds one second to include
the final blocked second. Missing usable metadata defaults to 60 seconds.
See [rate-limit policies](docs/auth-security.md#rate-limiting) and
[backend configuration](docs/configuration.md#rate-limiting).

---

## 🧪 Testing & quality gates

Run from the repository root. Without `PLANORA_TEST_POSTGRES`, retention suites skip
while active-list tests can start PostgreSQL via Docker. Use only disposable test stores.
For broker restart coverage, check the separate seed and verify results around the restart
as well as the [general test run](docs/testing.md).

```bash
dotnet test Planora.sln
npm --prefix frontend run test
```

**Playwright writes data.** Use a disposable checkout on a dedicated runner with free ports.
Follow the [isolated setup](frontend/e2e/README.md) to start Mailpit, the backend and the frontend
with fresh test data. Run from that checkout's root in the prepared test terminal.

```bash
npm --prefix frontend run e2e
```

Main CI also runs on eligible docs-only pushes. Workflow triggers and outputs:

| Workflow | Runs on | What it does |
|---|---|---|
| [`ci.yml`](.github/workflows/ci.yml) | configured push branches and PRs to main/develop | markdown lint + offline link check, PowerShell and Python checks, the backend build (`-warnaserror`) and tests including broker restart, the frontend lint / type-check / test / build pipeline, coverage artefacts |
| [`security.yml`](.github/workflows/security.yml) | push, pull request, and weekly | **gitleaks**, **CodeQL**, **Trivy** IaC scanning, [NuGet checks including transitive dependencies](docs/testing.md#security-checks), `npm audit`, and CycloneDX SBOM artifacts. The frontend SBOM is attested on push. |
| [`nuget-vuln-pr.yml`](.github/workflows/nuget-vuln-pr.yml) | nightly at 03:00 UTC or manual dispatch | Tracks NuGet advisories in one issue and closes it after a successful clean scan. |
| [`e2e.yml`](.github/workflows/e2e.yml) | Path-filtered main pushes and PRs to main/develop, or manual dispatch | Six Playwright shards run API and UI flows against Docker and a disposable SMTP sink |
| [`openapi.yml`](.github/workflows/openapi.yml) | Path-filtered PRs to main/develop or manual dispatch | Checks each of the six OpenAPI documents with Spectral and uploads the JSON artifacts |
| [`migrations.yml`](.github/workflows/migrations.yml) | PRs to main/develop matching migration, persistence, entity, migrator, package or workflow paths, or manual dispatch | Generates SQL for six services. Applying it and verifying the resulting schema are separate steps. |
| [`perf-smoke.yml`](.github/workflows/perf-smoke.yml) | manual dispatch only | k6 absolute-threshold scenarios against Docker |
| [`cd.yml`](.github/workflows/cd.yml) | `v*` tags or manual ref | Fly blue/green deployment path with unresolved rollout blockers |

---

## 🗂️ Project structure

```text
Planora/
├── Services/                 # One folder per microservice (Domain/Application/Infrastructure/Api)
│   ├── AuthApi/  TodoApi/  CategoryApi/  MessagingApi/  CollaborationApi/  RealtimeApi/
├── BuildingBlocks/           # Shared Domain / Application / Infrastructure
├── GrpcContracts/            # .proto service contracts
├── Planora.ApiGateway/       # Ocelot gateway
├── frontend/                 # Next.js 16 app
├── tools/Planora.Migrator/   # One-shot EF migration + data-backfill runner
├── tests/                    # xUnit unit / architecture / error-handling tests
├── perf/                     # k6 load-test scenarios
├── deploy/fly/               # Fly.io deployment manifests
├── scripts/                  # PowerShell modules the launchers import (PID, ports, health)
├── Start-Planora-Local.ps1   # Local (host-process) stack orchestrator for Windows
├── Start-Planora-Docker.ps1  # Docker-based stack orchestrator
└── docs/                     # Living documentation
```

---

## 📚 Documentation

| Doc | What's inside |
|---|---|
| [`docs/overview.md`](docs/overview.md) | Product, domain model, scenarios, boundaries |
| [`docs/architecture.md`](docs/architecture.md) | Services, boundaries, request and event flow |
| [`docs/codebase-map.md`](docs/codebase-map.md) | Where everything lives |
| [`docs/database.md`](docs/database.md) | Schemas, ownership, migrations |
| [`docs/API.md`](docs/API.md) | Gateway routes and endpoints |
| [`docs/features.md`](docs/features.md) | Feature-by-feature behaviour |
| [`docs/frontend.md`](docs/frontend.md) | Rendering model, data access, state, realtime, every key binding |
| [`docs/design-system.md`](docs/design-system.md) | Tokens with measured contrast, the enforced rules, primitives, motion |
| [`docs/configuration.md`](docs/configuration.md) | Every environment variable, explained |
| [`docs/auth-security.md`](docs/auth-security.md) | Auth flow, CSRF, token rotation, 2FA |
| [`docs/testing.md`](docs/testing.md) | Test strategy and coverage |
| [`docs/observability.md`](docs/observability.md) | Logging, metrics, tracing, alerts |
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) · [`docs/deployment.md`](docs/deployment.md) | Operations and deployment |
| [`docs/INVARIANTS.md`](docs/INVARIANTS.md) | Architectural invariants |

---

## 🤝 Contributing

Contributions are welcome — see [`CONTRIBUTING.md`](CONTRIBUTING.md). Please keep changes consistent
with the [declared architectural rules and implementation status](docs/INVARIANTS.md) and update the relevant docs and
[`CHANGELOG.md`](CHANGELOG.md). Under the license below, contributions are accepted on the terms set
out in Section 2(d) of the [LICENSE](LICENSE).

---

## 📄 License

Planora is **source-available, not open source.** It is published under the
[Planora Source-Available License (Study-Only)](LICENSE).

You may read, run, and study the code on your own machine for personal, non-commercial learning. You
may **not** use, copy, modify, redistribute, deploy, or incorporate it (in whole or in part) into any
product, service, or system — or use it to train or evaluate any machine-learning model — without
prior written permission from the copyright holder. The full, binding terms are in [LICENSE](LICENSE).

<div align="center">

**Copyright © 2026 4Keyy. All rights reserved.**

*Built with care — engineered like production, designed like a product.*

</div>
