# Outbox topology snapshot preflight

The current outbox processor requires one active processor per service database.
This local validator checks a sanitized inventory and a proposed rollout.
It reads only the supplied file. Operators must verify runtime ownership
in the target environment before releasing a change.

```powershell
node tools/outbox/validate-topology.mjs path/to/sanitized-inventory.json
node --test tools/outbox/validate-topology.test.mjs
```

Exit `0` means `PASS_SNAPSHOT_PRECONDITION`; exit `1` means `BLOCKED`.
Every report includes `runtimeExclusivityVerified: false` and
`releaseGate: "T14_PENDING"`. A successful result never authorizes deployment.
Diagnostics do not echo supplied identifiers, values or file paths.

## Input contract

Supply a complete, regular JSON file of at most 64 KiB. The validator checks and
reads the same open file, rejecting a shorter or longer read. Finish writing
the inventory first, since an in-place edit may preserve its size.

The inventory must contain exactly these fields:

```json
{
  "schemaVersion": 1,
  "observedAt": "2026-11-02T09:00:00.000Z",
  "source": "docker-inspect",
  "scopeId": "disposable-test-stack",
  "inventoryComplete": true,
  "services": [
    { "name": "auth", "databaseId": "auth-database", "instances": [{ "runtimeId": "auth-instance", "state": "running" }] },
    { "name": "todo", "databaseId": "todo-database", "instances": [{ "runtimeId": "todo-instance", "state": "running" }] },
    { "name": "category", "databaseId": "category-database", "instances": [{ "runtimeId": "category-instance", "state": "running" }] },
    { "name": "messaging", "databaseId": "messaging-database", "instances": [{ "runtimeId": "messaging-instance", "state": "running" }] },
    { "name": "collaboration", "databaseId": "collaboration-database", "instances": [{ "runtimeId": "collaboration-instance", "state": "running" }] }
  ],
  "rollout": {
    "strategy": "stop-before-start",
    "autoscaling": false,
    "automaticStart": false
  }
}
```

The example is synthetic and deliberately becomes stale. Do not refresh its
timestamp and pass it off as observed evidence.

- `observedAt` is a canonical UTC timestamp with millisecond precision, no more
  than five minutes old and never in the future.
- `source` is `docker-inspect` or `fly-machines-list`. The collector must inventory
  the entire relevant scope, including all replicas, old revisions, worker
  processes and stopped or transitioning instances. Merely listing the expected
  containers does not establish completeness.
- `scopeId`, `databaseId` and `runtimeId` are lowercase opaque identifiers using
  letters, digits, dots, underscores and hyphens, with a maximum of 128 characters.
  Use immutable runtime IDs, not display names or replica-count hints.
- `databaseId` identifies the actual outbox database, not a service name or
  connection endpoint. The collector must resolve aliases to the same stable
  identity across all five owners. Use a sanitized mapping or fingerprint; never
  include connection strings, credentials, environment dumps or user data.
- All five current processor owners must appear exactly once. Realtime currently
  has an outbox repository but no hosted processor. Any future processor owner
  requires an explicit schema/validator update and review.
- Every owner must have exactly one observed instance in state `running`.
  Empty inventories, stopped/transitional states and shared database identities
  are blocked. Do not omit additional instances to make the check pass.
- `rollout` describes a reviewed stop-before-start sequence that waits for the
  previous processor to exit. Overlapping strategies, autoscaling and automatic
  starts are rejected. All nested fields are required; unknown fields fail.

## Verifying the deployment

The validator verifies the shape and consistency of a supplied snapshot. It
cannot authenticate the collector, discover omitted processes, verify aliases,
prove that the declared rollout is actually followed, or prevent topology changes
after collection. `inventoryComplete: true` is a collector attestation that needs
independent evidence; it is not a discovery mechanism.

Collect instance IDs and database mappings from the deployment platform.
Match them to the reviewed revision. Verify that the previous processor has
stopped before starting its replacement, then collect a new inventory.
The CD `bluegreen` strategy can overlap instances. Fly minimum-machine settings
do not cap their number. Check [broker delivery](../../docs/OPERATIONS.md#broker-transition-checks)
separately.

Even with one active processor, a crash between publication and recording
success can cause redelivery. Consumers must handle repeated events safely.
