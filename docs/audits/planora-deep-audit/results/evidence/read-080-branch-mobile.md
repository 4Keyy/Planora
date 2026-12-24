# Branch interaction regression · 2026-12-24

Baseline `9154aca4`, local checkout. Follow-up to READ-080-F2/F3/F4 (fixture and CLI repairs in
`22aaf379`, `03a3fffa`, `9154aca4`). The restored rich fixture exposes the real branch controls.

## Before and after

- At 320 CSS px the last card ended at x=263 but the two work controls reached x=390 and
  x=367. At 390 px they still reached x=390 and x=367 past x=333. The page itself did
  not overflow. A desktop deletion strip crowded the title and clipped the controls.
  Nested message actions were 20 by 20 and depended on hover.
- A single media subscription switches to a separate action row on narrow or touch layouts.
  Owner-only controls stay owner-only. Long bylines wrap. The mobile composer has a short
  prompt. At 320 px the work control now ends inside the card and the sample title
  fits in two lines. Desktop retains its hover strip and keyboard access.
- Enter/Escape during IME composition previously submitted or dismissed edits. Four affected
  test cases failed before the guard. The normal Enter, Shift+Enter and cancellation paths
  still work after composition. Escape in a nested editor stays there.
- The initial 120/360 ms follow-up scrolls overrode immediate manual reading. Chrome at
  1024 and 1280 px returned to zero distance from the bottom after a 180 px wheel event.
  On the final build the scroll positions after input and 700 ms later matched at 390 and
  325 px respectively, with 139 px remaining below after layout settled. At 1440 px the
  remaining distance was 180 px. Tests exercise wheel, touch, keyboard and no intervention.
  The automatic initial pin remains in place for readers who do not intervene.

## Reproduction and checks

Use Node 24, the locked frontend dependencies and an isolated production build on loopback.
No real accounts, writes to backend services or production traffic. The preview used Chrome
159 with HTTP fixtures and intercepted realtime transport. The 320/390/768/1440 checks use
touch emulation, including on the large viewport.

```powershell
node tools/ui-audit/branch-touch.mjs --channel chrome --base $preview
node tools/ui-audit/focus-scan.mjs --channel chrome --base $preview
node tools/ui-audit/live-scan.mjs --channel chrome --base $preview --mock --set private --width 390 --modes
```

- Hit-test 19 controls per width including the marker edges. Exercise edit/cancel and
  reply/cancel for both a subtask and a message. Delete uses a trial tap. The browser
  runner centres each control after Playwright auto-scrolls the 32 px marker into view.
- Keyboard scan across branch, dashboard, tasks, categories and profile reached
  74 + 36 + 45 + 17 + 48 = 220 focus stops with zero missing indicators or incomplete routes.
- TypeScript and ESLint with zero warnings passed. Production build and bundle guard
  passed at 807.20 KiB gzip, with zero source maps in static assets.
- The focused suite passed 135 tests in five files. Simulated timers in the new scroll test
  cover timeouts only. Faking animation frames had stalled exits in 12 later cases and
  was removed from this test before the passing run.

The final full Vitest run passed 2845 tests in 182 files. Coverage was 90.99% statements,
86.29% branches, 88.59% functions and 93.32% lines. The final hit-test passed twice
in succession.

This is local UI evidence. It does not certify physical touch devices, other browser engines,
database behaviour or delivery of realtime events. No schema or API changes. To roll back,
restore the previous branch components and their tests together. Keep the fixture checks.
