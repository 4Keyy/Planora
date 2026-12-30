# Testing

Choose a check by the claim you need to verify. Run commands from the repository
root in a development checkout with no shared services or credentials.

| Question | Start here | What still needs a separate check |
|---|---|---|
| Can we trust the browser report? | Node checks below | Whether the browser exercised the intended cases |
| Does the client preserve the viewer's task order? | [Client test](frontend/src/test/utils/active-list-order.contract.test.ts) and [shared fixture](tests/fixtures/active-list-order.json) | [PostgreSQL paging and time zones](docs/testing.md#retention-policies-on-a-real-postgresql) |
| Does a deleted category stay deleted after a retry? | [PostgreSQL rollback and outbox tests](docs/testing.md#category-deletion-on-postgresql) | Event delivery to another service |
| Does a shared task respect the viewer's permissions? | [Gateway and browser tests](frontend/e2e/README.md) | [Access checks by endpoint](docs/security-idor-coverage.md) |
| How long does an authenticated list read take? | [Single-reader workload](perf/README.md#workloads-and-thresholds) | A representative dataset and concurrency profile |

With Node.js 22, check the report parser and redaction rules without a browser,
application server, database or broker. The summary tests create synthetic
reports in the system temporary directory and remove their own fixtures.

```powershell
node --test frontend/e2e/report-summary.test.cjs frontend/e2e/report-redaction.test.cjs
```

<!-- contents:start -->
## Contents

- [Backend](#backend)
- [Frontend](#frontend)
- [E2E](#e2e)
- [Load / Performance (k6)](#load--performance-k6)
- [CI](#ci)
<!-- contents:end -->

## Backend

Use [disposable stores](docs/testing.md#backend-commands). Verify the target
behind `PLANORA_TEST_POSTGRES` and `PLANORA_TEST_RABBIT_FIXTURE` first.
Some tests create and drop databases. When PostgreSQL is unspecified, the
ordering fixture can start a container through Testcontainers.

```powershell
dotnet restore Planora.sln
dotnet build Planora.sln
dotnet test Planora.sln --collect:"XPlat Code Coverage" --settings coverage.runsettings
```

Read the summaries for both `Planora.UnitTests` and `Planora.ErrorHandlingTests`.
The latter uses a test host with in-memory persistence. Inspect skipped provider
tests separately. The two RabbitMQ restart cases require [separate runs around
a broker restart](docs/testing.md#ci-checks).

## Frontend

Use an idle checkout. `npm ci` replaces installed packages and the production
build writes generated files. For an edit, run the focused Vitest selection
first. For the full suite, `test:coverage` already runs Vitest.

```powershell
npm --prefix frontend ci
npm --prefix frontend run lint
npm --prefix frontend run type-check
npm --prefix frontend run test:coverage
npm --prefix frontend run build
```

[Vitest](frontend/vitest.config.ts) applies thresholds to the whole frontend
and to specific file groups. A green run means the configured floors were met.
Coverage can decline above a floor. See [coverage configuration](docs/testing.md#coverage-configuration)
for the scope of each check.

## E2E

Playwright writes data. First prepare the [disposable E2E stack](frontend/e2e/README.md)
with the HTTP/SMTP overlay, Mailpit, Chromium and a built, running Next.js
frontend. Run this from the prepared checkout's root in the test terminal.

```powershell
npm --prefix frontend run e2e
```

The `api` project uses gateway HTTP and Chromium for avatar decoding.
The `ui` project uses Chromium. Playwright starts neither server. A failed
frontend request or final non-2xx response fails the reachability check.
Inspect local skips separately. CI rejects skips and incomplete reports.

E2E config:

- `frontend/playwright.config.ts`
- `frontend/e2e/*.api.spec.ts` and `frontend/e2e/ui/*.ui.spec.ts`
- `.github/workflows/e2e.yml`

## Load / Performance (k6)

Use [the k6 guide](perf/README.md#local-invocation) for fresh disposable stores,
loopback HTTP with `perf/docker-compose.http.yml`, and independent measurements.
Start with `ordinary.js`. The manual `perf-smoke.yml` workflow runs `login.js`
and `todo-list.js`.

## CI

Check the commit SHA, trigger and job summaries before reusing a result.

| Workflow | How to read the result |
|---|---|
| [CI](.github/workflows/ci.yml) | Documentation, backend and frontend have separate jobs. The bundle budget is advisory. |
| [E2E](.github/workflows/e2e.yml) | Path filters apply. Check [all six shards and retries](frontend/e2e/README.md#ci). |
| [Security](.github/workflows/security.yml) | Review [blocking and advisory checks](docs/testing.md#security-checks) separately. |
| [Migrations](.github/workflows/migrations.yml) and [OpenAPI](.github/workflows/openapi.yml) | Relevant pull requests and manual runs generate review artifacts. Validate service startup and data migration separately. |
| [Perf Smoke](.github/workflows/perf-smoke.yml) | Manual dispatch only. A successful CI push carries no load-test result. |

See the [full testing guide](docs/testing.md) for setup, manual QA and test design.
