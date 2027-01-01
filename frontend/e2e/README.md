# Playwright E2E

Two projects in [`playwright.config.ts`](../playwright.config.ts) share this
folder. The config does not start servers; prepare the stack before running tests.

| Project | File pattern | Driver | Required service |
|---|---|---|---|
| `api` | `*.api.spec.ts` | `APIRequestContext` and Chromium for avatar and QR decoding | Gateway at `E2E_API_URL`, default `http://127.0.0.1:5132`, plus backend dependencies and Mailpit |
| `ui` | `*.ui.spec.ts` | Desktop Chrome / Chromium | Next.js at `E2E_FRONTEND_URL`, default `http://127.0.0.1:3000`, plus gateway/backend stack |

The defaults are one worker, `fullyParallel: false`, a 180-second test timeout,
a 10-second expectation timeout and two retries on CI (zero locally). Some
specs override these settings. The full motion regression matrix has a
30-minute test timeout and disables retries. Auth setup
respects one `Retry-After` cooldown of up to 61 seconds plus a 100 ms margin
before retrying a rate-limited request. A missing header defaults to 60 seconds.
Production rate limits remain unchanged. Failure screenshots go to
`test-results/playwright`; trace and video recording are disabled. Local HTML
reports in `playwright-report` are private and may contain disposable credentials
or action links. Do not publish them.

The HTTP test overlay runs the AMQP listener check as `rabbitmq` so early
diagnostics cannot leave root-owned credentials on a fresh volume. The first
minute allows for a cold boot. Clients can start as soon as the check succeeds.

## Local setup on Windows

Use a disposable checkout on a dedicated machine or runner with no existing
Planora stack. These tests create accounts and persist fixture data. The base
Compose file has fixed container names and host ports: a different `-p` project
name alone does not isolate it. If a stack is already running on this machine,
ask its owner for coordinated overrides before starting anything; do not reuse
its environment file, containers, volumes, servers or real credentials.

Check the Docker context and start with clean terminals. Inherited environment
variables can override file settings. Use a fresh project name even when no
containers are running, since stopped stacks can leave named volumes behind.
Commands below start from that disposable repository root. Use separate
PowerShell terminals for the server and test runner. Create a fresh `.env.e2e`
from `.env.example`, configuring fresh fixture values for the required database,
Redis, RabbitMQ, JWT and service-key settings. Generate the mandatory SMTP
password in the backend terminal without printing it:

```powershell
$fixtureRoot = (Get-Location).ProviderPath
$fixtureEnv = Join-Path $fixtureRoot '.env.e2e'
if (Test-Path -LiteralPath $fixtureEnv) {
    throw 'Choose a fresh disposable checkout before creating E2E configuration.'
}
[IO.File]::Copy((Join-Path $fixtureRoot '.env.example'), $fixtureEnv, $false)
# Configure fresh fixture credentials in .env.e2e before starting the stack.
$e2eSmtpBytes = New-Object byte[] 32
$e2eSmtpRng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $e2eSmtpRng.GetBytes($e2eSmtpBytes) } finally { $e2eSmtpRng.Dispose() }
$env:E2E_SMTP_PASSWORD = ([BitConverter]::ToString($e2eSmtpBytes)).Replace('-', '').ToLowerInvariant()
```

Terminal 1 — backend:

```powershell
$project = 'planora-e2e-' + [guid]::NewGuid().ToString('N')
if ((Get-Location).ProviderPath -ne $fixtureRoot) { throw 'Return to the disposable checkout' }
$fixtureHash = (Get-FileHash -LiteralPath $fixtureEnv -ErrorAction Stop).Hash
$compose = @('compose', '-p', $project, '--env-file', $fixtureEnv,
    '-f', 'docker-compose.yml', '-f', 'frontend/e2e/docker-compose.http.yml')
docker @compose up -d --build --wait
if ($LASTEXITCODE) { throw 'Check the disposable services before testing' }
docker @compose ps
if ($LASTEXITCODE) { throw 'Cannot confirm disposable stack status' }
Invoke-WebRequest http://127.0.0.1:5132/health
Invoke-WebRequest http://127.0.0.1:8025/livez
```

`docker-compose.http.yml` is the disposable HTTP/SMTP test overlay: it allows
Auth cookies over loopback HTTP, adds the local browser origins to gateway CORS,
disables retention in the six APIs and configures Auth to send real SMTP mail to Mailpit. The Mailpit v1.31.4 image
is pinned by digest, its API is published only at `127.0.0.1:8025`, and SMTP is
not published to the host. SMTP authenticates with the random fixture password;
plaintext transport is limited to this disposable test network. The sink has
no configured external relay. Production cookie defaults, CSRF validation and
rate limits remain unchanged; this overlay is not a deployment configuration.
Fixture names use alphabetic text to satisfy the registration validator.

Terminal 2 — frontend:

```powershell
npm ci --prefix frontend
Push-Location frontend
npx playwright install --with-deps chromium # first run / after Playwright upgrade
Pop-Location
$env:NEXT_PUBLIC_API_URL = "http://127.0.0.1:5132"
$env:NEXT_DIST_DIR = ".next-e2e"
npm --prefix frontend run build
npm --prefix frontend run start -- -H 127.0.0.1 -p 3000
```

Use a production build for production CSP/chunk/hydration behavior. Development
mode has different HMR and rendering timing. A build replaces its output directory;
do not build into the directory a running production server is serving.

Terminal 3 — tests:

```powershell
$env:E2E_API_URL = "http://127.0.0.1:5132"
$env:E2E_FRONTEND_URL = "http://127.0.0.1:3000"
$env:E2E_MAILPIT_URL = "http://127.0.0.1:8025"
npm --prefix frontend run e2e

# Or choose a project / one browser spec:
npm --prefix frontend run e2e -- --project=api
npm --prefix frontend run e2e -- --project=ui
npm --prefix frontend run e2e -- --project=ui auth-login.ui.spec.ts
npm --prefix frontend run e2e:report
```

After the run, stop the frontend in its terminal, then stop only the disposable
stack using the same backend terminal and configuration:

```powershell
& {
    if ($project -notmatch '^planora-e2e-[a-f0-9]{32}$' -or $compose[2] -ne $project) {
        throw 'Check the original disposable Compose project before stopping it'
    }
    if ((Get-Location).ProviderPath -ne $fixtureRoot -or $compose[4] -ne $fixtureEnv -or
        $fixtureEnv -ne (Join-Path $fixtureRoot '.env.e2e') -or
        (Get-FileHash -LiteralPath $fixtureEnv -ErrorAction Stop).Hash -ne $fixtureHash) {
        throw 'Check the original disposable checkout and configuration'
    }
    docker @compose down
    if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Check the disposable project before cleanup' }
    Remove-Item -LiteralPath $fixtureEnv -ErrorAction Stop
    Remove-Item Env:E2E_SMTP_PASSWORD
}
```

The suite does not delete every fixture account/task. Keep its remaining data
inside the disposable environment.

### Isolated local ports and container names

For a separate local project use the third file
[`docker-compose.isolated.yml`](docker-compose.isolated.yml) with the two
files above. Use Compose with support for `!reset` and `!override`. From the
repository root run `node --test frontend/e2e/compose-isolation.test.cjs`
first. It renders two isolated projects, a broker health check fixture and
four invalid configurations using generated settings in temporary directories.
It checks Compose configuration without starting a daemon or a broker.

Use a disposable checkout, a clean terminal and fresh fixture credentials as
above. Keep all three files in the order shown for every Compose command.
Choose three distinct, free ports. Keep the same run ID until teardown.
The following replaces the backend startup commands.

```powershell
$env:E2E_RUN_ID = [guid]::NewGuid().ToString('N')
$project = "planora-e2e-$env:E2E_RUN_ID"
$env:E2E_FRONTEND_PORT = '42130'
$env:E2E_GATEWAY_PORT = '42132'
$env:E2E_MAILPIT_PORT = '42134'
if ((Get-Location).ProviderPath -ne $fixtureRoot) { throw 'Return to the disposable checkout' }
$fixtureHash = (Get-FileHash -LiteralPath $fixtureEnv -ErrorAction Stop).Hash
$compose = @('compose', '-p', $project, '--env-file', $fixtureEnv,
    '-f', 'docker-compose.yml', '-f', 'frontend/e2e/docker-compose.http.yml',
    '-f', 'frontend/e2e/docker-compose.isolated.yml')
docker @compose config --quiet
if ($LASTEXITCODE) { throw 'Compose configuration rejected' }
docker @compose up -d --build --wait
if ($LASTEXITCODE) { throw 'Check the disposable services before testing' }
$todo = @(docker @compose ps -q todo-api)
if ($LASTEXITCODE -or $todo.Count -ne 1 -or $todo[0] -notmatch '^[a-f0-9]{12,64}$') {
    throw 'Expected one running disposable Todo container'
}
```

Only Gateway and Mailpit publish host ports, both on IPv4 loopback.
Compose owns the names of the containers, network and volumes. The overlay
disables automatic restarts. Never print or publish the resolved configuration
with credentials. In the frontend and test terminals use the matching URLs.
Set the frontend variables before building and keep them for startup.

```powershell
$env:E2E_FRONTEND_URL = 'http://127.0.0.1:42130'
$env:E2E_API_URL = 'http://127.0.0.1:42132'
$env:E2E_MAILPIT_URL = 'http://127.0.0.1:42134'
$env:NEXT_PUBLIC_API_URL = $env:E2E_API_URL
$env:API_GATEWAY_INTERNAL_URL = $env:E2E_API_URL
$env:NEXT_PUBLIC_API_SAME_ORIGIN = '1'
```

Use a dedicated NEXT_DIST_DIR for both build and start. Start Next.js with
`npm --prefix frontend run start -- -H 127.0.0.1 -p 42130`. To exercise the
outage case in the test terminal, set E2E_DISPOSABLE_PROJECT to the exact
value of `$project` and E2E_DISPOSABLE_TODO_CONTAINER to the value of
`$todo[0]` from the backend terminal. The test verifies ownership and running
state before stopping the service. When the test restarts Todo, it waits up
to 60 seconds for an authenticated read of the fixture through the gateway
before attempting cleanup. An HTTP 502 during cleanup still fails the test.
The broker health check waits for the AMQP listener on port 5672 so the
first consumers can connect on a cold start.

After stopping Next.js, run the cleanup block above in the original backend
terminal with this run's three-file `$compose` array. The project volumes retain
test data. The default CI workflow uses its own two-file setup.

## Authentication fixtures and prerequisite failures

[`ui/_helpers.ts`](ui/_helpers.ts) registers users through the API, obtains a CSRF
cookie/header pair, and reads verification/reset links delivered by Auth to
Mailpit through [`_email.ts`](_email.ts). The helper matches the fixture recipient,
message subject and action-link origin/path. The application logs only the
server-defined email subject and stores token hashes; E2E does not extract secrets
from logs or production mailboxes.

| Setting | Default | Meaning |
|---|---|---|
| `E2E_API_URL` | `http://127.0.0.1:5132` | Gateway for API setup and API project |
| `E2E_FRONTEND_URL` | `http://127.0.0.1:3000` | Browser target and frontend reachability probe |
| `E2E_MAILPIT_URL` | `http://127.0.0.1:8025` | API of the disposable SMTP sink |
| `E2E_SMTP_PASSWORD` | required, no default | Fresh random SMTP credential used by the Compose overlay and Auth sender |
| `E2E_DISPOSABLE_TODO_CONTAINER` | optional | Todo container for the explicit outage investigation |
| `E2E_DISPOSABLE_PROJECT` | required with outage container | Declared disposable Compose project; inspect must match project/service labels and running state before stop/start by immutable ID |

UI files call `requireFrontendReachable()` before running. An unreachable frontend
or a final non-2xx response fails the probe. Required services cannot silently turn a run
green through skipped tests. The probe alone does not prove that the complete
frontend/backend stack is healthy. Reset/verification flows also require Mailpit
and successful SMTP delivery. Inspect test totals and the process exit code.

## Scope of the suites

Distinguish a real service response from a controlled browser response.
For example, [cold session restoration](ui/session-restore.ui.spec.ts)
exercises a real gateway rate limit on the disposable stack. The separate
[two-tab check](../../tools/ui-audit/session-isolation.mjs) supplies its own
refresh responses and belongs outside the Playwright totals.

| Refresh result in a newly opened tab | What to check in the original tab |
|---|---|
| Network failure or a generic 503 | The open task draft keeps its value and accepts more input |
| 401 or 204 | The session ends and the draft is no longer visible |

In all four controlled cases the new tab attempts one refresh and cannot
display the protected editor. These cases do not exercise the server's
cookie handling or the live rate-limit recovery path.

`auth-todos-sharing-hidden.api.spec.ts` covers registration, email verification,
friendship creation and shared tasks through the gateway. It checks anonymous
access denial, separate category lists and the viewer's task category before
assignment, after hide/reveal and after clearing it. The owner's category must
survive those changes.
Tracked UI specs cover login, registration, password recovery, email verification,
profile rename and task-page entry/create-panel reachability. They do not cover
every branch reply, ownership, realtime reconnect, accessibility or responsive state.

[The task-page test](ui/tasks-page.ui.spec.ts) saves a category through the API
after login, navigates to a fresh tasks document and opens New task immediately.
It selects the saved category on the first opening, checks that the title and
selection survive Escape, and expects one successful category read in that document.
The fixture keeps login data in memory and uses the existing Retry-After helper.

`friendship-chat.api.spec.ts` registers two verified users and decodes the issued
PNG in memory using a blank Chromium page and the test-only `jsqr` package.
The expected origin comes from `E2E_FRONTEND_URL`. The test checks the fragment
without opening the link. It covers explicit consent, replay, Markdown replies,
read position, task cards, personal counts and matching lists for both users.
It then revokes access, reconnects the pair and checks an old tab against the
new conversation. Blocking, unblocking and revoking a second code finish the flow.
Keep screenshots, traces and videos off for this scenario.

`frozen-audience.api.spec.ts` creates four real verified users and covers frozen All friends snapshots, explicit refresh, child inheritance, direct/gRPC comment access, immediate revocation, cleanup and re-friending, plus retained SignalR sockets and durable notification boundaries. `avatar-native-upload.api.spec.ts` uploads a real PNG through the gateway and verifies all three stored WebP variants with browser decoding and a spoofed MIME rejection. These flows require the real disposable services and never mock API access decisions.

`ui/insights-interaction.ui.spec.ts` checks chart, map and table sizing,
keyboard access and daily selections. `ui/chat-invitation.ui.spec.ts` covers
a delayed direct share, a single card delivery, avatar rendering and a live
update while typing. It also checks that the notification leaves the mobile
composer accessible. Both use browser fixtures with intercepted APIs.

`ui/dialog-motion.ui.spec.ts` checks rapid re-entry on the completion control
and the status pill’s hover and keyboard states. It tests the filter and confirmation dialogs with
mock API responses in both motion modes. Playwright advances the page clock
through each interaction and the settling window. The exit also uses a Web
Animation on the document timeline. The test pauses that animation and seeks
it on each frame using its own start time and playback rate. This keeps the
original keyframes, easing and JavaScript deadline in sync on busy workers.

The pre-input sample is excluded. The test requires at least three mounted
samples, an intermediate opacity and a monotonic fade. Recorded times are
virtual. Measure physical frame pacing separately with a live clock.

`ui/motion-geometry.ui.spec.ts` is included in the UI project and covers
create-panel focus, task-card controls and navbar geometry in a real browser.
Its rail matrix uses two fresh verified accounts and real friendship, task, worker,
viewer-preference, comment and notification APIs. It measures `/tasks` (including
its completed preview), `/dashboard` and `/tasks/completed` at widths 390, 768,
1280 and 1600 with DPR 1, 1.25, 1.5 and 2, on first/repeated mounts and settled,
card-hover, completion-hover and eye-hover states. Hidden cards are revealed
through the UI before their open rail is measured. Only page-filtered states
are marked N/A: completed cards on Dashboard and active cards in the archive.

The assertions measure the circle border-box, the actual 44px pseudo-element
hit targets, a shared x centre for the eye and completion control, the 23px left /
22px bottom eye insets, no hit-target intersection, preserved circle spring,
minimal 160px short active cards, unchanged hover/repeat heights and zero layout
shift during each settled control-hover window, after programmatic scrolling and
the fixed-bar morph have finished. They do not assert zero CLS for
initial document loading, navigation or explicit expansion. The matrix's local
480-second test budget and 300-second setup budget allow real Gateway `Retry-After` cooldowns (at most one
UI retry per load). Fixture unread delivery may wait up to 125 seconds through a
genuine Gateway cooldown; production limits remain enabled and no API routes are
mocked. The helper observes both direct Gateway and same-origin frontend proxy responses. Failures other than a captured 429 are not retried by this helper. The
long matrix renews its own fixture through the real Auth refresh endpoint before
each case, carrying only its latest cookies/CSRF/bearer in memory; access-token
lifetimes remain unchanged.

Each matrix case saves `card-geometry.json` under its Playwright output path with
rects, browser version, measured layout-shift totals, cooldowns and explicit N/A
reasons. The droplet check also saves `droplet-frames.json`, sampled after RAF
writers with actual timestamps. Neither artifact contains fixture tokens, cookie
state or account credentials.
Its discovery does not establish that its assertions passed; inspect the run summary.

The compact-card/notice follow-up adds:

- `ui/expanded-card-geometry.ui.spec.ts`: 15 real API states (13 active, two completed), including one/two/three-line titles, description/date combinations, Expected/delay, wrapped shared metadata, urgency/overdue, in-progress, foreign shared and collapsed cards. Eight width/DPR combinations measure Tasks, real Dashboard pages and Archive on first/repeated mounts, hover and round-trip resize. JSON records content/rail rectangles, overflow, collisions, layout shifts and column-height spread.
- `ui/compact-rail.ui.spec.ts`: shipped public TodoCards at four widths and DPR 1/2, repeated mounts, breakpoint resizing, stationary control targets and settled hover CLS; owner/shared real-height frame samples, rapid toggles/focus and reduced motion. It waits for ancestor entrance scale to settle before checking the 44px targets. Rapid-toggle/focus and reduced-motion checks are separate. The strict instantaneous-height assertion under reduced motion passes in Chromium too (its expected-failure annotation was removed on 2026-10-27), and public readiness waits up to 75 seconds for the sandbox, the auth limiter's Retry-After included. Public fixtures complement live-service coverage.
- `ui/task-height-motion.ui.spec.ts`: real owner/shared tasks on Tasks/Dashboard, per-frame card/next-row/pager tracking, the bottom card in the tallest dashboard column, and FPS/long-task telemetry with 60+ real tasks. Movement FPS and overlapping long tasks use the measured height-transition interval; the complete RAF-window FPS is recorded separately. Unsupported browser metrics are explicitly annotated. A glide must contain a measured intermediate height; an instantaneous snap cannot pass just because RAF was delayed.
- `ui/notices-errors.ui.spec.ts`: actual task completion and deferred DELETE/Undo, eight-second pointer/keyboard holds, one successful DELETE after expiry, and DELETE plus GET404 after dismiss/Escape/swipes, six distinct notices from real UI mutations that exercise collapsed three/expanded five notice limits and newest-at-bottom order, mobile dock clearance, public/authenticated 404 navigation, private missing branches, static-chunk investigation (Retry recovery is asserted only when the real SegmentScene is reached) and offline investigation. Optional outage coverage requires `E2E_DISPOSABLE_TODO_CONTAINER` and `E2E_DISPOSABLE_PROJECT` naming its declared disposable environment; it verifies the declared disposable project/service labels, running state and immutable container ID before stopping, and restarts that same ID in finally. Console errors and real prerequisite failures remain visible.

The global-error document also has a direct Vitest render/recovery regression in
`src/test/components/global-error.test.tsx`. Local cross-browser runs use a
separate temporary configuration; do not interpret default UI-project discovery
as Firefox/WebKit execution. Dated results and remaining limitations are recorded
in `docs/testing.md`.

The separate [design reference](../../docs/design-system.md) scripts use fixture-backed
browser routes. Their visual measurements complement these tests and do not
replace real-service end-to-end checks. See
[`docs/testing.md`](../../docs/testing.md) for coverage scopes and dated results.

## CI

[`.github/workflows/e2e.yml`](../../.github/workflows/e2e.yml) starts Docker, waits
for configured health endpoints, installs Chromium, builds/starts Next.js and runs
both projects on path-filtered pushes to `main`, matching pull requests to
`main` or `develop`, and manual dispatch. The six jobs each use
`--shard=N/6` and a 75-minute job limit. From `frontend/`,
`node e2e/run-ci.cjs` streams child
stdout/stderr line by line. It masks action-link tokens, friend-code fragments,
JWTs, chat context, statistics headers and sensitive JSON fields. A job stopped
by its time limit still shows the tests it ran.
Each shard stops with a failed status after its first definitive failed test
(`--max-failures=1`, retries retained); the other shards continue. A successful
run still executes every assigned test. A failed early run leaves later tests
unexecuted and cannot establish a complete pass.

The wrapper checks the private JSON report before returning success. A shard
must contain at least one test. Each reported test must finish with its expected
outcome, either immediately or after a retry. The summary still identifies flaky
tests. It checks each outcome count against the individual test records and
requires consecutive attempt numbers starting at zero. Only skipped tests can
have an empty attempt list. An inconsistent report shows **Results unavailable**.
Missing reports, global errors, skips and incomplete attempts fail the job.
Use the Playwright CLI directly for discovery and for local investigations where
a required service is unavailable. Record any skipped cases separately.

The two serial geometry suites can land on separate shards. The public
notice tests can also run separately from the authenticated notice suite,
which keeps its actors and cleanup together. Each shard still has one worker.
After changing suite boundaries, run `npx playwright test --list --reporter=json`
and compare the IDs with the union of the six `--shard=N/6` lists.
Each shard should contain tests and each ID should appear exactly once.

Use the same revision, Playwright version, projects and selection flags for
discovery and execution. Check the six summaries from the same commit and
workflow attempt. Each selected test contributes one final outcome, even
when it runs more than once. For example, a test that passes on its third
attempt adds one flaky outcome, one retried test and two retry attempts.
Do not add those retries to the test count.

Check that expected, flaky, unexpected and skipped outcomes add up to the
selected total. Record global errors separately. A green run can include
flaky outcomes. Counts alone cannot prove the identity of every executed
test. If case-level traceability matters, compare the discovered IDs with
the private execution records before they are discarded.

CI generates no HTML report, trace or video. It uploads failure PNG screenshots
(one artifact per shard) and, for failed stack startup, a separate bounded diagnostic
artifact with Compose state, container health and startup logs. Generated disposable
credential values are redacted before any diagnostic file is written; incomplete
redaction inputs withhold those logs. Mail bodies, Mailpit data, environment files
and raw diagnostic output are not published. Cleanup stops the frontend and disposable
containers and removes `.env.e2e`. The workflow's browser
cache behavior is defined by its actual steps; npm caching alone does not prove
that downloaded browser binaries are cached.

A separate geometry artifact admits only `real-hide-frames.json`,
`real-height-frames.json`, `bottom-card-hide.json` and `bottom-card-pager.json`:
numeric measurements, booleans/nulls and fixed fixture labels. Adjacent request logs,
content-bearing motion matrices and the full Playwright JSON report stay private.

The motion regression matrix keeps both the RAF and ResizeObserver measurements
in its numeric evidence. When Masonry updates layout after RAF, the observer
updates the measurement for the same frame before paint. The pre-action baseline
and the geometry tolerances are preserved. The full matrix runs by default.
It tracks the same following card through the final height frame. Masonry may
move that neighbour to a different column after the documented settle period.
The separate live height spec also samples the restack before paint. It checks
the follower while the measured card and neighbour keep their placement, since
the list may reorder a card when it is hidden.
The `keyboard-near-bottom` scenario uses a 390 × 540 viewport. It reaches the
expander with Tab and positions the button's lower edge 70px above the bottom
before measuring Enter. The test still requires a fully visible toggle in the
last 100px and checks animation, scroll direction, displacement and focus.

For a targeted reproduction on disposable services, set `E2E_MOTION_SCENARIO`
to a scenario name from the spec and run that spec through `e2e/run-ci.cjs`.

Each CI shard owns a `planora-e2e-ci` Compose project on its dedicated runner. Retention
is disabled for these API/UI fixtures; PostgreSQL retention policies have separate backend
integration suites. The HTTP test overlay disables the external compromised-password lookup
and sends email only to Mailpit. CI explicitly enables the genuine Todo outage case: the
test verifies project/service labels and the immutable container ID before stop/start.
