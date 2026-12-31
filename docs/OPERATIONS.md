# Operations Runbook

The operator-facing entry point. For the full background read:

- [`backup-recovery.md`](backup-recovery.md)
- [`configuration.md`](configuration.md)
- [`deployment.md`](deployment.md)
- [`production.md`](production.md)
- [`secrets-management.md`](secrets-management.md)
- [`troubleshooting.md`](troubleshooting.md)
- [`auth-security.md`](auth-security.md)
- [`observability.md`](observability.md)
- [`slo.md`](slo.md)
- [`caching.md`](caching.md)

<!-- contents:start -->
## Contents

- [Local Operations](#local-operations)
- [Health Checks](#health-checks)
- [Logs](#logs)
- [Required Secrets](#required-secrets)
- [Deployment](#deployment)
- [Migration Operations](#migration-operations)
- [Broker Transition Checks](#broker-transition-checks)
- [Observability Operations](#observability-operations)
- [Incident Pointers](#incident-pointers)
- [Read also](#read-also)
<!-- contents:end -->

## Local Operations

Check [storage and restore selection](deployment.md#local-startup) before either
launcher. Confirm the Docker context and ownership of the project, containers,
ports and volumes. Keep the original data offline during a restore drill.

Start Docker backend containers plus local frontend:

```powershell
.\Start-Planora-Docker.ps1
```

Start infrastructure containers plus the .NET backend services, the API gateway and the
Next.js frontend as host processes (health-gated; Ctrl+C for graceful shutdown):

```powershell
.\Start-Planora-Local.ps1                # full stack on the host
.\Start-Planora-Local.ps1 -SkipBuild     # fastest restart (reuse existing build)
.\Start-Planora-Local.ps1 -Lan           # also share on the Wi-Fi/LAN (prints the URL)
.\Start-Planora-Local.ps1 -Stop          # stop tracked Local jobs, keep infrastructure
.\Start-Planora-Local.ps1 -Help          # all flags (Get-Help … -Full for annotated docs)
```

The host launcher uses [Planora.Local.slnf](../scripts/Planora.Local.slnf) to build the service graph with up to three MSBuild workers. It prints elapsed time and project names, then reports any diagnostic codes. For full diagnostics run the printed dotnet command locally. Test projects and the standalone migrator still build with the full solution in CI. The optimized frontend build continues in its own log until port 3000 is ready. During long health checks, the launcher periodically lists services still waiting for a response.

All six services initialize their configured stores at startup. Todo validates its migration history and legacy schema before proceeding. Realtime prepares its optional durable log. See [Database](database.md) before starting a clean database. Both scripts preserve data volumes by default.

## Health Checks

Every service exposes three probes ([`docs/deployment.md`](deployment.md)
"Health Endpoints"):

```powershell
# Liveness (process is up; restart on failure)
Invoke-WebRequest http://localhost:5132/health/live

# Gateway readiness is shallow; inspect the service-specific checks separately
Invoke-WebRequest http://localhost:5132/health/ready

# Aggregate (backwards-compatible; used by docker-compose healthchecks)
Invoke-WebRequest http://localhost:5132/health
Invoke-WebRequest http://localhost:5132/auth/health
Invoke-WebRequest http://localhost:5132/todos/health
Invoke-WebRequest http://localhost:5132/categories/health
Invoke-WebRequest http://localhost:5132/collaboration/health
Invoke-WebRequest http://localhost:5132/messaging/health
Invoke-WebRequest http://localhost:5132/realtime/health
```

A `503` on `/health/ready` indicates a registered ready-tagged check failed. Gateway has no dependency checks. Realtime checks the notification database when configured. Inspect the aggregate `/health` body for broker degradation even on HTTP 200. See "Incident Pointers" below for the matching playbook.

## Logs

Launcher transcripts are written under `logs/` by the PowerShell scripts.
Five services use the shared Serilog pipeline; Auth and gateway have their own startup wiring. The shared setup is configured by
`BuildingBlocks.Infrastructure.Logging.SerilogConfiguration`. The shared pipeline can ship logs to Grafana Loki via optional
`TryAddLokiSink`, using `Loki:Url` before `LOKI_URL`. Auth/gateway do not use
that shared sink registration
([`observability.md`](observability.md) "Activating Centralized Logs").

Useful local commands:

```powershell
docker compose logs api-gateway --tail=100
docker compose logs auth-api --tail=100
docker compose logs todo-api --tail=100
docker compose ps
```

## Required Secrets

The minimal Docker Compose set:

- `POSTGRES_PASSWORD`
- `REDIS_PASSWORD`
- `RABBITMQ_USER`, `RABBITMQ_PASSWORD`
- `JWT_SECRET` — shared verbatim across every service
- `GRPC_SERVICE_KEY` — shared verbatim across every service

The full production inventory, including the Fly.io secret matrix and
rotation playbook, is in [`secrets-management.md`](secrets-management.md).

## Deployment

The [Fly.io directory](../deploy/fly/README.md) contains eight application
manifests for the gateway, six APIs and the migrator, plus bootstrap scripts.
The outbox worker is an example only. Check [deployment prerequisites](deployment.md)
and processor ownership before triggering [CD](../.github/workflows/cd.yml).

After resolving [deployment blockers](deployment.md#confirmed-rollout-blockers), an operator-authorized release tag triggers CD. Push only the intended tag:

```powershell
git tag v0.2.0
git push origin v0.2.0
# .github/workflows/cd.yml runs:
#   preflight (FLY_API_TOKEN + fly.toml validation)
#   migrate   (flyctl machine run --rm planora-migrator -- --all)
#   deploy    (service matrix with max-parallel=1; gateway after matrix, bluegreen)
#   smoke     (poll /health/ready)
```

To redeploy without a new tag (hotfix, rollback to a previous commit):

```powershell
$releaseRef = 'main' # choose the reviewed commit/ref
gh workflow run cd.yml --ref main -f ref=$releaseRef
```

## Migration Operations

Run the migrator locally against a dev DB:

```powershell
# Preview pending migrations
dotnet run --project tools/Planora.Migrator -- --all --list-pending

# Apply (uses ConnectionStrings__* from env / appsettings)
dotnet run --project tools/Planora.Migrator -- --all

# Apply for a single service with an explicit connection
dotnet run --project tools/Planora.Migrator `
  -- --service auth --connection-string "Host=..."
```

On Fly.io:

```powershell
flyctl machine run --rm `
  --app planora-migrator `
  --config deploy/fly/migrator.fly.toml `
  --dockerfile tools/Planora.Migrator/Dockerfile `
  -- --all
```

Exit codes: `0` success, `64` bad args, `70` one or more services failed.

For a schema change, check the [migration workflow](../.github/workflows/migrations.yml)
on the exact candidate revision. Verify that each expected SQL artifact is present
and matches its service and migration range. Generating SQL does not apply it.

## Broker Transition Checks

Before upgrading an existing broker, compare the effective bindings with
[the subscriptions registered at startup](architecture.md#asynchronous-rabbitmq).
Take a consistent [recovery checkpoint](backup-recovery.md) first. Record the
broker version, node identity, vhost, mounted storage, queue types, policies,
consumers and ready and unacknowledged message counts. Keep payloads private.

1. Reconcile all 14 logical subscriptions across Todo (3), Category (1),
   Collaboration (5) and Realtime (5). For each stable subscription ID, expect
   a durable quorum queue `planora.<id>.v1` on `planora-eventbus`, bound by
   event type. Its durable quorum dead-letter queue appends `.dlq` and binds
   to `planora-eventbus-dlx` by the full source queue name. Check support for
   the configured `at-least-once` dead-letter strategy and `reject-publish`
   overflow policy. Check capacity for retained messages.
2. Account for pre-existing queues separately. The old name
   `UserDeletedIntegrationEvent.UserDeletedEventConsumer` was shared across
   Todo, Category and Collaboration. One acknowledgement cannot establish
   all three cleanup effects. Realtime has its own user cleanup, and
   `realtime.subtask-deleted-cleanup` has no legacy counterpart.
3. Before any authorized transition, pause writers and consumers in the agreed
   window. Stop on a declaration conflict, unknown backlog, mismatched storage
   or missing subscriber. Preserve the existing queues. Do not purge them or
   broadcast old events to the normal exchange to repair a single consumer.
4. Rehearse on isolated storage with external delivery disabled. For every
   event and intended destination, reconcile the original event ID with the
   actual domain effect. Record confirmed, already applied, failed and unknown
   outcomes separately. Resolve unknown outcomes before retrying. Any replay
   needs a separately approved scope and proof of safe repeated handling.
5. Before resuming traffic, verify bindings, backlog, dead letters and a
   controlled end-to-end effect. Confirm one active outbox processor per
   owning database using the [outbox preflight](../tools/outbox/README.md)
   and live process inventory. On unexpected delivery, stop the transition,
   reconcile effects and use the agreed recovery plan. Restoring a volume
   cannot recall an external delivery.

## Observability Operations

Activating exporters is a single secret change per app — no code or
release cycle. See [`observability.md`](observability.md) for the OTLP
and Loki walkthroughs.

Verification:

```powershell
# List configured key names on a given app
flyctl secrets list --app planora-<name>

# Restart so the OTel resource picks up new endpoints
$flyApp = 'planora-auth' # choose the actual application
flyctl machine list --app $flyApp
# Restart a selected machine after an operator-authorized config change:
$machineId = 'replace-with-selected-machine-id'
flyctl machine restart $machineId --app $flyApp
```

Custom dashboards / alert rules are listed in
[`observability.md`](observability.md) "Suggested Alerts".

## Incident Pointers

| Incident | First document |
|---|---|
| startup failure | [`troubleshooting.md`](troubleshooting.md#startup-problems) |
| `/health/ready` is `503` but `/health/live` is `200` | [`troubleshooting.md`](troubleshooting.md#startup-problems) (intentional traffic hold during dependency warm-up) |
| auth/session failure | [`troubleshooting.md`](troubleshooting.md#authentication-problems) |
| config drift | [`configuration.md`](configuration.md) |
| production hardening | [`production.md`](production.md) |
| secret rotation | [`secrets-management.md`](secrets-management.md#rotation-guidance) |
| e2e failure | [`testing.md`](testing.md#playwright-e2e) |
| CD pipeline failure | [`.github/workflows/cd.yml`](../.github/workflows/cd.yml) inline error messages + [`deployment.md`](deployment.md) "CI/CD" |
| migration failure | exit code 70 from `Planora.Migrator`; the per-PR `.sql` artifact is the diff to inspect |
| outbox backpressure | `planora.outbox.message.age` p95 climbing; see SLO-04 in [`slo.md`](slo.md) |
| gRPC service-key mismatch | `planora.grpc.unauthenticated{reason="mismatch"}` is non-zero — credential drift; see [`secrets-management.md`](secrets-management.md) `GRPC_SERVICE_KEY` row |
| CSRF spike | `planora.csrf.rejections{reason="mismatch"}` sustained — stale frontend bundle, malicious site, or token-rotation race |
| Grafana Loki silent | `LOKI_URL` likely unset on the affected app; `flyctl secrets list --app planora-<name>` |

## Read also

- [`slo.md`](slo.md) — error-budget targets for the user-visible critical path
- [`caching.md`](caching.md) — what is cached and how it is invalidated
- [`INVARIANTS.md`](INVARIANTS.md) — closed-form rules every change must respect
