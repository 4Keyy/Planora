# Testing

Planora has backend xUnit tests, frontend Vitest tests, Docker-backed Playwright
API and Chromium UI suites, on-demand **k6 load scenarios**, documentation checks,
on-demand mutation-test configurations, and per-PR migration/OpenAPI artifacts.
The sections below distinguish configured gates, observed results and test gaps.

<!-- contents:start -->
## Contents

- [Test Inventory](#test-inventory)
- [Backend Commands](#backend-commands)
- [Frontend Commands](#frontend-commands)
- [Playwright E2E](#playwright-e2e)
- [Frontend Test Traps](#frontend-test-traps)
- [Performance / Load (k6)](#performance--load-k6)
- [Migration Script Artifacts (per PR)](#migration-script-artifacts-per-pr)
- [OpenAPI Artifacts (per PR)](#openapi-artifacts-per-pr)
- [What The Tests Cover](#what-the-tests-cover)
- [Coverage Configuration](#coverage-configuration)
- [CI Checks](#ci-checks)
- [Mutation Testing](#mutation-testing)
- [Security Checks](#security-checks)
- [Manual QA Checklist](#manual-qa-checklist)
- [Writing New Tests](#writing-new-tests)
- [Known Test Gaps To Watch](#known-test-gaps-to-watch)
<!-- contents:end -->

## Test Inventory

| Area | Path | Framework |
|---|---|---|
| Backend unit/contract tests | `tests/Planora.UnitTests` | xUnit, Moq, EF InMemory, NetArchTest.Rules |
| Backend architecture tests | `tests/Planora.UnitTests/Architecture` | xUnit, NetArchTest.Rules |
| Backend error-handling/integration-style tests | `tests/Planora.ErrorHandlingTests` | xUnit, FluentAssertions, ASP.NET Core TestServer, EF InMemory and substituted external dependencies |
| Frontend tests | `frontend/src/test` | Vitest, Testing Library, jsdom |
| E2E API flow | `frontend/e2e/*.api.spec.ts` | Playwright APIRequestContext through API Gateway |
| E2E browser flows | `frontend/e2e/ui/*.ui.spec.ts` | Chromium against a running Next.js frontend and backend stack |
| E2E configuration | `frontend/playwright.config.ts` | Playwright |
| Backend coverage settings | `coverage.runsettings` | XPlat Code Coverage |
| Frontend coverage settings | `frontend/vitest.config.ts` | V8 coverage |
| Markdown lint | `.markdownlint-cli2.jsonc` | markdownlint-cli2 |
| Markdown link check | `tools/docs/check.mjs`, `.github/workflows/ci.yml` | Markdown parser, GitHub anchors, Git-listed paths |
| Load / perf scenarios | `perf/k6/scenarios`, `perf/k6/lib`, `perf/README.md` | k6 (JavaScript) |
| Perf CI dispatch | `.github/workflows/perf-smoke.yml` | workflow_dispatch only |
| Migration script artifacts | `.github/workflows/migrations.yml` | `dotnet ef migrations script --idempotent`, six DB-owning services; EF CLI 10.0.8 after restore/Release build |
| OpenAPI artifacts | `.github/workflows/openapi.yml` | `dotnet swagger tofile`, all six HTTP services use dedicated schema factories without starting the application host |

## Backend Commands

### Windows launcher

Run these checks from the repository root in Windows PowerShell 5.1 or PowerShell 7.
The first uses synthetic records. The second starts eight idle PowerShell wrappers
under a temporary directory for PID records, checks their Windows Job Objects and
stops only that run. It does not start the application, Docker or a database.

```powershell
& .\tests\PidManager.Tests.ps1
& .\tests\PidManager.Windows.Tests.ps1
```

### Application tests

Run from the repository root in an isolated checkout. The solution includes tests
that create and drop PostgreSQL databases, exercise deletion policies and publish
broker messages. Check fixture ownership before starting the suite. A local
address or a development profile provides no guarantee of isolation.

| Fixture | When configured | When unavailable |
|---|---|---|
| `PLANORA_TEST_POSTGRES` | Use a verified disposable server with permission to create test databases | Some provider cases skip. The active-list fixture can start PostgreSQL with Testcontainers |
| `PLANORA_TEST_RABBIT_FIXTURE` | Use a dedicated test broker and the matching fixture file | Live delivery checks cannot be credited |
| `PLANORA_TEST_RABBIT_RESTART_PHASE` | Select one restart phase on that same disposable broker | The normal invocation skips the seed and verification cases |

To inspect the CI report logic without running application tests, use the
[offline checks](#ci-checks). For the full backend suite, first review the
[PostgreSQL and broker setup](#retention-policies-on-a-real-postgresql).

```powershell
dotnet restore Planora.sln
dotnet build Planora.sln
dotnet test Planora.sln --collect:"XPlat Code Coverage" --settings coverage.runsettings
```

Run a single backend test project:

```powershell
dotnet test tests/Planora.UnitTests/Planora.UnitTests.csproj
dotnet test tests/Planora.ErrorHandlingTests/Planora.ErrorHandlingTests.csproj
```

### Category deletion on PostgreSQL

Set `PLANORA_TEST_POSTGRES` to a disposable server as described below.
Each case creates a separate database. A skipped case provides no evidence of rollback.

```powershell
dotnet test tests/Planora.UnitTests/Planora.UnitTests.csproj --filter 'FullyQualifiedName~CategoryDeletionHttpPostgresTests|FullyQualifiedName~CategoryWriteCancellationPostgresTests|FullyQualifiedName~OutboxStagingPostgresTests|FullyQualifiedName~TodoCategoryDeletionPostgresTests'
```

The HTTP suite starts Kestrel with synthetic identities, rejects the outbox insert
with a PostgreSQL constraint and checks visibility from a separate scope. After
removing the constraint it expects one successful retry and one event across
both the retry and a repeated delete. The other cases cover cancellation, a
retry in the same context and viewer-specific cleanup in Todo.

### Retention policies on a real PostgreSQL

The suites in `tests/Planora.UnitTests/BuildingBlocks/Retention/Postgres` run every retention policy live —
dry-run off, the real advisory lock — on each service's own `DbContext` model, because the SQL that deletes
data (`ExecuteDelete`, `ExecuteUpdate`, `pg_try_advisory_lock`) is PostgreSQL-only and EF InMemory stops
before it. They cover completed-task deletion with its outbox cascade, the soft-delete purges (children
before parents, viewer rows, shares and owned tags with them), the per-viewer hide (including a completion
with no timestamp), the release of workers who completed a task for themselves, the completed archive's
order and date window for such tasks (`TodoArchivePostgresTests`), the notification and
delivery windows, deleted-account purge with every dependent row and the avatar sweep, token and recovery
code housekeeping, the opt-in vectors, the outbox/inbox purge, what a deleted account leaves on other
people's tasks, and the lock itself. Each test creates and drops its own database; without the variable
they are skipped.

`TodoActiveListPostgresTests` checks the active list's ordering and paging — bands, hidden state, work,
dates, the viewer's day — on the same server when the variable is set, in a database of its own whose
sessions run in `Pacific/Honolulu`, so a local-day truncation in translated SQL shows. Without the
variable it starts a `postgres:16-alpine` container through Testcontainers, which needs Docker.
`Fixture_RunsEverySessionOutsideUtc` pins the session zone either way.

Its `ActiveList_MatchesTheSharedGoldenOrder_PageByPage` and the client's
`frontend/src/test/utils/active-list-order.contract.test.ts` read one fixture,
`tests/fixtures/active-list-order.json`: a viewer in New York at 23:30 while UTC is already on the
next day, 34 tasks across the four bands — open, the viewer's own folded tasks, masked tasks, the
viewer's work and a friend's — and the one order both sides must produce. The server seeds the tasks
and pages them six at a time; the client projects each one as `GET /todos` sends it (in full, folded
without its date, or masked) and sorts it with `sortTasks`. No two tasks tie on the client's key, so
the order depends neither on the input order nor on ids. A change to either side's order fails one
of the two until both agree again.

Account-purge regressions also cover a locked avatar with all dependent rows retained, successful cleanup
on the next pass, continued progress across batches when one account fails, and cancellation before a
physical delete. `Services/AuthApi/Infrastructure/AuthDeletionOutboxTests` uses the same PostgreSQL fixture
to verify atomic account/event persistence, rollback on a database failure, durable cleanup after a Redis
failure, and publication retry after a broker outage. Its DI contract also verifies the Auth processor,
canonical repository and immediate-dispatch signal registrations.

This example uses a disposable, loopback-only PostgreSQL 16 container. Run it in
a fresh PowerShell process with no existing test configuration. The generated
password applies only to this instance. Its data directory is in memory.

```powershell
$ErrorActionPreference = 'Stop'
if ($env:PLANORA_TEST_POSTGRES -or $env:POSTGRES_PASSWORD) { throw 'Use an isolated shell' }
$env:POSTGRES_PASSWORD = [Guid]::NewGuid().ToString('N')
$id = $null
try {
    $id = docker run --rm -d -e POSTGRES_PASSWORD --tmpfs /var/lib/postgresql/data -p 127.0.0.1:55433:5432 postgres:16-alpine
    if ($LASTEXITCODE -or $id -notmatch '^[a-f0-9]{64}$') { throw 'Container startup failed' }
    for ($i = 0; $i -lt 60; $i++) {
        docker exec $id pg_isready -q -h 127.0.0.1 -U postgres
        if (!$LASTEXITCODE) { break }
        Start-Sleep -Seconds 1
    }
    if ($LASTEXITCODE) { throw 'PostgreSQL readiness timeout' }
    $db = [System.Data.Common.DbConnectionStringBuilder]::new()
    $db.set_ConnectionString('Host=127.0.0.1;Port=55433;Username=postgres')
    $db['Password'] = $env:POSTGRES_PASSWORD
    $env:PLANORA_TEST_POSTGRES = $db.get_ConnectionString()
    dotnet test tests/Planora.UnitTests/Planora.UnitTests.csproj --filter "FullyQualifiedName~Retention.Postgres"
    if ($LASTEXITCODE) { throw 'Retention tests failed' }
} finally {
    $env:PLANORA_TEST_POSTGRES = $null
    $env:POSTGRES_PASSWORD = $null
    $db = $null
    if ($id -match '^[a-f0-9]{64}$') { docker stop $id }
}
```

Without Docker, use a new local PostgreSQL 16 cluster with SCRAM authentication,
bound to loopback on a free port. Verify its data directory before setting
`PLANORA_TEST_POSTGRES` in the test process. Run the same filtered command,
clear the variable and stop that specific cluster. Never reuse an application
database for this suite.

The [backend CI job](#ci-checks) runs them against a `postgres:16-alpine`
service container on configured pushes and pull requests.

The same disposable PostgreSQL fixture now also supports reviewed schema/adoption guards,
staged outbox write sets, Auth session/reset/recovery-code concurrency, avatar/profile
persistence, Todo mutation and friendship cleanup, and Collaboration comment fan-out suites.
Their source lives under `Services/*/Infrastructure` and `Services/Infrastructure` in
`tests/Planora.UnitTests`. Supply `PLANORA_TEST_POSTGRES` only after checking the actual server,
port and storage ownership; these suites create and drop uniquely named databases.
Provider success covers the injected transaction/concurrency cases, not process-crash,
unknown-commit, live HTTP or every cross-service delivery boundary.

`BuildingBlocks/Messaging/RabbitMqLiveTests.cs` and the related user-deletion broker suite
add a separate opt-in gate: `PLANORA_TEST_RABBIT_FIXTURE` must point to an explicitly verified
disposable broker fixture; combined tests also require PostgreSQL. Broker restart seed/verify
facts require explicit `PLANORA_TEST_RABBIT_RESTART_PHASE` orchestration. Do not point them
at the working Compose broker. CI creates a dedicated RabbitMQ container and volume with a
random runtime credential and a fixture under `RUNNER_TEMP`; it waits for the application and
AMQP listener before the suite. The two restart facts are skipped in the general invocation
and then run explicitly as seed → broker restart → verify, with separate TRX evidence.
Inspect all three invocations before claiming full provider coverage.
Broker CLI probes run as the `rabbitmq` user: an early root probe can create a
root-owned Erlang cookie during image initialization and prevent the server from
starting. Failed readiness retains bounded state/log diagnostics after redacting
the random disposable credentials; this is separate from the message-delivery tests.

## Frontend Commands

Use Node.js 22 with the [frontend scripts](../frontend/package.json)
and their [lockfile](../frontend/package-lock.json).
Run in an idle checkout. `npm ci` replaces installed dependencies and a Next.js
build can update `next-env.d.ts` even with a separate output directory. Do not
reuse a running server's build output.

```powershell
npm --prefix frontend ci
npm --prefix frontend run lint
npm --prefix frontend run type-check
npm --prefix frontend run test:coverage
npm --prefix frontend run build
```

For a focused check without coverage, use a test path relative to `frontend/`.
This example checks client-side ordering against the common list fixture.

```powershell
npm --prefix frontend test -- src/test/utils/active-list-order.contract.test.ts
```

Watch mode:

```powershell
npm --prefix frontend run test:watch
```

Read the process exit code and the final test summary together. Report failed
collection, skipped cases and coverage failures separately. A focused selection
cannot establish that the full suite met the [coverage thresholds](#coverage-configuration).

## Playwright E2E

The `api` project exercises the gateway and real backend services. The `ui`
project drives a real Chromium browser against Next.js; helpers create/verify
accounts through the gateway and SMTP mail delivered to a disposable Mailpit sink.
This is separate from the UI-audit scripts, which route API calls to fixtures and
cannot establish backend integration correctness. The suite uses one worker, a
180-second test timeout and two retries on CI. Auth setup allows one cooldown
after HTTP 429, up to 61 seconds plus a 100 ms margin. A missing `Retry-After`
defaults to 60 seconds. The application limits stay in force.

API flow exercised by `frontend/e2e/auth-todos-sharing-hidden.api.spec.ts`:

- fetch CSRF token from `GET /auth/api/v1/auth/csrf-token`;
- register two users through `/auth/api/v1/auth/register`;
- read the delivered verification link from Mailpit through `frontend/e2e/_email.ts`, matching the fixture recipient and message subject;
- verify both users through public `GET /auth/api/v1/users/verify-email?token=...`;
- send and accept a friend request through `/auth/api/v1/friendships`;
- create owner/viewer categories through `/categories/api/v1/categories`;
- create a shared todo through `/todos/api/v1/todos`;
- verify the viewer can see the shared task;
- hide the shared task through `/todos/api/v1/todos/{id}/viewer-preferences`;
- assert the viewer receives the masked `Hidden task` DTO;
- assert the owner still receives the original title/description;
- reveal the task and verify the viewer receives details again.

Backend unit coverage in `tests/Planora.UnitTests/Services/TodoApi/Handlers/TodoQueryHandlerTests.cs` and `TodoCommandHandlerExpandedTests.cs` verifies that accepted friends can list, open, categorize/hide, and status-update `IsPublic` friend tasks even when there is no direct `sharedWithUserIds` row. It also verifies that redacted hidden shared/public DTOs preserve non-content visual metadata for shared and urgent card frames.

Two regression tests (`UpdateTodo_ShouldPersistVisibility_WhenPrivateTaskMadePublicForAllFriends` and `UpdateTodo_ShouldPersistVisibility_WhenPrivateTaskSharedWithSpecificFriends`) cover the visibility-persistence bug where a private task updated to public or direct-shared would appear correct immediately but revert on page refresh. The root cause was `UpdateTodoCommandHandler` loading the entity via `GetByIdWithIncludesAsync` (AsNoTracking) and then calling `DbSet.Update()` — EF Core marked new `TodoItemShare` rows as Modified (not Added) due to their composite PK being set, emitting UPDATE instead of INSERT. Both tests assert that after handling the command, `todo.IsPublic` or `todo.SharedWith` reflects the expected state and that `Repository.Update` and `UnitOfWork.SaveChangesAsync` are each called exactly once.

Since the comment timeline moved to the Collaboration service, worker lifecycle no longer writes comments inline — it publishes a `TaskActivityIntegrationEvent` through the Todo outbox, which the Collaboration `TaskActivityEventConsumer` turns into the system comment. `tests/Planora.UnitTests/Services/TodoApi/Handlers/WorkerLifecycleEventTests.cs` pins that contract: `JoinTodo_PublishesStartedWorkingActivityEvent` and `LeaveTodo_PublishesLeftActivityEvent` assert the right `TaskActivityType` is enqueued on the outbox (and `LeaveTodo_AsOwner_IsRejected` asserts the owner cannot leave and nothing is published). `UpdateTodo_Viewer_ShouldRemoveWorkerStatusOnCompletion` (in `TodoCommandHandlerExpandedTests.cs`) verifies that a viewer who is a worker and marks the task as Done has their worker row removed from `todo.Workers`.

### Collaboration service tests

`tests/Planora.UnitTests/Services/CollaborationApi/` mirrors the comment behaviour that previously lived under TodoApi:

- `Domain/CommentTests.cs` — the `Comment` aggregate: create/system/genesis factories, content limits (2000 / 5000), trimming, author-only edit, soft delete, domain-event emission.
- `Handlers/CommentCommandHandlerTests.cs` — the access matrix delegated to `ITaskAccessService`: grant/deny/not-found for add, owner-only genesis with duplicate guard, author-vs-owner delete rules (and that non-genesis system comments are undeletable), and that adding a comment fans out one `NotificationEvent` per other participant.
- `IntegrationEvents/IntegrationEventConsumerTests.cs` directly tests lifecycle handlers: `TaskCreated_WritesOnlyTheCreatedSystemComment` asserts one created system comment and no stored genesis; activity tests check sentences and unknown-type skipping; task/subtask/user deletion tests check the intended repository calls. These are direct mocked-handler tests, not proof of atomic inbox recording, duplicate-delivery safety or a live database cascade.

Frontend Vitest coverage in `frontend/src/test/app/todos-page.test.tsx` also verifies that a hidden shared card stays collapsed while reveal hydration is still loading, preventing a redacted `Hidden task` DTO from briefly rendering as an expanded task. The same test file covers author-name enrichment for public friend tasks without direct share rows.

Component coverage in `frontend/src/test/components/todo-heavy-components.test.tsx` verifies both task completion and reopening triggers from `TodoCard`, including the delayed local animation handoff before the parent status update callback. It also covers the hidden-card category blur, shared+urgent blue frame with red left border, redacted hidden refresh metadata, and create/edit payloads that keep all-friends visibility inside `Share With`. Create panel tests cover normalized submission for title, description, due date, priority, inline category creation, text-limit warning counters, Escape collapse back to the collapsed state, the expanded morphing close action, and all-friends visibility without exposing a tags field. `frontend/src/test/components/ui-wrappers.test.tsx` covers toast store behavior, shared input limit warning styling, and the toast container layer/offset above the fixed navbar. `frontend/src/test/components/todo-small-components.test.tsx` covers the mutually exclusive all-friends/direct-friends selector behavior in `FriendMultiSelect`. `frontend/src/test/components/animated.test.tsx` covers the card-scoped completion celebration variant.

`frontend/src/test/components/navbar.test.tsx` covers the app bar: the three destinations visible without hover and the current one marked with `aria-current`, the account disclosure (attributes, profile navigation, sign-out with and without a reachable API, outside-click and Escape with focus returned to the trigger), the search button opening the command palette with its own rect as the palette's origin, the phone sheet (its links, Escape returning focus to the toggle) and the one-popover-at-a-time rule between the sheet and the notifications.

The command palette is covered in five files. `command-palette-search.test.ts` and
`command-palette-sections.test.ts` test the pure rules: accent folding, fuzzy matching and
the positions it marks, the `#` `@` `>` operators, keyword matching that never accepts
scattered letters (in a task's description or a command's hint), the deadline wording and
the six smart views, `byUrgency`, the task mapping (the API's "In Progress", worker ids,
"You"), what the list holds with nothing typed, per tab, while searching (best group first,
per-kind limits, totals, the create row) and inside a scope, and the per-tab counts.
`command-palette-recent.test.ts` covers the per-account history (order, limit, foreign or
broken storage, a refused write). `command-palette.test.tsx` drives the mounted palette
against a URL-routed API mock with a fresh account per test: Ctrl+K (also on a Cyrillic
layout), the app bar's request and its origin, the backdrop, layered Escape, scroll lock,
keys kept from the page behind, closing on sign-out, the empty state's sections and view
chips, the combobox pattern (wrapping arrows, PageUp/PageDown, pointer), Recent, the
preview, marked letters, tab counts and the live region, Enter, Ctrl+Enter and middle click,
create-from-query in place and through `/tasks`, the shortcut map, Show all, deduplication,
a failed read with Try again, and narrowing by category, person and view.
`command-palette-chrome.test.tsx` covers the rolling hint (with fake timers, including a
lost `transitionend`), the contextual footer, the chips, the scope bar, the rows and every
preview. `hooks/use-new-task-shortcut.test.tsx` covers physical C, input/modifier/IME/overlay guards, repeat title requests and reduced-motion scrolling. It also covers palette requests — prefilled,
waiting for a later mount, answered once, expiring — and `shortcuts-overlay.test.tsx` the
**Search** group and `OPEN_SHORTCUTS_EVENT`.

`frontend/src/test/quality/usability-contract.test.tsx` also verifies the create panel: collapsed, it shows "New task" with "Date, category, audience" and advertises no key (C requests title focus through the page-scoped hook); opened by pointer, its title is NOT focused — a field lights up only after a click or a keystroke — and the first printable key pressed from nowhere moves focus into the title. `todo-heavy-components.test.tsx` covers the edges of that type-to-focus rule (Ctrl/Cmd chords, Space, another field, an open selector popover) and locks the task card's control rail: the circle in the middle row of a `1fr auto 1fr` grid with a 106px active rail, the eye always aligned below it in the same rail with its hit area moved 6px down, and a completed card with no empty chip row. `src/test/store/toast.test.ts` covers the notice store (durations, repeats counted, clocks stopping while read, actions, in-place updates, the limit), `dashboard-primitives.test.tsx` the undo offer through the stack (including the window holding while the stack is read), and `segment-error.test.tsx` the crash and offline scenes.

`frontend/src/test/lib/audience-map.test.ts` covers the audience map's geometry and rules: at most twelve seats on the first circle and the rest outward one gap apart, no two seats closer than a seat and a name from 3 to 150 friends, every seat exactly on its circle and evenly round it, who sits where (the closest first; a friend chosen from far out brought in while the eleven closest keep their seats; an older list's overflow next), the short way round, stable per-id phases, the twelve-by-name limit (`toggleAudience`) and the opening view — 10% closer than the plain fit, framed on the first circle's middle, never past the frame or farther than before (`openingView`, `framedZoom`). `audience-map.test.tsx` drives the map itself — chips and seats, All friends and Only you, the counter, the seats and chips locked at twelve, the refusal note and its timeout, and the map without chips whose seats are the buttons, and the folded dock (inert until opened, `aria-expanded`/`aria-controls`, tools nearest the toggle first). `audience-motion.test.tsx` covers the shared motion: the on-screen check (no without IntersectionObserver, so the drift never runs in jsdom), the clock, the drift's reach, and a thread's life — drawn, reeled in before it goes, gone at once under reduced motion, light and ripple only when allowed. `share-all-friends.test.tsx` checks the same All friends rules through the New task panel's map and the task editor; it mocks `use-friend-affinity`, whose real request failed in jsdom, made the client's refresh sign the store out and so switched the editor's autosave off. `ui-wrappers.test.tsx` covers `dealColumns` (list order, shortest then leftmost within a row, a near-equal row dealt left to right, no skipped column, a card higher than the one before it only to its right and within `ROW_PX`, a card placed by the cards before it only) and `MasonryColumns` with jsdom's missing layout stubbed (`offsetHeight` from each card's `data-h`, a 900px `clientWidth`): one box in list order, a fresh deal that keeps mounted cards, the server's CSS-grid paint (`renderToString`) and breakpoints. `utils/sort-tasks.test.ts` covers hidden tasks: after every open task, the hidden urgent ones after the last open urgent task or heading the hidden tier, the card's urgency rule, in-work order and held places. The plate crossfade waits in `todo-heavy-components.test.tsx` allow 4 s: an outgoing value stays mounted until its exit finishes, which can take longer than `waitFor`'s default second while the whole suite loads the machine.

`frontend/src/test/components/edit-todo-modal-clear.test.tsx` counts branch
renders with a stub feed during portal attachment and focus setup. It checks
focus restoration after exit and isolates pending owner, viewer and note
changes across task switches. `checkModal` in
`frontend/e2e/ui/_motion-pagination-modal.ts` measures browser latency.

The signed-in pages are driven through their real handlers with stand-in cards, panels and
editors that expose those handlers as buttons: `test/app/dashboard-page.test.tsx`,
`tasks-page-actions.test.tsx`, `completed-page-actions.test.tsx`, `branch-page.test.tsx`,
`profile-actions.test.tsx` (account security and friendships) and `keyboard-console.test.tsx`
(the landing's keyboard block). Each checks the request a page sends, what the list shows after it
and what the page says, including refusals; list keyboards and selection are the real ones. A
handler a test calls directly is wrapped in `act()`, and one that throws on purpose is awaited with
`rejects`.

`frontend/src/test/components/branch-feed.test.tsx` drives the branch itself (`BranchFeed`) with the
API helpers and the realtime room mocked: reading the conversation, typing presence, Enter to send
and Shift+Enter for a new line, replies (Escape drops the reply chip first), editing and deleting a
message and the server's refusal, adding, taking into work, completing and deleting subtasks with
their rollbacks, writing and editing the author's note, the warning before completing a task with
open subtasks, and loading earlier messages. A message's actions exist only while it is hovered,
and a plain `user.click` moves the pointer first — React reads that move as leaving the row, so the
buttons unmount before the click lands; those cases use `userEvent.setup({ skipHover: true })` and
hover the row themselves. A subtask's delete button stays mounted but parked outside a 50px strip
at the card's right edge, which clips it; the strip has no role or name, so the tests find it by its
position. They delete a subtask through the strip with the pointer and with the keyboard alone (Tab
past the card's own controls to "Delete subtask", then Enter), read the button's `transform` to
check that the panel slides in only over the strip or under keyboard focus — focus from a pointer
press does not hold it — and check that only the task owner or the subtask's creator gets the
button.

Layout and motion that jsdom cannot measure are covered by `frontend/e2e/ui/motion-geometry.ui.spec.ts` against a production frontend and real services. Its create-panel checks seed nine tasks and verify unfocused opening and type-to-focus. Its separate two-user API fixtures exercise own, friend take-it, in-progress, completed, revealed, tall/Expected, multi-line title and unread-cluster cards on `/tasks` (including its completed preview), `/dashboard` and `/tasks/completed`, at widths 390/768/1280/1600 and DPR 1/1.25/1.5/2. All possible states are measured on first/repeated mounts after entrance and during card, circle and eye hover; only states excluded by the page's actual filters are N/A. Rect assertions require centre error ≤0.5 CSS px, eye insets 23px left / 22px bottom, actual semantic hit areas ≥44px without intersection, preserved circle spring, a minimal 148px short active card, unchanged hover/repeat heights and zero CLS in each settled control window. Programmatic scroll and its intentional fixed-bar morph finish before that window. Every case saves a credential-free `card-geometry.json` with measurements, layout-shift sources and captured real rate-limit cooldowns. The droplet test reads each frame after RAF writers and uses actual sample timestamps; it retains the early peak and adjacent-displacement checks that reject the recorded late 70.6px snap. Unavailable services and failures other than a captured real 429 fail the suite; limiter settings and API responses are not mocked.

`motion-geometry.ui.spec.ts` is tracked and discovered by the UI project in a
clean checkout and CI. Previously recorded browser series remain development
evidence; discovery or a skipped run does not establish current browser correctness.

`frontend/src/test/utils/todo-utils.test.ts` covers `applyCategoryPatch` — the helper that zeros all four category fields (`categoryId`, `categoryName`, `categoryColor`, `categoryIcon`) locally when a user removes a task's category. The backend ignores `null` category IDs on PUT, so this test establishes the local projection, not durable removal after reload.

`frontend/src/test/components/worker-and-comments.test.tsx` covers `WorkerJoinButton`,
`TaskComments` and its genesis-card behavior: owner/worker/full-state controls,
single-flight joins, loading/empty/error rendering, add/edit/delete, Ctrl+Enter,
Escape/cancel, pagination, relative timestamps and limit warnings. Test counts in
individual files are not a contract; inspect the current file and run summary.

`frontend/src/test/components/color-bends.test.tsx` covers the raw WebGL background
with a stubbed WebGL context. It does not exercise a real GPU or three.js:

- `hexToVec3()` — numeric three-element RGB tuples, shorthand/hash-optional input,
  gray-channel equality, progression and determinism.
- `ColorBends` — canvas/context setup, uniform updates, RAF, reduced-motion and
  visibility handling, adaptive resolution on slow frames, native pixel noise,
  resize/input listeners and WebGL resource cleanup.
- `ColorBendsLayer` — lazy/static behavior, landing-route scope, low-resource
  device heuristics and cleanup.

Prepare a fresh disposable stack and production frontend using the
[E2E setup guide](../frontend/e2e/README.md). Do not point these tests at a user's
running stack or reuse their `.env`: they create persistent accounts and tasks.
The base Compose file's fixed ports and container names require a dedicated
machine/runner or coordinated owner-provided overrides; `-p` alone does not isolate it.
The HTTP/SMTP overlay pins Mailpit by image digest, exposes its API only on
loopback, leaves SMTP unpublished and requires a fresh random `E2E_SMTP_PASSWORD`.
Production cookie defaults, CSRF checks and rate limits remain unchanged.

Install dependencies before building the frontend. Once the backend, frontend
and SMTP sink are healthy, use the test terminal from the setup guide. Keep
the URLs for the selected ports and choose a script from the disposable
checkout root.

```powershell
npm --prefix frontend run e2e
npm --prefix frontend run e2e:debug
npm --prefix frontend run e2e:report
```

Verification/reset tokens come from delivered mail, not application logs or stored
hashes. The full auth/sharing flow requires successful email verification because
friendship requests require verified active users. An unavailable frontend or a
response outside the 2xx range fails the reachability hook. Required services cannot silently skip
the browser suite. Inspect test totals and the process exit code before claiming success.

CI invokes `node e2e/run-ci.cjs --shard=N/6 --max-failures=1` from `frontend/`.
After retries, the first definitive failure stops that shard. Other shards continue.
The wrapper streams child stdout/stderr line by line and redacts query
tokens, JWTs and secret JSON fields in each line before printing it, so a run stopped
by the job's time limit still shows which tests ran and how the failed ones failed.
It used to hold the output until Playwright exited, and a cancelled job printed
nothing. `e2e/run-ci.test.cjs`, run first, checks streaming and the completion rules.
Even when Playwright exits successfully, the wrapper requires a readable JSON
report with at least one test, consistent counts, no global errors and a completed
expected outcome for every reported test. A successful retry counts and remains
visible in the summary. Every attempt must have a recognized outcome and
consecutive retry index. The final attempt must match the expected outcome.
Discovery, skips and interrupted runs cannot pass this gate. The text
reporter masks cookies and CSRF header values in request logs and JSON.
This redaction does not inspect images or arbitrary attachments.
CI can upload failure PNGs, selected numeric card geometry frames and
redacted stack startup diagnostics. HTML reports, traces, video, mail bodies
and sink data are not published. Local HTML reports are private and may contain
disposable credentials or action links, so do not upload them. The workflow cleans
up the disposable stack and `.env.e2e` after the run.

## Frontend Test Traps

The frontend suite runs in jsdom, which has no layout, no compositor and no platform. Every item below is a place where a test can pass while the component it covers is broken, so each one is written as the trap, the fix, and the file that exercises it.

### Modal focus and delayed responses

Exercise the actual title button inside the task heading. Include an IME session
and test Escape before and after composition ends. With a dialog mounted in a
portal, try both Tab directions, a hidden preferred field and a second open
during exit. Check rendered focus separately from the visibility of an entering
hint. In the browser, include a narrow portrait viewport and a short landscape
viewport. Use a deferred response to change the code, draft or selection while a
request is pending. Assert the resulting value, active element and request count.

### Global stubs and shuffled order

Use `vi.stubGlobal` with `vi.unstubAllGlobals()` for browser globals. When changing a
property on `navigator`, `document` or an existing browser object, restore its original
own descriptor, or delete the test-owned property if it was originally inherited.
Set hardware capabilities independently in each scenario. Fake only the timer APIs a
case uses, and initialize module-scoped visit state per scenario. Detect order dependencies
with three full shuffled runs from `frontend`:

```powershell
foreach ($seed in 1, 2, 3) {
  npx vitest run --sequence.shuffle --sequence.seed=$seed
  if ($LASTEXITCODE -ne 0) { throw "Shuffle seed $seed failed" }
}
```

UI specs use the Playwright project `baseURL`, configured by `E2E_FRONTEND_URL`;
cookies, intercepted CORS responses and page navigation must use the same origin.

### Testing motion and reduced motion

framer-motion reads `prefers-reduced-motion` once per module instance. `initPrefersReducedMotion()` in `frontend/node_modules/framer-motion/dist/es/utils/reduced-motion/index.mjs` sets a module-level `hasReducedMotionListener.current = true`, then caches the media query result into `prefersReducedMotion.current`. `useReducedMotion` (`.../use-reduced-motion.mjs`) calls that initialiser only while the flag is still false, and reads the cached value into `useState`.

So the first test in a file that renders anything calling `useReducedMotion` locks the value for every test after it. Re-stubbing `window.matchMedia` in a later test changes nothing: the listener is already installed and the value already cached. The test passes alone and fails in the suite, which is the worst failure mode a test can have.

Mock the hook rather than the media query. The pattern at the top of `frontend/src/test/components/presence-row.test.tsx`:

```ts
const reduceMotion = { current: false }

vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>()
  return { ...actual, useReducedMotion: () => reduceMotion.current }
})
```

One switch drives every test in the file, and it drives the thing the component actually depends on. The `matchMedia` stub stays for the code that reads the query directly; it is no longer what decides the animation.

Exit animations are the other half of the same problem. framer-motion does not drive an `exit` variant to completion in jsdom, so assert the effect — the callback that fired, the row that left the data — and never the exit itself. `frontend/src/test/components/dashboard-primitives.test.tsx` asserts that the undo window's commit never happens rather than that the undo bar disappeared. Where the removal genuinely is the behaviour under test, poll for it with `waitFor` instead of asserting it synchronously, as `frontend/src/test/components/date-filter-popover.test.tsx` does for the popover's Escape close.

Entry transitions can also lag behind a React state update: `BranchStory` keeps
future rows in the DOM with hidden visibility, then reveals them on a motion
frame. Its cycle test in `frontend/src/test/app/landing-blocks.test.tsx` uses
`findByRole` before pressing the newly revealed circle and after reopening,
and `waitFor` for the completion row's visibility. These bounded waits retain
the accessible-name and visibility assertions without assuming that a click
also finished the next animation frame. jsdom assertions still do not measure
browser geometry or frame-by-frame motion.

### Other jsdom traps

| Trap | Why the test lies | Fix | Exercised by |
|---|---|---|---|
| Portalled content is not under the render `container` | `Overlay` mounts through `ModalPortal` into `<body>`, so a container query finds an empty div and reports zero — which reads as "the overlay renders no pairs" rather than "the query looked in the wrong subtree" | query `document.body` | `frontend/src/test/components/shortcuts-overlay.test.tsx` |
| `NumberRoll` renders its digit twice by design | The animated column carries one copy and `<span class="sr-only">` the other, so `getByText` throws "found multiple elements" on a component that is behaving correctly | `getAllByText` | `frontend/src/test/components/redaction-badge.test.tsx` |
| jsdom has no `AnimationEvent`, so React listens for `webkitAnimationEnd` | `fireEvent.animationEnd` dispatches `animationend`, which React does not hear in jsdom: a CSS-presence surface (`useExitPresence`) never unmounts and the test fails against working code | fire both names (`endAnimation` helper) | `frontend/src/test/hooks/use-exit-presence.test.tsx` |
| `HTMLElement.prototype.scrollIntoView` shadows an `Element.prototype` stub | `frontend/src/test/setup.ts` already defines the method on `HTMLElement.prototype`. A spy installed on `Element.prototype` is never reached, because the call on an `HTMLElement` resolves the nearer prototype first — so it records zero calls and the assertion fails against working code | spy on `HTMLElement.prototype` | `frontend/src/test/hooks/use-list-navigation.test.tsx` |
| `userEvent.keyboard("J")` does not set `shiftKey` | It types the character `J` with `shiftKey: false`. A Shift binding tested this way covers nothing and stays green | write `{Shift>}J{/Shift}` | `frontend/src/test/hooks/use-list-navigation.test.tsx` |
| jsdom has no layout, so it never updates `scrollY` and never fires `scroll` | A scroll-dependent policy is simply never entered, and every branch of it reads as the top-of-list case | assign `window.scrollY` / `element.scrollTop` and dispatch a `scroll` event by hand | `frontend/src/test/components/update-pill.test.tsx` |

The `use-list-navigation` Shift case is not hypothetical. Shift rewrites the character it produces, so `Shift+j` arrives as `"J"`, not as `"j"` with `shiftKey` set; reading `event.shiftKey` on the `"j"` branch matched nothing and the vim-style extend-selection was dead code that typechecked. `frontend/src/hooks/use-list-navigation.ts` folds `"J"` back to `"j"` before dispatch so `Shift+J` and `Shift+↓` are genuinely one binding.

### Testing in other time zones

A task's dates are calendar days stored as their midnight UTC (`frontend/src/lib/calendar-date.ts`),
and a date defect shows only in some zones: west of UTC the stored day read in local time is the
evening before, and east of UTC "today" turns over before the UTC date does. A suite on a UTC
runner sees neither, so the date tests run as a viewer elsewhere would. They switch
`process.env.TZ` through `frontend/src/test/time-zone.ts` — `setTimeZone` in the test,
`restoreTimeZone` after it — and pin the clock with `vi.setSystemTime` at an instant that falls on
different days in UTC and in the zone under test: 22:30 UTC is already the next day in Moscow,
02:00 UTC still the previous day in New York.

Restoring the zone by hand is the trap. Node re-reads `TZ` when it is assigned, but
`process.env.TZ = undefined` stores the string `"undefined"` (the zone becomes `Etc/Unknown`, which
is UTC) and `delete process.env.TZ` keeps the last zone in force, so a test that restored it by
hand left every later test in the worker in the wrong zone. The helper assigns the starting zone
back by name before removing the variable; `frontend/src/test/quality/time-zone-helper.test.ts`
pins that. Exercised by `frontend/src/test/lib/calendar-date.test.ts`,
`frontend/src/test/components/task-dates-time-zone.test.tsx` and
`frontend/src/test/hooks/priority-fields-time-zone.test.ts`. On the server the viewer's zone
belongs to the request rather than the process: `ViewerCalendarTests`
(`tests/Planora.UnitTests/Services/TodoApi/Domain/ViewerCalendarTests.cs`) scopes it with
`ViewerCalendar.Use` and checks the same instants,
`TodoActiveListPostgresTests.ActiveList_JudgesTheUrgentBandOnTheViewersOwnDay` checks the urgent
band on PostgreSQL, and `tests/Planora.ErrorHandlingTests/Integration/ViewerTimeZoneIntegrationTests.cs`
sends `X-Time-Zone` to the in-memory Todo API host. That last one runs on the real clock, so it
compares Kiritimati (UTC+14) with UTC-12, whose calendar days are always at least one apart.

### Vitest 5 and jest-dom 7 conventions

- `frontend/src/test/setup.ts` imports `@testing-library/jest-dom/vitest`. That entry registers
  the matchers on Vitest's own `expect` and augments the `vitest` `Assertion` type; the package's
  root entry only augments the global `jest` namespace, which Vitest 5 no longer inherits, so
  `toBeInTheDocument` and the other matchers would fail type-checking.
- Vitest 5 enables `clearMocks` by default: every mock's call history is cleared before each
  test. A call made while a module is imported (for example `axios.create` in
  `lib/auth-public.ts`) is therefore gone by the time the first test runs. Capture it at module
  scope right after the import, as `frontend/src/test/lib/auth-public.test.ts` does with
  `createdWith`, instead of asserting `toHaveBeenCalled` inside a test.
- CI uses the latest Node.js 22.x. The locked jsdom 30 package and its CSS helpers
  require `^22.22.2 || ^24.15.0 || >=26.0.0`. Use a matching release for local
  tests. Older versions such as 22.18.0 produce `EBADENGINE` warnings on install.
- `frontend/src/test/quality/gateway-routes.contract.test.ts` collects every path the client calls —
  `api.get/post/put/patch/delete` literals and `${getApiBaseUrl()}/…` fetches — and fails when
  `ocelot.json` or `ocelot.Docker.json` has no route for one, with its method. Unit tests mock the
  network, so a call without a gateway route otherwise passes every test and answers 404 in use.
- `frontend/src/test/quality/api-contract.contract.test.ts` also fails when app code imports the full
  `zod` instead of `zod/mini`, or when `lib/api.ts` imports the contract schemas eagerly: either puts
  zod back into every page's first-load JS, which the advisory bundle budget would only report.
  The interceptor's first contract check waits for the schemas to load, so
  `frontend/src/test/lib/api-interceptors.test.ts` waits for its report with `vi.waitFor`.
- `npm run lint` covers `frontend/src/test/**` as well, with a lighter profile: hook rules and
  unused imports or variables count, `@typescript-eslint/no-explicit-any` and the jsx-a11y rules
  do not. Any warning fails the script (`--max-warnings 0`) and so the CI lint step.
- The suite runs on React 19 (`react`, `react-dom` 19.3, `@types/react*` 19.3) — the major the App
  Router ships with (Next.js 16 bundles a React 19.3 canary for it). Until 2026-10-26 the tests ran
  on React 18.3 while users got React 19, so a test could pass against behaviour production does
  not have.
- React 19 defers passive effects that React 18 flushed inside `act`, so a component's last effect
  can run when Testing Library unmounts it. Restore what a rendered tree uses — a stubbed global, a
  spied property — only after the tree is gone. `vitest.config.ts` sets `sequence.hooks: 'list'`, so
  a test file's own `afterEach` runs after Testing Library's cleanup, which the file registered when
  it imported the library. A nested `describe`'s `afterEach` still runs before that file-level
  cleanup, so one that restores globals calls `cleanup()` first, as
  `frontend/src/test/app/todos-page.test.tsx` does for its `IntersectionObserver` stub: without it,
  the page's sentinel effect met the missing global during unmount, but only when the whole suite ran
  in parallel.
- A closed surface on `useExitPresence` leaves on its fallback timer in jsdom, which has no
  `animationend`; under the parallel suite that can take longer than `waitFor`'s one-second default,
  so a test waiting for it to be gone gives the wait a longer timeout
  (`frontend/src/test/components/create-todo-panel-clear.test.tsx`).

### What a good test asserts here

Assert what a user or assistive technology can observe: a role, an accessible name, the text that appeared, the callback that was called with which arguments. Do not assert a class name or an internal state field — those change when someone restyles or refactors, which is churn, and they stay unchanged when the behaviour breaks, which is the expensive direction.

The exception is a class that *is* the behaviour. `UpdatePill` keeps an `h-0` container when the count is zero specifically so the presence boundary outlives the thing that animates; `expect(container.firstElementChild).toHaveClass("h-0")` is an assertion about layout contract, not about styling taste.

What this costs when it goes wrong is on record. `useFocusTrap` returns a callback ref backed by state rather than a `useRef`, because every modal in the product mounts through `ModalPortal`, which renders `null` on its first pass and creates the portal from its own effect. With a `useRef` the trap's effect ran one tick early, found `ref.current === null`, returned, and — because `active` never changed afterwards — never ran again. Every dialog in the product shipped a focus trap that did nothing: focus stayed on the page behind, Tab walked straight out, and focus was never returned to the trigger on close.

The hook's own tests passed the whole time, because they mounted it without a portal — the one configuration no caller uses. `frontend/src/test/hooks/use-focus-trap.test.tsx` now ends with a test that mounts the trap inside a real `ModalPortal` and waits for focus to land, so the covered configuration is the shipped one.

### Golden fixtures

`src/test/fixtures/golden-tasks.ts` defines 48 tasks around a fixed local Wednesday.
`sort-tasks.golden.test.ts` freezes the clock and asserts literal ID order, stable ties
and held places. `masonry-deal.golden.test.ts` fixes column/top/height results for
1–5 columns, gap 16, the 24px row tolerance and empty grids. These fixtures are the
refactoring baseline and the future reference for server-order parity. Update expected
results only for an intentional rule change, together with `docs/features.md`.

Run both tests under each local calendar time zone from `frontend`:

```powershell
foreach ($zone in "UTC", "Europe/Moscow", "America/New_York") {
  $env:TZ = $zone
  npx vitest run src/test/utils/sort-tasks.golden.test.ts src/test/components/masonry-deal.golden.test.ts
  if ($LASTEXITCODE -ne 0) { throw "Golden fixtures failed in $zone" }
}
Remove-Item Env:TZ
```

The sorter and maintained feature rules agree. Its older internal comment that
overdue tasks are ordered by age alone is imprecise: priority precedes due date.

### Bundle size report and budgets

Fresh local production build, 2026-10-26, Next.js 16.4.2, after the SignalR client became a chunk of
its own that only a signed-in connection loads (FE-21): every route's first load dropped by 13.4 KB
gzip. KB means 1024 bytes; gzip uses level 9. Client-reference manifests provide the route JS sets,
deduplicated within each route; shared chunks count once in the static total, which therefore still
includes the SignalR chunk. Routes do not include CSS, fonts, HTML, RSC payloads or chunks loaded
later at runtime.

| Route | JS chunks | Raw KB | Gzip KB |
|---|---:|---:|---:|
| `/` | 18 | 594.02 | 204.65 |
| `/_global-error` | 8 | 370.70 | 128.01 |
| `/_not-found` | 12 | 397.10 | 137.82 |
| `/auth/forgot-password` | 17 | 501.47 | 169.49 |
| `/auth/forgot-password/sent` | 15 | 415.25 | 145.41 |
| `/auth/login` | 17 | 508.86 | 171.86 |
| `/auth/register` | 17 | 508.36 | 171.76 |
| `/auth/reset-password` | 17 | 508.02 | 171.70 |
| `/auth/verify-email` | 15 | 416.87 | 145.81 |
| `/branch/[id]` | 19 | 638.23 | 212.63 |
| `/categories` | 17 | 503.81 | 173.90 |
| `/dashboard` | 20 | 558.30 | 194.90 |
| `/manifest.webmanifest` | 0 | 0.00 | 0.00 |
| `/profile` | 18 | 576.19 | 189.35 |
| `/tasks` | 21 | 565.14 | 197.04 |
| `/tasks/completed` | 21 | 575.55 | 200.04 |

Static totals: 82 JS files (2394.59 KB raw, 790.42 KB gzip), 2 CSS files (93.03 KB raw, 17.59 KB gzip); 2487.62 KB raw and 808.01 KB gzip combined; 0 source maps. This is the measured budget baseline.

```powershell
Push-Location frontend
$env:NEXT_DIST_DIR = ".next-verify"
npm run build
npm run bundle:report -- --budget bundle-budget.json
npm run bundle:report -- --json
node --test e2e/bundle-report.test.mjs
Pop-Location
```

`bundle-budget.json` sets each route and the unique static JS/CSS gzip total to this
baseline plus 5%, rounded up to 0.01 KB. The report reads both literal chunk paths
and the compact prefix tables emitted by Next.js 16.5 without executing manifests.
A route with a positive budget must have at least one client chunk. Only metadata
such as `/manifest.webmanifest` has a zero budget. Missing or new routes, empty
page reports and exceeded limits exit 1.
CI runs the check after the frontend build with `continue-on-error: true` during this
initial advisory stage. Refresh budgets only after reviewing an intentional size change.

The four new routes have separate first-load budgets. Their production baselines
are 161.36 KB for `/chats`, 145.80 KB for `/connect`, 159.12 KB for `/focus`
and 156.36 KB for `/insights`. The unique static total went from 821.10 KB to
968.27 KB with those routes, Markdown rendering and the shared navigation changes.
The new total limit of 1,016.69 KB includes the usual 5% allowance. Keep all
existing route limits unchanged. The category editor loads separately and warms
on idle or first press. Verify that a cold open, Escape, and a keyboard reopen
work even if the chunk has not yet arrived when the first action is taken.

When checking reports, compare the summary, each selected list and its date
boundaries against the same snapshot. Include a local midnight, a zone change,
a delayed second page during refresh and a stale cursor. For conversations,
exercise a delayed send after deletion, a new edit while saving, a background
friend-list refresh and a revoked friendship. For Focus, verify that a plan
draft survives a failed page load and requires confirmation for a new week.

For the [two-user gateway scenario](../frontend/e2e/friendship-chat.api.spec.ts),
use the [disposable E2E stack](../frontend/e2e/README.md). Both participants
can open the shared task. Check that the summary and drill-down count it only
for its owner at both window sizes. After reconnecting, the old context must
fail even when a new message has the same sequence number.

On the client, test a switch between threads with two different drafts, a
navigation during a send, a failed history read and a changed friendship.
Switch week pairs with the keyboard and verify that only opening a list
requires another request. Include an empty comparison and a zero baseline.

## Performance / Load (k6)

Three scripts in [`perf/k6/`](../perf/k6/) share the CSRF, registration and
login helpers in `lib/api.js`. Start with the single-reader scenario.

| Scenario | Endpoint(s) | Stage profile | Key thresholds |
|---|---|---|---|
| `scenarios/ordinary.js` | Authenticated Todo list | 65 reads with one VU, 1 s apart, 2 min deadline | 65 reads, all checks pass, Todo p95 < 400 ms and p99 < 800 ms, HTTP failures < 1% |
| `scenarios/login.js` | `POST /auth/api/v1/auth/login` after CSRF fetch and one-time register | warmup 10s @ 1 VU → ramp 20s @ 5 VUs → steady 30s @ 10 VUs | `login p95<800ms`, `p99<1500ms` (steady), `csrf p95<200ms`, `http_req_failed<1%` |
| `scenarios/todo-list.js` | `GET /todos/api/v1/todos?pageNumber=1&pageSize=20` (real auth context) | warmup 10s @ 1 VU → steady 30s @ 10 VUs | `todo_list p95<400ms`, `p99<800ms`, `http_req_failed<1%` |

Follow the [local invocation guide](../perf/README.md#local-invocation).
Each independent run needs fresh disposable storage. Use the
[`perf/docker-compose.http.yml` overlay](../perf/docker-compose.http.yml)
only on an isolated loopback HTTP stack. The scripts register accounts.
A 429 interrupts the run and must be investigated before comparing latency.

[`perf-smoke.yml`](../.github/workflows/perf-smoke.yml) runs on manual dispatch.
The thresholds above are absolute. Compare runs on equivalent hardware.
The repository has no automatic percentage regression comparison.

## Migration Script Artifacts (per PR)

When schema-relevant paths or the workflow change,
[`.github/workflows/migrations.yml`](../.github/workflows/migrations.yml) builds
the startup projects in Release after solution restore and runs EF CLI 10.0.8
with `migrations script --idempotent` for Auth, Category, Todo, Messaging,
Collaboration and Realtime. CI checks the six context rows, compares the
artifact with a second render and checks the compiled migration IDs against
the source pairs and guarded history inserts. Each SQL file is retained for
30 days. An empty script or missing artifact fails the job.
These scripts are review artifacts generated from the current migration sets.
Realtime's API startup project includes a private EF design-time reference so
the tool can load its context factory, matching the other API projects.
`Planora.Migrator --all` applies those sets through EF rather than reading the
uploaded SQL files. Artifact generation is not proof of a successful production migration.

## OpenAPI Artifacts (per PR)

[OpenAPI](../.github/workflows/openapi.yml) runs manually or on pull requests
to `main` or `develop` touching `BuildingBlocks/**`, `Services/**`,
`GrpcContracts/**`, `.config/dotnet-tools.json`, `.spectral.yaml`,
`Directory.Packages.props` or the workflow itself. Each job extracts
`swagger.json` with `dotnet swagger tofile` for one HTTP service. Review all
six artifacts (Auth, Category, Todo, Messaging, Realtime and Collaboration)
within the 30-day retention period.

The CLI finds `SwaggerHostFactory.CreateHost()` in each API assembly. This
host registers the same MVC controllers, filters and Swagger settings as the
running service through `Program.RegisterHttpApi`. It never starts a listener,
waits for infrastructure, applies migrations or subscribes to messages.
Extraction requires no database credentials. Test service startup, migrations
and readiness independently. The workflow checks the JSON with
`jq -e '.openapi and .info.title and .paths'` after extraction.

Before extraction, each job checks the six-service matrix, including the
project, database and connection string key. The Swagger CLI version must
match the API package. A database creation error stops extraction. The
OpenAPI 3.0 document must identify the expected API and include an HTTP
operation with a response description or reference. Spectral blocks errors.

The OpenAPI workflow starts PostgreSQL, Redis and RabbitMQ service containers.
For `rabbitmq:3.13-management-alpine`, both the ping and the AMQP listener
check on 5672 run as `rabbitmq` from the first probe. This prevents a root
probe from creating the broker cookie on a fresh volume. The two commands
share a 24-second timeout. The 60-second start period lets the broker warm up
without delaying a successful check.

To verify a single document from the repository root with the pinned CLI
restored and a Release build available, run this in a fresh shell.

```powershell
$env:DOTNET_ROLL_FORWARD = 'Major'
dotnet swagger tofile --output "$env:TEMP/planora-category-$([Guid]::NewGuid()).json" Services/CategoryApi/Planora.Category.Api/bin/Release/net10.0/Planora.Category.Api.dll v1
```

`PlanoraSwaggerSchemaIdTests` checks the CLI factory convention, assembly
isolation, service titles, versions, response metadata and schema identifiers.

After extraction every artifact is linted by **Spectral** (`@stoplight/spectral-cli`) against the ruleset declared in [`.spectral.yaml`](../.spectral.yaml). The CI step runs with `--fail-severity=error` so contract-stability rules (`oas3-schema`, `operation-success-response`, `path-keys-no-trailing-slash`, `oas3-valid-media-example`, `oas3-valid-schema-example`, `operation-operationId-unique`, `operation-operationId-valid-in-url`) gate the merge. Documentation-friendliness rules (`info-description`, `operation-description`, `tag-description`, `oas3-parameter-description`) are downgraded to `hint`: they surface in the job log so reviewers see the gaps, but do not block the merge while controller XML doc coverage is incomplete.

Schema ids are sanitised at extraction time by `PlanoraSwaggerExtensions.SanitizeSchemaId` — closed-generic CLR FullNames like `PagedResult\`1[[FriendDto, Planora.Auth.Application, Version=1.0.0.0, …]]` are collapsed via a regex replacement of every non-alphanumeric-or-dot character into a single `_` so the resulting `$ref` is a valid URI-reference fragment and Spectral's `oas3-schema` accepts it. Determinism and round-trip are pinned by `tests/Planora.UnitTests/Services/Infrastructure/PlanoraSwaggerSchemaIdTests.cs`.

Spectral lints each generated document. Compare the JSON artifacts across runs
to check for removed properties, renamed schemas and other breaking changes.

## What The Tests Cover

Confirmed test areas from file paths:

| Area | Examples |
|---|---|
| Building blocks | result model, pagination, specifications, dependency waiter, domain primitives |
| Auth | validators, token service, password validator, password reset, login/register/logout lifecycle, users, sessions, 2FA, friendships, controllers, gRPC |
| Todo | command/query handlers, hidden/viewer state, repositories, mapping, specifications, gRPC clients |
| Category | domain behavior, handlers, validators, repositories, gRPC |
| Messaging | domain, send/get messages, validators |
| Realtime | controllers, notification/sync handlers, task-branch authorization, gRPC, connection/read-store infrastructure |
| Collaboration | comment aggregate, validators, comment handlers and integration-event consumers |
| Error handling | middleware and integration-style error response behavior |
| Frontend | API interceptors, CSRF, auth store, todo types/sorting, category filter, UI components, app pages |

## Coverage Configuration

Backend coverage:

[`coverage.runsettings`](../coverage.runsettings) collects Cobertura and JSON
and skips auto-properties, test assemblies and the listed library, generated,
migration and startup paths. Neither the file nor the CI job imposes a
numeric .NET coverage threshold.

Frontend coverage:

Vitest skips the local `frontend/.cache/` directory during test discovery.
Run `npx vitest list --filesOnly` from `frontend/` to check which files the suite
will execute if a test appears twice.

[V8 coverage settings](../frontend/vitest.config.ts) include TypeScript and
TSX under `src/` except `src/test/**` and `src/**/*.test.*`. The global floor
applies across the covered source. Group thresholds apply in addition.

| Scope | Lines | Functions | Branches | Statements |
|---|---:|---:|---:|---:|
| Entire frontend | 88% | 81% | 79% | 85% |
| Outside `src/app` and `src/components/todos/edit-todo-modal` | 85% | 85% | 85% | 85% |
| Task editor | 79% | 64% | 67% | 73% |

Route groups have their own limits in `coverage.thresholds`. The `*` segment
matches the literal `(app)` directory because picomatch treats parentheses as
a pattern group. Check the glob against changed paths when moving a component.

A threshold sets a minimum. To detect a drop above that minimum, compare
the current report with the baseline for the same scope. For a change
to a critical path, inspect the affected branches in `frontend/coverage` and
the assertions covering them. Compare runs using the same include rules,
coverage provider and test selection. The configured 15-second test timeout
applies even when instrumentation slows a jsdom render.

`TodoApiTestFactory` runs Todo API in ASP.NET Core TestServer, replaces persistence
with EF InMemory and substitutes gRPC/RabbitMQ/Redis dependencies. Each factory instance has an
in-memory database of its own, deleted when the factory is disposed: xUnit runs test classes that
take the factory as a class fixture in parallel, and with one shared name the first class to
finish wiped the rows the others were still using. These tests
exercise middleware and HTTP behavior but do not establish PostgreSQL transaction,
query-translation, production Redis stamp-check or real-gateway correctness. Its
`CreateGatewayClient()` is a simulated client, not a running Ocelot gateway.

The substituted Redis multiplexer returns a successful absent security stamp for
ordinary JWT validation. Removing it would correctly reject authenticated requests
under the production fail-closed contract. An HTTP regression keeps the same valid
JWT across healthy lookup, simulated lookup failure and recovery, expecting
`200 → 401 → 200`; the hook is not bypassed for the business-error scenarios.

## CI Checks

`.github/workflows/ci.yml` runs documentation, backend, and frontend checks.

The backend job tests launcher settings, local volume selection and publish
boundaries with separate PowerShell processes. Offline CI checks can be run
from the repository root with Python 3.11+ and Node.js 22.

```powershell
python -I -B -m unittest discover -s .github/scripts -v
node --test --test-concurrency=1 .github/scripts/nuget-vulnerability-report.test.mjs
```

Both live RabbitMQ restart phases require a fresh TRX with exactly one pass
for the expected test. Conflicting counters, duplicate results, runner
errors, missing reports and skipped tests fail the job. The reports remain
under `coverage/backend`. The frontend job also checks the disposable
Compose configuration before linting.

The documentation job runs the checker tests, dependency audit, Markdown link
checks and lint. In a disposable checkout, use the following commands at the root.
The dependency audit contacts the configured registry.

```powershell
npm --prefix tools/docs ci --ignore-scripts
npm --prefix tools/docs test
npm --prefix tools/docs audit --audit-level=high
npm --prefix tools/docs run check
```

The [link checker](../tools/docs/README.md) uses Git-listed paths. Validate
external references and commands inside examples separately.

Backend (with a `postgres:16-alpine` service container and `PLANORA_TEST_POSTGRES` set, so the retention
policies run live — see "Retention policies on a real PostgreSQL"):

```powershell
dotnet restore Planora.sln
dotnet build Planora.sln --no-restore --configuration Release -warnaserror
dotnet test Planora.sln --no-build --configuration Release `
  --collect:"XPlat Code Coverage" --settings coverage.runsettings `
  --results-directory ./coverage/backend -- RunConfiguration.TreatNoTestsAsError=true
```

The frontend CI job runs an isolation test before linting. It requires Docker
Compose with `!reset` and `!override` support and starts no containers.

```powershell
Push-Location frontend
npm ci
node --test e2e/compose-isolation.test.cjs
npm run lint
npm run type-check
npm run test:coverage
npm run build
Pop-Location
```

Branches configured in the workflow:

- `main`
- `develop`
- `audit/**`
- `fix/**`

Pull requests target `main` or `develop`.

Each E2E job checks its shard number and the six-row matrix before startup.
The HTTP overlay supplies the broker health check. The workflow requires
HTTP 200 from the gateway, all six service probes and Mailpit.

`.github/workflows/e2e.yml` runs both Playwright projects on path-filtered pushes to
main, pull requests to main/develop, and manual dispatch. Push and PR paths match. It starts the Docker stack using temporary
environment secrets, waits for gateway health, installs Chromium, builds and
starts Next.js and runs `node e2e/run-ci.cjs`. Artifacts can include redacted
startup diagnostics, failure PNGs and numeric card geometry frames. CI cleans
up the frontend, containers and `.env.e2e`. The suite runs in
six shards, each with its own Docker stack and a 75-minute limit.
The time limit covers setup, stack startup and test execution. Test counts
alone cannot predict runtime. The compact rail cases are independently
shardable with a 900-second timeout per case. The full motion regression
matrix allows 30 minutes and disables retries. For a timeout, inspect the
last executed case and service health before changing the test budget.

A step with `always()` summarizes skipped tests, retried tests and retry
attempts from private Playwright JSON.
Only numeric aggregates are published; the raw report is deleted. Missing or invalid
reports are marked unavailable rather than reported as zero skips/retries.
The config itself has no `webServer` launcher. The reachability hook fails when
the required frontend cannot be reached; inspect test totals before calling a run complete.
See [`frontend/e2e/README.md`](../frontend/e2e/README.md) for full local setup.

## Mutation Testing

Mutation testing (Stryker.NET) measures how effectively the tests detect
deliberately introduced faults. It is set up as a local tool and a config
file, and is run on demand (it is too slow for every CI push):

```powershell
dotnet tool restore
dotnet stryker
```

Two scoped configs ship with the repo. Run each individually:

```powershell
# Hidden-shared-todo factory and viewer-state resolver.
dotnet stryker

# Auth security modules (PasswordValidator, TwoFactorService,
# RecoveryCodeService).
dotnet stryker -f stryker-auth.json
```

Only `stryker-auth.json` currently declares ignored `string` and `statement`
mutations; the default config does not. Both use high/low/break thresholds of
90/80/70. Reports are written to the git-ignored `StrykerOutput/` directory.
Mutation testing runs on demand. Record the revision, selected scope, ignored
mutations, surviving cases and date when reporting a score.

## Security Checks

`.github/workflows/security.yml` runs:

- Gitleaks secret scan;
- CodeQL SAST (`csharp` and `javascript-typescript`, `security-extended` queries);
- Trivy IaC/Dockerfile misconfiguration scan;
- NuGet vulnerability scanning for every solution project, including transitive dependencies
- blocking `npm audit --omit=dev --audit-level=high`;
- advisory full dependency audit with counts in the job summary;
- weekly scheduled run on Monday at 02:00.

CodeQL and Trivy publish SARIF results to the repository Security tab.

Both NuGet jobs require JSON v1 with `--vulnerable --include-transitive`
and exactly one entry per project in `Planora.sln`. The parser resolves
project paths relative to the solution directory, even when the tracker
writes the raw report to `RUNNER_TEMP`. Incomplete reports and warnings
or errors in the JSON log fail validation before any issue update.

The Security job uses `--check` and fails on any advisory. The nightly tracker
updates only an issue with the exact title, GitHub Actions bot author and
tracking marker. If the title matches only unrelated issues, the job fails
without creating a duplicate. Only a complete clean scan can close the issue.

The tracker uploads the validated report. Its JSON, the step summary and
the issue body use solution-relative paths and omit package feed URLs,
scanner logs and advisory URL queries and fragments. The tracker suppresses
raw GitHub CLI errors. The scanner's stderr goes directly to the runner log.

[Dependabot](../.github/dependabot.yml) checks frontend npm packages,
GitHub Actions and Docker image references on a weekly schedule. The root
NuGet entry sets the version-update pull request limit to zero. The separate
NuGet scans above check for known vulnerabilities.

## Manual QA Checklist

Use an isolated stack, synthetic accounts and a local mail sink. Identify the
build, browser, viewport and test data. Record expected and observed behavior,
including failures and untested cases. Keep user data and tokens out of reports.

### Auth

- Fetch CSRF token.
- Register a user.
- Log out.
- Log in with `rememberMe=false`.
- Reload browser and confirm session behavior.
- Log in with `rememberMe=true`.
- Trigger refresh by expiring/clearing access token state.
- Change password.
- Request password reset.
- Enable/confirm/disable 2FA.
- Revoke one session and revoke all sessions.
- Open `/profile` on desktop and mobile widths and verify the profile center tabs, identity form, security panels, sessions, login history, friends, and admin-only section remain reachable.

### Todos And Categories

- Create category.
- Create todo with category.
- Create todo without category.
- Update title, description, estimated-completion date/interval, priority and status.
- Verify interval start after end is rejected, and clearing the interval stays
  cleared after reload. `expectedDate` is a legacy DTO field, not the editor's
  current date-picker input.
- Complete todo and verify completed view.
- Delete todo.
- Delete category and verify todo behavior after category deletion.

### Friend Sharing

- Create two users.
- Send friend request by email.
- Accept request.
- Share a todo.
- Confirm shared todo appears to friend.
- Confirm viewers cannot rename/rewrite the parent task, and can only use their
  allowed worker, personal category/hide/completion and branch/subtask actions.
- Confirm an owner's global completion prevents a viewer reopening the task;
  duplicate makes a fresh task instead.
- Hide shared todo as viewer and verify redaction.
- Reveal shared todo and verify details reload only after explicit action.

### Messaging / Realtime

- Send message to another user.
- Load messages with pagination.
- Open realtime connection and verify active connection count.
- Send notification to current user.
- Verify admin-only endpoints reject non-admin users.

## Writing New Tests

| Change type | Add/modify tests |
|---|---|
| Command/query handler | backend unit test under matching service folder |
| Controller route/contract | controller test and API docs update |
| Middleware/error mapping | `tests/Planora.ErrorHandlingTests` |
| EF repository/query behavior | repository or infrastructure tests |
| Frontend API client behavior | `frontend/src/test/lib` |
| Frontend component behavior | `frontend/src/test/components` or `frontend/src/test/app` |
| Frontend hook behavior | `frontend/src/test/hooks` — mount the hook in the configuration its callers use, not the simplest one that compiles |
| Auth store/session behavior | `frontend/src/test/store/auth.test.ts` |
| Todo sorting/filter/type behavior | `frontend/src/test/utils` and `frontend/src/test/types` |

## Known Test Gaps To Watch

These are documentation observations, not claims of missing tests after running coverage:

| Area | Why it is risky |
|---|---|
| Browser-rendered breadth | Existing UI specs cover sign-in/register/recovery/verification, profile rename and basic task-page entry. They do not cover every branch reply, autosave, ownership, viewport or failure state. |
| Full multi-service integration breadth | The e2e suite covers auth/todos/sharing/hidden, but messaging/realtime and admin flows are not covered end-to-end. |
| Production smoke tests | The repository has a production baseline, but no deployment environment smoke workflow. |
| Relational persistence | Many backend repository/factory tests use EF InMemory. Retention, reviewed schema guards and the newer scoped Auth/Todo/Collaboration/outbox suites run on disposable PostgreSQL; neither set proves every runtime transaction or crash/replay boundary. Local broker tests require an opt-in fixture. CI provides a disposable broker and runs the two restart tests separately. |
| Excluded frontend source | Route pages and the task editor have explicit directory-specific ratchets in addition to the global gates; inspect their behavioural coverage independently. |
| Session transitions | Friend/affinity/author-name regressions cover account changes, logout and late reads. Keep auth timer tests aligned with session transitions and verify long-lived reconnect recovery against real services. |
