# Interface Checks

Run from the repository root using the frontend's installed dependencies.

| Tool | Purpose | Prerequisite |
|---|---|---|
| `static-scan.mjs` | Visual-system inventory | Source files |
| `contrast-scan.mjs` | Palette contrast | Design tokens |
| `a11y-static.mjs` | Accessible-name and keyboard checks | Source files |
| `class-audit.mjs` | Classes without emitted CSS | Production build |
| `live-scan.mjs` | Routes, viewports and fixture datasets | Running frontend, Playwright browser |
| `branch-touch.mjs` | Branch hit targets and touch interactions | Local frontend on 127.0.0.1, Playwright browser |
| `branch-activity.mjs` | Subtask completion attribution after duplicate titles, renames, late activity and deletion | Local frontend on 127.0.0.1, Playwright browser |
| `branch-layout.mjs` | Full author names, phone scrolling, quote navigation, live quote edits and detachment with a draft at 320, 390 and 1440 px | Local frontend on 127.0.0.1, Playwright browser |
| `new-task-recovery.mjs` | First-open categories and sharing after a failed read, plus late renames in New Task and Search | Local frontend on 127.0.0.1, Playwright browser |
| `notification-pages.mjs` | Delayed hydration and login, shared foreground reads, refresh of a background snapshot, unread count after 429 and focus, queued retry cancellation on Escape, pagination after 503 and keyboard focus after marking all read or opening a general notification | Local frontend on 127.0.0.1, Playwright browser |
| `notification-reconnect.mjs` | Reconnect with the bell open, repeat delayed pushes during list refresh and after Mark all read, verify row order, card badges, replayed read confirmations, unread descriptions and request counts | Local same-origin frontend on 127.0.0.1, Playwright browser, simulated socket and HTTP |
| `session-isolation.mjs` | Draft in a signed-in tab during a second tab's cold restore with a 503, network failure, 401 or 204 | Local frontend on 127.0.0.1, Chromium |
| `session-tabs.mjs` | Concurrent session restore, rotating HttpOnly test cookie, 429 and logout | Local frontend on 127.0.0.1, Chromium with Web Locks |
| `system-notifications.mjs` | Active task clicks and dismissal on logout from another tab | Local frontend on 127.0.0.1, Chromium |
| `card-visibility.mjs` | Keyboard focus after a failed hide on Tasks and Dashboard, including moving away during the request | Local frontend on 127.0.0.1, Chromium |
| `search-timing.mjs` | First and repeated search openings | Local frontend on 127.0.0.1, Chromium |
| `search-cold-input.mjs` | Immediate typing during a delayed search script and delayed results, stable field and backdrop | Local production build on 127.0.0.1, Chromium |
| `search-lists.mjs` | Loss of access during reconnect and on duplicate live updates, delayed pages, early Enter, 429/503 retry, shared Retry-After from Tasks to search, hidden and deleted rows, preview scrolling by mouse and keyboard, focus and typing across the 767/768 px boundary, selected tabs on small screens, a scrolled list reopened mid-fold | Local frontend on 127.0.0.1, Chromium, simulated socket and HTTP |
| `profile-friends.mjs` | Profile to search during a 429, failed lists and manual recovery at 390 and 1440 px | Local frontend on 127.0.0.1, Chromium |
| `search-motion.mjs` | Exit geometry, focus, scroll restoration, early paste and viewport changes during collapse | Local frontend on 127.0.0.1, Chromium |
| `category-motion.mjs` | Category editor exit after grid reflow or wheel input, pending edits during deletion | Local frontend on 127.0.0.1, Chromium |
| `search-render.mjs` | Compare the settled dialog with and without motion on the same display | Local production build on 127.0.0.1, Chromium |
| `search-compare.mjs` | Compare complete paired search timing samples | Node.js and two JSONL datasets |
| `focus-scan.mjs` | Reached focus indicators | Running frontend, Playwright browser |
| `lcp-probe.mjs` | Repeated page-load measurements | Running frontend, Playwright browser |
| `mock-api.mjs` | Deterministic browser fixtures | Imported by browser tools |

```powershell
node --test tools/ui-audit/mock-api.test.mjs tools/ui-audit/live-scan.test.mjs
node tools/ui-audit/contrast-scan.mjs
node tools/ui-audit/a11y-static.mjs
$env:NEXT_DIST_DIR = '.next-verify' # match the inspected build
node tools/ui-audit/class-audit.mjs
```

Use Node 24 for the fixture tests. They read the frontend's TypeScript schemas directly.
The profile fixture separates friends and incoming and outgoing requests. The task list
honours page numbers and sizes. The extreme dataset has 150 open and 50 completed items.
The fixture simulates reads and does not persist account changes.

Target an owned test server. Inspect each browser tool's options before running. Keep output
in ignored `test-results/` or outside the checkout. Record revision, environment, command and
reached scenarios. Static and fixture-based checks do not establish complete accessibility
conformance or real-service correctness.

For an isolated preview with the system Edge browser:

```powershell
node tools/ui-audit/route-states.mjs --base http://127.0.0.1:23000 --channel msedge
node tools/ui-audit/new-task-recovery.mjs --base http://127.0.0.1:23000 --channel msedge
node tools/ui-audit/notification-pages.mjs --base http://127.0.0.1:23000 --channel msedge
node tools/ui-audit/notification-reconnect.mjs --base http://127.0.0.1:23000 --channel msedge
node tools/ui-audit/session-tabs.mjs --base http://127.0.0.1:23000 --channel msedge
node tools/ui-audit/session-isolation.mjs --base http://127.0.0.1:23000 --channel chrome
node tools/ui-audit/system-notifications.mjs --base http://127.0.0.1:23000 --channel msedge
node tools/ui-audit/card-visibility.mjs --base http://127.0.0.1:23000 --channel msedge
node tools/ui-audit/branch-touch.mjs --base http://127.0.0.1:23000 --channel msedge
node tools/ui-audit/branch-activity.mjs --base http://127.0.0.1:23000 --channel chrome
node tools/ui-audit/branch-layout.mjs --base http://127.0.0.1:23000 --channel msedge
node tools/ui-audit/focus-scan.mjs --base http://127.0.0.1:23000 --channel msedge
```

The system notification check delivers a synthetic review event through the
SignalR client. It replaces the socket peer and the Notification API, simulates
an unfocused window, and checks both active navigation and cross-tab logout.
No real desktop notification or permission prompt appears.

The route check covers 44 cases in fresh contexts. Seven guest pages open signed
out and with an interrupted session check. Six private pages load fixture data,
show an empty state, wait for a held response, and recover after an interrupted
request or HTTP 503. It checks the main content on each route, including the
active list on Tasks and the identity and security summary on Profile.
Network failures affect API requests only. The script rotates three viewport
sizes and alternates motion settings by route. It prints a JSON line per case
and exits unsuccessfully if any case fails.

The New Task check opens a fresh browser context for each scenario at 320, 390
and 1440 CSS pixels. It holds the initial read until the picker is open, then
simulates a headerless 429 with a two-second delay or an error requiring manual
retry. Four consecutive category limits exercise all three automatic retries
and a manual retry during the final delay. It checks each interval, the recovered option, the
private selection, the typed draft and horizontal overflow. It never submits a task.
At 390 px on Tasks and 1440 px on Dashboard, it also creates a mock category
both before and after the first list arrives. Further reads receive a 30-second
429. The label and selected tile must reflect the creation immediately, with
the draft intact and just one list read and one write.
On the same routes a confirmed deletion must remove the selected tile and
clear the selection even when the subsequent refresh is limited. The check
keeps another tile and the title visible, and counts the DELETE and both reads.
At 390 and 1440 px the check also holds a category rename across navigation
from Categories to Tasks. It releases the save while the picker is open and
checks the new label, selection and draft without a second list read.

The notification check returns 429 with a JSON delay for the unread summary.
It restores focus and opens the bell during that delay, then returns 429 with
a Retry-After header for the list. Both reads must wait at least two seconds,
including the manual retry. A separate scenario verifies cursor navigation
and focus after a 503.

The branch check uses mock data and touch input at 320, 390, 768 and 1440 CSS pixels.
It checks the centre and edges of controls, edits and cancels, then replies to a message
and a subtask. Delete controls receive a trial tap only. No account is needed.

For search timings, run the same production build settings, machine and browser
on both revisions. Keep heavy jobs out of the measurement window. For example,

```powershell
node tools/ui-audit/search-timing.mjs --base http://127.0.0.1:23000 --channel chrome --width 1440
node tools/ui-audit/search-timing.mjs --base http://127.0.0.1:23000 --channel chrome --width 390
node tools/ui-audit/search-cold-input.mjs --base http://127.0.0.1:23000 --channel chrome
node tools/ui-audit/search-render.mjs --base http://127.0.0.1:23000 --channel chrome
node tools/ui-audit/search-render.mjs --base http://127.0.0.1:23000 --channel chrome --keyboard
node tools/ui-audit/search-lists.mjs --base http://127.0.0.1:23000 --channel chrome
node tools/ui-audit/profile-friends.mjs --base http://127.0.0.1:23000 --channel chrome
node tools/ui-audit/search-motion.mjs --base http://127.0.0.1:23000 --channel chrome
node tools/ui-audit/search-motion.mjs --base http://127.0.0.1:23000 --channel chrome --interrupt
node tools/ui-audit/search-motion.mjs --base http://127.0.0.1:23000 --channel chrome --stall
node tools/ui-audit/search-motion.mjs --base http://127.0.0.1:23000 --channel chrome --resize
node tools/ui-audit/category-motion.mjs --base http://127.0.0.1:23000 --channel chrome
node tools/ui-audit/category-motion.mjs --base http://127.0.0.1:23000 --channel chrome --stall
node tools/ui-audit/category-motion.mjs --base http://127.0.0.1:23000 --channel chrome --grid
node tools/ui-audit/category-motion.mjs --base http://127.0.0.1:23000 --channel chrome --search
node tools/ui-audit/category-motion.mjs --base http://127.0.0.1:23000 --channel chrome --quota
node tools/ui-audit/category-motion.mjs --base http://127.0.0.1:23000 --channel chrome --focus
```

`search-cold-input.mjs` holds the search chunk by matching the dialog and input labels
in the production JavaScript. The test starts typing without waiting for focus. It releases
the script first, then the two task responses. Keep this separate from timing samples
because it intercepts script downloads.

`search-render.mjs` catches text that stays blurry after the surface stops growing.
Run it once by click and once with `--keyboard` for Ctrl+K. Both paths check
the final corner radius against the browser's computed `rounded-xl` style.
It captures only the dialog, in memory, at 390 and 1440 px with full, empty and
unavailable task lists. A normal entrance and a reduced-motion entrance must end
at the same size. The check allows small raster differences. Fewer than 0.1% of
pixels may differ by more than 32 levels in any RGB channel. Run separately
from timings. This comparison cannot detect a defect common to both modes.

`search-motion.mjs` samples both the panel and Search on animation frames and inline style
changes. It checks the exit direction and final rectangle with a tolerance below one CSS
pixel at three widths. Reduced motion should fade in place. The last visible sample can
differ from the transparent endpoint. With the trigger moved, a wheel event during
the fold must leave the page in place. Another wheel event after detach must scroll it.
Geometry reads force layout, so run this separately.

Use `--interrupt` for Ctrl+K during a fold. The panel should reverse from its
current position, keep moving forward to rest and remember the trigger for
its next exit. The probe reads computed styles because native animations can
move the panel without changing the inline style.

Use `--stall` in a separate run to hold JavaScript animation callbacks.
Each viewport and motion setting runs twice. With native animation the panel
must finish the fold or fade even while callbacks are held. With the panel's
animation API disabled for one exit, the fallback timer must still remove it.
In both cases a fresh keyboard opening must start transparent, accept Tab
before the first frame and keep that focus when frames resume. Both modes
also verify focus restoration and scroll unlocking.

With `--focus`, the category check selects Description as soon as the portal
mounts, before the next frame. It verifies typing after the entrance and focus
return on Escape with ordinary and reduced motion.

`category-motion.mjs` holds the task counts while 48 fixture cards load at three widths.
It checks that the editor button appears before the response, that the count descriptions
arrive with the response and that the first four cards stay within one CSS pixel of their
original size and position. It then opens the second card and measures
the editor and the source card together while closing normally, after a viewport resize
and during a wheel event. The final rectangle must match the current card within one CSS
pixel. Reduced motion must fade in place. It also checks focus and scroll restoration.
The output includes gaps between samples and Chrome's long animation frames.
A separate `--stall` run holds JavaScript animation frames after the editor opens.
It requires the final invisible pose at the card (in place under reduced motion),
restored focus and unlocked scrolling. The regular run still requires intermediate opacity.
`tailGap` measures milliseconds from the last sample until the portal disappears,
including any wait for the fallback timer when no further frame arrives. In
normal motion the script confirms the same fixture deletion twice, holds the
response until another confirmation opens and checks that only one DELETE was
sent and that the second category's dialog stays open.
At 390 px a wider grid moves the sixteenth card offscreen. The check requires
one repositioning before the fold, stable geometry and a fully visible focus
target. At 1440 px two quick renames precede deletion. A late 404 for the first
save must leave the deleted category gone without another PUT or error toast.
Run separately from timing measurements because the geometry reads force layout.

The separate `--grid` run counts layout reads on the 48 card wrappers during
five open/close cycles per width. The measured interval starts on click or Escape
and ends when the dialog enters the matching state. The measurements exclude
the source surface inside the wrapper, which the editor needs for its trajectory.
Stable cards should require no layout reads during this interval.

The separate `--search` run holds a rename or deletion until a shared task
appears in search at each width. After the write succeeds, the row and its
search keywords must reflect the viewer's edit. Only the two original search
pages may be requested. The category editor's own filtered reads are separate.

The `--quota` run returns a 429 with a two-second Retry-After for the optional
category counts. The editor must appear during that interval. Both task pages
must wait for the deadline even though they use a different TodoApi URL.

Each timing run emits 40 JSON lines. Each scenario and input method starts in a fresh
browser context. Iteration 0 is cold for that context. Iterations 1–3 reuse it.
By default the browser process and server are shared. Add `--fresh-browser`
to launch a separate Chromium process per scenario and input method. This
avoids reusing GPU work across the ten first openings. To separate search
from the initial task page render, add `--settle-ms 750` (0 by default,
up to 10000). This wait applies only before iteration 0, after Search becomes
enabled. Compare runs with the same `freshBrowser` and `settleMs` fields.

Add `--trace-input` for a separate diagnostic run. Each record then includes
`keystrokes` for the seven synthetic letters. The script checks their event
order and stores timings only. `down`, `capture`, `bubble` and `up` are milliseconds
since opening. `wait` measures the interval from the browser's keydown timestamp
to the capture listener. The difference between `bubble` and `capture` includes
synchronous input handlers. Rendering can continue after that interval.
Compare traced runs separately because these listeners add work.

To diagnose time spent waiting for focus, run the same command with
`--trace-driver checked` and then `--trace-driver immediate`. Both enable
`--trace-input`. The latter types as soon as the opening action returns and
checks focus afterwards. Both still require the complete query and all seven
key events. The `driver` field uses milliseconds.

- `checkMs` measures time before calling Playwright's type method, starting
  after locating the field. In checked mode this includes the focus assertion.
- `typeMs` covers the entire type call, including browser work.
- `sendLow` and `sendHigh` estimate when the type call began relative to opening.
  The shortest of three clock probes after the frame sample bounds the offset
  between Node and the tab, assuming stable clocks over the sample.

Keep the two modes separate from each other and the standard benchmark.
These diagnostics never reduce the reported latency or change the p95 limits.

The fixture provides no tasks, a full search page, a delayed category or
friend read, or failures on both task reads. Hover preparation may precede
the click. The test waits for sign-in, opens by click or Ctrl+K, types
`flights`, clears and closes.

In the two delayed cases, the first response waits 600 ms after **both**
the request and the first opening action. A preload cannot use up that delay
during the settling period. Each record identifies this protocol with
`delayAfterOpenMs`. On the first opening of each delayed case, `dependency.start`
and `dependency.end` are the browser's Resource Timing start and response end
relative to the click or keydown. A negative start means preloading. The check
allows 2 ms for rounding and timer resolution. The three repeat openings reuse
the same read. Older datasets without this field delayed from request start
alone. Compare those only with each other.

`match` is the first sampled frame after the full query was entered where
the list text contains “Book the flights” and the task loading status has
cleared. It is absent if no such frame was seen in the sampling interval.
For runs with the new delay, `dependencyMisses` counts first openings where
no such frame preceded `dependency.end`, separately for baseline and candidate.
A missing match or a match at or after the response counts as a miss. This
measures the order of the sampled frames and responses, without inferring
why a frame was late.

Times are milliseconds relative to the click or keydown. `start` is measured
from the page time origin. `visible` is the first animation frame with a
nontransparent panel box. It does not measure physical display latency.
`focus` is the field focus event. `input` and `typed` include Playwright's
round trip to check focus and send keys. `rows` records list text changes once
task loading ends, including changes while typing. `lastChange` covers the first
second only. `long` records main-thread long task starts and durations. `frames`
records animation frame callbacks and `maxGap` includes the first frame.
Request counts are cumulative per context. Use the same scenarios, iteration
groups and nearest-rank percentiles when comparing builds.

For the search comparison, concatenate the 390 and 1440 samples for each build. Pass a build
label after each filename, or `-` for output without a `build` field. The
comparison requires all 80 openings in each group and the same Chrome version,
launch mode, settling time and input tracing. It checks request counts and
reports p95 increases over the greater of 16 ms and 10% of baseline. Exit 1
indicates an increase above that threshold, a candidate dependency miss
or invalid input. The first and
repeat groups have five and fifteen observations respectively, so their p95s
are maxima. For larger samples, append another four arguments per pair of runs.
Each run is checked separately before pooling its raw times. Two pairs give
10 first and 30 repeat observations per width and input method for each build.
Use independent runs of the same builds. The tool rejects repeated series and
reports sample sizes, medians and p95s for groups over the limit. A passing run
alone cannot establish sustained improvement.

```powershell
node --test tools/ui-audit/search-compare.test.mjs
node tools/ui-audit/search-compare.mjs baseline.jsonl - candidate.jsonl -
node tools/ui-audit/search-compare.mjs base1.jsonl A next.jsonl L1 base2.jsonl A next.jsonl L2
```

The focus scan exits with code 1 for a missing indicator or incomplete traversal. A redirect,
missing fixture content, zero stops, a repeated control or the 500-stop limit makes a route
incomplete. Its CLI tests serve local HTML and require a Playwright browser.

```powershell
$env:PLANORA_TEST_BROWSER_CHANNEL = 'msedge' # omit for Playwright Chromium
node --test --test-concurrency=1 tools/ui-audit/contrast-scan.test.mjs tools/ui-audit/static-scan.test.mjs tools/ui-audit/live-scan.test.mjs tools/ui-audit/mock-api.test.mjs tools/ui-audit/focus-scan.test.mjs
```

The class and accessibility scans accept the path to a separate frontend as the first
argument. The class scan indexes complete selectors in the generated CSS via PostCSS.
Accessibility failures affect the exit code. The advisory list covers backdrops,
controls outside the tab order and possible combobox options. Check those in a browser,
including focus movement and keyboard alternatives. Static matches cannot prove how
the widget actually behaves.

The token report retains unrounded ratios and the reverse palette under `textOnInk`.
The live scan composites sRGB text, ancestor backgrounds and opacity. Check `disabled`
for inactive controls. On a low reading it preserves the initial sample and records a
second one under `contrastRecheck` after one second to help identify transitions.
Gradients, images, blending and complex stacking contexts still need visual inspection.

The live scan creates a separate `test-results/ui-audit/run-<id>/` directory by default.
Screenshot paths are relative to the JSON report. Use `--shots` or `--json` for explicit
locations. Failed cells keep their mode and dataset. Check `measured`, `error` and
`screenshotError` before using the numbers. An incomplete measurement, missing screenshot
or empty route selection gives a nonzero exit code.

```powershell
node tools/ui-audit/live-scan.mjs --base http://127.0.0.1:23000 --channel msedge --set private --mock --only profile,branch --width 390 --modes
```

Focus contrast is a project check. [WCAG 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)
concerns obscured controls; [2.4.13](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html)
separately assesses indicator area and change of contrast. The script does not establish
either criterion completely.

Use [documentation checks](../docs/README.md) for links. See the
[design system](../../docs/design-system.md) and [test guide](../../docs/testing.md).
