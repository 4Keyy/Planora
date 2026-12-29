# Contributing

> **License notice — read this first.** See the [Planora Source-Available License (Study-Only)](LICENSE). Section 2(d) covers submissions to the upstream repository and the rights granted to the copyright holder. Section 2 is subject to Section 3. Check 3(b), 3(c) and 3(e) before choosing how to share a change. The contribution clause does not itself authorize a public fork or redistribution. For uses outside Section 2, see Section 5.

Thanks for improving Planora. This repository has several service boundaries, so changes should be small, traceable, and documented.

<!-- contents:start -->
## Contents

- [Before You Change Code](#before-you-change-code)
- [Local Setup](#local-setup)
- [Required Checks](#required-checks)
- [Change Guidelines](#change-guidelines)
- [Pull Request Checklist](#pull-request-checklist)
- [Security Reports](#security-reports)
- [Documentation Index](#documentation-index)
<!-- contents:end -->

## Before You Change Code

1. Read only the raw files needed for the change.
2. Check the relevant docs:
   - [`docs/INVARIANTS.md`](docs/INVARIANTS.md) — closed-form architectural invariants; a PR that breaks one of these is rejected on sight.
   - [`docs/architecture.md`](docs/architecture.md)
   - [`docs/codebase-map.md`](docs/codebase-map.md)
   - [`docs/development.md`](docs/development.md)
   - [`docs/testing.md`](docs/testing.md)
3. Code style is governed by [`.editorconfig`](.editorconfig) (charset, EOL, indentation, security-relevant analyzer severities). Your editor should pick it up automatically; the backend build also runs under `-warnaserror` via [`Directory.Build.props`](Directory.Build.props).

## Local Setup

From the repository root, create a local file only on first setup:

```powershell
[System.IO.File]::Copy("$PWD/.env.example", "$PWD/.env", $false)
```

This first-time copy fails if the destination exists. If you already have a
local file, skip the copy and compare key names with the template. Preserve
intentional retention settings. Fill in the required values privately and
check the cleanup mode and [storage selection](docs/deployment.md#local-startup)
before starting either launcher.

For local services:

```powershell
.\Start-Planora-Local.ps1
```

Docker backend mode:

```powershell
.\Start-Planora-Docker.ps1
```

### Optional — Install pre-commit hooks

A per-clone opt-in hook runs frontend ESLint and backend `dotnet format` checks when the relevant tools are available:

```bash
./scripts/install-hooks.sh
```

Run the installer from the same checkout. It requires an executable
`.githooks/pre-commit` and leaves an existing hooks path in place. If the path
is different, review `git config --show-origin --get-all core.hooksPath`
before deciding how to combine the hooks. The installer writes only to local
Git configuration. To undo an installation it made, run
`git config --local --unset core.hooksPath`.

Repository build, test and documentation requirements still apply. Frontend
lint targets the staged paths. A backend change triggers `dotnet format` over the
whole solution. Missing tool executables print a skip message. Check the output
to confirm which checks actually ran.

## Required Checks

Run the blocks relevant to your change as PowerShell scripts. Stop at the
first failure. Run the remaining checks after addressing it.

```powershell
dotnet build Planora.sln
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Backend build failed' }
dotnet test Planora.sln --settings coverage.runsettings
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Backend tests failed' }
npm --prefix frontend run lint
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Frontend lint failed' }
npm --prefix frontend run type-check
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Frontend type check failed' }
npm --prefix frontend run test:coverage
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Frontend coverage failed' }
```

For frontend production-impacting changes, also run:

```powershell
npm --prefix frontend run build
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Frontend build failed' }
```

For auth/todos/sharing/hidden-flow changes, prepare the [disposable E2E stack](frontend/e2e/README.md)
with fresh fixtures, the HTTP/SMTP overlay, Mailpit, Chromium and a running
production frontend build. These tests write data. Run in the prepared test terminal.

```powershell
npm --prefix frontend run e2e
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'End-to-end tests failed' }
```

For documentation changes, CI checks all Git-listed Markdown with markdownlint and parsed local links/anchors. Run local equivalents if the tools are installed:

```powershell
Push-Location tools/docs -ErrorAction Stop
try {
    npm ci --ignore-scripts
    if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Documentation dependency installation failed' }
    npm test
    if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Documentation tests failed' }
    npm run check
    if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Documentation checks failed' }
} finally {
    Pop-Location
}
```

## Change Guidelines

- Keep service ownership intact. Do not query another service's database directly.
- Use existing CQRS/MediatR, FluentValidation, Result, repository, and DTO patterns.
- Add tests for behavior, not just implementation details.
- Update docs when changing routes, config, DB schema, security behavior, launch scripts, tests, or UI workflows.
- Update production and secret-management docs when changing deployment assumptions or secret names.
- Separate implemented behavior, target policy, historical decisions and unverified operations. The [known limitations](docs/known-limitations.md) lists known implementation gaps; citing an invariant does not demonstrate compliance.
- Do not commit `.env`, secrets, logs, build outputs, coverage outputs, `.next`, `bin`, `obj`, or `node_modules`.

## Pull Request Checklist

- [ ] Change is scoped to one clear behavior or documentation area.
- [ ] No invariant in [`docs/INVARIANTS.md`](docs/INVARIANTS.md) is violated; if a rule needs to change, the rule and the code change ship in the same PR.
- [ ] Backend build/tests pass if backend changed (`dotnet build -warnaserror` is clean).
- [ ] Frontend lint/type-check/tests pass if frontend changed.
- [ ] Playwright e2e passes if auth/todos/sharing/hidden behavior changed.
- [ ] If the change touches an entity, EF configuration, DbContext, persistence layer, the migrator, or `Directory.Packages.props`, the `migrations` workflow attached the per-service idempotent SQL artifact and the diff was reviewed.
- [ ] Markdown docs checks pass if docs changed.
- [ ] API docs updated for route/DTO/status changes.
- [ ] Database docs updated for EF/schema changes.
- [ ] Security docs updated for auth/session/CSRF/JWT/CORS changes.
- [ ] Observability surface (custom counters, new ActivitySources, new Meters) added to `PlanoraMetrics` if cross-cutting; otherwise documented in the service-local module — cardinality budget audited.
- [ ] Production/secret/Fly.io docs updated for deployment or secret changes.
- [ ] No secrets or generated artifacts are included.

## Security Reports

Do not file public issues for exploitable vulnerabilities. Use the process in [`SECURITY.md`](SECURITY.md).

## Documentation Index

Use [`docs/index.md`](docs/index.md) as the documentation map.
