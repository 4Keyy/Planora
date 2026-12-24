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
node tools/ui-audit/branch-touch.mjs --base http://127.0.0.1:23000 --channel msedge
node tools/ui-audit/focus-scan.mjs --base http://127.0.0.1:23000 --channel msedge
```

The branch check uses mock data and touch input at 320, 390, 768 and 1440 CSS pixels.
It checks the centre and edges of controls, edits and cancels, then replies to a message
and a subtask. Delete controls receive a trial tap only. No account is needed.

The focus scan exits with code 1 for a missing indicator or incomplete traversal. A redirect,
missing fixture content, zero stops, a repeated control or the 500-stop limit makes a route
incomplete. Its CLI tests serve local HTML and require a Playwright browser.

```powershell
$env:PLANORA_TEST_BROWSER_CHANNEL = 'msedge' # omit for Playwright Chromium
node --test tools/ui-audit/focus-scan.test.mjs
```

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
