# Performance Scenarios

Use these k6 scenarios to check a single reader, login under load or list
reads with a shared quota. Each script applies absolute thresholds. To
measure a change, run the baseline and candidate under comparable conditions.
There is no automated comparison against a previous release.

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

If you need to retain measurements, export to a new private location outside
the checkout. Run this **instead of** the list command above on a fresh
fixture. The example uses two unique files in the user's temporary directory.
Keep the raw series private and remove it when review is complete.

```powershell
$series = Join-Path ([IO.Path]::GetTempPath()) ("todo-list-" + [guid]::NewGuid().ToString('N'))
k6 run --no-usage-report -e API_BASE_URL=http://127.0.0.1:5132 `
  --summary-export="${series}-summary.json" `
  --out "json=${series}.json" perf/k6/scenarios/todo-list.js
if ($LASTEXITCODE) { throw 'Inspect the failed run before using its measurements' }
```

Record both commit SHAs, k6 version, hardware, pool limits, rate limits,
dataset size, warm-up state and elapsed time. Match the scenario, request
tag and phase before comparing. For each run, report the sample count,
failed requests and interrupted iterations alongside the median, p95 and
p99 in milliseconds. Use the same percentile method for both runs.
Compute each percentile over the underlying samples instead of averaging
percentiles from separate runs. Treat a short series such as 65 reads as
a smoke check. A few slow responses can dominate its upper percentiles.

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
fails that run. Inspect the completed steps for the selected scenario.
`all` runs login first and reuses the same stack for list reads. A failed
login step can leave the list scenario unexecuted.

The workflow uses the root Compose file over HTTP without the local cookie
overlay above. Verify CSRF bootstrap and registration before interpreting
latency. The workflow installs k6 from the package repository without a
version pin. Check the actual version before comparing it with a local run.
This job does not run `ordinary.js` or seed a populated collaboration workload.
