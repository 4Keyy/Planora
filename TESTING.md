# Testing

This root file is the short test summary. The full guide is [`docs/testing.md`](docs/testing.md).

<!-- contents:start -->
## Contents

- [Backend](#backend)
- [Frontend](#frontend)
- [E2E](#e2e)
- [Load / Performance (k6)](#load--performance-k6)
- [CI](#ci)
<!-- contents:end -->

## Backend

Use disposable test stores. Check `PLANORA_TEST_POSTGRES` and any broker
fixture settings before running tests. Some suites may start Docker containers.

```powershell
dotnet restore Planora.sln
dotnet build Planora.sln
dotnet test Planora.sln --collect:"XPlat Code Coverage" --settings coverage.runsettings
```

Test projects:

- `tests/Planora.UnitTests`
- `tests/Planora.ErrorHandlingTests`

Current Todo handler coverage includes public friend tasks without direct share rows, viewer preferences, and limited non-owner status updates.

Coverage settings:

- `coverage.runsettings`

## Frontend

```powershell
Push-Location frontend
npm ci
Pop-Location
npm --prefix frontend run lint
npm --prefix frontend run type-check
npm --prefix frontend run test
npm --prefix frontend run test:coverage
npm --prefix frontend run build
```

Frontend test config:

- `frontend/vitest.config.ts`
- `frontend/src/test`

Current frontend coverage includes authenticated navbar menu interactions, Todo author-name enrichment for public friend tasks, hidden-card category blur, urgency border styling, and all-friends sharing inside `Share With`.

The V8 gates are ≥85% statements, branches, functions and lines outside the route
pages and the task editor. Those are in the report too and are held at their measured
level per directory, so their coverage can only rise (`docs/testing.md`, Coverage
Configuration).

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

`.github/workflows/ci.yml` runs Markdown lint/link checks, PowerShell launcher and
publish configuration tests, Python checks, backend restore/build/test and
frontend lint/type-check/test/build. Broker restart coverage requires separate
seed and verification results on either side of the restart.

`.github/workflows/e2e.yml` starts Docker and a production Next.js frontend and
runs both Playwright projects across six shards with one worker per shard.

`.github/workflows/security.yml` runs Gitleaks (with Planora-specific rules in `.gitleaks.toml`), CodeQL SAST, Trivy IaC scanning, NuGet vulnerability checks, npm audit, and a CycloneDX SBOM artifact job.

`.github/workflows/migrations.yml` attaches idempotent SQL artifacts for all six
DB-owning services after restore/Release build with EF CLI 10.0.8.
`.github/workflows/openapi.yml` generates six configured
service contracts, including Collaboration's HTTP API. Metadata extraction is
separate from validating startup or applying the generated migration scripts.

`.github/workflows/perf-smoke.yml` runs the k6 scenarios on demand against the full Docker stack.

See [`docs/testing.md`](docs/testing.md) for coverage details, manual QA, and recommended tests for new changes.
