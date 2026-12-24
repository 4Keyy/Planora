# Fly.io Deployment Manifests

These are reviewable deployment templates and bootstrap scripts. They contain
no real secrets. The [deployment guide](../../docs/deployment.md) records
confirmed rollout blockers; a valid TOML file or green prerequisite checker
does not mean this checkout can be promoted successfully.

<!-- contents:start -->
## Contents

- [Layout](#layout)
- [Bootstrap scripts](#bootstrap-scripts)
- [Actual secret selection](#actual-secret-selection)
- [Delivery workflow and blockers](#delivery-workflow-and-blockers)
- [Persistent avatars](#persistent-avatars)
- [PostgreSQL and observability](#postgresql-and-observability)
- [Related references](#related-references)
<!-- contents:end -->

## Layout

| Manifest | App | Role |
|---|---|---|
| `gateway.fly.toml` | `planora-gateway` | Ocelot edge |
| `auth.fly.toml` | `planora-auth` | Identity, sessions, friendship, avatar serving |
| `category.fly.toml` | `planora-category` | Categories and category gRPC |
| `todo.fly.toml` | `planora-todo` | Tasks and Todo gRPC |
| `collaboration.fly.toml` | `planora-collaboration` | Comments/replies and timeline |
| `messaging.fly.toml` | `planora-messaging` | Direct messages |
| `realtime.fly.toml` | `planora-realtime` | SignalR and optional persistent notifications |
| `migrator.fly.toml` | `planora-migrator` | Implemented one-shot CLI; includes all referenced service projects and the required ASP.NET runtime |
| `outbox-worker.fly.toml.example` | `planora-outbox-worker` | Reserved until the project and Dockerfile exist |

The eight active files match `*.fly.toml`. This also keeps the reserved
example outside the CD validation loop. Both scripts load `FlyPlan.ps1`
and validate the complete set of filenames, app names and primary regions
before invoking the CLI. Keep the quoted fields on individual lines.

## Bootstrap scripts

Run the offline checks from the repository root with **PowerShell 7** and
**Python 3.11+**. They use an in-memory CLI substitute and the standard
library TOML parser. No account or private inputs are needed.

```powershell
pwsh -NoProfile -File deploy/fly/Fly.Tests.ps1
python -I -B deploy/fly/test_manifests.py
```

- `set-secrets.ps1 -DryRun -EnvFile <path>` validates all eight payloads
  locally and prints names only. The blank example intentionally fails
  validation. Missing, duplicate, malformed and unknown required input
  is rejected before the first stage. Use exact key spelling. Optional
  fields may be absent or blank. Omission does not clear a prior value.
- `set-secrets.ps1 -VerifyOnly` reads `flyctl secrets list --json` for
  each role without opening an input file. Missing required names and
  unavailable or malformed responses fail the check. It cannot validate
  values, conditional SMTP settings, activation or service health.
- Normal `set-secrets.ps1` reads `.env.fly` next to the script unless
  `-EnvFile` is supplied. Each successful `secrets set --stage` is counted
  separately. A failure stops the sequence and reports the app and counts.
  Inspect earlier stages and the failed app before retrying. There is no
  cross-app rollback or coordination with other writers. The CLI receives
  values in its process arguments. Use an isolated runner where other users
  cannot inspect process arguments and command tracing is disabled.
- `setup.ps1 -Org <slug>` can create resources. Creation requires absence
  from a successful JSON app inventory. A failed create triggers one fresh
  inventory and status check for a concurrent creator. Only a successful
  creation by this run triggers region assignment. `-PrimaryRegion` checks
  the manifests. For existing apps, resolve any missing or mismatched
  region manually before retrying. No existing app is moved.

The CLI contract assumes arrays of objects with `Name` for app and secret
lists. App status must expose `Name`, `PrimaryRegion` or `primary_region`
and, with `-Org`, `Organization` as a slug or object with `Slug`. Check
CLI compatibility separately. An unknown result stops setup.

## Actual secret selection

All six APIs require JWT (32+ characters), the gRPC service key (16+),
Redis and RabbitMQ host/user/password in this template. OTLP and Loki
are optional for APIs and Gateway. Auth SMTP modes require username and
password. Auth uses `Frontend__BaseUrl` for links. Gateway reads its CORS
origins separately.

| App | Additional keys selected by `set-secrets.ps1` |
|---|---|
| Auth | `ConnectionStrings__AuthDatabase`, email options, `Frontend__BaseUrl` |
| Category | `ConnectionStrings__CategoryDatabase` |
| Todo | `ConnectionStrings__TodoDatabase`, `GrpcServices__AuthApi`, `GrpcServices__CategoryApi` |
| Messaging | `ConnectionStrings__MessagingDatabase`, `GrpcServices__AuthApi` |
| Collaboration | `ConnectionStrings__CollaborationDatabase`, `GrpcServices__AuthApi`, `GrpcServices__TodoApi` |
| Realtime | Shared set, `ConnectionStrings__RealtimeDatabase`, `GrpcServices__TodoApi` |
| Gateway | JWT key and optional telemetry only |
| Migrator | Only Auth, Category, Todo, Messaging, Collaboration and Realtime database strings |

For durable notifications, both Realtime and the migrator require
`ConnectionStrings__RealtimeDatabase`. The Fly plan selects this durable
mode. Missing or blank Auth, Category and Todo gRPC overrides select the
consumer manifest's `https://<app>.internal:443` URL. These names are
optional in the CLI name check because the manifests supply them.
Check DNS, HTTP/2 listeners, TLS termination and routing separately.
The templates alone do not provide a working TLS endpoint on 443.

Use [Secrets management](../../docs/secrets-management.md) for the complete
runtime inventory and rotation impact. `Cors__AllowedOrigins__N`, effective
Kestrel endpoints and production gateway routes also need explicit planning;
the current staging script is not a universal configuration deployment tool.

## Delivery workflow and blockers

`.github/workflows/cd.yml` exists and triggers on `v*` tags or manual dispatch.
It validates manifests, invokes the migrator, requests blue/green service
deployments, deploys gateway after the service matrix, then probes gateway
health. No frontend deploy step exists.

Before activation, resolve:

- validate the reviewed Todo migration chain and build the migrator image on the target platform;
- local Ocelot targets selected by `ASPNETCORE_ENVIRONMENT=Production`;
- effective listener ports, HTTP/2 routes and the container user's ability to bind port 80;
- supply the selected database secrets and verify startup schema initialization;
- actual app exposure and Auth avatar volume/write-path alignment.

The seven HTTP manifests set the Kestrel HTTP endpoint, `ASPNETCORE_URLS`
and `internal_port` to port 80, matching each Dockerfile's aggregate
`/health` check. Fly keeps separate `/health/live` and `/health/ready`
probes. API predicates differ. Gateway handles the health segment before
Ocelot and reports process availability. The migrator has no HTTP probe.

The separate `scripts/Verify-Phase1-Prereqs.ps1` still checks the same
five names on every app, including the migrator. Use the role-specific
check above for this template. See [Production acceptance](../../docs/production.md).

## Persistent avatars

`auth.fly.toml` declares a `planora_auth_uploads` mount at `/data/uploads`
and `ASPNETCORE_WEBROOT=/data/uploads`. This is a persistence intention;
confirm the running host honors that webroot and the profile-picture writer
uses it. A mounted volume alone does not prove avatar durability.

```powershell
flyctl volumes create planora_auth_uploads --app planora-auth --region ams --size 3
```

The example is an operator provisioning command, not part of the bootstrap
script. Verify access permissions, machine-to-volume placement and behavior
after redeploy. Local filesystem volumes do not automatically replicate avatar
content between independently mounted replicas. No R2 upload implementation
is present in the audited checkout.

## PostgreSQL and observability

Compose configures `idle_in_transaction_session_timeout=30000` and per-service
connection pools of 10. A managed production provider needs equivalent tuning
and capacity planning applied through its own configuration; local Compose
does not configure that provider.

OTLP uses the exporter protocol configured by the .NET library defaults
(gRPC here); choose a compatible collector endpoint. Loki is optional.
[`observability.md`](../../docs/observability.md) explains configuration
precedence, emitted instruments and collector-dependent query examples.
`gateway.fly.toml` declares a reserved `/metrics` scrape path, but no
Prometheus scrape endpoint is registered in gateway startup.

## Related references

- [Deployment](../../docs/deployment.md)
- [Production baseline](../../docs/production.md)
- [Operations](../../docs/OPERATIONS.md)
- [known limitations](../../docs/known-limitations.md)
