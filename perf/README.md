# Performance Scenarios

Three k6 scenarios measure login and authenticated Todo list reads.
Their thresholds are absolute gates defined in the scripts. The repository
has no committed numerical baseline or automated `+20%` regression comparison;
`perf/baselines/local.md` does not exist in the audited checkout.

## Workloads and thresholds

| Scenario | Profile | Script-enforced thresholds |
|---|---|---|
| `ordinary.js` | One reader, 65 iterations, 1 s between reads, 2 min deadline | Exactly 65 reads, all checks pass, Todo p95 < 400 ms and p99 < 800 ms, HTTP failures < 1% |
| `login.js` | 1 VU for 10 s; ramp to 5 over 20 s; 10 VUs for 30 s | Login steady p95 < 800 ms, p99 < 1500 ms; CSRF p95 < 200 ms; HTTP failures < 1% |
| `todo-list.js` | 1 VU for 10 s, then 10 VUs for 30 s | Todo steady p95 < 400 ms, p99 < 800 ms; HTTP failures < 1% |

`lib/api.js` bootstraps CSRF and registration/login. The login scenario uses
one account for all VUs. Todo setup registers one reader and does not seed
tasks, categories, friends or shares: the default workload measures an empty
list, not a populated collaboration workload. k6 helpers make real writes;
run them in an isolated disposable environment.

## Local invocation

Use k6 2.4.0 and a disposable gateway with a healthy backend and schema. Set up
the stack following [Deployment](../docs/deployment.md#local-startup).
Verify [schema initialization](../docs/database.md#startup-and-schema-initialization)
and use fresh disposable stores for each run.

For a disposable loopback HTTP stack, include
[`docker-compose.http.yml`](docker-compose.http.yml) alongside the root
Compose file. It allows Auth to issue the CSRF cookie over local HTTP.
Never use this overlay on a public listener or for a deployment. Confirm
that ports and container names belong to the test stack before starting it.

Run `ordinary.js` first to check an ordinary session across a full minute.
The other scripts intentionally share a single quota. Use fresh environments
for each independent measurement. A 429 stops the run with a nonzero exit
and reports a numeric `Retry-After` if present. Exclude interrupted runs from
latency comparisons.

```powershell
k6 run --no-usage-report -e API_BASE_URL=http://127.0.0.1:5132 perf/k6/scenarios/ordinary.js
k6 run --no-usage-report -e API_BASE_URL=http://127.0.0.1:5132 perf/k6/scenarios/login.js
k6 run --no-usage-report -e API_BASE_URL=http://127.0.0.1:5132 perf/k6/scenarios/todo-list.js
```

For a local contract check without a Planora instance, run
`node --test perf/k6/contract.test.mjs` with k6 on PATH or set `K6_BIN`
to its executable. The fixture binds to a free loopback port and checks
registration, the CSRF cookie, token transfer, quota rejection and
malformed responses. It uses two iterations per case.

For reproducible comparison, record commit, k6 version, hardware, pool limits,
rate-limit settings, data cardinality, warm-up state and elapsed time. Create
an output directory before exporting results:

```powershell
New-Item -ItemType Directory -Force perf/results | Out-Null
k6 run -e API_BASE_URL=http://127.0.0.1:5132 `
  --summary-export=perf/results/todo-list-summary.json `
  --out json=perf/results/todo-list.json perf/k6/scenarios/todo-list.js
```

Generated performance results are not currently ignored by a dedicated
`perf/results/` rule; inspect Git status and keep local runs out of commits.

## Interpretation and known limitations

- Gateway permits 250 requests/minute per authenticated user (`u:<sub>`) or
  anonymous IP (`ip:<address>`), chained with 60/minute/IP on `/auth/api/v1/auth/*`
  except `OPTIONS`; both are one-minute fixed windows. Its counters also cover
  CSRF fetches. Services authenticate before limiting too, with independent
  250/minute global budgets per partition and named policies: `auth` 20/minute,
  `login` 10/minute, `register` 6/minute, `data` 125/minute, `avatar-upload` 10/hour,
  and `client-errors` 50/minute. Redis keys include the lower-case service scope,
  so replicas share a budget but different services do not; in-memory counters
  (including the gateway's) are process-local. A VU pool reusing one JWT still
  shares that user's budget. These scenarios can hit `429` before measuring
  sustainable handler throughput. Record the rate-limit configuration and the
  returned `Retry-After` (remaining-window seconds from lease metadata, fallback 60)
  instead of attributing all failures to server performance.
- Repeated login also grows session/token history for the same account.
- The Todo setup transfers only the two token strings to each virtual user.
  The registration and login requests use the local k6 cookie jar.
- The scripts use the built-in `crypto.randomUUID()` and no remote imports.
  Login errors retain the iteration delay. A broken token or CSRF contract
  terminates the run without including private response data in the error.
- Absolute k6 thresholds can match SLO targets, but they do not implement the
  rolling-window/error-budget policy in [SLOs](../docs/slo.md).

## CI

[`perf-smoke.yml`](../.github/workflows/perf-smoke.yml) runs only on manual
dispatch with `login`, `todo-list`, or `all`. It creates temporary secrets,
starts Compose, polls selected health endpoints, installs k6, runs the selected
scripts and uploads summary/raw JSON for 30 days. A failed script threshold
fails that run. It does not seed representative data, compare a historical
baseline, prove startup correctness, or gate every pull request.
