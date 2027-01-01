# Planora Design System

Planora uses ink on paper. The floating bar keeps your place, the ink check
records a completion and the same task opens into its editor. Those three
gestures give the interface its character. Keep the text, the pointer target
and the reader's place steady while the object changes.

Start with the [screen map](#screen-map) to find the action and its return path.
Use [colour and state](#graphite-and-state) to distinguish a selection from
keyboard focus, [interaction timing](#interaction-timing) to choose a transition,
and the [review sequence](#review-sequence) to check a change in context.

| Thing | File |
|---|---|
| The tokens | `frontend/src/lib/design-tokens.ts` |
| The Tailwind theme, derived | `frontend/tailwind.config.ts` |
| CSS variables for inline styles | `frontend/src/app/globals.css` |
| Motion, derived from the tokens | `frontend/src/lib/animations.ts` |
| The rules, enforced | `frontend/src/test/quality/design-tokens.contract.test.ts` |

> The graphite palette and screen map reflect the source on 2026-12-31.
> Contrast ratios are calculated from the specified solid colours. Browser
> counts, bundle sizes, CLS/LCP values and defect totals quoted below belong to the
> earlier fixture-based UI audit. This documentation pass did not repeat that matrix.
> Keep the commit, date, command and environment with every measurement.
> Rerun the [interface checks](../tools/ui-audit/README.md) before relying on old figures.

---

<!-- contents:start -->
## Contents

- [Screen map](#screen-map)
- [1. The five rules](#1-the-five-rules)
- [2. Colour](#2-colour)
- [3. Type](#3-type)
- [4. Space](#4-space)
- [5. Shape](#5-shape)
- [6. Elevation](#6-elevation)
- [7. Layers](#7-layers)
- [8. Motion](#8-motion)
- [9. Choreography](#9-choreography)
- [10. Control sizing](#10-control-sizing)
- [11. Accessibility floor](#11-accessibility-floor)
- [12. Primitives](#12-primitives)
- [13. The two devices](#13-the-two-devices)
- [14. Words](#14-words)
- [15. Showing data](#15-showing-data)
- [16. Anatomy: the task card](#16-anatomy-the-task-card)
- [17. Failure modes this system is built against](#17-failure-modes-this-system-is-built-against)
- [18. Extending the system](#18-extending-the-system)
- [See also](#see-also)
<!-- contents:end -->

## Screen map

Use these acceptance criteria when changing a screen. Each row describes
the main action, the motion that explains it and what to verify on return.

| Surface | First read and main action | What moves | What must survive |
|---|---|---|---|
| Home and sign-in | See a working example, then continue to sign-in or recovery | The example changes inside its frame. The recovery marker follows the current step | The sign-in frame, field labels and a usable next action with motion reduced |
| [Navigation](#the-app-shell) and search | Find the current destination or type a query | The ink drop moves between primary tabs. The menu unfolds at its trigger | First keystroke, current result and a clear way back to the trigger |
| Dashboard | Read the personal count, then inspect a deadline or a day | The headline and weekly bars arrive once. Only changed quantities update afterwards | The active list has its own count, including shared tasks. A failed request never looks like zero |
| Tasks and categories | Scan deadlines and audience, create a task or open its card | The check draws, neighbours close a gap and a card expands into its editor | Task identity, filter, scroll position and a visible destination after deletion |
| Branch and comments | Read the task, follow a quote or reply | A short mark locates the source. A new message follows the reader only at the end of the list | The draft, reading position and current revision of every visible quote |
| [Insights](#dashboard-and-insights) | Choose a period, select a date and inspect its tasks | Bars grow from the baseline. Date labels, values and hit areas stay fixed | The selection, address, detail heading and rows agree after a refresh or midnight |
| [Focus](#focus-and-the-weekly-plan) | Read the active task and clock, then pause, switch or plan | The plan fill follows completed tasks. The clock uses steady, equal-width digits | The timer keeps its place during a period change. A draft survives a background refresh within its session |
| [Chats](#conversations-and-links) | Find a person, read the thread and reply | A match gets a local outline. A quote takes the reader to the original and back | Search, draft, attachment and delivery status stay distinguishable through a retry |
| Profile and Connect | Find a setting, manage friends or show a one-time code | Profile sections arrive as reached. The code changes in its own frame | Anchor targets clear the bar. A code with unknown validity stays hidden |

On a phone, follow the same reading order in one column. Keep the next action
beside its result. On a wide screen, pair a chart with its selection or a timer
with its plan. A second column should shorten the distance between a decision
and its consequence. Preserve that order in the DOM for keyboard navigation.

## 1. The five rules

These are the constitution. Each is enforced by a named test, and each exists because
something measurably went wrong without it.

| # | Rule | Why | Enforced by |
|---|---|---|---|
| 1 | No colour literal in a component | 441 uses across 98 distinct values, none of them coordinated | `rule 1 — no colour literal in a component` |
| 2 | No text below 12px | 47% of the product's text sat under the floor: 9px ×57, 10px ×729, 11px ×573 | `rule 2 — no text below 12px` |
| 3 | Four font weights, and exactly four loaded faces | A weight with no file behind it gets a synthetic, smeared face and no error | `rule 3 — four font weights, and four loaded faces` |
| 4 | Shared focus styles and ≥3:1 indicator contrast | The earlier audit found faint or suppressed indicators; field-specific shapes now share `globals.css` | `rule 4 — one focus indicator, clearing 2.4.11` (legacy test title; corrected criterion mapping below) |
| 5 | Priority is never encoded by hue alone | Five priority hues collapse under deuteranopia — OKLab distance 0.049 between the two lowest, below the just-noticeable threshold | `rule 5 — priority is never encoded by hue alone` |

### The `@colour-data` exemption

The exemption covers values that describe stored data, example data or a
colour space. Keep this boundary small so a palette change never rewrites
a person's category choices.

| File | What the colours are |
|---|---|
| `components/todos/edit-todo-modal/utils.ts` | Category swatches. A saved choice belongs to the user and survives theme changes |
| `lib/notifications/types.ts` | Notification identity. Messages, replies and new subtasks use graphite tones with different glyphs. Completion and review use their own state marks |
| `lib/demo/state.ts` | Example category colours used by the sandbox |
| `lib/utils.ts` | WCAG luminance coefficients and sRGB transfer breakpoints, used to decide ink over a user's chosen colour. |
| `components/todos/edit-todo-modal/color-picker.tsx` | The six primaries of the HSL wheel. Coordinate space, not a palette. |
| `lib/icon-map.ts` | Category icon names. The starting swatch for a new category comes from `components/categories/category-look.tsx` |

Keep an `@colour-data` marker beside each definition with its reason.
Consumers such as `components/notifications/notification-badge.tsx` may
mention the marker when explaining the tint they receive. They still use
the shared elevation, spacing, focus and motion tokens.

---

## 2. Colour

The interface uses a neutral scale from paper through graphite to ink.
Reserve red, amber and green for meaning. Category colours belong to the
person who chose them. Keep those colours intact when the theme changes.

### Ink — text and marks

| Token | Value | Contrast on paper | Use for |
|---|---|---|---|
| `ink` | `#171717` | 17.93:1 | Primary text |
| `ink-muted` | `#525252` | 7.81:1 | Secondary text, and the **minimum** for anything under 14px |
| `ink-subtle` | `#737373` | 4.74:1 | Muted text at 14px and above. The floor for body copy |
| `ink-faint` | `#a3a3a3` | 2.52:1 | **NON-TEXT ONLY** — dividers, inactive icons, decorative strokes |

`ink-faint` fails 1.4.3 at any size. `text-ink-faint` is never correct. Note that
`gray-400` is the same `#a3a3a3`: using it as a text colour is the same defect wearing
a different name, and nine places did exactly that.

### Line — borders

| Token | Value | Contrast | Use for |
|---|---|---|---|
| `line` | `#e5e5e5` | 1.26:1 | Card and section borders. Decorative, never an affordance |
| `line-strong` | `#767676` | 4.54:1 | Form-control borders — clears 1.4.11's 3:1 for UI components |

A border a user is meant to aim at is `line-strong`. A border that merely separates two
regions is `line`.

### Paper — surfaces, and the reverse ramp

| Token | Value | Note |
|---|---|---|
| `paper` | `#ffffff` | The page |
| `paper-sunken` | `#fafafa` | Recessed fills, plates, inactive tabs |
| `paper-raised` | `#ffffff` | Cards over `paper-sunken` |
| `paper-muted` | `#e5e5e5` | Text **on** an ink surface — 14.23:1 on ink |
| `paper-subtle` | `#a3a3a3` | Muted text on an ink surface — 7.11:1 on ink |

Use the reversed ramp on dark surfaces such as the toast stack.
Reusing `ink-muted` on `#171717` measured 2.29:1, which is why `paper-muted` and
`paper-subtle` exist as their own tokens rather than as opacity on white.

### Semantic colour

| Token | Value | Contrast | Means exactly |
|---|---|---|---|
| `accent` | `#262626` | 15.13:1 on paper | Graphite for links, selected controls and the shared-task frame |
| `accent-surface` | `#ededed` | 1.17:1 against paper | A quiet fill behind a separate selection cue |
| `accent-ink` | `#ffffff` | 15.13:1 on accent | A label or icon on solid graphite |
| `alert` | `#b91c1c` | 6.47:1 | Time-critical tasks, failed actions and destructive confirmations |
| `alert-surface` | `#fef2f2` | — | Background behind alert content |
| `positive` | `#15803d` | 5.02:1 | Confirmation. State, never decoration |
| `positive-surface` | `#f0fdf4` | — | Background behind positive content |
| `warn` | `#a16207` | 4.92:1 | Approaching a limit, unverified email |
| `warn-surface` | `#fffbeb` | — | Background behind warn content |
| `focus` | `#0a0a0a` | 19.80:1 | The focus indicator, everywhere. Declared once, in `globals.css` |

**A `-surface` token is a background.** It is never a text or icon colour. The rule is
mechanical: if a token's name ends in `-surface`, `text-*` and icon `color` are wrong.

### Graphite and state

Keep application accents neutral across navigation, links, charts, native
controls, reply highlights and notification marks. Avoid a blue wash, glow
or ring on hover, focus and selection. Leave forced colours to the operating
system. A person's chosen category swatch or an image may contain any hue.
Keep that hue on the identifying mark. A task in a sky-coloured category
gets the same neutral shadow as its neighbours, including in search previews.

Start a new category in graphite. Show the default explicitly in the
swatches. Keep the dialog, focus indicator and primary action neutral.
When a person picks a colour, update the sample and icon together. Reopening
a saved category must show the exact saved choice. On a narrow screen, leave
enough room for both field prompts before adding a decorative icon.

Graphite and primary ink are only **1.18:1** apart. On a selected surface,
`accent` reaches **12.93:1** and `ink-muted` reaches **6.67:1**. Use these for
text there. `ink-subtle` falls to **4.05:1** on that fill. Recalculate the
actual composite when layering translucent colours.

| State | Visible cue at rest | On interaction |
|---|---|---|
| Link within text | Underline with a clear offset | Darken the rule on hover. Retain the shared focus indicator |
| Current destination | Solid ink shape and paper label, or a current mark in a menu | Move the marker once. Hover on another target leaves the current one legible |
| Selected day or filter | Underline, outline or check together with the fill and pressed state | Keep the mark after focus moves to the result |
| Keyboard focus | Shared outline with a light halo, or the field's own focus shape | Move immediately with the keyboard. Leave the existing selection visible |
| Shared or urgent task | Frame plus audience or deadline text | Keep the frame visible inside a selection outline |
| Pending, failed or accepted | Stable action width and a short status in words | Preserve the draft during uncertainty. Show a recovery action next to the status |

Highlights announce a location. Keep the target text readable throughout the
flash, including the brightest frame. In a chart, give every segment a named
row and count. The order of the rows must match the order of the segments.

### The neutral ramp

`gray-50` through `gray-900` exists because it is genuinely well-spaced, and the
semantic tokens are drawn from it. **Use the semantic names in components.** A
`gray-*` class in a component is a value that has lost its reason.

```text
50  #fafafa   150 #eeeeee   300 #d4d4d4   500 #737373   700 #404040   900 #171717
100 #f5f5f5   200 #e5e5e5   400 #a3a3a3   600 #525252   800 #262626
```

---

## 3. Type

One family: **Plus Jakarta Sans**, loaded in exactly four weights across the `latin`
and `latin-ext` subsets — eight font files, 232 KB.

### The scale

| Token | Size | Line height | Tracking | Use for |
|---|---|---|---|---|
| `caption` | 12px | 16px | 0 | Metadata, eyebrow labels, counters. **The floor** |
| `body-sm` | 14px | 20px | 0 | The product's default body |
| `body` | 16px | 24px | 0 | Long-form reading |
| `title-sm` | 20px | 28px | −0.01em | Card and section titles |
| `title` | 24px | 32px | −0.015em | Page titles |
| `display-sm` | 32px | 38px | −0.02em | Marketing sub-headings |
| `display` | 44px | 48px | −0.025em | Marketing headings |
| `hero` | 64px | 64px | −0.03em | The landing hero, once |

Tracking tightens as size grows. That is not decoration: at display sizes the default
letter-spacing reads as loose, and at 12px any negative tracking costs legibility.

### Weights

| Token | Value | Use for |
|---|---|---|
| `font-normal` | 400 | Body copy |
| `font-medium` | 500 | Emphasis inside body copy |
| `font-semibold` | 600 | Controls, labels |
| `font-bold` | 700 | Headings, numbers that matter |

These four are loaded and no others. Asking for a weight outside the scale costs a
**synthetic face**: the browser smears the nearest real weight and reports nothing.
One `font-weight: 900` in the colour picker asked for a face that has never existed in
this product.

**How they load.** The Latin faces go through `next/font/local` (`app/layout.tsx`), pointed at
the same `@fontsource` files: that preloads them in the document head and builds a fallback
from the font file's own metrics (`adjustFontFallback`). Loaded through the stylesheet alone,
they arrived a beat after first paint, the text drew in the system font, and the swap
re-wrapped the landing hero from four lines to three at 390 px — everything under it jumped
38 px up and back, CLS 0.016. A size-adjusted fallback could not have fixed it by itself: word
by word the two faces differ by −11% to +10%, so line breaks move whatever the average says.
The latin-ext faces still come from `@fontsource` under the plain family name, second in
`--font-sans`, and download only when an accented character appears.

### The eyebrow label

There is one, exported as `FIELD_LABEL_CLASS` from `components/ui/field.tsx`:

```text
text-caption font-semibold uppercase tracking-wider text-ink-muted
```

It uses `ink-muted` (7.81:1) rather than `ink-subtle` (4.74:1) because 12px uppercase is
the hardest combination to read and belongs well clear of the floor rather than on it.
Three different eyebrow styles existed before this — nobody could see the difference
while reading any one file.

---

## 4. Space

Ten steps on a 4px grid: `0 · 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64 · 96`.

The grid is the point. A value off the grid is a value someone eyeballed, and two
people eyeballing the same gap produce 14px and 18px.

---

## 5. Shape

| Token | Value | Use for |
|---|---|---|
| `rounded-none` | 0 | Full-bleed edges |
| `rounded-sm` | 8px | Chips, small controls |
| `rounded-md` | 12px | Buttons, inputs, menu items |
| `rounded-lg` | 16px | Cards |
| `rounded-xl` | 20px | Dialogs, sheets, large panels |
| `rounded-full` | 9999px | Avatars, pills, dots |

---

## 6. Elevation

Five levels, each **two-layered** so the shadow reads as depth rather than as blur: a
tight contact shadow plus a wide ambient one.

| Token | Value |
|---|---|
| `shadow-none` | `none` |
| `shadow-sm` | `0 1px 2px rgba(0,0,0,.04), 0 1px 3px rgba(0,0,0,.06)` |
| `shadow-md` | `0 2px 4px rgba(0,0,0,.04), 0 4px 8px rgba(0,0,0,.06)` |
| `shadow-lg` | `0 4px 8px rgba(0,0,0,.04), 0 12px 24px rgba(0,0,0,.08)` |
| `shadow-xl` | `0 8px 16px rgba(0,0,0,.06), 0 24px 48px rgba(0,0,0,.12)` |

Tailwind's own `shadow-sm/md/lg/xl/2xl` are **removed** in the config rather than
extended. They used to win 98 uses to 19 against this scale, simply by being the name
people reach for first.

The task editor builds its surfaces in inline style objects, where a class cannot reach, so
`globals.css` also exposes the scale as `--pl-shadow-sm/md/lg/xl` and the radii as
`--pl-radius-sm/md/lg/xl/full`. Its popovers, dialog and pinned note use those variables; they
used to re-type their own rgba stacks (`0 16px 40px rgba(0,0,0,0.12)…`, `0 30px 80px…`) and a
16px radius by number.

---

## 7. Layers

Eight named tiers. There are no numeric global z-index values in the product.

| Token | Value |
|---|---|
| `z-base` | 0 |
| `z-dropdown` | 1000 |
| `z-sticky` | 1100 |
| `z-overlay` | 1200 |
| `z-modal` | 1300 |
| `z-popover` | 1400 |
| `z-toast` | 1500 |
| `z-tooltip` | 1600 |

`toast` sits **above** `modal` deliberately: a message hidden behind the dialog that
triggered it is a message the user never receives.

**Local stacking is different and is fine.** A single-digit `zIndex` on one
absolutely-positioned child over its sibling inside the same component is ordinary CSS
and the scale has nothing to say about it. Ten and above is a claim about where an
element sits relative to the rest of the product, and that claim must come from the
scale. The contract test draws the line at 10.

---

## 8. Motion

Five duration tokens, three curves and four spring presets. Prefer `transform`
and `opacity` for animation. SVG strokes, layout projection and CSS field-focus
color/border/shadow transitions are explicit exceptions; compositor behavior still
depends on the browser, layers and surrounding content.

### Durations

| Token | Value | Use for |
|---|---|---|
| `instant` | 100ms | Colour change, press feedback |
| `fast` | 160ms | Tooltip, chip, inline error |
| `base` | 220ms | Modal, popover, toast, element move. **The default** |
| `slow` | 320ms | Bottom sheet, large layout change. The UI ceiling |
| `deliberate` | 480ms | **Non-UI only** — number roller, progress ring |

### Curves

| Token | Value | Use for |
|---|---|---|
| `ease-emphasized` | `cubic-bezier(.16, 1, .3, 1)` | Things **arriving**. Fast out, soft landing |
| `ease-standard` | `cubic-bezier(.4, 0, .2, 1)` | Things **moving** or resizing. Symmetric |
| `ease-exit` | `cubic-bezier(.4, 0, 1, 1)` | Things **leaving**. Accelerates away |

### Springs

| Token | Stiffness / damping | Use for |
|---|---|---|
| `SPRING_STANDARD` | 400 / 28 | Modals, cards, the droplet's width. Damping ratio 0.70: about 5% overshoot, the droplet's liquid settle |
| `SPRING_RESPONSIVE` | 416 / 20 | Chips, buttons. Matches a finger tap. Ratio 0.49 (17% overshoot): small travel only |
| `SPRING_GENTLE` | 260 / 24 | Presence, decorative. Floats into place. Ratio 0.74 (3%) |
| `SPRING_LAYOUT` | 400 / 40 | Travel — a surface growing out of a card, a pill becoming a circle, a list closing a gap. Critically damped (ratio 1.0): lands without passing its target, settles in about 0.3s |

### Entrance tiers

How a thing arrives on a page depends on its size: a large surface travels further and
settles longer than a pill, and neither should move like a line of text. Six tiers, in
`tokens.motion.entrance`, read by `components/animated/entrance.tsx` and played by `.enter`
in `globals.css` (§ 9.13 is the choreography):

| Tier | Rises | Scales from | Travel | Fade | Stagger | For |
|---|---|---|---|---|---|---|
| `hero` | 26px | 0.985 | 820ms | 440ms | 90ms | The page's dominant surface: the dashboard overview, the profile identity card, a branch |
| `panel` | 20px | 0.99 | 720ms | 400ms | 70ms | Full-width plates and section cards: New task, the filter, a settings card |
| `card` | 18px | 0.97 | 680ms | 360ms | 55ms | Cards in a grid |
| `row` | 12px | — | 600ms | 320ms | 40ms | Rows of a list, header rows, a form inside a card |
| `text` | 10px | — | 640ms | 380ms | 55ms | Eyebrows, titles, sentences, the words of a figure. Never scaled: scaled type shimmers |
| `chip` | 8px | 0.92 | 520ms | 260ms | 40ms | Pills, counters, small buttons, an avatar, a week's bar |

The travel runs longer than the ceiling in law 2 below, and that is not a contradiction.
On `emphasized` the travel is front-loaded: a `hero` is within 1.5px of its place at
410ms, and its fade — what decides when it can be read — is 440ms. The tail is a settle,
not a wait. The fade is always shorter than the travel, so nothing crosses the screen
half-transparent.

### Feedback in the workspace

Use a short press on enabled buttons (scale 0.98 when motion is allowed).
Keep the label's space while a busy indicator is visible. The compact
workspace menu uses three columns. The active destination stays marked
when the pointer leaves. Escape returns focus to the trigger. Keep profile
section links visible by wrapping them below desktop width. The desktop
rail stays below the toolbar as the page scrolls.

### DOM motion

HTML motion components use `motion` from `@/components/ui/motion`; Framer hooks,
controls, types and presence stay imported from `framer-motion`. The shared facade
renders animated opacity through an externally owned `MotionValue` to avoid
Framer 11's one-frame opacity reset at native-animation cancellation. It preserves
existing transition targets, CSS opacity on geometry-only nodes, supplied motion
values and SVG behavior.

### Reduced motion

Three separate mechanisms, because no single one reaches everywhere:

1. `globals.css`, under `@media (prefers-reduced-motion: reduce)`, collapses CSS
   animations to 0.01ms — dropdowns and dialogs unmount on their `animationend` — and
   gives transitions no duration at all. `transition-property` starts as `all` on every
   element, so the 0.01ms it once gave transitions turned every style change into a
   transition, and a transition paints its starting value for the frame it starts in: a
   task card folding stood a frame at 70px, its new row inside its old padding. With no
   duration no transition starts; one with a delay still lands when the delay is up.
2. framer-motion's root `MotionConfig reducedMotion="user"` supplies the user
   preference to descendants; it does not stop every opacity, color, SVG or
   computed MotionValue animation. Components with those paths use explicit guards.
3. **A `requestAnimationFrame` loop is reached by neither.** The WebGL background reads
   the media query itself, renders one static frame, and subscribes to `change` so a
   preference flipped mid-session takes effect without a reload.

If you write a rAF loop, it is your job to handle the third case. Nothing else will. `hooks/use-collapse-scroll.ts` does: its 650ms glide to the top jumps instead under
reduced motion, stops the moment the reader scrolls (wheel, touch, key, pointer), and is
cancelled on unmount so no frame writes to a page that has moved on. So does
`lib/scroll-hold.ts` (§ 9.14): it holds nothing under reduced motion, and any scroll it did
not make itself — a wheel, a scrollbar drag, find-in-page — hands the page back at once.

### The four laws

These are implementation rules for new interaction motion. They are not an
assertion that a spring's physical settling time is bounded by a duration token
or that every current animation is a transform/opacity-only tween.

1. **Transform and opacity only.** Plus `pathLength` on an SVG, which is the single
   exception and is a real one: no transform turns an arc into a longer arc. Scaling
   the circle changes its size; rotating it moves the gap without resizing it.
2. **A response to a tap finishes within 320ms.** `deliberate` (480ms) is for a number
   roller and a progress ring — things reporting a fact, not answering a press.
3. **No `transition: all`, no `filter`, no `box-shadow` inside a variant.** A shadow on
   hover belongs in a scoped CSS transition (`hover:shadow-md`); it can still cause
   paint work, so inspect it in a browser when changing large surfaces.
4. **One preset per meaning.** An earlier generation of `animations.ts` shipped both
   `VARIANTS_MODAL` and `VARIANTS_MODAL_BOUNCE`, both `TAP_PRESS` and
   `TAP_PRESS_ENHANCED`, and 30 of its 47 exports were used nowhere.

### Interaction timing

Give each action one moving object. The first frame acknowledges the input,
the middle frames explain where it went and the final frame leaves a stable
result. Use the durations from [Motion](#8-motion) and the existing entrance
tiers. A user can interrupt any of these transitions.

| Action | First frame | Movement and final frame | If interrupted |
|---|---|---|---|
| Press a button | Change the pressed state on contact | Use the shared Button press and release. A pending action keeps its width and accessible name | A cancelled press restores the control. A second press cannot duplicate a pending write |
| Change a tab or period | Set the current label and keyboard state immediately | Move the existing indicator. Keep the controls in place while the result changes | Redirect motion from its present position. Only the latest request can update the result |
| Open a menu | Anchor to the trigger edge | Unfold on `base` (220ms) and fold on `fast` (160ms). Keep the last frame until exit completes | A closing surface releases focus and hit testing. Reopening cancels the previous exit |
| Open an editor or picker | Keep the origin card or button in place | Use [card to dialog](#93-card-to-dialog--the-shared-element) for a measured origin and the centred Overlay for a picker | Escape returns to a live trigger or the closest surviving heading. An expired exit cannot close the next dialog |
| Change a count or chart | Reserve the final space and expose the new value to assistive technology | Roll the changed count or grow the mark from its baseline. Leave the label still | Coalesce rapid updates. Background polling never replays the page entrance |
| Follow a quote or section link | Identify the destination and preserve a route back | Scroll once, below the floating bar. Mark only the destination | A wheel, touch or navigation change ends the old trip. A removed target gets an explanation |
| Receive a remote edit | Keep the visible row and caret as anchors | Update the affected text or close the gap around a removed item | A late reply cannot restore deleted content or overwrite newer input |

Use the [reduced motion](#reduced-motion) path for every row. Keep the final
shape, selection, progress and focus. Remove travel, staged delays, rolling
digits and automatic smooth scrolling. A user who turns the preference on
during an animation must still reach a usable state.

#### Workspace feedback

The dashboard separates the open deadline mix on paper from the seven complete
days on graphite. Both use the same snapshot. Keep the labels visible when the
share of a bucket is zero. In Focus, zero time has a short baseline. Selecting
a day updates its duration without moving the other days.

The working dot and check occupy the same grid cell. Crossfade them directly
on hover or keyboard focus. The editor’s **In progress** pill reveals **Leave**
in the same space. Touch users have a visible exit icon at rest.

Category editors and search grow from the trigger on a layout spring that
can follow changes in the height of the result list. A keyboard shortcut
opens the palette on the browser timeline. Both surfaces fold back to their
controls with the inner layer counter-scaled. An interruption reverses the
animation at the current pose. Task dialogs use a
short transform tween with an independent fade. A solid translucent scrim
avoids filtering the entire page while a surface moves. Reduced motion keeps
a fade without translation or scaling.

#### From hover to a confirmed change

On a fine pointer, let a primary Button rise by 2px on hover. Its label and
icon move together. On press, use the existing 0.96 scale. Keep adjacent
buttons still. A row inside a moving list uses a local change of fill so
the pointer can cross several rows without chasing a moving target.

On touch, show the action before contact. The first tap should work. A drag
that becomes a scroll cancels the pressed state. On a keyboard, draw the
focus indicator immediately and reserve the press for activation.

For a slow write, leave the label in the layout while the busy indicator
takes its place. On success, animate the changed object once. For example,
checking a task draws the tick. A matching update from another tab leaves
that tick settled. If the write fails, keep the same target in reach and
put the retry beside an explanation. If delivery is uncertain, offer a way
to check the result before repeating the action.

### Presence: what leaves must be measured

Every "smooth, then it snaps" in this product has had the same cause: a layout change
framer-motion never measured. Framer measures a layout change only when a component with
`layout` re-renders, and a child that `AnimatePresence` removes after its exit re-renders
none of them. Five rules follow.

1. **The presence wraps the leaving items, never their container.** Wrapped round the
   categories grid it had one child that never left, so a deleted category vanished in a
   frame while its neighbours glided.
2. **Leave in the same commit as everything else moves.** Either `mode="popLayout"` (the
   leaving child is pinned out of the flow at once and fades in place) or no exit at all
   (`sr-only`, unmount). A child that holds its room for an exit and is then removed alone
   snapped the droplet ~70px narrower at the end of its spring.
3. **`popLayout` needs a positioned parent and a ref.** The parent is the leaving child's
   offset parent (`relative`). `motion.*` elements take the ref; a function component must
   `forwardRef` to its root, or the pop is silently skipped.
4. **Siblings that close a gap carry `layout="position"`.** Size `layout` only goes on an
   element whose children are layout nodes too — on a card it played a 148px → 46px hide as
   a scaleY that stretched everything inside three times over. Long glides use
   `SPRING_LAYOUT`.
5. **A keyed child cannot move between parents.** React unmounts it from one and mounts a
   new one in the other. So the task grid has no column parents: every card is a child of one
   box and a column is a transform (`components/ui/masonry-columns.tsx`). A fresh deal on every
   change moves cards by gliding them, never by remounting them. The grid before it kept each
   card in its first column to avoid the remount, and after a filter showed an empty column
   between two full ones.

### Floating surfaces — CSS, not framer-motion

Every dropdown in the product — the create panel's four pickers and the editor's (the shared
`Popover`), the archive's date filter, the branch composer's attach menu, notifications, the
account menu, the phone menu, and the Radix menus — enters and leaves with one motion, run by
CSS (`.dropdown-surface` in `globals.css`) and kept mounted through its exit by
`hooks/use-exit-presence.ts` (Radix does the same for its own surfaces).

1. **It unfolds out of its trigger.** The sheet arrives from 8px towards the control that
   opened it, at `scale(0.97, 0.9)` from the trigger's edge (`transform-origin`), on `base` /
   `ease-emphasized`. Its content settles in 30ms behind it, and the rows of a list marked
   `data-cascade` pour out one after another, 12ms apart from 40ms, the sixth and every later
   row together — so no text is drawn while the sheet is still being squeezed, and the last
   row lands at 260ms, inside the 320ms ceiling. It folds back the way it came on `fast` /
   `ease-exit`. A surface that opens above its trigger takes `.dropdown-above` (Radix says
   `data-side="top"`); the phone menu sets `--dropdown-scale-x/-y` to 0.86 / 0.6 and drips.
2. **Why not framer-motion.** framer-motion 11 hands `opacity` to the Web Animations API and,
   when that animation finishes, cancels it before it writes the final value back — the write
   waits for the next frame. Recorded frame by frame, an opened popover sat at its starting
   `opacity: 0` for one frame after the animation ended, and a closed one was back at full
   opacity for one frame before it unmounted; the spring under it overshot to 100.18% and
   settled in two waves. A CSS animation has no hand-off: its last keyframe is the resting
   style, and the exit's `forwards` fill holds the folded state until the node is removed.
3. **One layer, first frame to last.** `will-change: transform, opacity` keeps the surface
   composited for its whole life, so the end of the motion changes nothing on screen — no
   re-rasterised text at the moment it stops.
4. **Separate visibility from input.** `useExitPresence` waits for the surface's
   own `animationend` and falls back to a timer. Close the interactive layer as
   soon as the menu closes. In the navigation bar, `inert` covers the departing
   menu and the phone backdrop. Tab must reach the next visible control even
   while the last frames are still painting.
5. **A capped sheet never shows a passing scrollbar.** A sheet that can scroll is a clipping
   frame (`.dropdown-frame`, `overflow: hidden`) round one scroller (`.dropdown-scroll`). Never
   make the animated surface its own scroller: its content's 4px entrance drift is scrollable
   overflow, so a sheet opening above its trigger (drift downward) showed a scrollbar for the
   100ms the drift took. A list that cascades inside a scroller keeps a bottom padding of at least
   the drift. Placement (`useFixedPopoverPosition`) shows the whole sheet wherever it fits —
   below, above, or laid over its trigger — and scrolls only a sheet taller than the viewport.
6. **Ordinary dialogs open in the centre.** Category filters, keyboard shortcuts and
   confirmations rise 20px from 95% scale on `SPRING_LAYOUT`. They close in 160ms.
   Reduced motion keeps only the fade. The scrim uses `TWEEN_FAST`.
   Standard centred panels use `tokens.radius.xl` without measuring their bounds.
   A card morph still measures the panel at rest. After scrolling an offscreen
   trigger into view, only a fold back to it needs its new rectangle.
   While a dialog folds away it lets clicks through to the page it is uncovering. The task
   editor and the category editor's `animateFromOrigin` overlay share the card-to-dialog
   timing: `SPRING_LAYOUT` in, 220ms `EASE_STANDARD` back to the pressed card or button,
   `TWEEN_FAST` scrim. The category overlay (like the palette) is a container transform
   (`hooks/use-origin-morph.ts`): it starts and ends as the origin's own rectangle and
   corners, with the content counter-scaled to its natural size; the task editor keeps
   its uniform scale, which lands because a card is about half the editor's width. New Category uses the task editor's centered fallback with its
   160ms exit. Controlled animation completion keeps the surface mounted through exit;
   an interrupted entrance leaves from its current pose, and rapid reopening invalidates
   the old exit completion. Reduced motion keeps the fade without transform travel (§ 9.3).

### Direction carries meaning

| Motion | Means |
|---|---|
| Arriving from below, `y: 8 → 0` | New content, in reading order |
| Leaving upward, `y: 0 → -8` | Dismissed, withdrawn |
| Growing from a point | *This* became *that* — the same object, a different form |
| Drawn (`pathLength`) | You did this. The motion traces the gesture |
| Rolling | A quantity changed, and by how much |
| Fading only | A state changed. The weakest statement available |

A thing that *fades* in announces that a render happened. A thing that is *drawn*
announces that a person did something. Spend the second one rarely.

### Scroll-linked motion — a third class, public pages only

Everything above answers an event: a press, an arrival, a change. The landing page adds
motion driven by **scroll position** — a heading drifting a few pixels, a band travelling
sideways, a mark that follows the reader. It lives in `app/_landing/scroll-kit.tsx`,
`parallax.tsx` and `audience-spine.tsx`, and it is held to five rules, each learned the
hard way:

1. **Prefer transform and opacity.** They avoid direct layout animation, but do
   not guarantee zero rendering cost or zero CLS for a whole route. The earlier
   fixture audit recorded zero CLS across 45 cells for this choreography.
2. **Never on an ancestor of `fixed` or `sticky`.** A transformed ancestor silently becomes
   the containing block and re-parents the node: the landing nav is `sticky` and sits outside
   every animated wrapper, and the spine is a sibling of `<main>`.
3. **`MotionConfig` does not reach a computed MotionValue.** `useScroll` → `useTransform` →
   `useSpring` is invisible to `reducedMotion="user"`, so every scroll component carries its
   own `useReducedMotion()` branch that renders the final state (the horizontal band becomes a
   grid, the pinned stage stops pinning).
4. **Scroll does not render React.** `useMotionValueEvent` writes to a ref and calls
   `setState` only when a derived *integer* changes — the spine re-renders about a dozen times
   over the whole page, not once a frame.
5. **Anything revealed by scroll fades in, and that is not decoration.** A below-the-fold block
   painted at `opacity: 1` is an LCP candidate during progressive load; dropping the fade once
   moved LCP from the hero at ~350 ms to a section heading at ~1770 ms, on three viewports, over
   five runs. `Parallax` and `StaggerItem` both fade.

Units matter: `useSpring` given a string such as `"8%"` parses the number and drops the unit, so
the band travelled 8px instead of a third of its width. Spring the number, then template the
unit on with `useMotionTemplate`.

The seat rail also springs a number: its column coordinate, never a percentage string.
An interrupted string spring normalises the next trip to 0–100 while inheriting velocity in
percentage units, which can amplify the ring's travel. One numeric spring and its clamped
0–10 projection drive both the ring transform and the line's 0–1 fill; reduced motion jumps
to the selected column. The responsive percentage geometry needs no layout measurements.

**Centring and moving are two nodes, never one.** framer-motion writes the whole `transform`
of anything it animates, so a `-translate-x-1/2 -translate-y-1/2` on the same node is gone on
the first frame of an `x`, a `y` or a `scale`. The landing page had it three times: the viewer
block's signal dot ran half its own height below its line, and the hero's seats and the branch
story's step circle would have jumped off centre on their first hover. A static wrapper does the
centring; the node inside it does the moving.

The app routes do not use this class. A list you work in should not move because you scrolled
it (§ 9.12).

---

## 9. Choreography

The system above is the vocabulary. This section is the small number of places the
product spends it, with the exact specification each one is built to. These are not
decoration: each one answers a question the interface would otherwise have to answer
in words.

### 9.1 Completion — ink

`components/ui/ink-check.tsx`. The only element in the product with a multi-step
entrance, because completing a task is the only thing a task app is for.

| Step | What | Duration | Curve |
|---|---|---|---|
| 1 | Ink fills from the centre, `scale 0 → 1` | `fast` 160 | `emphasized` |
| 2 | The stroke draws, `pathLength 0 → 1`, 80ms behind | `fast` 160 | `emphasized` |

The fill is pinned to the `ink` token and never `currentColor`. The host button turns
its own text white once a task completes, so `bg-current` painted white ink under a
white stroke and the mark vanished at exactly the moment it mattered.

**The exit is a plain fade.** Un-completing is an undo, not an achievement, and must
not be drawn in reverse.

### 9.2 A number changing — the roller

`components/ui/number-roll.tsx`. Every digit is its own column; a column slides by one
line height over `deliberate` 480ms on `emphasized`, staggered **30ms from the right**
— the order a carry actually propagates.

Two details that are not optional:

- **`tabular-nums`, and the column sized by the digit.** In a proportional face a `1`
  is narrower than a `7`, so a rolling counter changes width mid-animation and shoves
  its own label sideways. The column is *not* told a width: it was once pinned to
  `1ch` with `overflow: hidden`, on the belief that tabular figures are exactly `1ch`
  wide. They are not — `ch` is the advance of the font's default zero, which in Plus
  Jakarta Sans is proportional: 7.00px against 8.41px for the tabular figure actually
  drawn at 14px bold. Every digit in every counter lost its right edge. The grid cell now
  takes the tabular advance itself, and the roll is clipped vertically only
  (`clip-path: inset(0 -0.25em)`), which also clips the outgoing digit that
  `popLayout` lifts out.
- **Reserved width is drawn, not computed.** `minDigits` puts an invisible run of that
  many tabular zeros (CSS generated content, so never read aloud and never matched by a
  query) in the same grid cell as the digits; the cell takes the wider of the two. A
  `minWidth` in `ch` repeated the bug above and reserved 24px for two digits that
  draw 28px wide.
- **The caller decides where the spare room goes.** `align` is `end` by default (a number
  at a right edge or in a column of numbers), `start` for a number read right after its
  label ("Keys 3"), and `center` for a number between two things or at the centre of
  something — the count inside the landing ring, the count between a status pill's dot and
  its word. A lone digit right-aligned in a two-digit box read as "_3", with a hole on its
  left, everywhere the number was not already at a right edge.
- **The value appears once for assistive technology.** The columns are `aria-hidden`
  and an `sr-only` node carries the number, or a screen reader reads every intermediate
  digit of every roll. This is why `getByText` on a rolled digit throws in tests and
  `getAllByText` is correct.

The roller must not impose its own line box. Forcing `height: 1em; line-height: 1`
made it shorter than the surrounding text, moved the count pill 3px and took CLS from
0.090 to 0.208. It uses an inline grid instead, so the column stack occupies exactly
one normal line.

### 9.3 Card to dialog — the shared element

`lib/shared-origin.ts`. Opening a task is the one navigation in the product that
carries a claim: **this card is that screen.** A dialog that fades in from the centre
of the viewport says the opposite — that a new, unrelated thing appeared — and the
reader has to re-find their place in the list when it closes.

| Step | What | Duration |
|---|---|---|
| 1 | The pressed card's rect is recorded, on the press | — |
| 2 | The dialog mounts at that rect: one `transform` — `translate` centre-to-centre, then a uniform `scale` — and `opacity 0` | — |
| 3 | It grows to its own geometry, on the compositor | `SPRING_LAYOUT` — critically damped, so a 660px surface never swings past its size or the centre |
| 4 | Closing returns along the same path | `base` 220, `standard` (no fade-into-a-snap ease-in: the eye follows it back to the card) |

Three decisions inside it:

- **An explicit rect, without a shared `layoutId`.** The editor records its source
  card's rect and derives an entrance transform. Cards and masonry wrappers already
  use position-only layout projection for list movement; the editor's origin does
  not depend on a shared projection identity. The tasks page progressively mounts
  cards from paged results, so 200 is a fetch page size, not a mounted-card ceiling.
  This audit did not measure a comparative layout/projection cost.
- **Uniform scale, from the width ratio.** Scaling x and y independently would match
  the card's rectangle exactly and shear every glyph in the dialog on the way. Text
  stretched vertically for 220ms reads as a rendering fault, not as motion.
- **Clamped, and consumed.** A card 1/12th the dialog's width would start at
  `scale: 0.08` — a speck expanding across the screen, theatre rather than
  orientation, so the floor is `0.55`. The recorded rect is *consumed* on read and
  expires after 1s, so a dialog opened from the palette, a notification or a deep link
  finds nothing and falls back to the plain entrance. That is the honest thing to
  show: nothing on screen was the source.

**On the compositor.** The surface is animated as a single `transform` string, which
framer-motion hands to the browser as a Web Animation (it samples the spring into
keyframes); `x`, `y` and `scale` as separate values ran on the main thread — the thread
that is mounting the editor and its branch at that very moment — and the open stuttered
at 83–100ms frames on a desktop (95th percentile, measured 2026-10-12). Reduced motion
keeps the fade alone.

**Ready before the press.** Every screen that opens the dialog warms its code-split
chunk once the page is idle, or at the first press anywhere, whichever comes first
(`hooks/use-warm-editor.ts`), because a cold chunk fetch would push the open past the 1s
expiry and silently cost the first open of a session its transition. The dialog and the
warm-up share one `import()` (`edit-todo-modal/lazy.tsx`): the bundler gives every
`import()` its own async chunk, and the warm-up used to fetch a copy the dialog never
asked for. The dialog is not `next/dynamic` either — that is `React.lazy`, which suspends
on its first render even when the module is in memory, and React holds back what
replaces a fallback for 300ms: the first open of every session appeared 300ms after the
press and every later one in 25ms. A warmed editor renders at once.

### 9.4 Presence arriving

`components/ui/presence-row.tsx`. The central event of a collaboration product is
another person appearing inside your task.

| Step | What | Spec |
|---|---|---|
| 1 | The face springs in | `scale 0.6 → 1`, `opacity 0 → 1`, `SPRING_GENTLE` |
| 2 | An `accent` ring draws around it | `pathLength 0 → 1`, `base` 220 |
| 3 | The ring fades, once the stroke has closed | `exit` 160, delayed by 220 |
| 4 | Multiple arrivals stagger | 60ms apart |
| 5 | The row breathes once | `scale 1 → 1.006 → 1`, `slow` 320, `standard` |

**The breath is the one purely decorative motion in the product**, and it is here
rather than anywhere else because a person appearing inside your task is the central
event of a collaboration product and nothing else in the interface is. 0.6% is
deliberately below the threshold at which motion reads as an animation — it reads as
the row having been touched, where anything larger would make a colleague joining
feel like an alert. It is keyed on the arriving ids, so it restarts for each real
arrival and does nothing on the re-renders in between.

**First mount is not an event.** Somebody who was already in the task when the page
loaded did not just walk in. Without that rule every page load rings every participant
at once and teaches the user, on their very first exposure, that the ring means
nothing. The previous id set is held in a ref; an unchanged set must not clear the
arrival either, or a parent re-render cuts the ring off mid-draw.

The whole stack is `aria-hidden` behind one `sr-only` sentence. Labelling each avatar
makes a screen-reader user walk a crowd one person at a time to learn what a sighted
user takes in at a glance, and a decorative ring would announce on every join.

### 9.5 Redaction narrowing

`components/ui/redaction-badge.tsx`. The one promise this product makes that a list app
does not is that a task can be shown to some people and not others. Rendered as a word
it is a promise the eye skips on its way to the title.

The audience is an arc, and **the ring never closes**. `private` is a ring with one
narrow cut and a filled centre — you, the only viewer. `shared` is cut open by a wedge that
widens with the count, from a 16% base by 4.5% per viewer, saturating at 50% (eight viewers)
because past half the circumference the mark stops reading as a ring and starts reading as a
bracket. `public` — the share picker's "All friends" — is drawn at that widest cut and named
"All friends": every accepted friend is still a circle the owner chose, and there is no public
link. It used to be the one closed ring, labelled "Public", which told the user the opposite of
what the server does. Changing audience animates `pathLength`/`pathOffset` over `base` 220ms on
`emphasized`, so the user watches the circle open wider or narrow — legible in peripheral vision
before any of the words has been read.

The arc expresses audience size even without colour. Keep a readable audience
label with it so the same information survives a small icon or forced colours.

### 9.6 Undo instead of confirmation

`components/ui/undo-bar.tsx`. A confirmation dialog asks a question the user already
answered. It stops every deletion — including the ones that were meant — to guard
against the few that were not, and it trains people to click through dialogs unread.

| Step | What | Spec |
|---|---|---|
| 1 | The card leaves | `opacity → 0`, `exit` |
| 2 | Its neighbours close the gap | the grid re-deals and every later card glides to its place on `SPRING_LAYOUT` from its current speed; the cards before it never move |
| 3 | The bar arrives from below | `y 100% → 0`, `base` 220, `emphasized` |
| 4 | The countdown bar drains over 5s | `scaleX 1 → 0`, linear |

**It defers the request, not just the UI.** The card leaves at once; the DELETE is sent
only when the window closes, and undo cancels the timer so nothing ever reaches the
server. That is what makes it honest: the API has no restore endpoint, so an optimistic
delete with a "restore" button would be a lie.

| Case | Behaviour | Why |
|---|---|---|
| A second action starts | The first commits immediately | Dropping it loses a deletion silently; queueing stacks bars nobody can read |
| The component unmounts | Anything pending commits | Navigating away is not taking it back |
| Its notice is closed (✕, Escape, a flick) | It commits at once | Closing the offer accepts it |
| The server refuses after the window | The card comes back | Better than leaving the user believing a task is gone when it is not |
| A whole selection is deleted | **One** action carrying every id | Looping the single-action hook would commit all but the last instantly |

Confirmation still guards what this cannot reverse: deleting an account, revoking every
session. Five seconds is not consent.

### 9.7 New task

`components/todos/create-todo-panel.tsx` is the task-create surface on Dashboard and
Tasks. `hooks/use-new-task-shortcut.ts` and `lib/create-task-request.ts` open this
existing panel for keyboard/palette requests and request title focus; pointer
opening leaves focus with the control the user pressed. The separate title-only
floating capture control has been removed. See
[New task from the keyboard and palette](features.md#new-task-from-the-keyboard-and-palette).

### 9.8 Somebody else's change

`components/ui/update-pill.tsx`. A realtime list that inserts above the viewport moves
every row under the pointer, and the click the user had already committed to lands on
whatever slid into that position.

| Condition | What happens |
|---|---|
| At the top of the list, nothing else open | Applied immediately |
| Scrolled away | Queued; the pill offers it |
| A composer or dialog is open | Queued, regardless of scroll position |
| The change is a deletion | Applied immediately — it only shortens the list |

The pill is drawn out of flow: a zero-height sticky strip with the button overflowing
it, so its appearance shifts nothing. A pill that reflowed the list to announce that
the list must not reflow would be the joke version of this component.

The live region carries **no count**, and its text never changes. `aria-live` fires on
every mutation inside the region, so a region wrapped around a realtime counter turns a
burst of ten ticks into ten interruptions, each cutting off the last — a screen-reader
denial of service driven by other people's typing. The number lives on the button's
accessible name, which is read on arrival rather than announced on change.

### 9.9 The list appearing

Cards arrive in reading order on the `card` tier — 18px up from 97% — 55ms apart and
**capped at eight steps**. Past the eighth the delay outlasts the reader's patience and
the last cards appear to be loading rather than arriving. In a masonry grid, reading
order is row by row across the columns, not down each column. Skeletons match the card's
dimensions so the swap costs no layout shift, and the swap itself is § 9.13's: no
skeleton for a fast answer, a cross-fade for a slow one. Only the first paint cascades: a
card added later — created, restored, arriving by realtime — arrives the same way at
once, with no place in a queue to wait for, while its neighbours glide aside.

### 9.10 The weekly ring

`pathLength 0 → value` over `deliberate` 480ms on `emphasized`, with the numeral
rolling on the same beat — the ring and the number are one statement about the week,
and they must finish together. The previous version interpolated a `strokeDasharray`
string over 1500ms with a spring layered on top of a tween: three times the ceiling the
scale sets for anything, and long enough that the number had finished rolling while the
arc was still moving.

### 9.11 The route transition, and the measurement that settled it

Between the signed-in pages there is no route fade any more: each page arrives part by
part (§ 9.13), and a whole-page fade over that only dimmed its first beat. What follows
is why the arrival never moves an *ancestor* of the page — the measurement still holds,
and it is why every entrance sits on a block, a card or a line, never on a wrapper of
the page; fixed controls must remain anchored to the viewport.

The public pages keep the fade, over `base` 220ms. **Opacity only** — and that is a
measured decision rather than an argued one.

A page-level 8px rise is deliberately excluded from the entrance contract. A transform on
`app/template.tsx` creates a containing block, and a `position: fixed` descendant
anchors to that block instead of the viewport; this page tree has fixed descendants
(the selection bar and the undo bar). That objection had been stated for
a long time without being tested, so it was tested.

framer-motion genuinely cleans up after itself. On the shipped build, an element
that runs a `y` animation and settles reports:

| Read | Value |
|---|---|
| inline `transform` | `none` |
| computed `transform` | `none` |
| `will-change` | `auto` |
| a `position: fixed` child | anchors to the viewport |

So the containing block really does stop existing, and the expected cost was a
fixed control drifting 8px for 220ms. **The measurement disagreed, and the reason
is worth keeping.** What costs is not the drift — it is the instant the containing
block disappears. The fixed control is laid out against the transformed ancestor
for the length of the animation and against the viewport from one frame later, and
the browser records the difference as a layout shift.

Historical measurement from before the QuickCapture removal: `/tasks` at 390px,
four runs each. These are not measurements of the current New task panel:

| Template | CLS |
|---|---|
| `opacity` only | **0.0037** |
| with `y: 8 → 0` | **0.0600**, 0.0607, 0.0600 |

Sixteen times worse on the product's main screen, for an 8px rise, and the shift is
attributable to one node: the capture control's wrapper, at 339ms, exactly when the
transform is cleared. The transform could be bought back by portalling every fixed
control out of the page tree — three components, and a new set of stacking and
focus-order questions. It is not worth eight pixels.

The droplet bar's ink drop carries the continuity between routes instead,
moving by `layoutId`. That half of moment 9 is built.

The blueprint's other half — the outgoing content leaving at `y: -8` — cannot be
built here at all. A `template.tsx` is destroyed and recreated by the router, and
no `AnimatePresence` spans the old route and the new one, so there is no moment at
which the outgoing content still exists to animate.

**The first page of a visit is not faded at all.** The fade used to start every page
from `initial={{ opacity: 0 }}`, which framer-motion writes into the server HTML as
`style="opacity:0"` — so every first visit was a blank page until hydration had
finished and the fade had played, and with scripts blocked it stayed blank. It also made
LCP bimodal on `/`: the `h1` reported at ~540 ms when hydration was early and not at
all when hydration collided with other main-thread work, leaving a 648 px² button as the
"largest" paint at 2.5 s. The template now starts visible on the server and on the first
client render (`initial={false}`, so hydration agrees), and only navigations inside the
app fade — the transition this was for. Measured on `/`, median of five, nine
viewports: worst LCP 3.9–9 s → under 500 ms.

### 9.12 What is deliberately not animated

| Thing | Why |
|---|---|
| An ancestor of a page's fixed controls | Measured above: a transform costs 16× the CLS for an 8px rise |
| Colour changes through framer-motion | Use a scoped CSS colour transition over `fast`. Check the paint area when a large surface changes |
| Anything on a list at rest | A list that breathes is a list that cannot be read |
| Error states, beyond the page's arrival | An error is not a moment to celebrate the animation system. An error panel arrives in its place like the block it stands in for — it would be stranger to pop in while everything round it rises — and gets nothing of its own: no shake, no bounce |
| The outgoing half of a route change | Nothing in the App Router keeps it alive long enough |
| A page arriving again | The timeline runs once per page shown. A refetch, a filter, a re-render never replays an entrance |

### 9.13 A page arriving

Every signed-in page is a timeline. `(app)/template.tsx` starts it when the page mounts —
on a navigation at once, on a refresh once the session is restored — and everything on
the page says **when** it arrives (`at`, ms after the start) and **what size of thing**
it is (a tier, § 8). `components/animated/entrance.tsx` turns that into a class and three
custom properties; `.enter` in `globals.css` is the whole motion: opacity and the
individual `translate` and `scale` properties, on the compositor, nothing run per frame.

**The order is the reading order.** The page's dominant surface first, then down the
page: an eyebrow, the title a beat (60ms) later, its sentence after it, then the
actions; a card's body after the card; a row of chips one after another. Blocks of a
page are a beat of 70ms apart. The dashboard, as the reference: overview card 0, its
label 90, headline 150, the ring 190, the stats from 230, the week from 250, "Active
tasks" 210, New task 280, the cards from 360.

**A delay is decided once.** At the element's first render — re-renders never restart
or move it, and a timeline never replays.

**Data never waits for the choreography, and the choreography never shows a guess.** A
block that arrives with its data after its moment has passed starts at once, keeping
only its stagger: a slow response delays the cards by the response, not by the
animation. And a figure that would read 0 for a moment (`ready={false}`) holds its
place, invisible, until the real value is there — "You have 0 open tasks" changing to
12 was an entrance nobody asked for.

**A placeholder is not seen for a fast answer, and is not cut for a slow one**
(`SkeletonSwap`). It shows only once the wait passes 280ms, so a quick load never
flashes grey; and when the content comes, the skeleton steps out of the flow behind it
and fades from wherever it had got to while the content arrives over it. Cutting it
left one frame of empty page between the last grey box and the first card. A route's
own `loading.tsx` follows the first rule (`.skeleton-defer`) — and is rarely seen at
all, because the tabs prefetch their whole route (`navbar.tsx`): with the route in hand
a press renders the page at once. Without it, every press showed the loading state, and
React keeps a boundary's fallback up for at least 300ms before revealing what replaces
it, however fast the server was.

**Below the first screen, things arrive as they are reached** (`EnterInView`). A long
page — the profile — is not played off-screen: a section waits, invisible, until it is
40px into the viewport, then its heading arrives line by line and each card as it comes
into view, side-by-side cards a step apart. Its data is fetched a screen ahead, so it
arrives with its content rather than with a placeholder.

**One element, one entrance.** A card inside a grid that brings it in does not also
play its own (`ArrivalHandled`); two rises stacked read as a jump. A component outside a
timeline — on the landing page, in a test — renders exactly as it did.

**Reduced motion:** no delays and no travel; everything is simply there, including
what was waiting to scroll into view.

### 9.14 A card changing shape

Hiding a task folds its card down to one row; showing it opens it back out. The card's
real height glides between the two (`hooks/use-height-transition.ts`): a FLIP on `height`
through the Web Animations API, from the height it showed to the height its content now
needs, decided in a layout effect before the frame is painted. Because the height itself
moves, everything below it reflows each frame — the cards under it in its column, the
grid's height, the pager under the grid, the end of the page — so all of it moves as one,
on one curve, with nothing to coordinate. The pager used to snap: it was not part of any
animation.

The curve is `SPRING_LAYOUT` sampled into a CSS `linear()` easing (`springCurve`), the
spring a card already glides up its column on: critically damped, so it gathers speed
from rest instead of lurching, and lands without passing its height (settled in ~430ms;
a bezier stands in where `linear()` is unsupported). Inside, the two shapes cross-fade:
the leaving one is lifted out of the flow (`popLayout`) and fades under the card's edge on
`fast`, the arriving one fades in a beat later. No React render runs during the glide,
and it leaves nothing behind. Height is not a compositor property — that is the point,
it is what carries everything below — and at one element for under half a second it is
cheap. Reduced motion: the height changes in one step.

Five rules keep it a single motion:

- **Any change of what it holds, not only a change of shape.** A hidden task opened
  before its description and dates had arrived glided to the height of what it had and
  snapped 135px taller when the rest came. Every commit is measured — the content's own
  height, which no glide constrains — and a change glides, so content that comes late is
  one more glide. A change that arrives outside a commit while a glide runs (a font, an
  image) turns that glide through a ResizeObserver; at rest the browser lays it out.
- **A change mid-glide is a turn, not a restart.** The new glide starts from the height
  the old one had reached, at the speed it was moving (`springCurve(spring, v0)`), capped
  at the spring's natural frequency so it never overshoots.
- **Ahead of framer-motion.** The glide is pinned in the layout effect, before the
  microtask in which framer-motion measures the cards around it for their `layout`
  animations, so they see no jump to animate and ride the reflow. The card below moves by
  exactly what the card grew, to within half a pixel.
- **The clock is the frames that are drawn.** The animation is held paused and moved on
  each frame by at most two frames' worth, however long that frame took, and ends when its
  time is up. A commit and the effects after it can hold the main thread for several
  frames — 66px of the glide vanished into one frame on a desktop, 239px on a phone at a
  quarter of the speed — and a stalled frame now only delays the glide.
- **The page holds still** (`lib/scroll-hold.ts`). While anything glides, scroll
  anchoring is off and the document is held at least as tall as the bottom of the view,
  so the browser moves nothing on its own: anchoring dragged the page up by a hidden
  card's whole height (62px in one frame, 204px at a quarter of the speed, 255px on a
  phone), and a page that became shorter than the scroll position was clamped in a single
  frame. The view is moved by one hand instead — a critically damped follower that trails
  the glide — towards the one place it has to be: where the reader was, the new bottom of
  a page that became shorter, the top of a list that was just paged, and always far
  enough to keep in view the row a card folded into, or the control the keyboard was
  handed. A shape change writes the hold from an insertion effect, before any layout is
  read in that commit, from the last scroll position seen. The toggle that takes focus
  takes it without scrolling (`preventScroll`); the follower brings it into view.

The same glide carries the dashboard's grid between pages (`components/ui/height-glide.tsx`,
clipping what grows past its bottom edge so new cards never draw over the pager). The next
page's cards are dealt in reading order, a beat apart, like a first paint (`MasonryColumns`
`deal`), while the old ones stay on screen until they are here — there is no skeleton
between pages any more, which was a different height and made the pager jump 329–632px.

### 9.15 Error pages

A page that cannot be shown is still a Planora page (`components/errors/`). On the left,
an illustration in the completion circle's ink — "4◯4" whose zero is the circle (tick it
and it inks, draws the check and takes you home); a ring that will not close for a crash;
a ring circling for a connection; a dashed ghost of a card for a task that is not there —
then what happened, and the evidence (the address asked for, a reference to quote, with
Copy). On the right, where to go next, as a small pile of task cards: fanned and leaning
towards the pointer on a wide screen with a fine pointer, a plain column on a phone. Each
can be picked up and tossed back, and ticked like a task — its circle inks, the check
draws, and the page moves on 420ms later. Underneath it all they are ordinary links and
buttons in reading order; reduced motion gets them with nothing to wait for.

| Where | What it says | Ways out |
|---|---|---|
| `app/not-found.tsx` | "This page isn't on any list." + the path | Go back · Dashboard (or Planora home) · Find it — the palette (or Sign in) |
| `app/error.tsx`, `app/global-error.tsx` | "This screen hit a snag." + reference | Retry · Dashboard (or home) · Go back |
| Each `(app)` segment's `error.tsx` (`SegmentError`) — dashboard, tasks, the archive, categories, profile, a branch | "Something went wrong while loading tasks." inside the app's frame, the bar still in place | Retry · Back to dashboard |
| Any of those while offline | "You're offline." — and it tries again by itself the moment the connection returns ("Back online.") | Retry · Go back |
| `/branch/[id]` for a task that is gone or not shared | "This task isn't here." | Your tasks · Dashboard · Go back |

The raw error message is never shown — it can carry a stack trace or another person's
data — but it is reported through `console.error`.

## 10. Control sizing

| Token | Value | Use for |
|---|---|---|
| `h-control-sm` | 36px | Dense toolbars, inline controls |
| `h-control` | **44px** | The default. 44 is the touch threshold |
| `h-control-lg` | 52px | Primary calls to action |
| `tab` | 56px | Phone bottom-bar targets |

Icon sizes: `14 · 16 · 20 · 24 · 32`. Avatar diameters: `20 · 24 · 32 · 48`.

The default control is 44px, not 40, because 44 is the project's touch target
(aligned with WCAG 2.5.5 Target Size (Enhanced), Level AAA), and
two thirds of this product's interactive elements once measured under 44×44 at 390px.

**Seven-column calendars need a width check.** At 360px the branch calendar
has about 290px for seven days. Each cell is about 40px wide and 44px tall.
Measure the actual cells inside Insights too, including panel padding and
gaps. Let the whole column or cell receive the tap. Never expand one day
over another. Keep the date, count and full accessible name together.
When space is tight, provide the same data in a readable list or table.

The Markdown toolbar can wrap. Keep each formatting button, link inspector
and address action at least 44px on a coarse pointer. At narrow widths,
use the eye icon with the accessible name Preview. Wrap when five targets
and four gaps no longer fit. Check the first
and last buttons at 320px with a long draft and the keyboard open.

### The `.touch-target` utility

For a control that must stay visually small — a 32px avatar, a 16px close cross — this
utility paints an invisible 44×44 hit area centred on it, without changing layout:

```css
.touch-target { position: relative }
.touch-target::after {
  content: ""; position: absolute; left: 50%; top: 50%;
  width: max(100%, 44px); height: max(100%, 44px);
  transform: translate(-50%, -50%);
  pointer-events: auto;      /* MUST be explicit — see below */
}
```

Two things will silently defeat it:

- **`pointer-events` is inherited.** Several surfaces here set `none` on a wrapper and
  re-enable it per child; the pseudo-element then inherits `none` and the whole expanded
  area is inert. The explicit `pointer-events: auto` is the fix and must not be removed.
- **`overflow: hidden` on the control clips it.** The pseudo-element extends past the
  element's box, and clipping cuts the hit area straight back to the painted size.

**Check the space between neighbouring targets.** Each centred target
expands by `max(0, (44 − size) / 2)` on each side. Add the two facing
expansions to find the required gap, using widths across a row and heights
in a column. Use the actual hit boxes if a target is offset.

| Neighbours | Minimum gap between visible boxes |
|---|---|
| Two 32px buttons | 12px |
| Two 36px buttons | 8px |
| A 32px button beside a text field | 6px |
| Two controls with real 44px boxes | 0px for hit testing. Keep their labels visually separate |

For example, two 32px buttons with a 4px gap put the centres of Format and
Send only 36px apart. Their expanded targets overlap by 8px. Check both
sides of the boundary with a draft in the composer and Send enabled.
Test the edges as well as the centres. A tap inside Format must never send
the draft.

---

## 11. Accessibility floor

Every one of these is measured across the matrix of routes × viewports × modes
by `tools/ui-audit/live-scan.mjs` (88 cells on the last run), and statically by
`tools/ui-audit/a11y-static.mjs`.

| Criterion | The rule here |
|---|---|
| 1.4.3 Contrast (text) | 4.5:1, or 3:1 at 18.66px+ bold / 24px+. `ink-subtle` is the floor |
| 1.4.11 Non-text contrast | 3:1 for control borders, icons that carry meaning, focus indicators |
| 2.4.7 Focus Visible / 1.4.11 Non-text Contrast | Shared `globals.css` focus styles; the dark token calculates 19.80:1 against paper, with a light halo for dark surfaces |
| 2.4.11 Focus Not Obscured (Minimum), AA | Focused controls must not be entirely hidden by author-created content, including the fixed navbar and overlays |
| 2.4.13 Focus Appearance, AAA | A separate area and 3:1 change-of-contrast criterion; a token contrast calculation alone does not establish it |
| 2.5.8 Target Size (Minimum), AA | 24×24 CSS px or the criterion's spacing/other exceptions; 44×44 is this project's preferred touch target, aligned with 2.5.5 (AAA) |
| 2.1.1 Keyboard | All functionality operable by keyboard; `tabIndex={-1}` is intentional in a working roving-tabindex composite, not an automatic failure |
| 1.3.1 Info and relationships | Semantic labels, landmarks and heading hierarchy; one `<h1>` per route is a project convention |
| 4.1.2 Name, role, value | Prefer visible labels or `aria-label`/`aria-labelledby` for icon controls; `title` alone is an unreliable user-facing labeling strategy |

The criterion mapping follows the W3C explanations for
[Focus Not Obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html),
[Focus Appearance](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html) and
[Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).
Some source comments and the focus contract's test title still use the older
2.4.11 wording; the table above is the corrected documentation mapping.
Source scanners and fixture-backed browser runs are partial checks, not a WCAG
conformance or assistive-technology certification.

### Dialogs, popovers and compact controls

In a modal, Tab and Shift+Tab wrap among the visible, enabled controls of the
top dialog. A closing overlay becomes inert as its exit starts. The original
control regains focus if available. A date popover can dismiss on Tab at its
boundary, while a modal keeps focus until dismissed. Escape reaches the
innermost editor first. Allow composition to finish before handling it.

Standard overlay headings and content share a 16 px inset below `sm` and 24 px
from `sm`. Confirmation actions stack below 380 px. Give icon actions a real
44 px target and leave long names room to wrap. In narrow search palettes the
five section labels remain visible with result counts below them. The deadline
shortcuts can scroll independently when the whole set exceeds one line.

### The focus indicator is declared once, and nothing may suppress it

`globals.css` paints it, for every focusable element, through a `:where()` selector
with deliberately zero specificity so a component can *add* to it. Nothing may take
it away. Two idioms do exactly that, silently:

- **Tailwind's `outline-none` does not remove an outline.** It sets
  `2px solid transparent`, which wins on specificity and renders as nothing. The
  replacement `focus:ring-*` then has to carry the whole indicator on its own, and
  in this product every one of them was too faint to: `ring-black/30` composites to
  `#b3b3b3` (2.10:1), `ring-gray-400/30` to `#e3e3e3` (1.28:1), `ring-gray-300/30`
  to `#f2f2f2` (1.12:1).
- **An inline `outline: "none"` beats the stylesheet outright**, and seven text
  controls in the branch editor carried one.

Neither is visible while reading the component, and both shipped. Never write
`outline-none`, `focus:outline-none` or `focus-visible:outline-none`. The single
exception is a dialog *panel* that holds `tabIndex={-1}` to receive focus as a
container: it is not a control and should not be outlined.

**Text fields draw focus on their own shape.** An `<input>` or `<textarea>` matches
`:focus-visible` on every focus — a click, a tap, a script — in every engine, so the
global ring boxed the create panel's naked title in a hard dark rectangle the moment
anything focused it. Fields therefore carry one of three classes from the "Field focus"
block in `globals.css`, each of which turns the outline *transparent* (never `none`:
forced-colors mode repaints outline-color and drops shadows, so that transparent
outline is what still draws a ring in High Contrast) and draws the indicator on the
field's own geometry:

| Class | Where | Indicator |
|---|---|---|
| `field-rule` (container) + `field-naked` (fields) | the create panel's title and details | the 2px left rule: an ink rule draws itself over the `line` track top-down on focus (`duration-slow`, `ease-emphasized`, a `scaleY` transform) and retracts on `ease-exit` |
| `field-box` | `<Input>`, `<Textarea>`, the task editor's title while it is edited, the branch's Author's Note, subtask-title and comment editors, the new-category name, the (unused) advanced search bar | a 1px ink edge and a 3px `ink/8%` halo on the field's radius, through the field's own colour/shadow transition; a field with `data-over-limit` or `aria-invalid` keeps a red edge (and the over-limit pink surface) while focused |
| `field-shell` (container) + `field-naked` (field) | the branch composer and the colour picker's hex box | the shell's edge turns ink with the same halo over whatever elevation it already carries (`--tw-shadow`) |
| `field-naked` alone | the command palette's query | none: the palette opens with the caret in its only field and keeps it there, so the whole dialog is the focused surface — a ring would only box the caret |
| `field-naked` + its own cells | the one-time-code input (login 2FA) | one transparent input over six cells; the cell where the next digit lands draws the `field-box` look (1px ink edge, 3px `ink/8%` ring), so the row is never boxed |

Every `<input>`/`<textarea>` that takes text must carry `field-box` or `field-naked` — a contract in `design-tokens.contract.test.ts` scans every component and fails on any that does not.

Ink on paper is 17.93:1 and ink against the resting `line` 14.23:1; the halos are
decoration. The current fields use native `:focus-visible`/`:focus-within`, CSS
classes and React refs rather than a focus-ring library. Check browser and
forced-colors behavior when changing these rules.

`tools/ui-audit/focus-scan.mjs` tabs through every focus stop on the
authenticated routes and measures the indicator's contrast — the colour composited
over paper, against paper — rather than asking whether one is present. The earlier
audit recorded 174 reached stops, all clearing 3:1. For a text field it reads the shape that carries the indicator (the
`field-rule`'s ink rule — counted only once its `scaleY` has drawn it, since the rule is
ink at rest too — the `field-shell`'s edge, the `field-box`'s border) while the field
holds focus, 350ms after each Tab so a 220ms border transition is not read half-way as
grey. A stop inside an `inert` or `aria-hidden` subtree, one `checkVisibility()` calls
invisible, or one clipped to nothing fails whatever its indicator: focus nobody can see
is not focus.

### Why the scanners all exist

Each answers a question the others structurally cannot.

`live-scan.mjs` measures what is on screen, so it only ever sees states the fixture
data produces. An icon button that appears only for the owner of a comment, or a
control inside a menu nobody opened, is invisible to it — that is how eight
`accent-surface`-on-white text colours and three unnamed icon buttons survived a clean
browser sweep.

`a11y-static.mjs` reads source, so its coverage does not depend on reaching a state —
but it cannot see anything that only exists once styles are computed.

`class-audit.mjs` compares the classes in source against the rules in the built
stylesheet, which is the only way to catch a class that names nothing. It tracks the
layout utilities too (`grid-rows-*`, `row-start-*`, `min-h-*`, `translate-y-*` …) and
classes with a `calc()` inside their brackets, whose `)]` used to end the capture
mid-class — so a typo such as `grid-rows-[1fr_auto_lfr]` in the task card's rail, or a
broken `-translate-y-[calc(100%+2rem)]` in the droplet's slide, fails the run.

`focus-scan.mjs` drives the keyboard, because a focus indicator only exists in the
`:focus-visible` state and no static read of the source will tell you what it
composites to.

---

## 12. Primitives

Nothing in `components/ui/` knows what a task is. A primitive that imports a `Todo`
type has stopped being a primitive.

### Product mark

`Wordmark` is the Planora logo everywhere the product is branded. Its private ring means a task
starts private, with you at the centre. `frontend/src/lib/brand-mark.ts` owns the geometry used by
both the component and exported assets: a 24×24 viewBox, centre `(12, 12)`, ring radius 9, stroke 3
with butt caps, an arc of 0.88 and a gap of 0.12 centred at twelve o'clock, and a central dot of
radius 3. `Wordmark` keeps its existing `sm`/`md` sizes and `showName` API; the navbars may animate
or responsively hide the name beside the same mark. The arc remains contract-tested against
`redactionArc("private")` without importing that client module into server components.

The favicon and `docs/assets/logo.svg` use `ink` on a light surface and `paper` under
`prefers-color-scheme: dark`. Their colours come from the design tokens. Apple, bookmark and
manifest PNGs use the same geometry in ink on a paper tile; the 24-unit mark is centred inside
32 units so its outer edge fits the maskable-icon safe zone. These are exported presentations of
one sign, not separate logos. Error illustrations, progress spinners and task-completion checks
are semantic UI, not brand marks.

Run `npm run brand:generate` in `frontend` (Node 22.18+) after changing geometry or palette;
`npm run brand:check` detects stale SVG and PNG exports. Asset contract tests compare the SVG
geometry with the rendered `Wordmark` and check PNG dimensions, the top cut and central dot.

### Structure

| Component | Owns |
|---|---|
| `Button` | Variants, the three control sizes, the `loading` state that blocks re-entry without resizing |
| `Field` | Label↔control association, `aria-describedby`, `aria-invalid`, `role="alert"` on the error; `labelAside` for a text-height link on the label's line ("Forgot password?") that stays out of the accessible name |
| `Wordmark` | The product's name and mark — the private ring from `RedactionBadge`, drawn statically — in two sizes. Every place that names the product uses it |
| `StatusPanel` | Every empty and error state. Two tones, three sizes |
| `Pagination` + `lib/pagination` | Below `sm`, keep both arrows, the first, current and last pages, and any gap markers. At three pages or fewer show every number. Wider screens use the full `pageWindow` with neighbours. Preserve 8px between 36px buttons for their 44px hit areas |
| `components/todos/plate.ts` + `plate-placeholder.tsx` | The control plates above a task list: `PLATE_SURFACE` (a large panel), `PLATE_ROW` (80px from `sm`), `PLATE_ICON` (a 44px ink disc). The placeholders are built from the same strings, so a plate always lands on the space held for it |
| `surfaces.ts` | `POPOVER_SURFACE` (`rounded-lg border-line bg-paper shadow-lg`), `MENU_ITEM` (a 40px row), `ICON_BUTTON` (a 40px icon button with `.touch-target`). A plain module, so a server component can import the strings |
| `Overlay` | Portal, dialog semantics, focus trap, Escape, backdrop dismissal, scroll lock |
| `ConfirmDialog` | Destructive confirmation, with an optional "don't ask again" |
| `Avatar` | Image, initials fallback, the optimizer's `sizes` |

### Expression

| Component | Owns |
|---|---|
| `NumberRoll` | A number that rolls digit by digit instead of swapping |
| `InkCheck` | The completion mark, drawn rather than popped |
| `PriorityMeter` | Priority as filled segments in one ink, plus a spoken name |
| `WeekBars` | Seven days of completions, as one accessible sentence and seven bars |
| `StatRow` | Live facts about the workspace, each one a filter you can press |
| `PresenceRow` | Who is in a task, as faces — and an arrival as an event |
| `RedactionBadge` | Who can see it, as an arc that opens wider per person and never closes |

### Flow

| Component | Owns |
|---|---|
| `CommandPalette` | ⌘K / Ctrl+K and the search button: search tasks, categories, people and shortcuts, narrow into one, create from a query |
| `ShortcutsOverlay` + `SHORTCUT_GROUPS` | The `?` map. Palette actions and contextual hints declare their own labels; update the handler, overlay map, palette labels and documentation together when changing a binding |
| `useListNavigation` | The list cursor, the selection, and every bare-letter binding over a list of ids |
| `SelectionBar` | What to do with a gathered selection, with the count stated before the verb |
| `UndoBar` + `useUndoableAction` | Deferred destructive actions with a five-second window |
| `UpdatePill` + `useDeferredUpdates` | Somebody else's change, offered rather than applied |
| `Toast` | Transient messages, above the modal layer |

### Transition

| Module | Owns |
|---|---|
| `lib/shared-origin` | The card-to-dialog transition: the rect a dialog grows out of, and the geometry that gets it there |
| `hooks/use-height-transition` | An element's height gliding to whatever its content needs, on a spring, frame by frame (§ 9.14) |
| `lib/scroll-hold` | The page held still while something changes height, and the one hand that moves the view when it must (§ 9.14) |
| `components/ui/height-glide` | A block whose height glides — the paged task grid above the pager |
| `edit-todo-modal/lazy` + `hooks/use-warm-editor` | The task editor loaded once, from one import, warmed before the first press (§ 9.3) |
| `lib/route-transition` | Whether this is the first page of a visit. The root and auth templates read it: the first page is in the server HTML fully visible, only in-app navigation animates |
| `components/animated/entrance` | How a signed-in page arrives: its timeline, the tiers, arrival on scroll, the skeleton swap (§ 9.13) |

### The app shell

Routes in `app/(app)/layout.tsx` share `AppShell`
(`components/layout/app-shell.tsx`), the droplet bar, `<main id="main">` and
`.container-app`. That is the same `max-w-6xl` column as the landing page
and the auth frame. The router keeps the bar mounted across these routes.
The ink drop moves to the new primary tab. The timeline in
`app/(app)/template.tsx` brings in the page piece by piece (§ 9.13).
Keep transforms off any wrapper that contains fixed controls.

Dashboard, Tasks and Categories are primary tabs. Insights, Focus and Chats
live together in the workspace links in the account menu and phone sheet.
Profile has its own action. Preserve the same names, icons and order on both
devices. Connect has a separate route so a friend can open a scanned code.

Every page starts with `PageHeader` (`components/layout/page-header.tsx`): the eyebrow in
`FIELD_LABEL_CLASS`, one `h1` at `title` on phones and `display-sm` from `sm`, an optional
sentence, and the page's own actions at the far end. The dashboard's overview card is the
one exception, because its title is a live number; it uses the same eyebrow, the same `h1`
scale and the same card rules.

**The bar is a droplet** (`components/layout/droplet.tsx`, `components/layout/navbar.tsx`,
`lib/droplet.ts`): a 56px capsule floating 12px (16px from `sm`) under the top edge, centred,
its glass — `bg-paper/85`, a hairline, `shadow-lg`, `backdrop-blur-xl` — on a layer of its
own at `z -1` inside an `isolate` capsule, so the blur never becomes the menus' containing
block and the glass is always behind the contents. The landing page's nav is the same
`DropletFrame`.

| Part | Rule |
|---|---|
| The current page | An ink drop (`bg-ink`, paper text) that flows between tabs by `layoutId` |
| Hover | A lighter drop (`bg-ink/5`) follows the pointer across the tabs |
| Every control | A real 44px box (`h-11`), so no two expanded hit areas overlap inside the capsule |
| Whole | The resting state at the top of every page; tabs always present, search shows its ⌘K hint from `lg` |
| Condensed (desktop) | While scrolling down past 96px: the mark, the current tab and the buttons. The capsule's width springs (`layout`) in ONE measured change: the tucked tabs go `sr-only` and the name leaves through `AnimatePresence mode="popLayout"` in the same commit, so nothing reflows after the spring starts (a child removed after its exit is a layout change framer never measures — the capsule used to snap ~70px narrower at the end). Pointing at it, focus inside it, scrolling up or an open menu make it whole |
| Hidden (phone) | While scrolling down the whole frame slides up by its own height plus 2rem — a CSS translate on the plain wrapper, `duration-slow`, leaving on `ease-standard` and arriving on `ease-emphasized`. No fade and nothing on the capsule: its transform belongs to the layout projection, and opacity on an ancestor of the glass would switch its blur off. Scrolling up or focus brings it back |
| Phone menu | Drips out of the droplet — the shared `.dropdown-surface` unfold from `scale(0.86, 0.6)`, 12px up, from the top — the page dimmed and blurred behind it by a backdrop that is a sibling of the capsule |
| Popovers | Account menu and notifications hang 8px under the capsule's edge; one open at a time |
| Room | The capsule is `fixed` and takes none. `--bar-clearance` (globals.css: safe-area inset + 5.5rem) is the room `<main>` starts after, and what the update pill, the profile rail and anchor scroll-margins offset by |
| Reduced motion | Never condenses or hides; every change instant |

The droplet it replaced showed its tabs only while the pointer hovered over it, which hid the
three destinations from keyboard users and from touch. Here nothing is reachable only by hover.

### The auth room

Six routes share the primitives in `components/auth/`. On the narrowest screens
the name fields stack. From 360px they share a row. A long address wraps inside
the card, including a suggested correction. Leave room for the reveal button
and the entire row of six verification cells.

| Component | Owns |
|---|---|
| `AuthFrame` + `RecoverySteps` | The frame every `/auth/*` route renders in (from the layout, so it survives navigation), and the recovery step scale whose halo slides by `layoutId` |
| `AuthCard`, `AuthMark`, `AuthBanner` | The card (centred header, left-aligned form, one `h1`), the 56px mark that arrives by CSS so it is visible in the server HTML, and the form-level message in an alert and an info tone |
| `PasswordInput`, `PasswordChecklist`, `PasswordsMatch` | The reveal toggle and Caps Lock warning; the five rules ticking as they are met (`pathLength` draws a check only when a rule becomes met); the match confirmation — `positive`, because it is a confirmed state |
| `OneTimeCodeInput` | One real `<input autocomplete="one-time-code">` drawn as six cells, so paste, SMS autofill and password managers work |
| `EmailSuggestion` | A known domain typo, offered on blur as a one-tap fix |

The column is top-aligned and nothing sits below the card: a centred column, or a footer under it,
moves every time the card changes height, and each move is a layout shift. A state change that
replaces a card's content (checking → failed) renders a new card (`key`) rather than re-filling the
old one, for the same reason.

---

### `Field` — why it takes a render prop

```tsx
<Field label="Email" error={errors.email?.message}>
  {(field) => <input {...field} type="email" autoComplete="email" />}
</Field>
```

The control arrives as a render prop, not as children, so the props carrying the
associations (`id`, `aria-describedby`, `aria-invalid`, `required`) **cannot be silently
dropped** at a call site. Four hand-rolled field wrappers existed before this, each
broken differently and none of it visible on screen: one had no error slot at all, one
rendered the error inside the `<label>` so a screen reader announced
"Email Passwords don't match" as the field's *name*.

### `Overlay` — the Escape phase matters

Escape is listened for in the **bubble** phase. A nested popover registers its own
handler on a deeper node; in the bubble phase that handler runs first and can call
`stopPropagation()` to keep the key. So Escape peels one layer at a time instead of
closing the dialog out from under an open date picker. Capture would invert this and
make the innermost layer unreachable.

The focus trap listens in **capture** for the opposite reason: Tab must be contained no
matter what the content does with it.

### `useScrollLock` — counted, not boolean

A confirm dialog opened from inside the category editor means two overlays are mounted.
If the inner one released the lock on close, scrolling would return while the outer
dialog was still up. The lock lifts only when the last holder releases it.

The lock sets `overflow: hidden` on `<html>`, the element that actually scrolls (it
carries `overflow-y: scroll` in `globals.css`); `overflow` on `<body>` froze nothing
and turned `<body>` into a scroll container under every sticky element. Nothing is
added to replace the scrollbar: `<html>` also has `scrollbar-gutter: stable`, so the
scrollbar's lane stays reserved under the lock and the page keeps its width. The hook
used to pad `<body>` by the scrollbar's width on top of that reserved lane, which slid
every centred element 5px left while a task was open. Only a browser that cannot
reserve the lane (`CSS.supports("scrollbar-gutter", "stable")` is false) gets the width
back as `padding-right` on `<html>`. Support decides it, not a before/after measurement:
`clientWidth` counts the empty reserved lane as page width, so it reports a freed lane
even though the layout never moved.

### `NumberRoll` — why a counter must not swap

A counter that hard-swaps reads as a re-render: the eye registers "different", not
"changed". Rolling the digits makes the *direction* of change legible without a label —
a task was completed and the count visibly went down.

Each digit is its own column, so 199 → 200 moves the three columns it has to and leaves
nothing else twitching. Columns stagger 30ms from the right, the order a carry actually
propagates.

Two details that are not optional:

- **`tabular-nums`.** In a proportional face a `1` is narrower than a `7`, so a rolling
  counter changes width mid-animation and shoves its own label sideways. Each column
  is sized by its own digit and clipped vertically only — never pinned to `1ch`, which
  in this face is narrower than a tabular figure (§9.2).
- **The value appears once for assistive tech.** The animated columns are `aria-hidden`
  and an `sr-only` node carries the number; otherwise a screen reader reads every
  intermediate digit of every roll.

Three counters were previously keyed on their own value, which re-mounted them on every
change — so the dashboard headline sprang in from `scale: 0.8` to say a task had been
completed.

### `InkCheck` — the one moment that gets a choreography

| Step | What | Duration | Curve |
|---|---|---|---|
| 1 | Ink grows from the centre | `fast` 160 | `emphasized` |
| 2 | The stroke draws, 80ms behind | `fast` 160 | `emphasized` |

A checkmark that fades in announces "a state changed". One whose stroke is *drawn*
announces "you did that" — the motion traces the gesture a pen would make, so the
feedback is about the act rather than the render. This is the only element in the
product with a multi-step entrance, because completing a task is the only thing a task
app is for.

The fill is pinned to the `ink` token, never `currentColor`: the host button turns its
own text white once a task completes, so `bg-current` painted white ink under a white
stroke and the mark vanished at exactly the moment it mattered.

The **exit** is a plain fade. Un-completing is an undo, not an achievement, and should
not be drawn in reverse.

### Notices — one stack for everything said in passing

Everything the interface says in passing — a task completed, a request that failed, a
deletion that can still be taken back — is one kind of thing: a notice
(`store/toast.ts`, drawn by `Toaster` in `components/ui/toast.tsx`). They used to be two:
tinted glass cards in the top-right corner for toasts and a black bar at the bottom for
undo, which looked, moved and stacked nothing alike.

| Aspect | Rule |
|---|---|
| Surface | A drop of ink, at most 420px wide: `bg-ink text-paper shadow-xl`, 28px corners from the existing radius tokens, a `paper/10` border and a subtle top highlight. The mark has an inset ring; action and dismiss controls are rounded capsules |
| Kind | A 24px mark on the left: a check on `positive`, a warning on `alert` or `warn`, an "i" on `accent`, the undo arrow on `paper/15` |
| Words | Title in `body-sm` semibold, sentence case, at most 40 characters, without a final full stop or exclamation mark; errors say "Couldn't …". Details use the optional `caption` description at `paper/70`; server-supplied notification titles retain their producer text |
| Action | At most one ("Undo", "Retry"); pressing it runs it and dismisses the notice |
| Place | Use one stack. In an open chat, place it near the header to keep Send accessible. Elsewhere, centre it above the bottom safe area and docked controls using `--pl-dock-clearance` (`useDockClearance`) |
| Stack | A deck: the newest in front, the two before it peeking 10px above, scaled back 5% each, their words hidden. Pointing at it or tabbing into it fans it out into a list (8px gaps); at most five are kept |
| Time | success 4s · info 5s · warning 6s · error 7s, +1.5s with a description. Every clock stops while the stack is read (pointer, focus) or the tab is hidden, and resumes where it stopped |
| Countdown | A window you can act within (undo) shows its time as a ring draining round the mark — linear, like the window |
| Repeats | The same notice said again is counted (`×2`) and its clock restarts, instead of stacking a copy |
| Leaving | Close, Escape while inside it, or a flick sideways (72px or 500px/s); the flicked one leaves the way it was thrown |
| Motion | Enters 28px up from 94% on `SPRING_STANDARD`; the deck moves on `SPRING_LAYOUT`; exits on `fast` + `exit`. Reduced motion: opacity only |
| Speech | Errors `role="alert"` (assertive), the rest `role="status"` (polite), inside a labelled region. The positioning `ol` has `role="presentation"` so the live-region children do not violate list semantics |

`addToast({ type, title, description })` is unchanged for its 120 callers; `action`,
`duration`, `countdown`, `icon`, `updateToast(id, …)` and the pause hooks are additions.

### `UndoBar` — undo instead of confirm

A confirmation asks a question the user already answered. It stops every deletion —
including the ones that were meant — to guard against the few that were not, and it
trains people to click through dialogs without reading.

The important part is that this defers the **request**, not just the UI. The card
leaves the list at once, but the DELETE is only sent when the five-second window closes;
undo cancels the timer and nothing ever reaches the server. That is what makes it
honest: the API has no restore endpoint, so an optimistic delete with a "restore" button
would be a lie.

Three cases the hook handles deliberately:

| Case | Behaviour | Why |
|---|---|---|
| A second action starts while one is pending | The first commits immediately | Dropping it loses a deletion silently; queueing stacks bars nobody can read |
| The component unmounts | Anything pending commits | Navigating away is not taking it back |
| Its notice is closed — the ✕, Escape or a flick | The action commits at once | Closing the offer accepts it. Reading the stack holds the window, and a notice that is gone never releases it: until 2026-10-27 the request waited for the page to unmount, and closing the tab lost it |
| The server refuses after the window closed | The card comes back | Better than leaving the user believing a task is gone when it is not |

The offer is a notice (above): `UndoBar` puts it into the stack and takes it out again,
and renders nothing itself. Its ring is the window, and the window holds while the stack
is being read — `useUndoableAction` exposes `hold` / `release` for that, and `settle`, which
`UndoBar` (`onDismiss`) calls with the action whose notice was closed. `settle` does nothing when
another action, or none, is pending, so a notice that leaves because its action was undone,
committed or replaced commits nothing.

**Confirmation still guards what this cannot.** Deleting an account and revoking every
session are irreversible on the server, and five seconds is not consent.

### `CommandPalette` — the keyboard is a first-class interface

⌘K on a Mac, Ctrl+K everywhere else, or the app bar's search button. One field reaches
the user's tasks, categories, friends, the smart views, every screen and the global
actions; `docs/features.md` § Command palette has the behaviour. The design decisions:

- **It grows out of the button that opened it.** A container transform, not the task
  editor's uniform scale (`useOriginMorph`, shared with the category sheets): the button is a 98×44 pill and the panel 768px wide, so a
  uniform scale (floored at 0.55) could not land on it. The surface starts as the
  button's exact rectangle and round ends — x and y scaled apart, the corner radius
  drawn per axis — and springs open on the critically damped `SPRING_LAYOUT`; the content
  stays at its natural size (counter-scaled) and is uncovered as the surface grows, fading
  in from 42% of the way. Closing fades the content first and folds the bare surface
  into the button, re-measured, in 220ms. From the keyboard it drops in 12px from above.
  The scrim is the dialogs' `.backdrop-surface`.
- **The droplet's language.** The selected tab uses the app bar's ink drop
  (`layoutId`, `SPRING_STANDARD`). A lighter `ink/5` surface follows the
  highlighted row. Keep the row and preview shadows neutral. A visible
  category can show its own colour on the identifying mark. A hidden result
  must never reveal the category through a tint, blur or shadow.
- **Matched letters are marked**, on a `warn/20` highlighter with `rounded-[3px]`, so a
  fuzzy match reads as deliberate rather than random. `warn-surface` was too pale to see
  on the highlighted row.
- **Nothing typed is still an answer**: view chips that double as a status line, Recent,
  Up next. **No query is a dead end**: the last row offers to create the task.
- **A hidden task is found, never offered.** Recent and Up next leave it out;
  Recent fills up to four slots from older eligible history. The Tasks tab and explicit
  scopes still include it, and a search finds it
  blurred (`blur-[4px]`, the task card's redaction at row size) until it is reached for —
  pointed at, or moved to with the arrows. Two copies of the row share one grid cell and
  swap opacity, so the reveal is a composited cross-fade and never an animated `filter`.
  The top row of a fresh result list is highlighted without being chosen, so it stays
  blurred; its preview shows the title under the same blur and how to reveal it.
  The veiled copies are hidden from assistive technology too: only the generic hidden-task
  label is available until explicit pointer or keyboard reveal, then the real row becomes
  accessible. Each opening reads tasks afresh instead of replaying stale visibility from cache.
- **A row marks its audience the way its card does**: the open redaction ring and "All
  friends" for an all-friends task, the ring opened by the count beside named friends,
  the share glyph beside "from …" on a friend's task. Private stays unmarked, and no row
  shows urgency.
- **The empty field teaches the operators.** Its hint reads "Search tasks", and the last
  word rolls through categories `#`, people `@` and shortcuts `>` like a counter — a
  column of words moving up one row, with a copy of the first at the end so the loop
  never runs backwards. Still under reduced motion.
- **The footer is contextual.** It shows only the keys that act on the highlighted row —
  Enter's verb changes with it ("open", "narrow", "go", "create"), Tab appears only where
  it narrows, Escape says whether it will clear, step back or close — and its key caps go
  down when the real keys do.
- **The panel never changes size while typing.** From `md` the results area has a fixed
  height (`min(27rem, 58vh)`), so the field and the footer stay put under the eye.
- **Best group first, then grouped.** Ranking and grouping pull in opposite directions; a
  purely score-ordered list interleaves kinds. Each kind is ranked inside its group, and
  the group holding the single best match comes first, so each heading appears once and
  `Enter` on a fresh query lands on the obvious result.
- **The ARIA combobox pattern, not a focus walk.** Focus stays in the input and
  `aria-activedescendant` moves, so the arrows never interrupt typing and the highlighted
  row is still announced. Rows follow the pointer on `pointermove`, not `pointerenter`: a
  list scrolled by the keyboard slides rows under a resting pointer.

#### Search visibility and input

A person may want to find a task they hid without displaying its title
to someone looking over their shoulder. The [palette](../frontend/src/components/command-palette/index.tsx)
requests `revealHidden=true` for matching. This is a deliberate exception to
[default hidden-card masking](auth-security.md#hidden-shared-todo-privacy).
The browser can receive the text. Visual blur and the accessible name
control presentation, while the server decides whether access still exists.

| State | What the person sees or hears | What to check |
|---|---|---|
| First hidden match | A blurred row with a generic name. Highlight alone leaves it veiled. | An initial result cannot disclose the title through the accessible name. |
| Pointer or arrow moves to the row | The title becomes readable without moving focus out of the input. | Change the query or move away and check that the row is veiled again. |
| A shared task changes | Search retires the affected match while it checks access. | A late response cannot restore the old choice or send Enter to a different task. |
| An unrelated lookup is slow | Title matches remain usable while category or friend data arrives. | Type immediately, verify focus and compare the first matching frame with the response. |

Typing searches the loaded rows locally. Each opening requests fresh task
data. Reusing category or friend metadata is a separate choice. See the
[interaction tests](../frontend/src/test/components/command-palette.test.tsx),
[search timing and request counts](frontend.md#search-timing) and
[behaviour by input method](features.md#command-palette).

### `useListNavigation` — the cursor is an id

An index survives nothing this list does to itself. Completing a task removes a row, a
filter change replaces the whole array, a realtime update reorders it — and an
index-based cursor then points at a different task than the one the user was reading.
When the active id genuinely disappears the cursor falls back to the nearest surviving
position rather than to nothing: losing your place entirely is what makes keyboard
navigation feel broken, and it is the most common way a hook like this is wrong.

The ring belongs to the keyboard. A click still moves the cursor's place — roving tabindex
remembers the last row anyone touched — but a pointer press is not a request to see a
keyboard cursor, so it hides the ring until `Tab`, a move or a jump shows it again, and a
hidden cursor's action keys do nothing. Before this, clicking a card drew an outline around
it that only `Escape` removed.

Three guards that are the difference between a working list and a demo:

| Guard | Without it |
|---|---|
| The event target is not an `input`, `textarea`, `select` or `[contenteditable]` — tested with `closest()`, not `isContentEditable` alone | Typing "extra jam" into a composer edits a task, toggles three others and deletes one |
| A focused `button`/`a`/`[role=button]` keeps `Enter` and `Space` | One press both completes the task and opens it |
| `enabled: false` **detaches** the listener rather than filtering inside it | An open dialog has keys pulled out from under it |

`Shift` rewrites the character it produces: `Shift+j` arrives as `"J"`, not as `"j"`
with `shiftKey`. Reading `event.shiftKey` on the `"j"` branch matched nothing, and the
extend-selection binding was dead code that typechecked.

One `window` listener serves the whole list, in the **bubble** phase so a popover inside
a row can claim a key with `stopPropagation()`. That makes the hook single-instance per
page — a second list's `defaultPrevented` guard trips on the first's `preventDefault()`
— which is right for a list nested in a list and would need a scope for anything else.

**The number keys belong to whatever was aimed last.** `1`–`5` also set the priority of the
card under the pointer, on every surface with task cards (`lib/priority-keys.ts`). A page can
hold a resting pointer and a keyboard cursor on two different cards, and a key must change
exactly one of them: the pointer when it moved, wheeled or pressed after the cursor last moved,
the cursor otherwise. "Under the pointer" is read with `elementFromPoint` when the key lands,
never remembered from a hover, because cards glide and pages scroll under a still pointer. A
changed card answers with its meter — the segments fill one after another from the old level
and the `n/5` rolls — so the press is seen, and a press for the level it already has ticks the
meter rather than meeting silence.

### `PresenceRow` — first mount is not an event

The difference between two consecutive id sets is an arrival. The set that was already
there when the page loaded is not: somebody who was in the task before you opened it did
not just walk in. Without that rule a page load rings every participant simultaneously
and teaches the user, on their first exposure, that the ring means nothing.

An *unchanged* set must not clear the arrival either. The parent re-renders for reasons
of its own — a sibling's state, a poll returning identical data — and recomputing
"nobody is new" on those renders cuts the ring off mid-draw.

Worker names are resolved on the client against the friend list the editor has already
loaded. The server resolves live worker identities only for subtask reads; asking the
list endpoint to enrich them would be an identity lookup per task across a 200-task
page, which is the N+1 this codebase already avoids for author names. The only people
it can fail to name are people the viewer is not friends with — who, by `INV-AZ-3`,
cannot be in a task the viewer is looking at.

### `RedactionBadge` — the one sanctioned non-transform animation

Rule 1 of the motion system is transform and opacity only, and this is the exception it
allows. It is a real exception rather than a shortcut: **no transform turns an arc into
a longer arc.** Scaling the circle changes its size; rotating it moves the gap without
resizing it. framer-motion's `pathLength`/`pathOffset` set `pathLength="1"` on the
element and write the dash pattern in normalised units, so each frame interpolates two
attributes of one SVG element — no layout, no reflow of the label beside it.

`initial={false}`: the badge must be correct on its first paint. Animating in from a
closed ring would show every task as private for 220ms on load.

With reduced motion, both the badge and the larger `AudienceRing` change the
SVG dash and offset immediately. The landing page's interactive examples keep
one sentence in each polite live region. A new selection replaces the text
in place so the previous reading cannot overlap it. With motion enabled,
the sentence rises 8px as it appears. Rapid changes share the same entrance
until it finishes. With reduced motion the text is immediately visible.

### `UpdatePill` — an `aria-live` region that stays silent

`aria-live` fires on every mutation inside the region. A region wrapped around a
realtime counter turns a burst of ten ticks into ten interruptions, each cutting off the
last. Three things together prevent that, and all three are required:

1. **The region holds no count.** It says updates exist; how many is on the button's
   accessible name, which is read on arrival and never announced on change.
2. **The region is a sibling of the button**, so the rolling digits — which mutate the
   DOM on every arrival — are outside it.
3. **The text is written once, by an effect, into a region that rendered empty.**
   Mounting a live region with its text already in place is the case browsers disagree
   about; mutating one already on the page is the case they all handle.

The region mounts and unmounts with the batch, so each batch earns exactly one
announcement.

### `SelectionBar` — the count before the verb

Show how many tasks are selected before asking what to do with them.
Roll only the count when it changes. If only one of three tasks can be
deleted, keep **Delete 1** visible beside the total. The accessible name
includes the affected count. Bulk actions always require an explicit press.

At 320px, keep the count, Complete, Delete and the clear button in view
together. Shorten the count label or use a second row before clipping an
action. Each control needs its full 44px target. Check the right edge of
the last button against the bar itself. A page can fit its viewport while
the actions inside a scrollable bar are hidden.

The bar sits on the `sticky` tier. It publishes its measured height through
`--pl-dock-clearance` so Undo can appear above it. When the bar first opens
or changes height, keep the keyboard cursor and the active task's controls
clear of both the bar and the safe area. Move the list only as far as
needed. A touch selection should leave the content under the finger still.

### `CreateTodoPanel` — one task-create surface

Dashboard and Tasks use the existing panel for both pointer creation and
keyboard/palette requests. `titleRequest` distinguishes the latter so they focus the
title; pointer opening keeps its existing focus behavior. See § 9.7 and
[the creation contract](features.md#new-task-from-the-keyboard-and-palette).

---

## 13. The two devices

Design for two common situations. On a phone, someone may capture a task
with one hand or glance at what is late. On a desktop, the same person may
compare deadlines and work through a list by keyboard. A tablet or a narrow
desktop window can combine these needs. Use available space to choose the
layout and input capabilities to size the controls.

### The phone: reachability decides the layout

| Band (390 × 844) | What may live there |
|---|---|
| 0 – 140 | The screen's title. **Nothing interactive** |
| 140 – 360 | Reading, secondary links |
| 360 – 560 | Content, cards |
| 560 – 844 | **Every primary action** |

The former fixed capture control has been removed; creation uses the New task panel.
For remaining controls fixed over a scroll region, reserve clearance for their actual
height and the safe area so the last row remains reachable.

Safe areas are `pt-safe` / `pb-safe` / `pl-safe` / `pr-safe` in `globals.css`. Any fixed
element touching an edge uses them.

**Where the phone hits a wall, say so.** Seven 44px calendar cells need 320px; at 360px
the app's own gutters leave 328px, which is 8px for the entire calendar frame. Those
cells are 39.7 × 44 at 360px — above WCAG 2.5.8's 24 × 24 floor, below this project's
stricter 44. That is arithmetic, not an oversight, and it is recorded rather than
quietly rounded away.

### The desktop: density, and the keyboard

At 1440px the question is not whether things fit but whether the screen earns its width.
A hero band holding one sentence across 1440px is a screen that has been filled rather
than used.

The keyboard is a first-class interface here, not an accessibility obligation — see
[`frontend.md` § The keyboard](frontend.md#7-the-keyboard) for every binding. Two rules
belong to the design system rather than to the implementation:

- **Every action that has a key shows it.** The command palette prints the shortcut
  beside each command; the `?` map prints all of them. A product that hides its
  keyboard in documentation has a keyboard that nobody uses.
- **Hover belongs only to what is clickable.** Card actions appear under the cursor over
  `fast` 160 on `standard`. On a device with no cursor — detected by
  `@media (hover: hover)`, never by width — they are always visible.

---

## 14. Words

The interface writes in English, in plain declarative sentences, and it is consistent
about which word means which thing.

### Rules

1. **A button names its action.** "Save", "Delete", "Share" — never "OK", never "Done",
   never "Submit". A user reading a button should know what will have happened.
2. **An error says what went wrong and what to do.** One without the other is a dead
   end; a reference id belongs beside them, not instead of them.
3. **No codes, no jargon, no stack traces** in anything a user reads. `StatusPanel`
   deliberately has no slot for `error.message` for this reason — it takes a
   `referenceId` instead.
4. **Small caps only at `caption` 12px, and only for section dividers.** Uppercase is a
   structural signal here, not emphasis.
5. **Sentence case everywhere else**, including buttons and headings.
6. **No Russian in shipped strings.** 1153 characters across ten files were removed;
   what remains is keyword data for legacy icon matching, marked as data.

### One concept, one word

| Concept | The word | Never |
|---|---|---|
| A unit of work | **task** | todo, item, entry |
| A nested unit | **subtask** | child, sub-item |
| A task with its timeline | **branch** | thread, discussion, feed |
| The people you share with | **circle** | friends, team, members |
| Who can see a task | **audience** | visibility, sharing list |
| Who can see a task, and hiding it from your own list | **redaction** | hiding, privacy mode |
| Taking a task into work | **take** | claim, assign, start |

> **`redaction` names what is built, not what was planned.** The word covers the
> audience arc (`RedactionBadge`) and per-viewer hiding, where a task you have put out
> of sight reads `Hidden task` because the server redacted it before it reached you. It
> does **not** cover showing different people different subsets of a task's fields:
> that is designed and not implemented, and nothing in `Services/` does it. This row
> previously read "hiding fields from part of the circle", which reserved the
> vocabulary for a feature the product does not have — and the landing page duly
> promised it in those words for as long as the row stood.

A synonym is not a stylistic choice. Two words for one concept make a reader wonder
what the difference is, and there is no answer.

### Refusals

| Situation | What it says |
|---|---|
| The network is unreachable | "Can't reach Planora. Check your connection and try again." |
| The server failed | "Something went wrong on our side. Try again in a moment." |
| No permission | "You don't have access to this task. Ask its owner to share it with you." |
| Gone | "This task no longer exists. It may have been deleted." |
| The session expired | "Your session expired. Sign in to continue." |

Five situations, five sentences. Collapsing them into one generic message saves nothing
and costs the user the only clue they had.

---

## 15. Showing data

The small decisions that are wrong in most products, and where they are made here.

| Kind | Rule | Where |
|---|---|---|
| Dates | One locale, `UI_LOCALE = "en-US"`, always explicit | `lib/datetime.ts` |
| Numbers that change | Rolled, `tabular-nums`, sized by the digit, reserved with `minDigits` | `NumberRoll` |
| Numbers at rest | `tabular-nums` wherever a column of them can line up | — |
| A quantity with a target | "3 of 5", with the first number rolled | `PresenceRow` |
| A magnitude | Filled length, never hue | `PriorityMeter` |
| A person | Face, then name, then initials — in that order of preference | `Avatar` |
| A count of people | Faces up to four, then `+N` | `PresenceRow` |
| Nothing | A `StatusPanel`, never an empty container | `StatusPanel` |

### Dashboard and Insights

Keep the week links and their arrows together. On narrow screens the heading
can wrap beside the count. The report's four section shortcuts lead to headings
with room for the app bar. **Back to top** returns keyboard focus to report
navigation. Each timing band has a text label and a count. Keep the selection
mark visible after the pointer leaves.

The overview reserves space for the result, chart and retry state before the
requests finish. The headline and deadline buttons use the same set of owned
tasks. Active tasks below can include work shared by others. Keep the two
counts visually attached to their own labels. A week of zeroes and an
unavailable week must look different.

The seven bars on Dashboard share one tab stop. Arrow keys move by day,
Home and End move to the edges and Enter opens that exact archive day.
Only the personal report offers this shortcut. Older gateways have a
different task scope and keep a read-only chart.
Insights shows seven completed local days or four groups of seven days.
The daily map prints dates and counts on all 28 buttons. Colour reinforces
the counts. A pressed state and an outline identify the chosen day. Each timing
segment has a labelled row that opens the matching tasks. The due strip uses
calendar dates, always starting tomorrow, with absolute counts below its bars.
The on-time fraction excludes undated tasks and always states its denominator.
The daily table preserves every number at both scales. A chart selection has
a visible label, pressed state and a corresponding list. Arrow keys move
between columns. Home and End reach the boundaries. The selected column
has an underline as well as color. On small screens the link below the chart
moves focus to the list. Deadline buttons also focus their result. Appending
another page moves focus to the first newly loaded title.

Use the shared panel entrance and reduced motion behavior. Keep the labels
and hit targets still while a bar moves. A new measurement cannot briefly
display yesterday’s numbers as today’s result. Display an obsolete selection
as a refresh action and remove its rows.

#### From a number to the matching tasks

| Selection | What the number counts | How to keep the reader oriented |
|---|---|---|
| Archive day | Tasks still closed whose completion falls on that local day | Underline the day and repeat its full date and count above the result |
| Four-week view | Four consecutive seven-day groups ending yesterday | Keep the 28 individual dates available in the daily map and table |
| Compare weeks | Tasks still closed, closures per day and active days in two adjacent groups | Use one bar scale for both groups. Keep the chosen pair when opening the preceding week's list |
| Compare weekdays | Two dates for each weekday and their difference | Align the columns, keep the full date in each accessible name and underline the chosen date |
| Dashboard totals | Today and closures without timestamps sit outside the seven bars | Give the bars one moving tab stop. Put both extra links after them in reading order |
| Open deadlines | Overdue, today, later and undated tasks | The seven upcoming dates start tomorrow. When tomorrow becomes today, carry the selection to Today and update the address |
| Deadline timing | Early, on the day, late and undated closures | Keep the four rows in bar order. Show the on-time numerator and dated denominator. With no dated tasks, explain why there is no percentage |

A deadline is a calendar label. A completion is an instant converted into
the viewer's day. An end date of 12 March remains 12 March for someone west
of UTC, even when their completion belongs to 11 March. Show the report zone
next to the period. Distinguish an empty interval from a failed request and
from a previous result awaiting verification.

On narrow phones, reserve two lines for the Dashboard headline in both its
skeleton and loaded states. A one-line loading label can otherwise move the
task list when a count arrives.

Keep the period control mounted during a refresh. Preserve the number of
pages the reader opened and their scroll anchor. When access or membership
may have changed, reserve space for rows while verifying them. Never leave
old links active underneath the heading of a new selection.

### Focus and the weekly plan

The seven daily targets each keep at least 44px. If there is less room,
only the chart scrolls horizontally. Make the current keyboard target visible
and distinguish a selected day from hover.

The live timer answers “What am I working on?” and Recorded time answers
“How much time is in this report?” Show the running or paused label beside
the task. Keep the clock in tabular figures and out of live announcements.
Put the report's cut-off time next to its total. Today belongs to the Focus
period. The completed-day chart in Insights ends yesterday.

Keep the primary action in place when Pause becomes Resume. If the task
has closed, explain the change and leave Stop and Switch task within reach.
Use a left-anchored fill and a written count for the weekly plan. A completed
item has a check and an accessible state. The user can distinguish an open
task link from its separate start button without hovering.

Treat the unsaved selection as a draft. Keep its IDs in memory within the
current session. Hide unavailable titles until access is checked again.
After a temporary failure or a change of week, explain what changed and let
the person review the selection before saving. A lost acknowledgement must
offer a safe retry and a way to check the journal.

### Conversations and links

Use the sender name, alignment and corner shape to distinguish sides of a
conversation. The paper fill supports those cues. Keep the unread marker,
the current search match and keyboard focus visually distinct. A reader
looking at an earlier message keeps their position when a new one arrives.
Offer a direct route to the latest messages.

| Action | Immediate feedback | Recovery or return |
|---|---|---|
| Follow a reply | Show the quoted source, keep its sender and time visible | Return to the reply. A removed source shows a deletion label with no old excerpt |
| Find text | Highlight the visible words. Give a position within the matches | Closing search restores the trigger. A background refresh preserves the query |
| Inspect a link | Keep the readable label and destination distinguishable | Reveal the full address on request. Excerpts and search use the visible text |
| Attach a task | Show the attachment beside the draft and provide a removal control | Recheck access after returning. An uncertain retry states that it includes the original task |
| Return to a conversation | Identify the restored draft and offer to discard it | Each thread has its own draft. Wait for a verified conversation before showing it |
| Send | Keep the composer sized and the action locked while awaiting confirmation | Retry with the same command or check the latest history. Explicitly discarding a draft does not delete a delivered message |
| Replace a friend code | Keep the square frame stable while the request runs | Hide an unconfirmed replacement and offer a fresh code. Describe only the version whose status is known |

In a task branch, distinguish an unloaded original from a deleted one.
Name **Load more messages** when another page is available. Keep the
reader at the reply while the page loads. Following the quote again moves
focus to the source with a single scroll. With reduced motion, show the
source immediately with a static inset outline. In direct chats, preserve
the return to the exact reply even when the thread opens a different page.

When a mobile keyboard opens, keep the reply chip, input and Send reachable.
Let the formatting preview scroll within its own area. Check that closing
the preview leaves the caret on the same line and the last message visible
for a reader who was already at the bottom.

Across all these surfaces, a session or friendship change ends the old
context. Clear its names, drafts, selections and return targets before
showing the next person's content. A refresh within the same context
should preserve input and focus.

### Shared formatting

**Pass an explicit locale for shared formatting.** `lib/datetime.ts` fixes `en-US`;
an implicit locale can differ between the server and browser and cause a hydration
mismatch. The helpers still use the runtime timezone, so locale pinning alone
does not make a timestamp near midnight identical across machines. Date pickers
and the completed archive intentionally form browser-local calendar windows.

**A `+1` chip is not a collapse.** It is exactly as wide as the face it replaces, so
hiding a single overflowing person trades a human being for a numeral and reclaims no
space. Collapse only when it buys something.

---

## 16. Anatomy: the task card

The card is the product's main object, and it is where every rule above has to hold at
once. It is worth reading as a worked example.

| Element | Token | Rule it obeys |
|---|---|---|
| Surface | `bg-paper`, `border` (1px), `rounded-lg` via `Card`, `shadow-sm`, lift `y: -2` on hover | Keep the paper opaque and the elevation neutral. Confine category colour to the task's identifying marks. The shadow should never be needed to read the task's state |
| Title | `body` on phones, `title-sm` from `sm`, `font-semibold`, `ink`, `line-clamp-3` | Shown in full up to three lines. It used to be cut at 40 characters in JavaScript whatever the card's width, so a wide card still read "battery for the smok…" |
| Controls | A 32px rail centres the completion mark between equal tracks. Active cards reserve 106px inside `p-5`. The eye sits below the circle | On expanded active cards the owner’s trash button sits above the circle. Keep the three 44px targets separate even at the 148px minimum height. On completed cards place the trash button by the title. Disable deletion during a visibility or completion change |
| Chips | one shape: `h-6 rounded-sm border-line bg-paper-sunken px-2 text-caption font-semibold text-ink-muted` | Category, audience, workers, expected date and delay. There were five chip styles on one card; "in work" is the only tinted one (`accent-surface`), and delay the only warn one |
| Completion control | `InkCheck`, 44 × 44 | The one multi-step entrance in the product |
| Priority | `PriorityMeter` | Magnitude as filled length — never hue (rule 5) |
| Category | `caption`, the user's own colour | `@colour-data`: their choice, stored against their data. Landing fixtures and sandbox responses supply the same name, icon and colour metadata; the sharing demo’s Home colour is `CATEGORY_COLOR_SWATCHES[1]`. A masked viewer copy carries none of the owner’s category metadata. |
| Due date | `caption`, `tabular-nums`, “Overdue” in `alert` beside the date | Keep a range such as “Sep 24 – Sep 26” together. Retain the written state when colour is unavailable |
| The frame | `border-alert` when urgent, due today or overdue, `border-accent` when shared, `border-line` for a private task | Urgency takes precedence. The audience indicator stays visible on an urgent shared task. The check and workers chip show work in progress. Keep the frame, keyboard cursor and selection separately legible |
| Presence | `PresenceRow` | One `sr-only` sentence, never a label per face |
| Keyboard cursor | `outline-2 outline-offset-2 outline-ink` | An outline, not a ring: it follows `border-radius` without being told, and it is **not** the focus indicator — focus may legitimately be elsewhere while the list still has a cursor. Drawn only for the keyboard: a pointer press hides it |
| Selection | `data-selected` with an inset mark or a check | Reserve the outside edge for the keyboard cursor. Follow the card's rounded corners on both edges. A shared or overdue frame stays visible between them |
| The whole surface | — | Press records its rect for the dialog to grow from |

Three things the card must not do, each of which it did at some point:

- **Encode a state only in colour.** Completed is opacity plus a struck title plus a
  filled mark, not a green tint.
- **Animate at rest.** A card that breathes is a card that cannot be read past.
- **Claim ARIA it cannot honour.** It is not a `listbox` `option`, because it contains
  focusable children; it says `aria-current` and stops there.

---

## 17. Failure modes this system is built against

Each of these shipped. None produced a build error, a type error, or a failing test.

| Failure | How it hides | The guard now |
|---|---|---|
| A Tailwind class that names nothing (`bg-primary-600`, `text-orange-700`) emits no CSS and no error | The element just loses a style. The segment error page's Retry button was white-on-transparent — invisible — on every error page | `tools/ui-audit/class-audit.mjs`, run after a build |
| `tailwind-merge` treats an unrecognised `text-*` as a colour and drops the size | `cn("text-body-sm", "text-ink-subtle")` silently loses `text-body-sm` | `lib/utils.ts` teaches `extendTailwindMerge` every custom scale, read from the token object |
| A `useRef` focus trap on a portalled dialog never engages | The portal mounts a tick late, the effect finds `null` and never re-runs. Every modal shipped with a dead trap while the hook's own tests passed | The hook uses a callback ref backed by state; the portal case is a test |
| `pointer-events` inheritance kills a pseudo-element hit area | The target looks 44×44 to a measuring script and accepts no taps | Explicit `pointer-events: auto`, documented in the utility |
| An opacity modifier on a non-colour utility (`text-center/30`) | Matches nothing. That empty state was never centred | `class-audit.mjs` |
| A codemod rewriting tokens inside CSS value strings | `animation: "… ease-out"` became an invalid `ease-emphasized`; the animation silently stopped | Never run a token codemod over string values without re-running the build and `class-audit.mjs` |
| `outline-none` suppressing the one focus indicator | Tailwind sets `2px solid transparent`, not `none`, so a probe that checks for an outline's presence sees one. Six auth routes had no visible focus at all | `focus-scan.mjs`, which measures the indicator's contrast |
| A per-component focus ring replacing the shared styles | Four historical Button variants at 1.12:1 to 2.10:1, below the project's 3:1 contrast check | The same scan, plus the shared CSS and field-specific focus classes |
| A `<kbd>` shortcut hint inside a button | It joins the accessible name — "New Category" announced as "New Category c" | `aria-hidden` on the hint, `aria-keyshortcuts` on the button |

---

### The escape hatches, and why each one is allowed

The following exceptions have specific owners. Review the reason for each
new use against the current source. Counts from an earlier scan are historical.

| Exception | Owner | Review question |
|---|---|---|
| `!important` | `globals.css` | Does the override protect scroll lock, readable input size on iOS or the reduced-motion preference? |
| Inline `style` | The component measuring geometry or rendering data | Does this value depend on live measurements or data? Use tokens and `--pl-*` for theme values |
| SVG stroke animation | Checks, rings and audience arcs | Does `pathLength`, `stroke-dasharray` or `pathOffset` communicate a change that moving the whole shape cannot express? |

Two data exemptions work the same way, declaring themselves in the file rather than in
a list held elsewhere — a list goes stale the first time a file moves:

- **`@colour-data`** — [data and colour-space definitions](#the-colour-data-exemption)
  have local explanations and a source marker.
- **`@legacy-data`** — a string is stored data, not interface copy. One file: the
  keyword matcher that picks an icon for system events written before the UI moved to
  English. Those rows are still in the database verbatim and are never rewritten, so
  deleting the keywords would change no string a user reads and would silently blank
  the icon on every event older than the migration.

---

## 18. Extending the system

### Review sequence

Review a short journey across screens before checking isolated controls.
Use the same tasks, names and dates throughout. Include a long Cyrillic
title, a multi-line link, a private task and a shared task due today.

| Journey | Interrupt it here | Verify at the end |
|---|---|---|
| Dashboard → Insights → day → Show more | Change period during a read, then return after midnight | Date, address, selected mark, heading and rows agree. A stale page cannot append to the new one |
| Tasks → card → editor → branch | Close during entry, open again and follow a quote beyond the loaded page | One dialog owns focus. The original is shown or the user gets a clear recovery action. The list returns to its anchor |
| Tasks → J → Shift+J → J | Move the cursor off a selection while the action bar opens | The cursor moves to the next card. Both selected cards keep their marks. The full action labels, affected count and clear button fit at 320px |
| Categories → New category → choose a swatch → Cancel | Open an existing category with a different colour, then return to creation | Both field prompts fit. The saved colour belongs to the existing category. A fresh form opens in graphite |
| Branch → load two pages → read a middle message | Delete the day's first message and add another at the end before the next refresh | Keep one separator keyed by local date. Remove the deleted text immediately. The same line stays in place after the list settles |
| Focus → weekly plan → choose several tasks | Hide the tab, fail the next page, return and save across a week boundary | The selection can be reviewed. No task silently moves into another week's plan |
| Chats → attach → send → check history | Lose the response, open global search, then retry after rate limiting | One message, one attachment, one delivery identity. The draft belongs to the same conversation |
| Phone menu → workspace link → Back | Press Escape and Tab before the closing animation ends. Reopen immediately | The closing surface never takes a tap or keyboard focus. The next menu opens once |
| Profile → Connect → replace code | Lose the replacement response | No stale code is presented as current. The next action is explicit |

Check the narrowest layout at 320px, a phone at 390px, the intermediate
layout at 768px and a wide screen at 1440px. Also inspect both sides of
any breakpoint the change touches. Use touch, a fine pointer and keyboard
alone. Repeat with reduced motion and forced colours. Check long content,
empty results, slow loading, an error and a successful retry.

Inspect the first frame, the interruption and the settled frame at normal
speed and frame by frame. Check for an extra flash, a late layout correction,
an unexpected scroll, clipped focus or two controls responding to one press.
A still image can show clipping and contrast. Record the transition or sample
the rendered positions to judge motion. Keep the viewport, input method,
motion preference and build revision with the evidence.

For the branch check, measure the same visible message before the edit,
after the edit and after removal. Keep the reader away from either end of
the list. With no intervening user scroll, the three settled positions
should span less than 2 CSS pixels. Check the intervening frames for a
duplicate date heading, even when the final coordinates agree.

### Implementation checks

1. **Reach for an existing token first.** A new value needs a reason that names what the
   existing ones cannot express.
2. **Add it to `design-tokens.ts`, nowhere else.** The Tailwind theme is derived; adding
   a value to `tailwind.config.ts` directly re-creates the drift the derivation exists to
   prevent.
3. **Measure the contrast before committing to a colour.** Run
   `node tools/ui-audit/contrast-scan.mjs` and put the figure in the token's comment,
   as every existing colour has.
4. **If it is a colour that is data, mark it `@colour-data`** with the reason, in the file
   that holds it.
5. **Run the gates.**

```powershell
npm --prefix frontend run build
npm --prefix frontend run test:coverage
node tools/ui-audit/class-audit.mjs
node tools/ui-audit/a11y-static.mjs
```

`focus-scan.mjs` and `live-scan.mjs` need a running production server; start one,
then:

```powershell
node tools/ui-audit/focus-scan.mjs
```

---

## See also

- [`frontend.md`](frontend.md) — architecture, patterns and conventions of the frontend
- [Interface checks](../tools/ui-audit/README.md) — source, CSS and browser measurements
- [`testing.md`](testing.md) — suites, commands, coverage gate
