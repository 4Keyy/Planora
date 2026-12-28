# Development Guide

This guide is for contributors working inside the Planora codebase.

> **Read [`INVARIANTS.md`](INVARIANTS.md) before opening a PR.** It records the closed-form architectural rules every reviewer enforces (service ownership, gRPC trust, outbox/inbox correctness, auth storage, observability conventions, migration governance). Code style itself is governed by [`.editorconfig`](../.editorconfig); the build runs under `-warnaserror` via [`Directory.Build.props`](../Directory.Build.props).

<!-- contents:start -->
## Contents

- [Local Workflow](#local-workflow)
- [Backend Patterns](#backend-patterns)
- [Adding A Backend Endpoint](#adding-a-backend-endpoint)
- [Adding A Todo Feature](#adding-a-todo-feature)
- [Adding A Frontend Feature](#adding-a-frontend-feature)
- [Adding A UI Primitive](#adding-a-ui-primitive)
- [Database Changes](#database-changes)
- [gRPC Contract Changes](#grpc-contract-changes)
- [Coding Conventions Confirmed By Repo](#coding-conventions-confirmed-by-repo)
- [Documentation Rules](#documentation-rules)
- [Repository Hygiene](#repository-hygiene)
- [Pull Request Checklist](#pull-request-checklist)
<!-- contents:end -->

## Local Workflow

Recommended loop:

```powershell
.\Start-Planora-Local.ps1
```

The local launcher requires `POSTGRES_PASSWORD` for Docker Compose. Keep
the existing password for an existing volume. Replacing an environment
variable does not change the password stored in PostgreSQL.

The launcher fills missing service targets with local connections on
port 5433. An explicit `ConnectionStrings__<Service>Database` with a
loopback host and a database name keeps its own port and credentials.
An exact Compose host of `postgres` with the default port maps to
`localhost` on port 5433. The local launcher rejects nonlocal servers,
ambiguous aliases and invalid ports before stopping existing jobs.
Check what the selected local port serves before running the launcher,
especially with a tunnel. These checks do not verify credentials,
database contents or connectivity.
Test launcher connection handling without starting any services with
`pwsh -NoProfile -File tests/LocalPostgresEnvironment.Tests.ps1`.

For standalone API runs and EF commands, supply the relevant
`ConnectionStrings__<Service>Database` through process configuration.
Service names are Auth, Category, Todo, Collaboration, Messaging and Realtime.
The repository supplies no PostgreSQL target in application or launch settings.
A missing or blank target stops registration for the five required stores.
Realtime's optional runtime mode has no durable notification log. Set its
target for normal use. All six EF factories require a target. Messaging still
supports an explicitly configured legacy `DefaultConnection` at design time
when its named key is absent.

For frontend-only work:

```powershell
Push-Location frontend
npm ci
Pop-Location
npm --prefix frontend run dev
npm --prefix frontend run lint
npm --prefix frontend run type-check
npm --prefix frontend run test
```

For backend-only work:

```powershell
dotnet restore Planora.sln
dotnet build Planora.sln
dotnet test Planora.sln --settings coverage.runsettings
```

For e2e changes:

Follow the [isolated E2E setup guide](../frontend/e2e/README.md) to start a fresh
HTTP/SMTP stack and production frontend with disposable fixture credentials.
Do not reuse a user's environment file or running stack. Fixed container names
and ports require a dedicated machine/runner or coordinated owner-provided overrides.

For migration-touching changes:

```powershell
# Preview pending migrations without applying them
dotnet run --project tools/Planora.Migrator -- --all --list-pending

# Apply, after setting ConnectionStrings__*Database env vars
dotnet run --project tools/Planora.Migrator -- --all
```

For performance regression sniffing:

```powershell
docker compose --env-file .env up -d --build
k6 run perf/k6/scenarios/todo-list.js -e API_BASE_URL=http://127.0.0.1:5132
```

For documentation-only changes:

```powershell
Push-Location tools/docs
npm ci --ignore-scripts
npm test
npm run check
Pop-Location
```

## Backend Patterns

Most backend features follow:

```text
Controller -> MediatR command/query -> handler -> repository/service/gRPC -> Result/DTO
```

Common locations:

| Concern | Where |
|---|---|
| request/response DTOs | `*.Application/DTOs` or feature folders |
| validation | `*.Application/Features/**/Validators` |
| domain invariants | `*.Domain` |
| persistence | `*.Infrastructure/Persistence` |
| service startup | service `Program.cs` |
| cross-service gRPC | `GrpcContracts/Protos`, service gRPC clients/services |
| shared middleware | `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Middleware` |

## Adding A Backend Endpoint

1. Add command/query and handler in the service `Application` project.
2. Add FluentValidation validator if input is user-controlled.
3. Add/update DTOs and AutoMapper profile if needed.
4. Add repository/domain methods only inside the owning service.
5. Add controller action in the service API project.
6. Add gateway route if the endpoint is browser-facing.
7. Add/update tests.
8. Update `docs/API.md`, `docs/features.md`, and related docs.

Do not let one service query another service's database directly. Use gRPC for synchronous checks or RabbitMQ integration events for async propagation.

## Adding A Todo Feature

Start from:

- `Services/TodoApi/Planora.Todo.Api/Controllers/TodosController.cs`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos`
- `Services/TodoApi/Planora.Todo.Domain/Entities/TodoItem.cs`
- `Services/TodoApi/Planora.Todo.Infrastructure/Persistence/TodoDbContext.cs`

If the feature changes sharing or hidden behavior, also inspect:

- `TodoViewerStateResolver.cs`
- `HiddenTodoDtoFactory.cs`
- `UserTodoViewPreference.cs`
- `docs/DECISIONS/0004-viewer-specific-todo-visibility.md`

## Adding A Frontend Feature

1. Add or update route under `frontend/src/app`.
2. Keep API calls in `frontend/src/lib` or a dedicated hook.
3. Use existing DTO/type helpers under `frontend/src/types`.
4. Use existing UI components under `frontend/src/components`. If the screen needs something
   general that does not exist yet, build it as a primitive — see
   [Adding A UI Primitive](#adding-a-ui-primitive) — rather than a one-off inside the feature.
5. Add tests in `frontend/src/test`.
6. Run lint, type-check, and tests.

Important frontend files:

- `frontend/src/lib/api.ts` - main authenticated API client and refresh retry logic.
- `frontend/src/lib/auth-public.ts` - auth calls that must avoid interceptor recursion.
- `frontend/src/lib/csrf.ts` - CSRF token handling.
- `frontend/src/store/auth.ts` - token/user/session state.
- `frontend/src/types/todo.ts` - todo status/priority type conversions.

### Bundle-size discipline

Pages that ship heavy components only reached after user interaction
(modals, drawers, infrequent panels) lazy-load them via `next/dynamic`.
The currently lazy-loaded surfaces are:

| Component | Loaded on | Loaded from |
|---|---|---|
| `EditTodoModal` | first click of an edit affordance | `tasks/page.tsx`, `dashboard/page.tsx`, `tasks/completed/page.tsx` |
| `CreateTodoPanel` | first time the create panel opens | `tasks/page.tsx`, `dashboard/page.tsx` |
| `ColorBends` (WebGL background) | hydration of `ColorBendsLayer`, via React `lazy` rather than `next/dynamic` — it is already inside a client component that decides at runtime whether the shader runs at all | `components/backgrounds/color-bends-layer.tsx`, mounted from `app/layout.tsx` |

When adding a new heavy component (rule of thumb: > 10 kB gzipped, or
pulls in framer-motion or three.js), prefer:

```tsx
const HeavyModal = dynamic(
  () => import("@/components/.../heavy-modal").then((m) => ({ default: m.HeavyModal })),
  { ssr: false },
)
```

`ssr: false` is appropriate when the component is rendered in a
`"use client"` page and never needs SSR-pre-rendered markup. Measure first-open latency and provide an appropriate loading state; an enter animation does not guarantee that chunk loading is invisible.

### API origin preconnect

`frontend/src/app/layout.tsx` emits `<link rel="preconnect">` and
`<link rel="dns-prefetch">` for the API gateway origin (read from
`NEXT_PUBLIC_API_URL` at build time). This opens the TCP + TLS
connection in parallel with the page render so the first auth call
can reduce connection setup time; no fixed latency saving has been measured in this audit. If the URL is
malformed the tag is omitted; the hint is a hint, never a hard
dependency.

### Avatar `priority` for LCP-critical surfaces

The `Avatar` component (`frontend/src/components/ui/avatar.tsx`) wraps
`next/image`, which is lazy by default. Most avatars (lists, friend
multi-select, comment authors) want to stay lazy and out of the LCP
budget. The one exception is the navbar's current-user avatar — it
sits above the fold on every authenticated page and is an LCP
candidate. It appears twice in `components/layout/navbar.tsx` — once in
the desktop bar (`hidden sm:block`) and once in the mobile menu trigger
(`sm:hidden`) — and both carry `priority`. Only one is ever visible, and
both point at the same `src`, so the two tags resolve to one request.
Pass `priority` there:

```tsx
<Avatar
  src={user?.profilePictureUrl}
  firstName={user?.firstName}
  lastName={user?.lastName}
  email={user?.email}
  size={32}
  priority   // ← only the navbar avatar
/>
```

Set `priority` **only** for above-the-fold avatars on critical pages.
Setting it elsewhere wastes network on images the user never sees,
and Next.js will warn in dev when more than one `priority` image is
visible at once.

## Adding A UI Primitive

A primitive is a component in `frontend/src/components/ui/` — `Button`, `Field`, `Overlay`,
`StatusPanel`, `NumberRoll`, `RedactionBadge` and the rest. It is held to a higher bar than a
feature component, because everything else is assembled out of it: a defect in a primitive is a
defect on every screen at once.

1. **One file in `frontend/src/components/ui/`**, kebab-case, exporting the component and its
   props interface. Feature components live in `components/todos/`, `components/notifications/`,
   `components/layout/`; nothing belongs in `ui/` unless a second, unrelated surface could use it.
2. **It must not import a domain type.** Nothing in `components/ui/` knows what a task is — a
   primitive that imports `Todo` has stopped being a primitive and has become a feature component
   in the wrong folder. No file in that folder imports from `@/types` today. This one is held by
   review, not by a scanner, so it is the one to check by eye.
3. **Colour, size, weight, focus and priority follow the five rules** in
   [`design-system.md`](design-system.md) § 1 — each is enforced by a named test in
   `frontend/src/test/quality/design-tokens.contract.test.ts`, which runs as part of
   `npm run test`. The same file rejects a `z-index` of 10 or more that is not on the layer
   scale; single digits are local stacking and are fine.
4. **Take the token, do not invent one.** If no existing token expresses what the component
   needs, follow [`design-system.md`](design-system.md) § 18 "Extending the system": the new
   value goes into `lib/design-tokens.ts`, never straight into `tailwind.config.ts`, and a new
   colour is committed with its measured contrast figure.
5. **Animation is free to be declarative.** The root layout wraps the tree in `MotionConfig
   reducedMotion="user"`, which affects supported Motion animations. Opacity/color changes and imperative animation paths still need deliberate reduced-motion handling and verification. A primitive that animates by some other
   means — a shader, a manual `requestAnimationFrame`, a CSS keyframe — owns that check itself.
6. **Write the test next to its siblings**, as `frontend/src/test/components/<name>.test.tsx`.
   Test the association and the announcement, not the class list: what the control is named, what
   it is described by, what a screen reader is told when it changes. See
   [`frontend.md`](frontend.md) § 9.
7. **Run the gates before committing.**

```powershell
# Everything below runs from the repository root.
npm --prefix frontend run lint
npm --prefix frontend run type-check
npm --prefix frontend run test
npm --prefix frontend run build      # class-audit reads frontend/.next/static

node tools/ui-audit/class-audit.mjs
node tools/ui-audit/a11y-static.mjs
```

`class-audit.mjs` catches the failure a compiler cannot: a utility class that the Tailwind config
no longer emits produces no CSS and no error, and the element quietly loses its style. It compares
every utility-looking token in a `className` against the rules actually present in the built
stylesheet, so it needs a fresh `npm run build` — without `frontend/.next/static` it exits `2`.

`a11y-static.mjs` reads source rather than a rendered page, so it sees states the live sweep can
never reach (an icon button that only an owner gets, a control inside a menu nobody opened). It
flags three things: an icon-only control with no accessible name (`title` does not count — several
screen readers never announce it and touch never shows it), an `onClick` on a non-interactive
element with no keyboard equivalent, and an interactive element pulled out of the tab order with
`tabIndex={-1}`. It resolves `frontend/src` from the current directory, so run it from the
repository root.

`focus-scan.mjs` measures whether the focus indicator can actually be *seen* — it composites the
indicator colour over paper and reports its measured contrast threshold. WCAG 2.4.11 concerns focus not being obscured; focus appearance is 2.4.13 (AAA), and non-text contrast is 1.4.11 (AA). It drives Playwright
against a production build and stubs the API through `mock-api.mjs`, so the .NET stack need not be
running, but a server must be listening on `127.0.0.1:3200`:

```powershell
# terminal 1 — after npm --prefix frontend run build
Push-Location frontend; npx next start -p 3200; Pop-Location

# terminal 2 — from the repository root
node tools/ui-audit/focus-scan.mjs
```

All three exit non-zero on a finding, so any of them can gate a build. Why each one exists, and
what it caught, is [`design-system.md`](design-system.md) § 11.

### Building beside a running server (`NEXT_DIST_DIR`)

`next build` rewrites `frontend/.next` in place. Doing that while a `next start` is serving the same
directory tears it: the running server keeps old chunk names, the new manifest points at files it
never loaded, and every route renders the error boundary until the server is restarted. When
something is already listening on `.next` (the launcher's `npm run start` on :3000, say), build and
verify in a directory of your own instead:

```powershell
Push-Location frontend
$env:NEXT_DIST_DIR = ".next-verify"
npm run build
npx next start -p 3200          # serves .next-verify, leaves .next alone
Pop-Location
$env:NEXT_DIST_DIR = ".next-verify"; node tools/ui-audit/class-audit.mjs
```

`frontend/next.config.js` sets `distDir` from the variable and `class-audit.mjs` reads the same one.
Unset, both use `.next`. The side directories match `frontend/.next-*/` in `.gitignore`. Next adds
the directory's `types` glob to `frontend/tsconfig.json` and may touch `next-env.d.ts`. Save their existing contents before the build and remove only the generated side-build edits afterward; preserve concurrent or user edits. Never set `NEXT_DIST_DIR` in an `.env` file: it is a tooling switch for one shell,
not configuration.

## Database Changes

1. Change the domain/entity in the owning service.
2. Change EF configuration in that service's Infrastructure project.
3. If schema evolution must be auditable, generate a local migration in the owning service.
4. Update `docs/database.md`.
5. Add repository/handler tests if behavior changes.

Do not create cross-service foreign keys. IDs may reference another service's concept, but the owning service must validate through service contracts.

`.gitignore` still lists `**/Migrations/**`, but that pattern no longer describes the policy:
schema evolution needs a reviewed migration policy, and Todo and Realtime already have tracked migration folders despite the ignore. Todo validates its reviewed chain and verifies legacy baseline equivalence before adoption. **Never delete a `Migrations/`
folder during a cleanup** — `Planora.Migrator` treats an applied migration that is missing from the
compiled assembly as drift and refuses to apply anything for that service (`INV-FLOW-5`).

What happens at boot differs per service, and it matters when you add the first migration to one:

| Service | At startup | Consequence |
|---|---|---|
| Auth, Category, Collaboration, Messaging | `DatabaseStartup.EnsureReadyAsync` finds no tracked migrations and calls `EnsureCreatedAsync` | Adding the first migration changes the startup path; reconcile a deliberate baseline for existing model-created databases. Recreate only explicitly disposable development data. |
| Todo | `TodoDatabaseStartup` validates history/schema, then applies the reviewed chain | Verify empty databases, equivalent baselines and rejected incompatible schemas |
| Realtime | Configured non-`Testing` hosts prepare PostgreSQL before event subscriptions; fresh/managed schemas use `DatabaseStartup`, compatible model-created schemas are verified without adopting history | Unknown history or incompatible existing schemas fail closed. Model-created databases still require an explicit migration plan before a schema upgrade; see `database.md` |

The CD workflow includes a pre-deploy `Planora.Migrator` step, but service startup still initializes schemas in all six hosts and production configuration needs verification. Production migration serialization is therefore a target policy, not an established guarantee; see [Deployment](deployment.md#confirmed-rollout-blockers). Full ownership and table-by-table
detail: [`database.md`](database.md).

## gRPC Contract Changes

1. Update the `.proto` file in `GrpcContracts/Protos`.
2. Update generated clients/services through the normal build.
3. Update service handlers/clients.
4. Add contract tests.
5. Update `docs/API.md` if HTTP behavior changes and `docs/architecture.md` if cross-service flow changes.

## Coding Conventions Confirmed By Repo

| Area | Convention |
|---|---|
| Backend target | `.NET 10`, nullable enabled, implicit usings enabled |
| Warnings | treated as errors; only NU1901/NU1902 (low/moderate), NU1510 and CS0612/CS0618 are nonfatal; high/critical NU1903/NU1904 remain fatal |
| Packages | central package management in `Directory.Packages.props` |
| Backend validation | FluentValidation |
| Backend request dispatch | MediatR |
| Backend result pattern | `Result<T>` / `Error` |
| Frontend | Next.js 16 App Router, React 19, TypeScript |
| Frontend state | Zustand |
| Frontend validation/forms | zod 4 through `zod/mini`; React Hook Form with `@hookform/resolvers` 5 where used |
| Frontend tests | Vitest + Testing Library |
| E2E tests | Playwright API through the gateway, Chromium UI and disposable Mailpit SMTP delivery; see [setup](../frontend/e2e/README.md) |
| Docs checks | Git-listed Markdown/anchor/path checks and markdownlint in CI |

Run E2E only on a disposable stack with fresh fixture credentials. Fixed Compose
container names and ports require a dedicated machine/runner or coordinated
owner-provided overrides. CI uses `node e2e/run-ci.cjs` to redact captured output
and publishes only failure PNGs; keep local HTML reports private because they
can contain disposable credentials and action links. See [testing](testing.md).

## Documentation Rules

When changing behavior, update docs in the same change:

- endpoint changed -> `docs/API.md`;
- env/config changed -> `docs/configuration.md`;
- DB/migration changed -> `docs/database.md`;
- auth/security changed -> `docs/auth-security.md`, `SECURITY.md`;
- frontend workflow changed -> `docs/features.md`, `docs/development.md`;
- UI primitive, design token or motion rule changed -> `docs/design-system.md`, `docs/frontend.md`;
- test command/coverage changed -> `docs/testing.md`, `TESTING.md`.
- e2e or CI workflow changed -> `docs/testing.md`, `docs/deployment.md`, `README.md`.
- production/secret process changed -> `docs/production.md`, `docs/secrets-management.md`, `SECURITY.md`.
- production deployment assumptions, secret names, license terms, or vulnerability disclosure policy.

## Repository Hygiene

The repository ignores generated and machine-local state:

- `bin/`, `obj/`, `.next/`, coverage, test results, Playwright reports;
- `*.tsbuildinfo`;
- `build_output.txt` and other generated command output captures;
- `**/Migrations/**` — but see [Database Changes](#database-changes): the folders that exist are deliberately tracked, and new migration files require a reviewed exception; do not bypass ignore rules;
- machine-local editor and development-tool settings;
- local knowledge-base/editor workspace state such as `.obsidian/`.

Shared contributor rules live in tracked `CONTRIBUTING.md` and this guide. Keep personal instructions and workspace configuration local.

Do not commit personal development settings, generated build outputs, secrets, database files, or Docker override files.

Label unverified behavior and planned policy explicitly. Cite the implementation or verification that establishes a contract; an architectural rule can have an open implementation gap.

## Pull Request Checklist

- [ ] Change is scoped to one clear behavior or documentation area.
- [ ] Backend build/tests pass if backend changed.
- [ ] Frontend lint/type-check/tests pass if frontend changed.
- [ ] `class-audit.mjs`, `a11y-static.mjs` and `focus-scan.mjs` pass if a component or a token changed.
- [ ] Playwright e2e passes if auth/todos/sharing/hidden behavior changed.
- [ ] Markdown docs checks pass if docs changed.
- [ ] API docs updated for route/DTO/status changes.
- [ ] Database docs updated for EF/schema changes.
- [ ] Security docs updated for auth/session/CSRF/JWT/CORS changes.
- [ ] Production/secret docs updated for deployment or secret changes.
- [ ] No secrets or generated artifacts are included.
