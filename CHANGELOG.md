# Changelog

All notable changes to Planora are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- The [official Planora MCP server](https://github.com/4Keyy/Planora-MCP) can start and stop with the Windows launcher. A verified Dot comment shows who requested it. Collaboration checks the signature, requester and task access before saving the message.
- Invite a friend from a private task and deliver an interactive card in chat. Clear earlier sign-ins from the profile while preserving security records.
- Explore the running total and deadline mix in Insights and jump to the busiest day in Focus.
- Direct task sharing is limited to 12 distinct non-empty friend IDs on create, audience update and duplicate; All friends remains unlimited. Requests above the limit return `400` (`InvalidArgument` over gRPC). Existing larger audiences remain readable and metadata updates and inherited sharing still work. Clients editing such an audience must reduce it to 12 friends or choose All friends before submitting the list.

### Changed

- Show the server's cleanup status in the archive and reconcile chats on live events. Reveal task actions in place and use browser-timed transitions for search and category dialogs.
- Task grids loaded after hydration measure cards at their actual column width on the first layout pass. This reduces stalls when the list arrives while you type in search.
- Reorganize maintained guides around setup, development and operations, add safe backup/recovery checkpoints, and check published Markdown files for broken local links and anchors in CI. Move reusable interface-check scripts to `tools/ui-audit` and keep generated reports and local working notes outside the published tree.
- Complete the migrator container's project/runtime dependencies, configure Realtime-to-Todo access, and include Realtime settings in the Fly secret matrix. Disposable E2E stacks disable retention and external password-breach lookup; outage tests verify ownership before stopping their selected test container.
- Resolve `follow-redirects` to 1.16.2 for [GHSA-mrwp-f3q8-3g9p](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p), retaining the existing Axios dependency.
- Friend, audience-affinity and author-name caches isolate data and pending reads by viewer. Account switches, logout and disabled pickers cannot display another viewer's warm data; settled reads and late enrichment cannot refill another viewer's names or overwrite a newer read.
- Tasks and Dashboard use urgent, priority, shared and regular bands, with open tasks before hidden tasks inside each band. Working tasks lead their own group, newer tasks win otherwise equal smart keys, and completed tasks stay last by completion time. Hidden urgent tasks precede open High-priority tasks even when nothing open is urgent. Dashboard's six-task server pages apply the same bands and viewer-hidden groups before pagination; a card opened from hidden keeps its position within its band. `utils/sort-tasks.ts`, `GET /todos`.
- Category picker: wherever a task picks its category (New task, the task editor, a task's page) the list is now a grid of tiles washed in each category's colour. Pointing at a tile warms it and lifts its icon, the chosen one carries a ring and a check in its colour, and the ring glides to a new choice. Typing finds a category from anywhere in the picker — case and accents ignored, names that start with the query first, the match underlined — the arrows walk the grid and Enter takes the best match; a name that is not there offers "Create “name”", which opens the compact form with the name filled in. Escape clears a search before it closes the picker. Choosing, No category, creating and deleting (New task panel) work as before. `popovers/category.tsx`.
- Task cards: a sparse open card is 148px tall instead of 160px (the control rail's floor is 106px, was 118px); the circle stays on the card's vertical centre and the eye in the bottom-left corner with the same insets, and the eye's 44px hit area moves 6px down into the padding so it still meets the circle's without overlapping. Cards with more content keep their height.
- Task grids deal near-equal columns left to right: columns whose bottoms differ by less than 24px are one row, and the leftmost of them takes the next card. A right column a few pixels shorter used to take it, and the card after it went left — the later task read first in what looks like one row. `ROW_PX` in `masonry-columns.tsx`.
- Who can see a task: the audience map opens a touch closer — 10% nearer than it did, framed on the first circle and its names rather than on the ring — and its − / Show everyone / + are folded into one round button in the corner: pressed, a strip slides out to the left and the tools come up into it one by one; a chevron folds them away.
- Task creation: C opens the existing New task panel on Dashboard and Tasks and requests title focus; Categories keeps C for New category. The physical key works across layouts and respects typing, IME, modifiers and overlays. Palette creation actions hand their title to the same panel, including after navigation to Tasks.

- Who can see a task: the audience map now seats friends on concentric circles — the first holds the people chosen and the closest of the rest, at most twelve, and the others fill the circles outward, evenly spaced. Choosing a friend from a far circle brings them in along the circles while the rest make room, inner circles first, and the view glides along if it had been moved away. The line to each person is a bowed thread that trails a moving seat and swings once, is drawn out of you with a ripple as it lands, and carries a point of light now and then; friends not chosen drift on their own slow loops. Direct sharing stops at 12 friends, as the server now requires: a counter shows how many are taken, the rest lock at the limit, and a refused press shakes and says why. The New task panel on the dashboard and on Tasks chooses its audience on the same map, without the "Share with" chips — the seats are the buttons there — in place of its old Share list. The landing page's first block uses the same threads and drift. `lib/audience-map.ts`, `components/ui/audience-motion.tsx`.
- Tasks: who can see a task is now chosen on the landing page's first-block circle, in the task modal and on a task's own page, in place of the Private/Friends switch and its check-box list. You sit in the audience ring; every friend has a seat around you, the ones you share the most with closest (`GET /todos/api/v1/todos/friend-affinity`), and choosing someone springs their avatar into the seat and draws the line to them. The map zooms around the pointer with the wheel, moves with a drag, pinches on touch and has − / Show everyone / + buttons; the page never scrolls along with it. Under it, the landing's "Share with" chips and the sentence say who can see the task. When editing All friends, pressing a selected friend removes that person from the selection. With 1–12 friends left, the task is shared directly with them. With none left, it becomes private. If more than 12 would remain, the map keeps All friends and explains the limit.
- Brand: the navbar's private-ring Wordmark is now the single project logo across favicon, bookmark/Apple/install icons and documentation. The SVG adapts to light/dark browser themes using ink/paper tokens; generated exports share the unchanged navbar geometry. README uses the mark above the product name.

- Keyboard: `1`–`5` set the priority of the task card under the pointer, on every screen that shows task cards — the dashboard, Tasks, the archive and the landing page's console — as well as of the row under the keyboard cursor; whichever was aimed last takes the key, and the owner's open cards are the only ones that do. The meter answers: its segments fill or empty one after another from the old level and its count rolls, and a key for the level the task already has ticks it instead of doing nothing. A priority key now sends `{ priority }` alone — shown on the keypress, one request per burst, saves in order, the server's level put back with a notice if one fails. The dashboard and the archive gained the list keys Tasks had (`J`/`K`, `Enter`, `E` into the title, `Space`, `Delete`); selection stays on Tasks. `lib/priority-keys.ts`, `hooks/use-priority-writer.ts`.
- Dashboard: the card keys live in a glass droplet in the bottom-right corner, drawn like the app bar. Pointing at it uncovers the word "Shortcuts"; pressing it springs the surface open from the corner into the landing console's eight keys, in its words, under "They work on every task card." The surface's own size moves while the content stays pinned where it rests, so nothing inside is stretched. The panel lights the row of a key that just did something, links to the full `?` map, closes from its ✕ or with Escape, and is a region rather than a dialog so the priority keys keep working while it is open. It replaced a **Keys** cap in the "Active tasks" heading that folded a full-width panel over the list. It is shown only where there is a hovering pointer and hides while a dialog owns the screen. The landing console's legend comes from the same component.
- Landing, block 7: the six reliability and privacy proofs are now shown one at a time. An index grouped under "Stays put" and "Stays yours" (a row of pills on a phone) drives one full-width stage; each proof the visitor runs gets a check toward "n of 6 tried", and every stage offers the next. The undo proof draws the request wire to a server counter, autosave strokes every key against the few saves, and the password timing adds what a million guesses would take on this device. The claims and the "Also true" facts are unchanged.
- Categories: new sheets for creating a category and for viewing an existing one. They are drawn as one pair: a hero washed in the category's colour, with the name and description in the create panel's naked fields behind a left rule, and swatches and an icon grid whose selection springs to the new choice. The new-category sheet grows out of the button that opened it, says "New category", previews the card it will become, and creates on **Create category** or Enter; the first key typed goes to the name. The existing-category sheet grows out of its card, lists the category's open tasks (each opens its branch) with how many are open and done, saves as you edit, and offers **Show in Tasks** (setting the Tasks filter to the category) and **Delete**. Other places that create categories are unchanged.
- Categories: the existing-category sheet lists the category's tasks exactly as the search does — "Open" by deadline and "Done", in the palette's own rows with the gliding, colour-glowing highlight, and hidden tasks blurred until reached for. The colour wheel now starts folded on every opening, also for a category with a custom colour, and closes again on a second press.
- Categories: "Create new category" in the task editor, on a task's page and in the New task panel opens a compact form built from the new-category sheet — the colour-washed hero, the naked name field, the same swatches, wheel and icon grid, type-to-focus and Enter to create — without the description or preview. The list and form slide past each other at one width. Popovers inside the task editor no longer run off a phone's edge.
- Category cards drop "No description" and show how many open tasks each category has, read once with the list from the new `GET /todos/api/v1/todos/category-counts`. The count is the active list's total for that category, so a friend's shared task counts under the category the viewer filed it in. When the count cannot be read, the cards show none rather than a wrong one.
- Notices: every on-screen message is now one kind of thing — an ink capsule in one stack at the bottom centre — where toasts used to be tinted cards in the top-right corner and undo a black bar at the bottom. The stack is a deck that fans out when pointed at or tabbed into, and every clock stops while it is read; the same message said twice is counted ("×2") instead of stacked; a notice can be flicked away, closed or dismissed with Escape, and the stack rises above quick capture and the selection bar instead of covering them. Undo is one of these notices: a ring drains with its five-second window, which now holds while you read it. `addToast` is unchanged for its callers.
- Error pages: an unknown address, a crashed screen, a lost connection and a task that is gone now each have a page in Planora's style instead of Next's bare "404 | This page could not be found." — an illustration in the completion circle's ink (the 404's zero is the circle: tick it to go home), what happened with the address or a copyable reference, and the ways out as a pile of task cards you can tick, pick up and toss. Offline, the page says so and retries by itself when the connection is back. The archive and the branch page gained the error boundaries the other signed-in pages had.
- Task cards: hiding or showing a card now glides its height — and with it the cards below, the grid and the pager under it — on the layout spring, while its two shapes cross-fade. On the dashboard the pager used to drop a card's height in a single frame when the last card in a column opened.
- Signed-in pages arrive instead of appearing. On the dashboard, tasks, the archive, categories, the profile and a branch, every block, card, line and chip comes in on one timeline per page, in reading order and by size: the page's main surface rises furthest and settles longest, a card less, a pill least, and text never scales. Figures still on their way wait in place rather than showing 0 and then changing ("You have 0 open tasks" became 12 a moment later); a placeholder shows only when a wait is long enough to notice, and fades out under the content instead of being cut; the profile's sections arrive as they are scrolled to, with their data fetched a screen ahead. The motion is opacity and the individual `translate`/`scale` properties on the compositor, decided once per page — a refetch or a filter never replays it — and under reduced motion everything is simply there. `components/animated/entrance.tsx`, tiers in `tokens.motion.entrance`; design-system § 9.13.
- Command palette: a task you hid can now be found by search, and is never recommended. Up next leaves hidden tasks out; a search finds one by its title, description, category or people and shows its row blurred, the task card's redaction at row size, until you point at it or move to it with the arrow keys — the top match of a fresh search stays blurred, with a preview that says "Hidden task" and how to reveal it. Revealed, the row cross-fades clear and the preview shows the task as usual, marked "Hidden"; a new query, tab or scope veils it again. The palette's task reads send `revealHidden=true`, so hidden rows arrive unredacted there only; the lists keep the redacted rows. Rows also mark who can see a task the way its card does: the open redaction ring and "All friends" on an all-friends task, the ring opened by the count beside named friends, and the share glyph beside "from …" on a friend's task; the preview's People names the same audience with the same marks. Rows still show no urgency. The Commands tab is now **Shortcuts** — it holds the views, the actions and the screens — and `>`, the empty field's rolling hint and the `?` map say so.
- Command palette (⌘K / Ctrl+K, and the app bar's search button): rebuilt. It grows out of the search button and folds back into it, and searches tasks — open and recently finished — categories, friends, six smart views (Overdue, Due today, This week, In progress, Shared, Urgent), every screen and the global actions. Nothing typed, it shows the views that have an answer as chips, what was opened last and the five most urgent open tasks. Typing ranks fuzzily and marks the matched letters; tasks also match by description, category and people; `#`, `@` and `>` limit the search to categories, people or commands, and each tab counts its results. Tab narrows into a category, a person or a view; Backspace and Escape step back out. A query that matches nothing becomes a task — quick capture opens with the text typed, also from screens without capture, which now wait for it on Tasks instead of losing the request. On a desktop a preview column describes the highlighted task in its category's colour; the footer shows only the keys that apply and presses them as they are pressed, and the `?` map gained a Search group. The palette also opens on a Cyrillic keyboard layout, and keys typed in it no longer reach the task list behind it.
- Added the list-only `revealHidden` opt-in for command-palette search: hidden rows retain their normal data and `hidden: true`, while access, paging and archive exclusions stay unchanged. Ordinary lists and detail reads keep the existing redaction rules.
- All friends sharing now freezes the current accepted circle on create, duplicate and an explicit private-to-public switch. Autosaves preserve that circle, new friends cannot read old tasks, public collaborator DTOs omit audience IDs, and content notifications require current friendship. Friendship removal consumes its cleanup event; re-adding the person does not restore old shares. Real API/SignalR tests cover accepted-before, accepted-after, removed/re-added and unrelated viewers, child inheritance, comments and retained sockets.
- Todo startup now uses the restored chronological migration chain and validates existing schema/history before adopting a proven model-created baseline. The additive snapshot migration and bounded backfill preserve creation times and existing data; unknown history, unsafe defaults/indexes and legacy comments stop startup before destructive changes. Creating a subtask dirties the tracked parent even on a repeated/backward clock tick so PostgreSQL xmin rejects a concurrent audience freeze and rolls back the child/outbox together.

- Notice copy: local titles use sentence case, stay within 40 characters and omit trailing punctuation; errors use "Couldn't …" with their full reason in the description. Single-task undo offers say "Task deleted"; message types and actions are unchanged.
- Notice polish: softer 28px corners, a subtle ink highlight and border, inset icon rings and rounded action/dismiss controls follow Planora's existing tokens. The deck, gestures, countdowns and store API are unchanged.
- Browser verification: expanded real-service card geometry, frame-by-frame height motion, 60-task telemetry, notice Undo/deck/dock checks and error-scene recovery investigations. The dated testing report records observed results and existing animation/browser limitations.

### Removed

- The floating quick-capture bubble, title-only popup and separate quick-capture submission path.

### Fixed

- Switching tasks preserves pending title and category edits on the original task. A late note response can no longer overwrite the next task's draft.

- New task refreshes stale categories on reopen after an interrupted read, even if a category was created in the meantime. Duplicate confirmations no longer restart the pending list request.

- Search keeps keyboard focus inside the palette when a scope chip or a **Show all** button is present.

- Dropdowns: Priority, Due date, Category and Share in the New task panel (Tasks and Dashboard), and the completed page's date filter, no longer show a scrollbar. Opening upward flashed one for about 100ms — the content's 4px entrance drift reached past the sheet's edge — and a sheet taller than the room on either side of its trigger (the calendar, mid-screen) was capped with a scrollbar for good. The sheet is now a clipping frame round its own scroller, and it opens wherever all of it fits: below, above, or laid over its trigger like a native select; only a sheet taller than the window scrolls. Measured at 1440×900, 1280×640 and 390×844, every picker opening up and down: no frame with a scrollbar. `useFixedPopoverPosition`, `.dropdown-frame`.
- Task grids: switching filters quickly could leave a full column, an empty one and a full one, and the order across columns stopped being the sort order, because a card stayed in the column it was first dealt to. Every card is now placed on one box by a transform and the grid re-deals in the list's order on every change, gliding each card from wherever it is — even mid-flight — to its new place; no column is left empty while one to its right has cards. Tab now follows the sort order too.
- Tests: `share-all-friends` stopped failing on "autosaves that payload" — the audience map's unmocked closeness request signed the test's store out, which switched the editor's autosave off.
- Local launcher: `Start-Planora-Local.ps1` no longer looks hung after "Stopping existing Planora processes". Its port checks called `Get-NetTCPConnection`, a CIM query that took ~8.5 s per call on a machine with a VPN and Docker/WSL adapters, twice for each of ~13 ports — 157 s of silence. They now read the OS listener table and one `netstat` pass; the step takes ~3 s and a `-SkipBuild` start ~52 s. `dotnet build-server shutdown`, which could wait forever on a wedged build server, now runs with a 20 s limit and, past it, the build servers are stopped directly. `scripts/PortChecker.psm1`, `Start-Planora-Local.ps1`.
- Categories: creating a category without picking a colour no longer fails. The dialog's default colour was the CSS variable `var(--pl-accent)`, which the Category API rejects (it takes a `#rrggbb` colour or none), so the request came back 400 as "Couldn't create category". A new category now starts on the first swatch, and editing a category that has no colour saves it as `null` instead of sending the variable.
- Task cards: hiding a friend's task on the dashboard left its card busy — the wait cursor, a disabled toggle, every press refused — until the page reloaded. The card's memo compared the task and its list state but not the new pending flag, and the viewer's hide ends without a new copy of the task, so the end of pending never reached the card. Every value that is not a callback is compared now. Found by the real-service motion suite.
- Reduced motion: a style change no longer shows its old value for a frame first. The reduced-motion rule gave transitions 0.01ms on every element, and as `transition-property` starts as `all`, every change became a transition that painted its starting value in the frame it started: a task card folded or opened in two steps (295 → 70 → 46, 46 → 271 → 295) with its new content in its old padding. Transitions now get no duration under reduced motion; keyframe animations keep 0.01ms, so the menus and dialogs that unmount on `animationend` still do.

- Task cards: opening a hidden task no longer ends in a jump. The card used to open at once with the copy the list had — no description, no dates — and glide to that height, then snap 135px taller when the rest arrived, then fly to its date's place in the list (up to 820px; on a phone the keyboard's focus dragged the page 800–2400px after it). The content is now fetched before the card opens: ahead of time for the owner's own task, when the pointer rests on the card, it takes focus or it is pressed, and otherwise beside the write instead of after it; a task with an audience, which the server only reveals once told, stays folded and pending until the write and the read are both back. The card opens once, at its full height, and keeps its place until something that decides its place changes. Content that still comes late is one more glide, never a snap. `hooks/use-task-visibility.ts`, `keepPlace` in `utils/sort-tasks.ts`.
- Dashboard and Tasks: hiding a card while scrolled down no longer pulls the page up under the reader. Scroll anchoring dragged the page by the card's whole height (62px in one frame, 204px at a quarter of the speed, 255px on a phone) and a page that became shorter clamped in a single frame; on the dashboard it ended at the very top. While a card changes height the page now holds still and the view moves only as far as it must — to the new end of the page, or to keep the folded row in view — on one critically damped glide that trails the card, the way the page lifts when New task closes. Any input hands the page back at once; reduced motion keeps the browser's own one-step behaviour. `lib/scroll-hold.ts`.
- Task cards: a card's height glide no longer skips. The glide's clock runs on the frames that are drawn, so a busy commit delays it instead of eating its first 66px (239px on a slowed phone), and a change of content mid-glide turns it from where it is, at the speed it has.
- Dashboard: changing page no longer makes the pager jump 329–632px. A skeleton of a different height used to swap in and out under the pager while the page scrolled to the very top. The cards now stay on screen until the next page is here — dimmed only if it is slow — then the new ones are dealt in, a beat apart, while the grid glides to their height and the pager rides along; the view glides up to where the list starts instead of the page top. The last page asked for is the one shown however the answers race, and a page that fails to load puts the pager back with "Couldn't load that page".

- Command palette: hidden tasks no longer reappear in Recent after being opened. Recent skips hidden and missing tasks and fills its four places from older history; Up next also excludes hidden tasks, while the Tasks tab, search results and scoped lists keep them available under the existing blur and reveal behavior.

- Landing task cards now show the Home category watermark and colour glow in the sharing demo, and valid category icons and colours throughout the keyboard sandbox. Every demo task response resolves current category metadata; hidden-list and detail projections match the API, including the palette’s `revealHidden` opt-in. Hiding the viewer copy clears the owner’s category fields.

- Landing seat rail: rapid drags, outside releases and repeated keyboard or pointer selections no longer amplify the ring's percentage-string spring velocity. The ring and fill share one clamped numeric seat position, with matching initial renders and instant reduced-motion positioning.

- Keyboard: with the cursor on a hidden card on Tasks, `1`–`5` sent the server's redacted copy back as the whole task — no description, no due date, no audience — and `Enter` or `E` handed that copy to the editor, whose first autosave would have done the same. The number keys now pass hidden cards by, and `Enter`/`E` open the card as a press on it does. `Delete` from the keyboard on a task the viewer does not own is dropped instead of being undone by the server five seconds later.
- Task cards: a sparse task is a small card again. Every open card had been held to at least 188px so the eye (hide) could sit in the corner under the centred circle; a title and a priority now make a 106px card. The circle stays on the card's vertical centre; the eye keeps its corner on cards tall enough for it (a body of 122px or more) and otherwise leads the chip row, measured before the first paint. The masonry deal now estimates each card from the same geometry, and the loading skeleton is an ordinary card rather than the floor.
- Profile: the Sessions, History, Friends and Admin sections said "No active sessions", "No login history" or "No friends yet" until their data came, and fetched it only once the section's top had been scrolled to within 150px of the window's top — so a last section too short to get there never loaded at all. Each now fetches when it comes within a screen of the viewport and shows a placeholder, not an empty state, until its first answer. Each section is also labelled by its heading for assistive technology: its `aria-labelledby` named an id no heading carried.
- Completed archive: a friend's shared or public task you completed only for yourself is now handled by automatic deletion like your own. It shows the "deletes in N days" countdown from the moment *you* completed it (its tooltip says it stays with its author), sorts and date-filters by that moment, and leaves your lists when the window ends — it used to show no countdown, sort by its owner's last edit, and, on a server started before the hidden-completion exclusion, stay in the archive as a "Hidden task" card. The list reports that moment as the row's `completedAt` while the owner has not closed the task. Completing a friend's task from the UI now also ends your participation in it (your worker row goes, as the status path always did), and a new retention policy, `TodoCompletedViewerReleasePolicy`, removes the worker rows older completions left behind, so owners no longer see a friend "in work" who finished months ago. A personal completion with no recorded time now counts as expired instead of staying forever.
- Categories: initial card entrances, position-only rearrangement, and editor opening/closing now follow the task motion presets. The full card opens its editor from the card's static geometry; New Category uses the task editor's centered fallback. Interrupted entrances and rapid reopening retain a continuous pose without changing dialog sizes or form behavior.
- Completed archive: retention-hidden shared/public tasks are excluded before counting and paging, while their personal completion stays set so they do not return to Active. The filter plate stays mounted when categories arrive late or fail; later requests keep the current cards while loading and cannot overwrite a newer date/page selection. Failed changes of criteria show the retry panel instead of displaying old results as the new selection.
- Account cleanup reliability: Auth now commits `UserDeletedIntegrationEvent` in its outbox together with account deletion, so a broker or Redis failure cannot lose the cross-service cleanup event. Avatar removal is attempted even when security-stamp rotation fails; physical retention keeps an account and its dependents until avatar cleanup succeeds, without blocking other accounts. Outbox dispatch now honours scheduled retry timestamps instead of exhausting the retry budget during a brief outage.
- Data retention configuration: Docker Compose now forwards every retention switch and window to all six backend services, including explicit `Enabled=false` and `DryRun=true` overrides. Intervals from 1 to 24 hours use a continuous UTC grid, so settings such as seven hours no longer shorten at midnight.
- Launchers: `Start-Planora-Local.ps1` and `Start-Planora-Docker.ps1` write a transcript plus one log per service on every start into `.\logs`, and nothing ever removed them — 253 files and 1.4 GB by October 2026. Each start now removes the logs older than 14 days; a log still being written is newer than that, and one that cannot be removed is left for the next start.
- Data retention: nothing past its window was ever deleted. Every service logged "Retention subsystem disabled (Retention:Enabled=false) — scheduler idle": the subsystem shipped with `Enabled=false` and `DryRun=true`, no environment ever switched it on, and an `.env` copied from `.env.example` switched it off explicitly — so completed tasks stayed in the archive months after it said "deletes today" and notifications from June stayed in the bell. It now runs by default, every hour (`Retention__RunEveryHours`, new, default 1; `24` restores one pass a day at `RunAtHourUtc`) and shortly after every start, so a task leaves within the hour its window ends. The deleted-account purge also removes each purged account's avatar tree. Every policy now runs live on PostgreSQL in a new test suite and in CI — until now they had only run in dry-run on EF InMemory, which stops before the delete — and all of them deleted exactly their window unchanged. **Breaking:** data past its retention window is now deleted. To keep everything set `Retention__Enabled=false`; to rehearse a change set `Retention__DryRun=true`. An older `.env` that still says `Retention__Enabled=false` or `Retention__DryRun=true` keeps retention off — change or remove those lines.
- Completed archive: the deletion badge counts calendar days in the reader's time zone. It rounded the remaining hours up, so it said "deletes tomorrow" for a task leaving that evening and "deletes today" only once the window had already passed.
- Account deletion: a deleted account's photo is deleted at once — nothing ever called `IAvatarStorage.DeleteAsync`, so it stayed reachable at its public `/avatars/…` URL for good — and the shares naming the account, its "in progress" worker rows and its per-viewer preferences on other people's tasks are removed with the soft-delete of its own tasks (Todo's `UserDeletedEventConsumer` used to return early when the account owned no tasks, and never touched those rows at all).
- New task panel: the Due date and Category clear buttons now replace the dropdown arrow in the same fixed slot instead of overlapping it. Clearing restores the arrow without resizing the plate or opening its picker; each clear action remains a separate keyboard-accessible button with a 44×44 hit area.
- Category filter: "Choose categories" no longer flickers once it has opened, and no longer reappears for a frame after it closes. It is now built on `Overlay`, and `Overlay` and `ConfirmDialog` fade their scrim and raise the dialog with CSS (`.backdrop-surface`, `.dialog-surface`) kept mounted by `useExitPresence`, instead of framer-motion, whose hand-off from the Web Animations API caused both frames. The filter also stops locking `<body>` itself, which never stopped the page behind it from scrolling.
- New task panel: the Priority, Due date, Category and Share pickers open centred under their own plates (on `/tasks`, the dashboard and phones) instead of hanging off the plate's left edge — or, for Share, its right edge. `DatePopover` gained the `align` prop the other pickers already had.
- Dropdowns: no dropdown blinks any more half a second after it opens, and none reappears for a frame after it closes. Every dropdown — the New task pickers, the task editor's pickers and attach menu, the archive's date filter, notifications, the account and phone menus, the Radix menus — now enters and leaves with one CSS motion (`.dropdown-surface` in `globals.css`, kept mounted by the new `useExitPresence` hook): the sheet unfolds out of its trigger, its rows pour out one after another, and it folds back faster than it came. The framer-motion springs they replaced overshot and settled in two waves, and framer's hand-off from the Web Animations API left each surface at its starting opacity for a frame after opening and at full opacity for a frame after closing.
- Dialogs: opening a task (or any dialog) no longer slides the page behind it 5px to the left. `useScrollLock` now locks scrolling on `<html>`, the element that scrolls, and no longer pads `<body>` by the scrollbar's width — `scrollbar-gutter: stable` already keeps that lane reserved, so the padding pushed the layout sideways. The lock also stops the wheel from scrolling the page behind a dialog, which the old `<body>` lock never did.
- Category cards: separate the moving wrapper from the clipped, rounded shadow surface to address reported black flickering dots beneath cards during rapid pointer movement. Cards now follow task-card motion and styling, with category-coloured hover glow, a desktop gradient delete panel, and a neutral mobile delete button.
- Share picker: manually selecting every current friend now switches to All friends in creation, the editor and its inline branch panel. Unchanged All friends tasks keep their public flag and unlimited worker capacity in owner payloads, so priority shortcuts no longer make them private and editor autosave starts from the correct baseline. The picker originally kept only the clicked friend (`a627208b`). The audience map superseded that interaction in `212bcf7c`. The unused FriendMultiSelect component has been removed.
- Command palette: concealed search results now expose only a generic hidden-task label to assistive technology until pointer or keyboard reveal. Reopening waits for fresh task visibility instead of replaying cached rows; failed reads retain Try again without restoring stale tasks.
- Realtime startup: a configured durable notification log now creates and prepares its PostgreSQL database before event subscriptions. Existing compatible model-created schemas keep their rows and unmanaged history; incompatible schemas and unknown migration IDs stop startup. Regression tests cover fresh startup, managed restarts, Docker's migration-less fallback, compatibility, drift and cancellation.
- Browser E2E: current Auth forms are tested through real SMTP delivery to a disposable, digest-pinned Mailpit sink rather than secret-bearing logs. The loopback HTTP overlay preserves production cookie defaults, CSRF protection and rate limits; fixtures honor one server `Retry-After` window and CI publishes redacted diagnostics and failure PNGs only. Registration now submits the confirmation required by the existing server contract, with client-side mismatch checks preserved.
- Docker Auth gRPC: Todo, Collaboration and Realtime now call a dedicated HTTP/2 listener on Auth port 81. REST stays on port 80; this fixes `HTTP_1_1_REQUIRED` failures when sharing tasks over the default cleartext Docker network.

- Cold session restoration now preserves CSRF HTTP status and waits one bounded `Retry-After` window before retrying a limited silent refresh, preventing reloads from redirecting to login over a transient gateway limit.

- Secret scanning now recognizes complete required SMTP variable references with spaced error messages; the active Email password rule still detects literal passwords.
- Avatar uploads now use SkiaSharp 4.153.1 with matching Linux native assets instead of the affected ImageSharp dependency. Actual input reads are capped at 5 MB, dimensions are validated before bitmap allocation, and fresh center-cropped WebP surfaces omit uploaded metadata while retaining the 64/128/512 variants, quality85 and immutable storage contract. Native Windows tests and a real Linux gateway upload/decode passed; the transitive NuGet scan reports no affected packages. The separate npm development-tool findings and full-graph security gate remain documented and enabled.
- Task card controls: the completion/take-it circle now stays exactly at the vertical centre, with the eye 22px from both edges and stationary 44px hit areas at least 14px apart. The visible circle retains its existing spring/tap motion; only short active cards grow to the necessary 188px minimum. Active/completed placeholders reserve their matching rail geometry, and All friends worker badges show a count without a misleading audience denominator. Real-service Chrome coverage spans three surfaces, four widths, four DPRs, first/repeated mounts and all supported states/hover phases; the original root card motion is preserved.
- Task card eye alignment: the eye now always shares the completion circle's x centre. Only sparse active cards reserve the necessary 160px minimum so both 44px hit areas fit without overlap; the existing card styling, motion, masonry algorithm and completed-card sizing are preserved.
- Notice accessibility: mark the positioning list as presentational so status/alert children keep their announcements without an invalid list structure; verified with axe on the production landing in Chromium and WebKit.

### Performance

- The editor skips a second render when the focus trap attaches. Updating one card's pending state no longer re-renders motion frames across the entire grid.

- Centred dialogs skip a layout measurement on open and reopen. A reduced-motion fade also skips the second trigger measurement after scrolling the trigger into view.

- Opening a task: the first open of a session appeared 300ms after the press however warm its code was, and now appears in about 20ms like every other. Each screen declared its own lazy import of the editor and the warm-up used yet another, so the bundler fetched the editor twice — the dialog still waited for its own copy — and `next/dynamic` (`React.lazy`) suspends on its first render even when the module is in memory, while React holds back what replaces a fallback for 300ms. One import (`edit-todo-modal/lazy.tsx`) now serves the dialog and the warm-up, which runs on every screen that opens the editor once it is idle or at the first press (`hooks/use-warm-editor.ts`), and a loaded editor renders at once. The dialog also grows out of its card on the compositor — one `transform` handed to the browser as a Web Animation — instead of on the main thread that is mounting it, where it stuttered at 83–100ms frames on a desktop.

- Switching between Dashboard, Tasks and Categories no longer holds a loading screen for a third of a second. The tabs prefetched only each route's `loading.tsx`, so every press showed it, and React keeps a boundary's fallback up for at least 300ms before revealing what replaces it, however fast the server was. The tabs (and the profile, as its menu opens) now prefetch their whole route — the pages fetch their data in the browser, so that is only their shell and code — and a press renders the page at once. Production build, Dashboard → Tasks: the page's heading appeared 342ms after the press before, 64ms after.
- Shared UI motion no longer resets animated opacity for a frame when Framer 11 cancels
  a completed native animation. HTML motion consumers now use a shared public `MotionValue`
  facade for opacity while retaining their existing springs, geometry and gestures. A paired
  production-build check of Dashboard, Tasks, Completed and Categories with rich/extreme
  fixtures recorded 559 opacity reversions before the change and zero after it. Final Google
  Chrome desktop/mobile, resize and reduced-motion checks also passed. This does not establish
  an FPS gain or resolve the separate reported black pixel, which did not reproduce in 504
  inspected frames.

### fix(categories): category sheets fold back into the button or card they came from (2026-10-28)

The category sheet closed the way the search used to: it scaled uniformly from its origin with a
floor of 0.55, so closing into the 191×44 New category button ended as a 484×417 box with its top
above the screen. The sheet now uses the search's container transform, moved into
`hooks/use-origin-morph.ts` so both share one geometry: it starts and ends as the button's or the
card's own rectangle and corners (`takeOriginShape` now carries the pressed element's radius), with
the content at its natural size, uncovered as the sheet grows and faded first on the way back. On a
production build the last visible close frame is 194×48 on the 191×44 button and 265×87 on a 258×80
card. Dialogs opened without an origin rise from 20px below at 95% as before.

### test(auth): the failed-restore report no longer counts other tests' events (2026-10-28)

"keeps the event, then sends it with the same user's next token" failed whenever a local gateway
was slow, down or rate limiting: earlier tests in `auth.test.ts` reported their restores for real —
the CSRF token was fetched from the gateway — and a report still on its way when the next block
stubbed `fetch` was counted there, four events instead of one. Every test in the file now has the
CSRF cookie and a stubbed `fetch`, so nothing leaves the test that started it.

### fix(palette): search folds back into its button and opens without a stall (2026-10-28)

Closing the palette sent it flying past the search button instead of folding into it: it scaled
the whole panel uniformly with a floor of 0.55, so it ended as a 445×333 box centred on a 98×44
button, mostly above the screen and under the bar. The surface now starts and ends as the
button's own rectangle and round ends — separate x and y scales, corners drawn per axis — while
the content keeps its natural size, is uncovered as the surface grows and fades first on the way
back; the button is measured again on close. The first opening after a load showed its first frame
210 ms after the click and then dropped frames (up to 190 ms each) as the rows arrived mid-spring;
the reads now start when the pointer reaches the button and the rows render as a transition. On a
production build (headless Edge, 1440×900) the first frame now comes 39 ms after the click (warm:
33 ms, was 86 ms), every warm frame is under 11 ms, and the last visible close frame is 103×48 on
the 98×44 button.

### fix(notices): notices leave on their own again (2026-10-28)

After a notice was closed from its own button (✕, Undo or Escape), every later notice stayed on
screen until it was closed by hand. The stack stops its clocks while it holds keyboard focus; the
closed notice took the focused button with it, and React runs no blur handler while it commits a
removal, so the stack stayed "focused" for good — and a mouse press on ✕ or Undo counted as focus
too. Now only keyboard focus (`:focus-visible`) holds the clocks, the stack re-reads where focus and
pointer are after every change, and focus on a closing notice moves to the next notice's ✕ or out
of the stack. `components/ui/toast.tsx`.

### fix(categories): New task has its categories from the first open (2026-10-28)

Opening New task right after the site loaded often showed no categories while the title,
priority and date worked, and they came back only after a reload. Every page read the category
list on its own when it mounted and swallowed a failure — a read that met a 429 or lost a race with
the session restore left the picker empty for the page's life. One list now serves New task, the
task editor, a task's page, the archive and the command palette (`hooks/use-categories.ts`): it is
read the moment the session is restored, shared by everyone who asks at once, kept in memory per
account for 60 seconds and revalidated with the old list on screen, retried after a lost
connection, a 5xx or a 429 (honouring `Retry-After` up to 10 s), and asked for again when New task
opens and it is missing or old. The Categories screen hands it what it reads and edits; signing out
drops it. Moving between pages no longer reads the list again, and the palette no longer reads it
on every opening.

### fix(rate-limit): every user gets their own allowance, two and a half times larger (2026-10-28)

The app answered 429 after 15–30 seconds of ordinary use. Every service ran `UseRateLimiter()`
before `UseAuthentication()`, so the limiter saw each request as anonymous and partitioned it by
the caller's address — behind the gateway that is the gateway's, so all users shared one bucket of
100 requests a minute per service. With the Redis backend the `planora:rl:global:<partition>` key
had no service in it, so that one bucket was also shared by every service at once. The Auth
service saw the gateway's address on refresh and login too, so everyone's token refreshes shared
one window.

- The limiter runs after authentication in all six services and in the gateway; the partition is
  the signed-in user (`u:<sub>`), the IP only for anonymous requests. A contract test fails if a
  `Program.cs` puts it back in front.
- Limits: 250 requests a minute per user per service and at the gateway (was 100 per IP), gateway
  `/auth/api/v1/auth/*` 60 per IP (was 30); policies `auth` 20, `login` 10, `register` 6, `data`
  125 per minute, `avatar-upload` 10 per hour, `client-errors` 50 per minute (were 10, 5, 3, 50, 5
  and 20).
- Redis keys carry the service: `planora:rl:<service>:global:<partition>` and
  `planora:rl:<service>:<policy>:<partition>`, the service being `RateLimiting:Scope` or the
  application name, lower-cased.
- A 429's `Retry-After` and `retryAfter` are the seconds left in the window that refused the
  request (60 only when the limiter cannot say), instead of a fixed 60.
- The gateway sets `X-Forwarded-For` to the client's address on the anonymous Auth routes
  (`/auth/api/v1/auth/*`, `/users/verify-email`, `/client-errors`), replacing whatever the client
  sent, so Auth's per-IP windows are per client wherever it trusts the gateway as a proxy
  (loopback by default, `ForwardedHeaders:KnownProxies` elsewhere).

`ServiceCollectionExtensions.AddConfiguredRateLimiting`, `Planora.ApiGateway/Program.cs`,
`RateLimitPolicyTests`.

### refactor(tasks): one way to name friends on task cards (2026-10-27)

Dashboard, Tasks and the archive each carried a copy of the code that puts a friend's name on their
public and shared tasks, and Dashboard's told the viewer's own tasks apart with an exact `===` where
the others used `sameUserId` (audit FE-24). `useAuthorNames` in `hooks/use-author-names.ts` now does
it for all three, each page keeping its own names as before, and the command palette's task rows
compare ids with `sameUserId` too. The server sends lower-case GUIDs, so nothing visible changes.

### refactor(tasks): one deletion for every page (2026-10-27)

Dashboard, Tasks and the landing console each built the undo window around a deletion with their
own copy, and three copies of "put the card back where it was" had drifted in how they clamped the
index (audit FE-24). `removeWithUndo` in `hooks/use-task-actions.ts` now holds the request, the
notice and the putting back when the server refuses; the archive's deletion after its dialog is
`remove`; and every list, the selection's batch included, restores cards with `putBack` in
`utils/todo-utils.ts`. Each page still decides what leaves its lists — Tasks keeps a completed card
until the server has deleted it — and requests, lists and notices are unchanged on every page.

### refactor(tasks): one duplicate and one set of editor saves for every page (2026-10-27)

Dashboard, Tasks, the archive and the branch page each duplicated a task and saved the editor's
changes and the viewer's own category with their own code (audit FE-24). `duplicate`, `save` and
`saveViewerCategory` in `hooks/use-task-actions.ts` now send the requests, keep the task's status on
a save, show a cleared category as cleared and say what happened; each page only puts the answer
into its lists. The branch page still opens the copy and reads its task again its own way, and
Dashboard's editor still reads "duplicate failed" when a copy fails. A save the server answers
without a task now fails on every page, as it did on Tasks. Requests, lists and notices are
otherwise unchanged; the landing console keeps its sandbox saves.

### refactor(tasks): one way to start and stop work on a task (2026-10-27)

Dashboard, Tasks and the branch page each took a task into work and out of it with their own code:
Tasks alone had it twice, on the card and in the editor (audit FE-24). `startWork` and `stopWork`
in `hooks/use-task-actions.ts` now send the owner's status change or the worker's join and leave,
and say what happened; each page passes its own wording — Dashboard's "Task taken" and "Left task",
Tasks' warning for a full task — and only puts the answer into its lists. Every page decides who
the owner is with `sameUserId`, as the audit asked; Dashboard's exact comparison agreed with it
for every id the server sends. Requests, lists and notices are unchanged on every page.

### refactor(tasks): one completion action for every page (2026-10-27)

Dashboard, Tasks, the archive, the branch page and the landing console each completed and reopened
a task with their own copy of the handler, and the copies had drifted (audit FE-24). They now share
`complete` from `hooks/use-task-actions.ts`: it picks the route (the task's status or the viewer's
own mark), refuses a task the author has closed before anything is sent, and says what happened;
each page only puts the answer into its own lists. The differences the pages always had — the
archive only reopens, the console only completes, the branch page reads a non-owner's own mark and
refuses only their reopening — are options where each page creates the hook, listed in
`docs/features.md`. Requests, lists and notices are unchanged on every page.

### fix(branch): a subtask can be deleted from the keyboard (2026-10-27)

A subtask's delete button existed only while the pointer was over the strip at the card's right
edge, so neither the keyboard nor a screen reader could reach it. The button now stays in the card,
parked outside the strip, as the last Tab stop after Reply and the work controls; reaching it
slides in the same red panel, and Enter or Space deletes. Pointer users see what they saw before,
since focus from a press does not hold the panel open, and only the task owner or the subtask's
creator gets the button.

### fix(security): the full dependency audit is clean (2026-10-27)

The full audit reported undici 7.30.0 — used only by jsdom in the unit tests — for one high and two
moderate advisories, and postcss-selector-parser 6.1.4, used by Tailwind 3, for a moderate one. The
undici override moves to 7.30.1 and postcss-selector-parser to 6.1.5, which fix them; the full
audit now reports no vulnerable package. The production graph was already clean.

### build(deps): react-hook-form 7.91.0 (2026-10-27)

The forms move to react-hook-form 7.91.0, the one update in Dependabot's regenerated group (#142)
that `main` did not already have. Every form test passes unchanged.

### build(deps): Next.js 16.4.3, jsdom 30 and the October 26 Dependabot updates (2026-10-27)

The frontend moves to Next.js and eslint-config-next 16.4.3, zustand 5.0.16, postcss 8.5.31 and,
for the tests, jsdom 30.1.3; the workflows move to checkout 7.0.1, setup-node 7.1.0,
upload-artifact 7.0.2 and CodeQL 4.39.1. Nothing in the app or its tests had to change.

### test(coverage): the pages and the task editor count, and cannot slip (2026-10-27)

The coverage report used to leave out every page and the task editor, so their tests were not
measured and their coverage could fall unnoticed — the dashboard had none. They are now in the
report, each page directory and the editor held at its measured level, while the rest of the code
keeps its 85% gate. New tests bring every page directory and the editor above 70% of lines.

### fix(profile): the button that accepts a friend request has a name (2026-10-27)

An incoming friend request's accept button was a check mark with no accessible name, so a screen
reader announced it only as "button" next to a properly named reject button. It is now "Accept
request from" and the person's name.

### fix(notices): closing the Undo notice deletes the task (2026-10-27)

Closing a "Task deleted" notice with ✕, Escape or a flick took it away but did not send the
deletion: reading the notices had paused its five-second window, and nothing resumed it. The task
was deleted only when you left the page, and closing the tab kept it. Closing the notice now
deletes the task at once.

### fix(dashboard): Try again brings the tasks back (2026-10-27)

When the dashboard could not read your tasks it offered **Try again**, but the retry only read the
tasks: "Couldn't load your tasks" stayed on screen until the page was reloaded. A page that loads
now replaces the message.

### chore(lint): accessibility rules in ESLint, and no warning passes (2026-10-27)

ESLint now runs jsx-a11y's recommended rules on the app, lints the tests with a lighter profile and
fails on any warning. The two filter captions of the advanced search name their button groups
instead of being labels for nothing, and the rest of what it found is either fixed without a visible
change or set aside on one element with the reason written next to it.

### fix(ci): the E2E suite finishes inside its time limit and shows its progress (2026-10-26)

No E2E run on `main` had finished: the single job reached its 30-minute limit about half-way
through the browser specs and was cancelled, and it printed nothing, because the runner held
Playwright's output until it exited. The suite now runs in four shards with a 45-minute limit
each, and the runner prints every redacted line as it arrives.

### perf(frontend): zod stays out of every page's first-load JS (2026-10-26)

The response contract check put zod into the API client, which every page loads, so each route
carried about 12.7 KB gzip more first-load JavaScript, and zod 4 would have made it 30 KB. The check
now loads its schemas with the first GET answer, and the schemas and the forms use `zod/mini`.
Routes without a form are back to their size before the check (dashboard 207.8 → 195.2 KB gzip,
landing page 217.6 → 204.9 KB); the four auth forms and the profile are 3.4–3.8 KB larger than with
zod 3, and every route is inside the bundle budget again.

### fix(security): zod 4.6.7 closes a memory-exhaustion advisory (2026-10-26)

GHSA-mrhx-c7xc-m3w5 (high) affects every zod release before 4.6.6 and has no fixed 3.x release, so
the production dependency scan failed. The frontend moves to zod 4.6.7 and `@hookform/resolvers`
5.9.2. Every form message and its order stay the same, and the response contract report now reads
the type it received from the body, because zod 4 issues no longer carry it.

### fix(todos): the New task request sends only what the server reads (2026-10-26)

Creating a task sent an empty `tags` list that the create command does not have and so silently
dropped. The field is gone from the request type and the panel, and a contract test now fails when
the create or update request carries a field its C# command does not bind.

### fix(gateway): the admin user list is reachable through the gateway (2026-10-26)

The profile page's admin section reads `GET /auth/api/v1/users`, but the gateway only routed
`/auth/api/v1/users/{everything}`, which needs a segment after `users`, so the list answered 404.
The gateway now routes the list itself, and a contract test fails whenever the client calls a path
the gateway does not route.

### fix(realtime): every notification push has the same fields (2026-10-26)

Notifications sent by an administrator or broadcast to everyone arrived without a title, a task or
a read state, so the client counted one more unread notification and had nothing to show for it,
and stored notifications named their time differently from what the API documents. Every push now
has the same fields; an ad-hoc notification shows its text as the title and belongs to no task.

### fix(friends): everyone after the hundredth friend appears (2026-10-26)

The friend list behind the audience picker and author names asked the server for 200 friends a
page and stopped at the first page shorter than 200. The server answers at most 100 a page, so a
person with more than a hundred friends could not share with, or see the names of, the rest. The
client now reads 100 a page until the server says it is done, and the server pages with the size
it reports, in one stable order — oldest friendship first — so no friend is repeated or skipped.

### test(frontend): the unit tests run on React 19, like the app (2026-10-26)

The App Router renders with the React 19 that Next.js 16 bundles, but `react` in `package.json`
was 18.3, so all 2046 unit tests checked the components against a React no user runs, and every
build warned that Next.js 17 drops React 18. `react`, `react-dom` and their types are now 19.3.
Three props took nullable refs and one `useRef` needed its argument; two tests that only passed
on React 18's timing were fixed — a page whose last effect ran after a test had removed the global
it needs, and a picker whose exit outlived a one-second wait under load.

### refactor(frontend): the CSP nonce comes from proxy.ts (2026-10-26)

Next.js 16 deprecated the `middleware` file convention in favour of `proxy`, and every build said
so; Next.js 17 removes it. `src/middleware.ts` is now `src/proxy.ts` and its function `proxy`, with
the same nonce, Content-Security-Policy and matcher. Proxy runs on the Node.js runtime; the code
used only `crypto.randomUUID`, `Buffer` and `URL`, which it has. Pages are served exactly as before.

### fix(api): responses that drift from their contract are reported (2026-10-26)

The client trusted its TypeScript types: a field the server renamed, dropped or retyped surfaced
only as a broken screen, and an envelope was guessed from a single key, so a DTO with a `value` or
`data` field of its own would have been cut down to that field. Envelopes are now recognised by
their whole key set, and the answers of the most-read endpoints (task list and task, current user,
friends, categories) are checked against schemas that mirror the server's DTOs; a difference is
reported to the service logs with the fields that drifted, and the screen gets the response as
before. A contract test fails the build when a schema and its DTO disagree.

### perf(frontend): the landing and sign-in pages skip the SignalR client (2026-10-26)

Every page renders the root layout, and with it the realtime client, so the landing page, the
sign-in screens and the error pages downloaded the SignalR library they never use. It is now
loaded on the first connection, which only a signed-in user makes: every route's first load is
13.4 KB gzip smaller (the landing page 218.0 → 204.6 KB, sign-in 185.3 → 171.9 KB), and the bundle
budget is reset to the new sizes so the saving cannot quietly come back.

### fix(security): images load only from the app and the gateway (2026-10-20)

The production Content-Security-Policy allowed images from any HTTPS host. No image needed that —
`next/image` serves from the app itself and fetches only the API host — but an injected `<img>`
could use it to send data anywhere. `img-src` is now `'self' data:` plus the gateway origins;
development keeps its open policy for avatars on local hosts.

### feat(observability): failures in the browser reach the service logs (2026-10-20)

Error screens existed, but nobody besides the person in front of the screen learned that
something broke: an uncaught error, an unhandled rejection or a crash a boundary caught went to the
browser console and nowhere else. The web client now reports each one to a new anonymous endpoint,
`POST /auth/api/v1/client-errors`, which writes it to the Auth service log as one warning line: the
error's name, message and stack with tokens redacted, a failed request's method, path and status,
the digest the error screen shows, and the page's path without its query. Reports are sent once per
failure, at most ten a page load, with CSRF and without credentials, and the endpoint validates and
rate-limits them (20 a minute per caller).

### fix(analytics): failed token refreshes reach the metric (2026-10-20)

`TOKEN_REFRESH_FAILED` was sent with the token whose refresh had just failed, so the API answered
401 and the event was lost — and after a reload, with no token at all, a failed restore never sent
it. Refresh failures were systematically under-counted. Such an event now waits in the tab's
`sessionStorage` and goes out with the next session's token, stamped with when it happened; an
event left by another account is dropped rather than recorded under the wrong user.

### fix(autosave): an edit made just before closing the tab is saved (2026-10-20)

The task editor and the category sheet save 600 ms after the last change, and flush when they
close, but closing or reloading the tab closes neither: the debounce never fired and the last edit
was lost. Leaving the page — `pagehide`, or the tab going to the background — now sends the
pending edit at once, and while the page is hidden the API client sends writes with `keepalive`,
which the browser completes after the page is gone, with the usual authorization and CSRF headers.

### fix(ci): GitHub accepts the E2E workflow again (2026-10-20)

The E2E workflow set `PLAYWRIGHT_JSON_OUTPUT_FILE` from `${{ runner.temp }}` in the job's `env`,
where the `runner` context does not exist, so GitHub rejected the whole file and every push to
`main` showed a failed E2E run with no jobs. The path is now set on the two steps that use it, the
Playwright run and its summary.

### docs(audit): record which findings are fixed and where (2026-10-20)

The frontend audit's README gains a progress table: every finding fixed so far, what changed and the
commits that carry it, the test-infrastructure defects found on the way, and what is still open.

### fix(todos): the Dashboard pages the order Tasks shows (2026-10-20)

The Dashboard reads six tasks a page in the server's order, while Tasks sorts the whole list on the
client, and inside a band the two orders differed: the server went by due date before priority even
for overdue, today's and tomorrow's tasks, ordered hidden tasks by the dates (and, for masked ones,
the status and creation times) the viewer is never sent, and the client counted a friend's task the
friend was working on as the viewer's own work. Seven overdue tasks, the least overdue of them
Urgent, put that one first on Tasks and on the Dashboard's second page. Both sides now use one order — the
documented smart sort, on the viewer's own day, from what each row tells the viewer — pinned by one
fixture that both test suites read, and a hidden task's date or creation time can no longer be read
from where it sits. On PostgreSQL the ordering costs about 4 ms more per query at 2000 active tasks
(7.1 ms against 3.0 ms).

### test(todos): run the active-list PostgreSQL suite without Docker (2026-10-20)

`TodoActiveListPostgresTests` started its own `postgres:16-alpine` container through Testcontainers,
so without Docker every one of its tests failed in the fixture — the only PostgreSQL suite that
ignored `PLANORA_TEST_POSTGRES`. When the variable is set (CI's service, or any local PostgreSQL 16)
the suite now runs in a database of its own on that server, with the `Pacific/Honolulu` session zone
the container had, and a test pins that zone. Without the variable it still uses a container.

### fix(dates): urgency follows the viewer's own day on the server too (2026-10-20)

A task due Oct 21 is urgent on Oct 21, but the server judged "today" by the UTC date: from 00:00
to 03:00 in Moscow a task due that day had no red frame and sat outside the urgent band, and from
20:00 in New York (19:00 in winter) tomorrow's task was already red and sorted first. The web
client now sends its time zone in `X-Time-Zone`; the Todo API judges `isVisuallyUrgent` and the
active list's urgent band against the viewer's calendar day there (`ViewerCalendar`) and keeps the
UTC day for a request without a valid zone. A priority key's instant repaint, which mirrored the
old UTC rule, uses the viewer's day as well, so it agrees with the card and the sort.

### test(api): each Todo API test host gets a database of its own (2026-10-20)

`TodoApiTestFactory` gave every instance the in-memory database `TodoApiTestDb` and deleted it on
dispose. xUnit runs test classes in parallel, so a second class taking the factory as a class
fixture wiped the rows the first was using: `UpdateTodo_WithExistingTodo_ReturnsUpdatedTodo`
failed with 404 on every run. Each factory now names its own database, as every other in-memory
test in the repository already does.

### test(dates): time-zone tests put the machine's zone back (2026-10-20)

The calendar-day tests switched `process.env.TZ` and put it back with
`process.env.TZ = originalTz`. With `TZ` unset, as on a developer machine and in CI, that stores
the string "undefined" — the zone becomes `Etc/Unknown`, which is UTC — so every later test in the
same worker ran in UTC instead of the machine's zone; deleting the variable would not help, Node
keeps the last zone. `frontend/src/test/time-zone.ts` now switches the zone for every such test
and assigns the starting zone back by name before removing the variable, and a test pins it.

### fix(dates): a task's due day is the same day in every time zone (2026-10-20)

The editor stores a due day as its midnight UTC, but cards, the task sort, the palette and the
dashboard figures read that instant in local time. West of UTC the card showed Oct 20 for a task
due Oct 21 and called it overdue a day early, tomorrow's tasks were sorted as today's, and the
picker's "Today" used the UTC date, so after midnight in Moscow it picked yesterday. Task dates
are now calendar days throughout (`lib/calendar-date.ts`): the stored instant's UTC date is the
day, written in UTC, compared with the viewer's local day. Nothing changes where the two already
agreed.

### fix(security): log failures without the request's bearer token (2026-10-20)

Pages and libraries passed caught errors to `console.*` as they were, and an Axios error
carries its request config: the `Authorization` bearer token, the CSRF header and the request
body ended up in the console, and would have ended up in any log a future error reporter
collects. Every such call — the task, completed, dashboard and category pages, the error
scenes, the security initializer, the API client and the realtime client — now logs
`describeError(error)`: status, method, URL and code for a request, name, message and stack
for an `Error`, with `access_token=` values and `Bearer` tokens redacted from all text.

### fix(api): retry a 403 only when the CSRF token was rejected (2026-10-20)

Every 403 on a mutation was retried once with a fresh CSRF token, including genuine refusals: a
denied action ran twice, the valid CSRF token was thrown away, and a sign-in to a locked account
sent the password a second time. Only the CSRF middleware's own 403 (`CSRF_VALIDATION_FAILED`)
is retried now, in the API client and in the public auth client's refresh; any other 403
surfaces at once. `lib/csrf.ts` (`isCsrfRejection`), `lib/api.ts`, `lib/auth-public.ts`.

### fix(auth): refresh tabs one at a time and keep one refresh timer (2026-10-20)

Each tab refreshed on its own while all tabs share one httpOnly cookie, and the server revokes
every session of a user when a rotated refresh token is presented again: two tabs refreshing at
the same moment — restored together after a browser restart, or both meeting an expired token —
could sign the user out everywhere. Refreshes now run under the origin-wide Web Lock
`planora:auth-refresh`, so a second tab's request leaves only after the first response has set
the new cookie. The scheduled refresh also kept stray timers: the next refresh and the retry after
a failure were never cancelled and outlived logout, and a login without a reload scheduled nothing.
One timer per tab is now re-armed by every login and refresh and cancelled on logout, and the
landing sandbox's seeded session schedules none.

### fix(realtime): task lists catch up after the live socket drops (2026-10-20)

Tasks and Dashboard learned about friends' changes only from live signals, which the server does
not replay: a laptop waking up, a network switch, a proxy blocking WebSockets or a realtime
restart left the lists stale until a reload. The client now raises a resync when the socket comes
back from a drop or from a failed connect, and the feeds read their data again — on Tasks through
the existing update queue, so nothing moves under the pointer. While the socket stays down the
lists also re-read every 30 seconds in a visible, online tab, and after SignalR's automatic
reconnect gives up the client keeps reconnecting on its own backoff.

### fix(todos): removing a category or the Author's Note sticks (2026-10-20)

On a task update the server reads `null` as "unchanged", but the editor sent `null` for both
"No category" and an emptied Author's Note, so the server kept the old values while the screen
showed them cleared, and the next load brought them back. The editor now sends the all-zero GUID
(the endpoint's explicit category clear) and an empty description; its autosave baseline writes
"no category" the same way, so opening an uncategorised task still saves nothing. The sandbox's
demo adapter reads the empty GUID as a clear too. `edit-todo-modal/modal.tsx`, `utils.ts`.

### docs(frontend): reconcile audit findings with current behavior (2026-10-20)

Corrected DOC-01–14, DOC-17, DOC-19 and DOC-20 for E2E prerequisites, task creation, partial updates, audience handling, security and client caches. The October 6 handoff report is labelled historical; DOC-15 stays local and DOC-16/18 remain with the parallel implementation.

### fix(security): patch MessagePack and repair dependency reporting (2026-10-20)

Pinned MessagePack to 2.5.307 within the SignalR-compatible line. Production npm high/critical vulnerabilities block while the full graph is advisory; the nightly NuGet scanner bypasses restore auditing only for its scan and maintains one issue without pushing a branch or creating PRs.

### ci(e2e): run on main pushes and summarize skips and retries (2026-10-20)

E2E now runs on main pushes using the same path filter as pull requests. A private JSON report supplies aggregate skipped/retried counts even after test failure; missing reports stay explicit, raw reports are deleted, and published diagnostics retain redaction.

### build(frontend): report route bundles and add advisory budgets (2026-10-20)

A dependency-free Node report measures deduplicated route JavaScript and the complete static JS/CSS total using gzip level 9. Current production measurements seed route and total budgets with 5% headroom; CI checks them after build in advisory mode, and synthetic tests cover parsing, deduplication and failing budgets.

### build(frontend): remove unused dependency and Next overrides (2026-10-20)

Removed unused tw-animate-css, import-optimization entries for absent Radix packages and the unused Server Actions override. Disabled X-Powered-By; paired production builds on identical sources showed zero byte growth for every route and the static total.

### fix(auth): mirror server form validation in the client (2026-10-20)

Registration and profile names, all email-entry fields, password special characters and avatar uploads now mirror Auth API limits. Existing layout, motion and registration minimum length remain; invalid file type/size is caught before upload and HTTP 413/415 show distinct guidance.

### test(frontend): pin task sorting and masonry golden fixtures (2026-10-20)

Forty-eight local-calendar task fixtures pin the documented bands, groups, stable ties and held places. Literal masonry expectations cover one to five columns, 16px gaps, the 24px row tolerance and empty grids; the golden suites agree across UTC, Moscow and New York without changing runtime sorting.

### test(frontend): restore globals and use the shared E2E origin (2026-10-20)

Permitted frontend test suites restore browser global descriptors, set hardware capabilities independently, isolate first-visit state and keep toast fake clocks from stranding later dialog frames. The dialog-motion spec derives navigation, cookies and intercepted CORS responses from Playwright baseURL, preserving all assertions and the existing motion checks.

### fix(auth): accept canonical uploaded avatar paths (2026-10-20)

Profile updates now accept the exact content-addressed WebP paths produced by avatar storage, while retaining absolute HTTP/HTTPS URLs and null/empty removal. Anchored validation rejects other relative paths; validator cases and upload → profile PUT → GET coverage protect saving a name after an avatar upload.

### fix(todos): editors stop accepting descriptions the server rejects (2026-10-20)

The New task details and the branch's Author's Note accepted 5000 characters while the create and
update validators and the column allow 2000, so a long description was typed in full and then
refused. Every task editor now counts against one set of server limits in `lib/limits.ts` (task
title 200, description 2000, subtask title 1500, branch message 2000), and a contract test reads
the FluentValidation rules so the two sides cannot drift apart again. The details counter now reads
"/2000". The resolved row is gone from configuration's inconsistency table.

### fix(todos): one Ctrl+Enter creates one task (2026-10-20)

The New task panel blocked a second create only through its disabled buttons, while ⌘/Ctrl+Enter
called the submit handler directly: a second press, or the repeats of held keys, before the first
create returned made the same task twice. A ref set before the first await now refuses a submit
while one is in flight, key repeats are ignored, and a failed create can still be retried.
`components/todos/create-todo-panel.tsx`.

### fix(tasks): load every active task, not only the first hundred (2026-10-20)

The Tasks page asked for 200 active tasks a page, the server clamps every page to 100, and the
loop took that 100-row page for the last one, so a user with more than a hundred active tasks never
saw the rest. It now reads pages of 100 until the server reports the last page, the total is
reached or a page comes back short, and keeps a task that moves across a page boundary once.
Command palette and category previews keep their intentional limits. `app/(app)/tasks/page.tsx`.

### docs(frontend): regression priorities (2026-10-20)

The October review identified 35 issues. Priorities included the 100-task limit,
profile saves after avatar uploads, concurrent session refresh, React version
parity in tests and automatic browser checks on `main`. This was a documentation
change. See [known limitations](docs/known-limitations.md) for current constraints.

### build(deps): integrate frontend dependency updates #131, #132, #133 (2026-10-20)

Next.js and eslint-config-next 16.4.2, Radix Dropdown Menu 2.2.1 and Popover 1.3.1,
react-hook-form 7.90.0, Playwright 1.64.1, user-event 14.6.8, beasties 0.5.5, postcss
8.5.30, jest-dom 7.0.1, Vitest 5.0.5 and its V8 coverage provider 5.0.5 (Dependabot's
Vitest PR could not install without it). React 18, Tailwind 3 and framer-motion are
unchanged. The test setup now imports `@testing-library/jest-dom/vitest`, and one test
records an import-time mock call at module scope because Vitest 5 clears mock history
before each test. Lint, types, all 1,881 tests, the 85% coverage gates and the
production build pass; the runtime npm audit is clean. The
[known limitations](docs/known-limitations.md) records every check.

### ci: run frontend jobs on Node 22 LTS (2026-10-20)

The CI, E2E and security workflows now install Node 22 instead of Node 20 for every
frontend job. Node 20 left maintenance on 2026-04-30, and the reviewed Vitest 5 and
jest-dom 7 updates declare Node 22 as their minimum. Local development already ran on
Node 22.18; README and the getting-started guide state Node 22.12+ for development and CI.

### build(deps): integrate reviewed GitHub Actions updates (2026-10-20)

Applied the five reviewed action PRs #125, #126, #127, #128 and #129 as direct
commits on `main`: lychee-action 2.9.0, markdownlint-cli2-action 24.2.0,
setup-dotnet 6.0.0 in all seven uses, and codeql-action 4.38.3. CodeQL init now
uses the same 4.38.3 commit as analyze and SARIF upload; on the separate PRs the
init/analyze version mismatch failed both CodeQL jobs. Every action stays pinned to
the immutable commit of its upstream release tag.

### test(ci): await landing branch entry frames (2026-10-06)

The branch-circle regression now waits for newly revealed accessible controls
and the completion row's visibility. The previous synchronous assertions
intermittently failed on CI before framer-motion advanced the next frame.
The full idle → working → done → reopened cycle and its assertions are retained;
application behavior and animation timings are unchanged.

### build(deps): integrate reviewed GitHub Actions updates (2026-10-06)

Merged the five reviewed action PRs alongside frontend PR #123. CodeQL init,
analyze and SARIF upload now share the 4.36.3 commit; markdownlint uses 24.0.0
and all seven setup-dotnet steps use 5.4.0. All actions remain pinned to immutable
commits. The [known limitations](docs/known-limitations.md) records
merge commits, source preservation, successful checks and the owner's accepted
development-dependency audit/E2E limitations.

### chore(deps): update frontend dependencies and security patches (2026-10-06)

Applied the compatible dependency updates in Dependabot PR #123 and advanced
Next.js / its ESLint configuration to 16.3.8, Vitest / V8 coverage to 4.1.11,
and the undici override to 7.30.0. Refreshed compatible transitive dependencies,
including sharp 0.35.5 and source-map-js 1.2.2; React 18, Tailwind 3 and motion
library versions are preserved. Lint, types, all 1,231 tests, coverage gates and
the production build pass. The production dependency scan is clean; the full
scan still reports development-tool advisories. See the [security review](.github/security/frontend-dependencies-2026-10.md)
for the remaining findings and CI limits.

### fix(ci): make contract artifacts reproducible (2026-10-06)

The migration artifact workflow now restores and builds Release assemblies
before invoking EF CLI 10.0.8; its matrix includes Realtime with the same private
EF design-time reference used by the other API startup projects. OpenAPI extraction
includes Collaboration and uses the existing Testing startup guards to avoid
running Todo/Collaboration migrations while collecting API metadata. Messaging
health now declares its existing `200` response in OpenAPI. These tooling fixes
do not reconcile migration history or certify empty-database deployment.

### fix(ci): restore dependency and auth contract checks (2026-10-06)

Pinned XML cryptography to patched 10.0.12 through an explicit Auth Infrastructure
reference and corrected two reset-link test expectations to `/auth/reset-password`.
Forced restore, Release build with `-warnaserror` and all 972 backend tests passed;
NuGet auditing remains enabled. See the [security note](.github/security/cryptography-xml-2026-10.md)
for the affected advisories and the override removal condition.

### docs: reconcile repository references with source (2026-10-06)

Audited the HTTP/auth contracts, data model, event-processing boundaries,
frontend, configuration, deployment and verification tooling. Updated the
maintained references and labeled historical plans/ADRs so implementation
divergence is explicit. The [known limitations](docs/known-limitations.md) records
source-backed findings, executed checks and remaining release blockers;
documentation corrections do not fix application behavior.

### fix(motion): the branch feed moves as one, and five small snaps are gone (2026-10-06)

- **Branch feed.** Messages, system events and day separators were plain rows with no layout and
  no exit, so deleting one removed it in a frame while subtasks and threads beside it glided, and a
  subtask's completion note left its card (and every row below) to snap up once its fade ended. The
  rail now sits in one `LayoutGroup` — any finished exit re-measures every row — and every row is a
  position-only layout node with a short fade-rise in and a fade out. A deleted subtask no longer
  animates `height` (a re-layout of the whole feed per frame), and the reply chip's height runs on a
  tween instead of a spring that overshot and wobbled the chat column.
- **Collapse glide.** `useCollapseScroll`'s 650ms rAF glide to the top jumps instead under reduced
  motion (no CSS block or MotionConfig reaches a rAF loop), stops the moment the reader scrolls —
  it used to drag the page back against a wheel — and is cancelled on unmount.
- **Calendar.** The date popover always draws six weeks of 44px rows, so moving between a 5- and a
  6-week month no longer changes its height by a row in one frame while the days slide.
- **Presence row.** A leaving face fades where it was (`popLayout`) while the faces to its right
  close the gap, instead of holding its slot and then snapping them left.
- **Navbar hover drop.** Leaving the tabs, it fades instead of vanishing in a frame; moving to the
  next tab it hands over at once, so no fading copy is left behind the one that flows on.
- **Landing nav.** Both groups in the droplet are `layout="position"`, so the capsule's width spring
  (when the CTA's label settles after the session is read) no longer stretches the text inside it.

### fix(motion): toasts and categories glide instead of jumping (2026-10-06)

The toast stack ran in `popLayout`, which pins a leaving toast out of the flow at once, but the
toasts had no `layout`, so every other toast jumped a toast's height plus the gap in a single frame
whenever one arrived or left. They now carry `layout="position"`: on a bench the toast below a
dismissed one travels 72px over 13 frames on the 220ms ease-out instead of in one. On the
categories page the presence wrapped the grid — one child that never left — so a deleted category
vanished in a frame while its neighbours glided; it now wraps the cards, the grid is the leaving
card's offset parent, and `CategoryCard` forwards its ref so `popLayout` can pin it (position-only
layout, so its bordered surface is never stretched). `design-system.md` gains the five presence
rules every one of these fixes followed.

### fix(motion): the task grid stops reshuffling, and a hidden card no longer stretches (2026-10-06)

The masonry re-dealt every card from scratch on each change, and React cannot move a keyed child
between two column parents, so creating, completing, hiding or taking one task pushed every later
card into another column, where it unmounted and replayed its entrance: measured on a 12-card bench,
removing the first card remounted 11 of 11 others and blinked each to opacity 0, and the removed
card — whose exit sat under no presence — vanished in a single frame. A card now keeps its column
for as long as the column count holds; only unplaced cards are dealt, row by row to the shortest
column. Each column runs its own `popLayout` presence, so a removed card fades while the cards
below glide up on `SPRING_LAYOUT` (the same bench: 0 remounts, 0 blinks, the neighbour travels
136px without passing its place). The entrance stagger plays on the first paint only, and the
wrapper's 8px rise no longer stacks on the card's own. The card root animates position only: a size
`layout` had played hiding a card (166px → 56px) as a scaleY on content nothing corrected, so the
collapsed row arrived stretched three times its height.

### fix(motion): long travel lands without bouncing past its target (2026-10-06)

`SPRING_STANDARD` was documented as settling "without overshoot", but its damping ratio is 0.70 —
about 5% past the target — and `SPRING_RESPONSIVE` is 0.49, 17%. On short moves that is the
droplet's liquid settle; on long travel it is a visible bounce. A fourth preset, `SPRING_LAYOUT`
(400 / 40, ratio 1.0), now carries travel: the task editor growing out of the pressed card (a
660px surface swung about 15px past its size), quick capture's circle-to-pill morph on a phone
(the pill overshot to ~409px on a 390px screen, and closing pinched the circle to a ~5px sliver),
the phone menu's drip, and a card moving up its column. The editor's exit now returns on the
symmetric curve in 220ms instead of re-using the entrance spring. The token comments state the
real ratios.

### fix(a11y): the collapsed create panel is out of the tab order (2026-10-06)

Collapsed, the create panel's form was only `aria-hidden` inside a 0px grid row, so Tab walked about
eight invisible stops through it — the title, the details, four selector plates, Cancel and Create —
and a screen reader met focus inside a hidden subtree. The form is now `inert` while collapsed, and
closing the panel with focus inside it (Escape in the title, Cancel) hands focus back to the header
instead of dropping it to `<body>`.

### fix(ui): every text field in the product draws the same focus frame (2026-10-06)

The field-focus system reached only `<Input>`, `<Textarea>`, the create panel and quick capture;
ten other text fields still drew the global dark outline as a hard box on every click or
autofocus. The command palette's query (boxed on every Cmd/Ctrl+K), the login 2FA code (a ring round
all six cells on top of the active cell's own border), the task editor's title, the branch composer
and its Author's Note, subtask-title and comment editors, the new-category name, the colour picker's
hex box and the advanced search bar now carry `field-box`, or `field-naked` inside a `field-shell`.
`field-shell` keeps whatever elevation a shell already has instead of hard-coding quick capture's
`shadow-xl`, and crossfades its fill. A field in error (`aria-invalid`) keeps a red edge, and an
over-limit field keeps its pink surface while focused and hovered — it used to turn white at the
moment of typing, the only moment it crosses its limit. A contract test now fails on any text
`<input>`/`<textarea>` without a `field-*` class.

### fix(todos): the task card's circle sits on its centre, the eye in its corner (2026-10-05)

The completion / take-it circle was pinned to the title's first line, so it sat 23-86px above the
card's centre, and the hide toggle floated 17-147px off the bottom depending on how much the card
held. The rail is now a `1fr auto 1fr` grid stretched to the card: the two `1fr` rows are always
equal, so the circle is exactly centred at every height, and the eye is pinned 22px from the bottom,
the same 22px it sits from the left (measured in Chromium on 40 cards at 390px and 1280px: 0px off
centre, 23px from both outer edges). Mirroring the eye's slot above the circle gives an open card a
166px floor (a sparse card was 106-108px). Completed cards no longer render an empty chip row,
which had put their title 6px above the circle. The skeleton, the landing page's reserved card box
and the card's completion burst follow the new geometry, and the unreachable `task-card--sparse`
modifier is gone.

### fix(todos): "New task" opens without lighting the title up (2026-10-05)

The create panel focused its title 220ms after every open — including the dashboard's first-run
auto-open, with no press at all — and that programmatic focus painted the focus indicator before
the user had done anything (and raised the keyboard on Android). Opening now focuses nothing: focus
stays on the header, and the title takes focus when it is clicked or when the user starts typing,
because the first printable key pressed from "nowhere" while the panel is open moves focus into
the title, where the browser inserts that character. Modifiers, Space, other fields and open
selector popovers keep their keys. The left rule is the indicator (`field-rule`), so the fields are
never boxed. On `/tasks` the `F` filter shortcut stands down while the panel is open.

### fix(ui): text fields draw focus on their own shape, and `<Input>` is a bare input again (2026-10-05)

A text field matches `:focus-visible` on every focus, a click included, so the global ring drew a
hard dark rectangle round fields that were only clicked. Fields now carry a class from the new
"Field focus" block in `globals.css`: `field-box` (a 1px ink edge and a 3px `ink/8%` halo on the
field's radius) for `<Input>` and `<Textarea>`, `field-shell` for quick capture's pill (its edge turns
ink), and `field-rule` for naked fields behind a left rule. Each keeps a transparent outline for
forced-colors mode instead of removing it. The previous attempt (6457907) had wrapped every
`<Input>` in a `div.relative` with a framer-motion gradient overlay: the wrapper became the flex item
and shrank the profile page's password and email rows to their intrinsic width, and a caller's
`onBlur` (react-hook-form's `register`) replaced the component's own, so the glow stayed on after the
field was left. Both are fixed by returning a bare `<input>` with no focus state in React.
`focus-scan.mjs` now reads the indicator on the field's shape.

### fix(frontend): the droplet condenses in one motion (2026-10-05)

Scrolling down on a desktop, the bar's capsule sprang narrower and then snapped about 70px more in
a single frame at the end of the spring: the "Planora" name kept its room for its 160ms exit and
was then removed by `AnimatePresence` alone — a layout change framer-motion never measures, since
no `layout` component re-rendered. The name now leaves through `mode="popLayout"` in the same
commit as the tucked tabs, so the width morphs once (measured frame by frame in Chromium: the
largest one-frame step fell from 70.6px to the spring's own 46px peak in its first 70ms, with no
late jump). On a phone the bar slides away as a whole — a CSS translate on its frame, leaving on
`ease-standard` and arriving on `ease-emphasized`, 320ms each way — instead of shrinking and fading
the capsule on expo-out, which had moved two thirds of the way in the first 50ms and switched the
glass's blur off for the whole slide. The unused `TWEEN_HIDE` preset is gone.

### fix(landing): block 2 says "Protected", never "Public · Not possible" (2026-09-30)

Block 2's last legend row still named the state the owner removed: "Public", with a "Not possible"
chip under it. The owner's rule is that the word is never shown, not even to deny it — sharing with
every friend is still a circle the owner chose, and the ring only counts who is in it. The row now
reads "Protected · Always" with the same shield, and says that nothing in Planora is ever published:
no link to hand out, no publish button, and a task shared with every friend stays with the people
chosen. The block's test now fails if any of its text contains the word.

### fix(ui-audit): the live scan reads web vitals before its full-page screenshot (2026-09-30)

Playwright takes a full-page screenshot by resizing the viewport to the page's full height, so
everything below the fold paints inside the viewport for a moment, and the scan read LCP only after
that — a text block larger than the real LCP element became a late candidate stamped with the
screenshot's time. `/profile` at 360px reported 1.6s with a detached element this way, against a
heading painted at about 280ms. Vitals are now read first. Rescanned: the signed-in app's worst CLS
is 0.0002 and worst median LCP 916 ms; the landing page's worst median LCP is 244 ms, CLS 0.

### feat(landing): block 5 is one card and five moves (2026-09-30)

The task builder — a title field and some twenty buttons — asked visitors to make a task when the point
was to see what a card says. Block 5 is now the product's own card on a stage and five moves under it:
Category (the card takes the category's chip, watermark and coloured hover glow, and the stage picks the
colour up), Share (the blue frame, the ring for two, the workers chip), Urgency (the red frame, then a
date two days gone and "Overdue"), Take it (the check in the category's colour, the blue chip counting
you in) and Finish, which presses the card's own circle so the product's completion — burst, sweep and
drawn check — is what plays. The card stays live: its eye folds it and its right edge deletes it.

### feat(landing): block 2 is driven by a row of seats, and the ring never closes (2026-09-30)

The browser range input and its minus and plus buttons are replaced by one control drawn in the
product's own vocabulary: a row of eleven seats — you, then ten people — with a ring you slide along
them. Everyone up to the ring is a face, the rail is inked up to it and dashed past the eighth seat,
where the mark stops widening. It is a real `role="slider"` (arrows, Page Up/Down, Home/End), takes
drags and presses, and previews the seat under the pointer. The "Share with all friends" switch and the
"closes the ring" copy are gone; the last legend row says public is not possible, with a shield rather
than a closed ring.

### feat(frontend): the app bar is a droplet again, and the landing page's nav with it (2026-09-30)

The signed-in bar is a floating capsule once more, rebuilt so nothing depends on hover: the three tabs
are always there when it is whole, the current page is an ink drop that flows between tabs, a lighter
drop follows the pointer, and every control is a real 44px box. It breathes with the scroll — on a
desktop it condenses to the mark, the current tab and the buttons while you scroll down; on a phone it
slides away — and comes back whole on scroll-up, hover, focus or an open menu. The phone menu drips out
of it over a dimmed, blurred page. The landing page's nav is the same `DropletFrame`.

The capsule floats, so the page keeps its room with `--bar-clearance`; the update pill, toasts, the
profile rail, anchor scroll-margins and the branch page's height offset by the same variable, and every
page's first line starts where it did before.

### fix(todos): shared tasks are framed in blue, glow in their colour, and nothing is "Public" (2026-09-30)

A task shared with friends looked exactly like a private one: the frame was alert-or-nothing, and the
difference that is the whole point of Planora lived in a 14px mark. Shared tasks — named friends or all
of them — are framed in the accent blue again, urgent, overdue and due-today tasks keep the red frame
and outrank it, and work in progress stays on the check and the workers chip. The hover shadow glows in
the category's colour again (the accent while you work on it, alert when it is urgent), now as a class
and a `--card-glow` custom property instead of a hover state in JavaScript.

"All friends" is still a circle the owner chose — the server grants access on `IsPublic && isFriend`
and there has never been a public link — so the product no longer says "Public" anywhere and the
audience ring never closes: all friends is the widest open cut, named "All friends", in the badge, the
create panel, the editor's mode picker ("Friends") and the branch page, which used to read "Shared · 0".

The editor had no "all friends" state at all and wrote `isPublic: false` on every save, so opening an
all-friends task and fixing a typo in its title quietly took it away from every friend who could see it.
It now keeps all friends until the owner names people or makes the task private, and its labels say what
the save will write ("nobody yet" rather than "all friends" for a friends mode with no one picked).

Security: the audience of an all-friends task is no longer presented as public

### feat(landing): block 6 builds a task's branch, step by step (2026-09-29)

The branch block was a still frame — three lines of text and a sentence admitting it. It now tells the
branch in six chapters, building the picture as it goes: the author's note, talk on one rail, a reply
hanging under what it answers, a step forking off, the first press taking it into work (amber,
anonymous to everyone else) and the second finishing it for everyone (green, with who and when on the
step's own rail). Every chapter adds at the bottom or changes the step already there, and every row's
space is reserved, so nothing moves above the reader. The story plays once and stops; the step's
circle is a real control with the product's cycle; phones step one chapter at a time; reduced motion
opens on the finished branch.

### feat(landing): block 5 shows every signal a task card can give, and names it (2026-09-29)

Nothing in the task builder could turn the card red, close its ring or put it in progress, so the
product's most visible signals were exactly the ones the landing page never showed. The builder now has
"Today", "All friends" and a "Where it stands" choice (not started, in progress, done), and under the
card a five-row legend — red frame, priority bar, the ring, in progress, done — lights exactly the
rows this card is showing, by the same rules `TodoCard` draws by (`litSignals`). The card's eye folds
it, the share picker mirrors the product's, and on a phone the legend follows the controls instead of
standing between the card and them.

### fix(landing): the first blocks are pressable, centred and say what the product does (2026-09-29)

The hero's empty seats showed a plus that did nothing; pressing a seat now lets that person in, and
pressing their face lets them out (the chips stay the named, keyboard-reachable control). Each seat's
circle sits on the point its line aims at — it used to share a centred column with the name, 10px
higher. Dana is now Victoria everywhere on the page.

Block 2's count is centred in the ring instead of sitting right of an empty column, the slider's
ticks sit where the thumb stops, and public is reachable: a "Share with all friends" switch closes the
ring, shows every face, lights the Public row and says that nobody outside your friends can see it.
The row used to call the closed ring "not possible" while the product drew it on every all-friends
task. Block 3's signal dot rides its line — framer-motion's `x` had replaced the translate that
centred it, so it ran half its height low — and a refused tick stops at the wall's edge. The keyboard
legend is a two-column table, the trust lab's counters sit after their labels, the page spine is a
compact mark that appears only where the margin can hold it (it covered the content column's right
edge up to ~1700px), and every section's intro sits at the same distance under its heading.

### fix(ui): a public task says who can see it, and counters sit where they read (2026-09-29)

"Public" in Planora is the share picker's "All friends": the server grants access on
`IsPublic && isFriend`, and there has never been a public link. `RedactionBadge` nevertheless told
every screen reader "Public. Anyone with the link can see this." on every all-friends task — the one
sentence whose job is to say exactly who can see a task. It now says "Public. All your friends can see
this.", and the glossary's definition, which said "every authenticated user", is corrected with it.

`NumberRoll` gains `align` (`start`, `center`, `end`). A counter with reserved width used to keep its
value right-aligned in every context, so a single digit read as "_3" wherever the number was not
already at a right edge: next to the dot in the task list's status pills (now centred), after a label,
at the centre of a ring. `Switch` is a new primitive for an on/off setting — `role="switch"`,
`aria-checked`, its words as its name, a knob placed by flex and moved by `x` alone.

Security: the public audience is no longer described as reachable through a link

### fix(frontend): the archive's filter no longer drops in above its tasks (2026-09-29)

A five-pass production scan of the whole signed-in app found one intermittent shift left: on
`/tasks/completed` the filter plate rendered only once the categories arrived, and when the tasks came
back first it appeared above an already-painted grid and pushed it down 114px (CLS 0.034 at 1024px in
one run of three). The plate's place is now held by `FilterPlatePlaceholder` until the categories answer.
The same scan flagged the Author's Note "Edit" chip at 31px tall; it is a 32px chip with a 44px
`.touch-target`, its hover a class instead of two handlers writing inline colours.

Every signed-in route now measures CLS ≤ 0.0012 across 46 cells and five passes, with no contrast
failures, unnamed controls or horizontal scroll; the public set (landing and all auth screens) measures
CLS 0 with a worst median LCP of 400 ms.

Performance: /tasks/completed worst CLS 0.034 -> 0

### refactor(frontend): the editor's popovers and the list's small controls use the scale (2026-09-29)

The last colour-literal shadows, off-scale radii and hand-written springs lived in the task editor's
inline styles and in the list's small controls: popovers with their own `0 16px 40px rgba(…)` stack,
the dialog with `0 30px 80px…`, a delete strip that animated `clip-path`, calendar ranges tinted with
raw `rgba(82,82,82,…)`, and uppercase labels in bold at `tracking-widest`. `globals.css` now exposes the
elevation scale and the radii as `--pl-shadow-*` / `--pl-radius-*` so inline styles can use them; the
editor's popovers, dialog, calendar and branch rows do, the delete strip slides by transform, springs and
tweens are tokens, uppercase labels are semibold at the eyebrow's tracking, the comment composer's
24px buttons are full `sm` buttons, and the Author's Note card is a paper surface instead of an accent
gradient.

### fix(editor): the task editor joins the system — readable labels, a reachable "Leave", a solid pinned note (2026-09-29)

The editor and the branch page are written in inline styles, and they had kept their own dialect: every
uppercase label tracked at 0.1–0.14em in bold, 12px text in `ink-subtle`, an "In progress" pill that
turned into "Leave" only under the pointer (a keyboard user could not leave) and pulsed forever, a
condensed Author's Note floating 6px below the top on a translucent, blurred fill so the rows behind it
showed through and above it, and a tall empty box that said only "You have no friends yet".

Labels now track at the eyebrow's 0.05em in semibold, 12px text is `ink-muted`, the state is the task
card's own "In progress" chip with a plain "Leave" button beside it, the pinned note sits on an opaque
shelf that fades at its lower edge, and the empty sharing panel offers the way to add friends (the
profile's sections gained ids so the link lands on them).

### fix(profile): changing the password or email says what went wrong, where it went wrong (2026-09-29)

The profile's password card was three placeholder-only inputs: the labels vanished on the first
keystroke, nothing checked the new password before the round trip, the button could be pressed twice,
and every refusal — wrong current password, too weak, found in a breach, used before — became one
"Failed to change password" toast that disappeared before it could be read. The email card was the same.

Both are now forms built from the auth components: labelled fields, Caps Lock warnings, the live password
checklist, "Passwords match", `NEW_PASSWORD_SCHEMA` (the server runs the reset's extra checks on a change
too), a blocked button while the request runs, the domain-typo fix on the new address, and each server
refusal mapped by `getAccountChangeErrorKind` onto the field it concerns.

### refactor(frontend): the rest of the motion speaks the design system's vocabulary (2026-09-29)

Components outside the pages still carried their own motion dialect: numeric durations (0.16, 0.25,
0.38, 0.42, 0.58…), hand-written ease arrays and a dozen inline springs, none of them on the scale in
`lib/animations.ts`. Some of it did not do what it said. The task card's completion control handed a
spring four-step `scale`/`rotate` keyframes, which a spring cannot play, so the wiggle never ran —
while its colour rode the same spring and repainted the control every frame; the celebration's pulse
was "centred" with Tailwind translates that the motion element's inline transform overrode, so it
bloomed from its top-left corner; `FadeIn` accepted a `blur` flag that animated `filter`; and the
confetti threw warn, accent and alert — the colours the system spends on meaning — over the card that
had just stopped being overdue.

Every duration, ease and spring in these components is now a token (`TWEEN_FAST/UI/EXIT`,
`SPRING_STANDARD/RESPONSIVE`, `DURATION_*`); list staggers are the 40ms rhythm; the completion
control's colour is a CSS `transition-colors` on class swaps; the confetti uses the confirmed state and
the neutrals; loading indicators share one 1200ms period and the overlay sits on its named layer;
keyboard hints in the palette are the shared `Kbd`; the capture control presses with `TAP_PRESS` and
keeps the same bottom edge as the undo and selection bars (`pb-safe-4`).

### fix(frontend): task lists stop jumping when their controls and columns arrive (2026-09-29)

A production scan of the new app shell measured layout shifts well past the 0.0014 invariant:
`/dashboard` 0.038 at 1280px and 0.015 at 768px, `/tasks` 0.023 at 768px. A frame-by-frame probe
named two causes. The dashboard loaded its create panel with `next/dynamic` and no placeholder, so the
task grid was painted and then pushed down 105px when the panel arrived; `/tasks` had a placeholder,
84px under a panel that was 86px on a desktop and 78px on a phone. And `MasonryColumns` settled its
column count in an effect, one frame after painting the base count, so at 768px three columns became
two under the reader.

The two plates above a task list now share `plate.ts` — one surface, one 80px row, one ink disc — and
their placeholders are built from the same strings. The quick filter reads "Quick filter" in sentence
case with a "Choose categories" button instead of "Open menu", and on phones keeps its actions on a
row of their own so its height never depends on data. `MasonryColumns` resolves its count in a layout
effect, and all task lists share `lib/task-grid.ts`. Every task route now measures at most 0.0012.

Performance: CLS on /dashboard 0.038 → 0.0012 and on /tasks 0.023 → 0.0012 at their worst viewports

### feat(frontend): one app bar, one page header, one card — the signed-in app in one system (2026-09-28)

The signed-in app had drifted into several products. The bar was a floating pill that showed
its three destinations only while the pointer hovered over it (never for a keyboard user) and
carried a task field whose placeholder promised date parsing nothing did. Five layouts each
re-derived a column and none gave `<main>` the `id` the skip link targets, so "Skip to content"
went nowhere on every signed-in screen. Page titles came in five styles, pagers in two (one
scaled its active page to 110% under a black gradient), and the task card was transparent, 2px
bordered, cut its title at 40 characters in JavaScript, pulsed forever when someone was working
on it, and turned on a `backdrop-blur` under the pointer.

The five routes now live in an `(app)` route group whose layout renders `AppShell` once: a
sticky bar with the `Wordmark`, always-visible tabs with a sliding underline, search, notifications
and an account menu (a sheet on phones), `<main id="main">` and one `container-wide` column. The
router keeps it mounted, so moving between tabs leaves the bar still and fades only the page.
`PageHeader`, `Pagination` (with a tested `pageWindow`) and `surfaces.ts` replace the hand-built
copies. The dashboard is one overview card over full-width task columns; the task card is opaque
with a 1px border, shows full titles up to three lines, aligns its controls to the first line and
draws every chip in one shape. A sweep moved off-scale radii, tracking, shadows and 12px
`ink-subtle` text onto the scale, and every animation that ran forever at rest now stops.

Performance: no hover re-rasterises a card; the bar renders before the session restore instead of a blank screen

### feat(auth): sign-in, sign-up and password recovery become one room with a visible path (2026-09-28)

The five `/auth/*` screens were two visual systems — a split screen with a dark panel for sign-in and
create-account, and a glass card with a colour-literal shadow, `bg-gray-900` buttons and its own
logo for the other three — and none of them linked home. Recovery was four dead ends: the request
form ended on a toast, and the reset and verify pages asked people to paste a token nobody has.

Now `app/auth/layout.tsx` renders one frame (`AuthFrame`) that stays mounted across auth routes: a
top bar whose `Wordmark` links to `/`, one top-aligned column, and on the recovery routes a step
scale — Email → Inbox → New password → Done — whose marker slides between steps. Every screen is an
`AuthCard`. A new `/auth/forgot-password/sent` step names the address (masked), explains the link,
and offers "Send it again" after a 60-second cooldown. The reset and verify pages read the token
from the link and never show it; a dead link replaces the form with a card that offers a new one.

Help arrives while typing: a checklist of the five server password rules (held equal to
`PASSWORD_SCHEMA` by a test) replaces the strength score, "Passwords match" confirms the second
field, Caps Lock is reported under password fields, and a known email-domain typo is offered as a
one-tap fix. Sign-in's second factor is six code cells that submit on the sixth digit, with a
recovery-code alternative. A weak or breached new password lands on the password field instead of
"Check the token", and the reset form mirrors the server's extra checks for a changed password
(common passwords, runs, repeats). Sign-in and create-account render in the server HTML instead of
waiting blank for the session restore; buttons keep their label while working (`aria-busy`).

Measured on the production build, five passes over 48 route × viewport cells: worst median LCP
392 ms, CLS 0 everywhere, 0 contrast failures, 0 unnamed controls, 0 targets under 44×44.

Performance: sign-in and create-account no longer paint blank until the session restore returns.

### fix(auth): an expired password-reset link could sign you out of every tab (2026-09-28)

The Auth API answers a spent or expired reset link with **401** `INVALID_TOKEN`
(`ResetPasswordCommandHandler.cs`). `lib/api.ts` exempted only login, register, logout and refresh
from its 401 handling, so that 401 was treated as an expired session: a refresh, then `clearAuth()`
with a cross-tab logout broadcast. For a visitor already signed in in another tab it was worse — the
refresh succeeded, the replayed reset 401'd again, and the second-401 branch cleared auth and
broadcast, signing them out everywhere for opening an old email. Both password-reset endpoints now
pass their 401 to the page, which knows what an invalid link means. A test pins that a signed-in
session survives it.

Security: a stale reset link could end a user's sessions in every tab.

### fix(frontend): the text re-wrapped when the font arrived, moving the landing hero 38px (2026-09-28)

Once the route fade stopped hiding the first paint (see "every page arrived blank" below), a shift
that had always been there became visible: CLS 0.016 at 390 px and 0.0098 at 360 px, against an
invariant of 0.0014. `lcp-probe.mjs`, extended to print each layout shift's sources, named it —
the hero paragraph moving 38 px up at 335 ms and back at 388 ms: the `h1` re-wrapping as Plus
Jakarta Sans swapped in over the system fallback.

The four Latin faces were loaded through `@fontsource` CSS, so the browser discovered them only
after parsing the stylesheet and they arrived after first paint. A metric-matched fallback was tried
first and measured: it cut the shift to a rare one-line re-wrap at 360 px, but word by word the two
faces differ by −11% to +10%, so no single size adjustment can hold line breaks still. The Latin faces
now load through `next/font/local` from the same files — preloaded in the document head, with a
fallback built from the font's own metrics for the load where they are late. latin-ext stays on
`@fontsource`. Re-measured: CLS 0 in all 45 landing cells, worst median LCP 476 ms.

### perf(frontend): the background shader runs only on the landing page, after load, and follows the scroll (2026-09-28)

BLUEPRINT § 12.1 decided the live background belongs to `/` alone, and the owner confirmed it in the
redesign plan; it had been running on every route. `ColorBendsLayer` now reads the pathname: every
other route shows the static gradient in the same palette, with no WebGL context and no render loop.

On `/` the shader no longer starts at mount. Its first frame is a long task — 244 ms at 1440 px and
733 ms at 2560 px in the audit's headless browser — and at mount it landed on top of hydration and
the first paint. It now waits for `load` and an idle callback. And the plan's "scroll leads the
background" is built: a new `scrollTurn` prop turns the bands a few degrees per screen, read through
a ref inside the existing frame loop and eased, so scrolling never re-renders React or touches the
effect that owns the GL context. The layer's device-heuristic tests used to pass for the wrong reason
once the route mattered; they now run on `/`, and two tests pin the route scope and the deferral.

### fix(frontend): every page arrived blank until its JavaScript ran (2026-09-28)

Found while measuring the new landing page, where LCP had turned bimodal — the same build
measured ~500 ms on one run and 3.9–9 s on the next, always on the `h1`, which is not animated.
`lcp-probe.mjs` (new, in `tools/ui-audit/`) printed every LCP entry, font arrival and long
task on one timeline, and the slow runs had **no `h1` entry at all**: FCP at ~560 ms, then a
648 px² button as the "largest" paint at 2.5 s.

The root `app/template.tsx` faded every route in from `initial={{ opacity: 0 }}`, and framer-motion
writes that into the server HTML as `style="opacity:0"`. Every first visit to every page was a
blank page until hydration had finished and the fade had played — on a slow device a blank screen,
with scripts blocked a blank screen forever — and when hydration collided with other main-thread
work the `h1` painted while invisible and never became an LCP candidate. The template now starts
visible on the server and on the first client render (`initial={false}`, so hydration agrees), and
only navigations inside the app fade.

The hero's entrance no longer touches text either: at 430px the paragraph is the largest element
on screen, and animating it from opacity 0 put LCP at 1976 ms. The words are simply there; the
buttons and the card arrive after them.

Performance: landing LCP, worst viewport median of five runs, 9,096 ms → under 500 ms.

### feat(frontend): the landing page reads like a person wrote it, and ends on a picture (2026-09-28)

The owner asked for texts that are "not neural" — marketing, but never pushy. The page's copy was
accurate and written for a code reviewer: "no .dark block and no dark: utility", "access checks over
gRPC", "the editor writes isPublic: false on every save". Every line is still checkable against the
code; it is now written for someone choosing a task app. Section 04 says what the keys do in one
breath; section 06 calls its timeline a still frame and points at the live one; the refusals say
"no trash, no restore button" and "nothing repeats and nothing pings you".

The hero arrives in reading order — eyebrow, paragraph, buttons, card, 40–240ms apart — through a CSS
animation rather than framer-motion, so it runs before hydration and a slow script can never leave
the hero invisible; the `h1`, the LCP element, is never animated. The branch timeline in section 06
lays its messages down one at a time. The closing section is a card with the product's ring drawn —
when it scrolls into view, not on mount, so the first draw happens where someone sees it — around
"You and three others", closing the argument the private ring in the hero opened. The footer gains
the wordmark and its two links, lifted clear of the fixed audience mark.

### fix(frontend): the landing hero was 2px wider than a phone and cut at the right (2026-09-28)

Measured at 390px: the hero's whole column — eyebrow, heading, buttons, card — ended at x=392. The
page itself did not scroll sideways (`overflow-x: clip` on the body), so the overflow was silently
shaved off the right edge. The cause was intrinsic sizing: on phones the grid has no template, so
its one column is an implicit `auto` track sized by min-content, and the hero card's task title
(`white-space: nowrap` for truncation) contributed its full width — `min-w-0` on a flex item does
not reduce its min-content contribution. Every single-column-on-phone grid on the page carried the
same risk, so each is now `grid-cols-1` (`minmax(0, 1fr)`), which can never grow past its container,
and the hero title wraps instead of truncating (it was cutting "party" off "surprise party").
Re-measured: zero elements past either edge across the whole page at 390px.

### fix(frontend): every section label on the landing page had lost its style (2026-09-28)

`FIELD_LABEL_CLASS` was exported from `components/ui/field.tsx`, a `"use client"` module. The
landing page is a server component, and a server component that imports a constant from a client
module does not receive the string — it receives a client reference. Passed straight to `className`
it happened to render; passed through `cn()`, as `SectionHead` has always done, it vanished. So every
section eyebrow on `/` ("Reading the ring", "What a task holds", …) rendered as plain 16px body text
instead of the uppercase 12px caption the design system specifies, and nothing reported it.

The constant now lives in `components/ui/field-label.ts`, a plain module, and `field.tsx` re-exports
it, so client imports are unchanged. Server components import it from the plain module. A test pins
that both paths yield the same string.

### feat(frontend): "Stays put. Stays yours." — reliability and privacy you can poke (2026-09-28)

The owner called section 07 (a cookie probe about "your session") useless and asked for
reliability and privacy instead, told plainly, in a beautiful interactive block. The probe also
proved less than it said: on `/` the refresh cookie is scoped to the auth path and an anonymous
visitor has none, so "refresh_token is not readable" was true for reasons unrelated to `HttpOnly`.

Two tabs, three proofs each, every claim taken from a code-verified list:

- **Stays put** — *Undo sends nothing*: the product's `useUndoableAction` with a counter of the
  requests it would send (undo inside five seconds and it stays at zero). *It saves while you type*:
  the product's `useAutosave` against a pretend server, counting keys against saves. *A change and
  its notice travel together*: an illustration, captioned as one, of outbox delivery surviving a
  server restart.
- **Stays yours** — *We keep a fingerprint, not the key*: a random session key and its SHA-256,
  computed on the spot. *No trackers on the line*: every origin this page has contacted, read from
  the browser's own records, plus the cookie names scripts can see. *Every guess costs 210,000
  rounds*: one PBKDF2-SHA512 guess timed on the visitor's device at the real setting.

Each tab ends with an "Also true" list (session renewal, reconnects, lockout after five wrong
passwords, reuse detection for stolen session keys, session list, two-step sign-in with a QR code
drawn on our server). Nothing says "encrypted", "backed up" or "never lost", because none of that is
true of the code today. Helpers are in `lib/landing-trust.ts` with tests; `session-probe.tsx` is gone.

### feat(frontend): "Make one" — build a real task card in ten seconds (2026-09-28)

The owner called block 5 boring and asked for a much more beautiful, animated, interactive block.
It was five number buttons, a 14px meter and a bullet list of what a task can hold.

A list of features is a brochure; the card is the product. The block is now a builder: name a task
(the default title types itself in on first sight), say how much it matters, give it a day or a
rough week, pick a category, share it with Dana or Tom, add a note — and the shipped `TodoCard`
assembles itself beside the controls. Its own controls are live: the circle ticks it off and back,
a press on its body puts you in the title field, delete takes it away and offers "Make another".
One sentence under the card explains the last change, and a Greyscale switch keeps the old block's
point — priority is a length, never a colour — as something you can check.

Dates are computed at the moment of the click and always lie in the future (a fixed date would go
overdue and frame the card in the product's alarm colour); before the clock is known the near
option reads "In three days" so server and client agree. Category colours come from the palette
users actually pick from (`CATEGORY_COLOR_SWATCHES`). The mapping lives in
`lib/landing-task-builder.ts` with tests, including a year rollover. `priority-demo.tsx` is gone.

### feat(frontend): "Reading the ring" — a gauge you drive and a legend you keep (2026-09-28)

The owner asked for block 2 to be more interesting, clearer, more useful and animated. It was a
+/- stepper beside an 18px mark and a column of prose about "the state Planora cannot enter".

The useful thing hiding in it was that the ring on every shared task is a gauge. The block now
teaches reading it in a few seconds: on the left the ring at 224px with the count rolling in its
centre and the faces of whoever can see the task; on the right a slider (plus −/+ for anyone who
prefers buttons) and a legend — Private, Shared, Past eight, and Public, which is set apart as
"Not possible" and never lit. A marker slides between legend rows, a "Stops widening" tag appears
over the cut at eight, and one live sentence reads the gauge in words. On first sight, if untouched,
the count sweeps 0 → 3 so the ring opens three times; any press hands over at once.

The geometry is the product's own `redactionArc` via `AudienceRing`. The reading, the slider's
`aria-valuetext` ("Only you", "1 person", "9 people") and the noun under the count are pure
helpers in `lib/landing-audience.ts`, and `ringReading` cannot return `public`.

### feat(frontend): the hero card becomes a surprise party you can spoil (2026-09-28)

The owner asked for the landing page's first card — "the control card" — to be more beautiful,
clearer, more intuitive and more interesting. It was a small grey panel: a label, an 18px mark,
three chips and a line reading "0 people can read it", under a paragraph that told visitors to
"press the ring", which was not pressable.

It is now one concrete task where who sees it obviously matters: **"Plan Mira's surprise
party"**. Share it with Dana and Tom and the product's ring opens a little wider each time, a
line is drawn from you to each of them, and one sentence says who can see it. Add Mira — nothing
stops you — and her seat wobbles and the card says "So much for the surprise." The idea the
page exists to sell, that a task carries its audience, is learned in one tap.

The ring is `AudienceRing`, a large drawing of the same `redactionArc` the 14px badge on every
task uses, and the task row carries the shipped `RedactionBadge` itself. Empty seats are dashed
outlines with a plus rather than dimmed avatars (dimmed initials are text below the contrast
floor), the sentence is the one live region and is reserved at two lines, the chips' avatars are
hidden from the accessible name ("Share with Dana", not "DW Share with Dana"), and a bounded hint
nudges the first chip twice if nobody has pressed anything, then never again.

### fix(frontend): "Tick it off for me" on the landing page did nothing (2026-09-28)

Reported by the owner, and the cause was two lies deep. The block set `isCompletedByViewer` on the
card's todo — a field `TodoCard` never reads, since it renders "done" from its `variant` prop —
and handed the card no-op handlers, so the button changed nothing and the card's own check circle
played its animation and snapped back. The copy under it also claimed a viewer "cannot reopen" a
shared task they ticked, which the product allows until the owner has finished it for everyone.

The block is now two screens — Dana's list and yours — with every control wired: your card's own
circle ticks it off for you, its eye hides it, Dana's circle finishes it for everyone, and buttons
under each list do the same for anyone who would rather not hunt for a circle. The hidden copy is
the server's real projection (`HiddenTodoDtoFactory`: "Hidden task", no author, no description, no
audience, none of the owner's category). A dot on the line between the lists shows where each change
goes — yours stops halfway, Dana's crosses over — and one live sentence says it in words. State is a
pure reducer, `lib/landing-viewer.ts`, tested against the three product rules.

### fix(frontend): the landing sandbox could sign visitors out of their other tabs (2026-09-28)

Found while checking the sandbox notice's claim that "nothing leaves this tab" — it was false,
and the reason was worse than a leak. `DemoSandbox` seeded its fake session on mount, racing the
real `restoreSession()`:

- **Anonymous visitor.** The silent refresh failed a moment after the seed and called
  `clearAuth()` — wiping the demo session, so the landing keys went dead, and **broadcasting a
  logout to every other open tab**.
- **Seed first.** Restore found a token and POSTed the unsigned demo JWT to the real server's
  `validate-token` (through `lib/auth-public.ts`, which the adapter swap does not cover). The
  server said invalid; `clearAuth()` broadcast again.
- **Signed-in visitor.** Restore's refresh overwrote the demo token with the real one, and on
  leaving `/` the sandbox's teardown erased that real session — the next click to `/dashboard`
  found them signed out.

The sandbox now waits for `hasRestoredSession` and installs only for a visitor with no real
session; a signed-in visitor keeps theirs and gets "You're signed in — Open my tasks" instead.
While installed it restores the page's real `XSRF-TOKEN` on teardown (it used to overwrite it
for good), removes the persisted demo identity on `pagehide`, and re-seeds silently if a logout
broadcast from another tab clears it. A skeleton holds the console's footprint while it waits.
Verified live: the only auth request on `/` is the page's own restore, before the seed exists.

The console now behaves like `/tasks`: completing waits for the server and says "Task
completed!", failures are toasts rather than silent rollbacks, priority is owner-only and sends
the whole task, and the list stops listening while the editor is open (Escape in the editor
used to drop the list's cursor too). The key legend lights the row of the key just pressed.

Security: a page visit could end the visitor's sessions in other tabs.

### fix(frontend): clicking a task no longer draws a ring that will not go away (2026-09-28)

Reported on the landing page's keyboard block — "click a task and a frame appears around it; it
must only appear when you Tab to it, and go away when you click elsewhere" — and it was the same
on `/tasks`, because the cause is the shared list hook. A click focused the row (every row has a
`tabIndex`), focus set the cursor, and the cursor drew its outline. Input modality was never
consulted, and only `Escape` cleared it.

`useListNavigation` now holds the cursor as a **place** and a **visibility**. A click moves the
place — roving tabindex remembers the last row touched, so `Tab` and `J` resume from it — but
any pointer press (captured on `window`, mouse, touch and pen alike) hides the ring; `Tab` into
the list, a move, `gg`/`G` or `⌘A` show it. Only `Tab` counts as keyboard focus, so a dialog
opened by a click and closed with `Escape` does not bring the ring back when focus is handed back
by script.

Three more defects shared the cause and are gone with it: completing a task with the mouse handed
a ring to the task below it (the reconcile fallback), a click scrolled a half-visible card into
view under the pointer, and **`Space` after a click completed the clicked task** instead of
scrolling the page. A hidden cursor is now a place, not a target: the row keys return before any
`preventDefault`. `aria-current` follows the ring, and `TodoCard`'s memo compares it on its own.

### fix(frontend): one Undo could restore a deleted task twice (2026-09-28)

`useUndoableAction` called `commit()` and `rollback()` from inside `setPending(prev => …)`
updaters. Updaters must be pure, and React StrictMode (on) runs them twice in development: one
Undo rolled back twice — on the landing page the deleted task came back as two rows — and a
superseded action could be committed twice. The pending action now lives in a ref that is
read-and-cleared exactly once by whoever settles it (the timer, Undo, a superseding `run`, or
unmount); state only mirrors it for rendering. Tests render the hook under `<StrictMode>` and
count every call.

### fix(frontend): every rolling number lost the right edge of its digits (2026-09-27)

Reported as "the numbers on the right are slightly cut off, almost everywhere on the site" — and
measured: `NumberRoll`, which renders every counter, badge count and stat in the product, pinned
each digit column to `width: 1ch` with `overflow: hidden`. The design system documented this as
safe because "with tabular figures `1ch` is exactly one digit". It is not. `ch` is the advance of the
font's *default* zero, which in Plus Jakarta Sans is proportional: **7.00px at 14px bold, against
8.41px** for the tabular figure actually drawn. Every digit lost ~17% of its width on the right —
1.2px on a 12px badge, 2.05px on a 24px counter.

The column is now sized by the digit itself (an inline grid cell takes the tabular advance) and
clipped **vertically only**, with `clip-path: inset(0 -0.25em)` — the roll only ever needed to hide
the digit sliding in above and below, and `clip-path` also clips the outgoing digit that
`popLayout` lifts out as `position: absolute` (the column is `relative` so it lands in place).

`minDigits` had the same bug one level up: it reserved `minWidth: Nch`, 24px for two digits that
draw 28.09px, so 7 → 24 still nudged its neighbours. The reservation is now **drawn rather than
computed** — an invisible run of N tabular zeros as CSS generated content in the same grid cell, so
the cell takes the wider of the two, measured by the font itself. Generated content is never read
aloud and never matches a test query.

Verified in the browser: column width equals glyph width on all seven counters on `/` (overhang
0.00px), and the two-digit reservation measures 28.09px. The tests that encoded the `1ch` assumption
were rewritten to assert the real contract.

### build(frontend): verify in a side build directory, beside a running server (2026-09-27)

`next build` rewrites `frontend/.next` in place, and rebuilding under a live `next start` tears it
into an error page. `next.config.js` now takes `distDir` from `NEXT_DIST_DIR` (default `.next`), and
`class-audit.mjs` reads the same variable, so a verification build can live in `.next-verify`
while the launcher keeps serving `.next`. ESLint and Vitest now ignore `.next-*/` — without that,
one side build produced 101 lint "errors" and 203 warnings, every one of them in generated chunks.
`.gitignore` covers the side directories. See `docs/development.md`.

### feat(frontend): the landing page stops looking like nine of the same section (2026-09-22)

The owner's verdict on the previous pass was that nothing much had changed to look at, and that
was fair. The work had gone into defects and the data layer — real, and invisible. The page itself
was still nine identically centred sections, every heading at `display-sm`, separated by nine
identical hairlines: **eight type sizes exist and it used three**, with `hero` and `title` spent
nowhere at all.

**The rhythm varies now.** One `hero` statement at 64px where there had been 32. `display` for the
three turns in the argument. `title` inside the cards. Numbered sections, so the page reads as an
argument with parts rather than a stack. One **inverted full-bleed band** in the middle — a
surface, not a theme, using the reverse ink ramp the design system keeps for exactly this — with
the branch card floating white on `ink`. And **one section where the reading direction turns
sideways**, spent on the list of things the product refuses to do, because that is the page's most
unusual claim and it deserves its most unusual movement.

**Elements arrive individually.** Eight cards appearing together read as one render; eight cards
50ms apart read as a list being laid down. Capped at eight steps, per § 9.9.

None of this touches colour or the type scale, because the headroom was never there. It was in
composition, scale contrast and motion, which the system leaves wide open.

**Two regressions caught by the gate, both mine.**

*Ninety contrast failures.* The section numerals were `ink-faint` on the reasoning that
`aria-hidden` made them decorative strokes. Measured at 2.42:1 and 2.52:1 against a required 3:1 —
and the design system is flat about it: "`text-ink-faint` is never correct." A 32px numeral a
sighted reader uses to place themselves in a page is text, whatever the aria attribute says. Now
`ink-subtle` at 4.74:1.

*LCP moved from ~350ms to ~1770ms on three viewports, consistently.* Not noise — the median of five
said so. Recomposing had dropped the fade-in from the section headings and the demo blocks, so they
were `opacity: 1` at first paint and therefore LCP candidates; during progressive load a
below-the-fold paragraph is briefly inside the viewport, and the ceiling block's prose (49,392px²)
beat the hero (39,102px²) with a load-time timestamp. `loadMs` was flat throughout — the page was
never slower, the metric had moved to a later-painting element. Restoring the fade fixed it, and
the fade was the design intent all along: these sections are revealed on scroll, so at load they
are genuinely not visible and LCP counting them was the artifact.

Measured after, five runs, nine viewports, signed out: **median LCP 456 ms** worst viewport against
a 1200 ms ceiling, **CLS 0** across 45 cells against a 0.0014 invariant, 0 contrast failures, 0
targets under 44×44, 0 unnamed, 0 horizontal scroll, 0 console errors. Clean in all three modes —
data, reduced-motion and dark-OS.

### feat(frontend): the landing page's argument follows the scroll (2026-09-22)

**One mark, riding the whole page.** The page argues a single thing — a task carries the list of
people who can see it — and the redaction arc is that argument as a drawing. Rather than appear
once and scroll away it now tracks the reader: private in the hero, opening as the sharing section
explains reach, holding at the eight-viewer ceiling, closing again by the time the page is talking
about the session. One continuous statement instead of a sequence of effects.

**Scroll drives an integer, not a fraction.** You can share a task with three people, never with
3.7, so a continuously-interpolated arc would depict a state the product cannot hold. Scroll picks
a whole viewer count and `RedactionBadge` animates between counts on its own shipped 220ms
`pathLength` transition — which reads as continuous because consecutive steps overlap, while never
drawing a lie. React stays out of the frame loop: `useMotionValueEvent` writes to a ref and calls
`setState` only when the integer changes, so the whole page costs about a dozen renders end to end.

**Section headings drift, and it is free.** `transform` and `opacity` composite — they cannot
produce a layout shift — so scroll choreography costs nothing against this route's CLS invariant.
Measured: **0** across 45 cells. What transforms do cost is containing blocks, and that is the real
constraint: a transform on an ancestor silently re-parents a `fixed` or `sticky` descendant. So the
drift is applied only to headings and prose, never to the nav (`sticky`) and never to a block
holding a non-portalled fixed control. The nav is still `position: sticky` after the change, checked.

**A leak found by looking at a screenshot.** Seeding a sandbox session made the nav read "Open
Planora" to a visitor with no account, and following it would land them on a guarded route the real
API cannot serve — the sandbox answers for the landing page, not for the app. The nav now ignores a
demo session.

**The measurement protocol earned its keep.** A first pass over three runs reported a median LCP of
1732 ms at 390 px and failed the 1200 ms ceiling. The five-run median specified in the plan reports
**324 ms** at that viewport and 652 ms at the worst one. The raw samples show why: outliers of
1724–2432 ms appear sporadically across viewports and runs on identical code, and a median of three
is vulnerable to two of them landing together. Median of five, as written down, or the gate reports
noise as regression.

### feat(frontend): the landing page runs on the product's real data layer (2026-09-22)

**⌘K, ⏎ and E now work on `/`, and the page can finally say so.** The keyboard block's claim was
downgraded a commit ago because it was false — the palette returns `null` without a session and
most of the map was dead. Rather than soften the copy permanently, the page now earns it: a demo
sandbox swaps `api.defaults.adapter` for an in-memory implementation of the product's own HTTP
contract and seeds a session, so ⌘K opens the real command palette and searches real tasks, ⏎
opens the real branch editor with its Author's Note, presence line, redaction badge and subtasks,
and E opens it with the caret in the title.

**What is real, precisely.** The transport is replaced — the layer below everything. Above it, run
unchanged: the request interceptor (Authorization from the store, the CSRF echo, `traceparent`),
the response interceptor (401-refresh-retry, 403-CSRF-retry, cancellation, the error-logging
policy), all sixteen typed functions in `lib/api.ts`, and `parseApiResponse`'s three envelope
shapes. The previous demos held their own React state, which looked identical and proved far less:
an optimistic update that is never contradicted by a refetch is not evidence of anything.

**Mutations really mutate.** Completing a task moves it between the active and completed lists;
deleting one takes its branch with it; a posted comment comes back on the next read; a reply
carries the quoted author and preview. `useUndoableAction` still defers the DELETE for five
seconds and drops the timer on undo, so on this page — exactly as in the product — an undone
delete never reaches the API at all.

**Two shapes the adapter gets right because the audit mock got them wrong.** `/comments` is paged
and `/subtasks` is bare; `fetchComments` reads `.items` while `branch-feed` spreads the response
directly. They are not symmetric, and either one backwards fails silently. Matchers are also
ordered narrow-to-wide, because `/todos` as a substring swallows `/todos/{id}/subtasks`.

**One defect found and fixed while building it.** Seeding a session turned on the global
`RealtimeManager`, which had only ever been inert on the landing page because nobody was
authenticated there. It opened a SignalR socket, failed against a gateway that was not there, and
retried on its own backoff indefinitely: 486 console errors on a single page view. The gate lives
inside the lifecycle effects rather than in the component's render, because the flag is a plain
module value and a render-time guard is evaluated once, before the sandbox has seeded anything,
and never again. Measured after: 0 console errors across 9 viewports.

Measured with the sandbox live, signed out, 9 viewports: CLS **0** everywhere, 36 interactive
targets, 0 under 44×44, 0 unnamed, 0 contrast failures, 0 horizontal scroll, 0 console errors,
37 focus stops with 0 missing an indicator, one `h1` and no level skips.

### fix: the password-reset email led to a 404, and the shader ran on NaN (2026-09-21)

**Nobody could reset a password.** `FrontendLinkBuilder.PasswordReset` built its link as
`/reset-password?token=…`, and that route does not exist — the screen lives at
`/auth/reset-password`. The line directly beneath it, for email verification, gets the `/auth`
prefix right, so this was a one-word asymmetry that killed an entire recovery flow. Fixed at the
source, and `/reset-password` plus `/verify-email` now answer 308 to the real routes, because the
broken links are already in people's inboxes and stay valid for 24 hours.

**The animated background was rendering with NaN colours.** `ColorBendsLayer` passed
`["var(--pl-line-strong)", …]` into `hexToVec3`, which strips a leading `#` and then calls
`parseInt("va", 16)`. All three tones reached the GPU as `[NaN, NaN, NaN]` through a clean
`uniform3fv` call with `uColorCount = 3` — no error, no warning, a broken background on every
route. A uniform cannot resolve a CSS custom property; WebGL never sees the cascade. The colours
now come from `tokens.color` as real hex, and `hexToVec3` returns mid-grey with a dev warning
instead of NaN for anything that is not a hex triple. Every existing test for it passed a valid
hex, which is exactly why this shipped.

**The skip link had no target on any auth screen.** `auth/layout.tsx` exists for the sole purpose
of giving those five screens a `<main>` landmark, and it had no `id` — so the root layout's
`href="#main"` pointed at nothing on all five. One attribute.

**`useBranchRoom` retried the socket forever for anyone without a session.** It starts the
connection itself instead of waiting for `useRealtimeLifecycle`, which made it the only realtime
entry point with no authentication check. With no token `accessTokenFactory` returns `""`, the
handshake fails, and the client's own backoff retries at 2s/5s/10s/30s indefinitely, logging each
round. Harmless on a guarded route — which is why it was never noticed — and a permanent
background loop anywhere public. Its test seeded no session and passed anyway; it now seeds one
for the happy path and asserts silence for the three ways a session can be absent.

**The audit mock had four wrong response shapes, and the branch has been rendering empty under
`--mock` for as long as the file has existed.** `fetchComments` reads `{ items, totalCount }`;
the mock returned a bare array, so `items` was `undefined`, `(res.items ?? [])` collapsed to
`[]`, and the feed drew nothing. `/viewer-preferences` answered `{ hiddenFields,
redactedFieldNames }` where the client reads `hiddenByViewer`/`completedByViewer`;
`/notifications/summary` answered `{ unreadCount, total }` where `SummaryDto` wants
`{ totalUnread, perTask[] }`, so the bell always read zero; and `/notifications` returned an
object where `loadList` maps over an array. All four now match what the client actually reads,
and the branch scan confirms it: the feed renders its Author's Note, its messages and its
subtasks. Some earlier audit numbers for branch-bearing routes therefore described a partly
broken mock.

### fix(frontend): /login and /register stop being 404s (2026-09-21)

Those are the paths people type, bookmark and paste into emails, and every one of them was a
hard 404: the pages live under `/auth/*`, `next.config.js` had no `redirects()` function at
all, and nothing else mapped them. `/login`, `/register`, `/signin` and `/signup` now answer
308 to the real routes — permanent because the destination is not going to move, and 308
rather than 302 because it preserves the method if anything ever POSTs to one by mistake.

### fix(frontend): one refusal, one message, one place — and one password rule (2026-09-21)

**The sign-in and create-account screens stopped saying things twice and stopped saying
things wrong.** Every submit-time failure fired an inline banner *and* a toast carrying the
same sentence — so a sighted reader saw it twice, while a screen-reader user heard it once
from the toast and had nothing left beside the field to return to, because the banner had
neither `role` nor `aria-live`. The banner now announces and the duplicate toast is gone. A
409 lands on the email field instead of a banner, so the offending control is the one marked
`aria-invalid`. 401 and 400 no longer share a sentence: reporting a malformed request as
"Incorrect email or password" sent people off to reset a password that was never the problem.
Two-factor is detected by error code rather than by sniffing the message text for "2fa" — a
branch that was hostage to the server's prose.

**One password rule, in one file.** Sign-in accepted `min(6)`; create-account required 8 plus
four character classes; `confirmPassword` was a third rule again, `min(6)` with no message, so
failing it showed an empty error. The sign-in form was advertising a shape of password that
could not have been created. `lib/password-policy.ts` now holds the rule both screens import,
mirroring the server's own validator, and `confirmPassword` is no longer posted to the API —
it is an agreement between two fields, and sending it transmitted the password twice.

**The dark panel became a panel again.** Half the viewport, six marketing claims and a 2×2
grid of "statistics" whose numbers were words — on a screen whose only job is one form, which
was therefore the smaller half of its own page. It is now 2/5 wide with one sentence, and
`aria-hidden`, because it carries no action and a desktop screen-reader user was walking all
of it before reaching the email field. The wordmark moved into the form column at every
breakpoint, in the same change, so hiding the panel costs no orientation.

**The password strength meter was animating `width`.** A layout property, on every keystroke,
over `deliberate` 480ms — a duration the scale reserves for a number roller and a progress
ring, four times the 320ms ceiling for a response to input. It is `transform: scaleX` on a
full-width track now, so it composites and cannot shift anything. The static scanner could not
see it: it greps for `transition-all`.

Measured signed out over 9 viewports: max CLS 0.0011 on sign-in and 0.0001 on create-account,
0 contrast failures, 0 unnamed controls, 0 focus stops without an indicator, 0 console errors.
The `Remember me` checkbox measured 16×16 and now carries `.touch-target`; the only remaining
sub-44 targets on either screen are links inside a sentence, which WCAG 2.5.8 exempts.

### feat(frontend): the landing page says the one thing, and lets you check it (2026-09-21)

**`/` went from two blocks to nine, five of which you can put your hands on.** The old page
described the product in four cards; this one mounts the product's own controls on fixtures. The
audience arc opens as you add people, the real `useListNavigation` drives real `TodoCard`s with
`j`/`k`/`Space`/`Delete`, the undo window runs its five seconds in front of you, and `?` opens
the application's actual shortcut map — because `ShortcutsHelp` was already mounted globally and
the key already worked here.

**Three claims on the old page were wrong, and are gone.** "Per-viewer redaction — show exactly
what each person should see" promised owner-controlled field-level redaction, which does not exist
in the code: the only redaction in `Services/` swaps a hidden task's title for "Hidden task".
"Short-lived sessions" was wrong (the session is seven days). A bare "CSRF protection" overstated
a middleware registered in the Auth API only. `design-system.md` § 14 had reserved the word
`redaction` for the unbuilt feature, which is how the promise got written in the first place; that
row now describes what is built, and the one unbuilt capability carries an explicit roadmap marker
on the page.

**The security block proves instead of promising.** A button asks the browser for every cookie
JavaScript can read on the origin and prints the names — never the values — and `refresh_token` is
not among them, because `HttpOnly` means it cannot be. The guarantee fails in front of the visitor,
in their own browser, with no network request and nothing to take on faith.

**`/auth/login` has a signed-out baseline for the first time.** Every scan in the repository since
2026-09-12 passed `--mock`, which mints an access token, so the login cells recorded `/dashboard`
— 65 targets and an `h1` reading "You have 11 tasks." `mock-api.mjs` now takes `--anon`, answering
`/auth/refresh` with `204 No Content` the way the real server does when there is no refresh cookie.
The first honest run immediately surfaced three targets under 44 px on the sign-in form that no
scan could previously see.

Performance: LCP median of five runs, worst viewport 668 ms; CLS **0** at every viewport in all
three modes, against a 0.0007 baseline and a 0.0014 invariant. The shell became a server component
so the LCP text ships in the first byte instead of waiting on hydration. The median is not
decoration: the same code measured 372, 2656, 372, 2708 and 380 ms at 1440 px, so a single run
cannot tell a regression from noise.

### fix(frontend): finish the map, and let one measurement overrule an argument (2026-09-15)

**`E` no longer lies.** The keyboard map prints "Edit it in place" beside it, and `E`
opened exactly what `Enter` opened. The title was already editable in place in the
branch; it just needed the door opened with the caret in it. Ignored for a viewer who
does not own the task — opening a field somebody cannot save would be a worse lie than
the one it fixes.

**The one decorative motion the product allows itself now exists.** BLUEPRINT moment 4
step 4 asks the surface to breathe once when a person arrives; the `breath` keyframe
had been sitting in the Tailwind config, declared and used nowhere, shipping as dead
CSS in every build. It is built on `PresenceRow` — presence lives there — as
`scale 1 → 1.006 → 1` over `slow` 320, keyed on the arriving ids so it is an event
rather than a state. The keyframe is gone; framer owns the motion.

**A `role="button"` span was nested inside a `<button>`.** The create panel's clear
control had its own hand-written key handler and a `stopPropagation` — the tell that a
control is in the wrong place. Nesting one control in another leaves the inner one out
of the accessibility tree entirely, so clearing a date or a category did not exist for
anyone not using a pointer. It is a real sibling `<button>` now, and its test presses
Enter on a focused control instead of dispatching a bare `keydown`, which would have
passed against the old span and against nothing a browser does.

**Moment 9 was built, measured, and reverted — and that is the useful part.** The
long-standing reason for refusing a transform on `app/template.tsx` was argued rather
than measured, so it was measured. framer-motion does clean up: an element that runs a
`y` animation and settles reports `transform: none`, `will-change: auto`, and a fixed
child of it anchors to the viewport. But the cost is not the drift during the
animation — it is the instant the containing block disappears, when a fixed control
stops being laid out against the ancestor and starts being laid out against the
viewport. `/tasks` at 390px, four runs each: **0.0037** with opacity alone, **0.0600 /
0.0607 / 0.0600** with the transform. Sixteen times worse on the product's main screen
for an 8px rise, attributable to one node at 339ms. Reverted, with the numbers written
into both `template.tsx` and the design system so nobody has to re-derive them.

**The scanners were still reporting things that are not there.** `static-scan`'s
clickable-element check used `[^>]*?` to read a tag's attributes, which cannot span an
`onClick={(e) => …}` — the `>` in the arrow ends the match, so a handled control read
as unhandled and a `stopPropagation` shield read as a control. Replacing it with a
brace- and quote-counting reader surfaced a `<p onDoubleClick>` that the truncation had
been hiding, and then an apostrophe in a `// button's gating` comment sent the new
reader thousands of characters into the next component — the same defect that broke
`a11y-static.mjs` once before, which is why both parsers now skip comments first. With
that done: **0 unsafe clickable elements**. Click shields and dismissal backdrops are
recognised for what they are, and a `@legacy-data` marker now exempts stored keywords
from the Cyrillic sweep the way `@colour-data` exempts a user's own colours.

Final matrix, 88 cells: 0 contrast failures, 0 of 237 focus stops without an indicator,
0 unnamed controls, 0 horizontal overflow, 0 heading skips, 0 routes without `<main>`,
0 console errors, worst CLS **0.0106**, worst LCP 2668ms. Tests **927** passing, lint
and types clean, 0 dead utility classes, 375 documentation links resolving.

### fix: frontend — one key, one meaning, and a header that stops jumping (2026-09-15)

A coherence pass over the surfaces the previous entry added, plus the defects that
pass turned up.

**`C` was bound twice.** Both `/dashboard` and `/tasks` registered a capture-phase
listener that opened the *full* create panel, so the bare `c` inside `QuickCapture`
never fired on either screen — while the `?` map printed "Capture a new task" beside
it. The key did the opposite of what it promised: it opened the surface that asks for
priority, due date, category and audience before it will accept a task, which is the
decision-at-capture the quick path exists to avoid. Both page handlers are gone,
`QuickCapture` owns the key everywhere it is mounted, and the command palette's one
creation entry is now "Capture a task" — a palette that prints a key beside a row it
does not perform teaches the wrong binding, and the user finds out later from a
surface that disagrees. The create panel's own "press C to open" subtitle and its
never-read `shortcutHint` prop went with them.

**Two screens deleted the same object two different ways.** The dashboard raised a
`ConfirmDialog` reading "This action cannot be undone", which was true of the request
and false of the intent — the whole point of the five-second window is that nothing has
been sent yet. It now uses the same `useUndoableAction` path as the task list,
restoring into both the page list and the stats list at their recorded indices.
`/tasks/completed` keeps the dialog: an archive entry is not in a list anyone is
scanning, and the undo bar has nowhere to sit there.

**The task header reflowed when the count gained a digit.** The status pills start at
`0` while the list loads and settle on a real number, and on a 390px screen that one
extra character pushed the title row past its wrap point: everything below jumped 54px,
for a measured CLS of **0.119** — the worst cell in the matrix. `NumberRoll` now takes
`minDigits`, which reserves the space without zero-padding the value. The same cell now
measures **0.0037**, and no cell in the matrix exceeds 0.04.

**The card said three things with one colour.** `border-accent` was returned for "in
progress", for "shared", and for both at once, so a task somebody had taken into work
and a task merely visible to a friend were drawn identically. The combined case painted
three sides `rgb(99 102 241)` — an indigo in no token, no palette and no other file,
which the design system's first rule forbids outright. The border now says exactly one
thing, overdue outranks in progress, and sharing is said by the redaction arc instead —
which is also now on the editor's visibility token, the control that changes it, rather
than as a second static copy beside the title that read "Shared 0" while the token two
lines below read "public · 0".

**Also fixed:** the command palette read `navigator.platform` during render to choose
between `⌘` and `Ctrl`, which is a hydration mismatch on every Mac — it now shares the
`?` map's after-mount resolution. The `OPEN_CREATE_EVENT` channel had no dispatcher
left and was removed end to end. Quick capture's input drew a hard-cornered focus ring
across the middle of a fully rounded pill, and its collapsed bubble floated over the
centre of a 1440px card grid — it is a phone affordance and now hides above `sm`, while
the key that opens it stays bound at every width. A `border-radius: 14px` in
`globals.css` was the one value in the product sitting between two steps of its own
scale. Two ESLint warnings — a stale disable directive and a ref read in an effect
cleanup — are gone; the frontend now lints clean with zero warnings.

**The measurement tools were reporting things that were not there.** `static-scan`
counted prose in comments as colour literals (a doc comment reading "`#abc` or
`#aabbcc`"), a GLSL `#define` as a third, every `repeat: Infinity` loop as a duration
violation, and `zIndex: tokens.layer.popover` as a z-index named "tokens"; it also did
not know about the `@colour-data` exemption its sibling contract test keys off, and its
detail JSON is only written with `--json`, so a reader who opened it after a fresh run
got a report from whenever it was last written. All six are fixed, and the tool now
says when the file on disk is older than the run. With the noise gone the product
measures **0 colour literals** and **0 genuinely off-scale values**. A new
`link-check.mjs` checks every relative markdown link and anchor in the repository —
375 across 67 files, all resolving.

Tests: **917** passing (79 files), coverage 94.75% statements / 86.18% branches /
94.91% functions / 96.37% lines against an 85% gate. Build clean, lint clean, zero dead
utility classes, 0 invisible focus indicators across 237 focus stops.

### feat: frontend — the keyboard, the people, and the transition that explains the model (2026-09-14)

This update completed the planned interactions and introduced keyboard navigation
for task lists.

**The list has a cursor.** `J`/`K` or the arrows move it, `Enter` opens, `Space`
completes, `E` edits, `1`–`5` set priority, `X` gathers a selection, `Shift`+arrow
extends it, `⌘A` takes everything and `Delete` removes the one under the cursor with the
five-second undo window. `G G` and `Shift+G` jump to the ends. The cursor is keyed on the
task's **id**, never an index: completing a task removes a row and a filter replaces the
whole array, and an index-based cursor then points at a different task than the one being
read. Priority sends the whole task rather than `{ priority }` — the endpoint is a PUT, so
a partial body would clear the title, the date and the audience.

**`?` shows the map.** One exported `SHORTCUT_GROUPS` is the only list; the `⌘` versus
`Ctrl` spelling is resolved in an effect after mount, because reading `navigator` during
render emits one spelling from the server and the other from the client and React throws
the whole server pass away as a hydration mismatch.

**Capture in six seconds.** A 56×56 control in the phone's thumb zone that expands into a
single field — the button and the bar share a `layoutId`, so the circle *becomes* the bar
rather than crossfading into it. No priority, no date, no category, no audience: a
decision at the moment of capture is why a thought stops being written down at all.

**The dialog grows out of the card that opened it.** Opening a task is the one navigation
that carries a claim — *this card is that screen* — and a dialog that fades in from the
centre of the viewport says the opposite. The pressed card's rect is recorded on the press
and the editor animates from it, by keyboard as well as by pointer. Not a framer-motion
`layoutId`: that would give all 200 memoised cards a projection node and a measure on
every list change, for an effect used on one card at a time. The scale is uniform and
clamped — independent x and y would match the card exactly and shear every glyph in the
dialog on the way.

**Presence and redaction, as shapes.** `PresenceRow` shows who is in a task as faces, and
treats the difference between two id sets as an event: a new face springs in and is ringed
once by a stroke that draws itself. First mount is deliberately not an event — a page load
would otherwise ring everyone at once and teach, on first exposure, that the ring means
nothing. `RedactionBadge` draws the audience as an arc that opens and closes, so the one
promise this product makes that a list app does not is a shape rather than a word.

**Realtime that does not move the list under the pointer.** An arriving change is applied
only at the top of the list with nothing else open; anywhere else it queues behind a pill.
Inserting above the viewport moves every row under a click the user had already committed
to. Deletions are exempt — they only shorten the list, and leaving a pressable card for a
task that no longer exists earns a 404 for doing the obvious thing.

**A selection is worth having only if something can be done to it.** The selection bar
states the count before the verb, deletes the whole batch under one undo window, and takes
no keyboard binding of its own.

**Fixed along the way.** The weekly ring interpolated a `strokeDasharray` string over
1500ms with a spring layered on a tween — three times the ceiling the motion scale sets,
and long enough that the number beside it finished rolling while the arc was still moving;
it is now drawn with `pathLength` over `deliberate` 480ms, on the same beat as the numeral.
`useShortcutsOverlay` guarded `contenteditable` with `isContentEditable` alone, which
reports on an ancestor rather than the node an event came from — `?` was reaching through
every rich-text field in the product. `UpdatePill` returned `null` above its own
`AnimatePresence`, so its exit had never once run. Quick capture showed its error in a live
region with no `aria-describedby`, so a user who left the field and came back had no way to
find out why their task was refused.

**Also.** `class-audit.mjs` was reading prose out of comments inside `cn()` calls and
reporting words like `border-radius` as dead utilities. A tool that reports defects which
do not exist is worse than one that misses some, because every future run has to be
re-adjudicated by hand.

Tests: 905 passing, up from 718.

### feat: frontend — a command palette, undo, and the motion that makes it feel alive (2026-09-14)

This release introduced five interactions, including keyboard search.

**Command palette (Cmd/Ctrl+K).** The keyboard path used to stop at Tab. The palette
searches the user's real tasks by subsequence — `bfl` finds "Book the FLights" — and
lands on that task's branch from anywhere, and it shows the shortcut for every command
it lists so it teaches the rest of the keyboard rather than replacing it. Results are
scored, then regrouped: a pure score order interleaves the headings into
"TASKS / ACTIONS / TASKS". It follows the ARIA combobox pattern, so focus stays in the
input while `aria-activedescendant` moves and arrow keys never interrupt typing.

**Undo instead of confirm.** Deleting a task no longer opens a dialog. The card leaves
the list at once and the DELETE is only sent when a five-second window closes; undo
cancels the timer so nothing ever reaches the server. That distinction matters — the API
has no restore endpoint, so an optimistic delete with a "restore" button would be a lie.
Verified with the network watched: delete sends nothing, undo leaves it still sending
nothing five seconds later, and letting the window close sends exactly one request.
Confirmation still guards deleting an account and revoking every session, which are
irreversible on the server.

**NumberRoll.** A counter that hard-swaps reads as a re-render; the eye registers
"different", not "changed". Every digit is now its own column, staggered 30ms from the
right — the order a carry propagates — so 9 → 10 grows a column instead of replacing a
glyph. Three of the counters it replaced were keyed on their own value and therefore
re-mounted on every change, springing in from scratch to report that one task had been
completed.

**InkCheck.** Completion is drawn rather than popped: ink grows from the centre and the
stroke draws 80ms behind it. A checkmark that fades in announces "a state changed"; one
whose stroke is drawn announces "you did that". The exit stays a plain fade, because
un-completing is an undo, not an achievement.

**A dashboard that answers the questions people arrive with.** The hero said one
sentence — "You have 11 tasks." — across a 1440px screen. It now carries what is late,
what is due today and what is shared, each a filter rather than a label. The weekly block
said "3 Completed"; it now shows the week's shape in seven bars built from completion
timestamps already in memory, as one spoken sentence rather than seven labelled bars.

Cards also rise into place in reading order, 40ms apart and capped at eight steps —
uncapped, the twentieth card waits most of a second and the stagger stops being rhythm.

Documentation: `docs/design-system.md` gains the new primitives with the reasoning behind
each, and `docs/frontend.md` gains a keyboard reference and the three rules that keep
single-letter shortcuts from firing while someone is typing.

Performance: JS chunks 1833.0 KB, up 18 KB from the post-three.js low — the palette alone
is worth more than that out of the 506 KB three.js spent drawing one quad

### feat: frontend — a design system that is enforced, not described (2026-09-14)

The figures below come from source checks and a production build of this revision.
The scan at `82846182` used nine viewports for seven routes
and five for the other five routes. Across data, reduced-motion and dark-os modes,
the matrix contained (7 × 9 + 5 × 5) × 3 = 264 cells.
The tooling that produced them lives in `tools/ui-audit/` and re-runs on demand.

**Accessibility.** Contrast failures across the matrix went from 15 distinct pairs
(worst 1.48:1) to zero. Every focus stop now carries an indicator clearing WCAG 2.4.11 —
that took two passes, because the first only reached the auth screens. Tailwind's
`outline-none` does not remove an outline; it sets `2px solid transparent`, which beats
the deliberately zero-specificity `:where(...):focus-visible` rule in `globals.css`. Six
auth routes, seven text controls in the branch editor, the navbar composer inputs and
every `Button` variant were affected: the Button rings composited to between 1.12:1 and
2.10:1 where 3:1 is required, and the inputs to nothing at all. `<main>` went from 7
routes missing it to none; one `<title>` became twelve; unnamed controls went from 12 per
list screen to zero; heading-level skips from 3 to zero. Targets under 24×24 are down to
the inline links that WCAG 2.5.8 exempts.

**A dead focus trap in every dialog.** `useFocusTrap` returned a `useRef`, and every modal
mounts through `ModalPortal`, which renders `null` on its first pass. The effect ran a
tick early, found `null`, and — because `active` never changed afterwards — never ran
again. Focus never entered any dialog, Tab walked straight out to the page behind, and
focus was never returned to the trigger. The hook's own tests passed throughout, because
they mounted it without the portal that every caller uses. It is a callback ref now,
verified by driving the real category modal: 40 Tab presses, zero escapes.

**Silent-failure classes.** Several defects produced no build error, no type error and no
failing test. A Tailwind class naming something the theme does not define emits no CSS at
all — the segment error page's Retry button was styled `bg-primary-600`, a colour that has
never existed here, and rendered as white text on a transparent background on every error
page. `text-center/30` is an opacity modifier on a text-*align* utility and matched
nothing, so that empty state was never centred. `accent-surface` (a background fill) was
used as a text and icon colour in eight places at roughly 1.2:1, and `gray-400` — the same
`#a3a3a3` the tokens publish as non-text-only — carried text in nine more.

**The system itself.** `design-tokens.ts` is now the only place a visual value is
declared; `tailwind.config.ts` derives its whole theme from it. The five rules that file
opens by listing are enforced by `src/test/quality/design-tokens.contract.test.ts`, which
reads the source tree — for a while the file named a test that did not exist. Colour
literals that are genuinely data (the category swatches a user picks, notification tints,
the colour picker's hue geometry) are exempted by an `@colour-data` marker in the file
that holds them, because three separate sweeps had corrupted them by mistaking them for
theme.

**New primitives.** `StatusPanel` replaces six hand-built empty and error states that had
drifted apart — 56px icon plates against 64px, a title that was a `<p>` on one screen and
an `<h2>` on the next. `Field` owns the label-to-control association, `aria-describedby`,
`aria-invalid` and the alert role, and takes its control as a render prop so those props
cannot be dropped at a call site; it replaces four wrappers, one of which announced
"Email Passwords don't match" as a field's name. `Overlay` collects portal, dialog
semantics, focus trap, Escape and scroll lock. No overlay had locked page scroll, so a
wheel over the backdrop scrolled the page underneath and a phone chained the scroll out
of the sheet entirely.

**Language.** The UI ships as `<html lang="en">`, but four routes still raised a Russian
toast, presence read "печатает…", the auto-deletion badge counted down in Russian against
a hardcoded `ru-RU` locale, and the subtask confirmation carried a full Slavic plural
table. All of it is English. Four sites formatted dates with a bare
`toLocaleDateString()`, which under force-dynamic resolves to the container's locale on
the server and the visitor's in the browser — a hydration mismatch that costs the server
pass. `lib/datetime.ts` pins the locale in one place.

**Documentation.** `docs/design-system.md` and `docs/frontend.md` are new: every token with
the contrast figure that justifies it, the enforced rules, the primitives, and the failure
modes the system is built against. Recomputing those figures corrected six that had been
transcribed wrong (alert is 6.47:1, not 7.00; focus 19.80:1, not 18.88).

Performance: JS chunks 2229.4 KB → 1814.6 KB; fonts 24 files / 492 KB → 8 / 232 KB
Performance: three.js removed — 506.7 KB to draw one fullscreen quad, replaced by ~90
lines of raw WebGL with a pixel-identical result

See [interface checks](tools/ui-audit/README.md) for the current verification commands.

### fix: launcher — detect a foreign process squatting on a Planora port (2026-08-24)

`Test-PortFree` probed a port by binding `127.0.0.1`, which Windows grants even when another server
already holds the same port on `0.0.0.0` or `[::]` — so an occupied port was reported free. A second
Kestrel then started next to the squatter (each on a different address family, both logging a
successful start) and whichever family the caller resolved to decided which application answered.
Concretely: an unrelated local API on `5100` answered the gateway's `todos` downstream calls, so every
`/todos/api/v1/*` request came back `404` from a server that had never heard of the route, while the
launcher and the Todo API logs both reported healthy.

The probe now asks `Get-NetTCPConnection` whether *anything* is listening on the port on any address
family, and only then attempts exclusive (`SO_EXCLUSIVEADDRUSE`) wildcard binds on both IPv4 and IPv6.
`Stop-PlanoraProcesses` checks every port it owns — REST, gRPC and the frontend — and aborts the run
naming the process, PID and executable holding the port instead of starting a service that cannot be
reached; a port with no owning process (a socket in `TIME_WAIT` from the run just stopped) only warns,
so ordinary restarts are unaffected. `Get-PortOwner` now also returns `ExecutablePath`, since two
unrelated .NET services are both just "dotnet" by name.

A second half of the same incident: the launcher decided what it was allowed to kill by process
*name*. `Get-PortOwner` flagged any `dotnet`, `node` or `Planora` process on a Planora port as a
stale run of our own, so `Stop-PlanoraProcesses` and the Ctrl+C shutdown path force-killed an
unrelated local API that happened to sit on `5100` — the EDU-ECON backend, in practice. Ownership is
now decided by provenance instead: `Test-ProcessUnderPath` walks the process and its six nearest
ancestors and asks whether any of them was launched from inside the Planora tree. The ancestor walk
is required because a service started through `dotnet run` or `npm run dev` lives under
`cmd -> npm -> node` and only one link in that chain carries the repo path; the walk is depth-limited
because Windows recycles PIDs and a parent chain can loop back on itself. `Get-PortOwner` and
`Assert-PortsFree` take an optional `-RepoRoot` for this and keep the old name-based guess only as a
fallback for callers that cannot say where Planora lives. A foreign owner is now reported as a
conflict to resolve, never terminated.

### feat: data-retention — purge soft-deleted user accounts (2026-07-08)

Closes the final accumulation vector found by the completeness audit: a deleted account is soft-deleted
only, and unlike every other soft-deletable entity it was never physically purged. `UserSoftDeletePurgePolicy`
(Auth) now removes accounts soft-deleted longer than `SoftDeleteGraceDays`, honouring the "soft-deleted ⇒
really deleted after the grace window" rule for accounts too (and advancing GDPR erasure). It is bespoke
rather than the generic `SoftDeletedPurgePolicy<User>` because dependent rows would otherwise block or
orphan the delete: it removes friendships first (their FK to `User` is `RESTRICT`), then refresh tokens,
login/password history, recovery codes and roles — all with `IgnoreQueryFilters` so rows belonging to a
deleted user are visible — then the user. Audit-log rows are deliberately kept as the forensic record; the
cross-service cascade already ran at soft-delete time, so nothing is re-published.

Enabled by default (`PurgeDeletedUsers`) but, like the whole subsystem, inert until the master switch is on
and dry-run is off; set it false where legal/GDPR policy requires retaining deleted-account records.

Every accumulating table across all six services is now purged, bounded, or covered by an opt-in mechanism.
Security: advances data minimisation / right-to-erasure for deleted accounts.

### feat: data-retention — complete coverage (recovery codes, friendships, messages) (2026-07-08)

Closes the last accumulation vectors so retention covers every growing table:

- **Spent recovery codes** (`UsedRecoveryCodePurgePolicy`, Auth) — a used 2FA recovery code can never be
  redeemed again, so rows older than `RecoveryCodeUsedDays` (30) are reaped. **On by default** (unambiguous
  housekeeping); unused codes are always kept.
- **Terminal friendships** (`FriendshipTerminalPurgePolicy`, Auth) — Rejected/Cancelled/Removed rows older
  than `FriendshipTerminalDays` (90) are purged; Accepted/Pending are never touched. **Opt-in**
  (`PurgeFriendships`, default false) since a removed/rejected record is arguably user history.
- **Old messages** (`MessageRetentionPurgePolicy`, Messaging) — messages older than `MessageDays` (365).
  **Opt-in** (`PurgeMessages`, default false) because deleting a user's conversation history is a product
  decision, not something that happens by merely enabling the subsystem. The existing `(CreatedAt)` index
  covers the scan.

With these, every service's accumulating tables are either actively purged, bounded, or covered by an
opt-in mechanism. Eligibility and the safe/opt-in defaults are covered by tests.

### feat: data-retention — startup catch-up pass (2026-07-08)

The retention scheduler now runs a catch-up pass shortly after **every** startup (default on,
`Retention:RunOnStartup`), in addition to the daily `RunAtHourUtc` schedule, so data that is already past
its window is cleaned on each launch instead of waiting hours for the next scheduled run. A short
`StartupDelaySeconds` (default 60) lets the database and broker come up first; the pass is idempotent and
advisory-lock-guarded, so restart-heavy environments simply find less to do each time. Covered by a
hosted-service start/stop test.

### feat: data-retention — security-forensics retention (login history, audit log) (2026-07-08)

Adds the two forensics vectors, deliberately kept far longer than user content and **opt-in**:
`LoginHistoryPurgePolicy` purges login history older than `Retention:LoginHistoryDays` (default 180)
and `AuditLogPurgePolicy` purges audit-log rows older than `AuditLogDays` (default 365). Both are gated
on their own flags (`PurgeLoginHistory` / `PurgeAuditLogs`) which default to **false** — enabling them is
a conscious compliance decision, not something that happens by simply turning the subsystem on. The
existing `(LoginAt)` and `(CreatedAt)` indexes already cover the scans, so no migration is needed.

Security: bounded, opt-in retention of forensic data — never purged implicitly with ordinary content.

### feat: todos — completed-task deletion-countdown badge (2026-07-07)

The completed archive now shows a small, non-intrusive pill on each task that will be auto-deleted —
"удалится через N дн." (warming to amber in the final three days, with the exact date in the tooltip and
aria-label). It renders only for globally-completed tasks (those actually on the delete path); a
viewer-only completion has no `completedAt` and shows nothing. The countdown is a pure util
(`getDeletionCountdown`, mirroring the backend `Retention:CompletedTaskDays` default of 30) so it is a
hint, not authority — the backend enforces the actual deletion. Fully covered by unit tests; the 85%
frontend coverage gate stays green.

### feat: todos — auto-delete long-completed tasks (2026-07-07)

Tasks left completed longer than `Retention:CompletedTaskDays` (default 30) are now auto-deleted.
`CompletedTodoPolicy` deletes them through the **same soft-delete + integration-event cascade** as a
manual delete (not a raw purge), so the task's Collaboration comment timeline and its Realtime
notifications are cleaned up and the row still gets the normal soft-delete grace window before
`TodoSoftDeletePurgePolicy` physically removes it — a built-in recovery buffer. Only branch roots are
candidates; deleting a root cascades to every subtask regardless of status, so a whole branch dies
together (decision #3).

For shared/public tasks the owner's global completion dominates every holder's view, so "delete once
every holder has held it completed for 30 days" reduces exactly to "the owner completed it ≥30 days
ago" — no friend-audience enumeration needed. The complementary `TodoCompletedViewerHidePolicy` covers
the owner-not-yet-done case: when a viewer personally completed a still-active shared task, it is hidden
from that viewer's list after 30 days (reusing the existing per-viewer hide flag) while staying alive for
the owner (decision #2). Still disabled + dry-run by default.

### feat: data-retention — purge long-expired refresh tokens (2026-07-07)

Wires AuthApi into the retention subsystem and adds `ExpiredRefreshTokenPurgePolicy`, which physically
deletes refresh tokens whose `ExpiresAt` is more than `Retention:ExpiredRefreshTokenDays` in the past
(default 30). Token rotation mints a new row on every refresh and never removes the old ones, so this
is the only thing bounding the `RefreshTokens` table; the grace past expiry keeps a just-expired token
visible in the session list first. The existing `(ExpiresAt)` index already covers the scan. Auth now
also registers the shared processed-outbox purge and exposes its context as `DbContext` for the
scheduler. Still disabled + dry-run by default.

Performance: bounds unbounded refresh-token accumulation from rotation.

### feat: data-retention — notification housekeeping + delete cascade (2026-07-07)

RealtimeApi notification-log retention (B4/B5) plus the missing cross-service delete cascade:

- Three retention policies — read notifications purged `Retention:ReadNotificationDays` after they were
  read (default 3), unread purged after `UnreadNotificationDays` (default 90), delivered delivery-audit
  rows purged after `NotificationDeliveryDays` (default 30). Registered only when RealtimeApi has a
  database configured; the shared processed-outbox purge is registered here too.
- **Delete cascade** — `Notification` carries a `TaskId`/`UserId` but no cross-service FK, so a deleted
  task or user previously orphaned its notifications forever. New `TaskDeletedNotificationCleanupHandler`
  and `UserDeletedNotificationCleanupHandler` consume the existing integration events and hard-delete the
  matching notifications and their delivery rows (via new `INotificationStore.DeleteByTaskId/UserIdAsync`).
- Scan indexes `(IsRead, ReadAtUtc)`, `(IsRead, OccurredOnUtc)`, `(DeliveredAtUtc)` added via idempotent
  startup DDL. Still disabled + dry-run by default.

Performance: bounds notification/delivery table growth; closes the notification-orphan leak on task/user deletion.

### feat: data-retention subsystem — foundation (2026-07-07)

First slice of the data-retention / hard-purge subsystem that physically removes stale data
(soft-deleted rows past a grace window, long-completed tasks, read notifications, processed
outbox/inbox messages, expired tokens). This commit lands only the shared harness in
`BuildingBlocks.Infrastructure.Retention`; no vector is wired yet, and the whole subsystem ships
**disabled** (`Retention:Enabled=false`) and, once enabled, **dry-run by default**.

- **`RetentionBackgroundService`** — a daily scheduler modelled on `OutboxProcessor` (a
  `BackgroundService` opening a fresh DI scope per policy) that fires once per day at a configurable
  off-peak UTC hour and runs every registered `IRetentionPolicy`.
- **Safety by construction** via the shared `RetentionExecutor`: a Postgres session-level advisory
  lock (`PostgresAdvisoryLock`, stable FNV-1a key) as the single-instance guard, a tripwire that
  aborts a pass when eligible rows exceed `MaxDeletionsPerRun`, a dry-run mode that only counts, and
  batched set-based `ExecuteDeleteAsync`.
- **Observability** — new `planora.retention.*` metrics (rows_deleted, tripwire, errors, run.duration).
- **Config** — `RetentionOptions` (bound from the `Retention` section) with per-vector windows and
  enable flags; security-forensics vectors (login history, audit log) ship OFF.

Security: hard-purge advances data minimisation; the tripwire + advisory lock prevent runaway or
concurrent deletion.

### feat: data-retention — purge processed outbox/inbox messages (2026-07-07)

First live retention vector. `ProcessedMessagePurgePolicy` (BuildingBlocks) physically deletes outbox
rows that were successfully published and inbox rows that were successfully consumed once they are older
than their configured window (`Retention:OutboxProcessedDays` / `InboxProcessedDays`, default 7 days).
Dead-lettered / failed rows are deliberately kept for investigation. Wired into TodoApi, CategoryApi,
CollaborationApi and MessagingApi (RealtimeApi and AuthApi get it in their own slices). This closes the
systemic leak where every service's `DeleteProcessedMessagesAsync` existed but was never scheduled, so
`OutboxMessages`/`InboxMessages` grew unbounded.

The lock is abstracted behind `IRetentionLock` so the guard logic (dry-run, tripwire, batching) is
unit-testable without PostgreSQL. Still ships disabled + dry-run by default.

Performance: bounds previously-unbounded growth of the outbox/inbox tables across four services.

### feat: data-retention — hard-purge soft-deleted rows after the grace window (2026-07-07)

Physically removes rows that have been soft-deleted longer than `Retention:SoftDeleteGraceDays`
(default 7) — the grace window doubles as the recovery window. Generic
`SoftDeletedPurgePolicy<TEntity>` is wired for `Category` (CategoryApi) and `Comment`
(CollaborationApi); TodoApi uses a bespoke `TodoSoftDeletePurgePolicy` that additionally deletes the
orphaned `UserTodoViewPreference` rows (that table has no FK/cascade to `todo_items`) and purges
subtasks before their parents to respect the `NO ACTION` self-FK. Cross-service cascade already
happened at soft-delete time, so the purge publishes no events — it only reclaims storage.

Adds a `(IsDeleted, DeletedAt)` scan index per table: via the EF model for Category/Collaboration
(materialised by `EnsureCreated`) and via idempotent startup DDL for TodoApi (matching its existing
startup-DDL convention, since TodoApi bootstraps through migrations). Still disabled + dry-run by default.

Performance: bounds unbounded accumulation of soft-deleted rows; the scan index keeps the daily
purge a range seek rather than a full-table scan.

### Close health, validation, logging & dead-code gaps (2026-06-25)

A verification pass over the implementation plan. The large majority of planned items were already
implemented and were confirmed correct (full backend build green; 940 backend + 551 frontend tests
passing). The following still-open gaps were closed:

- **Health (PLN-34)** — the RabbitMQ broker probe existed only in Auth (and was a TODO in the shared
  DI), so the other five services reported a green aggregate `/health` with the broker down. Promoted
  to a shared `BuildingBlocks.Infrastructure.HealthChecks.RabbitMqHealthCheck`, registered once in
  `AddBuildingBlocksInfrastructure` plus manually in Realtime; `Degraded` + `messaging` tag so a broker
  blip surfaces on `/health` without gating readiness (the outbox buffers meanwhile). Auth's duplicate
  was collapsed onto the shared type.
- **Gateway (PLN-36)** — emit a startup warning when `ForwardedHeaders:KnownProxies` is empty outside
  Development; behind an edge proxy that misconfiguration silently collapses IP rate-limit partitioning
  into one shared bucket.
- **Auth (PLN-45)** — `GetFriendIds`/`AreFriends` swallowed every exception and returned empty/false
  with no trace. The deliberate, security-tested fail-CLOSED return is preserved, but the bare `catch`
  now logs the exception so an outage is observable instead of masquerading as "no friends".
- **Category (PLN-32)** — lowered the domain/`CategoryName` name limit from 100 to 50 to match the
  validator and the persisted column (defence-in-depth), and added a `DisplayOrder >= 0` validator rule
  so a negative order is a clean 400 rather than an unhandled 500.
- **Todos (PLN-54)** — stopped logging the caller's full friend-id list (PII) at Information on the
  public-feed read path; keep only the count, demote the filter line to Debug, strip decorative emoji.
- **Notifications (PLN-65/66)** — web-push branch navigation now goes through a shared `isGuid` guard
  that rejects nil/malformed task ids (an in-flight refactor had left the module referencing a deleted
  constant); toast id fallback uses `substring` instead of deprecated `substr`.
- **Frontend (PLN-63)** — removed the unused `@tanstack/react-query` dependency and pruned the lockfile.
- **Cleanup (PLN-37)** — deleted the dead `GetProblemTypeUri` helper from the enhanced exception
  middleware.
- **Dependencies (PLN-40)** — removed the unused MassTransit / MassTransit.RabbitMQ stack entirely
  (7 project references, the central `PackageVersion` pins, and three dead `global using MassTransit;`).
  Messaging actually runs on the custom `RabbitMqEventBus`; MassTransit was never registered or
  referenced in code, so it was pure dependency weight.
- **Cleanup (PLN-39)** — removed leftover `// ИСПРАВЛЕНО` debug markers, fixed the `_logger` parameter
  naming in `IdempotentMessageHandler`, and corrected the stale "no global query filter" comment in
  `CategoryRepository` (the global soft-delete filter is defined in `CategoryConfiguration`).
- **Todos (PLN-53)** — collapsed the two duplicated public-feed DTO projections in `GetPublicTodos`
  into one `MapPublicTodo` helper, which fixed a latent bug the duplication hid: the single-friend
  branch never set `OwnerCompleted`, and the all-friends branch read it from the unmapped dto (always
  `false`). Both now take `OwnerCompleted` from the entity (`item.IsCompleted`), matching
  `GetUserTodos`, so the public feed reports real owner-completion and the frontend reopen gate works.
  Added a regression assertion in both branches.

### ci(infra): deploy/migrate collaboration, route avatars in Docker, harden Stryker & Fly env (2026-06-24)

- **CD** — added `planora-collaboration` to the Fly deploy matrix in `cd.yml`; the service had a
  `collaboration.fly.toml` and Dockerfile but was never deployed.
- **Migrations** — added the `collaboration` entry (CollaborationDbContext) and its
  `ConnectionStrings__CollaborationDatabase` design-time default to `migrations.yml`, so the
  Collaboration schema now gets a reviewable SQL artifact like every other service.
- **Gateway (Docker)** — `ocelot.Docker.json` was missing the `/avatars/{everything}` route, so avatar
  images 404'd in Docker/prod; added it pointing at `auth-api:80` (mirrors the dev `ocelot.json`).
- **Stryker** — raised the mutation `break` threshold from `0` to `70` in `stryker-config.json` and
  `stryker-auth.json`, so a collapse in mutation score now fails CI instead of passing silently.
- **Fly env** — added the gRPC dependency URLs to `todo.fly.toml` (`GrpcServices__AuthApi`,
  `__CategoryApi`) and `messaging.fly.toml` (`__AuthApi`) so they don't fall back to localhost in
  prod; added `ConnectionStrings__CollaborationDatabase` / `__RealtimeDatabase` to `.env.fly.example`.

### fix(a11y): focus-trap and labelled dialogs for custom modals + live-region toasts (2026-06-24)

- Custom modals were not keyboard/screen-reader safe: focus could tab out to the page behind them and
  they were unlabelled. Added a reusable `useFocusTrap` hook (remember trigger → focus into dialog →
  trap Tab/Shift+Tab → restore focus on close) and applied it with `role="dialog"`, `aria-modal="true"`
  and an accessible name to the edit-task modal, the confirm dialog (now `aria-labelledby`/
  `aria-describedby` its title/description), and the category-filter modal. Icon-only close buttons
  gained `aria-label`s.
- Toasts are now an `aria-live` region: the `Toaster` container is a polite live region and each toast
  carries `role="status"` (or `role="alert"` for errors), so a screen reader announces success/error
  feedback that was previously silent. The dismiss button gained an `aria-label`.
- Purely additive ARIA/behaviour — no visual change. `tsc`, `eslint`, `vitest --coverage` and
  `next build` all green.

### feat(frontend): notification badge cluster on task cards ("Audi rings") (2026-06-24)

- Task cards now render a per-type unread **cluster** instead of a single badge: one type keeps the
  rich labeled pill (icon + motif + label + count); two or more fan out as overlapping tinted discs,
  newest at the front-left (highest z-index), each nudged left and scaled/faded for depth, with the
  total on the front disc and a "+N" pip past four types. New `NotificationBadgeCluster` component,
  fully reduced-motion aware (no movement when the user prefers it); color is never the only signal.
- The notification store's `TaskUnread` gained a `groups` breakdown (`{ type, count, latestOccurredOn }`,
  newest-first): `toPerTask` maps the server's `groups` (synthesising one for an older server),
  `ingest` increments/creates the matching type-group and re-sorts, and `markRead` decrements the
  right group. `useTaskUnread` keeps its referential stability.
- Tests: store grouping (ingest sort, markRead decrement, backward-compat synthesis), the cluster
  component (single/multi/overflow), and the card rendering. `tsc`, `eslint`, `vitest --coverage`
  (≥85% gate) and `next build` all green.

### feat(realtime): per-type unread breakdown in the notification summary (2026-06-24)

- `GET /realtime/api/v1/notifications/summary` now returns a `groups` array per task — one entry per
  event `type` with its `count` and `latestOccurredOnUtc`, ordered newest-type-first — backing the
  card's notification badge cluster ("Audi rings"). `count` and `latestType` are unchanged and remain
  backward compatible (`latestType === groups[0].type`).
- `NotificationReadStore.GetSummaryAsync` builds the breakdown from the existing unread scan (adds
  `OccurredOnUtc` to the projection, sub-groups each task by type); no new query, no schema change.
- New `TaskUnreadGroup` record on `NotificationSummary`. Tests cover grouping order/counts, the
  read/other-user/other-task exclusions, and the empty case. Frontend store + UI cluster follow.

### fix(todos-grpc): stop swallowing failures and validate GUID arguments (2026-06-24)

- `TodoGrpcService.UpdateTodo` and `DeleteTodo` ignored the MediatR `Result` and always returned
  `Success = true`, so a rejected update/delete (not-found / forbidden / validation) looked applied to
  the caller. They now throw an `RpcException` (`Internal`, carrying the error message) on `IsFailure`,
  matching `CreateTodo` / `GetTodosByCategory`.
- All inbound id fields are now parsed with `Guid.TryParse` via shared `ParseGuid` / `ParseOptionalGuid`
  helpers — a malformed id returns `InvalidArgument` (a client error) instead of a `FormatException`
  surfacing as a misleading `Internal`/`Unknown`. Covers `UpdateTodo`, `DeleteTodo`, `GetUserTodos`,
  `GetTodosByCategory`, and `CreateTodo`.
- Tests: domain failures now surface as RPC errors, and malformed GUIDs return `InvalidArgument`.

### feat(frontend): wire viewer reopen affordance across every task surface (2026-06-24)

- Consumes the new backend `ownerCompleted` field so the reopen affordance is correct everywhere: a
  viewer may restore *their own* completion, and only an author-completed task (`ownerCompleted`)
  blocks it with a warning toast ("Нельзя восстановить — автор завершил задачу") steering them to
  Duplicate. Replaced the blanket "Only the author can reopen" block on the dashboard, tasks,
  completed, and branch pages, the branch modal's Restore menu item (`BranchFeed`, now shown to a
  non-owner while `!ownerCompleted`), and `TodoCard`'s reopen animation (a non-owner now gets the
  animated reopen when allowed, instead of a silent no-op).
- Added `ownerCompleted` to the `Todo` type and the `setViewerPreference` response mapping, and a
  `isAuthorAlreadyCompletedError` helper as the server-side backstop for a stale client.
- Verified: `tsc`, `eslint` (0 errors), `vitest --coverage` (≥85% gate), `next build`.

### feat(todos): viewer reopen rules + author-reopen propagation (completion mechanics) (2026-06-24)

- **Backend.** A viewer may now return *their own* completion to active (clear `CompletedByViewer`),
  not just the author — UNLESS the author has completed the whole task globally (`Status == Done`),
  in which case the task is closed for everyone and reopen is rejected with `AUTHOR_ALREADY_COMPLETED`.
  The guard is enforced on **both** the `PATCH …/viewer-preferences` and `PUT /todos/{id}` status
  paths so neither can bypass it (previously a hard `ForbiddenException` on viewer-preferences only).
- When the **author** reopens a public/shared task (`Done → Todo`), a new bulk
  `IUserTodoViewPreferenceRepository.ClearCompletedByViewerForTodoAsync` (single `ExecuteUpdate`)
  clears every viewer's per-viewer completion so the task becomes active for everyone again; the
  existing `TaskReopened` feed event refreshes their cards. Private tasks have nothing to clear.
  Reopen still lands on `Todo` (not `InProgress`), so "in work" is never implied.
- New DTO field **`ownerCompleted`** (the entity's real `Status == Done`, independent of any
  per-viewer override) on `TodoItemDto` (via the AutoMapper profile) and `ViewerPreferenceResponseDto`,
  so the client can render the correct reopen affordance without sending a request the server rejects.
- Also de-duplicated the `OwnerCompleted` mapping across `GetUserTodos` / `GetPublicTodos`.
- Tests: viewer reopen allowed vs. blocked on both paths, author-reopen clears all viewers,
  private-reopen clears nothing, `OwnerCompleted` correctness (161 Todo tests green). No EF migration —
  the `CompletedByViewer*` columns already exist. `docs/features.md` + `docs/API.md` updated.

### security(auth): close four login/2FA hardening gaps from the security audit (2026-06-24)

- **2FA self-lockout removed.** Enrolment (`POST .../2fa/enable`) used to activate 2FA immediately, so
  a user who scanned the QR but never confirmed could be locked into a login that demanded a TOTP they
  had not finished setting up. Enrolment is now two-phase: `User.BeginTwoFactorSetup` stores the secret
  in a *pending* state (`IsTwoFactorPending`) with the login gate still off, and `User.ConfirmTwoFactor`
  activates it only after the first code is verified. `confirm` now persists the flag; confirming with
  no pending setup returns `2FA_NOT_SETUP`, confirming an active account returns `2FA_ALREADY_ENABLED`.
- **User-enumeration via login timing removed.** An unknown email returned instantly while a real
  account ran a full PBKDF2 verify, leaking which emails exist by response time. The unknown-account
  path now burns one verify against a fixed dummy hash so it is timing-indistinguishable, then fails
  with the same generic message.
- **Revoked refresh tokens can no longer be silently revived.** `RefreshToken.UpdateForReLogin` cleared
  the revocation fields unconditionally; it now refuses (`AuthDomainException`) to reuse a revoked
  record, preserving the revocation audit trail and forcing a fresh token instead.
- **Login-history pagination moved into SQL.** The query loaded up to 1000 rows and paged in memory
  (capping `TotalCount`); a new `ILoginHistoryRepository.GetPagedByUserIdAsync` does `CountAsync` + a
  `Skip/Take` page in the database, so the total is exact and large histories are never materialised.
  Session/security reads (`GetActiveTokensByUserIdAsync`) also gained `AsNoTracking`.
- Tests: pending-2FA domain flow, unknown-account dummy-hash verify, revoked-token reuse rejection, and
  SQL login-history pagination. Files under `Services/AuthApi/**` and `Tests/Planora.UnitTests/**`;
  `docs/auth-security.md` updated. No EF migration (no schema change).

### build(frontend): consolidate dependency branches and align the Next 16 toolchain (2026-06-23)

- Folded the two outstanding frontend branches into `main` so the repository carries a single line of
  history: the `npm-patch-minor` group bump (PR #104 — Radix UI, `axios` 1.18, `next` 16.2.9,
  `react-hook-form` 7.80, Playwright 1.61, `@types/node`, `@vitest/coverage-v8`) and the Next 16 lint
  toolchain alignment (`eslint` 8→9, `eslint-config-next` 15→16, `critters`→`beasties` for `optimizeCss`).
  `main` was already on `next ^16`, so the old `eslint-config-next 15` / `critters` were stale; this
  removes the mismatch.
- The stale `branch-feed.tsx` edit carried by the toolchain branch was intentionally NOT applied — it
  predated and would have reverted the `98f29c7` open-subtask race fix. Only the now-unused
  `react-hooks/exhaustive-deps` disable comment (flagged by the eslint 9 / react-hooks v6 upgrade) was
  removed, and `coverage/**` was added to the flat-config ignores.
- Verified green end-to-end on the combined set: `tsc --noEmit`, `eslint .` (0 errors), `next build`
  (16.2.9, `optimizeCss` via beasties), and `vitest run --coverage` (94.1% statements / 85.2% branches,
  above the 85% gate). Files: `frontend/package.json`, `frontend/package-lock.json`,
  `frontend/eslint.config.mjs`, `frontend/src/components/todos/edit-todo-modal/branch-feed.tsx`.

### ci(openapi): target net10.0 so the OpenAPI export job stops failing (2026-06-23)

- The `openapi.yml` workflow builds with the `10.0.x` SDK in Release but then fed
  `bin/Release/net9.0/<dll>` to `dotnet swagger tofile` — a path that no longer exists after the
  .NET 10 migration — so the job failed on every run. Pointed it at `bin/Release/net10.0/`.
- Files: `.github/workflows/openapi.yml`.

### fix(net): reach the API through the frontend origin when opened via a tunnel (2026-06-22)

- On a phone the app called `ws://localhost:5132` and `/auth/refresh` failed (400), breaking realtime
  and token refresh — because `localhost` on the phone is the phone itself. `getApiBaseUrl()` already
  rewrites a localhost-configured API to the **LAN IP** when the page is opened at a LAN IP, but a
  tunnel / single-forwarded-port setup (the page reachable at a public host that can't see the
  gateway's own `:5132`) fell back to the hard-coded `localhost:5132`.
- Now, when the page is opened from a non-local host **and** the API is configured for a local host
  (localhost or LAN), `getApiBaseUrl()` returns the frontend's **own origin**, and new Next `rewrites()`
  proxy the gateway sub-paths (`/auth/api/*`, `/todos/api/*`, `/categories/api/*`, `/collaboration/api/*`,
  `/messaging/api/*`, `/realtime/*`, `/avatars/*`) to the gateway. A single exposed port now serves the
  whole app; SignalR falls back from WebSocket to SSE/long-polling over the same proxied origin.
- Scoped to avoid regressions: localhost and LAN-IP access (which call the gateway directly with an
  absolute URL) and production (a public, non-local API host) are all unchanged — verified by two new
  `config` tests and the existing suite. The rewrites are `/api`-scoped so they never shadow the
  frontend's own `/auth/*` or `/categories` pages (confirmed: `/auth/login` still serves the page,
  `/auth/api/...` proxies).
- Note: this routes API through the dev server, so the host running it must be able to reach the
  gateway; for a pure LAN phone the simplest path remains `.\Start-Planora-Local.ps1 -Lan` (opens the
  firewall and pins the LAN IP).
- Files: `frontend/next.config.js`, `frontend/src/lib/config.ts`, `frontend/src/test/lib/config.test.ts`.

### fix(dashboard): wrap the pagination so it can't widen the page on phones (2026-06-22)

- Found the real source of the "navbar/page stretches sideways" report on mobile: the dashboard
  pagination row (`← Previous` + numbered pages + `Next →`) was a single non-wrapping, non-clipped
  flex row that measured ~450px at a 360px viewport — but only renders when the user has more than
  one page of tasks, which is why it reproduced only when logged in with real data, navigating to
  the dashboard. The fixed navbar was innocent (measured ≤ viewport at 360/390px even with the
  overflow guards disabled); a page-level horizontal scroll just made the fixed bar look stretched.
- The row now `flex-wrap`s (so it can never exceed the viewport width) and is compact on phones:
  the prev/next buttons drop their labels for `←` / `→` glyphs below `sm` and use tighter padding.
  Confirmed in an isolated probe at 360px with the overflow guards turned OFF: `scrollWidth ===
  innerWidth`, zero overflowing elements.
- Files: `frontend/src/app/dashboard/page.tsx`.

### fix(ui): contain horizontal overflow on real mobile browsers (2026-06-22)

- The earlier `html { overflow-x: hidden }` guard held in a desktop emulator (measured
  `scrollWidth === innerWidth`) but real iOS Safari / Android Chrome still let the dashboard pan
  sideways — they famously ignore root-level `overflow-x: hidden` when a descendant overflows, and
  `position: fixed` elements clip against the viewport rather than the guarded root, so the floating
  navbar could widen the page on a phone even though it never did in the emulator.
- Hardened on two levels: (1) `body` now uses `overflow-x: clip` + `max-width: 100%` — `clip`
  reliably contains normal-flow overflow on mobile and, unlike `hidden`, creates no scroll container
  so descendant `position: sticky` keeps working; (2) the floating navbar wrapper clips its own
  horizontal overflow (`overflow-x: clip` + `max-w-[100vw]` + `min-w-0` children), since a fixed
  element escapes the body guard. The dropdown sheet/menu open downward, so the X-only clip never
  touches them.
- Files: `frontend/src/app/globals.css`, `frontend/src/components/layout/navbar.tsx`.

### feat(tasks): warn before finishing a task with unfinished subtasks (2026-06-22)

- **Completing a task that still has open subtasks now raises a confirmation first** — for every
  participant who can complete it (owner or collaborator), not only the author. The dialog offers
  **«Выполнить»** (finish anyway) and **«Продолжить работу»** (keep working), plus a **«Больше не
  показывать это окно»** checkbox that persists the opt-out (client-only `localStorage`). The warning
  fires only when *finishing* (never on reopen) and only when at least one subtask is still open.
- Covers **both** completion entry points: the card's quick-complete check button — where the prompt
  is shown **before** the completion animation so a "keep working" choice never leaves the card
  mid-animation — and the branch modal's "Complete task" action (which re-derives the count from its
  live, loaded subtask list).
- Backend surfaces the open count as `TodoItemDto.openSubtaskCount` (subtasks not `Done`, not
  deleted), computed with a single grouped query (`ITodoRepository.GetOpenSubtaskCountsAsync` over the
  existing `ix_todo_items_parent_deleted_created` index) and populated by `GetUserTodos` (lists) and
  `GetTodoById` (branch). No schema change.
- Files: `Services/TodoApi/.../DTOs/TodoItemDto.cs`, `.../Repositories/{ITodoRepository,TodoRepository}.cs`,
  `.../Queries/{GetUserTodos,GetTodoById}/*Handler.cs`; `frontend/src/components/ui/confirm-dialog.tsx`,
  `frontend/src/lib/{ui-preferences,subtask-warning}.ts`, `frontend/src/components/todos/todo-card.tsx`,
  `frontend/src/components/todos/edit-todo-modal/branch-feed.tsx`, `frontend/src/types/todo.ts`.
  Tests: `RepositoryBehaviorTests`, `TodoQueryHandlerTests`, `ui-preferences`/`subtask-warning`/
  `ui-wrappers`/`todo-heavy-components` specs.

### style(landing): stack hero CTAs full-width on phones (2026-06-22)

- The landing hero's two CTAs (`Start for free` / `Create account`) sat side-by-side and were
  narrow and cramped on a phone. They now stack full-width in a column below `sm` (primary on top)
  and restore the inline row from `sm` up — bigger, easier tap targets and a cleaner mobile hero.
  Buttons also pick up the same press-scale + arrow-nudge polish as the auth screens.
- Files: `frontend/src/app/page.tsx`.

### feat(auth): mobile-first redesign of the auth screens (2026-06-22)

- Reworked all five auth screens (login, register, forgot-password, reset-password, verify-email)
  for phones while leaving the desktop split-panel layout intact. Each now presents the form in a
  premium rounded-3xl glass card (`bg-white/75` + backdrop-blur + soft shadow) on mobile, with the
  card chrome stripped back to the bare form from `lg` up so the desktop dark side-panel still reads
  as the hero.
- Phones lost the desktop left panel's branding, so login/register gain a centered brand lockup
  (the navbar's dot + "Planora" wordmark + a one-line value prop); the single-column screens get the
  same dot lockup. Fields are now `rounded-2xl`, `py-3.5` (~52px touch target) at `text-[15px]`
  (rendered 16px on phones to suppress iOS focus-zoom) with a softer 4px focus ring; primary buttons
  are taller `rounded-2xl` with a subtle shadow, press-scale and an arrow nudge on hover. Password
  reveal toggles became 36px tap targets with a hover surface.
- No behavioural change — auth flows, validation and submit handlers are untouched. Verified at 390px:
  zero horizontal overflow on every screen.
- Files: `frontend/src/app/auth/{login,register,forgot-password,reset-password,verify-email}/page.tsx`.

### fix(ui): force light colour scheme so dark-mode phones stay readable (2026-06-22)

- **On a device set to OS dark mode the whole app rendered dark-on-dark.** Planora is a
  light-only design whose content sits on transparent surfaces over the decorative ColorBends
  gradient, but `html`/`body` never declared a colour scheme or a solid base colour. A browser
  (or phone) in dark mode therefore painted its dark UA canvas behind every transparent area
  while the text stayed near-black (`#171717`) — unreadable. Verified by emulating
  `prefers-color-scheme: dark` at 390px: the computed `html` background was transparent and the
  canvas dark.
- `html` now sets `color-scheme: light` and `background-color: #ffffff`, so the gradient (which
  is made of semi-transparent greys tuned for white) and all transparent surfaces read correctly
  on any device theme, and form controls/scrollbars render in their light variant. After the fix
  the computed `html` background is `rgb(255,255,255)` and `color-scheme` is `light` even under
  emulated dark mode.
- Files: `frontend/src/app/globals.css`.

### fix(ui): eliminate page-wide horizontal overflow on mobile (2026-06-22)

- **The whole page scrolled sideways on phones**, which made the fixed navbar and the branch
  modal appear to "stretch" the layout. Two root causes, both fixed:
  - The global `Toaster` container was `fixed … right-6 w-full`: a 100vw-wide box pinned to the
    right with no `left` resolves its own left edge to `-1.5rem`, widening the document on every
    page. On mobile it now anchors with `inset-x-0` (width derived from the insets, never 100vw)
    and only restores the right-anchored, max-360px stack from `sm` up; the top also honours the
    notch via `env(safe-area-inset-top)`.
  - The branch modal's `InlineTokenStrip` was a single non-wrapping row of `white-space:nowrap`
    tokens that could not fit a ~280px phone line, so the visibility token was pushed off the
    right edge and clipped. It now **wraps** below `sm` (the desktop single-row, right-aligned
    layout is unchanged), and the modal's fixed 26px side padding shrinks to 16px on phones.
- Added a hard guard at the scroll root: `html { overflow-x: hidden }`. No stray element can ever
  introduce a horizontal scrollbar again; vertical scroll and descendant `position: sticky` are
  unaffected, and genuinely horizontal regions keep their own local `overflow-x-auto`.
- Files: `frontend/src/components/ui/toast.tsx`, `frontend/src/app/globals.css`,
  `frontend/src/components/todos/edit-todo-modal/inline-token-strip.tsx`,
  `frontend/src/components/todos/edit-todo-modal/modal.tsx`.

### fix(ui): resolve root hydration mismatch from the device-branched background (2026-06-22)

- **Every page logged a React hydration error on phones.** `ColorBendsLayer` chose between the
  static CSS gradient and the live WebGL shader *during render* using `navigator`/`window`. The
  server (no `navigator`) always rendered the live branch (`<Suspense>`), while a mobile client
  rendered the static `<div>` — divergent trees, so React discarded and re-rendered the subtree.
- The layer now always renders the static gradient on the server and the first client paint
  (identical markup → no mismatch), then a post-mount `useEffect` upgrades capable, non-touch
  desktops to the live shader. The `Suspense` fallback is the same gradient, so upgrading never
  flashes an empty background while three.js loads.
- Files: `frontend/src/components/backgrounds/color-bends-layer.tsx`.

### perf(auth): AsNoTracking on read-only friendship queries (2026-06-21)

- `FriendshipRepository.GetFriendshipsForUserAsync` and `GetFriendIdsAsync` are consumed only by the
  read query handlers (GetFriends / GetFriendRequests / GetFriendIds), which project to DTOs and never
  mutate, but they loaded entities into the change tracker. Both now use `AsNoTracking`. The
  mutation-path lookups (`GetFriendshipAsync`, `GetByIdAsync`) stay tracked.
- Files: `Services/AuthApi/Planora.Auth.Infrastructure/Persistence/Repositories/FriendshipRepository.cs`.
- Performance: drops change-tracking overhead from the friends/requests read paths.

### fix(todo): preserve viewer prefs on shared completion and guard worker capacity (2026-06-21)

- **Completing a shared task no longer wipes the viewer's hide/category preferences.** When a
  collaborator marked a shared task Done, `UpdateTodoCommandHandler` built a fresh
  `UserTodoViewPreference` with only the completion fields set and called `UpsertAsync`, which persists
  *all* preference columns — silently resetting that viewer's `HiddenByViewer` and `ViewerCategoryId`
  to defaults. It now load-merges the existing preference (the same pattern `SetTodoHidden` and
  `SetViewerPreference` already use), changing only the completion fields and keeping the rest.
- **Worker capacity is now guarded by the parent's concurrency token.** `TodoItem.AddWorker` added a
  child worker row without touching the parent row, so two simultaneous joins both passed
  `IsCapacityFull` and both inserted, exceeding `RequiredWorkers`. `AddWorker` now marks the parent
  modified, forcing an UPDATE whose `xmin` check makes the second concurrent join fail optimistic
  concurrency instead of overfilling the task. New domain test covers the parent-modified guard.
- Files: `Services/TodoApi/Planora.Todo.Application/Features/Todos/Commands/UpdateTodo/UpdateTodoCommandHandler.cs`,
  `Services/TodoApi/Planora.Todo.Domain/Entities/TodoItem.cs`,
  `tests/Planora.UnitTests/Services/TodoApi/Domain/TodoItemWorkerTests.cs`.

### fix(inbox): make the idempotent message decorator actually dedup, and race-safe (2026-06-21)

- **The decorator's dedup never worked, and had a check-then-insert race.** `IdempotentMessageHandler`
  stored the inbox row via the *string* `InboxMessage` constructor, which assigns a random primary
  key, while `ExistsAsync(eventId)` checks by primary key — so the existence check could never match
  and every delivery ran the decorated handler. It now uses the Guid constructor (PK == event id), so
  the check works; and the `AddAsync` is wrapped so a concurrent duplicate that slips past the check
  fails the unique-key insert and is caught and skipped instead of double-processing.
- Note: this decorator is not currently wired into any service (live consumer dedup is done inline by
  `RabbitMqEventBus`, which already keyed the inbox PK on the event id), so the bug was dormant; this
  hardens it for correct future use. Covered by 3 new unit tests.
- Files: `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/IdempotentConsumer/IdempotentMessageHandler.cs`,
  `tests/Planora.UnitTests/BuildingBlocks/IdempotentConsumer/IdempotentMessageHandlerTests.cs`.

### fix(realtime): close the ConnectionManager add/remove race that orphaned connections (2026-06-21)

- **A reconnecting user could lose their live connection.** `RemoveConnectionAsync` checked
  `connections.Any()` and then removed the user's bucket as two separate steps; a concurrent
  `AddConnectionAsync` (e.g. a new browser tab) that added to that same bucket in between had its
  connection removed along with the bucket — orphaned out of the map, so the user appeared offline.
  The per-user bucket lifecycle (create-on-first-add / remove-when-empty) is now serialized under a
  single lock, so the emptiness check and the key removal are atomic and a racing add can never be
  dropped. Reads (`GetUserConnections`, `GetTotalConnections`) stay lock-free on the concurrent map.
- Files: `Services/RealtimeApi/Planora.Realtime.Infrastructure/Services/ConnectionManager.cs`,
  `tests/Planora.UnitTests/Services/RealtimeApi/Infrastructure/ConnectionManagerTests.cs` (new
  interleaved last-remove/new-add regression test).

### fix(gateway): stop the broken Ocelot rate limiter from 503-ing all auth and realtime traffic (2026-06-21)

- **Login, refresh, and SignalR negotiate were returning `503 Service Unavailable` through the gateway.**
  A prior change enabled Ocelot's per-route `RateLimitOptions` on `/auth/api/v1/auth/*` (and the realtime
  WebSocket route already had it). Ocelot 24.x partitions that limiter by a `ClientId` request header and
  fail-closes with `503` when the header is absent — which it always is for browser traffic — so every
  login/refresh/negotiate was rejected at the edge before reaching a service. `/auth/health` worked only
  because it had rate limiting disabled, which is what masked the regression.
- **Fix.** `EnableRateLimiting` is now `false` on every route in both `ocelot.json` and `ocelot.Docker.json`.
  Edge throttling moves entirely into the gateway's ASP.NET Core rate limiter, which partitions by
  `RemoteIpAddress`: the existing 100/min global window now chains with a stricter 30/min window scoped to
  `/auth/api/v1/auth/*` (CORS `OPTIONS` preflights bypass it). This preserves the intended brute-force
  throttling — on top of the Auth service's own per-operation limits (login 5/min, register 3/min,
  refresh 10/min) — with the mechanism that actually keys off the client IP.
- Files: `Planora.ApiGateway/Program.cs`, `Planora.ApiGateway/ocelot.json`,
  `Planora.ApiGateway/ocelot.Docker.json`, `docs/auth-security.md`.
- Security: edge throttling of authentication endpoints is restored without blocking legitimate traffic.

### fix(category): exclude soft-deleted rows from repository reads (2026-06-21)

- **A soft-deleted category can no longer be resurrected.** `CategoryRepository` has no global query
  filter, and only `GetAllAsync` filtered `!IsDeleted`; `GetByIdAsync`, `FindAsync`, `FindFirstAsync`,
  `ExistsAsync`, and `CountAsync` returned soft-deleted rows. Because the Update/Delete command
  handlers load via `GetByIdAsync`, a deleted category could be re-fetched and mutated back into use,
  and existence/count checks double-counted deleted rows. All those reads now apply `!IsDeleted`,
  matching `GetAllAsync`.
- Files: `Services/CategoryApi/Planora.Category.Infrastructure/Persistence/Repositories/CategoryRepository.cs`.
- Security/correctness: soft-deleted categories stay deleted across id lookups, searches, and counts.

### fix(result): null is a failure, and mapped NotFound/Conflict keep their detail (2026-06-21)

- **A null value is no longer a "successful" result.** `Application.Models.Result<TValue>`'s implicit
  `TValue → Result<TValue>` conversion called `Success(value)` unconditionally, so `return repo.Find(id)`
  (which can be null) produced `Success(null)` — `IsSuccess` was true while `Value` was null, surfacing
  silent nulls / NREs to callers that had checked `IsSuccess`. The conversion now returns
  `Failure(Error.NullValue)` for null (the `Error.NullValue` factory that already existed for exactly
  this), making the absence explicit. The full 822-test suite passes unchanged, confirming no caller
  relied on success-with-null.
- **Mapped NotFound/Conflict errors keep their real code and message.** `ResultExtensions.MapErrorToException`
  turned every `NotFound` into `EntityNotFoundException("Resource","Unknown")` and every `Conflict` into
  `DuplicateEntityException("Resource","field","value")`, discarding the actual `Error.Code`/`Error.Message`
  so clients and logs saw placeholders. A new `MappedDomainException` now carries the error's exact code,
  message, and category through to the global exception middleware.
- Files: `BuildingBlocks/Planora.BuildingBlocks.Application/Models/Result.cs`,
  `BuildingBlocks/Planora.BuildingBlocks.Domain/Exceptions/MappedDomainException.cs`,
  `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/ResultExtensions.cs`,
  `tests/Planora.UnitTests/BuildingBlocks/ResultGuardTests.cs`.

### fix(consumers): soft-delete user content with a tracked load so cleanup actually runs (2026-06-21)

- **Deleted-user cleanup never worked and now does.** All three `UserDeletedEventConsumer`s (Todo,
  Category, Collaboration comments) loaded the owner's rows with `AsNoTracking` and then called
  `Update` + `SaveChanges`. Because every one of those entities uses PostgreSQL's `xmin` as an
  optimistic-concurrency token — a shadow property captured only on a *tracked* read — the detached
  load dropped it, so the UPDATE went out as `WHERE xmin = 0`, matched no rows, and threw a spurious
  `DbUpdateConcurrencyException`. The net effect: a deleted user's todos, categories, and authored
  comments were never cleaned up, accumulating forever.
- **Fix mirrors the existing `SoftDeleteByTaskIdAsync` idiom.** Each repository gains a
  `SoftDeleteByUserIdAsync` / `SoftDeleteByAuthorAsync` that loads **tracked** (so `xmin` is
  captured), calls `MarkAsDeleted`, returns the affected count, and lets the caller's unit of work
  flush. The consumers now delegate to it and only `SaveChanges` when something was actually deleted.
- Note: the existing consumer unit tests mock the repository, so this bug was invisible to them (it
  only manifests against real PostgreSQL); the tests were updated to the new repository method and a
  tracked load is now the contract.
- Files: `Services/{TodoApi,CategoryApi}/...Repositories/{Todo,Category}Repository.cs` + their
  `I{Todo,Category}Repository.cs`, `Services/CollaborationApi/...CommentRepository.cs` +
  `ICommentRepository.cs`, the three `UserDeletedEventConsumer.cs`, and the consumer tests.
- Performance/correctness: account deletion reliably cascades soft-deletes instead of silently failing every time.

### fix(security): refuse messaging over gRPC to close IDOR and sender spoofing (2026-06-21)

- **No more reading or sending other people's messages over gRPC.** `MessagingGrpcService.GetMessages`
  took both `user_id` and `other_user_id` straight from the request body with no authorization, letting
  any caller read any two users' private conversation (IDOR); `SendMessage` trusted the request's
  `sender_id` (the HTTP path's "sender must be the authenticated user" guard only fires when a user
  context is present, which it never is over gRPC), allowing messages to be sent as anyone. The gRPC
  contract carries no verified caller identity and there is no internal gRPC caller — messaging runs
  through the authenticated HTTP API — so both methods now fail closed with `PermissionDenied`.
- Files: `Services/MessagingApi/Planora.Messaging.Api/Grpc/MessagingGrpcService.cs`,
  `tests/Planora.UnitTests/Services/MessagingApi/Grpc/MessagingGrpcServiceTests.cs`,
  `tests/Planora.UnitTests/Planora.UnitTests.csproj` (now references Messaging.Api, matching the other services).
- Security: closes the messaging gRPC IDOR and sender-spoofing surface (defense-in-depth atop the service key).

### perf(auth): batch friend lookups to remove the friends/requests N+1 (2026-06-21)

- **One query instead of N+1.** `GetFriendsQueryHandler` and `GetFriendRequestsQueryHandler` issued
  one tracking `GetByIdAsync` per friend/request (501 round-trips for 500 friends, plus needless
  change-tracking). Both now collect the counterpart user ids and resolve them in a single
  `GetByIdsAsync` batch (which is `AsNoTracking`), then map from an in-memory dictionary — two queries
  total regardless of friend count.
- Files: `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriends/GetFriendsQueryHandler.cs`,
  `.../Queries/GetFriendRequests/GetFriendRequestsQueryHandler.cs`,
  `tests/Planora.UnitTests/Services/AuthApi/Friendships/FriendshipHandlerTests.cs`.
- Performance: friends list and friend-requests endpoints go from O(friends) queries to O(1).

### fix(gateway): rate-limit the auth routes at the edge (2026-06-21)

- **Login/register/refresh are now throttled.** The Ocelot route that proxies the whole Auth
  controller (`/auth/api/v1/auth/{everything}` → login, register, refresh, logout, forgot/reset
  password, csrf) had `EnableRateLimiting: false`, so credential-stuffing and registration-spam hit
  the auth service unthrottled at the edge. Both `ocelot.json` and `ocelot.Docker.json` now enforce a
  per-client 30 requests/minute window on that route (matching the realtime route's existing
  pattern), layered on top of the per-account lockout already in the Auth service.
- **Partitioning context (already in place).** The edge limiter partitions by `RemoteIpAddress`,
  which only reflects the real client when forwarded headers are trusted; the gateway already enables
  `ForwardedHeaders` opt-in via `ForwardedHeaders:KnownProxies` and calls `UseForwardedHeaders()` +
  `UseRateLimiter()`. Production must set `ForwardedHeaders__KnownProxies` to the edge proxy range (Fly)
  so both the global and per-route limiters bucket per client rather than collapsing to the proxy IP.
- **Host filtering.** `AllowedHosts` stays `"*"` for development but is environment-overridable;
  production should set `AllowedHosts` (or the `AllowedHosts` env var) to the deployed hostname. Not
  hardcoded here because the value is deployment-specific and a wrong value rejects all traffic.
- Files: `Planora.ApiGateway/ocelot.json`, `Planora.ApiGateway/ocelot.Docker.json`.
- Security: edge throttling of authentication endpoints; documents the forwarded-header + host config production must set.

### fix(security): harden the Category gRPC surface against IDOR and ownerless writes (2026-06-21)

- **No more ownerless categories.** Over gRPC there is no `HttpContext.User`, so `CreateCategory`
  resolved an empty owner and `Category.Create` had no guard — a create with a missing/empty
  `user_id` produced an ownerless row. `Category.Create` now rejects `Guid.Empty` as a domain
  invariant, and the gRPC `CreateCategory`/`GetUserCategories` methods require a valid, non-empty
  `user_id` (reject with `Unauthenticated`) instead of falling back to a null/empty user that would
  orphan a write or widen a read.
- **Unauthorizable mutations are refused.** The gRPC contract carries no owner identity for
  `UpdateCategory`/`DeleteCategory` (their request messages have no `user_id`), and the only gRPC
  client — TodoApi — calls `GetCategoryById` exclusively. Rather than mutate from an unauthenticated
  `Guid.Empty` context (an IDOR/authz gap), those two methods now fail closed with `PermissionDenied`;
  category create/update/delete is done through the authenticated HTTP API. `GetCategoryById` already
  enforced a valid user and is unchanged.
- Files: `Services/CategoryApi/Planora.Category.Domain/Entities/Category.cs`,
  `Services/CategoryApi/Planora.Category.Api/Grpc/CategoryGrpcService.cs`,
  `tests/Planora.UnitTests/Services/CategoryApi/Grpc/CategoryGrpcServiceTests.cs`,
  `tests/Planora.UnitTests/Services/CategoryApi/Domain/CategoryDomainTests.cs`.
- Security: closes the gRPC IDOR/ownerless-write surface on the Category service (defense-in-depth atop the service key).

### fix(cache): align L1/L2 TTLs and evict L1 on pattern invalidation (2026-06-21)

- **L1 no longer serves data past its intended lifetime.** The in-process (L1) cache was written with
  a flat 5-minute TTL regardless of the requested L2 expiration, so `SetAsync(key, val, 30s)` could
  still be served from L1 for up to 5 minutes. L1 now uses `min(requested TTL, L1MaxTtl=5min)` on
  writes, and on a read-through populate it caps by the L2 entry's *remaining* TTL (read via the raw
  multiplexer when available) so an L1 copy can never outlive its L2 source.
- **`RemoveByPatternAsync` now evicts L1.** Previously it was a no-op for L1 (and returned early when
  no raw multiplexer was registered), so even an explicit invalidation left stale entries in process
  memory for up to 5 minutes. Each L1 entry now carries a prefix-scoped `CancellationChangeToken`;
  pattern removal cancels the prefix's token, evicting the whole first-segment prefix from L1 at once.
  Over-eviction of L1 is intentional and safe — it only forces a reload from L2, never a stale read —
  and it now runs even when Redis SCAN is unavailable.
- Files: `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Caching/CacheService.cs`,
  `tests/Planora.UnitTests/BuildingBlocks/Caching/CacheServiceMetricsTests.cs`.

### fix(security): store refresh tokens hashed at rest (2026-06-21)

- **Refresh tokens are no longer persisted in plaintext.** Unlike the reset/verification tokens
  (already hashed via `OpaqueToken.Hash`), the refresh token — the longest-lived credential, up to
  30 days — was written to and looked up by its raw value, so any read access to the database (a
  backup, a replica, SQLi in a neighbouring table) handed an attacker ready-to-use sessions for every
  user. The `RefreshToken` entity now stores only `SHA-256(token)`: hashing happens inside the entity
  constructor and `UpdateForReLogin`, a new `Matches(rawToken)` compares a presented raw value against
  the stored hash, and the two repository lookups (`UserRepository.GetByRefreshTokenAsync`,
  `RefreshTokenRepository.GetByTokenAsync`) hash the presented value before querying.
- **The raw token still reaches the client; only the hash is stored.** Login already returned the raw
  generated value; Register and the refresh-rotation handler were corrected to return the raw value
  rather than the entity's (now hashed) `Token`. Rotation and reuse-detection are unchanged in
  behaviour — the presented token is located by hash, and the existing revoke-reason chain still
  invalidates a replayed token. No schema change: the existing `Token` column (max length 500, unique
  index) already accommodates the 64-char hex hash.
- New `RefreshTokenHash` domain helper mirrors `OpaqueToken.Hash`. A persistence test asserts the
  stored value is not the raw token yet is still found by it; all 339 Auth tests pass.
- **Operational note:** on deploy, existing plaintext refresh tokens stop matching (their stored value
  isn't a hash), so currently-issued refresh tokens are invalidated and users re-authenticate once.
- Files: `Services/AuthApi/Planora.Auth.Domain/Security/RefreshTokenHash.cs`,
  `.../Domain/Entities/RefreshToken.cs`, `.../Domain/Entities/User.cs`,
  `.../Infrastructure/Persistence/Repositories/UserRepository.cs`,
  `.../Infrastructure/Persistence/Repositories/RefreshTokenRepository.cs`,
  `.../Application/Features/Authentication/Handlers/{RefreshToken,Register}/*Handler.cs`, and tests.
- Security: database read access no longer yields usable refresh-token sessions.

### fix(security): harden token-revocation iat handling and prove it end-to-end (2026-06-21)

- **Verified the cross-service revocation mechanism actually works.** The concern that the consumer
  JWT pipeline's default `MapInboundClaims=true` drops/remaps `iat` (which would make
  `SecurityStampValidator` silently fail open, so a password change never revokes issued access
  tokens) was investigated empirically: a real token from the Auth `TokenService`, validated the way
  the consumer pipeline validates (`JsonWebTokenHandler`), exposes a parseable `iat` under **both**
  `MapInboundClaims` settings. New `SecurityStampJwtClaimTests` lock this guarantee so a future
  identity-stack upgrade that changed it would fail CI.
- **Closed the latent fail-open.** `SecurityStampValidator` now checks the stamp first and, when a
  revocation event *does* exist for the user but the token's `iat` is absent/unparseable, fails
  **closed** (treats the token as revoked) instead of returning "not revoked" — we have positive
  evidence of a security event and cannot prove the token postdates it. It still fails **open** for a
  Redis outage or when no stamp exists, so availability is preserved; and because `iat` is reliably
  present (guarded by the test above) this branch never triggers for legitimate tokens.
- Files: `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Security/SecurityStampValidator.cs`,
  `tests/Planora.UnitTests/BuildingBlocks/Security/SecurityStampValidatorTests.cs`,
  `tests/Planora.UnitTests/BuildingBlocks/Security/SecurityStampJwtClaimTests.cs`.
- Security: password change/reset now provably revokes outstanding access tokens; ambiguous tokens fail closed.

### perf(auth): push user statistics and listing queries to the database (2026-06-21)

- **Eliminated two full-table-scan-into-memory admin queries.** `GetUserStatisticsQueryHandler` called
  `GetAllAsync()` and then ran eight in-memory `Count(predicate)` passes; `GetUsersQueryHandler` loaded
  every user, then did all filtering, search, ordering, paging, and the total count with LINQ-to-Objects
  — so the requested `PageSize` had no effect on database load and both endpoints degraded linearly with
  the users table (a DoS class as the table grows).
- **Statistics is now a single grouped aggregate.** New `IUserRepository.GetStatisticsAsync(today,
  weekAgo, monthAgo)` issues one `GROUP BY` query returning all eight counts; the time-window boundaries
  are passed in so "now" stays deterministic and testable. The handler just maps the snapshot to the DTO.
- **Listing now filters/sorts/pages in PostgreSQL.** New `IUserRepository.GetPagedAsync(UserListFilter)`
  applies status, case-insensitive search, created-date range, ordering, and `OFFSET/LIMIT` as SQL, plus a
  separate `COUNT` for the total — `AsNoTracking` throughout. The handler maps the query to the filter and
  maps the page to DTOs. The external response shape is unchanged.
- Behaviour relocation: the filter/sort/page/aggregation correctness now lives in (and is verified by) new
  EF-InMemory repository tests; the handler unit tests were refocused on delegation, filter construction,
  mapping, and error handling.
- Files: `Services/AuthApi/Planora.Auth.Domain/Repositories/IUserRepository.cs`,
  `.../Repositories/UserListFilter.cs`, `.../Repositories/UserStatisticsSnapshot.cs`,
  `Services/AuthApi/Planora.Auth.Infrastructure/Persistence/Repositories/UserRepository.cs`,
  `.../Features/Users/Handlers/GetUsers/GetUsersQueryHandler.cs`,
  `.../Features/Users/Handlers/GetUserStatistics/GetUserStatisticsQueryHandler.cs`, and the corresponding tests.
- Performance: admin user-stats and user-list endpoints no longer load the entire users table per request.

### fix(messaging): dead-letter poison events, thread-safe bus, pooled publish channel (2026-06-21)

- **Stopped the infinite poison-message requeue loop.** `RabbitMqEventBus` previously answered
  *every* consume failure with `BasicNack(requeue: true)`, so a message that could never be processed
  (e.g. an undeserialisable payload) was redelivered and re-failed forever at ~100% CPU, blocking the
  whole queue behind `prefetch=1` and bypassing the declared dead-letter exchange. Failures are now
  **classified**: a `JsonException` (poison) is dead-lettered immediately, any other (transient) failure
  is requeued exactly once and dead-lettered on the redelivery. An event with no resolvable handler is
  dead-lettered rather than requeued. The decision is an extracted, unit-tested
  `ClassifyFailure(exception, redelivered)` helper (4 tests, via `InternalsVisibleTo`).
- **Made the singleton bus thread-safe.** `_eventHandlers` and `_consumerChannels` were plain
  `Dictionary`s mutated by `Subscribe`/`Unsubscribe` while async consumer callbacks read them — a torn
  read / `InvalidOperationException` waiting to happen. They are now `ConcurrentDictionary`, and handler
  lists are copy-on-write (replaced, never mutated in place) so a consumer enumerating a snapshot is
  never disturbed by a concurrent subscription change.
- **Reused the confirm channel for publishing.** Each publish used to create a channel, declare the
  exchange, and dispose — ~3 extra AMQP round-trips per message, which dominated when the outbox drains
  in batches. Publishing now reuses a single confirm-tracking channel (serialised by a `SemaphoreSlim`,
  rebuilt on fault), declaring the exchange once, while preserving the publisher-confirms + `mandatory`
  durability guarantee the outbox relies on.
- Files: `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Messaging/RabbitMqEventBus.cs`,
  `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Planora.BuildingBlocks.Infrastructure.csproj`,
  `tests/Planora.UnitTests/BuildingBlocks/Messaging/RabbitMqEventBusFailureTests.cs`.
- Performance: removes ~3 AMQP round-trips per published event; eliminates the poison-message CPU spin.

### fix(idempotency): atomic reservation + guaranteed response-stream restore (2026-06-21)

- **Closed a check-then-act race that allowed double execution.** `IdempotencyMiddleware`
  previously read the cache, ran the request, then wrote the result — so two concurrent requests
  with the same `X-Idempotency-Key` both missed the cache and both performed the side effect. The
  middleware now does an **atomic Redis `SET key value NX`** reservation: the first request wins,
  every concurrent one observes the reservation and gets `409 Conflict` (then replays the cached
  response on retry). Moved off `IDistributedCache` (whose StackExchange backend stores a hash
  envelope incompatible with raw `SET NX`) onto `IConnectionMultiplexer`.
- **Failures no longer poison the key, and never corrupt the response.** A request that throws or
  returns a non-2xx status now *releases* its reservation so a retry can succeed; only a successful
  (2xx) response is cached. The reservation carries a short self-healing TTL so a crashed request
  cannot wedge a key forever. The original response stream is restored in a `finally` (and on the
  exception path) so an exception mid-pipeline can no longer write `ProblemDetails` into a disposed
  capture buffer. A corrupted/non-JSON cache entry is tolerated instead of surfacing as a 500.
  Redis being unavailable fails *open* — the request proceeds without idempotency.
- Note: the middleware is currently not mounted in any service pipeline, so the race was dormant;
  this hardens it for safe future use. Covered by 8 new unit tests.
- Files: `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Middleware/IdempotencyMiddleware.cs`,
  `tests/Planora.UnitTests/BuildingBlocks/Middleware/IdempotencyMiddlewareTests.cs`.
- Security: eliminates duplicate side effects from concurrent idempotency-key retries.

### feat(launcher): remove -FixProxy; -Lan now self-tests and gives a decisive verdict (2026-06-21)

- **Removed `-FixProxy` entirely.** It only patched THIS machine's own outbound WinINET proxy, which
  never affected whether another device could reach the app — it set false expectations. The flag, its
  proxy helpers (`Set-LocalProxyBypass` / `Update-WinInetSettings` / `Test-LanProxyInterference`), and its
  help, usage and every doc reference are gone.
- **`-Lan` is now self-proving.** After the stack is healthy it actively opens a real TCP connection to
  the detected LAN IP on both ports (`Test-TcpConnect`), on top of verifying the firewall and that the
  frontend + gateway are bound to all interfaces. It then prints ONE decisive verdict: **READY** (open the
  URL on the other device), **firewall CLOSED** (with the exact elevated `New-NetFirewallRule` command),
  servers **not bound yet**, or **the VPN is intercepting the LAN** — in which case it names the offending
  TUN adapter (`Get-TunDefaultRouteAdapters`) and the one fix.
- **Honest about the one unbeatable case.** A strict-route TUN VPN (sing-box / xray / Clash / Happ) can
  blackhole the LAN subnet at the kernel filter layer; no host-side script can override it. The verdict
  detects exactly this — the LAN IP fails its TCP self-test while the firewall is open and the ports are
  bound — and tells the user to enable the VPN's **Allow LAN / Bypass LAN** or stop it while sharing.
- **Docs:** `README.md`, `docs/configuration.md`, `docs/troubleshooting.md` updated; the `-FixProxy` rows
  were removed and the LAN guidance rewritten around the new verdict.
- Files: `Start-Planora-Local.ps1`, `README.md`, `docs/configuration.md`, `docs/troubleshooting.md`.

### a11y(completed): accessible completion-date search control + extracted, tested window helper (2026-06-21)

- **Fixed nested interactive controls.** The completion-date search trigger previously embedded a
  `role="button"` clear affordance **inside** the toggle `<button>` — invalid HTML and hostile to
  screen readers and keyboard users. The toggle and the clear control are now siblings in a focusable
  container; only genuine `<button>`s are interactive.
- **Proper expand/collapse semantics.** The toggle now exposes `aria-expanded` and `aria-controls`
  pointing at the calendar region (which carries a matching `id`, `role="region"`, and an
  `aria-label`), so assistive tech announces the control as expandable and can jump to the revealed
  calendar. Decorative icons are `aria-hidden`; both controls gained visible `focus-visible` rings.
- **Extracted + unit-tested the window logic.** The "selected day(s) → inclusive `completedFrom`/
  `completedTo` UTC window" translation moved out of the page into a pure `buildCompletionWindow`
  helper (`utils/completion-window.ts`), mirroring how the calendar's `computeNextDueRange` is kept
  pure and tested. Four timezone-robust unit tests cover the empty, single-day, and interval cases.
- Files: `frontend/src/app/tasks/completed/page.tsx`, `frontend/src/utils/completion-window.ts`,
  `frontend/src/test/utils/completion-window.test.ts`.

### perf(todo): index the completed-archive date-range search on CompletedAt (2026-06-21)

- **Backs yesterday's completion-date search with the matching index.** The completed archive filters
  `TodoItems` by `UserId + Status=Done + IsDeleted=false` and a `CompletedAt` window; without an index
  on `CompletedAt` that meant scanning every one of a user's done tasks on each search.
- Added the `(UserId, Status, IsDeleted, CompletedAt)` covering index
  `ix_todo_items_user_status_deleted_completed`. The three leading columns are equality predicates and
  `CompletedAt` is the range bound, so the search collapses to an index range scan — the win grows
  with archive size.
- Follows the project's established additive-schema convention: the index is declared in the EF model
  (`TodoItemConfiguration`, for fresh installs) **and** ensured idempotently at TodoApi startup
  (`CREATE INDEX IF NOT EXISTS`, for existing databases), so no formal EF migration is needed. A very
  large production table would prefer a one-off `CREATE INDEX CONCURRENTLY` to avoid the brief write
  lock.
- Files: `Services/TodoApi/Planora.Todo.Infrastructure/Persistence/Configurations/TodoItemConfiguration.cs`,
  `Services/TodoApi/Planora.Todo.Api/Program.cs`, `docs/database.md`.
- Performance: completed-archive date search becomes an index range scan instead of a per-user done-task scan.

### feat(completed): search the archive by completion date + monochrome calendar + strike animation (2026-06-20)

- **Find a completed task by roughly when it was finished.** The completed archive
  (`/tasks/completed`) gained a calendar control that filters the list by a completion-date window. It
  reuses the same two-click `DateCalendar` as the estimated-completion date, so a first click picks a
  single day and a second click turns it into a range — exactly the interaction users already know
  from setting a due date.
- **Server-side filtering across the whole archive.** `GET /todos/api/v1/todos` now accepts an
  optional inclusive `completedFrom`/`completedTo` window. Both bounds are normalized to UTC and
  compared against `CompletedAt` in the query predicate, so the search spans every page — not just the
  20 currently loaded. The frontend sends the user's local day edges (start-of-day → end-of-day) so a
  single calendar day matches everything finished that day regardless of the stored time-of-day.
  Picking a window resets paging to page 1, and an empty result shows a dedicated "nothing finished in
  this period" state with a one-click clear.
- **Calendars are now monochrome.** The date-range highlight (the hover-preview band, the ghost cap,
  and the in-range day labels) switched from an indigo accent to **neutral gray**, so every calendar
  in the app stays black-and-gray.
- **Completed-card strike animation.** Hovering a completed task now **wipes the strike-through away
  left→right** (and draws it back on leave) while the title brightens to fully readable. The line is a
  gradient painted on the text with `box-decoration-break: clone` (so it survives wrapped titles) and
  animated via `background-size` — smoother than the previous `text-decoration-color` fade. Honors
  `prefers-reduced-motion`.
- Files: `Services/TodoApi/Planora.Todo.Application/Features/Todos/Queries/GetUserTodos/GetUserTodosQuery.cs`,
  `…/GetUserTodosQueryHandler.cs`, `Services/TodoApi/Planora.Todo.Api/Controllers/TodosController.cs`,
  `frontend/src/app/tasks/completed/page.tsx`,
  `frontend/src/components/todos/edit-todo-modal/popovers/date.tsx`,
  `frontend/src/components/todos/todo-card.tsx`,
  `tests/Planora.UnitTests/Services/TodoApi/Handlers/TodoQueryHandlerTests.cs`,
  `docs/API.md`, `docs/features.md`.

### fix(launcher): -Lan now verifies the firewall and reports honest LAN reachability (2026-06-20)

- **Root cause of "I can't open the app from another device, VPN or not".** `-Lan` opened the Windows
  Firewall through a one-time UAC self-elevation, but when that prompt was declined or missed it only
  printed a warning and continued — leaving **no inbound rule**, so Windows silently refused every
  remote device on ports `3000`/`5132`. The launcher still printed the share URL as if it had worked.
- **Fix:** `Enable-LanFirewall` now **verifies** the rule actually exists (enabled, inbound, allow,
  covering both ports) via a read-only `Get-NetFirewallRule` check that needs no admin, and returns an
  honest boolean. A new `-Lan` banner reports, per port, whether inbound is genuinely open and whether
  the frontend/gateway are bound to all interfaces (`Test-PortListensOnLan`); when the firewall is not
  open it prints the exact elevated `New-NetFirewallRule` command. The launcher never claims "shared"
  unless inbound is confirmed open. The rule is idempotent across restarts (verified, not recreated).
- **`-FixProxy` reframed honestly.** Its help, usage text, and docs now state that it only frees *this*
  machine's own browser from a system HTTP proxy — it does nothing for an inbound connection from a
  remote device. The remote+VPN remedy (the VPN client's "allow LAN / bypass LAN", or stopping the VPN
  while sharing) is surfaced in the banner when a TUN-mode default route is detected on the host.
- **Docs:** `docs/troubleshooting.md`, `docs/configuration.md`, and `README.md` updated to lead with the
  firewall/UAC cause, order the remaining causes by real likelihood, and correct the `-FixProxy` scope.
- Files: `Start-Planora-Local.ps1`, `docs/troubleshooting.md`, `docs/configuration.md`, `README.md`.

### feat(todo): estimated-completion date can now be an interval, not just one day (2026-06-19)

- **The due date became an optional interval.** A task's estimated-completion date can now be a single
  target day **or** a planned interval. The model is additive and fully backward-compatible: the
  existing `DueDate` is kept as the single date / **later** bound (the deadline), and a new nullable
  `DueDateStart` holds the optional **earlier** bound (null for a single date). Existing rows keep
  their single `DueDate` untouched.
- **Two-click selection, exactly as specced.** The first click on the calendar sets a single target
  date. Clicking that same day again clears it. Clicking a **different** day turns the selection into a
  sorted interval — the later day is always the deadline, the earlier becomes the start — so clicking an
  earlier day extends the interval backwards and a later day extends it forwards. Once a full interval
  exists, the next click starts over with a fresh single date. The selection state machine lives in a
  pure, unit-tested `computeNextDueRange` so the behavior is verifiable in isolation.
- **Calendar UX & motion.** `DateCalendar` was rebuilt as a range picker: a live **hover preview**
  (soft dashed band) shows the interval a second click would create before committing; the committed
  interval renders as solid black bound caps joined by a filled band; months cross-fade/slide on
  navigation and the caps spring in — all via framer-motion, respecting `prefers-reduced-motion`. The
  popover/inline calendars close only on terminal selections (quick-pick, completed interval, or clear)
  and stay open after the first pick so an interval can be built in one go. Task cards render an
  interval as `start → deadline`; the always-open branch sidebar shows a "N days" span.
- **Backend.** `TodoItem.SetDueRange(start, end)` enforces the invariants (a start requires an end; the
  start can never be after the end) and `Create` accepts an optional `dueDateStart`. The create/update
  commands gain `DueDateStart`, and update gains an explicit `ClearDueDate` flag — needed because the
  full-payload autosave always sends `dueDate`, so a bare null could not previously distinguish "clear"
  from "unchanged" (this also fixes that latent inability to clear a due date). FluentValidation rejects
  a start without an end and a start after the end. The column is added to existing databases
  idempotently at TodoApi startup (`ADD COLUMN IF NOT EXISTS`), mirroring the `CreatedByUserId` pattern.
- **Tests.** Added domain tests (interval set / collapse-to-single / clear / invariant violations),
  validator tests (start-without-end, start-after-end, valid interval), and frontend tests for
  `computeNextDueRange`, `formatDueRange`/`dueRangeDays`, and the card's range rendering. Full backend
  TodoApi suite (154) and frontend suite (515, 85% coverage gate) green.
- **Security:** the non-owner and subtask edit guards reject `DueDateStart`/`ClearDueDate` just like the
  other owner-only date fields, so a friend-visible viewer still cannot change a task's dates and a
  subtask continues to inherit them from its parent.

### style(todo-card): the completed-task strike now dissolves on hover and draws back (2026-06-19)

- Hovering a completed task card used to keep the title's strikethrough fully visible, only shifting
  its color. The strike line now **fades out smoothly on hover** so the title becomes cleanly readable,
  and **returns just as smoothly when the pointer leaves**. The line and the brightening text animate
  together over the card's existing 300ms ease-out.
- Implemented without any new markup or JS: the title keeps a real `line-through` (so the strike stays
  geometrically correct even when a long title wraps to two lines) and animates `text-decoration-color`
  from `gray-300` to `transparent` on `group-hover/card`. Tailwind's `transition-colors` already
  includes `text-decoration-color`, so the element's existing transition drives it — no overlay element,
  no per-line math, no layout shift.

### style(notifications): solid header panel + a semantic, less-purple color system (2026-06-19)

- **The header notification dropdown is no longer translucent.** It rendered on `bg-white/97` with a
  backdrop blur, so page content bled through and made the list hard to read; it is now a solid
  `bg-white` surface with a slightly deeper shadow and a `gray-200/90` hairline border, matching the
  account dropdown's weight.
- **Purple removed from the chrome.** The "Mark all read" action dropped its `indigo-500` text for the
  app's neutral `gray-500 → gray-900` hover (now a subtle pill), the unread-row highlight changed from
  `indigo-50/40` to a neutral `gray-50/80`, and the bell's unread-count bubble moved from `indigo-500`
  to the brand `gray-900` — the same near-black used by the logo dot and the create button.
- **Notification icons got a clearer, semantic palette.** The old set leaned on indigo/violet for three
  different kinds. Tints are now organized into three glanceable families so the hue reads the category
  before the glyph does: **blues = communication / new** (new message `#3b82f6`, reply `#0ea5e9`, new
  subtask `#6366f1`), **greens = completion** (subtask done `#10b981`, task done `#16a34a`, everyone
  done `#0d9488`), **ambers = needs attention** (picked up `#f59e0b`, ready for review `#f97316`); the
  unknown-type fallback is now neutral slate `#64748b` instead of indigo. These tints drive the bell
  rows, the card pills and the branch-composer mark, so the whole notification surface stays consistent.

### feat(branch): subtasks show WHO is working — a shared, global "in work" presence (2026-06-19)

- **"In work" on a subtask is now the same for every viewer and shows the actual people.** Before, the
  card showed only an anonymous "N working" count and the in-work state read as per-viewer; now the
  card lists WHO took the subtask into work (overlapping avatars + names, e.g. "Anna, Ivan +2"),
  identically for everyone with access. Completion was already global; the in-work presence now matches.
- **Backend:** `TodoItemDto` gains a `Workers` list (`TodoWorkerDto { UserId, Name, AvatarUrl }`), and
  `GetSubtasksQueryHandler` resolves each worker's live display identity from Auth. Author + worker
  profiles are fetched in a **single batched** `IUserProfileService.GetProfilesAsync` round-trip (ids
  de-duplicated), so adding names costs no extra Auth call. Workers are ordered by `JoinedAt` for a
  stable avatar order. AutoMapper ignores `Workers` (resolved in the handler, like `AuthorName`).
- **Security:** worker identities are only ever returned to a caller who already passes the subtask's
  parent access check (owner, or a friend of a shared/public parent) — the same gate that already
  exposes author identity — so no new audience can see who is working.
- **RealTime:** unchanged transport — join/leave on a subtask already enqueues a `SubtaskChanged`
  realtime event to the parent's branch room; every open branch now re-fetches the authoritative
  worker list and re-renders the presence live. The viewer's own take/leave is applied optimistically
  (their chip appears/disappears instantly) and reconciled by the push + a short catch-up reload.
- **Frontend:** new `SubtaskWorkPresence` chip (avatars + names) replaces the anonymous count; for a
  viewer who is one of the workers it doubles as the Leave control (hover cross-fades amber→red into
  "Leave"). Polling re-renders on a real worker-set change, not just a count change (`workersSignature`).

### style(branch): align the task title with the branch column, not its settings (2026-06-19)

- On the standalone branch page the editable task title now sits horizontally where the branch content
  begins (the right column), instead of above the left-hand settings sidebar. The header mirrors the
  body's two-column grid — the "Task Branch" back-link spans the 389px settings sidebar (+1px divider)
  on the left, and the title + In-Progress pill share the branch column's `lg:pl-6`, so the title lines
  up exactly with the timeline beneath it. Stacks cleanly to a single column on narrow screens.

### fix(branch): privacy panel no longer resizes between Private/Public — calendar stops reflowing (2026-06-19)

- The task-visibility panel on the branch page rendered its Private and Public states at different
  heights. Toggling modes changed the sidebar's content height, which added/removed the sidebar
  scrollbar and reflowed everything below it — most visibly the due-date calendar, which visibly
  changed shape. The panel body now renders at a **constant height** (`VIS_BODY_HEIGHT`) in both modes
  (the friend list scrolls within that fixed area), so the panel is equally tall either way, the
  scrollbar never toggles, and nothing below it shifts.

### fix(realtime): notifications never persisted — event handlers registered by interface, resolved by concrete type (2026-06-18)

- **The actual reason no notification ever appeared anywhere** (empty bell, no card/branch badges, no
  live toast), independent of the REST/auth fixes below. RealtimeApi registered its integration-event
  handlers by their interface — `AddTransient<IIntegrationEventHandler<NotificationEvent>, NotificationEventHandler>()`
  — but `RabbitMqEventBus.ProcessEventAsync` resolves the handler by its **concrete** type captured at
  `SubscribeAsync<TEvent, THandler>`, i.e. `GetService(typeof(NotificationEventHandler))`. With only the
  interface mapping registered, that returns `null`, so the bus logged `Handler ... could not be resolved`,
  **skipped the handler and still ACKed the message**. Every `NotificationEvent` was therefore consumed and
  silently discarded — nothing was written to the durable notification log and nothing was pushed over
  SignalR. The same defect hit `RealtimeSyncEventHandler`, so live data-sync (TaskFeedChanged / BranchChanged)
  was broken too.
- **Evidence:** TodoApi's outbox showed 7 `NotificationEvent` rows all `Processed` (published to RabbitMQ),
  the `NotificationEvent.NotificationEventHandler` queue had a live consumer and 0 backlog (messages were
  consumed + acked), yet `planora_realtime.Notifications` had 0 rows. A test publish reproduced the exact
  `Handler NotificationEventHandler could not be resolved` warning in the realtime log.
- **Fix:** register both handlers by their concrete type, Scoped, in `AddRealtimeInfrastructure`
  (`AddScoped<NotificationEventHandler>()`, `AddScoped<RealtimeSyncEventHandler>()`) — exactly how every
  sibling service registers its consumers (e.g. `AddScoped<UserDeletedEventConsumer>()`). Scoped because the
  handlers depend on the scoped `INotificationStore` and the bus opens a scope per delivery.
- **Recurrence guard:** extended the `AddRealtimeInfrastructure` DI-contract test to assert both handlers are
  registered by their concrete type with Scoped lifetime — before the fix the descriptor's `ServiceType` was
  the interface, so the assertion fails.
- **Second, independent root cause (host-process mode only):** the local launcher's
  `Set-LocalPostgresConnectionEnvironment` (`Start-Planora-Local.ps1`) injected `ConnectionStrings__<X>Database`
  for Auth/Category/Todo/Messaging/Collaboration but **omitted `RealtimeDatabase`**. RealtimeApi carries no
  connection string in its `appsettings*.json`, so `AddRealtimeInfrastructure` saw an empty
  `GetConnectionString("RealtimeDatabase")` and fell back to the no-op `NullNotificationStore` /
  `NullNotificationReadStore`: even with the handler resolving and pushing live over SignalR, **nothing was
  persisted**, so the unread summary the bell/card/branch badges read stayed empty. Added `RealtimeDatabase
  = planora_realtime` to the launcher map (docker-compose already set it, so this only affected `Start-Planora-Local`).
- Verified end-to-end after both fixes + restart: publishing a `NotificationEvent` to RabbitMQ now logs
  `📬 Handling NotificationEvent … delivered to user` and persists a row in `planora_realtime.Notifications`
  (count `0 → 1`); the regression DI-contract test is green; RealtimeApi builds clean (0 warnings).
- Note: requires a RealtimeApi restart to take effect; notifications produced before the fix were acked and
  dropped and are not recoverable.

### fix(auth): friendship lookup endpoints 403'd because they read the raw `sub` claim (2026-06-18)

- **Same root cause as the realtime fix below, in the Auth service.** `FriendshipsController.GetFriendIds`
  and `AreFriends` enforce "callers may only query their own data" by comparing the route's `userId`
  against `User.FindFirst("sub")?.Value`. The Auth API's request-validation handler does not disable
  the default inbound claim mapping, so the token's `sub` is remapped to `ClaimTypes.NameIdentifier`
  and the raw `"sub"` lookup returns null — `Guid.TryParse(null)` fails and **both endpoints returned
  `403` for every real caller** (these are the internal lookups the Todo API uses to resolve a user's
  friends, so friend-scoped task sharing silently broke). `AuthenticationController.Logout` had the
  same raw read, but only for a log line, so it logged an empty `UserId` rather than failing.
- **Fix:** resolve the subject as `sub ?? ClaimTypes.NameIdentifier` (a `CallerSubject` helper on the
  friendships controller; inline on logout), matching `CurrentUserContext` / `CurrentUserService` /
  the rate-limit `PartitionKey`. Added a regression test that drives both friendship endpoints with a
  `ClaimTypes.NameIdentifier`-only principal (the real post-mapping shape) and asserts they succeed —
  the existing tests passed only because they injected a raw `sub` claim that bypasses remapping.
- **Recurrence guard:** added a `RuntimeContractTests` source scan that fails CI if any controller or
  hub under `Services/**` reads `FindFirst("sub")` without a `NameIdentifier` fallback — this exact
  footgun shipped four times across the realtime and auth services.
- Verified: solution compiles clean; full unit suite green (787 tests), including the new regression
  and the recurrence guard.

Security: restores the self-scoped authorization guard (the endpoints were fail-closed at 403, so this
is a correctness fix, not a privilege widening — unauthenticated/mismatched callers still get 403).

### fix(realtime): notification REST endpoints 401'd because they read the raw `sub` claim (2026-06-18)

- **Root cause of the persistent `GET /realtime/api/v1/notifications/summary` 401:** the realtime REST
  controllers resolved the caller via `User.FindFirst("sub")` with **no fallback**. The default JWT
  inbound claim mapping (`JwtBearerOptions.MapInboundClaims = true`) remaps the token's `sub` to
  `ClaimTypes.NameIdentifier`, so against a real token `FindFirst("sub")` returns null and the
  controller returned `401 USER_NOT_AUTHENTICATED` on **every** call — deterministically, not a race.
  Every other consumer in the codebase already reads the id defensively (`CurrentUserContext`,
  `CurrentUserService`, the rate-limit `PartitionKey`), and the SignalR hub worked because
  `Context.UserIdentifier` derives from `NameIdentifier` — so live pushes succeeded while the REST
  summary/list/mark-read calls (and the poll fallback) silently 401'd. The unit tests missed it by
  injecting a raw `sub` claim, which bypasses the handler's remapping.
- **Fix:** `NotificationsController`, `ConnectionsController`, and `PresenceHub` now resolve the
  subject as `sub ?? ClaimTypes.NameIdentifier`, matching the rest of the codebase. `PresenceHub` had
  the same latent bug in all three handlers (`OnConnectedAsync` / `OnDisconnectedAsync` /
  `UpdateStatus`), so every presence broadcast silently no-op'd. Added regression tests that build the
  principal with `ClaimTypes.NameIdentifier` (the production shape) for all three.
- Verified: solution compiles clean; full unit suite green, including the three new regression tests.

Security: no auth weakening — the fix only recognizes the same authenticated subject the rest of the
platform already trusts; unauthenticated requests still return 401.

### fix(frontend): stop a refresh storm that logged users out when the WebSocket is down (2026-06-17)

- **Root cause:** once the notification-summary poll fallback shipped (see the entry below), a
  long-lived tab with a dead WebSocket polled `GET /realtime/api/v1/notifications/summary` every 20s.
  When the access token expired, that best-effort poll hit a gateway `401`, and the axios response
  interceptor escalated it into a token refresh — even though the poll already swallows its own
  failures. Combined with `restoreSession`, the scheduled refresh, and retries, `/auth/refresh` was
  called more than the `auth` policy's `10/min/IP` allows and started returning `429`. The interceptor
  then treated that transient `429` as an invalid session: `clearAuth()` + cross-tab logout broadcast +
  redirect to `/auth/login` — which triggered more refreshes and looped. Each failure also fired a
  `TOKEN_REFRESH_FAILED` analytics POST that `403`'d on the cleared CSRF token (the visible
  `429`/`401`/`403` console cascade).
- **Fix (two rules in `frontend/src/lib/api.ts`):**
  1. **Best-effort background calls never drive refresh/logout.** A request marked `suppressErrorLog`
     (the notification/subtask/comment polls) that gets a `401` now rejects silently — the caller keeps
     its last-known value and the next foreground request (or the scheduled refresh) renews the token.
  2. **A `429` on refresh is transient, not an invalid session.** The interceptor no longer logs the
     user out on a rate-limited refresh; it backs off for the `Retry-After` window (default 60s,
     clamped 1–300s) and preserves the session. `restoreSession` in `frontend/src/store/auth.ts` got
     the same treatment so a startup `429` cannot hard-log-out every tab.
- Verified: type-check clean, lint clean, full frontend suite green (497 tests), coverage gate held
  (global branches 85.4% ≥ 85). Added interceptor + store tests covering the silent-401, refresh-429,
  and back-off-window paths.

Security: a transient per-IP rate limit no longer destroys a valid session; the client also stops
self-inflicting the `429` by hammering `/auth/refresh` from background polls.

### fix(gateway): actually apply the global rate limiter (it was registered but inert) (2026-06-17)

- The API gateway registered an ASP.NET Core global rate limiter (100 req/min/IP, fixed window, with a
  proper `429` + `Retry-After` response) but never called `app.UseRateLimiter()`, so the middleware
  was dead — only Ocelot's per-route `RateLimitOptions` (configured on a subset of routes) were ever
  enforced, leaving the gateway and every unthrottled route open to request floods. Added
  `app.UseRateLimiter()` before authentication and Ocelot so floods are rejected cheaply, before any
  JWT validation or downstream proxying. Verified: gateway builds clean (0 warnings/errors).

Security: closes a gateway-wide rate-limiting gap (DoS / brute-force hardening).

### fix(frontend): notifications survive a dead WebSocket via a summary poll fallback (2026-06-17)

- When the live SignalR WebSocket cannot establish (a VPN/system proxy blocks the upgrade, a flaky
  network, the realtime service restarting), the push channel is dead and the bell previously only
  caught up on tab focus — a long-lived foreground tab could stay stale indefinitely. Added a 20s
  fallback poll of the persisted unread summary that runs **only while the socket is down and the tab
  is visible** (a no-op once the WebSocket is connected, and paused while hidden to save
  battery/requests). Notifications now arrive regardless of WebSocket availability. Added
  `RealtimeClient.isConnected`; implemented in `useNotificationsLifecycle`
  (`frontend/src/lib/realtime/hooks.ts`). Verified: type-check clean, 62 realtime/store tests green.

### fix(gateway): route the notification REST API through Ocelot (notifications now arrive) (2026-06-17)

- **Root cause of "notifications never arrive":** the only `/realtime/*` Ocelot route was the
  WebSocket route (`DownstreamScheme: ws`, `GET` only). So the frontend's notification read calls —
  `GET /realtime/api/v1/notifications/summary`, `GET /realtime/api/v1/notifications`,
  `POST /realtime/api/v1/notifications/read` — were being matched by the **ws** route: GETs were
  proxied as a (failing) WebSocket upgrade and returned `503`, and the `POST` had no matching route at
  all. The calls are marked best-effort (`SILENT`), so they failed invisibly and the bell / unread
  summary stayed empty even though RealtimeApi was healthy and the endpoints were documented.
- **Fix:** added an HTTP route `/realtime/api/v1/{everything}` → `http://…/api/v1/{everything}`
  (RealtimeApi, GET/POST/PUT/DELETE/PATCH, Bearer auth) ahead of the ws catch-all in both `ocelot.json`
  and `ocelot.Docker.json`. The ws route still serves the SignalR hub `/realtime/hubs/notifications`.
  Verified live: after the change (hot-reloaded via `reloadOnChange`) the gateway proxies
  `GET /realtime/api/v1/notifications/summary` to RealtimeApi (503 → 401-without-token, then 200 with a
  valid session) instead of mishandling it as a WebSocket. `docs/API.md` route table updated to match.
- The realtime **WebSocket** itself (live push) additionally requires the browser to reach the hub
  directly — a VPN/system proxy blocks the WS upgrade (the "WebSocket failed to connect … proxy
  blocking WebSockets" error). Use `-FixProxy` (see launcher) so the WS goes direct. With the REST
  route fixed, the bell still catches up via the summary on load/focus even when the WS is unavailable.

### chore(frontend): drop unused dependencies (−253 transitive packages) (2026-06-17)

- Removed four declared-but-unused frontend dependencies: `shadcn` (a scaffolding **CLI** that does not
  belong in runtime `dependencies` — it is still usable via `npx shadcn`), `radix-ui` (the meta-package;
  the app imports the scoped `@radix-ui/*` packages directly), `react-bits` and `date-fns` (no imports;
  dates are formatted natively via `toLocaleDateString`). `npm install` pruned **253 transitive
  packages**, cutting install time and the supply-chain / CVE surface (follow-up to the recent
  transitive-CVE patch). `@tanstack/react-query` is currently unused too but kept as a deliberate
  data-fetching stack choice — flagged for a future decision.
- README dependency table corrected to match reality (also fixed stale `next 15.5` → `16.2`).

Performance: smaller `node_modules` and faster `npm ci`. Security: 253 fewer packages in the dependency graph.

### fix(frontend): decorative WebGL background no longer crashes the app (2026-06-17)

- The live `ColorBends` background lazy-loads the three.js chunk and was mounted in the root layout
  **before** the page-level `ErrorBoundary`. A failed chunk load (stale `.next` cache after a dev
  restart, a flaky network, or an HTTP proxy mangling the `/_next/*` request) therefore surfaced as a
  fatal `Runtime ChunkLoadError` that took down every page. `ColorBendsLayer` now wraps the lazy
  background in its own `ErrorBoundary` that degrades to the same static gradient mobile already uses,
  so a background-only failure can never crash the app. Implemented in
  `frontend/src/components/backgrounds/color-bends-layer.tsx`.

### feat(launcher): -FixProxy makes the app usable with a VPN/proxy connected (2026-06-17)

- New `-FixProxy` switch. A TUN-mode VPN / system proxy (sing-box, xray, Clash) routes the host's own
  loopback and LAN IP into its tunnel and blackholes them, so `http://localhost:3000` and the LAN URL
  time out even though the server is healthy. `-FixProxy` adds `<local>`, `127.*`, `10.*`,
  `172.16-31.*`, `192.168.*` and the detected LAN IP to the WinINET proxy bypass list and refreshes
  running browsers (`InternetSetOption`), so local/LAN traffic goes direct while the VPN stays
  connected for everything else. Idempotent and reversible (prints the previous value). Verified: with
  the VPN proxy active, `localhost:3000`, `localhost:5132` and `http://<lan-ip>:3000/5132` all return
  HTTP 200 from a fresh client after applying it.

### fix(launcher): -Lan self-heals to the current IP and warns about VPN/proxy interference (2026-06-17)

- `-Lan` now overrides `Frontend__BaseUrl`, `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_API_GATEWAY_URL` in
  the child process environment with the freshly detected LAN IP on every run, so a changed DHCP lease
  no longer leaves email links / the client API origin pinned to a stale address in `.env`.
- Added `Test-LanProxyInterference`: when sharing on the LAN, the launcher now warns if a system HTTP
  proxy does not bypass LAN addresses, or if a virtual/VPN (TUN) adapter holds a default route — the
  most common reason a teammate cannot open the shared URL while the server is actually healthy — and
  points the user at `-FixProxy`.
- Docs: `docs/configuration.md` and `docs/troubleshooting.md` updated with the proxy/VPN blackhole
  diagnosis and remediation.

### feat(notifications): durable real-time notification system (2026-06-16)

- **Every branch event notifies the other participants — never the actor.** A new message, a subtask,
  someone taking the task into work, or a completion now raises a notification for everyone who can see
  the task *except* the person who triggered it. Taking a task into work no longer lights your own
  card. Recipients are the task's audience (owner + shared-with + the owner's friends when public),
  resolved where the visibility model lives and minus the actor (`NotificationFanout`).
- **Two author-only review signals.** When every participant except the author has completed a
  public/shared task, the author gets a **`task.review`** notification if all subtasks are also done
  (ready to review), or **`task.participants_done`** (the "little people + checkmark" mark) if subtasks
  remain. Fires once, only on the completion that crosses the threshold, and never when the author has
  already closed the task.
- **Durable + idempotent delivery.** RealtimeApi now persists each notification to a read-model before
  fan-out, so an offline recipient is caught up on reconnect (and on tab focus); a redelivered event is
  stored and pushed at most once (unique `SourceEventId`). New read API — `GET /notifications/summary`
  (total + per-task unread), `GET /notifications` (bell list), `POST /notifications/read` — every query
  scoped to the JWT subject (no IDOR). First Realtime EF migration adds the `Notifications` table.
- **Polished, animated UI.** A reusable notification badge drives the unread mark at the top-right of
  each task card and the unread count beside the branch composer, plus a global header bell with a
  dropdown (mark-all-read, click-to-open). Each notification type has its own icon + accent; the
  all-participants-done kind renders a dedicated people-and-check glyph. Spring pops, ping rings and a
  count roll, all reduced-motion aware.
- **Read-on-view.** Opening a card or viewing a branch marks its notifications read (persisted, so the
  mark stays inactive across reloads); reading a bell row marks that one.
- **Native OS notifications.** High-signal events (a reply to you, a friend completing your public
  task, the review milestones) raise a real Windows/macOS notification — but only while the Planora tab
  is backgrounded/unfocused (a focused user already sees the in-app toast). Permission is requested from
  a user gesture; clicking the OS notification focuses the tab and opens the branch.

Security: every notification read/mark-read is scoped to the JWT subject; the actor is always excluded
from recipients; live signals remain content-free (the client refetches through authorized endpoints).
Performance: one `summary` round trip backs every inline indicator; mark-read uses a single bulk
`ExecuteUpdate`; the live push carries the full shape so the client never refetches a notification.

### chore(deps): patch high/moderate transitive frontend CVEs (2026-06-16)

Ran `npm audit fix` in `frontend/` to clear 5 advisories (3 high, 1 moderate, 1 low)
reported by `npm audit --audit-level=high`. All were transitive dev-dependency CVEs and
the fixes were semver-compatible, so only `package-lock.json` changed (no `package.json`
range edits, no `--force`). Resolved advisories: `vite`/`launch-editor` (GHSA-fx2h-pf6j-xcff,
GHSA-v6wh-96g9-6wx3), `hono` serve-static path traversal et al. (GHSA-wwfh-h76j-fc44 +
related), `form-data` CRLF injection (GHSA-hmw2-7cc7-3qxx), `@babel/core` arbitrary file
read (GHSA-4x5r-pxfx-6jf8), and `js-yaml` quadratic-complexity DoS (GHSA-h67p-54hq-rp68).
Verified clean afterward: `npm audit` reports 0 vulnerabilities, `tsc --noEmit` and
`npm run build` pass, and all 393 vitest tests are green.

Security: clears 3 high-severity transitive CVEs in the frontend toolchain

### fix(todos): only the author can return a completed task to work (2026-06-15)

- **Reopening a completed task is now author-only.** A friend of a public/shared task's author could
  previously pull a *completed* task back into "active". Returning a task to work now belongs solely
  to its creator; a non-owner who presses the completion button on a done task (on a card, in the
  modal, or on the `/branch/{id}` page) gets a warning toast — *"Only the author can reopen this task
  — duplicate it to work on your own copy."* — instead of the flip.
- **Any participant can duplicate instead.** Duplication is no longer owner-only: any participant (a
  friend who can see a public/shared task) may fork it into a fresh active copy owned by themselves.
  The "+" menu on a completed task therefore shows non-owners **Duplicate** only (Restore is hidden),
  so a done shared task is never a dead end for them.
- **Enforced server-side, not just in the UI.** `SetViewerPreferenceCommandHandler` rejects a
  non-owner's `completedByViewer: false` (reopen) with `403` once their preference is completed, and
  `DuplicateTodoCommandHandler` now authorizes against the view rule (owner, or friend who can see a
  public/shared task) rather than owner-only. New unit tests pin both directions.

Security: closes a non-owner reopen path on completed shared/public tasks (returning a task to work
is now author-only; duplication is the non-owner's sanctioned alternative).

### perf+harden(realtime): decouple feed sync from Auth, cache friend lookups (2026-06-15)

- **A live-sync push can never fail a task mutation.** Feed-audience friend resolution is now
  best-effort: a transient Auth-gRPC outage degrades the audience to owner + shared-with (those still
  sync) and logs a warning instead of throwing, so creating/editing a public task no longer depends
  on Auth being reachable. Cancellation still propagates.
- **Friend-id lookups are cached on the hot path.** A 30s in-memory cache (`CachingFriendshipService`)
  collapses the repeated Auth-gRPC calls that the feed audience made on every public-task mutation
  (e.g. each autosave). The friendship **authorization** check (`AreFriendsAsync`) is deliberately
  left uncached, so every access decision stays live — a stale id list can at most cost one
  content-free fan-out signal, never a content leak.
- **No duplicate sockets on reconnect.** The frontend client reuses the existing connection when
  `start()` is called during an automatic reconnect (e.g. a token refresh) instead of opening a second.
- **Full unit coverage** for the new realtime zones: audience resolution + degradation, the
  fail-closed branch authorizer, the fan-out router, hub room/typing authorization, the friend cache,
  and the SignalR client's ref-counted rooms / reconnect behaviour.

### feat(realtime): end-to-end live collaboration over SignalR (2026-06-14)

- **Friends' task changes now appear instantly.** When someone creates, edits, completes, deletes,
  joins or leaves a task you can see (your own, a task shared with you, or a public task of a
  friend), the card updates on your **Tasks** and **Dashboard** in real time — no refresh. The
  producing service (TodoApi) resolves the exact feed audience (owner + shared-with + the owner's
  accepted friends when public) and emits a single `RealtimeSyncIntegrationEvent` through its
  outbox; RealtimeApi fans it out over SignalR to each recipient's `user:{id}` group, and the client
  reconciles just the affected task by refetching it through the normal authorized endpoint.
- **Branches are live in both directions.** Opening a task's branch (modal or `/branch/{id}`) joins
  an authorization-gated room (`task:{id}`, verified against TodoApi's ownership/sharing rules over
  gRPC). New messages, edits, deletes, subtask create/complete/delete and status changes are pushed
  to everyone in the room the moment they happen; the previous 9-second poll is now only a backstop.
- **"&lt;First Last&gt; is typing…".** While someone types in a branch, their name shows above the compose
  box (multi-user aware: "X and 2 others are typing…"). Presence is ephemeral — relayed through the hub,
  never stored — throttled on send, idle-cleared, and TTL-swept so it can never get stuck.
- **One socket, secure by construction.** The whole app shares a single SignalR connection
  (WebSockets, JWT via `?access_token=` since browsers can't header-auth a socket). The gateway
  proxies the upgrade (`UseWebSockets`) and accepts the query token **only** on `/realtime` paths.
  Every realtime payload is a thin id+action signal — clients refetch through authorized endpoints,
  so a signal can never leak content a user may not read. Branch joins fail closed; typing is only
  relayed to rooms the caller actually joined.

Security: feed audience resolved server-side at the producer; branch joins authorized via TodoApi
(INV-OWN-1, INV-COMM-2); query-token auth scoped to the realtime path only.

### fix(branch-page): center priority/category dropdowns under their plate (2026-06-14)

- **Branch-page priority & category dropdowns are now centered.** The previous round centered the
  Radix dropdowns and added an `align` prop to the custom `PriorityPopover`/`CategoryPopover`, but
  the branch page's `PageMetaPanel` never passed it — so both popovers still opened with the default
  `align="left"`, hugging the left edge of the full-width meta plate ("crooked"). `PageMetaPanel`
  now passes `align="center"` to both, so each popover opens centered under its plate
  (`left: 50%` + `translateX(-50%)` relative to the full-width trigger wrapper). The modal's
  `InlineTokenStrip` intentionally keeps `align="left"`, where the popover sits under a narrow inline
  token.

### fix(ui): centered + smoother dropdowns, subtask-edit jump removed (2026-06-14)

- **Dropdowns open smoothly and centered.** The shared Radix `Select` and `DropdownMenu` (priority,
  category, the "Share With" picker on the dashboard / tasks / create panel) now fade + gently scale
  out of the trigger's anchor (`transform-origin` from Radix) instead of sliding — no post-open
  jitter — and default to `align="center"` so a dropdown narrower than its plate is centered under
  it (the "Share With" picker switched from `start` to `center` too).
- **Subtask title edit no longer jumps.** Entering edit mode sizes + focuses the textarea before
  paint (`useLayoutEffect`) instead of after a 40 ms timeout, so it fades in at the right height
  rather than flashing a 1-row field that then leaps to full size.

### fix(branch+ui): subtask reply connector, always-open visibility, click-to-open calendars, fewer requests (2026-06-14)

- **Subtask → reply now connects** with no gap: the subtask's sub-branch line is drawn down from
  its marker whenever it has replies (not only when completed) and overlaps the reply thread's
  connector, so the marker visibly continues into its replies.
- **Page meta sidebar** widened a further ~5% (370 → 389px), and the **visibility control is now
  always-open inline** there (extracted `VisibilityPanel`) — no dropdown.
- **Calendars are click-to-open everywhere except the branch page.** The create panel's calendar is
  now a collapsible inline picker (hidden until clicked); the branch page sidebar keeps its
  always-open calendar; the modal keeps its popover.
- **Fewer branch requests** to stay well under the 100 req/min per-user limit (was tripping 429 on
  autosave + a cascading 500 on `fetchComments`): live polling slowed 5s → 9s, the post-action
  catch-up burst trimmed from 7 retries to 3, and the initial branch load is best-effort (no
  console error on a transient failure).

### fix(ui): branch-page polish, smooth dropdowns, in-place title edit, custom calendar (2026-06-14)

A batch of branch-editor and dashboard UX fixes.

- **Branch page meta sidebar** widened ~25% (296 → 370px) so the controls fit, and the
  always-open due-date calendar now hides its quick-pick chips on the page (`DateCalendar`
  `hideQuickPicks`).
- **In-place title edit** no longer jumps: the title textarea is sized before paint
  (`useLayoutEffect`) so entering edit mode fades in place instead of flashing a 1-row field then
  growing. Applies to both the modal and the page.
- **Page edits now stick** — fixed the "controls snap back / flip between options" bug. The editor
  re-seeds its fields from the task only on task switch (`todo.id`), not on every fed-back update,
  so an autosave that returns `isPublic:false, sharedWith:[]` no longer flips visibility
  friends→private (and the same for every other control).
- **Smooth dropdowns** — the shared `Popover` (priority / due date / category / visibility) now
  animates open AND close via framer-motion (`AnimatePresence`, scale/fade/slide) instead of an
  enter-only CSS keyframe.
- **"New Task" button** no longer jerks sideways: fixed min-width + centred label, and the
  label crossfades (no rotate) so swapping New Task ⇄ Close stays put.
- **Custom calendar on the create panel** (dashboard + tasks): the native `<input type="date">`
  and quick chips are replaced by the project's own inline `DateCalendar`.
- **Quieter console** — background branch polling (`mergeLatest` / subtask refresh) is marked
  best-effort so a transient failure no longer logs `[API Error]` to the console; one-off loads
  still log.

### fix(frontend): clean LAN dev console — allowedDevOrigins + prod-only Cross-Origin headers (2026-06-13)

Addresses the console noise a teammate saw opening the LAN-shared dev server
(`http://<lan-ip>:3000`):

- **HMR websocket blocked.** Next 16 treats a teammate's LAN-IP origin as a cross-origin dev
  request and blocks the internal `/_next/*` resources (incl. `ws://…/_next/webpack-hmr`) unless
  the origin is allow-listed. `next.config.js` now auto-populates `allowedDevOrigins` (dev only)
  with the host's own non-internal IPv4 addresses, plus any `NEXT_DEV_ALLOWED_ORIGINS` env entries.
- **COOP "header ignored" warning.** `Cross-Origin-Opener-Policy` / `Cross-Origin-Resource-Policy`
  are now sent in **production only** (alongside HSTS). Browsers ignore them over plain HTTP (a LAN
  IP isn't a secure context) and log a warning; emitting them in dev added noise without protection.

(The "Download React DevTools" notice is inherent to React in dev and is gone in a production
build; functionality was never affected.)

### feat(branch): page meta sidebar + composer polish (2026-06-13)

- **Branch page two-column layout.** The standalone `/branch/{id}` page now puts the editable title
  on the header row next to the `Task Branch` label with the In Progress pill to its right, and
  moves the task controls into a compact **left meta sidebar** (`PageMetaPanel`) — priority,
  category and visibility as full-width rows, and the **due-date calendar always open** (extracted
  `DateCalendar` from `DatePopover`) so the previously-empty left space is a one-click date picker.
  The modal keeps its single-column layout.
- **Compose conventions unified.** In the branch composer, **Enter** now sends/adds in every mode
  (plain message, subtask, description); **Shift+Enter** inserts a newline. The same convention
  applies to editing a message and the Author's Note editor. Switching compose mode via "+" no
  longer wipes the typed draft.
- **Subtask inline-edit jump fixed.** Double-clicking a subtask title now edits in place — the
  view/edit elements share one box model, so the field fades in without the text jumping.

### feat(branch): full editor on the standalone branch page (2026-06-12)

Extracted the modal's editor body into a shared `TodoEditor` (exported from `modal.tsx`) so the
branch page is the **complete editor**, not a stripped view. `EditTodoModal` is now just the dialog
chrome around `<TodoEditor variant="modal">`; the `/branch/{id}` page renders
`<TodoEditor variant="page">` full-width.

- The page now has **every editing control** the modal has — inline title edit, priority, due date,
  category picker, visibility/sharing, owner autosave, the In Progress pill (hover → Leave) and the
  "+" menu — plus the full branch.
- The page is **full-width** with the same gutters as the rest of the app (`max-w-[1600px]`,
  `px-4/5/6`); it owns the task + category data and wires every action against the API (autosave
  preserves status, viewer category preference, take/leave, complete/restore, duplicate→navigate).
- Variants differ only in chrome (modal: close + "Open page"; page: back-link, Escape is a no-op
  beyond popover/title). Access stays server-enforced via `GetTodoById`.

### feat(branch): open a task's branch on its own page (2026-06-12)

- **Standalone branch page** at `/branch/{id}` (`app/branch/[id]`), behind the shared `AuthGuard` +
  `Navbar` layout.
- **Ctrl/⌘-click a task card** opens that branch page in a **new tab** instead of the in-place
  modal; a plain click still opens the modal as before.
- **"Open page" button** added to the branch modal's top chrome (grey, same row as the In Progress
  pill) that opens the page in a new tab.

### fix(branch): subtask reply sub-branch joins the subtask line; no tail after last reply (2026-06-12)

- Replies under a **subtask** now hang on the subtask's **own** sub-branch axis and inherit its
  line colour (green when done, amber in-work, grey idle), so the subtask branch flows straight
  into the reply avatars instead of detouring to the main rail. Message replies keep their indented
  elbow off the main rail.
- The reply rail is now drawn per-row and **stops at the last reply's avatar** — no dangling line
  segment below it. Consecutive avatars stay connected; the parent connector ends exactly at the
  first avatar.

### feat(todo): duplicate & restore completed tasks + clearer reply connector (2026-06-12)

- **Duplicate a task.** New owner-only `POST /todos/{id}/duplicate` (`DuplicateTodoCommand`) authors
  a fresh active copy server-side: copies title, description, priority, category (re-validated),
  visibility, shared audience (re-validated against current friendships), tags and required workers
  — but not the dates, completion state, or the branch (comments/subtasks). It emits the normal
  `TaskCreatedIntegrationEvent`, so the new branch's "created" comment and all participant
  notifications fire. A subtask can't be duplicated (404). Covered by new handler tests.
- **Completed-task "+" menu.** A completed task's branch menu now offers **Restore task** (reopen)
  and **Duplicate task** instead of being empty, styled as the existing menu action rows. Wired
  owner-gated through `EditTodoModal` → `BranchFeed` in the tasks, completed and dashboard pages
  (`duplicateTodo` API, `onDuplicate`).
- **Reply connector.** The reply sub-branch now visibly forks from its parent: a taller elbow rises
  along the main rail right under the parent message/subtask and curves into the thread's sub-rail,
  pulled tight to the parent so it's always clear which conversation a reply belongs to.

Backend Todo unit tests (127) and the full frontend suite (405) pass; `next build` compiles.

Security: duplicate is owner-only with server-side category/friendship re-validation; no cross-task forking

### feat(branch): nest replies into sub-branches under their root (2026-06-12)

Reworked how replies are laid out in the branch so they read as nested conversations
instead of one flat stream — the backend reply model is unchanged.

- **Threaded sub-branches.** A reply no longer sits inline on the main rail; it now hangs in a
  sub-branch beneath the message or subtask it ultimately descends from, rendered as a tidy
  indented column with its own sub-rail, an elbow branching off the main rail, and avatars sitting
  on the line (new `ReplyThread`). The model is two-level and flat: every reply in a root's chain
  lands in that one thread (no ever-deepening indentation), and chain depth is shown by quotes.
- **Quote visibility follows nesting.** A direct reply to a message or subtask shows **no quote**
  (its place in the sub-branch already says what it answers); only a reply to another reply shows
  the quote of the reply it answers. Computed by the new `resolveThreads` (`buildFeed`), which
  walks each reply's chain to its root; replies whose root is on an unloaded page fall back to a
  standalone main-rail row and rejoin once earlier messages load.
- No backend / API / schema changes — purely the frontend rail rendering. `next build`, `tsc` and
  the frontend suite (incl. `comments-api`) pass.

### feat(branch): replies to messages, replies & subtasks + subtask card byline (2026-06-12)

The branch timeline gains a full **reply system** and the subtask card gets the
author byline + footer work controls, with the existing branch visuals untouched.

- **Replies (Collaboration).** A comment can now quote another comment, another reply (chains),
  or a subtask. The quoted snapshot (`ReplyToType/Id/AuthorId/AuthorName`, preview ≤ 300 chars,
  `ReplyToDeleted`) is captured **server-side** — client preview text is never trusted. Quoted
  author identity is re-resolved live from Auth on every read; comment-target previews are
  refreshed from the live target in one batched query per page, so edits propagate. Deleting a
  target keeps the reply alive: comment deletions are detected live, subtask deletions flag
  quoting replies via the existing `SubtaskDeletedIntegrationEvent` consumer **without touching
  `UpdatedAt`** (no fake "edited" badges). The quoted author gets a dedicated `ReplyAdded`
  notification; cross-branch target ids return `404` exactly like missing ones (no oracle).
- **New gRPC contract.** `TodoService.GetSubtaskBrief(parent_task_id, subtask_id)` validates a
  subtask reply target where the task aggregate lives (INV-OWN-1) and returns the title + author
  for the snapshot; the Collaboration client fails closed (`503`) when Todo is unreachable.
- **Subtask author byline (Todo).** `GET /todos/{id}/subtasks` enriches each subtask with the
  author's live `authorName`/`authorAvatarUrl` (Auth `GetUserProfilesBatch`, one batch call,
  failure-tolerant); `POST /todos/{id}/subtasks` fills them from the creator's own JWT claims.
- **Frontend (branch-feed).** Hover **Reply** on every message; **Reply** in the subtask card
  footer; a height-animated "Replying to" chip above the composer (Esc peels it first, and no
  longer closes the modal); replies render a colour-keyed quote block (violet = message,
  amber = subtask, grey + `DELETED` when gone) that smooth-scrolls to the original with a
  `reply_flash` pulse. The subtask card footer now shows the author avatar + name on the left
  and, on the right, the **same** amber "N working" pill (hover→Leave crossfade preserved) plus
  an explicit **"Take into work"** button (white → ink hover, `Play` icon) matching the project's
  pill language. All existing rail visuals, markers and animations are unchanged.
- **Schema / ops.** Six nullable reply columns + a `(TaskId, ReplyToId)` index on
  `collaboration.comments`. Fresh installs get them via `EnsureCreated`; existing databases run
  the new idempotent `Planora.Migrator --upgrade-collaboration-replies` once.

Verified: `dotnet build` solution clean; Collaboration + Todo unit tests (170, incl. 11 new
reply tests) and the full frontend suite (405, incl. the new `comments-api` tests) pass;
`next build` compiles.

Security: reply targets validated server-side with branch-scoped lookups (no cross-task probing), snapshots never client-supplied

### fix(security): resolve all 45 CodeQL code-scanning alerts (2026-06-09)

Cleared every open code-scanning alert on the repository, plus two runtime defects and an
avatar regression surfaced while running the stack.

- **Log forging (36 × cs/log-forging).** Added `LogSanitizer` (strips CR/LF + control chars,
  length-caps) and routed all attacker-controlled values through it before logging: gateway
  request path/method/User-Agent/IP and the `X-Correlation-ID` header, the shared HTTP logging
  and global-exception middleware, CSRF middleware, the business-event logger, and the Realtime
  notifications controller.
- **PII in logs (7 × cs/exposure-of-sensitive-information).** Email addresses are no longer
  logged — `EmailService` masks the recipient and the auth handlers (password reset, email
  change, registration) correlate by user id.
- **Cleartext secret (1 × high, cs/cleartext-storage-of-sensitive-information).** Password-reset
  / verification links are no longer logged verbatim; the secret token is redacted.
- **Dockerfile (1 × DS-0026).** The one-shot `Planora.Migrator` image declares `HEALTHCHECK NONE`.
- **Runtime fixes.** `Planora.Migrator` crashed under EF Core 10 (ambiguous `AddDbContext`
  overload) and the API gateway was permanently unhealthy (Ocelot shadowed `/health/ready`);
  both fixed. `Start-Planora-Local.ps1` now injects the rotated `POSTGRES_PASSWORD` so local
  host-process startup works after credential rotation.
- **Avatar regression.** Next.js 16's image-optimizer SSRF block (private-IP upstreams) broke
  dev avatars; the optimizer is now bypassed in dev (`images.unoptimized`).

Verified: `dotnet build` clean, 800 backend tests + 401 frontend tests pass, `next build`
compiles. Code-scanning alerts close on the next CodeQL run.

Security: eliminates log forging, PII-in-logs, and cleartext reset-token logging across the stack

### fix(deps): clear transitive hono advisory + full security/performance audit (2026-06-08)

A comprehensive security, performance, and consistency audit of the whole stack. The
codebase was found to be reference-grade — no Critical/High/Medium defects — with a single
actionable dependency finding, now resolved.

- **Dependency fix.** `npm audit` flagged four moderate advisories in `hono` `<=4.12.20`
  (Set-Cookie injection, IPv6 deny-rule bypass, non-Bearer JWT scheme acceptance, mount-prefix
  mis-routing). The package enters the tree only transitively through the shadcn CLI via
  `@modelcontextprotocol/sdk` and never reaches the browser runtime bundle, so production
  exposure was nil. `npm audit fix` bumped only the pinned transitive `hono` version in
  `frontend/package-lock.json`; `package.json` and the dependency surface are unchanged. `npm
  audit` now reports zero vulnerabilities.
- **Audit coverage.** Verified across all six services: JWT validation + Redis security-stamp
  revocation, CSRF double-submit (timing-safe, scoped to Auth API per ADR-0005), gRPC
  service-key auth (timing-safe), IDOR hygiene (owner from JWT/context, id from route),
  refresh-token rotation with reuse-detection (chain invalidation + stamp rotation),
  `AsNoTracking`/`AsSplitQuery` on all reads, the composite covering index
  `ix_todo_items_user_status_deleted_created`, batched gRPC category enrichment (no N+1), all
  docker-compose ports bound to `127.0.0.1`, and frontend access-token-in-memory storage.

Security: clears all outstanding npm audit advisories (moderate); confirms no exploitable
findings across auth, gateway, gRPC, IDOR, secrets, and infrastructure exposure.

### Frontend task UX: instant updates, steadier title editing, per-user filter, marker-driven subtask work (2026-06-05)

A set of task-experience refinements on the dashboard, tasks pages, and the task-branch modal.

- **Instant task updates.** Creating a task now inserts it into the list immediately from the POST response and reconciles with a silent background refetch instead of blocking on a full reload behind a skeleton grid. The `planora:task-created` event carries the created task so the navbar quick-create appears instantly on both pages, and create/reopen refreshes no longer flash skeletons over existing cards (`fetchActiveTodos`/`fetchTodos` gained a `silent` mode).
- **Steadier title editing.** In the task-branch modal, the title heading and its inline edit field now share the exact same box model, so clicking the title to rename it no longer slides it sideways or resizes it — it fades cleanly into an editable field.
- **Per-user category filter.** The category filter on `/tasks` and `/tasks/completed` is persisted per user (`todos-cat-filter:<userId>`), so it survives a hard refresh but never leaks onto another account signed in on the same browser.
- **Marker-driven subtask work.** A subtask is now taken into work and completed through its single completion marker — there is no separate "lightning" button. First click takes it into work (per-user join), a second click completes it; while working a subtask, hovering its card reveals an exit-work control.

Performance: new tasks render instantly (optimistic insert) instead of after a blocking full-list refetch.
Security: per-user filter scoping prevents cross-account leakage of view state.

### feat(subtasks): per-user in-work with a worker count; hide all subtask system lines (2026-06-03)

**Per-user "in work" with a count.** Taking a subtask into work is no longer a global status —
it's now **per-user**, like the parent task's worker model:

- Frontend `toggleSubtaskWork` calls `joinTodo`/`leaveTodo` (not a status write); each participant
  joins/leaves independently. One person working never flips it "in work" for another.
- Every viewer sees an anonymous **"N working"** presence badge (`workerCount`); the viewer's own
  membership (`isWorking`) shows as "You're working" / "You + N working" and drives their toggle.
- Backend: the **owner-always-worker rule is relaxed for subtasks** (`TodoItem.AddWorker`), so the
  owner opts in like everyone and is counted; `JoinTodo`/`LeaveTodo` let the owner join/leave a
  subtask and **skip the "started working"/"left" activity events for subtasks** (no naming, no
  branch noise); `GetSubtasks` reports `IsWorking` from worker membership (owner included). Subtasks
  have unlimited worker capacity (`RequiredWorkers` is null). The live-merge now refreshes on
  `workerCount`/`isWorking` changes so other users' counts update without re-opening the modal.

**No stray "completed a subtask: <title>" lines.** `buildFeed` now hides **every** subtask system
comment (`added`/`completed a subtask:`) from the rail — matched or not — so legacy/renamed/orphaned
ones never reappear as standalone nodes. The folded completion reply text changed to
**"{Name} completed sub task"** (nameless fallback "Sub task completed").

Tests: +1 domain test (`AddWorker_OnSubtask_AllowsOwner`); existing worker/handler suites green
(53 in the touched sets). Frontend 393 vitest green; `tsc`/`eslint` clean; `npm run build` ok.

### feat(subtasks): anyone can take a subtask into work; all viewers see it (2026-06-03)

- **Taking a subtask into work is now global**, like completion. The frontend `toggleSubtaskWork`
  no longer requires ownership (the backend already authorised any participant to set a subtask's
  status), and the **Zap "take into work" toggle is shown to every viewer** on hover (editing and
  delete stay owner-only). So when *any* user picks up a subtask, the others see it.
- Polished the **"In progress" presence badge**: it now animates in/out (spring), uses a soft amber
  gradient pill with a pulsing dot, and is shown **to every viewer** on the card — it **never names
  who** is working (hover title: "Someone is working on this"). Derived from the subtask's live
  `status` (polled), so it appears for other users without re-opening the modal.
- Frontend only; `tsc`/`eslint` clean; 393 vitest green; `npm run build` ok.

### feat(subtasks): no creation notice, icon-less completion reply on a sub-branch (2026-06-03)

- **No "added a subtask" notification anywhere.** `CreateSubtaskCommandHandler` no longer enqueues
  the `SubtaskCreated` activity event (dropped its outbox dependency), and the frontend hides any
  legacy creation comments and renders no creation caption. The subtask card just appears.
- **Completion is an icon-less reply on the subtask's sub-branch.** The "completed a subtask" system
  comment is still posted to the parent branch but is never a standalone rail node — it renders as a
  reply hanging off the subtask via a soft "└" elbow, with **no rail icon/dot**, just
  "**{Name}** completed this · HH:MM".
- **Subtask system notifications carry no rail icons** — the only marker on the sub-branch is the
  subtask's own completion toggle, kept at the card's vertical centre.
- Polished the "reply"/branch visuals: a fork from the main rail to the toggle, a stem to the offset
  card, and a state-tinted sub-branch that continues down into the completion reply.
- Tests: `CreateSubtask` handler now asserts **no** outbox event (`Times.Never`) and the handler
  drops its `IOutboxRepository` dependency. Backend touched suites green (42); frontend 393 vitest
  green; `tsc`/`eslint` clean; `npm run build` ok.

### feat(subtasks): branch the subtask cluster off the rail (2026-06-03)

Refined the subtask cluster so it reads as a proper offshoot of the branch. All frontend
(`edit-todo-modal/branch-feed.tsx`).

- The whole cluster (creation caption, card, completion reply) is now **offset to the side**
  (`SUBTASK_OFFSET`) and joined back to the rail by short, state-tinted connectors — it clearly
  branches off like a reply, instead of sitting flush like a normal message.
- **Every subtask line keeps its own dot on the rail**, on par with other timeline events: a small
  indigo "added" dot for the creation caption, the completion toggle for the card, and a green node
  for the completion reply.
- The **completion toggle (the subtask's rail icon) is now vertically centred on the card** rather
  than pinned to the top — so tall/wrapped cards stay visually balanced.
- Dropped the now-redundant in-card list glyph (the rail toggle is the subtask's icon). The
  completion reply node is likewise centred on the rail with its note offset to the side.
- `tsc`/`eslint` clean; 393 vitest green; `npm run build` ok.

### feat(subtasks): fold lifecycle events into an integrated card cluster (2026-06-03)

Reworked how subtask system notifications appear in a task's branch so they feel native to the
thread instead of scattered rail nodes. All frontend (`edit-todo-modal/branch-feed.tsx`); the
backend events/templates are unchanged.

- **Folded the create/complete system comments into the subtask card.** `buildFeed` matches each
  `"… added a subtask: <title>"` / `"… completed a subtask: <title>"` comment to its subtask by the
  `: <title>` suffix, parses the actor name into a `SubtaskMeta`, and **hides them as standalone
  rail nodes**. The subtask now renders as one cluster:
  - a **minimalist creation caption** — "**{Name}** added a subtask · HH:MM";
  - the card (toggle = rail marker);
  - a **completion "reply"** the rail gently bends down to (curved connector → green check node →
    "**{Name}** completed this · HH:MM"). On optimistic completion a nameless "Completed" shows
    instantly, then the name fills in when the folded comment lands.
- **In-progress visible to everyone.** Taking a subtask into work shows an amber "In progress" pill
  with a pulsing dot to *all* viewers (derived from the live `status`, no name), replacing the old
  owner-centric "Working" badge.
- **Deletion still clears everything** — the folded comments are removed optimistically (suppressed
  ids) and server-side via the existing `SubtaskDeletedIntegrationEvent` cascade.
- New `SubtaskCompletionReply` component + curved SVG connector; spring enter/exit animations
  throughout. `tsc`/`eslint` clean; 393 vitest green; `npm run build` ok.

### fix(subtasks): schema-qualify the Title column widening (500 on long subtask) (2026-06-03)

The startup column-widening shipped in the 1500-char change targeted an unqualified `"TodoItems"`,
but the table lives in the **`todo` schema**. The `ALTER TABLE "TodoItems" …` threw
`42P01: relation "TodoItems" does not exist` (swallowed as a non-fatal warning), so the column
stayed `varchar(200)` and creating a subtask with a >200-char title failed with a Postgres
`22001: value too long` → HTTP 500. Fixed the statement to `ALTER TABLE todo."TodoItems" …` and the
`information_schema` guard to filter `table_schema = 'todo'`. The widening was also applied directly
to the running database, so existing local installs work without a rebuild.

### fix(tasks): keep the Quick Filter plate after creating a task (2026-06-03)

The Quick Filter plate on `/tasks` vanished after creating a task through the create panel. The
filter bar and the create panel shared one `AnimatePresence mode="wait"` swap; `handleCreate` flips
`isCreateOpen` and then immediately re-renders via `fetchActiveTodos` (`setLoading`), which
interrupted the deferred enter and left the filter collapsed at height 0. They are now two
independent `AnimatePresence` presences, so closing the create panel (on submit or via Close)
always re-reveals the filter. Frontend `tsc`/`eslint` clean; 393 vitest green; build ok.

### feat(subtasks): allow up to 1500-character subtask titles (2026-06-03)

A subtask's whole content lives in its title, so subtasks now accept **up to 1500 characters**
(regular-task titles stay ≤200). Updated every layer: `CreateSubtaskCommandValidator` (200→1500),
`UpdateTodoCommandValidator` (200→1500, since subtask renames share `PUT /todos/{id}`), the EF
`TodoItems.Title` column (`varchar(200)`→`varchar(1500)`), and the frontend `SUBTASK_MAX`
(200→1500). The inline subtask editor became an auto-growing **textarea** so long titles are
comfortable to edit; regular `CreateTodo` titles remain capped at 200.

- **DB reconciliation:** the Todo service runs an idempotent, metadata-only `ALTER TABLE
  "TodoItems" ALTER COLUMN "Title" TYPE varchar(1500)` at startup (guarded by an `information_schema`
  check) so existing migration-built databases get the wider column without a committed migration;
  fresh installs get 1500 straight from the EF model.
- Tests: EF model-config (1500), Todo validator (subtask 1500 accept / 1501 reject; update path
  1500), and the error-handling integration update-title case (now 1501) — backend touched suites
  green. Frontend 393 vitest green; `tsc`/`eslint` clean; `npm run build` ok.

### feat(branch): drop modal footer, wrap subtask titles, empty "+" when done (2026-06-03)

- **Removed the Task Branch modal footer** — the "Changes save automatically / All changes saved"
  autosave-status panel, the `View only` label and the `Done` button are gone. Editing still
  autosaves (the `useAutosave` hooks are untouched); the modal closes via the header **✕**, the
  backdrop, or `Escape`. Dropped the now-unused `AutosaveIndicator` wiring from the modal.
- **Long subtask titles now wrap** instead of truncating with an ellipsis. The subtask card is
  flexible-height (`align-items: flex-start` + `overflow-wrap`), so a long step grows the card
  downward to fit the branch width and the `layout` spring animates the height change.
- **The compose "+" menu is empty on a completed task** — description, subtask, and the
  take-into-work / complete actions are all hidden once the task is done, and the menu doesn't open
  (no empty popover).
- Tests/build: updated the two `EditTodoModal` footer assertions (no more "Changes save
  automatically" / "View only" text); 393 vitest green; `tsc`/`eslint` clean; `npm run build` ok.

### feat(subtasks): task-like cards, delete cascade, composer auto-close (2026-06-03)

Follow-up polish on the inline subtask cards.

- **Composer auto-closes** after a subtask is created — submitting returns the compose box to
  plain-message mode instead of staying in subtask mode.
- **Delete affordance now matches a regular task card** — the inline trash icon is replaced by the
  same **slide-from-right red panel** (clip-path reveal + spring trash icon) used on task cards.
- **Taller, more task-like card** — bigger glyph, roomier padding, and a `Subtask · HH:MM` meta line
  under the title so a step reads like a compact task rather than a checklist row.
- **Deleting a subtask now also removes its branch announcements.** A subtask owns no branch, so
  TodoApi emits the new `SubtaskDeletedIntegrationEvent(parentTaskId, subtaskId, actor, title)`
  (instead of `TaskDeletedIntegrationEvent`, which would wipe a whole branch). Collaboration's new
  `SubtaskDeletedEventConsumer` → `ICommentRepository.SoftDeleteSubtaskActivityAsync` soft-deletes
  the parent-branch system comments ending with `added a subtask: {title}` / `completed a subtask:
  {title}`. The client removes them optimistically and suppresses their ids so polling can't
  re-add them before the async cascade lands.
- **Statistics (already in place, reconfirmed):** an incomplete subtask never counts in the active
  task counter (`parentTodoId` filtered out), a completed subtask **does** count toward the weekly
  completed stat (`includeSubtasks=true`), and subtasks never appear on `/tasks/completed` (the
  list endpoints keep the default `ParentTodoId == null` filter).
- Tests: +1 Collaboration consumer case (subtask-delete targets the parent branch + title, never a
  whole-branch wipe) and +1 Todo handler case (subtask delete enqueues `SubtaskDeletedIntegrationEvent`
  for the parent) → 42 in the touched suites green. `tsc`/`eslint` clean; changed .NET libraries build clean.

### refactor(subtasks): inline branch cards, no panel, no priority (2026-06-02)

Reworked the subtask UX so a subtask is **a regular branch event**, authored just like the task
description — not a separate panel.

- **Removed** the standalone Subtasks panel (`edit-todo-modal/subtasks-section.tsx` and its test)
  that sat below the comments with its own header, progress bar and "Add" button.
- **Authoring mirrors the description flow.** A new "Subtask" entry in the compose "+" menu switches
  the **same input field** into subtask mode; plain `Enter` adds the step and the field stays in
  subtask mode for quick successive entry. No separate composer.
- **Inline rendering.** Each subtask now renders as a **simplified task card on the activity rail**
  (`branch-feed.tsx` → `SubtaskCard`), interleaved chronologically and anchored **directly after its
  "added a subtask" system event** (matched by the `: <title>` suffix) — never pinned to the top. The
  completion toggle doubles as the rail marker, sitting exactly on the timeline line.
- **No priority.** The priority picker/dot is gone from subtask create and edit; only the title is
  authored/edited. The entity column still defaults server-side but is never surfaced.
- Live polling/merge now refreshes subtasks alongside comments (id-keyed, optimism-preserving), so
  another participant's add/complete/edit appears without re-opening the modal. Per-row complete
  (everyone) / inline title edit + take-into-work + delete (owner) retained, with satisfying
  spring-based toggle, enter and exit animations.
- Tests/build: removed the obsolete `SubtasksSection` component test; `subtasks-api` tests green;
  `tsc` + `eslint` clean; `npm run build` succeeds.

### feat(subtasks): branch system messages on create/complete + non-bold rendering (2026-06-02)

- Creating or completing a subtask now posts a **system message to the parent task's branch**
  ("X added a subtask: …" / "X completed a subtask: …"). Reuses `TaskActivityIntegrationEvent`
  with new `SubtaskCreated`/`SubtaskCompleted` types and an optional `Detail` (the subtask title);
  the Collaboration `TaskActivityEventConsumer` formats the sentence on the parent's timeline.
  `CreateSubtaskCommandHandler` and both completion paths in `UpdateTodoCommandHandler` (owner and
  non-owner global completion) enqueue the event via the outbox.
- Subtasks (title only, no description) now render **non-bold** in the branch, so a step reads as a
  plain entry, lighter than the bold Author's Note.
- Tests: +2 backend consumer cases (subtask sentence incl. title, posted to the parent id) and
  outbox-emission assertions on create/complete → backend suite 155 green; frontend 400 green.

### feat — subtasks: tree-structured child tasks inside a task's branch (2026-06-02)

Tasks can now be broken into **subtasks** — child `TodoItem`s (self-referencing `ParentTodoId`)
that live **only** in the parent task's branch and never appear on any list/page.

- **Todo backend.** `TodoItem.ParentTodoId` + `CreateSubtask` (inherits the parent's category,
  public flag and shared audience; own priority; no due/expected date; no nesting) and
  `SyncInheritedFromParent`. EF self-FK (NoAction) + index + migration `AddSubtaskParentTodoId`.
  `CreateSubtaskCommand` and `GetSubtasksQuery` (owner-create; owner/friend list with the
  `GetTodoById` visibility predicate). Endpoints `POST`/`GET /todos/api/v1/todos/{id}/subtasks`.
  Completion is **global** — anyone who can see the parent may complete/reopen a subtask and it
  applies for everyone (entity status, not per-viewer); editing a subtask's title/priority is
  **owner-only**. `UpdateTodo` rejects editing a subtask's inherited fields and **propagates** a
  parent's category/visibility/sharing to its children;
  `DeleteTodo` soft-deletes the whole subtree. List queries exclude subtasks; `GetUserTodos`
  gains `includeSubtasks` so **completed subtasks still count toward the weekly dashboard stat**.
- **Frontend.** New "Subtask" entry in the branch "+" menu; `edit-todo-modal/subtasks-section.tsx`
  renders an animated checklist (progress bar, smooth add/remove). Anyone with access can complete;
  the owner can inline-edit title + priority (double-click or pencil), take into work, and delete. `fetchSubtasks`/`createSubtask`/`updateSubtask`/
  `deleteSubtask` API helpers; `Todo.parentTodoId`. Dashboard counts completed subtasks weekly while
  excluding them from the active counter and the grid.
- **Tests/docs.** 10 backend handler/security tests (inheritance, foreign-parent + nesting rejection,
  owner-only edit guard, non-owner global completion, parent→child propagation, cascade delete,
  access control) — Todo suite 121 green; 11 frontend tests (API helpers + `SubtasksSection`) —
  suite 400 green. IDOR coverage doc + features doc updated. Backend builds clean (.NET 10);
  `tsc`/`eslint` clean; frontend branch coverage ≥85%.

### feat(frontend) — quick-save (autosave) for the task-branch and category edit modals (2026-06-02)

Removed the manual **Save/Cancel** buttons from the editing modals: every committed change now
persists automatically, as soon as it is applied.

- **New `useAutosave` hook** (`frontend/src/hooks/use-autosave.ts`) — a debounced, single-flight
  autosave engine: it coalesces bursts (typing, color-picker drags) into one write, never persists a
  value equal to the last-saved baseline, runs at most one request at a time (re-firing if the value
  changed mid-flight so the final state always lands), exposes `idle/saving/saved/error` status, and
  `flush()`es any pending change on explicit close and on unmount so nothing is lost. A `validate`
  guard blocks invalid saves (e.g. an empty name/title) and `reset()` re-anchors the baseline when the
  edited entity changes.
- **New `AutosaveIndicator`** (`frontend/src/components/ui/autosave-indicator.tsx`) — a quiet
  `role="status"` `aria-live="polite"` confirmation (`Saving… / All changes saved / Couldn’t save`)
  that replaces the Save button as the only signal a change reached the server.
- **Task Branch edit modal** (`edit-todo-modal/modal.tsx`) — title, priority, due date, category, and
  visibility/sharing autosave. Owners persist the full task payload; a shared viewer autosaves only
  their private category preference. The description ("Author's Note") keeps its own editor and is
  excluded from the autosave equality check to avoid a duplicate write. The footer now shows the
  indicator (or `View only`) plus a `Done` close button. `tasks/page.tsx` `handleUpdate` /
  `handleSaveViewerPreference` no longer close the modal or toast per save, update the list optimistically,
  and re-throw on failure so the indicator can show the error state and retry.
- **Category edit modal** (`categories/page.tsx`) — name, description, color, and icon autosave with an
  optimistic grid update; an empty name shows an inline hint and is never persisted. **Creating** a
  category intentionally keeps a single explicit `Create category` button (nothing exists to autosave
  yet), with no Cancel button.
- **Tests** — added `frontend/src/test/hooks/use-autosave.test.tsx` (12 cases: debounce, baseline,
  status, revert, validation, enable/disable, error, flush, reset, single-flight, unmount flush) and
  `frontend/src/test/components/autosave-indicator.test.tsx`; rewrote the four `EditTodoModal` tests for
  autosave. Full suite: **389 green**, `tsc --noEmit` and `eslint .` clean.

### fix(ci) — green markdownlint + restore branch-coverage threshold (2026-06-02)

- Converted every remaining `*`-style list bullet in `CHANGELOG.md` to `-` (272 MD004 violations).
  The markdownlint CI job lints all root `*.md`, so the historical asterisk bullets were failing it;
  the whole tree now lints with **0 errors**.
- Added `frontend/src/test/components/quick-filter-bar.test.tsx` covering the new `QuickFilterBar`
  (idle vs active states, single/plural summary, the +N chip overflow, the icon/colour-fallback chip
  branches, and the open/clear callbacks). The component had shipped without tests and dragged global
  **branch coverage to 84.75%**, below the 85% gate; it is now **85.64%** and the suite is 374 green.

### build — drop redundant framework packages (NU1510), clean `-warnaserror` build (2026-06-01)

Removed three `PackageReference`s that the .NET 10 SDK flags as redundant via **NU1510** (they are
already provided by the shared framework / transitively): `Microsoft.Extensions.Caching.Abstractions`
(BuildingBlocks.Infrastructure), `Microsoft.Extensions.Logging.Abstractions` (BuildingBlocks.Application,
which already has a `Microsoft.AspNetCore.App` framework reference), and
`Microsoft.Extensions.Diagnostics.HealthChecks` (Planora.ApiGateway). The solution now builds with
**0 warnings / 0 errors** even under a strict restore + `dotnet build -warnaserror`, not only under the
CI sequence (which restores separately). The CS0105 duplicate-using and the Collaboration
`AddPlanoraSwaggerGen`/`UsePlanoraSwagger` errors from older build logs were already resolved in the
current `net10.0` code.

### docs — comprehensive, marketing-grade README overhaul (2026-06-01)

Rewrote `README.md` into a richer, more polished landing page that reads for both engineers and a
product audience: a centered hero, a "Why Planora" benefits section, a feature tour, and an explicit
**tech-stack table that links every major dependency** (NuGet/npm) with its pinned version (sourced
from `Directory.Packages.props` and `frontend/package.json`). Expanded the configuration reference
into Required + Common-optional tables grounded in `.env.example`, corrected the Auth service port to
`5030` (gRPC `5031`), and added the full documentation index. Allowed the centered HTML hero in the
markdownlint config (`MD041: false`); the README passes markdownlint with zero errors.

### fix(frontend) — modal stays open on leave (dashboard), branch text wraps, greyscale event icons (2026-06-01)

- **Leaving work no longer closes the branch modal from the dashboard.** `dashboard/page.tsx`
  `handleLeave` called `setEditingTodo(null)`, which closed the modal whenever the user stopped the
  in-progress status from there. It now updates the open todo in place (status/`isWorking`) without
  closing — matching the header-pill and "+"-menu paths and the active-feed behaviour.
- **Long unbreakable text wraps instead of scrolling sideways.** Added `overflow-wrap: anywhere` /
  `word-break: break-word` to the message body, the Author's Note, and system-event text, so a giant
  word or URL with no spaces wraps onto the next line rather than producing a horizontal scrollbar.
- **System-event rail markers are now greyscale and simpler.** Replaced the coloured per-event icons
  with a single calm grey marker and simpler glyphs (`getSystemEventIcon`): created = Plus, started =
  Play, left = LogOut, completed = Check, other = Circle.

### feat(frontend) — redesigned, unbroken branch activity rail with event-typed markers (2026-06-01)

The task-branch timeline rail is now a single continuous gradient line that lives in a content-height
wrapper, so it spans the whole feed and no longer breaks/stops once there are enough messages to
scroll (the old line was anchored to the scroll viewport via `top/bottom`). Every marker is now
mathematically centred on the rail (shared `RAIL_GUTTER`/`RAIL_CENTER` geometry) instead of sitting
slightly off to the side. System-event markers are no longer a generic grey dot: `getSystemEventMeta`
maps each event to a meaningful icon + colour — created (Sparkles/violet), started working
(Zap/indigo), left (LogOut/red), completed (CheckCircle2/emerald) — rendered in a tinted ring centred
on the line. The previous `getSystemEventColor` (which only matched Russian phrases and so always fell
back to grey for the actual English event sentences) was removed.

Docs: reviewed the last 20 commits and reconciled the documentation — updated the `docs/features.md`
branch/Frontend-Behavior section to describe the new rail + typed markers; verified the Outbox/Inbox,
signal-dispatch, LAN-sharing, and launcher docs already match the code.

### docs — accurate launcher help + documentation refresh (2026-06-01)

Rewrote the `Start-Planora-Local.ps1` comment-based help (`.SYNOPSIS`/`.DESCRIPTION`/`.PARAMETER`/
`.EXAMPLE`/`.NOTES`) and the `-Help` usage so they fully and accurately describe the current
behaviour: the 10-step startup pipeline, every flag (including `-Lan`), the default ports/URLs, the
per-service schema bootstrap (the launcher runs **no** separate migration step), secret handling, and
logs/lifecycle. Corrected the README local-dev section (it previously claimed the launcher "applies
schemas through the migrator", which it does not) and added a flag table + port list. Updated
`docs/OPERATIONS.md`, `docs/codebase-map.md`, and the `docs/configuration.md` LAN section to reflect
that LAN sharing is now automatic via `-Lan` + the dev CORS/CSP allowances + runtime `getApiBaseUrl()`
(only email-link `Frontend__BaseUrl` still needs the LAN IP).

### feat — one-command LAN sharing over Wi-Fi (VPN-safe) (2026-06-01)

Added `-Lan` to `Start-Planora-Local.ps1` so a teammate on the same Wi-Fi can open the running app.
The launcher resolves the host's physical LAN IPv4 via `Get-NetAdapter -Physical` (which excludes VPN
virtual adapters, so a split-tunnel VPN's tunnel address is never handed out), opens a Windows Firewall
inbound rule for ports 3000 + 5132 scoped to `Profile Any` + `RemoteAddress LocalSubnet` (self-elevating
once if needed), and prints the shareable `http://<lan-ip>:3000` URL plus VPN guidance. The frontend
already binds `0.0.0.0` and `getApiBaseUrl()` auto-targets the gateway on whatever host the page was
opened from, so peers need zero configuration.

To make this work end-to-end in development without per-IP wiring: the API gateway's dev CORS policy now
accepts loopback **and** RFC1918 private-LAN origins (via a bounded `SetIsOriginAllowed` predicate — dev
policy only, production stays an explicit allow-list), and the frontend's dev CSP `connect-src` now
allows `http:/https:/ws:/wss:` (mirroring the existing dev `img-src`), so a browser served from a LAN IP
can reach `http://<same-host>:5132`. Production CSP/CORS are unchanged.

### fix(frontend) — leaving work keeps the branch modal open + faster status-comment catch (2026-06-01)

The header pill's "Leave" action called `onClose()`, so stopping work closed the whole branch modal.
Removed it — leaving (by the pill or the "+" menu) now keeps the modal open, and the "left the task"
system comment appears in-place. Also tightened the post-action catch-up merge schedule
(250 ms → 5.6 s, denser early) so the status system-comment surfaces almost immediately once the
signal-driven outbox dispatch has published it.

> Note: the near-instant dispatch requires the **Todo service to be running the rebuilt binary**. A
> still-running pre-change Todo API keeps the old 5 s poll cadence until restarted.

### perf/feat — instant outbox dispatch, unified Quick Filter bar, non-owner date popover (2026-06-01)

**perf(outbox): task-lifecycle system comments now appear near-instantly instead of after ~20 s.**
The `OutboxProcessor` only polled every 5 s, so a "started working / left / completed" event could wait
out a poll tick on the producer *and* be missed by the branch's early catch-up refetches — feeling like
a 20 s delay. Added signal-driven dispatch: a new `OutboxSignal` (in-process singleton) plus
`OutboxNotifyInterceptor` (an EF `SaveChangesInterceptor` on `TodoDbContext`) pulse the processor the
moment a transaction that inserted an outbox row commits, so it publishes in milliseconds; the 5 s poll
stays only as a safety net, and a full batch is drained in a tight loop. Consumption is already
push-based (RabbitMQ), so the Collaboration system comment now lands in the branch in well under a
second. The signal is optional — services that do not register it fall back to pure polling unchanged.

**feat(frontend): the applied-filter summary now lives inside the Quick Filter bar (no layout shift).**
On /tasks and /tasks/completed the active-filter info was a separate block that pushed the page around.
Extracted a shared `QuickFilterBar` component: when a filter is applied, the category chips + count +
clear button crossfade into a fixed-height subtitle row *inside* the same plate, so toggling a filter
never grows or jolts the block. Removed the duplicated inline plates and the standalone "Filter Active"
chip / "F" hint blocks from both pages.

**feat(frontend): non-owner date popover hides the quick-pick row.** A viewer who is not the task owner
opens the date token read-only; the Today/Tomorrow/+3 days/Next week shortcuts are now omitted entirely
rather than shown disabled, leaving just the read-only calendar.

### fix — branch comment edit/delete 409, live branch updates, open-at-bottom, completed-page filter plate (2026-06-01)

**fix(collaboration): comment edit/delete always failed with a spurious concurrency conflict.**
`CommentRepository` overrode the base `GetByIdAsync` purely to add `AsNoTracking()`. The `Comment`
aggregate uses PostgreSQL's `xmin` as an optimistic-concurrency token (a shadow property captured only
on a *tracked* read), so the no-tracking load dropped it and the subsequent UPDATE/soft-delete issued
`WHERE xmin = 0`, matched zero rows, and threw `DbUpdateConcurrencyException` → 409 "The record has been
modified by another user." Removed the override so mutations inherit the tracking base. The author-only
edit rule (`Comment.UpdateContent`) and the frontend gating the edit button on `isOwn` were already
correct; this only fixes the false conflict.

**feat(frontend): the task branch now updates live without re-opening the modal.** With no realtime
socket in the app, `BranchFeed` polls the newest page every 5 s (paused while editing) and merges by
comment id, so other participants' messages/edits and the asynchronously-materialised status
system-comments appear on their own. Taking a task into work / leaving / completing additionally
schedules short catch-up merges (≈0.6 / 1.5 / 3 s) so the status event shows within a second or two
even though it is produced via Outbox→Inbox after the action returns.

**feat(frontend): the branch opens at the newest message.** The rail pins to the bottom on first load
and after take/leave/complete; "load earlier" and description edits preserve scroll position.

**feat(frontend): /tasks/completed gets the same Quick Filter plate as /tasks.** The active-filter chip
was rendered inside the completed-archive hero/stats card; it is now a standalone row and the page shows
the identical "Quick Filter" plate (SlidersHorizontal + "F to filter" + Open Menu button) below the
header, matching /tasks exactly.

### feat(frontend) — sticky Author's Note + task actions in branch compose menu (2026-06-01)

The Author's Note (task description) is now part of the scrollable branch rail instead of living
outside it. It scrolls away naturally; once it leaves view a condensed frosted-glass bar appears at
the top of the feed with the author's avatar, the truncated first line, and a gently-bouncing chevron.
Clicking the bar smooth-scrolls back to the full card and fires a violet attention-pulse animation so
the note is effortless to find. The bar enters/exits with a spring via Framer Motion `AnimatePresence`.

The compose "+" menu now surfaces two task-action items (available to all participants, not just the
owner): **Take into work** (→ Leave task when already in progress, toggle) and **Complete task** (→
Reopen when already completed). Both mirror the existing join/leave/complete flow precisely — no new
API or logic — and emit the same system comments and toasts the cards do. The "Description" attachment
item is now hidden for non-owners (only the author can set a task description). An optimistic
`workOverride` flag in the modal makes the in-progress pill in the header flip instantly on "Take into
work" / "Leave" before the parent refetch propagates back.

### fix(frontend) — lock owner-only fields for viewers + fixed-size branch modal (2026-06-01)

Two issues in the branch/edit modal. (1) When a non-owner opened a public task's branch modal, the
priority, due-date and visibility tokens were fully editable — the gate keyed off
`canManageViewerCategory`, which is `true` for shared tasks because a viewer may set their *own*
category, so it leaked write access to fields that belong to the author. These three tokens are now
rendered muted for non-owners and open a read-only (greyed, non-interactive) preview on click, while the
category token stays editable for viewers as intended; the title was already owner-gated. (2) The modal
resized to its content — short for an empty branch, tall for a full one. It is now a fixed size (90vh,
capped at 880px) with the timeline flex-filling and scrolling internally, so it is always the same
maximum size regardless of how much the branch contains.

### feat(frontend) — category filter on the Completed Tasks page (2026-06-01)

The `/tasks/completed` page now has the same category filter as `/tasks`: the "F" hotkey toggles the
category filter modal, an active-filter chip shows the selected categories with a one-click clear, and
the hint kbd appears until first use. The selection is persisted in the same shared store as the active
page, so the filter is consistent across both. Filtering is applied client-side to the loaded archive
page (matching how the active feed filters).

### fix(a11y) — associate auth form labels + name the password-visibility toggles (2026-06-01)

Audit follow-up. The auth forms (login, register, forgot-password, reset-password, verify-email)
rendered each `<label>` as a sibling of its input with no `htmlFor`/wrapping, so screen readers did
not announce the field name on focus. Each field is now programmatically labelled — the reusable
register `InputField` wraps its control in the `<label>`, and the inline forms use `htmlFor` + matching
`id`. The icon-only show/hide-password buttons gained an `aria-label` ("Show/Hide password") so they
have an accessible name. Verified: frontend lint, type-check, 370 tests, and the production build pass.

### fix — idempotent event consumers + read-query tracking (audit follow-ups) (2026-06-01)

Two findings from the repository-wide audit.

- **Consumer idempotency (INV-COMM-4) was claimed but not implemented.** `RabbitMqEventBus`
  delivers at-least-once (nack + requeue on failure), but no consumer deduped — the
  `IdempotentMessageHandler`/Inbox machinery was dead code, so a redelivered or restart-replayed
  event produced duplicate system comments (Collaboration) / notifications. The event bus now
  dedups centrally on the stable `@event.Id` via an `IInboxRepository`: it skips a handler when the
  event id is already recorded and records it after success. The check is **graceful and defensive**
  — a service that registers no inbox (or an inbox error) falls back to processing exactly as before,
  never worse. Added an `InboxMessages` table + repository to Collaboration (keyed on the event id);
  Realtime is a follow-up. Verified live: the inbox records the processed `TaskCreatedIntegrationEvent`
  and exactly one "created the task" system comment is produced.
- **`AsNoTracking` on CategoryApi read queries.** The shared `BaseRepository` already applies
  `AsNoTracking` to its reads, but the custom `CategoryRepository` did not. Added it to the
  read-only methods (list/get/paged) while keeping change-tracking on `GetByIdAsync` (load-then-update
  path) and `FindAsync` (also used for fetch-then-RemoveRange).

Note: the Collaboration `InboxMessages` table is created by `EnsureCreated` on a fresh database
(the Collaboration bootstrap convention); existing dev databases should be recreated to pick it up.

### fix(security) — stop CategoryApi leaking raw exception messages to clients (2026-06-01)

The four CategoryApi handlers (Create/Update/Delete/GetUserCategories) caught all exceptions and
returned `ex.Message` in the failure `Result`, surfacing internal/DB detail (e.g. "database
unavailable") to API consumers. They now log the full exception and return a safe, generic message.
Found during the repository-wide audit. (Other services already let domain exceptions bubble to the
sanitising global exception middleware.)

Security: removes an information-disclosure vector (internal error detail in API responses).

### refactor — task description is a single source of truth; live author identity (2026-06-01)

Removed a cross-service data-duplication class of bug. The task description was stored twice — as
`TodoItem.Description` (shown on the card) **and** as a "genesis" comment in the Collaboration DB
(shown in the branch). They synced only at creation (via an async event), so: tasks created before
the Collaboration service had an empty branch; new tasks' descriptions appeared only after the
outbox cycle; and edits via the two paths could diverge.

**P1 — description = single source of truth (Todo).** Collaboration no longer stores a genesis
comment. `TodoService.CheckTaskCommentAccess` now also returns the live `description` +
`taskCreatedAt`, and `GetCommentsQueryHandler` **synthesises** the pinned "Author's Note" from it on
read (page 1 only; `id` = task id, author = task owner). Result: the description shows instantly,
always matches the card, and is present for old tasks. The frontend edits it on the task
(`PUT /todos`) via a new `onSaveDescription` path; the `POST .../genesis` endpoint, the
`AddGenesisComment` command/handler/validator, and `Comment.CreateGenesis`/`UpdateGenesisContent`
were removed. Legacy stored genesis rows are excluded by the read query.

**P2 — author identity resolved live.** `Comment.AuthorName` was a stored copy of the Auth-owned
name that went stale after a rename (while the avatar beside it was already live). Added
`AuthService.GetUserProfilesBatch` (name + avatar); Collaboration now resolves comment + genesis
author identity live (60 s cache), with the stored name kept only as an offline fallback.

Verified end-to-end on a live local stack: a task created with a description returns the Author's
Note on an immediate (0 s) fetch with the author name resolved live, and editing the description on
the task is reflected in the branch. Backend builds under `-warnaserror`; all backend + frontend
tests pass on net10.0.

### fix — task timeline appears promptly + navbar avatar alignment (2026-05-31)

Two user-reported bugs.

- **"No messages yet" on a task that has a description.** A newly created task's
  Collaboration timeline is materialised asynchronously: TodoApi publishes
  `TaskCreatedIntegrationEvent` through its outbox, and Collaboration's consumer writes the
  "created the task" system comment and the genesis (description) comment. The shared
  `OutboxProcessor` (and Messaging's `OutboxProcessorJob`) polled every **30 s**, so opening
  the task within that window showed an empty timeline even though the description existed.
  Verified end-to-end: the comments are created correctly, just late. Cut the poll cadence to
  **5 s** (the query is indexed and `Take(20)`-bounded), so the timeline — and message delivery —
  becomes near-live. Reproduced and confirmed: ~11 s after creating a task the endpoint now
  returns both the system and genesis comments (`totalCount: 2`).
- **Navbar avatar sat slightly too high.** The avatar's wrapper was a block container whose
  child `<button>` defaulted to `inline-block`, so it aligned to the text baseline (leaving
  line-descender space below) and rode a few px above the flex-centred logo/tabs. Made the
  wrapper `flex items-center` so the button is vertically centred like its siblings.

### build — migrate the backend from .NET 9 to .NET 10 (LTS) (2026-05-31)

Moved the entire backend to **.NET 10** (10.0.8 runtime), applying the Dependabot
`dotnet/sdk` and `dotnet/aspnet` 9→10 image bumps as a coherent framework migration
rather than a tag-only change (a net9 app cannot run on the `aspnet:10.0` runtime).

- **Target framework** — `Directory.Build.props` and all 32 `.csproj` now target `net10.0`.
- **Packages** — every runtime-aligned `Microsoft.*` package (EF Core, ASP.NET Core,
  Extensions.*, Diagnostics.HealthChecks.*, Mvc.Testing) moved 9.0.15 → 10.0.8, and
  `Npgsql.EntityFrameworkCore.PostgreSQL` 9.0.4 → 10.0.2.
- **Framework-provided packages** — dropped the explicit `System.Text.Json` /
  `System.Text.Encodings.Web` references (now supplied by the shared framework; the old
  10.0.7 pin was also a downgrade from the framework's 10.0.8). Removed the unused
  `Microsoft.AspNetCore.OpenApi` reference from all six service APIs — the project uses
  Swashbuckle, and that package pulled Microsoft.OpenApi v2, which broke Swashbuckle 6.9.0
  (CS7069). `NU1510` (package pruning advisory) is kept as a non-blocking warning.
- **API deprecations fixed** — `ForwardedHeadersOptions.KnownNetworks` →
  `KnownIPNetworks` (gateway, ASPDEPR005); `Rfc2898DeriveBytes` constructors →
  the static `Rfc2898DeriveBytes.Pbkdf2` (Auth `PasswordHasher`, SYSLIB0060). The
  password hash is **byte-identical** (same salt, 100k iterations, SHA-512, UTF-8), so
  existing stored hashes keep verifying.
- **Images & CI** — all 7 service Dockerfiles and the Migrator runtime image bumped to
  the `10.0` tags; `actions/setup-dotnet` pinned to `10.0.x` across every workflow.
- **SDK resolution** — added `global.json` (`sdk` 10.0.100, `rollForward: latestMajor`)
  so a machine without the .NET 10 SDK gets a clear "install 10.x" error instead of a
  cryptic `NU1202`. `Start-Planora-Local.ps1` now resolves a .NET 10 SDK automatically
  (system → side-by-side `%USERPROFILE%\.dotnet` → one-time local auto-install) and puts
  it on PATH for the build and the service processes, so the launcher works even when the
  machine default `dotnet` is still .NET 9.

Builds clean under `-warnaserror` and all 791 backend tests pass on net10.0. A full local
health-check (`Start-Planora-Local.ps1 -ExitAfterHealthCheck`) reports all services
Healthy on .NET 10.

Security: no change to the password hashing parameters or output; the migration only
swaps the obsolete API for its supported static equivalent.

### feat — extract task comment timeline into the Collaboration microservice (2026-05-29)

The task comment timeline — user, genesis, and system comments — moved out of TodoApi
into a new **Collaboration** service (`Services/CollaborationApi`, database `planora_collaboration`,
gateway prefix `/collaboration/api/v1/comments`). The new service follows the exact platform
template: clean architecture, BuildingBlocks wiring, Serilog + OpenTelemetry, the shared global
exception middleware, JWT + security-stamp validation, rate limiting, response compression, health
endpoints, the Outbox pattern, and a non-root Dockerfile.

**Responsibility split.**

- TodoApi no longer contains any comment code. It now publishes task-lifecycle integration events
  through its own outbox — `TaskCreatedIntegrationEvent`, `TaskActivityIntegrationEvent`
  (completed/started/left), `TaskDeletedIntegrationEvent` — and exposes `TodoService.CheckTaskCommentAccess`
  over gRPC. The EF migration `RemoveCommentsAddOutbox` drops `todo_item_comments` and adds `todo.OutboxMessages`.
- Collaboration owns `collaboration.comments`. It authorises every read/write via the Todo gRPC
  access check (owner / shared / public + friendship — never reading Todo's DB, INV-OWN-1),
  materialises system/genesis comments from the Todo events through idempotent Inbox consumers,
  and fans out a `NotificationEvent` per participant on each new comment (Outbox → RabbitMQ →
  Realtime/SignalR).

**Errors & validation.** gRPC faults from the Todo access check surface as HTTP 503 via a
`DomainException` (`ExternalServiceUnavailableException`); FluentValidation validators reject
malformed input as 400 through the shared `ValidationBehavior`.

**Data migration.** `Planora.Migrator --backfill-collaboration` idempotently copies
`todo.todo_item_comments` → `collaboration.comments`; run it before applying `RemoveCommentsAddOutbox`.

**Frontend.** Comment API calls repoint to `/collaboration/api/v1/comments/*`; the `CommentDto` JSON
shape is unchanged so the timeline UI is untouched.

**Tests.** Added Collaboration domain, handler (access matrix + notification fan-out), and
integration-event consumer (replay-safe materialisation, cascade/user-deletion) suites, plus
`WorkerLifecycleEventTests` pinning the new event-based worker lifecycle in TodoApi.

**Docs.** Updated `architecture.md`, `database.md`, `API.md`, `codebase-map.md`, `features.md`,
`testing.md`, `security-idor-coverage.md`, `overview.md`, `index.md`, `glossary.md`, and `INVARIANTS.md`.

### fix — genesis comment edits up to 5000 chars (Collaboration) (2026-05-31)

`UpdateCommentCommandValidator` capped every comment edit at 2000 characters, but a
genesis comment (the task description) is allowed up to 5000 — both on create
(`AddGenesisCommentCommandValidator`) and in the domain (`Comment.UpdateGenesisContent`).
The blanket validator ceiling ran in the `ValidationBehavior` pipeline before the handler,
so editing a description to 2001-5000 characters was wrongly rejected with a 400, contradicting
the domain, `features.md`, and the documented PUT behavior in `API.md`.

The validator cannot distinguish a genesis comment from a regular one (it sees only the ids and
content), so it now enforces just the upper bound (5000); the domain applies the exact per-kind
limit — 2000 for a regular comment via `Comment.UpdateContent`, 5000 for genesis via
`UpdateGenesisContent` — and a violation surfaces as a 400 (`ErrorCategory.Validation`). Added
`UpdateCommentCommandValidatorTests` pinning the boundaries (accepts 3000 and 5000, rejects empty
and 5001, requires both ids).

### fix — green CI/security after the Collaboration split, and a fuller local launcher (2026-05-31)

Repaired every red gate left by the Collaboration extraction and brought the local launcher
up to date with the new topology.

- **CI build** — `TodoGrpcServiceTests` now constructs `TodoGrpcService` with its new
  `ITodoRepository` + `IFriendshipService` dependencies (CS7036), and `WorkerLifecycleEventTests`
  uses `Assert.Contains` instead of `Assert.True(.Any())` (xUnit2012 under `-warnaserror`).
- **Docs lint** — fixed an MD004 false-positive in `database.md` where a wrapped bullet began with
  a `+` that markdownlint read as a list marker.
- **Security scan** — added `--no-install-recommends` to the Collaboration Dockerfile `apt-get
  install`, clearing the Trivy IaC HIGH; the CodeQL C# job recovers automatically once the build
  compiles.
- **Launcher** — `Start-Planora-Local.ps1` now starts `collaboration-api` (port 5060, gRPC client of
  Auth 5031 / Todo 5101), derives all stop/cleanup port lists and the shutdown order from a single
  `$ServiceDefs` source of truth (no more hand-maintained duplicates), and gains `-Stop` (tear down
  everything the launcher started, infra/data untouched) and `-Help` (print usage and exit).

**Docs.** Rewrote `README.md` — corrected the license (it is the **Planora Source-Available
License (Study-Only)**, not MIT), fixed the React version (18, not 19), added the per-service local
port map, and slimmed the styling. Documented the launcher's `-Stop`/`-Help` flags and the
Collaboration schema bootstrap in `getting-started.md`.

### perf — frontend render optimization: memoized cards, lighter motion, windowed feed (2026-05-29)

The app felt slow and janky because every task list re-rendered all of its
(very heavy) cards on any state change, several decorative animations ran on an
infinite loop, and `/tasks` mounted the entire task list at once.

- **Memoized `TodoCard`** — `frontend/src/components/todos/todo-card.tsx` now
  exports a `React.memo` wrapper comparing on `todo` identity + `variant`. A card
  only re-renders when its own todo object changes, so completing one task no
  longer re-renders the whole grid. Function props are excluded from the compare
  intentionally (see below).
- **Stable, ref-backed handlers** — dashboard, `/tasks`, and `/tasks/completed`
  read their live lists through refs (`todosRef`, `statsTodosRef`,
  `completedPreviewRef`) inside the card handlers, so a memoized card holding an
  older callback closure still acts on current data. This is what makes ignoring
  callback identity in the memo safe.
- **Trimmed always-on animations** — removed `repeat: Infinity` loops that ran
  regardless of interaction: the collapsed-card category icon now only spins on
  hover, the "delay" badge is static, and the dashboard header's large
  `blur-3xl` decorative blob no longer animates its opacity every frame (a
  full-surface repaint that ran for the page's whole lifetime).
- **Windowed `/tasks` feed** — `frontend/src/app/tasks/page.tsx` keeps the single
  infinite-scroll feed and full client-side filtering, but mounts cards in a
  growing window (initial 24, +24 per `IntersectionObserver` step, 600px
  pre-load) instead of rendering hundreds at once. Data is still fetched in full.

Performance: list interactions no longer re-render every card; `/tasks` initial
mount is bounded to a small window regardless of task count.

### fix — suppress canceled-request noise in the API client (2026-05-29)

Aborted requests are normal control flow (React effects abort in-flight
requests on unmount/dependency change; a newer fetch supersedes an older
one), but the axios response interceptor was logging them via
`console.error`, which raises the Next.js dev error overlay. Pages already
ignored cancellations in their own `catch`, yet the interceptor fired first.

- `frontend/src/lib/api.ts` — the response error handler now short-circuits
  on `axios.isCancel(error)` / `ERR_CANCELED` and rejects silently.
- Genuine no-response network errors are downgraded from `console.error` to
  `console.warn` outside production so backend hot-reload restarts no longer
  trigger the dev overlay; production logging is unchanged.

### perf/security — Start-Planora-Local.ps1 hardening (2026-05-29)

The local launcher no longer embeds secrets in child-process command lines,
builds faster, and gained run-mode flags.

- **Security** — `JWT_SECRET`, `GRPC_SERVICE_KEY`, RabbitMQ credentials and
  the Redis connection string are now loaded only into the launcher's own
  process environment (`Import-EnvFile`) and inherited by `dotnet run` / `npm`
  children. They are no longer interpolated into the `-Command` string, so
  they no longer appear in `Win32_Process` command lines or the transcript.
- **Performance** — backend build is a single `dotnet build Planora.sln`
  invocation (MSBuild compiles shared `BuildingBlocks` once) instead of six
  sequential per-project builds; falls back to per-project if no `.sln`.
- **Flexibility** — new switches `-SkipFrontend`, `-NoBrowser`, `-SkipBuild`
  for backend-only runs, headless runs, and fast no-rebuild restarts.

### T3.6 — IDOR coverage baseline (2026-05-28)

Hand-curated coverage map for every `[Authorize]` endpoint that takes a
resource-identifier path parameter. Pairs each endpoint with the IDOR
protection mechanism (owner check, viewer filter, friend gate, role gate)
and pins which test or invariant verifies it.

- `docs/security-idor-coverage.md` (new) — tables for Auth, Todo,
  Category, Messaging, Realtime services + cross-service gRPC. Each row
  carries one of `pinned by <test>`, `relies on filter`, or `gap`. The
  current pass shows zero `gap` rows; the forward step is auto-generation
  once T2.1's OpenAPI source-of-truth lands.
- `docs/INVARIANTS.md` — new **INV-AZ-8** codifies the contract: any PR
  adding an authorized resource-identifier endpoint must update the
  coverage table and ship an explicit cross-user test, or reviewers
  reject.

### T2.6 cont. — reset-password + profile-update UI specs (2026-05-28)

Two more UI flows on the T2.6 scaffold.

- `e2e/ui/auth-reset-password.ui.spec.ts` — end-to-end forgot → reset →
  login loop. Triggers the reset email via the API path, scrapes the
  Auth-API container logs for the reset token (subject-disambiguated
  from the verification email by matching `Reset` in the log line),
  opens `/auth/reset-password?token=...`, sets a new password, signs in
  with the new password to prove the rotation took effect.
- `e2e/ui/profile-update.ui.spec.ts` — log in, navigate to `/profile`,
  rename via the first-name field, reload to confirm persistence.
- `e2e/ui/_helpers.ts` — adds `requestPasswordResetAndCaptureToken`
  helper (triggers the reset, polls auth logs, returns the token).

### T2.7 — ADR-0006: `force-dynamic` + CSP nonce trade-off documented (2026-05-28)

Closes the open question called out in the master plan ("T2.7: Needs ADR on
CSP nonce trade-off") and the audit finding **P0-FORCE-DYNAMIC**.

- `docs/DECISIONS/0006-force-dynamic-and-csp-nonce.md` — new ADR examining
  the fork in the road (static prerender + nonce is impossible; hash-based
  CSP is the unblock), documenting the **decision to keep** `force-dynamic`
  with the per-request nonce until one of three sunset conditions ships
  (hash-based CSP wiring, a Next.js minor publishing a stable hash manifest
  API, or a vetted community plugin), and rejecting the alternatives
  (`'unsafe-inline'`, per-route opt-in, hand-rolled hashing) with reasons.
- `frontend/src/app/layout.tsx` — comment on the `force-dynamic` line now
  references the ADR so a future contributor sees the rationale at the
  call site, not just in the audit notes.
- P0-FORCE-DYNAMIC is reclassified from "fix immediately" to "open
  contingent on hash-CSP work" in the master plan tracking.

### T4.2 — DB index audit, first pass (2026-05-28)

Targeted index improvements landing as EF entity configurations. Migration
files generate when the next `dotnet ef migrations add` runs against a
development environment with `dotnet ef` available.

- **Outbox partial composite index** — Auth, Category, Messaging, and
  Realtime each gain
  `HasIndex(Status, NextRetryUtc, OccurredOnUtc).HasFilter("Status IN ('Pending', 'Failed')")`
  named `ix_outbox_messages_active`. Directly covers the canonical polling
  predicate in `OutboxRepository<TContext>.GetPendingMessagesAsync`. Excluding
  `Processed`/`DeadLettered` rows keeps the index small even when the table
  accumulates ahead of the cleanup sweep. New INV-COMM-5 pins the convention.
- **Messaging `OutboxMessageConfiguration`** added (was missing — Messaging
  declared the DbSet but never applied an explicit configuration, so EF
  used defaults, leaving the outbox table without any non-PK index). The
  new config matches Auth/Category/Realtime exactly.
- **`MessagingDbContext.OnModelCreating`** now calls
  `ApplyConfigurationsFromAssembly` so future entity configs are picked up
  automatically, matching sister services.
- **`TodoItemComment.AuthorId`** gains a non-unique index. Audit and
  account-deletion cascade scans previously seq-scanned the table once a
  thread accumulated comments.

Deferred to a `dotnet ef`-equipped follow-up: the actual EF migration
files + `ModelSnapshot` updates. Schema-drift guard (INV-FLOW-5) will
prevent silent partial application — operators see the drift and run the
migrator explicitly.

### T2.6 cont. — forgot-password + tasks-page UI specs (2026-05-28)

Two more UI flows on the T2.6 scaffold.

- `e2e/ui/auth-forgot-password.ui.spec.ts` — happy path types a registered
  email, asserts the success banner replaces the form; anti-enumeration
  scenario submits an unknown email and pins that the *same* success
  banner appears (so the UI cannot leak account existence).
- `e2e/ui/tasks-page.ui.spec.ts` — post-login arrival on `/tasks`,
  opens the create-task panel via its aria-labelled toggle, fills the
  title input, then closes the panel. The full create-flow validation
  (category selection) lands in a dedicated follow-up spec so this one
  stays robust against category-UI churn.

### T2.6 start — Playwright browser-rendered E2E scaffold + login flow (2026-05-28)

First slice of master-plan T2.6 (Phase 2): real-browser UI coverage on the
critical user flows. This commit lands the scaffolding plus the **login**
flow; remaining flows (register UI, forgot-password, reset-password,
verify-email-link, todo CRUD, sharing/hidden, profile update, 2FA setup)
land incrementally as separate specs that the same scaffold already
supports.

- `frontend/playwright.config.ts` — splits the suite into two projects.
  `api` keeps the existing request-context tests; `ui` (new) uses Chromium
  with `Desktop Chrome` device emulation. Both projects coexist; selectors
  are file-name based (`*.api.spec.ts` vs `e2e/ui/*.ui.spec.ts`).
- `frontend/e2e/ui/_helpers.ts` — shared setup: `requireFrontendReachable`
  (skips the whole suite if the Next.js URL doesn't respond inside 5 s),
  `registerVerifiedUser` (reuses the API path so UI specs aren't gated on
  re-driving the registration form), `submitLoginForm` (locator helpers
  by visible label).
- `frontend/e2e/ui/auth-login.ui.spec.ts` — two scenarios: happy-path
  login routes to `/tasks` with the user's name visible in the navbar;
  wrong-password leaves the user on `/auth/login` with the error banner
  visible.
- `.github/workflows/e2e.yml` — installs Chromium, builds the frontend
  (production, not dev), starts `next start` on port 3000, waits for
  readiness, runs the whole Playwright suite (both projects), and cleans
  up the frontend PID at the end. Existing API job semantics preserved —
  `E2E_FRONTEND_URL` newly exported.
- `frontend/e2e/README.md` (new) — operator-facing doc on the two-project
  setup, local UI runs, and the skip-friendly design.

The scaffold is intentionally additive: existing CI matrix entries that
do not export `E2E_FRONTEND_URL` continue to run only the `api` project
(UI specs gracefully skip).

### T4.5 — Postgres `idle_in_transaction_session_timeout = 30s` (2026-05-28)

Postgres-side backstop for the per-service Npgsql pool (`Maximum Pool Size=10`,
T4.4). A leaked `DbContext` or a client crash mid-transaction would otherwise
hold a connection open indefinitely, starving the pool and surfacing as
cascading timeouts on unrelated endpoints. 30 s leaves headroom for
legitimate long batches (outbox cleanup, avatar re-encode) while bounding
the worst-case starvation window.

- `docker-compose.yml` — `postgres` service `command` adds
  `-c idle_in_transaction_session_timeout=30000`.
- `deploy/fly/README.md` — new "Postgres tuning" section documents the
  `flyctl postgres config update --idle-in-transaction-session-timeout 30000`
  command for Fly Postgres clusters.

### T4.10 — Motion preferences + hardware-adaptive WebGL background (2026-05-28)

Closes the two scoped halves of master-plan T4.10 that don't require a wider
bundle refactor.

- `frontend/src/components/motion-preferences-provider.tsx` (new) — single
  `MotionConfig reducedMotion="user"` boundary wired into the root layout.
  Every nested `framer-motion` component now respects the OS-level
  `prefers-reduced-motion: reduce` setting automatically: transforms and
  physics collapse, opacity and colour transitions remain, no per-component
  `useReducedMotion()` boilerplate required. The framer-motion `loading.tsx`
  and `celebration.tsx` paths that previously animated transforms on every
  visit now stay still for motion-sensitive users.
- `frontend/src/components/backgrounds/color-bends-layer.tsx` — heuristic
  `useAdaptiveIterations` picks 1 / 2 / 3 fragment-shader iterations based
  on `navigator.hardwareConcurrency` (≤2 / 4–7 / ≥8 cores). Cuts the GPU
  load on low-end mobile in half versus the previous hard-coded `2`, while
  giving desktops a richer effect. Returns 1 during SSR so hydration is
  deterministic; the runtime upgrade happens silently on mount.
- `frontend/src/test/components/color-bends.test.tsx` — parameterised
  smoke test pins that the layer keeps rendering across all three buckets.

Deferred (out of scope for this commit): full dynamic-import of
`framer-motion` per route. Currently every page that imports `motion.*`
ships the framer-motion bundle eagerly. Moving auth pages to a lazy
`<m.div>` + `LazyMotion` setup is a larger refactor tracked in the master
plan.

### T3.5 — Security-stamp expansion + contract test (2026-05-28)

Extends INV-AUTH-4 with a forward-looking rotation policy and pins it with a
source-file contract test (master plan T3.5, Phase 3).

**Why.** Today's INV-AUTH-4 lists the seven shipped rotation points (password
change, password reset, email change confirmation, 2FA disable, revoke-all,
delete, refresh-token reuse detection). Future handlers — role assignment,
admin force-logout, admin lock, admin email override — must also rotate the
stamp, but nothing in CI catches a missing call until a security review picks
it up. The contract test closes that loop.

**What landed.**

- `SecurityStampUsageContractTests` (`tests/Planora.UnitTests/Services/AuthApi/Infrastructure/`):
  source-file scan over every `*CommandHandler.cs` under
  `Services/AuthApi/Planora.Auth.Application/Features/**/Handlers/`. A handler
  whose constructor takes `ISecurityStampService` must also call
  `SetStampAsync` somewhere in its body, or the test fails. Two safety nets:
  a sanity check that at least one injector was scanned (catches regex drift)
  and an explicit anchor type to force the application assembly to load.
- `docs/INVARIANTS.md` — INV-AUTH-4 rewritten to (a) list shipped rotation
  points including INV-AUTH-6's refresh-reuse path, (b) document the
  forward-looking policy with the four expected future rotation commands,
  (c) document the *opt-outs* (profile updates, single-session revocation),
  and (d) reference the new contract test.
- `docs/auth-security.md` — stamp table mirrors the invariant; new
  "Forward-looking rotation policy (T3.5)" subsection enumerates expected
  future rotation points and cites the contract test as the enforcement
  mechanism.

**Scope notes.** No production code changed — the three obvious gap candidates
(`UpdateUserCommandHandler`, `RevokeSessionCommandHandler`) are deliberate
opt-outs and the rationale is now documented. The remaining forward-looking
items (role-change, admin force-logout) ship when their handlers ship.

### T2.5 — Realtime persistence scaffold (2026-05-28)

Adds the durable persistence layer for the Realtime service so notifications
survive pod restarts (master plan T2.5, Phase 2). This commit ships the
**additive scaffold half**:

- `Planora.Realtime.Domain.Entities.Notification` — durable record of every
  consumed `NotificationEvent`, deduplicated by `SourceEventId`.
- `Planora.Realtime.Domain.Entities.NotificationDelivery` — per-recipient
  delivery state (`Pending → Delivered | NotConnected | Failed`) decoupled
  from the parent so reconnect-replay is cheap.
- `Planora.Realtime.Infrastructure.Persistence.RealtimeDbContext` with the two
  entities + `OutboxMessages` table for fan-out integration events.
- EF entity configurations including the `SourceEventId` unique index, the
  per-user index, soft-delete filter, and the canonical
  `OutboxMessage` table shape consistent with sister services.
- `RealtimeDbContextFactory` (design-time) so `dotnet ef` commands resolve
  the context without booting ASP.NET.
- `tools/Planora.Migrator/Program.cs` registers the `realtime` service in the
  one-shot migration runner.
- DI registration is **conditional on `ConnectionStrings:RealtimeDatabase`**
  being present so test and dev hosts without the DB still start clean.
- New INV-DATA-5 in `docs/INVARIANTS.md` codifies the durability contract.

**Deferred (next commit, requires `dotnet ef`).** The initial EF migration
itself (`InitialRealtimeSchema`) and the `NotificationService` rewire that
persists-before-pushing. The connection string in `docker-compose.yml` is
left commented for the same reason — flipping it on without the schema
applied would crash startup.

### Phase 1.5 audit-hotfix wave (2026-05-27)

A four-commit hotfix wave addressed the reviewed defect register. Closes every P0 and
P1 finding from the audit that did not require architectural refactoring.
Five new invariants added (INV-AUTH-6, INV-AUTH-7, INV-FLOW-5, INV-OBS-5
strengthened, INV-OBS-10 implicit in INV-OBS-5).

**Backend hygiene (wave A — H1, H8, H17, H18).**

- **H1 — JWT `ClockSkew` unified.** Six wiring points (Auth JwtConfiguration, Auth DependencyInjection, Auth TokenService ×2, Messaging Program, Realtime Program) used `TimeSpan.Zero`; the BuildingBlocks consumer extension used `30 s`; Gateway used `5 s`; `SecurityConstants.TokenClockSkewSeconds` was 5 and unused. Every wiring now reads `SecurityConstants.SecurityPolicies.TokenClockSkewSeconds` (set to 30 s, tolerates Fly NTP drift). Pinned tests updated. New INV-AUTH-7.
- **H8 — EF SQL text capture default-off.** `SetDbStatementForText` defaults to `false` to remove PII risk from trace exports; opt in per environment via `OpenTelemetry:Tracing:CaptureDbStatementText=true`. INV-OBS-5 strengthened.
- **H17 — `CacheService.RemoveByPatternAsync` implemented.** Redis `SCAN` + `KeyDeleteAsync` (UNLINK) in 500-key batches with the StackExchangeRedisCache instance-name prefix. Skips replicas, cancellation-aware, no-ops cleanly when no multiplexer is registered.
- **H18 — Idempotent fallback hash MD5 → SHA256.** Truncated to 16 bytes; removes the CA5351 static-analyzer flag with identical determinism.

**CI/CD/infra hygiene (wave B — H5, H7, H16, H21, H22, H23, P2-MIG-002).**

- **H5 — `superfly/flyctl-actions/setup-flyctl@master` SHA-pinned** to `ed8efb33836e8b2096c7fd3ba1c8afe303ebbff1` (v1.6) across all four CD workflow occurrences.
- **H7 — docker-compose healthchecks** switched from aggregate `/health` to `/health/ready`, matching INV-OBS-4 semantics and the Fly manifest probes.
- **H16 — `npm audit --audit-level=high`** (was `moderate`). High-severity transitive CVEs now block CI.
- **H21 — Trivy IaC fail-on-high.** Two-pass scan: first uploads SARIF for the Security tab, second fails the job on HIGH/CRITICAL.
- **H22 — NuGet cache enabled.** `actions/setup-dotnet@v5 cache: true` across `ci.yml`, `security.yml`, `openapi.yml`, `migrations.yml`. `cache-dependency-path` hashes every csproj plus `Directory.Packages.props` + `Directory.Build.props` so the key changes only when the restore graph changes.
- **H23 — CD `/health/live` smoke** added before `/health/ready` poll. 30 s liveness probe distinguishes "gateway crashed" from "backends slow to warm up".
- **P2-MIG-002 — Idempotence marker check.** `migrations.yml` greps for `IF [NOT] EXISTS` in every non-empty generated script; fails if `--idempotent` ever silently produces non-idempotent SQL.

**Frontend P0/P1 (wave C — H9, H10, H11, H13, H14, H15).**

- **H9 — Hydration year mismatch fixed** on the landing page footer (`app/page.tsx`). Already-mounted `mounted` flag reused; matches the existing pattern on auth/login and auth/register.
- **H10 — Rehydrate race closed.** Zustand `onRehydrateStorage` explicitly pins `isAuthenticated=false` when `accessToken` is absent on rehydrate. Prevents a brief render window where guards saw `isAuthenticated=true` before `restoreSession()` resolved.
- **H11 — CSRF 403 retry on the main axios client.** Matches the existing `auth-public.ts` retry semantics. The `_csrfRetry` flag bounds the retry to one round-trip; a second 403 propagates to the caller.
- **H13 — Cross-tab logout via BroadcastChannel.** `clearAuth()` publishes a logout message on the `planora-auth` channel; `SecurityInitializer` subscribes and calls `clearAuth(true)` on receipt (silent flag prevents echo). New `@/lib/auth-broadcast` module owns the channel name.
- **H14 — Traceparent reuse on 401 retry.** `extractTraceId` + `traceparentForExistingTrace` keep the original trace-id intact while a fresh span-id is generated; backend collector groups the retry under the same trace.
- **H15 — CSP additions.** `object-src 'none'; child-src 'none'; worker-src 'self'`. Defence-in-depth against reflected XSS payloads via `<object>`, `<embed>`, or worker spawn.

**Security/integrity (wave D — H2, H3, H4, H6, H19).**

- **H2 — Refresh-token reuse detection.** `RefreshTokenCommandHandler` now treats presentation of a previously-rotated token as a replay attack: every active refresh token on the user is revoked with reason `"Reuse detected — chain invalidated"`, the security stamp is rotated, and Unauthorized is returned. New INV-AUTH-6. Pinned by `RefreshToken_WhenReplayed_InvalidatesChainAndRotatesStamp`.
- **H3 — Todo description max length reconciled** at 2000 chars in both `CreateTodoCommandValidator` and `UpdateTodoCommandValidator`. Matches the existing `varchar(2000)` column; eliminates silent server-side truncation.
- **H4 — Auth API telemetry wrapper removed.** `Services/AuthApi/.../Configuration/OpenTelemetryExtensions.cs` deleted; `Program.cs` calls `AddPlanoraTelemetry(builder.Configuration, "AuthService")` directly, matching every other service. INV-OBS-5 strengthened to explicitly forbid wrappers around the canonical call.
- **H6 — Migrator schema-drift guard.** Refuses to start a migration run when the database has applied migrations absent from the compiled code base. New INV-FLOW-5.
- **H19 — `CODEOWNERS` file** codifies security primitives, observability pipeline, outbox state machine, migrator, CI/CD, deployment manifests, and INVARIANTS as protected paths.

**Deferred (planned for follow-up commits).** H12 (AbortController on data fetches) and H20 (Husky pre-commit hooks) — both wider-scope than the rest of Phase 1.5 and tracked in the master plan.

### PR-9 observability: avatar upload metrics + dead-letter alert (2026-05-26)

Adds two metrics to the shared `PlanoraMetrics` meter and one new alert rule for production monitoring.

**Metrics.**

- `planora.avatar.uploads{outcome}` (Counter) — every avatar upload attempt is tagged with one of six terminal outcomes: `success`, `rejected_size`, `rejected_mime`, `rejected_content`, `not_authenticated`, `user_missing`. The `rejected_*` outcomes double as attack-pattern indicators (size spike → DoS attempt past the 5 MB cap; mime/content spike → polyglot/exploit probing).
- `planora.avatar.variant.bytes{size}` (Histogram) — bytes per emitted WebP variant, partitioned by `small`/`medium`/`large`. p95 spike → ImageSharp encoder regression or a class of source images that resists compression.

**Architecture.** Application layer must not depend on Infrastructure (architecture test pins this). To stay clean, a new `IAvatarMetrics` port lives in `Auth.Application/Common/Interfaces/`; its `AvatarMetrics` implementation in `Auth.Infrastructure/Services/Common/` wraps `PlanoraMetrics`. The handler depends on the port, the architecture test stays green.

**Alert rule** added to `docs/observability.md` § "Suggested Alerts":

```yaml
- alert: PlanoraAvatarUploadAbuse
  expr: sum(rate(planora_avatar_uploads_total{outcome=~"rejected_size|rejected_mime|rejected_content"}[5m])) > 1
  for: 5m
  severity: warning
```

Also added `PlanoraOutboxDeadLetter` (per the operations runbook gap flagged in the original audit — `dead_lettered` should page before users notice).

**Tests** (+4, full = 717 green):

- `UploadAvatar_ShouldRecordOutcomeMetric_ForEveryTerminalPath` — asserts `RecordOutcome("success")` plus three `RecordVariantBytes` calls on the happy path.
- `UploadAvatar_ShouldMapProcessorErrorCodeToMetricOutcome` (Theory, 3 cases) — INVALID_FILE_SIZE → rejected_size, UNSUPPORTED_MEDIA_TYPE → rejected_mime, INVALID_IMAGE_CONTENT → rejected_content.

**Docs.**

- `docs/observability.md` § "Built-in Custom Metrics" — new rows for both instruments with cardinality notes and use-case guidance.
- `docs/observability.md` § "Suggested Alerts" — new `PlanoraAvatarUploadAbuse` and `PlanoraOutboxDeadLetter` rules.
- `CHANGELOG.md`: this entry.

Refs: `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Observability/PlanoraMetrics.cs`, `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IAvatarMetrics.cs`, `Services/AuthApi/Planora.Auth.Infrastructure/Services/Common/AvatarMetrics.cs`, `docs/observability.md`.

### PR-8 rate-limit: avatar-upload policy + IPv6 normalization (2026-05-26)

**Per-endpoint policy.** The avatar upload endpoint previously inherited the generic `auth` policy (10/min/user), meaning an attacker with a valid token could upload 10× 5 MB files per minute = 50 MB/min/user disk churn even with PR-1's per-file caps in place. New `avatar-upload` policy (5/hour/user) bounds worst-case write traffic to ~30 MB/hour/user. `[EnableRateLimiting("avatar-upload")]` is now attached to `POST /users/me/avatar`.

To support windows other than 1 minute, `AddInMemoryPolicy` / `AddRedisPolicy` / `RedisOptions` now take an explicit `TimeSpan window` parameter. Existing policies keep their 1-minute windows unchanged.

**IPv6 normalization.** `PartitionKey` now collapses `IsIPv4MappedToIPv6` addresses (`::ffff:1.2.3.4`) to their IPv4 form via `IPAddress.MapToIPv4()`. Without this, a dual-stack listener gave a single client two buckets (one keyed by the v6-mapped form, one by the plain v4 form), effectively doubling their quota.

**Tests** (+2, full = 713 green): `RateLimitPartitionKeyTests` gains `PartitionKey_NormalizesIPv4MappedIPv6ToIPv4` and `PartitionKey_HandlesPureIPv6Address`. Asserts dual-stack → same bucket, pure IPv6 → `ip:2001:db8::1`.

**Docs.** `docs/auth-security.md` § "Rate Limiting" — new `avatar-upload` row and the IPv6-normalization note.

Refs: `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/ServiceCollectionExtensions.cs`, `Services/AuthApi/Planora.Auth.Api/Controllers/UsersController.cs`, `tests/Planora.UnitTests/Services/Infrastructure/RateLimitPartitionKeyTests.cs`.

### PR-6 security(stamp): close stamp-enforcement gap on Auth API (2026-05-26)

**Security gap.** `Services/AuthApi/Planora.Auth.Infrastructure/DependencyInjection.cs`'s `AddJwtAuthentication` configured `JwtBearerOptions` without any `OnTokenValidated` hook, so it never invoked `SecurityStampValidator.IsTokenRevokedAsync`. Consumer services (Category, Todo via `AddJwtAuthenticationForConsumer`; Messaging, Realtime inline) all did this check — but Auth itself did not.

That meant after a password change, 2FA disable, revoke-all-sessions, account delete, or email change, every other service correctly rejected the user's old access token, but Auth's own surface (e.g. `/me`, `/me/sessions`, `/me/login-history`, even `/me/change-password`) kept accepting it until natural expiry. The whole stamp-rotation machinery was undermined by its own owner.

This commit wires the same `OnTokenValidated → SecurityStampValidator.IsTokenRevokedAsync` hook into Auth's bearer options.

**Pin test.** New `tests/Planora.UnitTests/Services/AuthApi/Infrastructure/AuthJwtStampWiringTests.cs` builds the Auth infra container and asserts that `JwtBearerOptions.Events.OnTokenValidated` is non-null. If a future refactor removes the wiring, this test fails before the regression ships.

**Docs.**

- `docs/auth-security.md` § "Stamp enforcement coverage" — new coverage table listing how each service enforces the stamp.
- `docs/INVARIANTS.md` `INV-AUTH-4` — explicit clause that stamp rotation is meaningless without per-service enforcement; pointer to the coverage table and the new wiring test.
- `CHANGELOG.md`: this entry.

Email-change rotation was already in place via `ChangeEmailCommandHandler:100`; the earlier audit incorrectly flagged it as missing. No code change there — INVARIANTS now mentions it explicitly.

Tests: 711/711 (was 710/710, +1 wiring assertion).

Security: closes the stamp-bypass-on-Auth gap; brings the stamp coverage from 4/5 services to 5/5.

Refs: `Services/AuthApi/Planora.Auth.Infrastructure/DependencyInjection.cs`, `tests/Planora.UnitTests/Services/AuthApi/Infrastructure/AuthJwtStampWiringTests.cs`, `docs/auth-security.md`, `docs/INVARIANTS.md` `INV-AUTH-4`.

### PR-5 comments: drop avatar snapshot, always batch-enrich with 60s cache (2026-05-26)

The `TodoItemComment.AuthorAvatarUrl` column was a snapshot of the author's avatar at write time. It guaranteed that comments would *always* show stale avatars after the author updated their picture, because nothing invalidated the stored value. The fix here removes the column entirely and switches comment-listing to live batch enrichment via Auth gRPC, with an in-memory cache to keep paged reads cheap.

What changed:

- **Domain**: `TodoItemComment.AuthorAvatarUrl` removed. `Create` / `CreateGenesis` lose the optional `authorAvatarUrl` parameter.
- **Configuration**: column removed from `TodoItemCommentConfiguration`.
- **Migration**: new `RemoveCommentAvatarSnapshot` (2026-05-26) drops `AuthorAvatarUrl` from `todo_item_comments`. Down-migration adds it back as nullable varchar(2048).
- **Read path**: `GetCommentsQueryHandler` now batch-fetches all needed `AuthorId`s in one call. No more "skip if snapshot present, else live fallback" — there's one source of truth.
- **Write path**: `AddCommentCommandHandler` and `AddGenesisCommentCommandHandler` continue to return a DTO with the avatar URL — they pull it from the current user context (JWT claim) because the author *is* the caller. `UpdateCommentCommandHandler` resolves the author's current avatar via the same `IUserService` (cached call) to keep DTOs consistent.
- **Caching**: new `CachingUserService` decorator wraps `UserGrpcService`. `IMemoryCache` with 60 s TTL, 10 000-entry size cap. Negative results are cached too, so a deleted user doesn't trigger a gRPC stampede during a comment-thread refresh.

Why this is the right shape:

- Slack/Linear/Figma all serve avatars through a separate identity-service call with short-TTL caches rather than denormalizing the URL into every domain object that mentions a user. This PR adopts that pattern.
- Single source of truth: when a user uploads a new avatar, every comment thread reflects the change within 60 s without any cross-service event/backfill.

Tests (+4 in the suite, full = 710 green):

- `CachingUserServiceTests` (new) covers: same id served from cache on second call (1 inner call), partial cache hit only fetches missing ids, negative results cached (no stampede), empty input short-circuits.
- `WorkersAndCommentsHandlerTests` updated to inject `IUserService` into the new `UpdateCommentCommandHandler` ctor.

Breaking:

- `TodoItemComment.AuthorAvatarUrl` is gone — direct consumers (none in the public API) must read from the DTO instead.

Refs: `Services/TodoApi/Planora.Todo.Domain/Entities/TodoItemComment.cs`, `Services/TodoApi/Planora.Todo.Application/Features/Todos/{Queries/GetComments,Commands/{AddComment,AddGenesisComment,UpdateComment,CreateTodo}}/*.cs`, `Services/TodoApi/Planora.Todo.Infrastructure/Services/CachingUserService.cs`, `Services/TodoApi/Planora.Todo.Infrastructure/Migrations/20260526201043_RemoveCommentAvatarSnapshot.cs`, `docs/database.md`, `docs/architecture.md`.

### PR-3 deploy(fly): persistent volume for auth uploads (2026-05-26)

`planora-auth` now mounts a Fly volume at `/data/uploads` (3 GB initial size, single-attach per machine). `ASPNETCORE_WEBROOT=/data/uploads` is set in `[env]` so Kestrel writes the WebRoot to the volume rather than the container's ephemeral layer. Without this, every `fly deploy` would wipe every user's avatar — a showstopper for any production-ish use.

`Program.cs` now resolves WebRoot from `app.Environment.WebRootPath` (which respects `ASPNETCORE_WEBROOT`) and falls back to `ContentRootPath/wwwroot` for local dev. The change is transparent to local development.

Bootstrap (per region):

```powershell
flyctl volumes create planora_auth_uploads --app planora-auth --region ams --size 3
```

Doc updates: `deploy/fly/README.md` gains a new "Persistent volumes" section documenting the bootstrap and the future-state note that PR-4 (Cloudflare R2) will demote this mount to dev/fallback.

This PR is a no-op locally but unblocks `fly deploy` from being a destructive operation against user data.

### PR-2 avatar variants + content-hash paths + immutable cache (2026-05-26)

Productionizes the avatar storage layer. Three variants per upload (64/128/512 px) are encoded server-side via ImageSharp `ResizeMode.Crop` + Lanczos3, written under content-addressed URLs `/avatars/{userId:N}/{contentHash}/{size}.webp`, and served with `Cache-Control: public, max-age=31536000, immutable` + `X-Content-Type-Options: nosniff`.

Why this matters:

- **Bandwidth**: navbar thumbnails (32-40 px on screen) now pull the 64 px variant instead of the full-resolution source. Profile detail uses 512 px. Comment lists use 64 px.
- **Cache invalidation**: SHA-256 prefix of all variant bytes drives the path segment. Same bytes → same URL → CDN deduplicates; new bytes → new URL → no busting query-strings needed and `immutable` is safe.
- **Lifecycle**: every successful upload prunes the user's prior `{hash}/` subdirectory. Disk footprint stays at `~3 × 30 KB ≈ 90 KB` per user.
- **Service contract**: new `IAvatarStorage` (PutAsync / DeleteAsync) replaces the file-storage call in the upload handler. The legacy `IFileStorageService.SaveBytesAsync` stays available for non-avatar uploads (none today). Storage path-traversal guard remains.

Static-file serving: `Services/AuthApi/Planora.Auth.Api/Program.cs` adds an `OnPrepareResponse` filter that scopes the immutable cache to `/avatars/` only — other static assets (if added later) are untouched. `ServeUnknownFileTypes = false` denies content-sniffing.

Tests (+8 in the suite, full = 706 green):

- `UploadAvatarCommandHandlerTests`: now drives an `IAvatarStorage` mock; verifies canonical URL = medium variant URL and ProfilePictureUrl is persisted.
- `ImageSharpImageProcessorTests`: variant count + dimensions, EXIF stripped from every variant, deterministic 16-char content hash.
- `LocalAvatarStorageTests` (new): three files materialize under the hash subdir; older revisions pruned on next upload; DeleteAsync clears the whole user tree; empty Guid rejected.

Breaking:

- Avatar URL scheme changed from `/avatars/avatar-<guid>.webp` (PR-1) to `/avatars/{userId:N}/{hash}/{size}.webp`. Existing PR-1 URLs continue to resolve until next upload. No DB migration required — `User.ProfilePictureUrl` remains a relative-URL `varchar`.

Refs: `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/{IAvatarStorage,IImageProcessor}.cs`, `Services/AuthApi/Planora.Auth.Infrastructure/Services/Common/{ImageSharpImageProcessor,LocalAvatarStorage}.cs`, `Services/AuthApi/Planora.Auth.Api/Program.cs`, `docs/INVARIANTS.md` `INV-AZ-5`.

### PR-1 avatar pipeline — server-side validation + ImageSharp re-encoding (2026-05-26)

**Security.** `POST /auth/api/v1/users/me/avatar` is now defended in depth. Previously the handler accepted any `IFormFile` bytes, wrote them to disk verbatim using the original filename, and trusted the client's `Content-Type`. A 100 MB EXE renamed to `.jpg` would have been stored exactly as uploaded. The new pipeline:

1. `[RequestSizeLimit(6 MB)]` + `[RequestFormLimits]` cap the multipart body at the edge before the handler runs.
2. `UploadAvatarCommandValidator` (FluentValidation) enforces 5 MB max and the `image/jpeg|png|webp` MIME whitelist.
3. `ImageSharpImageProcessor` re-checks magic bytes (JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WEBP `RIFF…WEBP`) regardless of declared `Content-Type` — spoofed headers cannot bypass it.
4. ImageSharp decodes the file, enforces 64×64..4096×4096, strips `ExifProfile` / `IccProfile` / `XmpProfile`, then re-encodes to WebP (lossy q=85). The output is a brand-new byte stream; polyglot files, embedded scripts, or metadata-borne PII cannot survive the round-trip.
5. `LocalFileStorageService` now validates the folder argument (rejects path separators / `..`), normalizes filenames, and refuses both `SaveBytesAsync` and `DeleteFile` operations that resolve outside the uploads root.

**Bug fix.** Removed a duplicate `AddScoped<IFileStorageService, FileStorageService>()` registration that was shadowing `LocalFileStorageService`. The `FileStorageService.cs` file is deleted — its `Guid.NewGuid()_{userFileName}` naming scheme was the actively-resolved one and would have allowed user-controlled extensions to land on disk.

**Breaking.** Avatar URLs are now always `/avatars/avatar-<guid>.webp`. Previous extensions (`.jpg`, `.png`) are no longer used. Existing avatar URLs on `User.ProfilePictureUrl` continue to resolve until the user re-uploads. Error codes split into `413 INVALID_FILE_SIZE` and `415 UNSUPPORTED_MEDIA_TYPE` (previously generic `400`).

**API.** New columns in `docs/API.md` § "Avatar upload" document limits, MIME whitelist, error codes, and output format. `docs/features.md`, `docs/auth-security.md` § "Avatar File Pipeline", and new invariant `INV-AZ-5` in `docs/INVARIANTS.md` capture the contract.

**Tests.** `+16` tests across `UploadAvatarCommandHandlerTests`, `ImageSharpImageProcessorTests`, and `LocalFileStorageServiceTests` cover authentication, processor rejection, EXIF stripping, magic-byte sniff, min-dimension floor, path-traversal guards, and external-URL preservation. Full suite: 718/718 (was 702/702).

**Packages.** `SixLabors.ImageSharp 3.1.11` added (latest stable; closes GHSA-2cmq-823j-5qj8 + GHSA-rxmq-m78w-7wmc).

Security: closes upload-side DoS, polyglot file, EXIF privacy leak, and shadow-DI registration footguns.

Refs: `Services/AuthApi/Planora.Auth.Application/Features/Users/{Commands,Validators,Handlers}/UploadAvatar/*`, `Services/AuthApi/Planora.Auth.Infrastructure/Services/Common/{ImageSharpImageProcessor,LocalFileStorageService}.cs`, `Services/AuthApi/Planora.Auth.Api/Controllers/UsersController.cs`, `docs/INVARIANTS.md` `INV-AZ-5`.

### Phase 2 T2.2 follow-on — Spectral OpenAPI linting + schema-id sanitisation (2026-05-26)

Locks the OpenAPI contract quality before any consumer (eventual TypeScript client, oasdiff comparison) lands. Two coordinated pieces.

Schema IDs for OpenAPI component references. Five `oas3-schema` errors in the Auth baseline led to the introduction of `SanitizeSchemaId` in `b8a8f3bf`. That version converted nested-type separators to dots, collapsed runs outside `[A-Za-z0-9.]` to underscores and trimmed trailing underscores. The mapping is deterministic but loses information. Check ID uniqueness within each document. Tests covered plain and nested names, reflection syntax, edge cases and the distinct IDs produced for `Result<UserDto>` and `Result<TodoDto>`.

Spectral OpenAPI linting in CI. New `.spectral.yaml` at the repo root extends the standard `spectral:oas` ruleset and tunes severities — contract-stability rules (`oas3-schema`, `operation-success-response`, `path-keys-no-trailing-slash`, `oas3-valid-media-example`, `oas3-valid-schema-example`, `operation-operationId-unique`, `operation-operationId-valid-in-url`) are **error** and gate the merge; documentation niceties (`info-description`, `operation-description`, `tag-description`, `oas3-parameter-description`, `oas3-api-servers`, `info-contact`, `info-license`) are downgraded to **hint** so they surface in the job log without blocking. The controller XML doc coverage will close these over time; today the OpenAPI artifact emits 76 warnings + 66 hints across auth alone, all of which need `[SwaggerOperation]` / XML-doc additions on controllers, not framework fixes. `operation-tag-defined` and `operation-operationId` stay at **warn**.

`.github/workflows/openapi.yml` adds a "Lint with Spectral" step per matrix job (auth / category / todo / messaging / realtime) using `npx @stoplight/spectral-cli@latest lint --format=stylish --fail-severity=error`. After the fix, baseline `auth.json` runs at 0 errors, 76 warnings, 66 hints — the previous five `oas3-schema` errors are gone.

`.gitignore` adds `openapi/` so local extraction (`dotnet swagger tofile --output openapi/<service>.json`) never accidentally lands in a commit. The CI workflow continues to create and upload its own copy.

New invariant `INV-API-4` in `docs/INVARIANTS.md` codifies the linting contract and the sanitiser's role. `docs/testing.md` "OpenAPI Artifacts (per PR)" section is rewritten to walk through both pieces and the linked test suite.

Verification: `dotnet build Planora.sln -warnaserror` is 0/0; `dotnet test` passes 733/733 (was 725/725, +8 new schema-id sanitiser tests). Local Spectral run against a fresh `auth.json` exits 0.

Refs: `.spectral.yaml`, `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Configuration/PlanoraSwaggerExtensions.cs` (`SanitizeSchemaId`), `docs/INVARIANTS.md` `INV-API-4`, off-repo MASTER_PLAN Phase 2 T2.2 follow-on.

### Phase 3 T3.2 — outbox dead-letter terminal state, retry-cycle bug fix (2026-05-26)

Fixes a real bug in the outbox processor where a message that hit `MaxRetries`
was left in `Status=Failed` with a stale `NextRetryUtc` in the past, so the
polling `WHERE Status==Pending OR (Status==Failed AND NextRetryUtc<=now)`
re-picked the row on every cycle forever. Each cycle emitted a
`retry_exhausted` metric event and consumed a slot in the per-batch limit
(20 messages per pass), starving newer messages from being processed.

The fix lands as four small atomic moves:

- New terminal state `OutboxMessageStatus.DeadLettered = 4` added to the
  enum. Enum-value additions are forward-compatible with the existing
  `int`-typed status column — no EF migration required across Auth /
  Category / Messaging / Todo outbox tables.

- `OutboxMessage.MarkAsFailed` auto-transitions to `DeadLettered` when
  `RetryCount` reaches `MaxRetries`, clearing `NextRetryUtc` so the
  polling WHERE clause cannot re-pick the row. The state machine now
  owns the retry/dead-letter decision — the processor never sets
  `Status` directly.

- New `OutboxMessage.MarkAsDeadLettered(reason)` for hard non-recoverable
  failures (type-not-found, deserialize-failed) that should not consume
  the retry budget. The processor's `catch` block uses it for the two
  shape-error branches.

- `OutboxMessage.CanRetry` tightened: returns false once the row is
  `DeadLettered` or `Processed`, not just on retry-count.

- `OutboxMessage.IsDeadLettered` convenience predicate for the
  processor's outcome-tag decision.

- `OutboxProcessor.cs` catch block simplified — the `(CanRetry ? : )`
  branch is gone; the entity decides. The outcome tag is now derived
  from `message.IsDeadLettered` after the SaveChanges, so a single code
  path covers both "still recoverable" and "just dead-lettered". The
  dead-letter event also writes a distinct ERROR log line so the row's
  final state shows up in Loki searches.

Observability changes are doc-only at the metric level — the existing instruments already cover this:

- `planora.outbox.messages{outcome="retry_exhausted"}` already existed —
  its description in `docs/observability.md` is rewritten to make the
  four "dead-letter" outcomes explicit: `retry_exhausted`,
  `type_not_found`, `deserialize_failed` (all terminal) plus the
  still-recoverable `failed`.

- `PlanoraOutboxPoison` alert rule extended to fire on
  `outcome=~"retry_exhausted|type_not_found|deserialize_failed"` so the
  on-call gets paged for ALL three terminal-failure outcomes, not just
  retry exhaustion. Annotation includes the operator's replay procedure
  (DeadLettered -> Pending after fixing the root cause).

Regression tests live in the new `tests/Planora.UnitTests/Services/Infrastructure/OutboxMessageStateMachineTests.cs`
pins the state machine down with nine cases:

- new message is Pending with full retry budget;
- MarkAsProcessed is terminal;
- 1st failure: 1-minute back-off, RetryCount=1;
- 2nd failure: 5-minute back-off, RetryCount=2;
- retry-budget exhaustion: status=DeadLettered, NextRetryUtc=null, RetryCount=MaxRetries (the bug fix this file exists to pin);
- MarkAsDeadLettered skips the retry budget entirely;
- MarkAsDeadLettered after partial retries preserves RetryCount;
- the polling-predicate REPRODUCTION never matches a dead-lettered row (the historical bug was the second clause matching it);
- CanRetry is false once processed.

Invariant `INV-COMM-3a` in `docs/INVARIANTS.md` codifies the entity-owned state machine: the processor never sets `Status` directly. Future changes that touch the outbox state machine must go through `MarkAsFailed` / `MarkAsDeadLettered` and the regression suite catches shortcuts.

Verification: `dotnet build Planora.sln -warnaserror` is 0/0; `dotnet test` passes 725/725 (was 716/716, +9 new outbox state-machine tests). No EF migration is required.

Refs: docs/INVARIANTS.md INV-COMM-3a, docs/observability.md, off-repo MASTER_PLAN Phase 3 T3.2.

### Phase 3 T3.5 — security-stamp rotation expanded to 2FA-disable, revoke-all-sessions, account-delete (2026-05-26)

`INV-AUTH-4` previously documented only password-change as a stamp-rotating event. Three additional command handlers now also rotate the stamp on success:

- **`Disable2FACommandHandler`** — disabling 2FA reduces the account's security posture; rotating forces re-authentication on every device, eliminating the window where a stolen access token could continue to operate against a now-weaker account.
- **`RevokeAllSessionsCommandHandler`** — this command's raison d'être was previously broken. Refresh-token revocation alone leaves outstanding access tokens valid until they expire on their own; the stamp rotation makes "revoke all sessions" actually invalidate the live access tokens, not just future refreshes.
- **`DeleteUserCommandHandler`** — outstanding access tokens must not continue to hit endpoints whose handlers do not separately check `IsDeleted`. Rotation is published BEFORE the cross-service `UserDeletedIntegrationEvent` so the local session is invalidated even if the event publish fails and the deletion is retried later.

The new logic runs **only on successful execution**. Five new regression tests pin the contract down:

- `Disable2FA_ShouldRotateSecurityStamp_OnSuccess`
- `Disable2FA_ShouldNotRotateSecurityStamp_OnFailure` (wrong-password must not DoS the user)
- `RevokeAllSessions_ShouldRotateSecurityStamp_OnSuccess`
- `RevokeAllSessions_ShouldNotRotateSecurityStamp_OnInvalidPassword`
- `DeleteUser_ShouldNotRotateSecurityStamp_OnInvalidPassword`

The existing `DeleteUser_ShouldSoftDeleteDeactivatePersistAndPublishCleanupEvent` test was extended with a `SecurityStamp.Verify(...Times.Once)` assertion at its end.

Stamp rotation is NOT triggered on 2FA enable or 2FA confirm — enabling strengthens the account; invalidating live sessions there would be friction without security benefit.

`docs/INVARIANTS.md` `INV-AUTH-4` rewritten to list the six rotating commands exhaustively. `docs/auth-security.md` "Access Token Invalidation (Security Stamp)" section gains a per-handler rationale table and references the new tests.

Verification: `dotnet build Planora.sln -warnaserror` 0/0; tests **716/716 passed** (was 711/711, +5 new regression tests).

### Phase 2 entry — OpenAPI artifact per service, Swagger surface unified (2026-05-26)

Closes Phase 2 T2.2 from the master plan. The OpenAPI document is now a checked-in CI contract on every PR that touches the controller surface; the foundation for the generated TypeScript client lands without any frontend code change yet.

- **Unified Swagger wiring** — new `BuildingBlocks.Infrastructure.Configuration.PlanoraSwaggerExtensions` with `AddPlanoraSwaggerGen(title, description, documentVersion = "v1", infoVersion = null)` and `UsePlanoraSwagger(env, documentTitle)`. The middleware mounts only when the environment is `Development` or `Staging`; production never exposes the interactive Swagger UI (information-disclosure concern). Schema ids use `type.FullName` for stability across services. JWT bearer is the only declared security scheme. The shared helper added `Swashbuckle.AspNetCore` + `.Annotations` references to `BuildingBlocks.Infrastructure.csproj` so the per-service projects need no extra package reference.

- **Per-service registration** — `AddPlanoraSwaggerGen` + `UsePlanoraSwagger` wired in Category, Todo, Messaging, and Realtime `Program.cs` (Auth was already wired; its `SwaggerConfiguration.cs` becomes a thin wrapper around the BuildingBlocks helper that preserves the `Info.Version = "v1.0.0"` semantic version pinned by `AuthApiConfigurationTests`). The Gateway is intentionally skipped — Ocelot routes are derived from `ocelot*.json` and not from controller metadata.

- **CLI tool** — `Swashbuckle.AspNetCore.Cli` 6.9.0 added as a local tool in `.config/dotnet-tools.json` alongside the existing `dotnet-stryker`. Local extraction works after `dotnet tool restore`:

  ```powershell
  dotnet swagger tofile --output openapi/<service>.json `
    Services/<service>Api/Planora.<Service>.Api/bin/Release/net9.0/Planora.<Service>.Api.dll v1
  ```

- **CI workflow `.github/workflows/openapi.yml`** — triggers on PRs touching `BuildingBlocks/**`, `Services/**`, `GrpcContracts/**`, `.config/dotnet-tools.json`, `Directory.Packages.props`, or this workflow itself. Provides Postgres + Redis + RabbitMQ as GitHub Actions services so the boot path completes deterministically (Redis/RabbitMQ failures degrade gracefully but providing both keeps timing predictable). Matrix-fans across the five HTTP services (auth, category, todo, messaging, realtime). Each artifact passes a `jq -e '.openapi and .info.title and .paths'` validation before upload; a malformed document fails the job rather than shipping as a zero-byte file. Per-service artifacts have 30-day retention.

- **Invariant** — `INV-API-3` codifies the convention: services do not call `services.AddSwaggerGen()` directly; the OpenAPI surface is the CI artifact, not a runtime endpoint exposed in production.

- **Docs** — `docs/INVARIANTS.md`, `docs/testing.md`, `docs/deployment.md`, `docs/codebase-map.md`, `docs/ROADMAP.md` reflect the new surface; the previous "OpenAPI artifact" confirmed-gap row is removed (closed).

Verification: `dotnet build Planora.sln -warnaserror` remains 0/0. Tests are 711/711 (no change in count — the new wiring is exercised by the existing `AuthApiConfigurationTests`, which pinned both the `Info.Version = "v1.0.0"` semantic version and the bearer security scheme; the test caught the initial refactor's conflation of the route version and the info version and was fixed before merge).

### Phase 2 / Phase 3 entry-point — CSRF coverage ADR, per-user rate limit, SLOs, caching doc (2026-05-26)

Two coordinated commits land the lowest-risk Phase 2 / Phase 3 entries and a full documentation hardening pass. Backend `dotnet build -warnaserror` remains clean (0/0); tests are 711/711 (was 703/703, +8 new partition-key tests).

- **Per-user rate-limit partition** (`3de9a3b`, Phase 3 T3.7): `ServiceCollectionExtensions.PartitionKey` now resolves to `u:<sub>` for authenticated requests and `ip:<address>` for anonymous, with the literal `anon` as the fallback when no remote IP is available. The previous IP-only model collapsed every user behind a shared NAT (corporate proxy, mobile carrier CGN, household router) into one bucket. The two namespace prefixes (`u:` and `ip:`) prevent any user id text from ever colliding with a real IP in the Redis key space. Eight unit tests in `tests/Planora.UnitTests/Services/Infrastructure/RateLimitPartitionKeyTests.cs` pin the precedence down.

- **ADR-0005 — CSRF middleware is bounded to Auth API** (Phase 2 T2.6): closed-form record documenting why CSRF middleware is intentionally registered only on Auth API. Auth is the only service that accepts a cookie credential (the refresh token, path-scoped to `/auth/api/v1/auth`); the four other services are bearer-only and have no CSRF surface. `withCredentials: true` on the frontend axios clients is correct because the refresh-cookie path scoping at the server side guarantees the cookie never reaches non-Auth services. The ADR enumerates the two rejected alternatives (register everywhere; drop `withCredentials` per-axios-instance) and locks the future contract: any new service that adds cookie-based auth must add the middleware in the same change.

- **New `docs/observability.md`** entry was already cross-linked; this audit adds the operational supplements:
  - **`docs/slo.md`** — baseline SLO catalogue with PromQL definitions: Gateway availability (≥99.5% / 28d), authenticated read p95 (≤400 ms), login p95 (≤800 ms), outbox freshness p95 (≤60 s), realtime fan-out (provisional). Includes the error-budget policy.
  - **`docs/caching.md`** — single reference for every cached resource, TTL convention, invalidation rules (outbox-driven, idempotent), and explicit "what is NOT cached, and why" list.

- **`docs/OPERATIONS.md` runbook expansion**: now includes the three-probe health surface, deployment commands (tag push + `gh workflow run` reroll), Migrator operations (local + Fly machine run), observability activation, and an Incident Pointers table that covers `/health/ready` 503s, CD pipeline failures, migration failures, outbox backpressure, gRPC service-key mismatch alerts, CSRF spikes, and silent Loki.

- **`docs/ROADMAP.md` refresh**: replaces the pre-2026-05-26 snapshot with the current state — Phase 0 / Phase 1 closed, Phase 2+ confirmed-gaps table, master-plan-ordered recommendations with P1 / P2 / P3 / P4 priority labels, and the Phase-1 follow-ups that await external accounts (Grafana Cloud, Fly.io, Postgres provider). Now references ADR-0005.

- **`docs/glossary.md` extension**: thirty new terms covering OpenTelemetry / OTLP / Grafana Cloud / Loki / Fly.io / `fly.toml` / FLY_API_TOKEN / Cosign / CycloneDX SBOM / Dependabot / k6 / SLI / SLO / Error budget / RED metrics / Stryker.NET / `INV-XYZ-N` / ADR / BuildingBlocks / ConfigurationValidator / PlanoraMetrics / Planora.Migrator / Rate-limit partition key / Security stamp / Trace context / TryAddLokiSink / Verify-Phase1-Prereqs.ps1.

- **`docs/faq.md`**: license answer updated (no longer MIT), deployment guide answer rewritten around Fly.io, three new entries (CSRF coverage rationale, observability activation, prereq verification script).

- **`docs/getting-started.md`**: health-endpoint table extended with the `/health/live` + `/health/ready` split and the intentional-503-on-readiness note.

- **`docs/index.md`**: documentation map adds the new operational docs.

### Phase 1 closure — Grafana Loki + Fly.io CD + frontend OTel propagation (2026-05-26)

Three coordinated commits close the remaining Phase 1 work that does not require external account registration. Everything is **no-op-safe**: nothing exporters, deploys, or ships logs until a single secret is set per integration. Backend remains `dotnet build -warnaserror` clean (0/0) with 703/703 tests passing (+6 new Loki tests on top of the previous 697); frontend 360/360 tests pass (+9 new traceparent tests on top of 351).

- **Grafana Loki Serilog sink** (`8c092d0`): `BuildingBlocks.Infrastructure.Logging.SerilogConfiguration.TryAddLokiSink` registers a `Serilog.Sinks.Grafana.Loki` 8.3.0 sink when `LOKI_URL` (or `Serilog:Loki:Url`) is configured. Both the `WebApplicationBuilder` and `IHostBuilder` Serilog entry points call the same helper; basic-auth credentials are accepted from `LOKI_USER` / `LOKI_TOKEN` (or the matching config keys). Labels emitted: `service_name`, `environment` — cardinality is intentionally bounded. Six new unit tests cover the false/true return contract, env-var fallback, credential acceptance, and the argument guards; the `EnvironmentScrub` helper isolates each test from the CI runner's ambient `LOKI_*` state. Documented as `INV-OBS-7`.

- **Fly.io CD pipeline + bootstrap automation** (`fbe043b`): new `.github/workflows/cd.yml` triggers on `v*` tag pushes and `workflow_dispatch`, running preflight → migrate (`flyctl machine run --rm planora-migrator -- --all`) → service rollout (`auth → category → todo → messaging → realtime`, strictly serial via `max-parallel: 1`) → gateway → `/health/ready` smoke. Single-flight via `concurrency: cd-fly-prod` with `cancel-in-progress: false`. Fails fast with an actionable error message when the `FLY_API_TOKEN` repository secret is missing. New `deploy/fly/setup.ps1` idempotently runs `flyctl apps create` for every manifest; `deploy/fly/set-secrets.ps1` reads a gitignored `deploy/fly/.env.fly` and stages the per-app secret matrix via `flyctl secrets set --stage` (with a `-DryRun` mode); `deploy/fly/.env.fly.example` is the annotated template. `scripts/Verify-Phase1-Prereqs.ps1` is a read-only checker covering flyctl auth, per-app existence, the five mandatory secrets per app, the local `dotnet build -warnaserror` state, and the `FLY_API_TOKEN` GitHub repository secret. `.gitignore` excludes `deploy/fly/.env.fly` (the example template stays via explicit re-include).

- **Frontend W3C traceparent propagation** (`5bd6e83`): new `frontend/src/lib/trace.ts` ships a 50-line in-bundle W3C trace-context generator (no OpenTelemetry SDK dependency — `@opentelemetry/sdk-trace-web` would have added ~80 KB to the bundle for a small need). The axios request interceptor in `frontend/src/lib/api.ts` now sets `traceparent: 00-<32 hex>-<16 hex>-01` on every outbound request that does not already carry one. The backend `AddPlanoraTelemetry` pipeline extracts the context through the AspNetCore instrumentation, so frontend → gateway → service → DB spans roll up into a single trace as soon as `OTEL_EXPORTER_OTLP_ENDPOINT` is set on every Fly app. Nine new unit tests cover trace-id / span-id shape and uniqueness, `newTraceparent`, `traceparentForExistingTrace` reuse semantics, all-zero rejection, and `extractTraceId` null-safety for malformed input. Documented as `INV-OBS-8`.

- **New operational guide — [`docs/observability.md`](docs/observability.md)**: single reference for the entire observability surface. Covers the three signal pipelines, the end-to-end trace path, the five custom `PlanoraMetrics` instruments, activation walkthroughs for Grafana Cloud OTLP and Loki, suggested PromQL queries (Gateway RED / security signals / outbox health), four ready-to-paste alert rules, sensitive-data considerations (EF SQL capture, log redaction, probe traffic filter), and answers to the common operational questions. `docs/configuration.md`, `docs/deployment.md`, `docs/secrets-management.md`, `docs/INVARIANTS.md`, `docs/index.md`, `docs/codebase-map.md`, `README.md` all gain cross-references.

- **Bootstrap workflow documented in `docs/deployment.md`**: new "Bootstrap workflow — zero to deployable in three commands" section captures the exact sequence (`setup.ps1` → fill in `.env.fly` → `set-secrets.ps1` → `flyctl auth token | gh secret set FLY_API_TOKEN` → `Verify-Phase1-Prereqs.ps1`). Deployment artifacts table now lists every script and the CD workflow.

### License — relicensed to a restrictive source-available study-only license (2026-05-26)

- `LICENSE` is no longer MIT. The project is now published under a deliberately restrictive **Planora Source-Available License (Study-Only)**: the public is permitted to read, run on a personal machine, and quote short attributed excerpts of the source code; every other use — including but not limited to copying into another repository, forking publicly, deploying, distributing, sublicensing, integrating into another product or service, mirroring, repackaging, or using the code (in source or compiled form) as input to model training / fine-tuning / agent systems — requires prior written permission from the copyright holder. README license badge and the README License section were rewritten to match. This is **not** an open-source license; it is a "look but don't use" license.

### Phase 0 / Phase 1 engineering audit follow-through (2026-05-26)

Nine commits ship together as a single coordinated audit batch, deliberately additive: no service behavior change, every commit verified by `dotnet build -warnaserror` (0 warnings, 0 errors) and `dotnet test` (697/697 passed).

- **Runtime user uploads excluded from version control** (`1e06d4a`): `.gitignore` now excludes `Services/AuthApi/Planora.Auth.Api/wwwroot/avatars/` plus the generic `**/wwwroot/avatars/` and `**/wwwroot/uploads/` patterns so any future upload surface gets the same protection by default. Closes the path where avatar binaries could land in a PR diff after first upload.

- **Engineering guardrails baseline** (`7f80b44`): `.editorconfig` unifies charset/EOL/indent across the repo (LF for code, CRLF for `.cs`/`.ps1`, 4 spaces for C#, 2 for web). `.gitleaks.toml` extends the gitleaks default ruleset with Planora-specific detectors (`JwtSettings__Secret`, `GRPC_SERVICE_KEY`, `RABBITMQ_PASSWORD`, `Email__Password`, inlined Postgres/Redis passwords, generic high-entropy SECRET/TOKEN/KEY) and an allowlist for environment-variable interpolation forms. `docs/INVARIANTS.md` records closed-form architectural rules every reviewer is expected to uphold. A new `sbom` job in `.github/workflows/security.yml` emits CycloneDX SBOMs for the .NET solution (via the `CycloneDX` global tool) and the frontend npm tree (via `@cyclonedx/cyclonedx-npm`), uploaded as a 90-day-retention artifact.

- **Health probe split across all services** (`1bb1df2`): every service and the API Gateway now expose `/health/live` (process liveness — match checks tagged `live`), `/health/ready` (dependencies reachable — match checks tagged `ready`), and the aggregate `/health` (backwards-compatible — used by docker-compose). Wiring is centralized in `BuildingBlocks.Infrastructure.Extensions.HealthCheckExtensions.MapPlanoraHealthEndpoints`; services no longer call `MapHealthChecks` directly. The Gateway also drops a previously-shadowed duplicate `MapGet("/health", …)` that coexisted with `MapHealthChecks` and only worked because an earlier `UseWhen` short-circuit hid the ambiguity. Documented as `INV-OBS-4`.

- **Centralized OpenTelemetry across all services** (`3791212`): a single `TelemetryConfiguration.AddPlanoraTelemetry(IConfiguration, defaultServiceName)` extension in `BuildingBlocks.Infrastructure.Logging` wires traces (AspNetCore + HttpClient + Entity Framework Core) and metrics (AspNetCore + HttpClient + Runtime), tags requests with the standard resource attributes (`service.name`, `service.version`, `service.instance.id`, `service.namespace=planora`, `deployment.environment`), and registers the OTLP gRPC exporter **only when `OTEL_EXPORTER_OTLP_ENDPOINT` or `OpenTelemetry:OtlpEndpoint` is set** — when unset the pipeline runs in-process with no exporters, no background connections, no log noise, so this commit is safe to land in every environment. Independent `Tracing:Enabled` / `Metrics:Enabled` kill switches, `ConsoleExporter:Enabled` for local debugging, `Tracing:CaptureDbStatementText` for PII control. `/health*` paths are excluded from request tracing. The AuthApi-side `AddOpenTelemetryConfiguration` becomes a thin wrapper around the BuildingBlocks extension, preserving the exact signature the existing OpenTelemetryExtensionsTests and AuthApiConfigurationTests pin down. The unused `AddEnterpriseTelemetry` stub (hardcoded to `http://jaeger:4317`) was removed. Documented as `INV-OBS-5`; configuration keys catalogued in `docs/configuration.md` under "OpenTelemetry (Observability)".

- **Custom Planora metrics — CSRF, outbox, gRPC trust** (`a0450aa`, `d4f96c8`): `BuildingBlocks.Infrastructure.Observability.PlanoraMetrics` exposes a single shared `Meter("Planora.BuildingBlocks")` (auto-discovered by the wildcard meter subscription in `AddPlanoraTelemetry`) with five instruments — `planora.csrf.rejections{reason}` counter (`reason` ∈ {`missing_header`, `missing_cookie`, `mismatch`}), `planora.grpc.unauthenticated{reason}` counter (`reason` ∈ {`missing_key`, `short_key`, `mismatch`}), `planora.outbox.messages{outcome}` counter (`outcome` ∈ {`processed`, `failed`, `type_not_found`, `deserialize_failed`, `retry_exhausted`}), `planora.outbox.batch.duration` histogram (seconds), and `planora.outbox.message.age` histogram (seconds — the backpressure signal). `CsrfProtectionMiddleware` now returns a `(bool, reason)` tuple to populate the rejection tag; `ServiceKeyServerInterceptor` splits its reject branches so each rejection carries an actionable tag; `OutboxProcessor` records per-message lag, per-batch duration, and outcome counters across every terminal branch. Documented as `INV-OBS-6`; tag cardinality is finite and audited before merge.

- **Fly.io deployment manifests** (`a25999f`): eight `deploy/fly/*.fly.toml` manifests (gateway, auth, category, todo, messaging, realtime, outbox-worker, migrator) plus `deploy/fly/README.md`. Manifests are deployment templates — no secrets; secrets layer in via `flyctl secrets set`. Edge (`planora-gateway`) is always-on with request-count concurrency; internal services auto-stop on idle with request-count concurrency; `planora-realtime` is always-on with connection-count concurrency because SignalR holds long-lived sockets. Every app's probes point at `/health/live` and `/health/ready` introduced in `1bb1df2`. The `outbox-worker` and `migrator` manifests are reserved — their Dockerfile paths point at not-yet-existing projects so the naming and secret-set conventions are fixed before the workstreams land.

- **Planora.Migrator CLI + per-PR migration scripts artifact** (`f47c283`): new `tools/Planora.Migrator/` console project added to `Planora.sln`. CLI flags: `--all`, `--service <name>` (auth, category, todo, messaging), `--list-pending`, `--connection-string <override>`. Iterates the four DB-owning services in declaration order, instantiates each DbContext from a minimal DI graph (no Redis, no RabbitMQ, no HTTP), reports pending migrations, and either prints or applies them. Auth and Category DbContexts get a `NoOpDomainEventDispatcher` because their constructors require one but migrations never raise events. Exit codes: 0 success, 64 bad args, 70 one or more services failed. Multi-stage Dockerfile on `mcr.microsoft.com/dotnet/runtime:9.0` — no ASP.NET, no curl, no shell; non-root `USER appuser`. New `.github/workflows/migrations.yml` matrix-fans across the four services and uses `dotnet ef migrations script --idempotent` to attach one SQL artifact per service to every PR whose schema-relevant paths change. Replaces the unsafe "every service `Database.MigrateAsync()` at startup" pattern that races under HA. Documented as `INV-FLOW-4`. Services still auto-migrate at startup for now; the cutover happens when the CD pipeline lands.

- **k6 perf baseline + on-demand perf-smoke workflow** (`804c7a3`): new `perf/k6/` directory with shared helpers (`lib/api.js` — CSRF bootstrap, register, login) and two scenarios (`scenarios/login.js`: warmup 10s @ 1 VU → ramp 20s @ 5 VUs → steady 30s @ 10 VUs, thresholds `login p95<800ms` / `p99<1500ms` (steady), `csrf p95<200ms`, `http_req_failed<1%`; `scenarios/todo-list.js`: warmup 10s → steady 30s @ 10 VUs, thresholds `todo_list p95<400ms` / `p99<800ms`). Per-request `name:` tags and per-stage `stage:` tags let thresholds and downstream analysis slice by endpoint without grepping URLs. New `.github/workflows/perf-smoke.yml` runs on `workflow_dispatch` only (load tests are deliberately not on every PR) — stands up the full docker-compose stack, installs k6 from the official APT repo, runs the chosen scenario or all, uploads the k6 summary and raw JSON as a 30-day-retention artifact, then tears the stack down. Closes Phase 0 T0.1 from the off-repo master plan.

### Audit follow-up — correctness, config, and hygiene (2026-05-22)

- **Medium — soft-delete leak on `GetByIdAsync` (BuildingBlocks)**: the shared `BaseRepository.GetByIdAsync` queried by id only, while every sibling method filtered `!IsDeleted`; `TodoDbContext` has no global query filter, so a soft-deleted entity surfaced by id. Added the `!IsDeleted` predicate (`BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Persistence/BaseRepository.cs`).
- **Medium — soft-delete filter bypass on Auth `GetByIdAsync`**: AuthApi's own `BaseRepository.GetByIdAsync` used `FindAsync`, which bypasses EF Core global query filters entirely — a soft-deleted `User`/`Friendship` could be returned despite the configured `HasQueryFilter`. Switched to `FirstOrDefaultAsync` so the filter applies (`Services/AuthApi/Planora.Auth.Infrastructure/Persistence/Repositories/BaseRepository.cs`).
- **Medium — soft-deleted categories leaked through reads**: `CategoryDbContext` had no soft-delete query filter, so `GetByIdAsync`, `FindAsync`, `ExistsAsync`, `CountAsync` and `GetPagedAsync` returned/counted deleted categories. Added a global `HasQueryFilter` on `Category` (`Services/CategoryApi/Planora.Category.Infrastructure/Persistence/Configurations/CategoryConfiguration.cs`).
- **Medium — friendship-revocation share cleanup untestable and non-atomic**: `TodoRepository.RemoveSharesBetweenUsersAsync` issued two separate `ExecuteDeleteAsync` calls; `ExecuteDeleteAsync` is unsupported by the EF Core InMemory test provider, so the path was unverified, and a partial failure could leave shares removed in only one direction. Rewritten to load both directions in one query and remove them under a single `SaveChangesAsync` (`Services/TodoApi/Planora.Todo.Infrastructure/Persistence/Repositories/TodoRepository.cs`).
- **Low — no optimistic concurrency control**: `TodoItem`, `Category` and `Friendship` are mutable aggregates with no concurrency token, so concurrent updates were silently last-write-wins (the in-memory `if (Status != Pending)` guard on `Friendship` does not protect across transactions). Each now uses PostgreSQL's `xmin` system column as a concurrency token (configured as a shadow property, guarded by `Database.IsNpgsql()` so the InMemory test provider is unaffected — no schema column or migration required). The global exception handler already maps the resulting `DbUpdateConcurrencyException` to HTTP 409 (`Services/*/Infrastructure/Persistence/*DbContext.cs`).
- **Low — dead code removed**: `EventBus.cs`/`EventBusOptions.cs` (a `dynamic`-typed compatibility shim with ~14 empty `catch` blocks, never registered — `IEventBus` is always `RabbitMqEventBus`); `TodoHub.cs` (a SignalR hub that was never mapped and exposed client-callable `Notify*` methods taking an arbitrary `userId`); a `Realtime.Domain` → `BuildingBlocks.Infrastructure` project reference (a DDD layering inversion on a project with no source files); and a redundant second `AddGrpc()` in AuthApi `Program.cs`.
- **Low — config gaps**: `docker-compose.yml` now passes `GrpcSettings__ServiceKey` to `api-gateway`; the stale Category gRPC address `:5282` in TodoApi `appsettings.Docker.json` corrected to `:81`; `e2e.yml` actions pinned to commit SHAs; Dependabot gained the `docker` ecosystem; the unused `INCLUDE_ERROR_DETAIL` variable removed from the env templates and docs.
- **Tests**: four `RabbitMqStartupHostedService` tests were rewritten to await the first connection probe deterministically instead of assuming `BackgroundService.ExecuteAsync` runs synchronously inside `StartAsync`. New regression tests cover `GetByIdAsync` soft-delete behavior for the BuildingBlocks, Auth and Category repositories and the two-directional `RemoveSharesBetweenUsersAsync` cleanup. Backend: 701 tests pass; build is warning-clean under `-warnaserror`.

### Security tooling — CI scanning (2026-05-22)

- **CodeQL SAST**: `security.yml` now runs GitHub CodeQL static analysis for `csharp` and `javascript-typescript` with the `security-extended` query suite and buildless analysis (`build-mode: none`). Results are published as SARIF to the repository Security tab.
- **Trivy IaC scan**: a Trivy misconfiguration scan covering Dockerfiles and `docker-compose.yml` was added, with SARIF upload. Introduced in report mode (findings are surfaced, the job does not hard-fail) so the team can ratchet to enforcement once the baseline is clean.
- All workflow action references are pinned to commit SHAs, validated with `actionlint`.

### Distributed rate limiting (2026-05-22)

- **Phase 2 — Redis-backed rate limiter**: the previous `PartitionedRateLimiter` was strictly in-memory, so deploying every service behind a load balancer multiplied each configured limit by the replica count (a five-instance deployment effectively allowed `5×` the documented `login`, `register`, `auth` and global caps). `AddConfiguredRateLimiting` now takes an `IConfiguration` and, when `RateLimiting:Backend = Redis`, builds the global and named policies via `RedisRateLimitPartition.GetFixedWindowRateLimiter` from `RedisRateLimiting.AspNetCore`, sharing per-IP counters across every replica through Redis. With the setting absent (tests and local dev) the in-memory limiter is used unchanged, so no existing test exercises the new path. `docker-compose.yml` now sets `RateLimiting__Backend: Redis` on every service. Documentation (`docs/auth-security.md`, `docs/configuration.md`) reflects the two backends.

### Mutation testing (2026-05-22)

- Added Stryker.NET as a restorable local tool (`.config/dotnet-tools.json`) with `stryker-config.json` scoping a run to the security-critical hidden-shared-todo visibility helpers (`HiddenTodoDtoFactory`, `TodoViewerStateResolver`).
- The initial run scored 75% — five mutants survived in pure redaction logic, revealing branches the existing handler-level tests did not pin down. Added `HiddenTodoVisibilityTests.cs` with nine direct unit tests (owner vs. non-owner masking, `UserId` redaction, stranger/multi-recipient share detection, legacy global-hide inheritance) and exposed the `internal` helpers to the test project via `InternalsVisibleTo`. The mutation score for that logic is now 95.83%.
- Added a second scoped config `stryker-auth.json` for the auth security modules (`PasswordValidator`, `TwoFactorService`, `RecoveryCodeService`). The baseline of 65.70% revealed gaps on the length-policy and pattern-detection boundaries: there were no tests pinning down the minimum/maximum length thresholds, the `i <= length - n` loop bounds in `HasSequentialCharacters` / `HasRepeatingCharacters`, the three length tiers in `CalculatePasswordStrength`, or the 70% unique-char threshold. Added ten boundary tests covering each branch. The auth score is now 87.32%; the three remaining mutants are documented equivalent mutants (logger-only branches in HIBP and the `StringSetAsync` `keepTtl` parameter masked by `When.NotExists`). Both configs ignore the `string` mutator (cosmetic) and the auth config also ignores the `statement` mutator (logger-call removal — equivalent).
- `StrykerOutput/` is git-ignored; `docs/testing.md` documents how to run both configs.

### Architecture tests (2026-05-22)

- Added `tests/Planora.UnitTests/Architecture/ArchitectureTests.cs` using `NetArchTest.Rules`. The suite enforces the Clean Architecture / DDD dependency rule automatically: every `*.Domain` assembly is asserted to have no dependency on infrastructure concerns (`*.Infrastructure`, EF Core, ASP.NET Core, Npgsql, Redis, RabbitMQ, gRPC); `BuildingBlocks.Domain` must not depend on the Application or Infrastructure layers; and no `*.Application` project may depend on a sibling service's concrete Infrastructure project or on any Api host. A layering inversion like the one removed from `Realtime.Domain` now fails the build instead of passing review.
- Follow-up done in this audit pass: the shared messaging contracts have been relocated from `BuildingBlocks.Infrastructure.Messaging` to `BuildingBlocks.Application.Messaging` (see the next subsection).
- Remaining follow-up: `ICurrentUserContext` and `BusinessEventLogger` still live in `BuildingBlocks.Infrastructure`. Application handlers depend on `Infrastructure.Context`, which is why `BuildingBlocks.Infrastructure` itself is not yet in the Application architecture rule's forbidden list.

### Domain event dispatcher converged on a single implementation (2026-05-22)

- Removed the duplicate `Planora.BuildingBlocks.Infrastructure.IDomainEventDispatcher` interface and its MediatR-based implementation. The only dispatcher in the codebase is now `Planora.BuildingBlocks.Application.Messaging.IDomainEventDispatcher`, implemented by `Planora.BuildingBlocks.Infrastructure.Messaging.DomainEventDispatcher` (reflection-based: scans every registered `IDomainEventHandler<TEvent>`).
- Rewrote `CategoryDeletedDomainEventHandler` from `INotificationHandler<DomainEventNotification<…>>` to `IDomainEventHandler<CategoryDeletedDomainEvent>`. `Category.Application.DependencyInjection` now registers it explicitly under the new interface; `DomainEventNotification<T>` (no longer used) was deleted.
- `CategoryDbContext` and the design-time `CategoryDbContextFactory` now import the Application-layer dispatcher interface; the design-time stub implements both `DispatchAsync` overloads. The fully-qualified `: Planora.BuildingBlocks.Application.Messaging.IDomainEventDispatcher` workaround on `Infrastructure.Messaging.DomainEventDispatcher` was removed — the type now resolves cleanly via global usings.
- BB.Infrastructure DI keeps a single dispatcher registration; tests that mocked the old root interface (`DependencyInjectionContractTests`, `EfModelConfigurationTests`) were repointed to the Application interface.
- Build is warning-clean under `-warnaserror`; all 723 backend tests pass.

### Application layer fully isolated from Infrastructure (2026-05-22)

- `ICurrentUserContext`, `ICurrentUserService`, `IOutboxRepository`, `IOutboxProcessor`, `OutboxMessage`, `OutboxMessageStatus` and `DomainEventNotification<T>` were all relocated from `Planora.BuildingBlocks.Infrastructure.*` to the corresponding `Planora.BuildingBlocks.Application.*` namespaces (`Context`, `Persistence`, `Outbox`, `Messaging`). Implementations (`CurrentUserContext`, `CurrentUserService`, `OutboxProcessor`, `DomainEventDispatcher` and the per-service `OutboxRepository`) stay in Infrastructure.
- Removed the `services.AddScoped<IBusinessEventLogger, BusinessEventLogger>()` registration that each of the four service `Application/DependencyInjection.cs` files held: the Application layer no longer needs to know about the Serilog-based Infrastructure implementation. It is now registered once in `AddBuildingBlocksInfrastructure`.
- The Application-layer architecture rule is now the strict form: `Planora.BuildingBlocks.Infrastructure` is in the forbidden-namespace list alongside every service-specific `*.Infrastructure` and `*.Api`. No `*.Application` project depends on any Infrastructure or Api namespace; nothing slips through review.
- Build is warning-clean under `-warnaserror`; all 723 backend tests pass; markdownlint, frontend lint/type-check/test/build and the existing architecture suite stay green.

### Messaging contracts moved to the Application layer (2026-05-22)

- `IEventBus`, `IIntegrationEventHandler<T>`, `IntegrationEvent`, `IDomainEventDispatcher`, `IDomainEventHandler<T>` and the eight `*IntegrationEvent` types were moved from `Planora.BuildingBlocks.Infrastructure.Messaging` to `Planora.BuildingBlocks.Application.Messaging` (and `.Events`). Application handlers and consumers no longer cross the layering boundary just to publish or consume integration events.
- The RabbitMQ implementations (`RabbitMqEventBus`, `RabbitMqConnectionManager`, `IRabbitMqConnectionManager`) and `DomainEventDispatcher` stay in `BuildingBlocks.Infrastructure.Messaging`. `DomainEventDispatcher` now explicitly inherits from `Planora.BuildingBlocks.Application.Messaging.IDomainEventDispatcher` (fully qualified) because a pre-existing duplicate interface in the parent `BuildingBlocks.Infrastructure` namespace would otherwise win C# name resolution.
- Cross-cutting concern: the duplicate `Planora.BuildingBlocks.Infrastructure.IDomainEventDispatcher`/`DomainEventDispatcher` pair (MediatR-based) used only by `CategoryDbContext` is recorded as separate technical debt — converging on one dispatch mechanism is a future change.
- Global usings, `using` directives across 35+ files, `docs/overview.md` and `docs/architecture.md` updated. Build is warning-clean under `-warnaserror`; all 723 backend tests pass.

### Security — Phase 3 audit fixes (2026-05-22)

- **High — `IsDevelopmentEnvironment()` not testable via configuration**: `RequireHttpsMetadata` was gated solely on `ASPNETCORE_ENVIRONMENT`, which is not injectable in unit tests. `IsDevelopmentEnvironment()` now first checks `IConfiguration["IsDevelopment"]` (an explicit bool override used in tests and Docker overrides) before falling back to the env var. DI contract tests now pass the key as `"true"` without touching the environment (`Services/AuthApi/Planora.Auth.Infrastructure/DependencyInjection.cs`).
- **High — JWT ClockSkew corrected to zero**: ClockSkew was documented and asserted as `TimeSpan.Zero` across shared `JwtAuthenticationExtensions`, but AuthApi's `AddJwtAuthentication` still set it to 30 seconds. Corrected to `TimeSpan.Zero`; DI contract test assertion updated to match (`Services/AuthApi/Planora.Auth.Infrastructure/DependencyInjection.cs`).
- **High — `ChangeEmailCommandHandler` missing `ISecurityStampService` injection**: The security-stamp rotation added in Phase 2 was wired to the handler constructor but the handler unit test factory was never updated, causing a build error. Test factory updated to inject `Mock.Of<ISecurityStampService>()` (`tests/Planora.UnitTests/Services/AuthApi/Users/Handlers/UserSecurityHandlerTests.cs`).
- **High — `AddCommentCommandHandler` missing friendship gate**: Public-task comments were accessible to any authenticated user regardless of friendship. `AddCommentCommandHandler` now injects `IFriendshipService` and throws `ForbiddenException` when the commenter is neither the owner, a worker, nor a friend of the owner. Worker tests updated to set up `AreFriendsAsync = true`; a new `AddComment_ByNonFriendWithPublicAccess_ShouldThrowForbidden` test asserts the gate (`Services/TodoApi/Planora.Todo.Application/Features/Todos/Commands/AddComment/`, `tests/Planora.UnitTests/Services/TodoApi/Handlers/WorkersAndCommentsHandlerTests.cs`).
- **Medium — `BaseRepository.GetByIdAsync` using `FindAsync` (cross-scope lookup failure)**: `FindAsync` short-circuits through EF Core's identity map and returns `null` for entities saved by a different `DbContext` scope — a systematic bug that caused 404/500 responses on delete and update after create in integration tests. Replaced with `FirstOrDefaultAsync(e => e.Id == guidId)` which always queries the store, working correctly with all providers (`BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Persistence/BaseRepository.cs`).
- **Medium — `SoftDeleteByTodoIdAsync` used `ExecuteUpdateAsync` (InMemory incompatible)**: EF Core's InMemory provider does not support `ExecuteUpdateAsync`/`ExecuteDeleteAsync` bulk operations, causing `DeleteTodo` integration tests to return HTTP 500. Replaced with load-then-`MarkAsDeleted` pattern: loads all active comments for the todo and calls `comment.MarkAsDeleted(deletedBy)` on each, relying on the caller's `UnitOfWork.SaveChangesAsync()` to flush. Comment counts per todo are bounded, so the extra round-trip is negligible (`Services/TodoApi/Planora.Todo.Infrastructure/Persistence/Repositories/TodoCommentRepository.cs`).
- **Fix — `UnhandledExceptionBehavior` removed from MediatR pipeline**: DI contract test was asserting that `UnhandledExceptionBehavior` IS registered; it is intentionally NOT registered (global exception middleware handles unhandled errors). Test assertion changed from `Assert.Contains` to `Assert.DoesNotContain` (`tests/Planora.UnitTests/Services/Infrastructure/DependencyInjectionContractTests.cs`).

### Security — Phase 2 audit fixes

- **Critical — CSP nonce never applied**: the per-request CSP nonce was sent in the response header, but Next.js never received it (CSP was not on the request headers) and every route was statically prerendered, so the strict `script-src` blocked the framework's own inline scripts. The middleware now forwards the CSP on the request headers and the root layout opts every route into dynamic rendering, so Next.js stamps the matching nonce on all inline scripts (`frontend/src/middleware.ts`, `frontend/src/app/layout.tsx`).
- **High — CreateTodo owner spoofing**: `TodosController.CreateTodo` bound `CreateTodoCommand.UserId` from the request body, letting any authenticated user create todos owned by another account. The controller now nulls the field so the owner is always the JWT subject, matching `CategoriesController`/`MessagesController` (`Services/TodoApi/Planora.Todo.Api/Controllers/TodosController.cs`).
- **High — gRPC service-key auth incomplete**: only AuthApi validated the `x-service-key`. `ServiceKeyServerInterceptor` is now registered on the Todo, Category, Messaging, and Realtime gRPC servers as well; both interceptors reject keys shorter than 16 characters at startup (`Services/*/Program.cs`, `BuildingBlocks/.../Grpc/ServiceKey*Interceptor.cs`).
- **High — Data Protection key ring not persisted**: encrypted TOTP secrets became undecryptable after a container restart because the key ring was container-ephemeral. The key ring is now persisted to Redis under `Planora:Auth:DataProtection-Keys` (`Services/AuthApi/.../DependencyInjection.cs`).
- **High — access-token revocation only on AuthApi**: the password-change security stamp was checked only by AuthApi. A shared `SecurityStampValidator` is now invoked from the `OnTokenValidated` hook of every JWT-consuming service (Todo, Category, Messaging, Realtime), so a stolen token is rejected service-wide after a password change (`BuildingBlocks/.../Security/SecurityStampValidator.cs`).
- **Medium — JWT signing-key length not enforced**: the live AuthApi and shared consumer JWT paths now reject a `JwtSettings:Secret` shorter than 32 characters (`Services/AuthApi/.../DependencyInjection.cs`, `BuildingBlocks/.../Extensions/JwtAuthenticationExtensions.cs`, `Planora.ApiGateway/Program.cs`).
- **Medium — API Gateway gRPC clients missing service-key interceptor**: `Planora.ApiGateway` registered five gRPC clients without `ServiceKeyClientInterceptor`, so any call through them would be rejected by the downstream `ServiceKeyServerInterceptor`. `ServiceKeyClientInterceptor` is now registered as a singleton and wired into all five clients via `AddInterceptor<ServiceKeyClientInterceptor>()` (`Planora.ApiGateway/Extensions/ServiceCollectionExtensions.cs`). Note: the gateway currently routes exclusively via Ocelot HTTP and does not inject any of these clients; the fix is defensive.
- **Config**: `GRPC_SERVICE_KEY` is now passed to `realtime-api` in `docker-compose.yml` and documented in `.env.production.example`.
- **Tests**: added unit tests for `SecurityStampValidator` (revocation, claim parsing, fail-open), the gRPC `ServiceKey*Interceptor` pair (key validation, request rejection, and client header injection), and the `CreateTodo` owner-spoofing fix.

### Security — Phase 1 audit fixes

- **Critical — TOTP replay protection**: `TwoFactorService` previously discarded the `out long timeStepMatched` parameter, making it impossible to detect replay attacks within a 5-step window. Rewritten to capture the matched time-step and atomically record it in Redis (`SETNX totp:used:{userId}:{step}`, TTL=3 min). Service fails closed when Redis is unavailable. Interface updated to async `VerifyCodeAsync(string, string, Guid, CancellationToken)` (`Services/AuthApi/Planora.Auth.Infrastructure/Services/Authentication/TwoFactorService.cs`).
- **Critical — IDOR on `/friend-ids` and `/are-friends`**: Endpoints accepted any `userId` path parameter without comparing it to the caller's JWT `sub` claim. Added explicit ownership check; returns HTTP 403 on mismatch (`Services/AuthApi/Planora.Auth.Api/Controllers/FriendshipsController.cs`).
- **Critical — Soft-delete filter gap in TodoRepository**: Five query methods were missing `!t.IsDeleted`, exposing soft-deleted todos. Added filter to all five; `GetByUserId` intentionally unchanged (used by deletion cleanup consumer) (`Services/TodoApi/Planora.Todo.Infrastructure/Persistence/Repositories/TodoRepository.cs`).
- **High — Cookie `Secure` flag behind reverse proxy**: `AuthenticationController` used `Secure = HttpContext.Request.IsHttps` on all five cookie paths. Behind a TLS-terminating proxy this evaluates to `false`. Replaced with `SecureCookie = !_env.IsDevelopment()` via `IWebHostEnvironment` (`Services/AuthApi/Planora.Auth.Api/Controllers/AuthenticationController.cs`).
- **High — Revoked friends retained shared-todo access**: Friendship removal never cleaned up `TodoItemShare` rows, so ex-friends could still comment on shared todos. Added `FriendshipRemovedIntegrationEvent` published from `RemoveFriendCommandHandler`; new `FriendshipRemovedEventConsumer` in TodoApi removes stale share rows in both directions (`BuildingBlocks/…/Events/FriendshipRemovedIntegrationEvent.cs`, `Services/TodoApi/…/FriendshipRemovedEventConsumer.cs`).
- **High — JWT ClockSkew mismatch**: Auth service used 5-minute clock skew vs. 30 seconds in shared extension. Corrected to 30 seconds (`Services/AuthApi/Planora.Auth.Infrastructure/DependencyInjection.cs`).
- **High — `IsDevelopment` from freeform config key**: `RequireHttpsMetadata` was gated on a config key that could be set by accident. Changed to read `ASPNETCORE_ENVIRONMENT` directly.
- **High — Notification type injection**: `SendNotification` accepted arbitrary strings as notification type, allowing injection into connected SignalR sessions. Added static `AllowedNotificationTypes` allowlist; unknown types → HTTP 400 (`Services/RealtimeApi/Planora.Realtime.Api/Controllers/NotificationsController.cs`).
- **High — Next.js `serverActions.allowedOrigins` misconfiguration**: Both branches of the ternary evaluated to `[]`. Fixed so `localhost:3000` is only allowed in development (`frontend/next.config.js`).
- **Medium — PII in application logs**: Email addresses removed from INFO/WARNING log messages across `AuthenticationController`, `LoginCommandHandler`, and `RegisterCommandHandler`; one duplicate-email warning retains only the email domain.
- **Medium — `isAuthenticated` persisted to sessionStorage**: After page reload, rehydration restored `isAuthenticated: true` with no `accessToken`, creating a false-positive window before `restoreSession()` ran. Removed from `partialize`; flag now starts `false` on rehydration (`frontend/src/store/auth.ts`).

### Known security limitations (tracked, not yet fixed)

- **Medium — `style-src 'unsafe-inline'` in production CSP**: `script-src` is now nonce-based, but `style-src` still allows `'unsafe-inline'` because Tailwind and Next.js inject critical CSS as inline `<style>` tags during SSR (`frontend/src/middleware.ts`). Removing it requires nonce/hash support for inline styles.
- **Medium — token blacklist/security-stamp checks fail open on Redis outage**: `TokenBlacklistFilter` and `SecurityStampValidator` return "not revoked" if Redis is unavailable, trading strict revocation for availability. Documented trade-off.
- **Low — gateway gRPC clients unused**: `Planora.ApiGateway` registers five gRPC clients (and `AuthGrpcClient`) that are not currently injected anywhere; the gateway routes requests via Ocelot HTTP. Clients now carry `ServiceKeyClientInterceptor` (see Phase 2 fixes above) so they are ready if active use is added.

### Security — prior fixes

- Fixed: `GlobalLimiter` was commented out in `AddConfiguredRateLimiting()`, leaving all data endpoints without rate limiting. Replaced with a working `PartitionedRateLimiter` (100 req/min per IP) so every service has a baseline cap without requiring per-controller annotations (`BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/ServiceCollectionExtensions.cs`).
- Fixed: `NotificationHub.Subscribe()` accepted any arbitrary group string, allowing a user to subscribe to channels of other users. Added a static `AllowedTopics` whitelist `{system, announcements, todos}`; requests for other topics are rejected with a warning log (`Services/RealtimeApi/Planora.Realtime.Infrastructure/Hubs/NotificationHub.cs`).
- Fixed: All 6 service `Program.cs` files contained copy-pasted inline lambdas setting weaker `style-src 'unsafe-inline'` CSP headers. Added `UseSecurityHeaders()` extension method to `SecurityHeadersMiddleware` and replaced all inline lambdas with the single shared, stricter implementation.

### CI / CD

- `dotnet build` now passes `-warnaserror` flag; warnings are treated as errors in Release builds (`.github/workflows/ci.yml`).
- Frontend CI switched from `rm -f package-lock.json && npm install` to `npm ci` with correct `cache-dependency-path: frontend/package-lock.json` for reproducible installs (`.github/workflows/ci.yml`, `.github/workflows/e2e.yml`).
- E2E workflow gained `permissions: contents: read` and `concurrency` group with `cancel-in-progress: true` (`.github/workflows/e2e.yml`).
- Added `permissions: contents: read` (minimum principle) and `security-events: write` to GitHub Actions workflows.
- Added `concurrency` groups to cancel duplicate in-progress runs on the same branch.
- Added `timeout-minutes` to every CI job (10 min docs/security, 15 min frontend, 20 min backend).
- Extended push triggers to include additional development branches.
- Added `github-actions` ecosystem to Dependabot so action version references are kept up to date automatically (`.github/dependabot.yml`).

### Tests

- Vitest coverage thresholds enforced: lines/functions/statements ≥ 85 %, branches ≥ 80 % — CI now fails if coverage drops below these baselines (`frontend/vitest.config.ts`).
- Added `frontend/src/test/components/worker-and-comments.test.tsx` with 36 tests covering `WorkerJoinButton` (all 4 render states, pending/debounce, hover callbacks) and `TaskComments` (load/empty/render, add/edit/delete CRUD, keyboard shortcuts, time-display branches, pagination). Frontend branch coverage: 81.88% → 85.11%.

## [1.0.0] — 2026-05-10

### Highlights

First public release of Planora — a .NET 9 microservice backend with a Next.js 15 frontend for personal productivity management.

## 0.1.0 — 2026-04-24

### Frontend — Visual Design

- Added `TopologyBackground` canvas component (`frontend/src/components/backgrounds/topology-background.tsx`): animated off-white marching-squares contour field applied globally to every page via the root layout.
  - Scalar field built from three overlapping sine/cosine waves; 9 contour levels rendered with a single `beginPath/stroke` per level for efficiency.
  - Cursor ripple distortion via passive `pointermove` listener on `window`; click ripple rings via `pointerdown`.
  - Ambient blobs (warm + cool radial gradients) pre-rendered once into an offscreen `HTMLCanvasElement` and blitted per frame.
  - DPR-aware canvas resize: pixel ratio capped at ×2, `alpha: false` context, `setTransform` scale — saves ~15–20 % render time on hi-DPI screens.
  - Adaptive grid: 32/42/52/60 cells depending on viewport width; FPS watchdog auto-lowers grid by 10 if average drops below 40 fps over the first 60 frames.
  - Pauses automatically on hidden tab (`visibilitychange`), offscreen canvas (`IntersectionObserver`), and `prefers-reduced-motion: reduce` (single static frame).
  - `aria-hidden="true"`, `pointer-events-none`, `fixed inset-0 -z-10` — purely decorative, never intercepts clicks.
- Added `TopologyLayer` client wrapper (`frontend/src/components/backgrounds/topology-layer.tsx`) — a `lazy`-loaded `Suspense` boundary imported once in the root layout.
- Extended `PageBackground` with optional `variant?: "static" | "topology"` prop for opt-in per-component use.
- Updated root layout body background from `bg-white` to `bg-[#f8f7f4]` (matches canvas base color — eliminates FOUC flash).
- Refreshed landing page copy: updated hero headline, subheading, badge text, feature card descriptions, and footer line.
- Landing page feature cards and nav updated with glass morphism tokens (`bg-white/50 backdrop-blur-sm`, `border-white/60`) for visual coherence with the animated canvas beneath them.

### Documentation

- Rebuilt the documentation structure around a central docs index.
- Added detailed guides for overview, getting started, configuration, architecture, codebase map, features, API, database, security, testing, deployment, development, troubleshooting, FAQ, and glossary.
- Clarified confirmed behavior around Next.js 15, httpOnly refresh cookies, CSRF, hidden shared todo redaction, gateway routes, database ownership, and local Docker/startup configuration.
- Added production deployment baseline, secret management guide, and production environment template.
- Added a public security disclosure policy that uses GitHub Private Vulnerability Reporting.

### CI / QA

- Added markdownlint and offline Markdown link checks to CI.
- Added Docker-backed Playwright e2e coverage for auth, email verification, friendship, shared todos, and hidden viewer preference behavior.
- Excluded generated Playwright e2e specs from Vitest unit-test discovery.

### Repository Hygiene

- Added repository rules for documentation synchronization after behavior/config/test changes.
- Ignored AI/agent-local state, generated build artifacts, `tsconfig.tsbuildinfo`, and generated EF `Migrations/` folders.
- Expanded repository hygiene ignores for nested assistant/tooling state, MCP config, local assistant prompts, and generated chat/history artifacts.
- Removed tracked personal development settings, Obsidian workspace/plugin state, frontend build output, frontend TypeScript build info, and generated EF migration files.
- Hardened `.dockerignore` so local agent/editor state, tests, docs, build artifacts, and generated migrations stay out of Docker build contexts.
- Bound RabbitMQ AMQP to `127.0.0.1:5672` in local Compose and added a runtime contract assertion for the localhost binding.
- Replaced a JWT-shaped test fixture with a non-token invalid bearer value to reduce false positives in secret scanners.
- Added database startup fallback that creates schema from the current EF model when no user-owned migrations exist.

### Project Metadata

- Added MIT license.

[1.0.0]: https://github.com/4Keyy/Planora/releases/tag/v1.0.0
