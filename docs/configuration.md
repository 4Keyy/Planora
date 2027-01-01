# Configuration

Planora configuration comes from environment variables, `appsettings*.json`, Docker Compose, Ocelot route files, Next.js config, and launch scripts.

<!-- contents:start -->
## Contents

- [Configuration Sources](#configuration-sources)
- [Required Docker Compose Variables](#required-docker-compose-variables)
- [OpenTelemetry (Observability)](#opentelemetry-observability)
- [Centralized Logs (Grafana Loki)](#centralized-logs-grafana-loki)
- [Environment Variables In .env.example](#environment-variables-in-envexample)
- [Rate Limiting](#rate-limiting)
- [Service Ports](#service-ports)
- [JWT Configuration](#jwt-configuration)
- [CORS And CSRF](#cors-and-csrf)
- [Email Delivery](#email-delivery)
- [Frontend build directory (NEXT_DIST_DIR)](#frontend-build-directory-next_dist_dir)
- [Frontend build configuration](#frontend-build-configuration)
- [Frontend API URL](#frontend-api-url)
- [Gateway Route Files](#gateway-route-files)
- [Database Connection Strings](#database-connection-strings)
- [Known Configuration Inconsistencies To Keep Visible](#known-configuration-inconsistencies-to-keep-visible)
- [Data Retention (automatic cleanup)](#data-retention-automatic-cleanup)
- [Deployment configuration that templates do not supply](#deployment-configuration-that-templates-do-not-supply)
<!-- contents:end -->

## Configuration Sources

| Source | Purpose |
|---|---|
| `.env.example` | template for `.env`; documents required local secrets and defaults |
| `.env.production.example` | production-oriented key template; placeholders only, not a deployment secret file |
| `docker-compose.yml` | infrastructure, container ports, required secret interpolation, container env vars |
| `Planora.ApiGateway/ocelot.json` | local gateway route map |
| `Planora.ApiGateway/ocelot.Docker.json` | Docker gateway route map |
| `*/appsettings.json` | local service defaults |
| `*/appsettings.Docker.json` | Docker service defaults where present |
| `*/Properties/launchSettings.json` | developer launch profiles; some values are examples and are not the source of truth for Compose |
| `frontend/next.config.js` | frontend API base URL normalization and security headers |
| `deploy/cloudru/compose.yml` | Single-VM production listeners, isolated database credentials, trusted proxy addresses and persistent uploads |
| `frontend/src/lib/config.ts` | runtime API URL validation/fallback |
| `Start-Planora-*.ps1` | process orchestration and local env conversion |

For the single-VM overlay, `API_GATEWAY_INTERNAL_URL` is an optional server-only
HTTP(S) origin used by Next.js rewrites. Invalid values fall back to the normalized
public API origin; the value is not embedded in `nextConfig.env`. Set it at build
time together with `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_API_SAME_ORIGIN=1`.
Changing a rewrite origin requires rebuilding the frontend image. See the
[Cloud.ru deployment guide](../deploy/cloudru/README.md) for its private env-file,
per-database secrets, trusted proxy addresses and maintenance-first edge defaults.

## Required Docker Compose Variables

These are enforced with `${VAR:?message}` in `docker-compose.yml`.

| Variable | Required | Used by | Notes |
|---|---:|---|---|
| `POSTGRES_PASSWORD` | yes | `postgres`, backend DB connection strings | PostgreSQL is bound to `127.0.0.1:5433` on the host. |
| `REDIS_PASSWORD` | yes | `redis`, backend Redis connections and Realtime backplane; gateway has no Redis runtime dependency | Redis starts with `--requirepass`; service connection strings must include the same password. |
| `RABBITMQ_USER` | yes | RabbitMQ container and backend containers | Sets `RABBITMQ_DEFAULT_USER` and service credentials. |
| `RABBITMQ_PASSWORD` | yes | RabbitMQ container and backend containers | Sets `RABBITMQ_DEFAULT_PASS` and service credentials. |
| `JWT_SECRET` | yes | all backend services and gateway through `JwtSettings__Secret` | Must be at least 32 characters and identical for every service. |
| `GRPC_SERVICE_KEY` | yes | Inter-service gRPC clients/servers, including Collaboration | Authenticates internal gRPC channels via `x-service-key` metadata. Must be identical for every service; at least 16 characters is enforced, 32+ recommended. |

## OpenTelemetry (Observability)

Every backend service and the API Gateway are instrumented via the shared
`TelemetryConfiguration.AddPlanoraTelemetry(...)` extension in
`BuildingBlocks.Infrastructure.Logging`. Wiring is fully optional — if no
exporter endpoint is configured the pipeline is a no-op (no background
connection attempts, no log noise) while still recording in-process traces
and metrics that any future exporter can pick up.

| Variable / config key | Where read | Default | Meaning |
|---|---|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | environment variable, standard OTel | unset | OTLP gRPC endpoint (e.g. `http://otel-collector:4317` or Grafana Cloud OTLP URL). When unset, no exporter is registered. |
| `OpenTelemetry:OtlpEndpoint` | `appsettings.json` | unset | Same as `OTEL_EXPORTER_OTLP_ENDPOINT`; the configuration key wins when non-null; the standard env var is the fallback. |
| `OpenTelemetry:ServiceName` | `appsettings.json` | per-service default (`AuthService`, `TodoService`, `CategoryService`, `MessagingService`, `RealtimeService`, `CollaborationService`, `ApiGateway`) | Overrides the resource `service.name` attribute. |
| `OpenTelemetry:ServiceVersion` | `appsettings.json` | entry assembly version | Resource `service.version` attribute. |
| `OpenTelemetry:ConsoleExporter:Enabled` | `appsettings.json` | `false` | When `true`, writes spans and metrics to stdout — useful for local debugging only. |
| `OpenTelemetry:Tracing:Enabled` | `appsettings.json` | `true` | Kill switch for the entire tracing pipeline. |
| `OpenTelemetry:Metrics:Enabled` | `appsettings.json` | `true` | Kill switch for the entire metrics pipeline. |
| `OpenTelemetry:Tracing:CaptureDbStatementText` | `appsettings.json` | `false` | When `true`, EF Core SQL text is captured in span attributes. SQL may contain PII via parameter values; restrict trace-backend access accordingly, or set to `false` if the trace backend is not trusted with this data. |

The resource adds two static attributes: `deployment.environment` (from
`ASPNETCORE_ENVIRONMENT`) and `service.namespace=planora`. The
`service.instance.id` attribute is set to the container/machine hostname.

> **Production note.** Local `appsettings.Development.json`,
> `appsettings.Staging.json` and `appsettings.Production.json` are excluded
> from Git, the root Docker build context and .NET publish outputs.
> Local runs can still use them. Publish to an empty destination to avoid
> retaining files from an earlier build. Supply the collector endpoint through the
> `OTEL_EXPORTER_OTLP_ENDPOINT` environment variable (a Fly secret / container
> env), not through `OpenTelemetry:OtlpEndpoint`. The `appsettings.json` config
> key exists for local/self-hosted runs that do commit a config file. The env
> var is the single source of truth for traces/metrics export in production.

Run `pwsh -NoProfile -File tests/PublishConfiguration.Tests.ps1` for a synthetic
Web SDK publish. Add `-DockerContext desktop-linux` to test the root
`.dockerignore` with a local Docker Desktop directory build. Supply only
reviewed files when streaming an archive to a builder. A prepacked tar stream
can include files that a directory build excludes. Never pack a working tree
containing private settings or credentials.

The Web SDK excludes `wwwroot/avatars` and `wwwroot/uploads` before it
generates static asset manifests. These directories contain runtime data.
Back them up and restore them separately from release files. Keep the
configured upload storage outside the release destination. Do not clear an
existing web root as part of a deployment.

## Centralized Logs (Grafana Loki)

`SerilogConfiguration.TryAddLokiSink` adds a Grafana Loki sink to every
service when a push URL is configured. Like the OTLP exporter, the sink
is **only registered when the URL is present** — there is no fallback
and no log noise when it is absent.

| Variable / config key | Where read | Default | Meaning |
|---|---|---|---|
| `LOKI_URL` | environment variable fallback | unset | Loki push endpoint, e.g. `https://logs-prod-eu-west-0.grafana.net/loki/api/v1/push`. |
| `Serilog:Loki:Url` | `appsettings.json` | unset | Same as `LOKI_URL`. |
| `LOKI_USER` | environment variable | unset | Basic-auth user. For Grafana Cloud, the tenant / user id from the OTLP page. |
| `Serilog:Loki:Credentials:Login` | `appsettings.json` | unset | Same. |
| `LOKI_TOKEN` | environment variable | unset | Basic-auth password (Grafana Cloud instance API token with `logs:write` scope). |
| `Serilog:Loki:Credentials:Password` | `appsettings.json` | unset | Same. |
| `Serilog:Loki:MinimumLevel` | `appsettings.json` | `Information` | Minimum log event level shipped to Loki. |

Labels emitted: `service_name`, `environment`. Per-request labels are
intentionally absent so a per-stream-billed backend is not overloaded.
The full operational walkthrough — Grafana Cloud setup, suggested alert
rules, log-to-trace correlation — lives in
[`observability.md`](observability.md).

`.env.production.example` documents the keys expected by a production deployment or secret store. It includes:

- public origins: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_API_GATEWAY_URL`, `Frontend__BaseUrl`, `Cors__AllowedOrigins__0`;
- Compose-compatible secrets: `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `RABBITMQ_USER`, `RABBITMQ_PASSWORD`, `JWT_SECRET`;
- direct ASP.NET overrides for non-Compose deployments: `JwtSettings__Secret`, `GrpcSettings__ServiceKey`, `ConnectionStrings__*`, `RabbitMq__*`, `RabbitMQ__*`;
- email delivery settings: `Email__Provider`, `Email__Username`, `Email__Password`, SMTP host/port/TLS, sender identity;
- gRPC dependency URLs for Todo API: `GrpcServices__AuthApi`, `GrpcServices__CategoryApi`.

Use it as a checklist, not as a committed source of real values. See [`secrets-management.md`](secrets-management.md) and [`production.md`](production.md).

## Environment Variables In `.env.example`

| Variable | Status | Meaning |
|---|---|---|
| `POSTGRES_USER` | documented, not used by Compose as a variable | Compose hardcodes `POSTGRES_USER: postgres`. |
| `POSTGRES_PASSWORD` | required | PostgreSQL superuser password and all service DB passwords in Compose. |
| `POSTGRES_DB` | informational in current Compose | Compose does not interpolate this variable; PostgreSQL uses its image default and each service uses its own database name. |
| `JWT_SECRET` | required | Maps to `JwtSettings__Secret` in Compose. |
| `JWT_ISSUER` | informational in `.env.example` | Compose injects fixed `JwtSettings__Issuer: Planora.Auth`; services also default to this in appsettings. |
| `JWT_AUDIENCE` | informational in `.env.example` | Compose injects fixed `JwtSettings__Audience: Planora.Clients`; services also default to this in appsettings. |
| `JWT_ACCESS_TOKEN_EXPIRATION_MINUTES` | informational | Not directly injected by current Compose. Use `JwtSettings__AccessTokenExpirationMinutes` for a direct ASP.NET override; `JWT_ACCESS_TOKEN_EXPIRATION_MINUTES` itself is not wired into Compose. |
| `JWT_REFRESH_TOKEN_EXPIRATION_DAYS` | informational | Appsettings default is 7 days. |
| `RABBITMQ_USER` | required | RabbitMQ default user; Compose feeds it into every service's `RabbitMq__UserName`. |
| `RABBITMQ_PASSWORD` | required | RabbitMQ default password; Compose feeds it into every service's `RabbitMq__Password`. |
| `REDIS_PASSWORD` | required | Redis `requirepass`; Compose builds each service's `ConnectionStrings__Redis` from it. |
| `NEXT_PUBLIC_API_URL` | optional | Frontend API Gateway base URL; default is `http://localhost:5132`. |
| `NEXT_PUBLIC_API_GATEWAY_URL` | optional alias | Read by `frontend/next.config.js` if `NEXT_PUBLIC_API_URL` is absent. |
| `NEXT_PUBLIC_API_SAME_ORIGIN` | optional | `1` routes browser-side API + realtime calls through the frontend's own origin via the `next.config.js` rewrites instead of the gateway's port. Default `0`. |
| `NEXT_PUBLIC_ENVIRONMENT` | optional | Environment label; no direct behavior found in core API client. |
| `HOST` | informational template key | No direct Next.js launcher parser was found; launchers use explicit `-H 0.0.0.0`. |
| `NEXT_DEV_ALLOWED_ORIGINS` | optional, development only | Comma-separated additional allowed Next development origins; merged with detected local IPv4 addresses in `next.config.js`. |
| `Frontend__BaseUrl` | optional | Frontend origin used in email verification/password-reset links. Use the laptop LAN IP instead of `localhost` when links are opened from another Wi-Fi device. |
| `Cors__AllowedOrigins__0`, `Cors__AllowedOrigins__1`, ... | optional | Explicit frontend origins for credentialed CORS. Add the LAN frontend origin when using another device. |
| `Email__Provider` | optional | Auth email delivery provider. `Log` records only the server-defined subject, never recipients or secret action links; `GmailSmtp` sends real mail through Gmail SMTP; `Smtp` uses generic SMTP settings. |
| `Email__SmtpHost` / `Email__SmtpPort` / `Email__EnableSsl` | optional | SMTP connection settings. Gmail defaults are `smtp.gmail.com`, `587`, and TLS enabled. |
| `Email__Username` / `Email__Password` | required for SMTP providers | SMTP credentials. For Gmail, `Email__Password` must be a Google App Password, not the normal account password. |
| `Email__FromEmail` / `Email__FromName` | optional for SMTP providers | Sender address/display name. If `FromEmail` is empty, the service uses `Email__Username`. |
| `Email__TimeoutSeconds` | optional | SMTP send timeout. Default is 30 seconds. |
| `E2E_SMTP_PASSWORD` | required only for the disposable E2E overlay | Fresh random SMTP credential shared by Auth and Mailpit; never a real mail-provider password. |
| `E2E_MAILPIT_URL` | optional, test runner only | Mailpit API origin, default `http://127.0.0.1:8025`; loopback only in the supplied test overlay. |
| `ASPNETCORE_ENVIRONMENT` | optional | ASP.NET environment; Compose sets `Docker` per backend container. |
| `ASPNETCORE_URLS` | optional | Kestrel URL override when explicitly provided. |
| `RateLimiting__Backend` | optional | Backend services select Redis when set to `Redis`; otherwise use the in-memory limiter. Compose sets it for all six services. The gateway always uses its own in-memory limiter: global per user/IP and a separate auth window per IP. |
| `RateLimiting__Scope` | optional | Overrides the service segment of Redis rate-limit keys. Defaults to the lower-case application name, for example `planora.todo.api`. Keep it identical across replicas of one service and distinct across services. |
| `Security__RequireHttps` | optional | Overrides the auth cookie `Secure` flag (config key `Security:RequireHttps`, read by `AuthenticationController`). Unset (default) keeps the secure default — `Secure` cookies in every non-Development environment. The `-Prod` local launcher sets it to `false` so a plain-HTTP LAN run still accepts the refresh/XSRF cookies; real deployments leave it unset and terminate TLS at the front door. |
| `CORS_ALLOWED_ORIGINS` | documented but no direct parser found | Services read `Cors:AllowedOrigins` from appsettings/configuration. For env override use ASP.NET nested configuration keys such as `Cors__AllowedOrigins__0`. |

## Redis startup

Set `ConnectionStrings__Redis` for all six APIs. It takes precedence over
`Redis__Configuration`. Realtime alone also accepts `REDIS_CONNECTION`
between those two settings. Auth uses the selected endpoint for the blacklist,
its health probe and the existing `Planora:Auth:DataProtection-Keys` key ring.
Before changing endpoints, verify that the intended store has the existing keys.
Choosing a different Redis instance does not migrate them.

Startup waits for a successful ping on the service's own Redis connection.
A disconnected client can reconnect during the wait. There are up to 30 attempts
with one second between attempts, plus connection and command timeouts.
Auth retains its warning and continuation policy after exhaustion. The other
five services fail startup. Cancellation interrupts the wait.

## Rate Limiting

`AddConfiguredRateLimiting` reads `RateLimiting:Backend` at startup. `Redis` (case-insensitive)
shares fixed-window counters across replicas of one service; other values use process-local
in-memory counters. Both backends enforce the same limits: 250 requests/minute/partition/service,
with the named policies listed in [auth-security.md](auth-security.md#rate-limiting).

Redis keys are `planora:rl:<service>:global:<partition>` and
`planora:rl:<service>:<policy>:<partition>`. The service segment is `RateLimiting:Scope`
when provided, otherwise the application name (then entry assembly name, or `service`
as a last fallback), trimmed and lower-cased. For example, Todo's global counter for
subject `example-user` is `planora:rl:planora.todo.api:global:u:example-user`.
The former `planora:rl:global:<partition>` key pooled all services into one allowance;
the service segment now isolates their budgets.

All services and the gateway run `UseRateLimiter()` after `UseAuthentication()`.
The partition is `u:<sub>` for a validated JWT (`NameIdentifier` fallback), otherwise
`ip:<address>` after IPv4-mapped IPv6 normalization, or `anon` without an IP. This prevents
authenticated users from sharing the gateway's IP bucket as they did when limiting ran
before authentication. The gateway remains in-memory regardless of `RateLimiting:Backend`:
250 requests/minute per user/IP, chained with 60 requests/minute per IP for
`/auth/api/v1/auth/*` except `OPTIONS`. Both gateway windows last one minute.

Gateway enforces these limits in `Planora.ApiGateway/Program.cs`. The global window uses
`ServiceCollectionExtensions.GlobalPermitsPerMinute` from BuildingBlocks. The additional
auth window uses `Program.GatewayAuthPermitsPerMinute`. Both Ocelot maps keep their own
per-route limiter disabled. These code-defined windows apply in every launch profile.

The category API route also has a circuit breaker in both Ocelot maps. It can
temporarily block all users of that route on a gateway instance after service
failures. Its minimum throughput is 3, its break lasts 3 seconds and the request
timeout is 30 seconds. The final automatic category-list retry waits 4 seconds,
so it can reach a service that recovered during the break. This policy adds no
write retries and does not change the rate limits.

Gateway and services return `429` with matching `Retry-After` and JSON `retryAfter` seconds
from the rejecting lease. Local durations round up. Redis adds one to the reported
whole seconds, including zero, to cover the last blocked second. The fallback is
60 seconds when neither value is usable. See [API rate limits](API.md#rate-limits) for the response body.

## Service Ports

The [optional MCP service](https://github.com/4Keyy/Planora-MCP) uses a Windows
named pipe and this checkout's gateway on loopback port 5132. The local launcher
looks for `%LOCALAPPDATA%\Planora\Mcp\installation.json` and checks the checkout,
installed entry point and public key. It never installs dependencies at startup.
A missing installation leaves the usual startup unchanged. A failed check
disables the integration for that run and prints a warning.

With the comment permission, the launcher supplies `AgentComments__DotPublicKey`
(SPKI PEM, P-256) to Collaboration only. Keep the private key in the MCP
installation. Other deployments configure the public key on Collaboration
separately. Without it, the [Dot routes](API.md#verified-dot-comments) reject
signed writes. The local MCP process uses a restricted environment and stops
with the launcher. Use `-SkipMcp` to disable automatic startup.

| Service | Local appsettings / Ocelot target | Docker host port | Notes |
|---|---:|---:|---|
| Frontend | `3000` | not in Compose | Next.js dev server. |
| API Gateway | `5132` | `5132 -> 80` | Browser default API base URL. |
| Auth API | Ocelot local target `5030` | `5031 -> 80` | Local appsettings also exposes HTTP/2 at `5031`. Docker uses REST on `80` and a dedicated internal HTTP/2 listener on `81`; Todo, Collaboration and Realtime target `http://auth-api:81`. Prefer gateway routes for REST calls. |
| Todo API | `5100` | `5100 -> 80` | Todo gRPC is local `5101` in appsettings, but Compose routes service-to-service through container URLs. |
| Category REST | `5281` | `5281 -> 80` | REST endpoint used by gateway. |
| Category gRPC | `5282` | `5282 -> 81` | Todo uses `GrpcServices__CategoryApi=http://category-api:81` in Compose. |
| Collaboration API | `5060` | `5060 -> 80` | Comment/timeline API; gRPC client of Auth and Todo. |
| Messaging API | `5058` | `5058 -> 80` | Includes `/api/v1/messages/health`. For chats, set `GrpcServices:AuthApi` and `GrpcServices:TodoApi` to HTTP/2 endpoints. Use ports `5031` and `5101` locally. Compose uses `http://auth-api:81` and `http://todo-api:81`. |
| Realtime API | `5032` | `5032 -> 80` | SignalR hub path is `/hubs/notifications` inside the service; gateway exposes realtime through `/realtime/{everything}`. |
| PostgreSQL | container `5432` | `127.0.0.1:5433` | The local launcher uses host port 5433 for missing targets and the Compose host `postgres`. Explicit loopback addresses keep their own ports. |
| Redis | `6379` | `127.0.0.1:6379` | Password required in Docker. |
| RabbitMQ AMQP | `5672` | `127.0.0.1:5672` | Local broker port. |
| RabbitMQ UI | `15672` | `127.0.0.1:15672` | Management UI. |

## JWT Configuration

Every protected service validates JWTs locally. The shared values are:

```json
{
  "JwtSettings": {
    "Secret": "",
    "Issuer": "Planora.Auth",
    "Audience": "Planora.Clients",
    "AccessTokenExpirationMinutes": 15,
    "RefreshTokenExpirationDays": 7
  }
}
```

Important details:

- `JwtSettings:Secret` is intentionally empty in committed appsettings and must be supplied by environment or development-only config.
- `ConfigurationValidator.ValidateJwtSettings` requires secret/issuer/audience and a secret length of at least 32.
- Docker Compose injects `JwtSettings__Secret`, `JwtSettings__Issuer`, and `JwtSettings__Audience`.
- Gateway and all six APIs (Auth, Todo, Category, Collaboration, Messaging and Realtime) validate bearer tokens independently.

Code:

- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Configuration/ConfigurationValidator.cs`
- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/JwtAuthenticationExtensions.cs`
- `Planora.ApiGateway/Program.cs`
- service `Program.cs` files

### Running the gateway directly

Before running `dotnet run --project Planora.ApiGateway --launch-profile Development`,
have your local secret manager supply `JwtSettings__Secret` to the process. Use the same
local signing key as Auth (at least 32 characters). The profile inherits this environment
variable. If startup fails, the gateway logs the error and exits with code 1. A graceful
shutdown returns code 0. The local launcher and Compose accept `JWT_SECRET` and map it to that nested key.
For a custom Auth issuer or audience, supply the matching `JwtSettings__Issuer` and
`JwtSettings__Audience`. The tracked defaults are `Planora.Auth` and `Planora.Clients`.

The direct profiles select the ASP.NET environment. With the tracked settings, Kestrel
listens on port 5132. To bind only to loopback or use a different local port, set
`Kestrel__Endpoints__Http__Url` in the process environment. To serve API requests,
start the required downstream services at the addresses in `Planora.ApiGateway/ocelot.json`.

## CORS And CSRF

CORS origins are configured in appsettings under `Cors:AllowedOrigins`. Development defaults include local frontend hosts such as `http://localhost:3000` and `http://127.0.0.1:3000`.

The frontend sends CSRF headers on state-changing requests. Middleware is currently registered in Auth, Todo, Category, Messaging and Collaboration, with Auth-path exclusions implemented inside it. Gateway and Realtime do not register it. [ADR-0005](DECISIONS/0005-csrf-coverage-bounded-to-auth-api.md) records an Auth-only decision that current registration diverges from. The double-submit flow is:

- frontend obtains token from `GET /auth/api/v1/auth/csrf-token`;
- token is stored in readable cookie `XSRF-TOKEN`;
- frontend sends matching `X-CSRF-Token` header on `POST`, `PUT`, `PATCH`, and `DELETE`;
- backend compares header/cookie in constant time.

Code:

- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Middleware/CsrfProtectionMiddleware.cs`
- `Services/AuthApi/Planora.Auth.Api/Controllers/AuthenticationController.cs`
- `frontend/src/lib/csrf.ts`
- `frontend/src/lib/api.ts`

## Email Delivery

Auth email delivery is implemented by `Services/AuthApi/Planora.Auth.Infrastructure/Services/Messaging/EmailService.cs`.

Providers:

| Provider | Behavior |
|---|---|
| `Log` | Default. Does not send mail; logs only the subject. Exercise email flows with SMTP, using the disposable Mailpit overlay for E2E. |
| `GmailSmtp` | Sends real messages through Gmail SMTP using the configured Gmail address and Google App Password. |
| `Smtp` | Sends real messages through the configured SMTP host/port/credentials. |

Gmail local setup:

```env
Email__Provider=GmailSmtp
Email__Username=your-gmail-address@gmail.com
Email__Password=your-16-character-google-app-password
Email__FromName=Planora
```

Do not use a normal Google account password. Gmail SMTP requires account-level 2-Step Verification and a Google App Password for this flow. Keep `Email__Password` in `.env` or a production secret manager only.

Code:

- `Services/AuthApi/Planora.Auth.Infrastructure/Services/Messaging/EmailOptions.cs`
- `Services/AuthApi/Planora.Auth.Infrastructure/Services/Messaging/SmtpEmailMessageSender.cs`
- `docker-compose.yml`
- `.env.example`

## Frontend build directory (`NEXT_DIST_DIR`)

`frontend/next.config.js` sets Next's `distDir` from `NEXT_DIST_DIR`, defaulting to `.next`, and
`tools/ui-audit/class-audit.mjs` reads the same variable. It exists for one job: building and
verifying in a side directory (e.g. `.next-verify`) while another `next start` is serving `.next`,
which a rebuild in place would tear. It is deliberately **not** in `.env.example` — set it in a single
shell for a single build, never in an `.env` file. See [`development.md`](development.md) §
"Building beside a running server".

## Frontend build configuration

`frontend/next.config.js` disables `X-Powered-By` with `poweredByHeader: false`.
`experimental.optimizePackageImports` lists installed Framer Motion, Lucide, Radix
Dropdown Menu and Popover packages. There is no `experimental.serverActions` override:
the frontend currently has no `use server` actions. The unused `tw-animate-css` package
is absent; the existing Tailwind animation plugin remains.

## Frontend API URL

`frontend/next.config.js` reads:

1. `NEXT_PUBLIC_API_URL`
2. `NEXT_PUBLIC_API_GATEWAY_URL`
3. fallback `http://localhost:5132`

The value must be an `http` or `https` origin with no path/query/hash. Invalid values fall back to `http://localhost:5132`.

### Same-origin API routing (`NEXT_PUBLIC_API_SAME_ORIGIN`)

| Variable | Default | Effect |
|---|---|---|
| `NEXT_PUBLIC_API_SAME_ORIGIN` | `0` | `1` makes `getApiBaseUrl()` return the frontend's own origin for every browser-side call. |

With the flag on, the browser never addresses the gateway's port: it calls `http://localhost:3000/auth/api/...`
and the `rewrites()` in `frontend/next.config.js` forward the request to `safeApiUrl` server-side. Server-side
rendering is unaffected — there is no `window`, so SSR keeps calling the gateway directly.

Only these paths are proxied, so the frontend's own `/auth/login` page is never shadowed:

| Proxied source | Notes |
|---|---|
| `/auth/api/:path*` | |
| `/todos/api/:path*` | |
| `/categories/api/:path*` | |
| `/collaboration/api/:path*` | |
| `/messaging/api/:path*` | |
| `/realtime/:path*` | covers both `/realtime/api/v1/notifications*` and the SignalR hub at `/realtime/hubs/notifications` |
| `/avatars/:path*` | |
| `/friendships` + `/friendships/:path*` | the only gateway route the frontend calls **without** a service prefix (`api.get("/friendships")` in `src/hooks/use-friends.ts` and `src/app/(app)/profile/page.tsx`) |

> Any gateway route the frontend calls that is missing from this list 404s against Next instead of reaching
> the gateway — the failure is a 404, not a timeout. When adding a new top-level gateway path to the client,
> add a matching rewrite here.

Turn it on when the page on `:3000` loads but API calls hang until the axios timeout (10 s) while the gateway
answers fine from a terminal. That asymmetry means something treats the two ports differently — a browser
extension, a polluted `localhost` cookie jar (cookies ignore ports), a VPN/proxy, or a stale LAN IP baked into
`NEXT_PUBLIC_API_URL`. Same-origin removes the preflight and the second host entirely. Changing the flag
requires a dev-server restart; a `.env.local` edit triggers one automatically.

> Process environment beats `.env` files. The launcher exports `NEXT_PUBLIC_API_URL` into each child process,
> so a value pinned in the root `.env` overrides `frontend/.env.local`. If that pinned IP is stale, the
> same-origin rewrite fails with `ECONNREFUSED` and returns `500`; the fix is to correct the root `.env`
> (or run `-Lan`, which re-detects the LAN IP on every run).

### Same-Wi-Fi / LAN sharing

For browsing from another device on the same Wi-Fi, run the launcher with `-Lan`
(`.\Start-Planora-Local.ps1 -Lan`). It opens the Windows Firewall for ports `3000` and `5132`
(inbound, LocalSubnet only) and prints the `http://<laptop-lan-ip>:3000` URL to share. Most of
what used to be manual is now automatic:

- **Frontend API URL** — no env needed. `frontend/src/lib/config.ts` (`getApiBaseUrl()`) makes the
  browser target the gateway on the *same host the page was opened from*: opening
  `http://<laptop-lan-ip>:3000` automatically calls `http://<laptop-lan-ip>:5132`, while
  `http://localhost:3000` calls `http://localhost:5132`. This keeps CSRF/auth cookies scoped to one
  browser host.
- **CORS** — the gateway's development policy already accepts loopback **and** RFC1918 private-LAN
  origins (`Program.cs::IsLoopbackOrPrivateLanOrigin`), so no `Cors__AllowedOrigins__*` entry is
  required for a LAN IP. Production stays an explicit allow-list.
- **CSP** — in development `connect-src` allows `http:/https:/ws:/wss:` (`src/proxy.ts`), so a
  page served from a LAN IP can reach the same-host gateway. It also omits
  `upgrade-insecure-requests` in dev so the browser does not rewrite the `http://…:5132` API calls
  to HTTPS, which the local gateway does not serve.

- **Email links** — auto-synced. Auth generates verification / password-reset links server-side from
  `Frontend__BaseUrl`. `-Lan` now overrides `Frontend__BaseUrl` (and `NEXT_PUBLIC_API_URL` /
  `NEXT_PUBLIC_API_GATEWAY_URL`) in the child process environment with the **freshly detected** LAN IP
  on every run, so a changed DHCP lease never leaves these pinned to a stale address. A hardcoded
  `Frontend__BaseUrl=http://192.168.x.y:3000` in `.env` is no longer needed for LAN sharing; if one is
  present, `-Lan` supersedes it for that run.

Host health/TCP checks narrow the diagnosis but cannot prove another device reaches the app or that every API flow works. Check these possible causes:

- **Firewall rule not created (most common).** Opening the firewall needs administrator rights, so
  `-Lan` raises one UAC prompt — **approve it**. If it is declined or missed, no inbound rule exists
  and Windows refuses every remote device before the app is even reached. The launcher now **verifies**
  the rule after creating it, and the closing banner states per port whether inbound is genuinely open.
  If it reports the firewall CLOSED, open an elevated PowerShell (Win+X → "Terminal (Admin)") and run
  the `New-NetFirewallRule` command it prints, then re-run `-Lan`.
- **TUN-mode VPN on the host (the one thing the launcher cannot override).** A "route-everything" VPN
  (sing-box / xray / Clash / Happ in TUN / strict-route mode) can blackhole the LAN subnet even with the
  firewall open — so the LAN IP stops answering, both from other devices and from this host itself. `-Lan`
  reports a possible VPN/TUN cause: after startup it opens a real TCP connection to the LAN IP, and if that fails while
  the firewall is open and the ports are bound, the verdict names the VPN/TUN adapter as the culprit. Fix:
  turn on the VPN client's **Allow LAN / Bypass LAN** (split-tunnel) setting, or stop the VPN while you
  share and retest from both devices. No host-side script can lift a VPN's own kernel-level filter.
- **Wrong IP.** Open the exact URL `-Lan` prints (the current IP), not an old bookmarked address — the
  DHCP-assigned IP changes between sessions.
- **Wi-Fi isolation.** Both devices must be on the same non-guest / non-AP-isolated network.

`-Lan` creates the firewall rule across all profiles, so a `Public` Wi-Fi profile does not block it
once the rule exists.

Code:

- `frontend/next.config.js`
- `frontend/src/lib/config.ts`

## Gateway Route Files

| Environment | File | Downstream host style |
|---|---|---|
| local/default | `Planora.ApiGateway/ocelot.json` | `127.0.0.1:<service-port>` |
| Docker | `Planora.ApiGateway/ocelot.Docker.json` | Compose service names such as `auth-api:80` |

Both route files expose canonical friendship routes under `/auth/api/v1/friendships*` and legacy routes under `/friendships*`.

## Database Connection Strings

| Service | Connection string key | Database |
|---|---|---|
| Auth | `ConnectionStrings:AuthDatabase` | `planora_auth_db` |
| Todo | `ConnectionStrings:TodoDatabase` | `planora_todo` |
| Category | `ConnectionStrings:CategoryDatabase` | `planora_category` |
| Collaboration | `ConnectionStrings:CollaborationDatabase` | `planora_collaboration` |
| Messaging | `ConnectionStrings:MessagingDatabase` | `planora_messaging` |
| Realtime | `ConnectionStrings:RealtimeDatabase` | `planora_realtime` |

Auth, Todo, Category, Collaboration and Messaging require a nonblank named
connection. Set `ConnectionStrings__<Service>Database` in the process environment
or use the [local launcher](development.md#local-workflow). The checked-in
settings and launch profiles contain no PostgreSQL fallback. Before accepting
work these services verify the migration chain, applied history and physical
schema. See [startup and schema initialization](database.md#startup-and-schema-initialization)
for the requirements to adopt an existing database.

With `ConnectionStrings:RealtimeDatabase` set, Realtime persists notifications,
tracks pending and completed SignalR sends in `NotificationDeliveries` and serves
the read API. Without the connection string, only ephemeral SignalR pushes are
available. Realtime prepares its configured durable store through `RealtimeDatabaseStartup`
before subscriptions consume events. Check [schema compatibility and migration history](database.md)
before upgrading existing data.

`NotificationDeliveries.AttemptCount` counts reservations made before the
SignalR call. After a commit timeout, Realtime checks the pending delivery for
the stored recipient and notification. On replay it checks the PostgreSQL row
version returned by that update. This avoids reserving twice on a lost commit
response. A send can still be repeated if its completion was never recorded.
Clients deduplicate by notification ID.

## Known Configuration Inconsistencies To Keep Visible

| Topic | What is inconsistent | Practical guidance |
|---|---|---|
| Auth local port descriptions | `ocelot.json` routes Auth REST to `5030`; Docker maps Auth to host `5031`; `.env.example` had a reversed local port note before this documentation pass. | Use the gateway for browser/API calls; verify service-specific ports in `appsettings.json` before manual direct calls. |
| PostgreSQL local port | Launch profiles supply no PostgreSQL connection. | When connecting from the host to Compose, set port `5433` explicitly. See [local database targets](development.md). |
| `CORS_ALLOWED_ORIGINS` | Present in `.env.example`, but services read `Cors:AllowedOrigins` from configuration. | Override with `Cors__AllowedOrigins__0`, `Cors__AllowedOrigins__1`, etc. when using environment variables. |

## Data Retention (automatic cleanup)

A background job (`RetentionBackgroundService`, in `BuildingBlocks.Infrastructure.Retention`) physically
removes stale data every hour, plus once shortly after every start. It runs in every service that owns
purgeable data and is governed by the `Retention` configuration section (env `Retention__*`). It **runs by
default** — its windows are promises the product makes, such as the completed archive's "deletes in N
days" — and every pass is guarded by a Postgres advisory lock (single-instance), a per-pass tripwire, and
batched deletes.

It used to ship disabled and in dry-run. An older `.env` copied from that `.env.example` still says
`Retention__Enabled=false` and `Retention__DryRun=true`, and with those two lines nothing is ever deleted:
keep those overrides when intentional; change or remove them to enable live cleanup. Docker Compose
forwards every retention setting below through a shared environment mapping to Auth, Category, Todo,
Collaboration, Realtime and Messaging. Values from the selected `.env` / `--env-file` are respected;
unset or empty values use the same defaults as `RetentionOptions`.

Scheduled passes use a continuous UTC grid starting at `1970-01-01` at `RunAtHourUtc`, with
`RunEveryHours` between slots. The grid does not reset at midnight: for example, a 7-hour interval stays
7 hours across date changes, while 6 hours gives 03:00 / 09:00 / 15:00 / 21:00 UTC with the default anchor.
The startup catch-up pass is additional and does not move this grid.

| Key | Default | Meaning |
|---|---|---|
| `Retention__Enabled` | `true` | Master switch. When false the scheduler never runs — for an environment that must keep everything (a forensic copy, a legal hold). |
| `Retention__DryRun` | `false` | Count and log "would delete N" only — delete nothing. An opt-in rehearsal before retuning a window or switching on a vector. |
| `Retention__RunEveryHours` | `1` | Hours between passes (1–24). Hourly, so a task leaves within the hour its window ends; `24` gives one pass a day at `RunAtHourUtc`. |
| `Retention__RunAtHourUtc` | `3` | UTC hour (0–23) the schedule is anchored on; with `RunEveryHours=24`, the hour of the single daily pass. |
| `Retention__RunOnStartup` | `true` | Also run a catch-up pass shortly after every startup, so data already past its window is cleaned on each launch — not only at `RunAtHourUtc`. |
| `Retention__StartupDelaySeconds` | `60` | Delay before the startup catch-up pass, letting the database/broker come up first. |
| `Retention__BatchSize` | `1000` | Rows deleted per batch statement. |
| `Retention__MaxDeletionsPerRun` | `50000` | Tripwire: a pass finding more eligible rows aborts and alerts. |
| `Retention__SoftDeleteGraceDays` | `7` | Grace before a soft-deleted row is physically purged. |
| `Retention__CompletedTaskDays` | `30` | Days a task may sit completed before auto-deletion. |
| `Retention__ReadNotificationDays` | `3` | Days a read notification survives after being read. |
| `Retention__UnreadNotificationDays` | `90` | Days an unread notification survives. |
| `Retention__NotificationDeliveryDays` | `30` | Days a delivery-audit row survives after delivery. |
| `Retention__OutboxProcessedDays` | `7` | Days a processed outbox message survives. |
| `Retention__InboxProcessedDays` | `7` | Days a processed inbox message survives. |
| `Retention__ExpiredRefreshTokenDays` | `30` | Grace past a refresh token's expiry before purge. |
| `Retention__PurgeSoftDeleted` | `true` | Purge soft-deleted Todo, Category and Collaboration rows after the grace window. |
| `Retention__PurgeCompletedTasks` | `true` | Auto-delete expired completed tasks and hide expired viewer-only completions. |
| `Retention__PurgeReadNotifications` | `true` | Purge read notifications after their retention window. |
| `Retention__PurgeUnreadNotifications` | `true` | Purge old unread notifications after their retention window. |
| `Retention__PurgeNotificationDeliveries` | `true` | Purge old notification-delivery audit rows. |
| `Retention__PurgeOutboxInbox` | `true` | Purge processed outbox and inbox messages; keep failed/dead-lettered rows for investigation and replay. |
| `Retention__PurgeExpiredRefreshTokens` | `true` | Purge expired refresh tokens after their grace window. |
| `Retention__PurgeLoginHistory` | `false` | Opt-in: enable login-history purge (forensics). |
| `Retention__LoginHistoryDays` | `180` | Login-history retention when enabled. |
| `Retention__PurgeAuditLogs` | `false` | Opt-in: enable audit-log purge (forensics). |
| `Retention__AuditLogDays` | `365` | Audit-log retention when enabled. |
| `Retention__PurgeUsedRecoveryCodes` | `true` | Reap spent 2FA recovery codes (safe housekeeping). |
| `Retention__RecoveryCodeUsedDays` | `30` | Age (by `UsedAt`) at which spent recovery codes are purged. |
| `Retention__PurgeDeletedUsers` | `true` | Physically purge soft-deleted accounts (and all Auth-owned dependent rows) after `SoftDeleteGraceDays`. Set false for legal/GDPR retention of deleted accounts. |
| `Retention__PurgeFriendships` | `false` | Opt-in: purge terminal (rejected/cancelled/removed) friendship rows. |
| `Retention__FriendshipTerminalDays` | `90` | Age at which terminal friendship rows are purged. |
| `Retention__PurgeMessages` | `false` | Opt-in: purge old messages (user content — a product decision). |
| `Retention__MessageDays` | `365` | Age (by `CreatedAt`) at which messages are purged when enabled. |

Each cleanup vector has its own `Retention__Purge*` toggle, listed above. The master switch must be on
before any enabled vector can run.

**Rehearsing a change:** to retune a window or switch on an opt-in vector, set `Retention__DryRun=true`,
read the `Retention[...]` "would delete N" logs and the `planora.retention.*` metrics, then set it back to
`false`. Login-history, audit-log, friendship and message purges stay off by default. These are runtime
defaults, not a compliance certification.

## Deployment configuration that templates do not supply

| Key / concern | Actual behavior |
|---|---|
| `ForwardedHeaders__KnownProxies__0` (numbered array) | Use consecutive indices for the IP addresses of direct proxies. Gateway requires a non-empty list to enable forwarding. Auth also accepts loopback. A scalar, a blank entry, a port or a CIDR range stops startup. |
| `Kestrel__Endpoints__<name>__Url`, `Protocols` | Explicit endpoint configuration can override `ASPNETCORE_URLS`; verify each REST/HTTP2 listener against the manifest port. |
| Ocelot production targets | Gateway selects Docker route file only for environment `Docker`; Production selects the local loopback-target file unless configuration is corrected. |
| `ConnectionStrings__RealtimeDatabase` on Fly | Selected for both Realtime and migrator by `set-secrets.ps1`; supply the actual connection string. |
| `GrpcServices__TodoApi` | Collaboration requires Todo gRPC; Fly staging script has no fallback for this key. |
| `Grpc__EnableDetailedErrors` | Auth gRPC defaults to false; only enable intentionally in a non-public diagnostic environment. |
| `IsDevelopment` | Read by selected shared/Auth helpers; this configuration flag is separate from the host environment name. |
| `Serilog__Seq__Url`, `Serilog__Seq__ApiKey` | Optional Seq destination in the shared Serilog setup. |

See [Deployment](deployment.md#confirmed-rollout-blockers), [Caching](caching.md) for cache options, and [Database](database.md) for design-time factory differences. Committed templates are examples rather than an exhaustive declaration of every framework configuration key.
