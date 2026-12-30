# Deployment

Planora ships Docker Compose for local backend orchestration, Windows launchers,
validation workflows, Fly.io manifests, and a tag-triggered CD workflow. These
artifacts describe an intended deployment path; the audited checkout has concrete
rollout blockers and has not been certified by a production deployment.

Read [Production readiness](production.md) before a release, [Operations](OPERATIONS.md)
for routine commands, and the [known limitations](known-limitations.md) for verification results.

<!-- contents:start -->
## Contents

- [Deployment artifacts](#deployment-artifacts)
- [Docker Compose topology](#docker-compose-topology)
- [Local startup](#local-startup)
- [Schema initialization and migration runner](#schema-initialization-and-migration-runner)
- [CI/CD workflow inventory](#cicd-workflow-inventory)
- [Confirmed rollout blockers](#confirmed-rollout-blockers)
- [Health endpoints and their limits](#health-endpoints-and-their-limits)
- [Related references](#related-references)
<!-- contents:end -->

## Deployment artifacts

| Artifact | Actual role |
|---|---|
| [`docker-compose.yml`](../docker-compose.yml) | PostgreSQL, Redis, RabbitMQ, six backend services, gateway; frontend runs separately |
| [`Start-Planora-Local.ps1`](../Start-Planora-Local.ps1) | Infrastructure in Docker; backend, gateway and frontend as host processes |
| [`Start-Planora-Docker.ps1`](../Start-Planora-Docker.ps1) | Infrastructure/backend/gateway in Docker; frontend on host |
| [`tools/Planora.Migrator/`](../tools/Planora.Migrator/) | EF migration CLI, collaboration backfill and reply-column upgrade |
| [`deploy/fly/`](../deploy/fly/) | Eight manifests for the gateway, six services and migrator. The separate outbox worker example is excluded from rollout. |
| [`deploy/cloudru/`](../deploy/cloudru/README.md) | Single-VM overlay: production APIs, frontend, HTTPS, private service ports and maintenance-first cutover |
| [`deploy/fly/setup.ps1`](../deploy/fly/setup.ps1) | Creates apps discovered from manifests; requires PowerShell 7 |
| [`deploy/fly/set-secrets.ps1`](../deploy/fly/set-secrets.ps1) | Stages a per-app subset from an ignored env file; requires PowerShell 7 |
| [`scripts/Verify-Phase1-Prereqs.ps1`](../scripts/Verify-Phase1-Prereqs.ps1) | Limited account/secret/build checks, not a production acceptance test |
| [`.env.production.example`](../.env.production.example) | Example keys; not loaded automatically by Fly |

## Docker Compose topology

All published ports bind to `127.0.0.1`. Container DNS names only work inside
`planora-network`; host processes use the published ports instead.

| Compose service | Image / Dockerfile | Host → container |
|---|---|---|
| `postgres` | `postgres:16-alpine` | `5433 → 5432` |
| `redis` | `redis:7-alpine` | `6379 → 6379` |
| `rabbitmq` | `rabbitmq:3.13-management-alpine` | `5672 → 5672`, `15672 → 15672` |
| `api-gateway` | `Planora.ApiGateway/Dockerfile` | `5132 → 80` |
| `auth-api` | `Services/AuthApi/Planora.Auth.Api/Dockerfile` | `5031 → 80` |
| `category-api` | `Services/CategoryApi/Planora.Category.Api/Dockerfile` | `5281 → 80`, `5282 → 81` |
| `todo-api` | `Services/TodoApi/Planora.Todo.Api/Dockerfile` | `5100 → 80`, `5101 → 81` |
| `collaboration-api` | `Services/CollaborationApi/Planora.Collaboration.Api/Dockerfile` | `5060 → 80` |
| `messaging-api` | `Services/MessagingApi/Planora.Messaging.Api/Dockerfile` | `5058 → 80` |
| `realtime-api` | `Services/RealtimeApi/Planora.Realtime.Api/Dockerfile` | `5032 → 80` |

The three named data volumes are `postgres_data`, `redis_data`, and
`rabbitmq_data`. Both launchers preserve them, including in `-Clean` mode.
Compose has no frontend service or migrator service.

## Local startup

Run the following command at the repository root for initial setup.

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

Set the required values in a new file before starting. On an existing installation,
preserve the current credentials. Confirm the Docker context and ownership of
the Compose project, fixed container names, ports and volumes before startup or
shutdown. Back up persistent data and Auth uploads before recreating containers.
The base Compose file keeps uploads in the Auth container's writable layer.
Review retention settings before starting the APIs. Compose defaults to
`Retention__Enabled=true`, `Retention__RunOnStartup=true` and `Retention__DryRun=false`.

If this machine uses a verified PostgreSQL restore, use either
`Start-Planora-Docker.ps1` or `Start-Planora-Local.ps1`. Both read the exact Docker
volume name from the ignored file `local-data/postgres-volume.txt` and add
`docker-compose.local-postgres.yml`. The selection must identify an existing
external volume with the label `io.planora.local-postgres=verified`. The label
records the operator's choice. Verify the backup, data and schema independently
before selecting a volume. The host launcher also checks the six database
targets on loopback port 5433.

Plain `docker compose up` uses the base file and can select a different database.
If the selection is missing while a labeled volume exists, or the selected
volume is unavailable, the launchers stop. Check the Docker context and the
verified inventory before correcting the selection. Keep the original volumes
offline. A checkout without a selection or labeled volumes keeps the default
Compose storage. That default can reuse an existing project volume. The
PostgreSQL selection does not switch Redis or RabbitMQ volumes.

### Pause retention on a restored copy

Before the first launch, stop any clients that can write to the copy and check
automatic restarts. Keep an independent backup. To pause startup and scheduled
retention, put the exact selected volume name from `local-data/postgres-volume.txt`
on the only line of `local-data/postgres-retention-hold.txt`. Do not add spaces,
comments or blank lines. Both Windows launchers reject an unmatched hold before
stopping host jobs.

A matching hold prints a warning and sets `Retention__Enabled=false` for the
six APIs on launch. Confirm the effective settings on all six. This does not
prevent migrations, user deletions or other writes. Existing processes, direct
Compose commands and independent deployments are outside this control.

Review the data, backup and intended retention policy before removing the hold.
Relaunch the APIs to resume normal retention. Running processes keep their
previous settings until restarted or recreated.

### Restored avatars

In a restored setup the Docker launcher uses the same avatar folder as
the local Auth service. Stop uploads before verifying the folder
`Services/AuthApi/Planora.Auth.Api/wwwroot/avatars`. Keep a separate backup.
Use `deploy/compose/avatar_manifest.py` with Python 3.11 or later to
`record` a manifest from the trusted source and `verify` the restored folder
against it. Each command takes the absolute avatar directory and the
absolute path of a private manifest outside the web root. For a trusted
snapshot that includes older top-level JPEG and PNG files, pass
`--include-legacy` to both commands. Inspect the source independently.
The manifest checks content hashes and variant sets. It cannot determine
whether an image belongs to a given database.

After both checks pass, put the verified PostgreSQL volume name on the
only line of `local-data/avatars-verified.txt`. The Docker launcher requires
this marker for a selected restore. It checks the folder before stopping
services, then attaches it to Auth at `/app/wwwroot/avatars`. Compose cannot
create a missing source directory. New uploads and deletions modify the
shared folder, so the launch check permits changes after verification.
Rerun the comparison on any subsequent restore. Never run two instances
of Auth against the folder during a restore.

```powershell
.\Start-Planora-Docker.ps1
```

Compose requires `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `RABBITMQ_USER`,
`RABBITMQ_PASSWORD`, `JWT_SECRET`, and `GRPC_SERVICE_KEY`. Share the same JWT
and service-key values across the services. See [Configuration](configuration.md)
for the distinction between Compose variables and ASP.NET configuration keys.

Manual orchestration for a fresh, isolated installation with unused names, ports and volumes

```powershell
docker compose --env-file .env -f docker-compose.yml up -d --build
if ($LASTEXITCODE) { throw 'Compose startup failed' }
docker compose --env-file .env -f docker-compose.yml ps
docker compose --env-file .env -f docker-compose.yml logs todo-api --tail=100
npm --prefix frontend ci
npm --prefix frontend run dev
```

On an empty Todo database, the [first tracked migration](../Services/TodoApi/Planora.Todo.Infrastructure/Migrations/20260510211105_AddWorkersAndComments.cs)
creates the `todo` schema and `TodoItems`. [Todo startup](../Services/TodoApi/Planora.Todo.Infrastructure/Persistence/TodoDatabaseStartup.cs)
checks the compiled migration chain and applied history before upgrading.
If an existing schema or history conflicts with the expected version, stop
and review the [database adoption rules](database.md#startup-and-schema-initialization)
on a restored copy. Preserve the database, its volume and its migration history.

The [Todo startup tests](../tests/Planora.UnitTests/Services/TodoApi/Infrastructure/TodoDatabaseStartupTests.cs)
cover an empty database, restart, compatible adoption and rejected upgrades.
The [Realtime startup tests](../tests/Planora.UnitTests/Services/RealtimeApi/Infrastructure/RealtimeDatabaseStartupTests.cs)
cover first use and preservation of existing notifications.

## Schema initialization and migration runner

| Service | Startup behavior |
|---|---|
| Auth, Category, Messaging, Collaboration | Service-owned startup guards verify the schema and migration history before preparing their databases. |
| Todo | `TodoDatabaseStartup` validates the tracked migration chain and can adopt a compatible legacy baseline before applying pending migrations. |
| Realtime | `RealtimeDatabaseStartup` prepares the database when configured. It applies known migrations to managed databases and verifies compatible unmanaged schemas. |

Production startup can apply pending migrations. Plan deployments and rollback
around the startup behavior for each service. See the
[Realtime rollout details](database.md#realtime-persistence) and the other
service-owned paths in [Database](database.md#startup-and-schema-initialization).

The migrator selects six names: `auth`, `category`, `todo`, `messaging`,
`realtime`, `collaboration`. It reads ASP.NET connection-string configuration;
there is no `AUTH_DATABASE`-style fallback in the implementation.

Check each `ConnectionStrings__<Service>Database` independently. The migrator
does not use the launchers' Docker volume selection. Preview only against
confirmed targets. This command connects to each database.

```powershell
dotnet run --project tools/Planora.Migrator -- --all --list-pending
```

The preview requires a compiled chain with a reviewed baseline and checks
that applied history forms a prefix of that chain. It does not prepare or
validate the physical schema. An explicit apply (`--service todo` for Todo or
`--all` for all six, without `--list-pending`) can create databases and invokes
the service startup guards. Back up the targets and verify the upgrade on
restored copies first. Services run independently, with no cross-database
transaction. Exit codes are `0` for success, `64` for invalid arguments and
`70` for a service operation failure.

Additional operations are `--backfill-collaboration` (Todo and Collaboration
connections required) and `--upgrade-collaboration-replies` (Collaboration
connection required). Review and back up affected data before executing them.

## CI/CD workflow inventory

The nightly NuGet workflow reports every advisory severity through one issue. Scanner
errors or malformed reports fail without closing it. The legacy
`security/nuget-vuln-tracking` branch is preserved but no workflow pushes it.
MessagePack is centrally pinned to 2.5.307, retaining the SignalR-compatible 2.5 line.

| Workflow | Trigger / current behavior |
|---|---|
| [`ci.yml`](../.github/workflows/ci.yml) | Push on configured branches and PR to main/develop: Markdown/offline links, PowerShell and Python checks, .NET restore/build/test including broker restart, frontend npm ci/lint/types/coverage/build |
| [`e2e.yml`](../.github/workflows/e2e.yml) | Path-filtered push to main, PR to main/develop, or manual dispatch: Compose stack, production frontend, six Playwright API/Chromium UI shards, isolated Mailpit SMTP. Skips and incomplete reports fail the shard. Artifacts include failure PNGs, numeric geometry frames and redacted startup diagnostics on stack failure |
| [`security.yml`](../.github/workflows/security.yml) | Secret/dependency scanning, CodeQL, Trivy, SBOM; production npm high/critical audit blocks, full npm graph is advisory with summary; frontend SBOM attested on push |
| [`openapi.yml`](../.github/workflows/openapi.yml) | Path-filtered PR or manual: Swagger + Spectral for all six HTTP services; the `Testing` environment skips database preparation in Todo, Collaboration and Realtime |
| [`migrations.yml`](../.github/workflows/migrations.yml) | Path-filtered PR or manual: SQL artifacts for all six DB-owning services; EF CLI 10.0.8 after restore/Release build |
| [`perf-smoke.yml`](../.github/workflows/perf-smoke.yml) | Manual k6 login/todo-list scenarios; absolute thresholds, no relative-baseline comparison implementation |
| [`cd.yml`](../.github/workflows/cd.yml) | `v*` tag or manual ref: preflight, migration runner, service matrix, gateway, public health smoke |
| [`nuget-vuln-pr.yml`](../.github/workflows/nuget-vuln-pr.yml) | Nightly/manual NuGet scan: restores with `NuGetAudit=false` only here, creates/updates/reopens one tracking issue for advisories and closes it after a successful clean scan; `contents: read`, `issues: write`, no branch/PR writes |

`cd.yml` requires `FLY_API_TOKEN` and serializes production runs with
`cd-fly-prod`. Its service matrix contains Auth, Category, Todo, Messaging,
Realtime, Collaboration; `max-parallel: 1` bounds concurrency but does not
express an explicit dependency DAG or guarantee matrix execution order.
Gateway deployment waits for the matrix. Blue/green deployment and health smoke
are requested; database rollback is not automated. Pushing `main` alone does
not trigger CD.

## Confirmed rollout blockers

| Blocker | Evidence | Required correction before release |
|---|---|---|
| Migration artifacts do not prove database bootstrap | The workflow now restores/builds with EF CLI 10.0.8 and includes Realtime, but scripts describe the tracked migration chain | Verify the initial schema and empty-database application separately; artifact generation alone does not establish upgrade safety |
| Production gateway uses local targets | `Program.cs` selects `ocelot.Docker.json` only for Docker; Production selects tracked `ocelot.json` with loopback targets | Supply verified production routes and service addresses |
| Listener/proxy port alignment unverified | Fly `internal_port=8080`; committed Kestrel endpoints use local ports | Configure/test effective Kestrel REST and HTTP/2 endpoints, not just `ASPNETCORE_URLS` |
| Reserved worker included in manifest validation | Outbox worker manifest refers to absent `tools/Planora.Outbox.Worker/Dockerfile` | Separate reserved topology from runnable deployment inputs |
| Production frontend target absent | No frontend Dockerfile/Fly app/CD step | Choose and document a concrete Next.js hosting/build path |

The bootstrap scripts and prerequisite checker do not validate these blockers.
An exit code of zero from that checker is not sufficient release evidence.

## Health endpoints and their limits

All seven HTTP hosts map `/health/live`, `/health/ready`, and `/health` through
[`HealthCheckExtensions.cs`](../BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/HealthCheckExtensions.cs).

| Endpoint | Evaluates | Interpretation |
|---|---|---|
| `/health/live` | Checks tagged `live` | With no matching checks, returns healthy; proves HTTP host answers |
| `/health/ready` | Checks tagged `ready` | Only registered/tagged dependencies; not an end-to-end business test |
| `/health` | All registered health checks | Aggregate status, default plaintext response |

| Host | What gates traffic on `/health/ready` |
| --- | --- |
| Gateway | No downstream dependencies |
| Auth | Auth PostgreSQL. The `redis-blacklist` check can report `Degraded` with HTTP 200 |
| Todo, Category, Collaboration, Messaging | PostgreSQL through the service's EF context and the shared probe. Missing or blank named connections stop startup |
| Realtime | Connectivity to `RealtimeDatabase` when configured. Ephemeral mode has no database check |

On every API, inspect the aggregate body for RabbitMQ degradation even if
the HTTP status is 200. Database connectivity alone cannot verify the schema
or consumer subscriptions.

Gateway aggregate aliases include `/auth/health`, `/categories/health`,
`/todos/health`, `/collaboration/health`, `/messaging/health`, `/realtime/health`.
Compose probes `/health/ready`; launchers and some workflows probe aggregate
`/health`. Do not infer notification delivery, permissions or migration
completeness from a successful gateway probe.

## Related references

- [Fly manifests and script limitations](../deploy/fly/README.md)
- [Production release acceptance](production.md)
- [Secrets and rotation](secrets-management.md)
- [Observability](observability.md)
- [Testing and current results](testing.md)
