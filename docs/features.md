# Features

This reference describes confirmed Planora behavior and points each feature back to implementation files.

<!-- contents:start -->
## Contents

- [Authentication And Session Lifecycle](#authentication-and-session-lifecycle)
- [CSRF Protection](#csrf-protection)
- [Profile, Security, And 2FA](#profile-security-and-2fa)
- [Friendships](#friendships)
- [Categories](#categories)
- [Todos](#todos)
- [Task Workers ("In Progress")](#task-workers-in-progress)
- [Task Comments (Collaboration Service)](#task-comments-collaboration-service)
- [Shared Todos And Hidden Viewer Preferences](#shared-todos-and-hidden-viewer-preferences)
- [Messaging](#messaging)
- [Realtime Notifications](#realtime-notifications)
- [Live Sync And Branch Presence](#live-sync-and-branch-presence)
- [Product Analytics Events](#product-analytics-events)
- [Sign-in, Create-account, Recovery And Verification Screens](#sign-in-create-account-recovery-and-verification-screens)
- [The Landing Page](#the-landing-page)
- [Animated Background](#animated-background)
- [Automatic data cleanup (retention)](#automatic-data-cleanup-retention)
<!-- contents:end -->

## Authentication And Session Lifecycle

### Purpose

Register users, log in, maintain browser sessions, rotate refresh tokens, log out, and restore sessions after page reload.

### User Flow

1. User fetches CSRF token.
2. User registers or logs in.
3. Auth API returns an access token in JSON and sets an httpOnly refresh cookie.
4. Frontend stores access token in memory and user metadata in session storage.
5. On `401`, frontend refreshes once using the cookie, rotates the refresh token, and retries the request.
6. Logout revokes the server-side refresh token when possible and always deletes the cookie.

### Implementation

- `Services/AuthApi/Planora.Auth.Api/Controllers/AuthenticationController.cs`
- `Services/AuthApi/Planora.Auth.Application/Features/Authentication`
- `frontend/src/lib/auth-public.ts`
- `frontend/src/lib/api.ts`
- `frontend/src/store/auth.ts`
- `docs/DECISIONS/0002-http-only-refresh-cookies.md`

### Key Rules

| Rule | Source |
|---|---|
| Refresh token is not returned in login/register/refresh JSON. | `AuthenticationController.cs` |
| Refresh token cookie path is `/auth/api/v1/auth`. | `AuthenticationController.cs` |
| Persistent refresh cookie is used only when `rememberMe` is true. | `AuthenticationController.Login`, `RefreshToken` |
| Access token is not persisted by the frontend store. | `frontend/src/store/auth.ts` |
| Refresh uses a separate public auth client to avoid interceptor recursion. | `frontend/src/lib/auth-public.ts` |

### Edge Cases

- Missing refresh cookie returns `204 No Content` so silent restore can fail without a browser console error.
- Invalid refresh clears the cookie.
- CSRF is still required for state-changing anonymous auth endpoints.
- Cold session restoration waits one bounded `Retry-After` window and retries a limited CSRF/refresh request once before completing; only a real token unlocks protected content.

## CSRF Protection

### Purpose

Protect browser state-changing requests that rely on cookies.

### Implementation

- `GET /auth/api/v1/auth/csrf-token` in `AuthenticationController.cs`
- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Middleware/CsrfProtectionMiddleware.cs`
- `frontend/src/lib/csrf.ts`

### Key Rules

- CSRF validation applies to `POST`, `PUT`, `PATCH`, and `DELETE`.
- When the cookie is absent, concurrent callers share a single token read per tab. The browser cancels that GET after 10 seconds, so a stalled read cannot indefinitely hold up refresh in other tabs. A subsequent call can retry.
- gRPC requests are excluded.
- The middleware compares `X-CSRF-Token` header and `XSRF-TOKEN` cookie with constant-time comparison.

## Profile, Security, And 2FA

### Purpose

Let users manage profile data, password/email changes, email verification, sessions, login history, and TOTP-based 2FA.

Profile sections follow this order — Profile, Friends, Security, Sessions, History and
Admin for administrators. **Clear history** asks for confirmation. It hides sign-in
events through the newest entry seen on page one across devices. A new sign-in
remains visible. Clearing the list leaves sessions and security records intact.

During sign-in, select a digit to correct it. Submitting a partial code returns focus
to the input. A late refusal leaves newer digits intact. In the profile, Enter confirms
a complete setup code. Escape cancels setup and returns to the control that opened it.
Email and password forms focus the first invalid field and prevent duplicate submissions.

### Implementation

- `Services/AuthApi/Planora.Auth.Api/Controllers/UsersController.cs`
- `Services/AuthApi/Planora.Auth.Application/Features/Users`
- `Services/AuthApi/Planora.Auth.Infrastructure/Services/Authentication/PasswordValidator.cs`
- `frontend/src/app/(app)/profile/page.tsx`

### Key Rules

| Area | Behavior |
|---|---|
| Profile update | `firstName` and `lastName` are trimmed, required, max 100, accepting Latin/Cyrillic letters, whitespace, hyphens and apostrophes; registration keeps its two-character minimum. Profile picture URL max 500, accepting absolute HTTP/HTTPS or the exact content-addressed `/avatars/{userId:N}/{hash}/{size}.webp` storage path (sizes 64/128/512). Null/empty removes the picture. |
| Avatar upload | `POST /me/avatar` accepts JPEG/PNG/WEBP up to 5 MB, 64×64..4096×4096. Server validates MIME, magic bytes, and dimensions; re-encodes to WebP (lossy q=85); strips EXIF/ICC/XMP; emits three variants (64/128/512). URLs are content-addressed `/avatars/{userId}/{hash}/{size}.webp` with `Cache-Control: public, max-age=31536000, immutable`. Each upload prunes the user's prior hash directory. `User.ProfilePictureUrl` holds the medium (128) variant. |
| Password strength | min 8, max 128, uppercase, lowercase, digit, special char; the client mirrors the Auth API Unicode special-character rule (a Unicode letter alone is not special; underscore is). Changed-password weak/sequential/repeating checks remain in place. |
| Profile actions | Email and ID invitations each allow one pending submission. Typing the next invitation is safe while waiting. The account ID stays selectable if clipboard access fails. Failed history loads retry the same page. Accept and reject are mutually exclusive per incoming request. |
| Client email and avatar validation | Every email-entry form limits trimmed addresses to 255 characters. Both profile photo pickers accept JPEG/PNG/WebP only, rejecting empty files and files over 5 MiB before upload; HTTP 413 and 415 have distinct guidance. |
| Email verification | registration/change-email create a 24-hour token; `GET /auth/api/v1/users/verify-email?token=...` confirms it; profile `POST /me/verify-email` sends a fresh link for the signed-in user. `Email__Provider=GmailSmtp` sends real Gmail messages; default `Log` provider records only the subject; it never writes recipients or action-link tokens. User DTOs expose `isEmailVerified` and `emailVerifiedAt`. |
| Compromised password check | HIBP k-anonymity lookup is enabled by config default in `PasswordValidator`; lookup failure logs and does not block. |
| 2FA enable | returns setup data (secret + QR code URL). |
| 2FA confirm | requires a 6-digit TOTP code for a pending setup; success returns 10 single-use `XXXXX-XXXXX` recovery codes, PBKDF2-hashed (HMAC-SHA512, 210,000 iterations). Confirming an already-enabled account is rejected; codes are not regenerated by repeated confirmation. |
| 2FA login | TOTP code is tried first; if it fails, a recovery code is accepted as a fallback. |
| Recovery codes in Profile | The recovery heading takes focus as soon as the codes appear. A later security status refresh preserves keyboard focus on the acknowledgement button. |
| TOTP secret | encrypted at rest with ASP.NET Core Data Protection. |
| Password change / reset | invalidates all existing access tokens via per-user security stamp in Redis. |
| Admin users | admin-only user list/statistics/detail endpoints exist. |

### Frontend Behavior

- The profile header shows the avatar, identity and account status. The security summary counts verified email and two-factor authentication. It shows **Checks unavailable** until both states are known. In the name form, Enter saves and **Reset names** restores the last saved values.
- The section rail sticks below the desktop toolbar. On smaller screens the links wrap into a grid. The current section carries `aria-current`. Picking a section moves focus to that section and respects reduced motion. Sections load on first view and can be refreshed separately.
- Friends, incoming requests, sent requests and blocked contacts each keep their own controls. Back navigation from a conversation returns to the Friends section. Administration requires the corresponding role.
- Character-limited profile fields use the shared input counter and warning styling used elsewhere in the frontend.
- **Changing the password** (`frontend/src/components/profile/change-password-form.tsx`): three labelled
  password fields with Caps Lock warnings; the new one shows the live `PasswordChecklist` and is checked
  with `NEW_PASSWORD_SCHEMA` (the server runs the same extra checks on a change as on a reset), the
  confirmation says "Passwords match" as it is typed, and the button blocks re-entry while the request
  runs. Each refusal lands on its field — `INVALID_PASSWORD` on the current password, `WEAK_PASSWORD`,
  `COMPROMISED_PASSWORD` and `PASSWORD_REUSED` on the new one (`getAccountChangeErrorKind` in
  `lib/errors.ts`) — and only rate limits and network failures use the form's banner. It used to be three
  placeholder-only inputs with one "Couldn't change password" toast for every refusal.
- **Changing the email** (`change-email-form.tsx`): the current address with its verified state (and a
  "Send link again" button while it is unverified), a labelled new address with the domain-typo fix, and
  the password to confirm; `EMAIL_EXISTS` and `INVALID_EMAIL` land on the address, `INVALID_PASSWORD` on
  the password. The compact password fields that confirm turning off two-factor, signing out other
  sessions and deleting the account carry an accessible name each.

## Friendships

Open **Profile → Friends → My friend code** or search for **Friend code**.
Choose **Show my QR code** and let a friend scan with their phone’s camera
while signed in. Both accounts need verified email addresses. The scanner
checks the displayed name and submits a request. Accept it in **Friends**.
If sign-in interrupts the scan, scan again after signing in. The code
expires after five minutes and can be replaced or revoked earlier.

**Cancel scan** works until the request is sent. It returns to **Show my QR code**.
If the server does not confirm revocation, the image stays hidden. Use **Retry
revocation** to check the outcome before sharing a code again. A pending block
disables conflicting actions for the same contact.

Blocking a friend or an incoming request closes pending requests and ends
friendship in both directions. While either person maintains a block, neither
can send a new request, including by email or QR. **Unblock** removes only
your own restriction. A new request and a separate acceptance are needed to
become friends again. Previous task access stays revoked.

The frontend shares friend and audience-affinity reads within the current viewer. Changing
accounts or logging out hides the old viewer's data immediately; late responses from an old
viewer or invalidated read cannot refill the cache or clear a newer request. Disabled pickers
expose no warm friend or affinity data. Friend-list paging stops if the viewer changes mid-read.
Per-page author-name maps are recreated for each viewer and ignore pending enrichment from
the previous viewer.

### Purpose

Establish social relationships required for task sharing and friend-scoped task visibility.

### Implementation

- `Services/AuthApi/Planora.Auth.Api/Controllers/FriendshipsController.cs`
- `Services/AuthApi/Planora.Auth.Application/Features/Friendships`
- `Services/AuthApi/Planora.Auth.Domain/Entities/Friendship.cs`
- `GrpcContracts/Protos/auth.proto`
- `frontend/src/app/(app)/profile/page.tsx`
- `frontend/src/hooks/use-friends.ts`

### Key Rules

- Friend requests can be sent by `friendId` or by email.
- Email invite response is intentionally generic: "If that email can receive friend requests..."
- Incoming/outgoing requests are controlled with `incoming=true/false`.
- Each incoming request has two icon buttons named for the person — "Accept request from Ada
  Lovelace" and "Reject request from Ada Lovelace". The accept button had no name until
  2026-10-27, so a screen reader announced only "button".
- Internal friend-id and are-friends checks return safe fallback values on exceptions.
- Gateway exposes both `/auth/api/v1/friendships*` and legacy `/friendships*`.
- The friend list comes oldest friendship first, a page of at most 100 at a time. `useFriends` (`frontend/src/hooks/use-friends.ts`) reads page after page of 100 while the server reports a next page and the page is full, keeping each friend once; it used to ask for 200 a page and stop at the first page shorter than 200, which a server answering 100 a page made the first one — everyone after the hundredth friend was missing from the audience picker and from name resolution.

## Categories

### Purpose

Organize todos with user-owned labels that carry color, icon, and display order.

### Implementation

- `Services/CategoryApi/Planora.Category.Api/Controllers/CategoriesController.cs`
- `Services/CategoryApi/Planora.Category.Application/Features/Categories`
- `Services/CategoryApi/Planora.Category.Domain/Entities/Category.cs`
- `Services/CategoryApi/Planora.Category.Domain/Enums/CategoryColors.cs`
- `frontend/src/app/(app)/categories/page.tsx`
- `frontend/src/components/categories/category-card.tsx`
- `frontend/src/components/categories/category-dialog.tsx`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos/Queries/GetCategoryTaskCounts` (the cards' open-task counts)

### Key Rules

| Field | Rule |
|---|---|
| `name` | required, max 50 |
| `description` | optional, max 500 |
| `color` | optional; must be a predefined color or `#` plus 6 alphanumeric characters |
| `icon` | optional string |
| `displayOrder` | defaults to 0 |

### Edge Cases

- Delete returns `404` for `CATEGORY_NOT_FOUND`.
- Delete returns `403` for forbidden access.
- Deleting a category saves the soft deletion and its cleanup event together. If the event insert fails, the category stays available. A successful retry returns `204`.
- Todo processes the event asynchronously. It clears the owner's matching assignments on owned tasks and in their personal preferences for shared tasks. Other viewers keep their own categories.

### Frontend Behavior

- Category cards use the task card's paper surface, hairline border, rounded corners, icon watermark, and entrance, hover, press, and exit animations. The icon keeps the chosen category colour. Motion stays on an outer wrapper, with clipping and a neutral hover shadow on the inner surface.
- The full card surface opens the editor; its edit button retains keyboard activation. Descriptions are trimmed, omitted when empty, and otherwise truncated to one line. The optional `taskCount` prop is the caller's count of open top-level tasks: unknown counts have no chip, zero reads **No tasks**, and positive counts read **1 task** / **N tasks**, with tabular digits and an accessible open-task description. The chip uses the task card's metadata styling and stays at the bottom of equally stretched cards in each grid row. The content reserves space for the desktop delete panel and phone's neutral 44×44 delete button. Desktop hover or keyboard focus reveals the gradient panel; both delete controls open the existing confirmation dialog.
- **One category list for every screen** (`frontend/src/hooks/use-categories.ts`). New task, the task editor, the task page, the archive filter and the command palette share a per-account list in memory. Session restoration starts the first read. Concurrent readers share it, and cached categories stay visible during revalidation after 60 seconds. Network errors and 5xx responses trigger retries after 0.6, 1.5 and 4 seconds. For a 429 the client respects a numeric Retry-After of up to one minute. New task displays loading until the first response and offers a retry if the read fails. Only a successful empty response shows the empty state. Confirmed changes on the Categories page update the shared list even after navigation. A late reply cannot change the list after a new login. Signing out clears it and cancels pending reads.
- `CategoryCardSkeleton` mirrors the compact card; callers with known content can supply `hasDescription` and `showTaskCount` to match the final geometry exactly. Initial unknown descriptions cannot guarantee zero layout shift without corresponding information from the loading page.
- Initial category results use the task grid's 40ms stagger, capped at the ninth card; later updates do not replay it. Position-only rearrangement uses `SPRING_LAYOUT`, while small hover/press feedback uses `SPRING_RESPONSIVE`. Reduced motion removes the stagger and transform travel.
- The grid and empty state are usable as soon as the category list arrives. Cards reserve space for counts from the parallel `GET /todos/api/v1/todos/category-counts` request. No chip appears while that request is pending or if it fails. A category omitted from a successful response shows "No tasks". A count read by opening a category's sheet takes precedence over a late initial response.
- **Two sheets, one pair** (`frontend/src/components/categories/category-dialog.tsx`). Both keep a neutral header with colour on the icon tile and watermark. New categories start on a graphite swatch. Older categories retain their saved colour. The colour and icon grids adapt their column count so each button has its own 44 px square. The name and description are the create panel's naked fields behind a left rule (`.field-rule`), and nothing is focused on opening. Below the header, thirteen swatches and a custom colour that folds the full wheel out (a `0fr → 1fr` grid row), and the 34-icon grid (`frontend/src/components/categories/category-look.tsx`, shared with the compact form below). The wheel is folded on every opening — also for a category whose colour is already custom: its swatch is the one ringed, filled with that colour, and the wheel opens and closes only when that swatch is pressed; each selection is one surface that springs to the new choice (`SPRING_STANDARD`), and the hero's icon swaps on a small spring. The foot stays pinned to the bottom of the sheet while it scrolls.
- **Closing an editor** uses the same browser animation as Search in `frontend/src/hooks/use-origin-morph.ts`. The two layers move together for 220 ms on the way back to a card or button. A centred exit or a reduced-motion fade lasts 160 ms. If JavaScript stops receiving animation frames, the browser can still complete the exit. Opening again cancels the previous exit and continues from its current position.
- **Custom colours** load the full colour wheel when the category form mounts. Presets work immediately. Opening the custom swatch before the wheel arrives or when it fails to load uses the browser colour input. That choice stays in place for the whole interaction. Close and reopen the swatch to use the wheel once it is ready.
- **The new-category sheet** says "New category" with a plus and draws a dashed icon tile. It grows out of the **New category** button that opened it (`rememberOrigin`) and folds back into it — the panel starts and ends as the button's own rectangle and round ends, its content at natural size (`useOriginMorph`, as the command palette does) — or rises from the centre for `C` and the empty state's action. It used to scale uniformly with a floor of 0.55 and closed as a 484×417 box with its top above the screen. The first printable key typed while nothing that takes text has focus goes to the name (type-to-focus). A live, still copy of the card it will become sits beside the pickers. **Create category** (or Enter in the name) is the one explicit save; a failure keeps the draft open and says so. It starts on the first swatch, a colour the API accepts, never a CSS variable.
- **Saving a category** keeps the latest valid edit queued behind any pending save, including on close. A fast reopen uses the closing draft while its update is pending. Clearing a description sends an empty string. A new category can only be submitted once per pending request, and the previous response cannot close a new draft. Repeated confirmations share a single pending deletion per category. A late success closes only that category's editor or confirmation. A failed deletion can be retried.
- **The existing-category sheet** grows out of the pressed card on the task editor's spring and returns to it on close, the same way: it starts and ends as the card's rectangle and corners (`takeOriginShape` carries the radius), the content uncovered as the panel grows and faded first on the way back. Its task list is drawn exactly as the search draws a category's scope (Ctrl K, Tab on a category): "Open" by deadline (`byUrgency`), then "Done" newest first, in the palette's own rows (`RowContent`) — the category squircle, the title, the second line (audience, steps, in progress), the deadline chip, sticky section labels, and one highlight that glides between rows. The squircles follow the colour and icon being picked in the sheet, live. The reads are the palette's: `GET /todos?categoryId=…&revealHidden=true`, 50 open and the latest 30 done, so a hidden task arrives whole and is blurred by the palette's veil until it is reached for (pointed at, or moved to with Tab or ↑/↓). The header reports open and done totals. If the two reads overlap, a task appears only in Open. When overlapping results are paged, the header labels the visible counts. If one read fails, the other list remains available with a retry. Each row opens the task's branch. On a phone the list comes before the pickers. **Show in Tasks** sets the Tasks page's saved category filter to this category and goes there; **Delete** opens the page's confirmation and closes the sheet once the category is gone. The sheet keeps showing the category while it folds away.
- **The category picker** (`CategoryPopover`, `frontend/src/components/todos/edit-todo-modal/popovers/category.tsx`) is one component wherever a task picks its category — the New task panel, the task editor's token strip and a task's own page. Categories are tiles, two to a row in the 344px sheet: the icon on a square washed in the category's colour (14%) and the name beside it, with **No category** (a dashed, empty square) last. The colour reaches the tile only when it matters: under the pointer or the keyboard the tile warms (7%), lifts its icon (`scale 1.06`, 1px up). The chosen tile carries a ring and an 11% wash in its colour and a check on its icon's corner, and the ring is one element per sheet (`layoutId`) that glides to a new choice on `SPRING_LAYOUT`. Tiles pour out on the shared `data-cascade` entrance. Nothing lights up on opening (owner's ruling); from then on:
  - **Typing finds.** The header holds a search field (`field-shell`, "Find in N"); the first printable key typed while no text field has focus — the focus is still on the trigger when the sheet opens — goes there, and the page's own keys (the list's arrows, `C`) never see it. Matching ignores case and accents ("cafe" finds "Café"): names that start with the query first, then a word inside a name, then any match, in their own order otherwise, with the matched part underlined in the category's colour. A search leaves **No category** out. Tiles leaving or arriving fade and scale (0.94) while the rest glide to their places, and the sheet's height follows on `SPRING_LAYOUT`.
  - **The keyboard picks.** ↓ from the trigger or the search enters the grid; arrows move by one across and by a row up and down, ↑ from the top row returns to the search; Enter or Space takes a tile, and Enter in the search takes the best match (nothing, when the search is empty).
  - **A name that is not there is made at once.** No match says **No “name” yet** and offers **Create “name”**, which opens the compact form below with the name already in it; Enter does the same. A viewer who cannot create categories reads "Try another name." instead.
  - **Escape** clears a search first and closes the sheet on the next press. With no categories at all the sheet says "No categories yet" and has no search. The grid scrolls past ~5½ rows, under a header and foot that stay put.
  - Delete (New task panel only) is a small × on a tile's corner, shown on hover or focus (always on a touch screen), with the same handler as before. Choosing a tile, or **No category**, sets the value and closes the sheet; creating still selects the new category and refreshes the list.
- **The compact new-category form** (`frontend/src/components/categories/new-category-form.tsx`) is what "Create new category" (or "Create “name”", with that name already typed — `initialName`) opens inside `CategoryPopover` — in the task editor, on a task's own page and in the New task panel. It is the new-category sheet folded into a popover: the same neutral header with a dashed tile and the naked name field behind the left rule, the same swatches, wheel and icon grid in their compact size, type-to-focus, Enter to create, and a failure that keeps the draft with "Couldn't create the category. Try again." It leaves out the description, the preview card and the tip line. The form focuses itself, not the name; ← returns to the list. Its foot stays pinned while the popover scrolls on a short screen. The list and the form slide past each other at one popover width (344px), so the popover never jumps sideways. A new category starts on the first swatch with no icon (Folder).
- Ordinary `Overlay` dialogs (including category filters on active/completed tasks and keyboard shortcuts) and `ConfirmDialog` use the task editor's centred fallback by default (opacity 0, scale 0.95 and y 20 to rest on `SPRING_LAYOUT`, a 160ms exit), without reading or consuming a card editor's shared origin. The panel sets its initial pose in `useLayoutEffect`, uses controlled motion with CSS animation disabled, and ignores completion from interrupted exits. Backdrops fade with `TWEEN_FAST`; reduced motion uses only a fast opacity fade. Closing surfaces let pointer input through. Confirmations keep their accessible title/description, focus trap and return, Escape/backdrop dismissal, actions, and per-opening checkbox reset. Command-palette and phone-menu CSS backdrops retain their existing animation.
- Editing an existing category is **quick-save**: there are no Save/Cancel buttons. Changing the name, description, colour or icon persists automatically. The debounced `useAutosave` hook (`frontend/src/hooks/use-autosave.ts`) coalesces bursts (e.g. dragging the colour wheel) into a single `PUT` — sent at once, with `keepalive`, when the tab is closed, reloaded or sent to the background inside the debounce — updates the grid optimistically, and an `AutosaveIndicator` in the foot reports `Saving… / All changes saved / Couldn’t save`. A category without a colour is saved with `color: null`.
- An empty name is never persisted (a category's only required field); the sheet shows "Enter a name to save your changes." under the fields and skips the save until a name is present.
- Pending edits are flushed when the sheet closes (✕ / `Escape` / backdrop / `Done`), so a change made inside the debounce window is never lost.

## Todos

### Purpose

Create, update, delete, complete, filter, share, hide, and categorize tasks.

### Implementation

- `Services/TodoApi/Planora.Todo.Api/Controllers/TodosController.cs`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos`
- `Services/TodoApi/Planora.Todo.Domain/Entities/TodoItem.cs`
- `Services/TodoApi/Planora.Todo.Domain/Enums`
- `frontend/src/app/(app)/tasks/page.tsx`
- `frontend/src/app/(app)/tasks/completed/page.tsx`
- `frontend/src/hooks/use-list-navigation.ts` — the list cursor and multi-selection
- `frontend/src/hooks/use-new-task-shortcut.ts` and `frontend/src/lib/create-task-request.ts`
- `frontend/src/components/ui/selection-bar.tsx`
- `frontend/src/components/ui/update-pill.tsx`
- `frontend/src/components/ui/undo-bar.tsx`
- `frontend/src/lib/shared-origin.ts` — the card → editor transition geometry

### Key Rules

| Area | Behavior |
|---|---|
| Title | required on top-level create, max 200; update validator and storage allow 1500 to support subtask renames, so the backend update path can also accept a longer top-level title |
| Description | optional, max 2000 — enforced consistently by the create/update validators and the EF `Description` column (`HasMaxLength(2000)`) |
| Status | backend statuses are `Todo`, `InProgress`, `Done`; parser accepts legacy aliases such as `pending` and `completed` |
| Priority | `VeryLow`, `Low`, `Medium`, `High`, `Urgent`; EF stores integer value |
| Expected/due dates | expected date cannot be after due date when both are present |
| Due-date interval | the estimated-completion date can be a single day **or** an interval: `dueDate` is the single date / later bound (deadline), `dueDateStart` the optional earlier bound. When set, `dueDateStart ≤ dueDate` (enforced by the domain `SetDueRange` and the create/update validators); a lone `dueDateStart` without `dueDate` is rejected. Clearing on update requires `clearDueDate: true` (a bare null `dueDate` reads as "unchanged" on the full-payload autosave) |
| Category | Todo validates category ownership through Category service |
| Sharing | direct `sharedWithUserIds` must be accepted friends, with at most 12 distinct non-empty IDs (`TodoItem.MaxSharedUsers`); `IsPublic` identifies unlimited All friends; the server freezes accepted friends into stored shares when the mode is enabled |
| Non-owner updates | ordinary friend-visible viewers can only change status; a subtask's recorded creator is treated as an editor and may change its non-inherited fields |
| Visibility persistence | `UpdateTodoCommandHandler` loads the entity via `GetByIdWithIncludesTrackedAsync` (with EF Core change tracking) so that changes to `IsPublic` and `SharedWith` collection additions/removals are correctly persisted — tracked loading generates the right INSERT/DELETE DML for the `TodoItemShare` collection, whereas a detached `DbSet.Update()` call would silently emit UPDATE-only SQL against non-existent rows |

### Task Read Surfaces

The read handlers do not all apply the same viewer projection:

| Surface | Current selection/projection |
|---|---|
| Main user list | Own tasks plus friend-visible stored shares; accepted-friend authorization is uncached, with the dynamic public fallback only for legacy null snapshots; per-viewer hidden/category/completion projection; top-level only unless `includeSubtasks=true`; open-child counts batch-loaded. |
| Completed-only main list | Excludes masked shared/public rows using viewer-hidden preferences and the owner's legacy hidden flag before count/page; preserves private-owner hidden completion and the stored viewer completion classification. |
| Detail | Own task or live friend-visible access; applies hidden/category projection, but does not overlay personal completion onto the mapped status as the main list does. |
| Public/friend feed | Accepted-friend IDs; excludes hidden preference IDs entirely; explicit DTO projection omits viewer category/completion and `DueDateStart`. |
| Category filter | `GET /todos/api/v1/todos?categoryId=…` uses the main list's access and viewer projection. The internal `GetTodosByCategory` RPC looks up top-level tasks owned by the selected user in the stored category. |
| Category counts | `GET /category-counts`: the main list's access rule and active-only filter (not done, not completed by the viewer, top-level) over tasks that sit in a category; each own task counts under its stored category and each friend's task under the viewer's personal one, so every count equals that category's active-list `totalCount`. One narrow `(id, owner, category)` projection, grouped in the handler. |
| Friend affinity | `GET /friend-affinity`: current friends with explicit shares in either direction; only non-deleted, top-level, non-public tasks, including completed/hidden ones. One untracked projection, grouped in memory; weights `1 / (1 + max(0, ageDays) / 30)` use `updatedAt ?? createdAt`, sum before rounding to two decimals, then sort by returned score, interaction count and friend id. Friends without interactions are omitted. |
| Subtask list | Parent owner or live friend-visible access; global child completion and per-user workers; batched current creator/worker profiles. |

Completed-date filters currently use the aggregate's `CompletedAt`, not
`CompletedByViewerAt`. An explicit `status=Done` filter also matches the stored global
status, so it can exclude a task completed only by that viewer. These are current contract
differences, not a promise that every route reproduces the same UI state.

### Frozen All friends Audience

New direct audiences are capped at 12 friends on create, explicit audience updates and
duplicate (after filtering against the duplicator's current friends). Duplicate and empty
IDs do not count. HTTP returns `400` with `A task can be shared with at most 12 friends`;
gRPC returns `InvalidArgument`. All friends remains unlimited. Legacy larger audiences can
still be read, receive metadata-only updates and synchronize to children; inherited sharing
does not throw. An update that omits the audience leaves it alone.

Creating an All friends task snapshots the server's current accepted friends, including
acceptance times, and clears worker capacity. Private-to-All-friends captures a fresh audience
and ignores client friend IDs; an unchanged All friends update preserves it even if the
client sends an empty list. Switching to direct shares validates the submitted current friends
and clears the stamp. A public duplicate snapshots the new owner's current friends. Subtasks
inherit their parent's flag, stored audience and stamp; they never choose a separate audience.

New friends cannot see older frozen tasks. Removing friendship denies reads, list results,
branch participation and comments even if a share row survives briefly. Re-adding a former
friend does not recreate a removed share; switching private then All friends refreshes the
audience explicitly. Owner responses retain actual audience IDs; non-owner public responses
return an empty ID list. Unlimited All friends cards show the worker count without an audience
denominator and explain: “Shared with the friends you had when you shared it.”

New shares and worker seats belong to one acceptance of the friendship. Removing
and re-adding a friend leaves previous grants inactive, even while cleanup is pending.
Re-saving an unchanged list keeps its previous grants. To invite the person again,
remove the old entry, save, and explicitly share again. A switch to All friends
selects the current circle. The editor must refresh after a conflicting audience edit.

### Subtasks

A **subtask** is a child `TodoItem` (self-referencing `ParentTodoId`) — a part of its parent
task, stored in the parent's tree. Subtasks exist **only inside a task's branch** (the edit modal):
they never appear on the tasks page, the completed page, the dashboard grid, or any list.

A subtask is **a regular event in the branch timeline**, not a separate panel. It is authored
exactly like the task description — through the compose box's **"+" menu → "Subtask"**, which
switches the same input field into subtask mode (plain Enter adds the step; creating a subtask
**closes the composer**, returning to plain-message mode). Each subtask **forks off the main rail
into its own little sub-branch**: the card and its completion reply sit **offset to the side**,
joined back to the rail by connectors. Creation adds no standalone system-comment rail node;
the backend emits `SubtaskChanged` live sync and a `subtask.added` notification to other
participants.

- the **card** (with its own **slide-from-right red delete panel**), offset onto the sub-branch.
  Its **completion toggle is the subtask's ONLY marker**, sitting on the sub-branch at the card's
  **vertical centre** (not at the top); a state-tinted fork reaches in from the main rail;
- the delete panel slides in while the pointer is over the **50px strip** at the card's right edge,
  or while **keyboard focus** is on its **"Delete subtask"** button: the button stays mounted,
  parked outside the strip that clips it (so the pointer cannot hit it until it slides in), and is
  the **last Tab stop in the card**, after Reply and the work controls; Enter or Space deletes.
  Focus from a pointer press does not hold the panel open (`isKeyboardFocus`, the browser's
  `:focus-visible`). The button exists only for the parent owner or the subtask's creator;
- a subtask is **taken into work and completed through that one marker — exactly like a normal
  task, with no separate "lightning" button.** The first click on an idle subtask **takes it into
  work** (per-user join; hovering an idle marker hints this with a small amber dot, not a bolt); a
  second click — now that you're working — **completes** it; on a done subtask the marker reopens
  it. Taking into work is **per-user**: each person joins/leaves independently (server-side worker
  rows), so one person working never flips it "in work" for another;
- the card carries a **footer byline**: the subtask author's avatar + name on the left (live
  identity resolved from Auth on read; the creator's own JWT claims on create), and the work
  controls on the right — a muted **Reply** action (quotes the subtask in the composer), the
  presence pill (amber, with worker names and avatars when available, falling back to
  **"N working"** when only the count is available). For a participant working on the step,
  the pill shows **Leave** on hover or focus. The row also has an explicit
  **"Take into work"** pill-button (white → ink on hover, `Play` icon) shown whenever the viewer
  is not working the step — the labelled path beside the marker's click-to-take behaviour;
- when done, a **completion reply** — *another reply on the same sub-branch, with **no rail icon***
  — joined by a soft "└" elbow: "**{Name}** completed sub task · HH:MM" (a nameless "Sub task
  completed" shows instantly on optimistic completion, then the name fills in when the folded
  system comment lands).

Subtask **system notifications never get their own icons on the rail** — the only marker the
sub-branch carries is the subtask's own completion toggle.

| Aspect | Rule |
|---|---|
| Storage | child `TodoItem` with `ParentTodoId`; one level deep (a subtask cannot have subtasks) |
| Creation | **any branch participant** can add one — the owner, or a friend with access to a shared/public parent (`CreateSubtaskCommandHandler` mirrors the `GET …/subtasks` access check, so collaborators contribute steps, not just the author). The child is **owned by the parent owner** for access purposes (completion/visibility logic unchanged), but the actual creator is recorded in **`CreatedByUserId`** so they can manage the step they added; it inherits the parent's category/visibility/sharing |
| Category | always inherited from the parent (never set independently) |
| Visibility | public exactly when the parent is public; inherits the parent's shared audience. A parent's category/visibility/sharing change **propagates** to its subtasks |
| Dates | none — a subtask never has a due or expected date |
| Priority | **none in the UX** — a subtask is just a checkable titled step; no priority is shown, chosen, or edited. (The entity still has a priority column, defaulted server-side; it is never surfaced.) |
| Title length | a subtask's whole content lives in its title, so it allows **up to 1500 characters** (regular-task titles stay ≤200). Enforced by `CreateSubtaskCommandValidator` (1500), `UpdateTodoCommandValidator` (1500, shared with subtask renames), the widened `TodoItems.Title` `varchar(1500)` column, and the frontend `SUBTASK_MAX = 1500` (create textarea + inline edit textarea both wrap/grow) |
| Editing | the title is editable (and the subtask deletable) by the **parent owner OR the subtask's creator** (`CreatedByUserId`) — inline edit in the card; double-click the title or the pencil. Other participants may only complete/take-into-work, not rename or delete |
| Status / completion | **Completion is global** — anyone with access marks it done/reopens it for everyone (entity status). Stays in the branch after completion (shown done with its completion reply, not removed) |
| In-work (per-user) | **"In work" is per-user, not global** — each participant (the **owner included**) joins/leaves a subtask independently via worker rows (`joinTodo`/`leaveTodo`; subtasks have unlimited capacity and the owner-always-worker rule is relaxed for subtasks). If one user picks it up it is **not** "in work" for another; the branch can show participant names and avatars (`workers`) or a count (`workerCount`), and each viewer's own toggle reflects their `isWorking`. No "started working" notification is emitted for subtasks |
| Lists | excluded from `GetUserTodos`/`GetPublicTodos`/`GetTodosByCategory` (`ParentTodoId == null` filter) |
| Statistics | The current dashboard and Insights count visible roots owned by the viewer. Subtasks are excluded. Only the compatibility read for servers without the statistics route retains the previous completed-subtask behavior. |
| Branch messages | Create/join/leave emit `SubtaskChanged` sync, but no creation/work activity comment. Create additionally notifies other participants with `subtask.added`. Completion emits `TaskActivityIntegrationEvent(SubtaskCompleted, SourceSubtaskId)` plus `subtask.completed` notifications and sync; the frontend uses the source ID to fold the latest loaded completion into its subtask reply. Legacy activity without identity keeps the existing generic completion note without guessed actor/time. A subtask has no branch of its own. |
| Rendering | a subtask shows only its title (no description), rendered **non-bold** so it reads as a plain branch step, lighter than the Author's Note. A long title **wraps** (the card is flexible-height) rather than being truncated. The subtask forks off the main rail onto a **sub-branch**; its completion toggle is the **only** rail marker; the completion attribution is an **icon-less reply** on the sub-branch (no creation notification at all). Below the title sits the **footer byline**: author avatar + name (live from Auth — `authorName`/`authorAvatarUrl` on the subtask DTO) on the left; Reply, the "N working" pill (hover→Leave for the viewer working) and the "Take into work" button on the right |
| Lifecycle | deleting a task soft-deletes its whole subtree. Deleting a **single subtask** emits `SubtaskDeletedIntegrationEvent(parentTaskId, subtaskId, actor, title)`; Collaboration soft-deletes only the parent-branch system comments with that `SourceSubtaskId`. The client optimistically suppresses only those exact-source comments, preserving another subtask's activity even when titles match or change. Legacy null-identity activity is preserved; title text is not used to infer its source. |

Backend: `POST/GET /todos/api/v1/todos/{id}/subtasks` (owner **or friend-with-access** creates, child owned by the parent owner; owner/friend lists),
`CreateSubtaskCommand`, `GetSubtasksQuery`; `TodoItem.CreateSubtask` / `SyncInheritedFromParent`;
migration `AddSubtaskParentTodoId`. Frontend: created from the branch "+" menu ("Subtask") via the
shared compose field, and rendered on the rail by `edit-todo-modal/branch-feed.tsx` as a sub-branch
(`SubtaskCard` + the icon-less `SubtaskCompletionReply`; `buildFeed` hides all subtask system
comments and folds the matched completion into `meta`) — completion is global (everyone), **taking
into work is per-user** (worker rows via `joinTodo`/`leaveTodo`, shown with worker names
or a count in the branch), inline title edit + delete are available to the parent owner or recorded
subtask creator, and there is no priority control.

#### Finishing a task with unfinished subtasks

Completing a task that still has **open subtasks** raises a confirmation **before** the task is
finished — for **every** participant who can complete it (owner or collaborator), not just the
author. The dialog offers two choices — **«Выполнить»** (finish anyway) and **«Продолжить работу»**
(keep working, dismiss) — plus a **«Больше не показывать это окно»** checkbox that, when ticked,
persists the opt-out so the warning is skipped from then on.

| Aspect | Rule |
|---|---|
| Trigger | shown only when **finishing** a task (never on reopen) that has at least one open subtask, and only if the viewer has not opted out |
| Open count | `TodoItemDto.openSubtaskCount` counts unfinished, undeleted children. The list, detail and visible owner update responses include this count. The editor uses its loaded subtask list once available. |
| Card updates | Tasks and Dashboard update the active card after confirmed subtask creation, completion, reopening or deletion and after an accepted branch read. A failed write leaves the confirmed count intact. |
| Entry points | Space on an active row in Tasks or Dashboard, the card's quick-complete button and the editor's **Complete task** action. The warning appears before the completion animation so that **Keep working** leaves the task in place. |
| Opt-out | the checkbox writes a local, client-only preference (`localStorage` key `planora:pref:suppressIncompleteSubtaskWarning`); it never leaves the device and degrades to "show the warning" if storage is unavailable |

Frontend: `ConfirmDialog` (extended with an optional `dontAskAgainLabel` checkbox whose state is
passed to `onConfirm`), the shared copy/helpers in `lib/subtask-warning.ts`, the preference store in
`lib/ui-preferences.ts`, and the guards in `todo-card.tsx` (`shouldWarnBeforeComplete`),
`app/(app)/tasks/use-list-completion.tsx` and `edit-todo-modal/branch-feed.tsx`
(`requestComplete`). The API returns `OpenSubtaskCount` on `TodoItemDto` using
`ITodoRepository.GetOpenSubtaskCountsAsync` (grouped count over `ix_todo_items_parent_deleted_created`).

### Branch Replies

Any branch message can be answered with a **reply** that quotes its target. Replies work on
**plain messages, on subtasks, and on replies themselves** (chains are just replies whose target
is itself a reply — no nesting limit, no separate endpoint). System events and the Author's Note
cannot be replied to.

**Composing.** Every message row shows a **Reply** action on hover (next to edit/delete; available
to anyone with branch access), and every subtask card carries a **Reply** action in its footer.
Starting a reply drops any special compose mode and slides a **"Replying to" chip** above the
compose box (height-animated, nothing jumps): quoted author's avatar + name, a one-line excerpt,
an amber `SUBTASK` badge when quoting a subtask, and an ✕ to cancel — `Esc` cancels the reply
first, then (pressed again) the compose mode, without closing the modal.
Reply, Subtask and Description focus the composer immediately. If the user
then moves to another control, focus stays there. Deleting the quoted subtask
leaves the quote in place. Sending against a missing target shows the error
and preserves the draft.

**Rendering — nested sub-branches, not a flat stream.** Replies do **not** sit inline on the main
rail. Each reply is grouped into a **sub-branch (thread) hanging beneath its root** — the top-level
message or the subtask it ultimately descends from — rendered as a tidy indented column with its
own sub-rail, branched off the main rail by a soft elbow and with the reply avatars sitting on the
sub-rail exactly as messages sit on the main rail (`ReplyThread`, geometry constants
`THREAD_CONTENT` / `THREAD_RAIL_X` / `THREAD_AVATAR`). The model is **two levels, flat**: every
reply in a root's chain lands in that one thread (no ever-deepening indentation), and chain depth
is conveyed by quotes instead. `buildFeed` → `resolveThreads` walks each reply's chain up to its
root to group it; a reply whose root is on an unloaded earlier page falls back to a standalone
main-rail row so it is never lost, and rejoins its thread once earlier messages load.

**Quote visibility follows the nesting:**

- a **direct reply to a message or subtask** shows **no quote** — its position in that root's
  sub-branch already says what it answers;
- a **reply to another reply** shows the compact **quote block** of the reply it answers (the
  `ReplyQuote` chip): colour-keyed accent bar (graphite for a quoted message, amber for a quoted
  subtask, grey when deleted), the quoted author's avatar + name and a one-line excerpt. Clicking it
  focuses the original and scrolls it into view with a brief highlight. Reduced motion uses
  immediate scrolling and a static frame. If the original is outside the loaded pages, a status
  explains how to load earlier messages. Deleted targets are muted and display a `DELETED`
  badge with no jump action.

| Aspect | Rule |
|---|---|
| Layout | reply nests in its root's sub-branch (message/subtask); reply-to-reply joins the **same** sub-branch as the reply it answers (flat, one indentation level) — never on the main rail (except the unresolved-root fallback) |
| Quote | shown **only** when answering another reply; a direct reply to a root shows none (nesting conveys it). Resolved per-reply by `resolveThreads` (`showQuote`) |
| Targets | `comment` (a user comment **or another reply** in the same branch) and `subtask` (a child of this exact task). Never system events or the genesis note |
| Snapshot | Server-captured author and one-line plain text or subtask title, at most 300 UTF-16 code units. Markdown quotes omit the preview so link destinations stay out of quoted excerpts. |
| Live refresh | quoted author identity is re-resolved from Auth on every read (rename-safe); for **comment** targets the preview is re-read from the live target in one batched query per page (edits propagate) |
| Target deletion | The reply survives. A missing comment or a subtask flagged by `SubtaskDeletedEventConsumer` returns `replyToDeleted=true` without preview text. Stored snapshots are separate from the wire response. The cascade leaves the edit time unchanged. |
| Security | the target is validated against the same branch (cross-branch ids ⇒ `404`, same as missing — no probing oracle); subtask targets are verified by Todo over `GetSubtaskBrief` gRPC (fail-closed `503` when Todo is down) |
| Subtask author | `GetSubtaskBrief` uses the creator (`CreatedByUserId`) for the quote and account cleanup. Only a legacy child with no creator recorded falls back to the parent owner. |
| Notifications | the quoted author receives `comment.reply` when still in the current audience. Other recipients get `comment.added`. The respondent is excluded. |

Backend: `Comment.CreateReply` / `TruncatePreview` / `MarkReplyTargetDeleted` (Collaboration
domain), `AddCommentCommand(ReplyToType, ReplyToId)` + handler target resolution,
`GetCommentsQueryHandler` live-quote enrichment, `CommentRepository.GetLiveByIdsAsync` /
`MarkSubtaskReplyTargetsDeletedAsync`, `TodoService.GetSubtaskBrief` gRPC. Frontend:
`branch-feed.tsx` (`resolveThreads` root grouping, `ReplyThread` nested sub-branch, `ReplyDraft`
composer chip, `ReplyQuote` block, `jumpToQuoted` scroll-and-pulse), `addComment(todoId, content,
replyTo?)` in `lib/api.ts`, reply fields on `TodoComment`.

The reply sub-branch is visibly **forked off its parent** (`ReplyThread`, `THREAD_*` geometry).
Under a **message** it indents onto its own sub-rail and connects to the main rail by an elbow;
under a **subtask** it sits on the subtask's **own** sub-branch axis and inherits its line colour
(green/amber/grey), so the subtask branch flows straight into the reply avatars. The rail is drawn
per row and **ends at the last reply's avatar** — never a dangling segment below it.

### Completed-task actions (Restore & Duplicate)

Once a task is **completed**, opening its branch and pressing **"+"** swaps the compose menu's
active-task actions (description / subtask / take-into-work / complete) for the two completed-task
actions, so a done task is never a dead end:

- **Restore task** — reopens it, moving it back to active. **Anyone may restore *their own*
  completion** (an owner reopening the task globally, or a viewer clearing their per-viewer
  completion) **as long as the author has not completed the whole task globally**. Once the author
  marks it `Done`, the task is closed for everyone: a viewer's reopen is rejected with
  `AUTHOR_ALREADY_COMPLETED` (both `SetViewerPreferenceCommandHandler` and the `PUT /todos/{id}`
  status path enforce it) and the UI shows a warning toast ("Нельзя восстановить — автор уже
  отметил задачу выполненной") and steers the viewer to Duplicate. Each DTO carries `ownerCompleted`
  (the author's real `Status == Done`) so the client can show the right affordance without a
  round-trip. When the **author** reopens a public/shared task, every viewer's per-viewer completion
  is bulk-cleared (`ClearCompletedByViewerForTodoAsync`) so it becomes active for everyone again;
  reopening returns the task to `Todo` (not `InProgress`), so "in work" is not implied.
- **Duplicate task** — creates a **fresh active copy** owned by the caller. **Open to any
  participant** (the owner, or a friend who can see a public/shared task) — this is the non-owner's
  alternative to reopening. The server (`POST /todos/{id}/duplicate`, `DuplicateTodoCommand`) copies
  the content — title, description, priority, category, visibility, shared audience, tags, required
  workers — but **not** the dates, the completion state, or the **branch** (comments/subtasks), and
  emits the normal `TaskCreatedIntegrationEvent` so the new branch's "created" comment and all
  participant notifications fire. The copy is created under the duplicator's account and lands in
  their active list (the page refreshes; a "Task duplicated" toast confirms).

| Aspect | Rule |
|---|---|
| Restore availability | surfaced when the viewer has a completion to undo (`isCompleted` for the owner, `isCompletedByViewer` for a viewer) **and** `ownerCompleted` is not true; once the author closes the task globally the menu hides it and the server rejects reopen with `AUTHOR_ALREADY_COMPLETED` |
| Duplicate availability | surfaced when `isCompleted` to **any participant**; `onDuplicate` is wired un-gated by every page |
| Copied by Duplicate | title, description, priority, category (re-validated against the duplicator; dropped if not theirs/deleted), `isPublic`, shared audience (re-validated vs. the duplicator's current friends), tags, `requiredWorkers` |
| NOT copied | `dueDate`/`expectedDate`, completion state (copy starts active), the branch (comments & subtasks) |
| Security | duplicate access mirrors the view rule (owner, or friend who can see a public/shared task), re-validated server-side; a subtask cannot be duplicated (no standalone existence); reopen is allowed for one's own completion but blocked once the author has completed globally (`AUTHOR_ALREADY_COMPLETED`) |
| Notifications | full support — the copy emits `TaskCreated` exactly like a normal create (new branch system comment + participant notifications) |

Backend: `DuplicateTodoCommand` + handler, `POST /todos/api/v1/todos/{id}/duplicate`. Frontend:
`duplicateTodo(id)` in `lib/api.ts`, sent by `duplicate` in `hooks/use-task-actions.ts`;
`onDuplicate` through `EditTodoModal` → `BranchFeed` (the completed-state "+" menu's Restore +
Duplicate `MenuActionItem`s), wired in the tasks, completed, dashboard and branch pages.

### Branch on its own page

The task branch opens in-place as a modal on a plain card click, but it also has a **standalone
page** at `/branch/{id}` (`app/(app)/branch/[id]`, behind the shared `AuthGuard` + `Navbar` layout, with
the **same left/right gutters** as the rest of the app — `max-w-[1600px]` + `px-4/5/6`).

The editor body is **shared, not duplicated**: `modal.tsx` exports `TodoEditor` (title, the meta
controls — priority / due date / category / visibility — and the branch), and `EditTodoModal` is
now just the dialog chrome wrapping `<TodoEditor variant="modal">`. The page renders
`<TodoEditor variant="page">` full-width inside a page card. So the page is the **full editor** —
every control the modal has (inline title edit, priority, due date, category picker,
visibility/sharing, owner autosave, the "In progress" chip with its "Leave" button, the "+" menu) plus the
complete branch — not a read-only view.

When E opens title editing, the modal records the trigger before focusing the title and
placing the caret at the end. During input method composition, Enter and Escape belong
to the input method and leave the draft intact.

The two variants share the title editor, the "In progress" chip and the branch but lay them out
differently. The chip is the same one the task card shows (`accent-surface`, sentence case, a still
dot) and "Leave" is a plain button beside it; it used to be a pill that swapped its label for "Leave"
only under the pointer — out of reach for a keyboard — and pulsed forever at rest. Once the Author's
Note scrolls away its condensed pill sits on an opaque paper shelf across the feed's width whose last
12px fade out, so the rows scrolling underneath no longer show through it or above it. When the owner
has no friends yet, the visibility panel says so with a way forward ("Add them on your profile") instead
of one grey sentence in an empty box; the profile's sections carry ids, so `/profile#friends` lands on
the list.

- **Modal** — single column: chrome bar (Task Branch label · Open page · pill · close), title,
  the horizontal `InlineTokenStrip`, the branch.
- **Page** — wide two-column: a header row carrying the `Task Branch` back-link, the editable title
  and the "In progress" chip on the right; below it a **compact left meta sidebar** (`PageMetaPanel`,
  ~389px) and the branch filling the rest. The sidebar stacks priority and category as full-width
  rows that open their popovers, and renders **two controls always-open inline** so the wide space
  is useful at a glance: the **audience map** (`VisibilityPanel`, the same map the modal opens in
  `VisibilityPopover` — see "The audience map" below) and the **due-date calendar** (`DateCalendar`,
  headless, quick-picks hidden via `hideQuickPicks` — just the grid). Escape closes the modal but is
  a no-op (beyond popover/title) on the page.

#### The audience map

Who can see a task is chosen on the landing page's first-block circle, with the owner's real friends
in its seats (`frontend/src/components/todos/audience/audience-map.tsx`, geometry, seating, limit and
words in `frontend/src/lib/audience-map.ts`, the shared motion in
`frontend/src/components/ui/audience-motion.tsx`). It opens under the visibility token in the task
modal (`VisibilityPopover`, 368px), under the **Share** plate of the New task panel on `/dashboard`
and `/tasks` (the same popover, centred and viewport-fixed, without chips), and stays open in the
sidebar of a task's own page (`VisibilityPanel`). It replaced the Private/Friends switch over a list
of check-boxes, and the create panel's own Share list.

| Part | Behaviour |
|---|---|
| The picture | "You" in the `AudienceRing` (the badge's own arc, at 104px) on a dotted sheet; every friend on a seat around it, on faint concentric circles (the first one solid, darker once it is full; the outer ones dotted). An empty seat is a dashed circle with a plus — no face; choosing a friend springs their avatar into the seat (`SPRING_GENTLE`), draws the thread to them and opens the ring's cut a little wider. Pressing them again lets them out, and the minus on hover (or keyboard focus) says so first |
| Circles | `orbitLayout`: the first circle holds at most 12 seats (`MAX_SHARED_FRIENDS`), at least 104px out and wider when 12 need the room (72px of arc per seat); every circle further out is 80px wider and holds as many seats as its length gives room for. Seats are spread evenly round each circle, every other circle turned half a step so neighbouring circles interleave. The structure depends only on how many friends there are |
| Who sits where | `assignSeats`: the people chosen take the first circle, the closest of the rest fill it, and everyone else fills the circles outward; within a circle the order is the ranking from `GET /todos/api/v1/todos/friend-affinity` (highest score first, then more shared tasks, then name). Until the closeness arrives the seats are in name order; when it does they glide to their places. On arrival the seats pour out of the ring, closest first |
| Choosing someone far out | They travel to the first circle at once — each seat is a radius and an angle on springs (`SEAT_GLIDE`, stiffness 120, damping 21), so seats move round the circles the short way (`nearestAngle`) and in or out between them, never across the ring. The least close friend not chosen on the first circle steps out to make room, and everyone between shifts by one seat, inner circles first (60ms + 55ms per circle out). If the view had been moved away, it glides along to where they are going: back to the ring when the first circle fits at the current zoom, otherwise to their new seat |
| The thread | `AudienceLink`: a quadratic curve from the ring's edge to the seat's, bowed by 13% of its length, every thread the same way round, so many of them read as one spiral. Its middle follows the ends on an underdamped spring (`THREAD`, stiffness 110, damping 11), so a moving seat's thread trails and swings once before it settles. It is drawn out of you on a spring when someone is let in, the seat answers with a ripple as it arrives, and letting them out reels it back into the ring. A wide 7% stroke under a 1.6px hairline gives it depth without a filter. Now and then a point of light travels along it from you to them (1.9–2.8s, faded at both ends, then a 2.4–4.6s rest, each thread on its own phase); first-circle threads only, and none for All friends, where the threads are fainter |
| Drift | `useDrift`: every seat not chosen floats on its own slow Lissajous loop — 3.2px of reach, 5.6–7.1s per sway with ±18% tempo and a phase from its id (`seedOf`), so no two seats move in step — and its dashed outline breathes (±3%) and turns slowly. Choosing someone eases the drift out (a soft spring) and they settle on their place; letting them out eases it back in. One clock per map (`useClock`), ticking only while the map is on screen (`useOnScreen`); it is all motion values, so drifting costs no renders |
| The limit | At most 12 friends by name, the server's `TodoItem.MaxSharedUsers` (All friends is not counted). Once there are more friends than first-circle seats, a counter shows how many are taken (`3/12`, ink when full). At 12 the seats outside the first circle lock (faded outline, a lock instead of the plus, `aria-disabled` chips) and a note says "That's 12, the most one task can be shared with by name. All friends shares it with everyone." Pressing a locked seat or chip is refused (`toggleAudience`): the seat shakes, the counter shakes, the first circle flashes. Letting one person out of All friends is refused too while more than 12 would stay chosen by name, with a note to start from Only you; an older list longer than 12 can always be shortened. The note goes after 3.6s unless the circle is still full |
| Zoom and move | The wheel zooms around the pointer (Ctrl+wheel — a trackpad pinch — in finer steps), a drag moves the sheet, two fingers pinch, a double click zooms in; − / Show everyone / + do the same from buttons, folded into one round button in the bottom-right corner until asked for (`MapDock`): pressed, a strip slides out of it to the left on a critically damped spring and the tools come up into it one after another, the nearest first, while its magnifier turns into a chevron that folds them back. Folded, the tools are inert (out of the tab order, the accessibility tree and the pointer); open, Tab from the toggle reaches Zoom in first. The strip is clipped sideways only, so every button keeps its 44px target. Every change of view glides on one smoothing curve, so a wheel's notches read as one motion and the point under the pointer stays put; a drag follows the hand at once. The dots move and scale with the drawing, doubling their spacing whenever it would fall under 11px. The view opens 10% closer than the plain fit of the first circle with its names (or of everyone, if they fit), as far as that circle's seats and names stay in view framed on their own middle, and never farther than that fit or below 0.6 (`openingView`, `OPENING_CLOSER`). A name hangs below its seat, so the drawing reaches 22px further down than up: the frame centres the drawing, which puts the ring 11px above the stage's centre, and the zoom-and-move hint shows only when an outer circle is out of sight. Measured on the production build in the New task panel (342×288): 5 friends open at 0.98 instead of 0.89 with every seat in view, 14 friends at 0.80 instead of 0.73 with the whole first circle in view; Show everyone fits every circle. Zoom runs 0.3–1.75, lower when a very long list needs it to fit; the drawing cannot be dragged out of sight. Names fade out between 0.58 and 0.42 |
| The page keeps its scroll | The wheel is taken only over the map — a non-passive listener that prevents the page's scroll — with `overscroll-behavior: contain`; on touch the map is `touch-action: pan-y`, so a vertical swipe still scrolls the page and a sideways one moves the map. The chips scroll inside their own box. Nothing scrolls the page and the map together |
| The chips | In the editor and on the task page, under the map as on the landing page: "Share with" (with the counter) and one chip per friend (avatar, first name, plus → check, or a lock at the limit), in the map's order, plus **All friends** first. The chips are the labelled control — the picture is `aria-hidden` and its seats are pointer targets only — so keyboards and screen readers get each toggle once, with its pressed state. **Only you** appears once anyone is in |
| Without chips (New task) | `chips={false}`: no "Share with" list. The map is a labelled group and its seats are the buttons — "Share with Ada Lovelace", `aria-pressed`, in the Tab order with a focus ring — and a seat that takes focus out of sight is brought to the middle of the view. **All friends** (pressed state) and **Only you** sit on the map's top-left, the counter on its top-right |
| The sentence | One live region under the map, in the landing's words: "Only you can see this.", "You and Ada can see this.", "You, Ada, Tom and 2 others can see this.", "All your friends can see this." |
| What is saved | The caller's audience callbacks, the same in the editor and the create panel: choosing the last friend who is not yet in turns the task into All friends (`isPublic`); nobody in is private. An All friends task seats exactly its frozen circle (the owner's copy of its stored shares) until the audience changes in the editor, and pressing one of them lets them out, leaving the task shared with the rest. In the create panel the Share plate reads Private, "N friends" or All friends and the payload is unchanged (`isPublic`, `sharedWithUserIds`, `requiredWorkers` = 1 + the people named) |
| A friend's task | Shown as it is, muted: the chips are disabled, the seats do not press, and the sentence speaks from the viewer's side ("Its owner shared it with 2 people you know."). The map still zooms and moves |
| No friends | The ring alone, and "No friends to share with yet. Add them on your profile, then share this task." |
| Reduced motion | Seats, threads, ring and view change in one step; no pour-out, no drift, no light, no ripple |

The landing page's first block (`frontend/src/app/_landing/audience-console.tsx`) uses the same
motion on its three fixed seats: the empty ones drift, and the people let in get the same thread,
light and ripple (`AudienceLink`, `useDrift`), so the hero promises exactly what the map does.

**Calendars are click-to-open everywhere except this page.** The branch page sidebar is the only
place the calendar stays open; the modal's date token and the create panel's Due-date selector plate
both open the calendar as an anchored popover (`DatePopover`) — so the calendar is never shown
unprompted except on the dedicated branch page.

**The date calendar is a two-click range picker** (`DateCalendar`, logic in the pure, unit-tested
`computeNextDueRange`). The first click sets a single target date (the deadline). Clicking that same
day again clears it. Clicking a **different** day turns the selection into a sorted interval — the
later day is always the deadline (`dueDate`), the earlier becomes the start (`dueDateStart`) — so
picking an earlier day extends the interval backwards and a later day extends it forwards. Once a
full interval exists, the next click starts over with a fresh single date. While a single date is
set, hovering another day previews the interval it would create (a soft dashed band) before commit;
the committed interval renders as solid black bound caps joined by a filled band, animated with
framer-motion. The range highlight is intentionally **neutral gray** — the preview band, the hovered
ghost cap, and the in-range day labels are all gray, so the calendar stays monochrome. Quick-picks (Today/Tomorrow/…) always set a single date. The popover/inline calendar
closes on terminal selections (a quick-pick, a completed interval, or a clear) but stays open after
the first single pick so the interval can be built in one go. Task cards render an interval as
`start → deadline`; overdue is judged on the deadline either way. A task's dates are calendar
days in every time zone: the card, the palette and the dashboard figures show and compare the
day the person picked, against the viewer's own today, and "Today"/"Tomorrow" in the picker are
the viewer's local days (`lib/calendar-date.ts`).

The editor seeds its local fields from the task **once per task** (`todo.id`), not on every prop
update — so on the page (where the parent feeds the saved task back after autosave) the controls
never "snap back". This matters because a friends-visibility task with no one selected persists as
`isPublic:false, sharedWith:[]`, indistinguishable from private; re-seeding on every update used to
flip the selection. The shared `Popover` animates open **and** close with the product's one
dropdown motion (`.dropdown-surface` in `globals.css`, kept mounted through its fold by
`hooks/use-exit-presence.ts`): it unfolds out of its trigger and its rows pour out after it, then
folds back the way it came. Every dropdown in the product uses the same motion — see "Dropdowns
open and close without a blink" under the Todos frontend behavior.

**Popover positioning modes** (`edit-todo-modal/popover.tsx`): the shared `Popover` renders in one of
two modes. By default it is an **in-flow absolute** child of its trigger wrapper — used inside the
scrollable edit modal, where the popover must scroll *with* the modal body. With the `portal` prop it
instead renders into a `document.body` portal with viewport-**fixed** positioning: it is glued to the
trigger via `getBoundingClientRect` (repositioning on capture-phase scroll + resize) and placed
where **all of it fits** (`useFixedPopoverPosition`): below the trigger, else above it (`.dropdown-above`),
else — when it fits neither side but fits the screen, like the 522px calendar under a field in the
middle of a 900px window — laid over the trigger from its near edge, as a native select is, and slid
only as far as the viewport's margin needs, unfolding from the trigger's height. Only a sheet taller
than the viewport scrolls. The height it wants is its content's layout height (`offsetHeight`, never a
rect, which is scaled mid-unfold); it used to take the roomier side and cap itself to it, so the
calendar kept a scrollbar for good. The sheet is a clipping frame (`.dropdown-frame`) round its own
scroller (`.dropdown-scroll`): the content's 4px entrance drift — downward for a sheet opening above —
used to reach past the sheet's edge and show a scrollbar for the 100ms it took, because a drifting
row is scrollable overflow; now the drift moves the scroller as one piece inside a frame that only
clips, and a sideways slide inside it (the month grid, the category form) is clipped, never scrolled.
The completed page's date filter (`DateFilterPopover`) uses the same frame and placement. Measured on
`/tasks` and the dashboard at 1440×900, 1280×640 and 390×844, all four pickers opening up and down:
no frame with anything scrollable. Because a fixed/portaled element never contributes to the document's scroll height,
opening a `portal` popover can **never stretch the page** and closing it can **never snap** it — this
is what the create-task panel (on `/tasks` and the dashboard) uses for all four selectors, so
even the tall inline "create category" form stays inside the viewport instead of growing the page.
`PriorityPopover`, `DatePopover`, and `CategoryPopover` accept and forward an optional `portal` prop
(default `false`, so the edit-modal usages are unchanged). A portal popover that flips above its
trigger also unfolds upwards (`.dropdown-above`), out of the trigger's top edge. An in-flow popover is
fitted to the nearest ancestor that clips it (or the viewport): capped to its width less 8px each side
and slid back inside by the `translate` property, so a trigger near a phone's edge no longer makes the
editor scroll sideways.

The page owns the task + category data and wires every editor action against the API: owner
autosave (`PUT` preserving status), viewer category preference, take/leave work, complete/restore,
and duplicate (which navigates to the new copy's page). A missing/forbidden task shows a friendly
"not found" with a link back to `/tasks` (access is enforced server-side by `GetTodoById`).

Two ways to reach it: **Ctrl/⌘-click a task card** opens the page in a **new tab** (a plain click
still opens the modal), and the modal's top chrome has a grey **"Open page"** button (same row as
the "In progress" chip) that opens it in a new tab. Both compute the URL from the task id;
`TodoCard` handles the modifier-click, `TodoEditor` (modal variant) renders the button.

### The keyboard over the task list

Every list of task cards answers to a cursor that walks it without the pointer
(`frontend/src/hooks/use-list-navigation.ts`): `/dashboard` (the page of six), `/tasks`, the
archive at `/tasks/completed`, and the landing page's keyboard console. One `keydown` listener on
`window` serves the whole list: one listener per row would be one per mounted card, and it would
require each row to hold DOM focus before its keys did anything, which is not how a list reads to
a keyboard user. The hook never moves focus — the row under the cursor is simply the one tabbable
row (roving `tabindex`), so `Tab` enters the list once and the keys take over from there.
Selection (`X`, `Shift`-extend, `Cmd/Ctrl+A`) exists only on `/tasks`, the one screen with bulk
actions to spend it on; elsewhere the hook runs with `selection: false` and leaves those keys to
the browser.

| Key | Acts on | Behaviour |
|---|---|---|
| `J` / `↓` | the cursor | Move down one row. Clamped at both ends, never wrapped — wrapping from the last row to the first teleports the reader somewhere they did not ask to be |
| `K` / `↑` | the cursor | Move up one row. With no cursor yet, `J` lands on the first row and `K` on the last |
| `Shift+J` / `Shift+K` / `Shift+↑` / `Shift+↓` | cursor + selection | Move and extend the selection. Moving back over a row that is already selected shrinks the selection instead of growing it in both directions |
| `G` `G` | the cursor | Jump to the first row. The two presses must fall inside 500 ms (`CHORD_WINDOW_MS`); any other key cancels a half-typed chord |
| `Shift+G` | the cursor | Jump to the last row |
| `Enter` | the row under the cursor | Open its branch editor. On a hidden card it opens the card instead, as a press on the card does — see below |
| `Space` | the row under the cursor | Complete or reopen the focused row once per press. Completing asks about unfinished subtasks unless warnings were suppressed. A masked task can have unfinished steps even when its count is zero. |
| `E` | the row under the cursor | Open the editor with the title already in edit mode (`openInTitleEdit`). On a hidden card it opens the card instead |
| `1`–`5` | the card under the pointer, or the row under the cursor | Set priority — see "Priority from the number keys" below. Owner only, open cards only |
| `X` | the row under the cursor | Add it to, or remove it from, the selection. The selection is always re-ordered to match the list (`/tasks` only) |
| `Cmd/Ctrl+A` | every reachable row | Select all of them, and seat the cursor on the first row if it has none — row actions bail on a null cursor, so `⌘A` followed by `Space` or `Delete` used to do nothing. An empty list gives the browser its default back (`/tasks` only) |
| `Delete` / `Backspace` | the row under the cursor **only** | One deletion per key press. Holding the key leaves the next row and the first undo window intact. Deletion goes through the undo window described below (the archive asks first, as its cards do). Owner only: anyone else's `Delete` is dropped rather than undone by the server five seconds later |
| `Escape` | one layer per press | Clears the selection first; a second press drops the cursor. Deliberately not `preventDefault`-ed, so an outer layer keeps its own meaning for the key |

Two rules are not obvious from the key list:

- **The cursor is an id, not an index.** An index survives nothing this list does to
  itself — completing a task removes a row, a filter change replaces the whole array, a
  realtime reconcile reorders it — and an index-based cursor then points at a different task
  than the one being read. When the active id genuinely disappears the cursor falls back to
  the nearest surviving position rather than to nothing. The same reconcile drops ids from the
  selection once they leave the list, so a bulk action can never be sent for a task that is
  already gone.
- **The ring is the keyboard's, and only the keyboard's.** The cursor has a place and a
  visibility. A click moves the place — so `Tab` and `J` carry on from the card that was
  clicked — but any pointer press hides the ring, and `Tab` into the list, a move, a jump or
  `⌘A` shows it. While it is hidden the row keys (`Enter`, `Space`, `E`, `1`–`5`, `X`,
  `Delete`) do nothing for the cursor and are not `preventDefault`-ed — the number keys still
  reach the card under the pointer, which is its own target: `Space` after a click scrolls the
  page instead of completing a task nobody could see was targeted. It used to be that a click
  focused the row, focus set the cursor and the cursor drew an outline — a ring around every
  card you clicked that no click elsewhere removed. Selection (`data-selected`) is unaffected:
  it can only be made from the keyboard, and the selection bar is clicked with the mouse.
- **`Delete` acts on the cursor, never on the selection.** A keystroke that silently took
  twelve tasks because an `x` earlier had scrolled out of view is not one anybody can take
  back. A gathered selection is deleted from the selection bar instead, which states the count
  before the word "Delete" — both on screen and in the button's accessible name.

Guards, all of them in the hook:

| Guard | Prevents |
|---|---|
| `event.defaultPrevented` bails | a widget closer to the event that already claimed the key from being second-guessed; it is also what makes the hook single-instance per page |
| Target is an `input`, `textarea`, `select`, or inside a `[contenteditable]` (tested with `closest()`, not only `isContentEditable`) | typing "extra jam" into the composer editing a task, toggling three others and deleting one |
| `Enter` / `Space` bail when the target is inside a `button`, `a[href]`, `summary`, or `[role="button"]` | one press both firing the row's own control and the list's binding |
| `Meta` / `Ctrl` / `Alt` bail, except for the select-all chord | claiming `Ctrl+D` (bookmark) as a delete |
| Arrow keys and `Space` are `preventDefault`-ed | the page scrolling on top of the hook's own `scrollIntoView`, and `Space` paging down on every completion |

The listener is attached in the **bubble** phase, so a popover or menu inside a row can keep a
key with `stopPropagation()`; a capture-phase listener on `window` could not be overruled.

**Scope.** On `/tasks` the cursor addresses the *mounted* window of cards, not the whole filtered
list — the page mounts 24 cards and grows by 24 as the user scrolls (`INITIAL_VISIBLE_TASKS` /
`VISIBLE_TASKS_CHUNK`), and letting the cursor walk off into rows with no element would make
it appear to vanish. On the dashboard and the archive it addresses the page of cards on screen.
The hook detaches entirely (`enabled: false`) whenever the branch editor, the create panel, or a
filter or confirmation dialog is open — on `/tasks` one flag, `listKeysEnabled`, also
marks realtime arrivals as unsafe to apply, so these cannot answer the question
differently. Detaching leaves the cursor where it was, so closing the dialog returns the user to
their place.

**A hidden card never reaches the editor from a key.** A hidden task arrives from the list read
redacted — no description, no dates, no audience — and an editor seeded with that copy would
write it back on its first autosave. `Enter` and `E` on a hidden card therefore open the card,
exactly as a press on it does, and the number keys pass it by.

#### Priority from the number keys

`1`–`5` set the priority of the card under the pointer, on every surface that shows task cards,
and of the row under the keyboard cursor on the lists above (`frontend/src/lib/priority-keys.ts`,
`frontend/src/hooks/use-priority-target.ts`, `frontend/src/hooks/use-priority-writer.ts`).

| Rule | Behaviour |
|---|---|
| Who takes the key | The owner's open card: not hidden, not finished, not mid-completion or mid-fold, and only on a surface that gave the card an `onPriority`. Anything else — a friend's task, a hidden card — takes nothing, and the key is left unprevented |
| One target, never two | A pointer resting on one card and a cursor on another: the key goes to whichever was aimed with last. The pointer counts when it moves, wheels or presses; the cursor when the list moves or shows it (`noteKeyboardAim`). Both readers ask `pointerAimsAtCard()`, so listener order decides nothing. A pointer resting on a card that declines still owns the key — pointing at a friend's task and pressing `3` changes nothing, not the card the cursor was left on |
| What "under the pointer" means | Read when the key lands, with `elementFromPoint` at the last pointer position, never remembered from `pointerenter`: cards re-sort and glide under a still pointer, the page scrolls under it, and a dialog may cover the card by now |
| The card moved after the key | Lists sort by priority, so a changed card can glide away. A second number within 800 ms, with the pointer still, goes to the same card rather than to whichever slid under the pointer |
| Keys left alone | `6`–`9` and `0`; any key with `Ctrl`, `Cmd` or `Alt`; auto-repeat; a key typed into a field or inside a dialog; a key another handler already claimed. A finger does not aim the keys, and a pointer that left the window aims at nothing |
| Layouts | The digit is read from `key`, or from the physical number row (`code`) when that row types symbols unshifted (AZERTY). A numpad key counts only with NumLock on — off, it is an arrow and belongs to the cursor |
| Feedback | The card's meter fills or empties segment by segment from the old level, each with a short tick, and its `n/5` rolls (`PriorityMeter animate`). A key for the level the task already has ticks the filled segments instead of doing nothing. A polite live region says "Priority 4 of 5, High" (`lib/announce.ts`) |
| The write | Shown on the keypress; presses on one task inside 200 ms become one request carrying the last of them; never two saves in flight for a task, the newer level waits and goes next; an answer that arrives after a newer press does not repaint the card; a failed save puts the server's level back with a "Couldn't change the priority" notice. The body is `{ priority }` alone — the update endpoint is a merge (`docs/API.md`), pinned by `UpdateTodo_WithPriorityOnly_ShouldLeaveEveryOtherFieldAsItWas` — so a key can neither overwrite a field someone else just changed nor write back a redacted copy. The red frame follows on the keypress: `Urgent`, or due today or earlier on the server's UTC calendar |

The keys that act are echoed on `window` (`planora:key-echo`, `lib/key-echo.ts`) so a key legend
can light the row of the key that just did something — the landing console's legend and the
dashboard's key dock do.

#### The dashboard's key dock

The dashboard shows the keyboard instead of leaving it to someone who already knows to press `?`
(`frontend/src/components/todos/keyboard-hints.tsx`, legend rows from
`frontend/src/components/ui/key-legend.tsx`, shared with the landing console).

| Part | Behaviour |
|---|---|
| Where | A glass droplet fixed in the bottom-right corner (16px from the edges, 24px from `sm`), drawn like the app bar: `bg-paper/90`, `backdrop-blur-xl`, hairline border, `shadow-lg`. It replaced the **Keys** cap that sat in the "Active tasks" heading and folded a full-width panel over the list. Shown only to a device with a hovering pointer (`@media (hover: hover)`) — a phone has no keyboard to teach — and hidden while the task editor or the create panel owns the screen |
| At rest | A 48px circle with a keyboard in it, named "Keyboard shortcuts". Pointing at it, or reaching it with Tab, stretches it sideways on the droplet spring (`SPRING_STANDARD`) to uncover the word **Shortcuts** to the left of the keyboard, which stays put |
| Opening | Pressing it turns the circle into the panel. Both faces are pinned to the surface's bottom-right corner at their natural size and the surface's own width and height spring between them (`SPRING_LAYOUT`), so the moving top-left edge uncovers the panel where it will rest — nothing inside is scaled or slid. The rows then arrive one after another (90 ms, then 25 ms apart). Closing is the same spring back into the circle. Nothing else on the page moves |
| Content | The landing console's eight keys in its words, in three groups — Move and open (`J K`, `⏎`, `E`), Change (`Space`, `1–5` "Point at a card, or move to it", `Delete`), Anywhere (`Ctrl K`/`⌘ K`, `?`) — under "They work on every task card.", plus the app's `C` **New task** row, with **All shortcuts** opening the full `?` map |
| Live | While open, a key that just did something lights its row for 700 ms: the list's keys and the priority keys through the echo, the palette chord and `?` from their keydown. A key that did nothing stays dark. The panel stays open while keys are tried |
| Focus | Opening moves focus to the panel itself, which draws no ring. The panel is a labelled region, not a dialog: the priority keys ignore keys typed inside a dialog, and this panel exists to be tried with them. It closes from its ✕ or with `Escape` while focus is inside it (that `Escape` stops there), and focus then returns to the droplet |
| Reduced motion | The surface changes size in one step and the faces swap without a fade; no row entrance |

The `?` overlay (`frontend/src/components/ui/shortcuts-overlay.tsx`) is the on-screen copy of
this map, and `SHORTCUT_GROUPS` there is exported so the command palette prints the same
strings. Its **Search** group lists the palette's own keys; the palette's "Keyboard shortcuts"
row opens it through `OPEN_SHORTCUTS_EVENT`. See `docs/frontend.md` §7 for the cross-page keyboard model.

### Command palette

The [command palette](../frontend/src/components/command-palette/index.tsx)
searches the first page of up to 100 open and 30 completed tasks, plus the
viewer's categories, friends, smart views, screens and actions. Open and
completed tasks load independently. A delay fetching categories or friends
does not block typing or matching a task by title. Search is bounded by the
rows loaded into the browser. A missing result does not prove a task is gone.

[Search rules](../frontend/src/components/command-palette/search.ts) handle
normalization, ranking and operators. [Sections](../frontend/src/components/command-palette/sections.ts)
group the results. See [hidden rows](design-system.md#search-visibility-and-input)
and the [timing comparison](frontend.md#search-timing).

| Aspect | Behaviour |
|---|---|
| Loading | The app bar preloads the search UI. A signed-in session listens during loading and replays an early open with its button rectangle. Escape, a second toggle or changing accounts cancels a pending open. Holding the shortcut does not repeatedly toggle the panel. |
| Opening | `⌘K` / `Ctrl+K` toggles it from anywhere signed in — also on a Cyrillic layout, where the physical K types "л" (`code` decides only when `key` is not a Latin letter, so Dvorak keeps its own K). The app bar's search button calls `requestPalette(button)`, which sends `OPEN_PALETTE_EVENT` with the button's rect as `detail.origin` and the button as `detail.from`: the palette grows out of the button and folds back into it. The surface starts as the button's own rectangle and round ends (separate x and y scales, the corner radius drawn per axis so it stays round) and springs open on the task editor's critically damped `SPRING_LAYOUT`; the content keeps its natural size (counter-scaled), is uncovered by the growing surface and fades in from 42% of the way. Closing measures the button again — the bar may have condensed — fades the content first and folds the empty surface into the button over 220 ms, gone as it lands. Escape returns focus to Search immediately. A condensed desktop bar stays compact during that return so the button stays in place. Tabbing to another control expands the bar as usual. The browser runs the exit on its document timeline. The surface and contents start together, and reopening resumes from the visible position. If the browser lacks native animation support, the original frame-driven exit and safety timer remain available. It used to scale the whole panel uniformly with a floor of 0.55, so it closed as a 445×333 box centred on a 98×44 button, mostly above the screen and under the bar. Opened from the keyboard it drops in from just above; under reduced motion it fades. Every opening starts with an empty field, the All tab and no scope |
| Reads | Hovering or focusing Search prepares a single-use task snapshot for up to three seconds. Otherwise opening the palette starts a fresh read. Requests for up to 100 open tasks and 30 completed tasks run in parallel with `revealHidden=true`. The client deduplicates by ID, open first, and keeps hidden results veiled. **Try again** retries an incomplete task snapshot. Results from the other list remain searchable. |
| Categories and friends | The palette subscribes to both shared lists. A delayed list no longer holds up task results. As the category list arrives it fills missing task labels, colours and icons. A search limited to a pending list displays its loading state. A failed list has a separate retry that leaves the task snapshot and typed query intact. While results are pending or incomplete, Enter cannot turn a provisional miss into a task unless the user selects that action. |
| Nothing typed | The views with an answer as chips (`Overdue 3`, `Due today 1`, `This week`, `In progress`, `Shared`, `Urgent` — only non-zero ones; one swipeable line on a phone); **Recent** — up to four of the last eight things opened from the palette, skipping hidden tasks and missing entries and filling from older history, per account and device (`localStorage` key `planora:palette-recent:<userId>`, guarded, so a blocked store means no history); **Up next** — five open tasks, late first, then by deadline, then by priority, never a hidden one; **Actions** (New task `C`, Keyboard shortcuts `?`); **Go to** (Dashboard, Tasks, Completed tasks, Categories, Profile, Insights, Focus, Chats, Friend code) |
| Matching | Case- and accent-insensitive. A contiguous run wins, one at the start of a word first (`fl` lands on "**Fl**ights", not "con**fl**ict"); failing that the letters may be scattered (`bfl` → "**B**ook the **fl**ights"). The matched letters are marked. A task also matches by its description, category and people — and a shortcut by its hint — but only as whole fragments there, never as scattered letters, since a sentence holds almost any subsequence. Finished tasks rank below open ones |
| Results | Grouped as Tasks, Categories, People, Shortcuts — six, three, three and four of each in All, up to 50 in a tab — and the group holding the single best match comes first, so `Enter` on a fresh query lands on the obvious result. Tabs count all matches. A truncated group offers **Show all N** up to 50 matches, then **Show top 50 of N**. The tab also reports the displayed count when capped. The last row, in All, Tasks and inside a scope, is **Create task “…”** |
| Operators | `#` searches only categories, `@` only people, `>` only shortcuts (the views, the actions and the screens); the tab follows. Choosing a tab by hand drops the operator, so the tab decides |
| Narrowing | `Tab` (or `Enter`) on a category, a person or a view narrows to it: a chip sits in the field, the list shows that scope's open tasks by deadline and then its finished ones, and typing searches inside it. Rows inside a category do not repeat its name. A confirmed rename updates the filter and field label without losing the query, focus or position in the results. `Backspace` in the empty field, the chip's ✕ or **All results** widens it again |
| Escape | Peels one layer at a time: the query, then the scope, then the palette. It is claimed in the capture phase, so nothing behind the palette sees it — except a dialog opened on top of it (the shortcut map), which keeps its own Escape |
| Running a row | A task opens `/branch/{id}`; `⌘/Ctrl+Enter` or a middle click sends a task or a screen to a new tab and leaves the palette open. A screen navigates. **New task** and **Create task “…”** open the New task panel — in place on `/dashboard` and `/tasks`, a frame after the palette hands focus back; anywhere else through `requestNewTask`, whose request waits for the panel on `/tasks` (see New task from the keyboard and palette). **Keyboard shortcuts** opens the `?` map through `OPEN_SHORTCUTS_EVENT`. Opened tasks and screens, and narrowed-to categories and people, are remembered for Recent |
| Preview | From `md`: the highlighted task's category, title, description, deadline (date and distance), priority meter, people, who is working on it and open steps; a category, person or view previews the open tasks it would narrow to; a shortcut shows what it does and where its key applies. Below 768 px the details column unmounts. If it held keyboard focus, focus returns to the search field. Widening the window shows the current selection again |
| Audience | A row marks who can see a task the way its card does: your **All friends** task carries the card's open redaction ring and the words "All friends", a task shared with named friends the ring opened by their number beside their names, and a friend's task the card's share glyph beside "from …". A private task is unmarked. The preview's **People** names the same audience with the same marks, "Only you" included. Rows never show urgency or priority — that is the task's own business, seen once it is opened; the deadline chip stays |
| Hidden tasks | A task the viewer hid can be searched for — by its title, description, category or people — but is never recommended (Recent and Up next leave it out; the Tasks tab and scoped lists still include it). Its row is blurred until it is reached for: pointing at it, or moving to it with `↑`/`↓`. Being the first row of a fresh result list is not reaching for it, so the top match stays blurred and the preview says **Hidden task** with the title under the same blur and how to reveal it; once reached for, the row cross-fades clear (two copies swapping opacity, never an animated `filter`) and the preview shows the task as usual, marked **Hidden**. Every new query, tab or scope veils it again, and a scope's sample in the preview lists a hidden task only blurred. Before explicit reveal, the accessible row name is only "Hidden task" with instructions to reveal it; its title, secondary metadata and deadline stay out of the accessibility tree. After pointer or keyboard reveal, screen readers hear "Hidden task:" followed by the title |
| Keyboard and assistive tech | When navigating suggestions, focus stays in the field and `aria-activedescendant` tracks the highlighted row. In a narrowed search with results, Shift+Tab reaches **All results** or **Details** if the preview scrolls. Sections are labelled groups and a polite live region announces the result count. `↑`/`↓` wrap, `PageUp`/`PageDown` jump five. Keys pressed inside the palette do not reach the page behind it (the list's bare-letter keys would otherwise act while a tab or chip has focus). The footer shows only the keys that apply to the highlighted row and presses its caps as the keys go down; the `?` map has a **Search** group for the operators, `Tab`, `Backspace` and `⌘/Ctrl+Enter` |
| Phones | A sheet pinned under the top safe area with an 8px gutter; tabs and view chips swipe sideways; no preview and no footer |
| Reduced motion | No growing or dropping in, a still hint ("Search tasks, categories, people and shortcuts…"), and the highlight and tab drop jump instead of gliding |

### New task from the keyboard and palette

`C` opens the existing New task panel on `/dashboard` and `/tasks` and requests focus in its
title through `CreateTodoPanel.titleRequest`. Repeating C from outside a text field requests
focus again without closing the panel or clearing a draft. A title suggested by search fills
only an empty title field. While a dialog or picker is active, Ctrl/Cmd+Enter and Escape do
not affect a background draft. A pending submission locks the draft until the request
succeeds or returns control for a retry. An off-screen panel scrolls into
view smoothly, or immediately with reduced motion. The floating quick-capture component,
mobile bubble and separate title-only submission path have been removed.

The page-scoped `useNewTaskShortcut` matches physical `event.code === "KeyC"`, including the
Russian layout. It leaves modified chords, Shift+C, held-key repeats, IME, text-entry targets
(including nested contenteditable), and open dialogs/popovers/menus alone. Tasks also respects
its editor/filter keyboard gate; the open composer is the sole exception so C can request its
title again. Categories uses the same guards to open New category. On every other route C
does nothing. There is no global C listener.

The palette's **New task** and **Create task “…”** actions use `requestNewTask({ title })` in
`lib/create-task-request.ts`. Dashboard and Tasks answer in place after the palette releases
focus; other routes navigate to Tasks. A request waits up to five seconds for a consumer,
is answered once, and carries a unique nonce even for requests in the same millisecond.
Only the panel focuses its title; opening the panel by pointer still focuses nothing.

### Deleting a task, and deleting a selection

Deleting a task has **no confirmation dialog**. The card leaves the list immediately and the
`DELETE` request is only sent when a five-second window closes (`WINDOW_MS` in
`frontend/src/components/ui/undo-bar.tsx`); undo cancels the timer and nothing ever reaches the
server. That is what makes the affordance honest — the API has no restore endpoint, so an
optimistic delete with a "restore" button would be a lie. A confirmation still belongs on
anything the window cannot cover (deleting an account, revoking every session): those are
irreversible server-side, and five seconds is not consent.

Both `/dashboard` and `/tasks` work this way. The dashboard used to raise a `ConfirmDialog`
whose description read "This action cannot be undone", which was true of the request and false
of the intent — the point of the window is that the request has not been sent yet. Two screens
deleting the same object two different ways is not a nuance a user models; it is a product
contradicting itself. `/tasks/completed` still deletes through the dialog, because an archive
entry is not in a list anyone is scanning and the undo bar has nowhere to sit there.

| Aspect | Rule |
|---|---|
| Single delete | `requestDelete` removes the card optimistically (active tasks only — a completed card stays until the request lands) and remembers its index, so undo puts it back **in place** rather than on top. A server refusal re-inserts it at the same index and toasts |
| Selection delete | `requestDeleteMany` builds **one** undoable action carrying every id. Looping `requestDelete` would be wrong: `useUndoableAction` holds a single pending action and commits the previous one whenever a new one starts, so ten calls would commit nine deletions instantly and leave a window over only the last |
| Label | `“{title}” deleted` for one, `{n} tasks deleted` for a batch |
| Commit | `Promise.allSettled` over the ids, so one refusal does not abandon the rest |
| Partial failure | exactly the tasks that still exist are put back, at their recorded indices (ascending, so each index is still valid once the earlier ones are restored), and the toast names the split: `{failed} of {total} could not be deleted` |
| Bulk complete | Checks the selection for unfinished steps or hidden tasks and shows one warning when enabled. Cancel keeps the selection. Confirmation reserves all selected rows against repeat actions, completes them sequentially and rechecks the affected rows after list updates. A changed viewer, task owner, visibility, completion state or open step count stops pending work. |
| Small screens | The selection bar preserves visible counts, action labels and the clear button. It drops decorative icons and wraps when needed. The keyboard cursor reserves space for the dock. |
| Keyboard | no shortcut triggers a bulk action. Every selection-bar action is a press, and the destructive one is drawn in the product's one saturated colour and placed last |

### Task actions on every page

An expanded task card has a dedicated 44px delete button for the owner.
It sits above the completion control on an active task and beside the
title on a completed task. It stays disabled while visibility or completion
is changing. A collapsed card hides it.

Dashboard, Tasks, the archive (`/tasks/completed`), the branch page (`/branch/{id}`) and the
landing page's keyboard console send a task's actions through one hook,
`frontend/src/hooks/use-task-actions.ts` (audit FE-24). The hook owns the request each action sends,
the author-closed refusal and the notices; a page keeps only how the result lands in its own lists
(the `apply` callback) and the rules it has always had, passed where it creates the hook. Each page
used to carry its own copy of these handlers, and the copies had drifted. The extraction kept every
page's behaviour; the differences that remain are listed here, and each is one option at the page.

**Completing and reopening** (`complete`, rules in `CompletionRules`):

| | Dashboard | Tasks | Archive | Branch page | Landing console |
|---|---|---|---|---|---|
| Direction | both ways | both ways | reopen only | both ways | complete only (its list holds open tasks) |
| Through the viewer's own mark (`PATCH …/viewer-preferences`) | a non-owner of a shared task | a non-owner of a shared task | every non-owner | a non-owner of a shared task | a non-owner of a shared task (its demo tasks are all the visitor's own) |
| Otherwise | `PUT {status}` | `PUT {status}` | `PUT {status: "todo"}` | `PUT {status}` | `PUT {status: "done"}` |
| Reads "done" from | the viewer's mark on the viewer route, the status on the status route | as Dashboard | — | the status for the owner, the viewer's own mark for any non-owner | — |
| Refused before any request once the author closed the task | any press on the viewer route | as Dashboard | a non-owner's reopening | a non-owner's reopening only; completing it for themselves still goes through | as Dashboard |
| After the server agrees | a completed card leaves the page and the count drops; a reopened one returns with a silent re-read of the page; the week's figures take the server's answer | a completed card leaves and the Completed row is read again; a reopened one has both lists read again; the notice waits for the reads | the archive is read again, then the notice | the task takes the server's answer (the branch is caught up on the status route) | the row leaves |
| Failure | "Couldn't update task" | as Dashboard, also logged to the console | as Tasks | the server's message as the notice's description | as Dashboard |

A task hidden by its viewer reads as unshared (its masked copy carries no audience), so on the
lists a friend's hidden task goes through `PUT {status}`, which the server also records for that
viewer alone. Whatever the route, a server refusal with `AUTHOR_ALREADY_COMPLETED` shows the
"Couldn't reopen task" notice. Before the extraction only the branch page recognised it on the
status route; on the lists and the console that route only reaches the server for the owner or to
complete a hidden friend's task, and the server never refuses either, so nothing visible changed.

**Starting and stopping work** (`startWork` / `stopWork`, wording in `WorkWording`). The owner moves
the task's status (`PUT {status: "inProgress"}` / `{status: "todo"}`); anyone else joins or leaves
its workers (`POST …/join` / `POST …/leave`). The archive and the landing console have no work
controls.

| | Dashboard | Tasks | Branch page |
|---|---|---|---|
| Started | "Task taken" | nothing | nothing |
| The owner's start failed | "Couldn't take task" | "Couldn't update task" | "Couldn't update task", with the server's message |
| A join failed | "Couldn't take task" | "Couldn't join task" | "Couldn't update task", with the server's message |
| A join turned down as full (409) | "Couldn't take task" | the warning "Task is full or you have already joined"; from a card the task is read again so the card shows who is on it, from the editor it is not | "Couldn't update task", with the server's message |
| Stopped | "Left task" | nothing | nothing |
| The owner's stop failed | "Couldn't leave task" | "Couldn't stop working" | "Couldn't stop working", with the server's message |
| A leave failed | "Couldn't leave task" | "Couldn't leave task" | "Couldn't stop working", with the server's message |
| After the server agrees | both lists show the new status, or the joined task with its author's name kept, or one worker fewer; a stop also shows in the open editor, which stays open so the "left the task" entry is read in place (a start does not update the editor) | the list shows the change; a start from the editor shows there too (a stop does not); the branch is caught up | the status change shows the server's task, a join merges into the page's copy, a leave reads the task again; the branch is caught up |

Whether a press acts as the owner is `isTodoOwner` (`sameUserId`, case-insensitive) on every page;
Dashboard compared the ids with `===`, which gives the same answer while the server writes them in
lower case, as it does.

**Duplicating and the editor's saves** (`duplicate`, `save`, `saveViewerCategory`). The landing
console's editor saves stay its own: the sandbox reloads its whole list after a save, sends the
payload without a status and shows no notice.

A duplicate request can still finish on the server after navigation. Only the page
and signed-in session that requested it can open the copy, refresh the list or show
the result. Leaving a branch to start another task keeps the new draft in place.

| | Dashboard | Tasks | Archive | Branch page |
|---|---|---|---|---|
| After a copy is made | the page is read again in the background; "Task duplicated — A fresh copy was added to your active tasks." | the active list is read again, then the same notice | the same notice | the copy opens on its own page; "Task duplicated — Opening the new copy." |
| A copy failed | "Couldn't duplicate task"; the editor's error line reads "duplicate failed" | "Couldn't duplicate task"; the editor's line shows the server's message | as Tasks | "Couldn't duplicate task" with the server's message; the editor shows no line |
| A save (`PUT` with the editor's fields and the task's status as it is) | the saved task replaces the card in both lists, its author's name kept | the saved task replaces the card in the list that holds it | the saved task replaces the card | the saved task merges into the page's copy |
| The viewer's own category (`PATCH …/viewer-preferences`) | the task is read again and merged into both lists | read again and replaces the card in its list | read again and merged | the page reads the task again itself; if that read fails the page shows the missing-task scene, as before |
| A save failed | "Couldn't save changes" / "Couldn't save your category" | the same, also logged | as Tasks | the same, with the server's message |

Every save's failure is thrown on to the editor, whose autosave indicator shows the error state. A
cleared category is shown as cleared on every page (`applyCategoryPatch`): the editor sends the
all-zero GUID, which the server clears, so the archive and the branch page — which did not apply the
patch — showed the same thing. A `2xx` save that carries no task is now a failure on every page, as
it was on Tasks; elsewhere it would have replaced the card with an empty one, and the server never
answers that way.

**Deleting** (`removeWithUndo`, `remove`; the window itself is § Deleting a task, and deleting a
selection). Every list puts a card back where it was with one helper, `putBack` in
`frontend/src/utils/todo-utils.ts` — at its old index, or at the end when that place is gone.

| | Dashboard | Tasks | Archive | Landing console |
|---|---|---|---|---|
| How | the five-second window | the five-second window | after the "Delete Task?" dialog, at once | the five-second window |
| Taken off the page | from the active page and the week's figures, and the count drops unless the task was completed | an open card at once; a completed card stays in the Completed row until the server has deleted it, and the row is then read again | — | at once |
| Server refused | "Couldn't delete task" and the card returns to its place | the same, also logged | "Couldn't delete task", also logged | the same as Dashboard |
| Deleted | nothing more (the window's notice said it) | as Dashboard | the archive is read again, then "Task deleted" | as Dashboard |

The branch page has no delete. A selection on Tasks still goes under one window of its own
(`requestDeleteMany`), and restores its cards with the same `putBack`.

**Friends' names on the cards** (`frontend/src/hooks/use-author-names.ts`). Dashboard, Tasks and the
archive name the author of a friend's public or shared task with `useAuthorNames`: each friend's
name is read once (`ensureFriendNames`) and kept for the page's life, and an action that updates a
card in place keeps its name through `nameOf`. Every page, and the command palette's task rows, tell
the viewer's own tasks and work apart with `sameUserId`; Dashboard and the palette compared the ids
with `===`, which agrees for the lower-case GUIDs the server sends.

### Realtime arrivals on the task list

A remote change that reconciles on arrival moves every card below the insertion point — under
a pointer that was already aimed at a row, and under the reading position the user had
scrolled to. So arrivals are **held and offered** rather than applied
(`useDeferredUpdates` + `UpdatePill` in `frontend/src/components/ui/update-pill.tsx`, the
`useFeedSync` callback in `frontend/src/app/(app)/tasks/page.tsx`).

| Signal | What happens |
|---|---|
| The signal's actor is the current user | ignored — the local optimistic update already applied it |
| `task.deleted` | applied **immediately**, never queued. Leaving a pressable card for a task that no longer exists earns the user a `404` for doing the obvious thing, and a removal only ever shortens the list, so nothing slides under the pointer the way an insert does. The completed count is re-fetched so the badge stays honest |
| Anything else | pushed into the queue, which applies it live only when **both** hold: the list is within 24px of the top (`DEFAULT_THRESHOLD`, measured on `window` here) **and** nothing is busy — `busy` on this page is `!listKeysEnabled`, i.e. the editor, the create panel or the filter modal is open. At the top an insert pushes content down without disturbing anything, and there is nothing above the fold to lose |

Pressing the pill flushes the whole queue and scrolls to the top; the ids are de-duplicated
first, because three edits to one task while the queue was held are still one task to re-read
and three refetches would race each other's writes. Reaching the top by scrolling does **not**
drain the queue on its own — a user scrolling up to re-read something has not asked for the
list to change under them, and a pill that vanished unpressed would leave them wondering what
they missed. `clear()` exists for the caller that has just refetched, so queued items are not
inserted a second time.

The pill is drawn out of flow (a zero-height sticky strip with the button overflowing it), so
its appearance and disappearance shift nothing; the list column must therefore not have an
`overflow-hidden` ancestor, which would clip it. Its screen-reader announcement is
count-free and fires once per batch: the region is a sibling of the button, holds text written
once on mount, and is unmounted with the batch, so a burst of ten realtime ticks cannot become
ten interruptions. The count lives on the button's `aria-label`, which is read on arrival
rather than shouted on change.

### Presence and redaction in the task editor

The branch editor's header carries two marks above the meta strip, rendered only when there is
something to say (someone is working, or the task is not private) —
`frontend/src/components/todos/edit-todo-modal/modal.tsx`.

**Presence** (`frontend/src/components/ui/presence-row.tsx`) draws the people in the task as
overlapping faces, with the `N of {requiredWorkers}` fraction beside them when a capacity is
set. A newly arrived face springs in and is ringed once by an accent stroke that draws itself
(`pathLength`) and then fades. First mount is deliberately not an arrival: a page load would
otherwise ring every participant at once and teach the user, on first exposure, that the ring
means nothing. Multiple arrivals in one payload are staggered by 60 ms so the eye can count
them. The ring is skipped entirely under `prefers-reduced-motion`. Accessibility is one
sentence — "{first name} and N others are working on this. N of M needed." — and every visual
part below it is `aria-hidden`, so a screen-reader user is not walked through a crowd one
person at a time.

**What actually drives it.** The server resolves live worker identities (`TodoItemDto.Workers`,
name + avatar from Auth at query time) **only for subtask reads** — `GetSubtasksQueryHandler`
is the one handler that populates the field, and the AutoMapper profile explicitly ignores it.
A top-level task carries `workerUserIds` and `workerCount` and nothing else. So the editor
resolves the names **client-side**, matching those ids against the friend list it has already
loaded for the audience picker (`useFriends`, one cached fetch shared across consumers). That
costs no extra request and avoids an identity lookup per task across a 200-task page, which is
the N+1 the list endpoints already avoid for author names. A worker id that is not in the
viewer's friend list resolves to no name and no avatar, and reads as "Someone" in the
sentence.

**Redaction** (`frontend/src/components/ui/redaction-badge.tsx`) states the audience as a ring
whose cut opens wider per person — and never closes — beside the words:

| Audience | Ring |
|---|---|
| `private` | one narrow cut (12% of the circumference) plus a filled centre dot — you, the only viewer |
| `shared` | cut open from 16%, widening 4.5% per viewer, saturating at 50% (eight viewers) — past half the circumference the mark stops reading as a ring and starts reading as a bracket. The viewer count rolls beside it |
| `public` ("All friends") | the widest cut (50%), named "All friends" and announced "Shared with the friends you had when you shared it." Every accepted friend is still a circle the owner chose — the server grants non-owner access on live friendship plus a stored share (legacy null snapshots retain their temporary dynamic fallback) and there is no public link — so the product never draws a closed ring and never says "Public". The create panel says "All friends", the editor's mode picker says "Friends", the branch page's visibility label says "All friends" for friends mode with nobody named (it used to read "Shared · 0"), and the icon is a group of people, not a globe |

The mark is geometry, not hue: the drawn arc is `ink` and the cut arc is `line`, so it survives
greyscale and every kind of colour blindness, and it does not compete with the one saturated
colour the product reserves for `alert`. Animating the dash pattern is the system's one
sanctioned exception to "transform and opacity only" — no transform turns an arc into a longer
arc. The whole mark, word and count collapse into a single node with one name
(`role="img"`), so the audience is not announced twice.

Picking every current friend in a nonempty loaded list switches the create picker and editor
to All friends, including the editor's ALL action and the branch's inline access panel. Stale
selected IDs do not affect coverage. Clicking a friend while All friends is enabled explicitly
switches to a direct share with that friend, even if they are the only friend.

An unchanged All friends task keeps `isPublic: true`, sends an empty client share list and has
unlimited workers. The owner payload seeds autosave and preserves an unchanged All friends
audience; priority shortcuts preserve it by omitting audience fields. Opening an unchanged
task does not cause an unnecessary save. Direct and
private tasks retain their existing payloads. The direct-share viewer count is the length of
that shared list.

### Frontend Behavior

- **Stable motion opacity** (`components/ui/motion.tsx`): HTML motion surfaces use an externally
  owned opacity `MotionValue` when opacity animates, keeping it on Framer's frame renderer.
  Framer 11's native animation cancellation used to restore the starting opacity for a frame
  after a fade finished. Geometry, springs, layout, gestures, stylesheet opacity, SVG and
  caller-owned motion values retain their existing behavior. This applies to cards, page
  entrances, create panels, dialogs and the other existing motion consumers.
- **Branch composer conventions** (`edit-todo-modal/branch-feed.tsx`): **Enter** sends/adds in every
  mode — plain message, subtask, and description; **Shift+Enter** inserts a newline. The same
  Enter-saves / Shift+Enter-newline convention applies to editing a message and to the Author's
  Note (description) editor. Switching the compose mode from the "+" menu (to subtask/description
  and back) **keeps the typed draft** instead of clearing it, so a message can be promoted into a
  description or subtask without retyping. Double-clicking a subtask title edits it **in place** —
  the view `<span>` and edit `<textarea>` share an identical box model, so the field fades in with
  no layout jump.
- Active todo page loads active tasks in pages of 200.
- Completed preview uses page size 20.
- Tasks and its completed preview report initial read failures independently. A failed
  refresh keeps the last successful rows and counts for the same viewer and offers
  Retry. An obsolete read cannot restore a deleted task, and revealing a hidden task
  preserves a more recent priority change.
- **Completed archive — search by completion date** (`frontend/src/app/(app)/tasks/completed/page.tsx`,
  `components/todos/date-filter-popover.tsx`): the completion-date filter is embedded **inside the
  QuickFilter plate** via its `dateControl` slot (`DateFilterPopover`) rather than sitting as a
  separate block. A compact trigger (same height as the plate's other controls, so the plate never
  grows) opens the calendar as a **floating popover** in a fixed portal, so opening it never reflows
  the page or stretches the plate. It opens above the field when there is insufficient room below,
  stays within the viewport gutters, and scrolls internally if the viewport cannot fit the calendar.
  The popover unfolds out of the trigger's edge with the shared dropdown motion, closes on outside-click / `Escape`, and honors
  `prefers-reduced-motion`. It reuses the same two-click `DateCalendar` (headless, quick-picks hidden)
  as the estimated-completion date, so a first click picks a single day and a second click turns it
  into a range. **The popover stays open after the first pick** so the day can be extended into a
  range; it closes only when the range completes (the second pick) or the user dismisses it
  (outside-click / `Escape`). The filter plate stays mounted during loading and even when categories
  arrive late, empty, or fail: removing that row used to move the cards up, and unmounting it during
  a date refetch destroyed the calendar's two-click selection. The selected day(s) are sent to the API
  as an inclusive
  `completedFrom`/`completedTo` window (local day edges → UTC instants), and the server filters on
  `CompletedAt` — so the search spans the **whole archive**, not just the current page. Picking a
  window resets paging to page 1; an empty result shows a dedicated "nothing finished in this period"
  state with a one-click clear. The control is shown whenever there is something to search or a window
  is already applied. The day(s) →
  inclusive `completedFrom`/`completedTo` translation is the pure, unit-tested `buildCompletionWindow`
  (`utils/completion-window.ts`). It is keyboard-accessible: the trigger carries `aria-expanded` +
  `aria-haspopup="dialog"` + `aria-controls`, the popover is a labelled `role="dialog"`, and both the
  trigger and clear controls show `focus-visible` rings.
- **Completed archive loading:** skeletons are used for the first response or an account change.
  Subsequent requests retain the current card nodes with `aria-busy` while replacing results;
  aborted or superseded requests cannot overwrite newer data, including after author enrichment.
  Categories load separately from date/page changes. A failed refresh of the same criteria keeps
  the current results and reports a toast; failure to load a different page/date window shows the
  existing retry panel so old results are never presented as the new selection.
- **Completed-card title** (`TodoCard`): a resting completed task title renders at `text-base md:text-lg`
  (up from `text-sm`) so it stays readable in the otherwise-sparse completed card. The size is shared
  with the reopening state so it never jumps during the reopen transition, and stays just below the
  active-task title (`text-lg md:text-xl`) to keep completed tasks visually de-emphasised.
- **Completed-card title strike animation** (`TodoCard`): a resting completed task shows its title
  struck through; on card hover the strike **wipes away left→right** while the title brightens to
  fully readable, and leaving the card draws it back the same way. The line is painted as a gradient
  on the text with `box-decoration-break: clone` (so it follows wrapped lines) and animated by
  shrinking its `background-size` width — smoother than fading `text-decoration-color`. Honors
  `prefers-reduced-motion` (the transition is dropped).
- Sorting groups active tasks into urgent, priority, shared and regular bands in `frontend/src/utils/sort-tasks.ts`; each band places open tasks before hidden ones, then applies working state and the smart date/priority order, with newer tasks first when those keys tie.
- Category filter state is stored in local storage by `frontend/src/utils/category-filter.ts`, scoped per user under the key `todos-cat-filter:<userId>`. Each account's filter survives a hard refresh (including Ctrl+F5), and switching accounts never leaks one user's filter onto another. The `/tasks` and `/tasks/completed` pages re-read the filter whenever the active user changes; an unknown/logged-out user resolves to an empty filter.
- Keyboard shortcuts confirmed in `frontend/src/app/(app)/tasks/page.tsx`: `F` toggles the category filter when focus is not inside a form control and the create panel is closed (while it is open, printable keys go to its title), and `C` opens the New task panel and requests its title through `titleRequest`.
- Dashboard also keeps the `C` create-panel shortcut. The collapsed panel header shows "New task" as its title and a `press C to open` `<kbd>` hint in the subtitle so the shortcut is self-documenting without a separate dismissible banner.
- **The dashboard** (`frontend/src/app/(app)/dashboard/page.tsx`) opens on one overview card: "You have N open tasks." (the number rolls), counts of overdue, due-today and shared tasks on the current page, and a summary of the last seven local calendar days. The three counts open the full Tasks list. The completion total comes from the server. Daily bars require a complete set of dated rows, with at most two reads of 100 rows each. Larger or incomplete samples show the total with an explanation. A failed initial read offers a retry. The card used to be a gradient with two blurred orbs, a pill eyebrow, a hover shadow on the whole card and a second glass card nested inside for the ring, each piece arriving on its own delay. Below it, "Active tasks" with its count, the create panel at full column width (it used to sit alone in a third-wide sidebar beside three squeezed columns of cards), the cards in three columns, and the shared `Pagination`. The empty state is a `StatusPanel` ("Nothing open right now"); the first-run state keeps its four steps. When the open tasks cannot be read, an alert `StatusPanel` ("Couldn't load your tasks", with the reason) offers **Try again**, and any page that then loads replaces it — until 2026-10-27 the panel stayed until the page was reloaded, because nothing cleared the error once it was set.
- Pressing `Escape` inside the create task panel returns it to the collapsed create action with a calm layout fade instead of leaving an empty white panel or adding bounce.
- `frontend/src/components/todos/todo-card.tsx` runs a short local completion/reopen animation before calling the page-level status update, so list refreshes happen after the card has visually acknowledged the action.
- Hidden/collapsed task cards blur the category pill until hover/focus, keeping category filtering visible without exposing it at rest.
- The card's frame says who a task concerns: `alert` red when it is urgent, due today or overdue (it outranks everything); graphite (`accent`) when it is shared with named friends or with all of them; the plain line for a private task. Work in progress is never the frame — it is the check (in the category's colour) and the workers chip. Hover deepens a neutral shadow. The keyboard cursor uses an outer outline and multi-selection uses an inset mark so both remain visible on a shared or urgent task.
- **Create task panel (redesigned)** (`frontend/src/components/todos/create-todo-panel.tsx`): the title
  and details are naked oversized inputs behind a single left rule ("What needs to be done?" /
  "Add details — optional."). Opening the panel focuses nothing (owner's ruling, 2026-10-05): focus
  stays on the header that opened it, and the field lights up only when the user clicks it or starts
  typing — the first printable key pressed from "nowhere" (the page, the header, a non-text control in
  the panel, the button that opened it; never with Ctrl/Cmd/Alt, never Space, never while a selector
  popover is open) moves focus into the title and lands there. The left rule is the focus indicator:
  an ink rule draws itself over its grey track top-down while either field has focus (`field-rule`
  in `globals.css`), and no outline boxes the fields. On `/tasks` the `F` filter shortcut stands down
  while the panel is open, so a title can start with F. Collapsed, the form is `inert` as well as
  `aria-hidden`, so Tab never walks through its invisible fields; closing it with focus inside (Escape
  in the title, Cancel) hands focus back to the header. `⌘/Ctrl+Enter` creates the task once per
  press: the repeats of held keys are ignored, and a second press while the first create is still on
  its way does nothing (a failed create can be retried). Then comes a row of four compact
  **selector plates** — Priority,
  Due date, Category, Share — each opening an anchored popover (the shared `PriorityPopover`,
  `DatePopover` with its Today/Tomorrow/+3/Next-week quick-picks, `CategoryPopover`, and the
  audience map's `VisibilityPopover` without chips — see "The audience map"). Every one opens
  **centred under its own plate** (`align="center"`,
  `transform-origin` at the plate's centre, clamped 8px inside the viewport) on `/tasks`, on the
  dashboard and on a phone; they used to hang off the plate's left edge — Share off its right —
  and sit visibly to one side of the control that opened them. The plate row auto-fits: 4-up at full column width on both `/tasks` and
  the dashboard, stacking on phones. When a date or category is selected, its plate shows an
  inline ✕ clear button in place of the dropdown arrow; the arrow is absent, and clearing restores
  it without resizing the plate or opening the picker. The clear button is separate from the
  trigger, keyboard-accessible, and uses `.touch-target` for a 44×44 hit area. The footer
  shows a `⌘/Ctrl` + `↵` "to create" hint and a black `→ Create task` action that stays disabled
  until a title exists. Character-limited fields keep `current/max` counters (red from 80% of the
  limit). Share semantics are unchanged: all-friends visibility (public) and direct friend selection
  are mutually exclusive, direct selection stops at 12 friends, and the panel exposes no tags field. `CategoryPopover` now accepts an
  optional `onDeleteCategory`, so categories can still be deleted from the create panel's picker — a
  × on a tile's corner (the edit modal does not pass it and is unchanged); category creation happens immediately inside the
  popover (first swatch, no icon; see Categories § The compact new-category form) instead of being deferred to task submit. `Escape`
  closes an open selector popover first and collapses the panel only on the next press. All four
  selector popovers render in a body portal (see "Popover positioning modes"), so the panel stays
  `overflow-hidden` through the whole collapse animation without trapping them and **without ever
  growing the page** — even the tall inline "create category" form flips/caps inside the viewport
  instead of stretching the document and snapping back on close.
- **/tasks control deck**: the page header (`PageHeader`: a `Workspace` eyebrow over `Tasks`, with
  `N active` / `N done` count pills whose numbers roll on change). Under it, two control plates that
  share one surface, one 80px row and one ink disc (`components/todos/plate.ts`): the create panel's
  collapsed header ("New task" / "Date, category, audience") and the quick filter ("Quick filter" /
  "Filter tasks by category." / an `F` hint / "Choose categories"; the category picker it opens,
  `components/todos/category-filter-modal.tsx`, is an `Overlay` — scrim, focus trap, Escape, scroll
  lock and the controlled centred spring/fade from there. Initial values are set before paint,
  keeping the dark "Show All Tasks" row steady through opening and closing). Both are always on screen, the
  create panel above the filter; the panel's header is the "new task" affordance and expands in place.
  On phones the archive stacks the date and category buttons below the heading. It reserves a row
  for the date control during the first read. Category names wrap inside the picker, with a separate
  space for the check mark. The category buttons expose their pressed state. While either plate's code or
  data loads, a placeholder built from the same class strings (`plate-placeholder.tsx`) holds its exact
  place, so the grid below never drops when it arrives — the dashboard used to render nothing there and
  move its cards down 105px.
- **Measured, the signed-in app** (`live-scan.mjs --set private --mock`, production build, five passes,
  46 route × viewport cells over `/dashboard`, `/tasks`, `/tasks/completed`, `/categories`, `/profile` and
  `/branch/{id}`): worst CLS 0.0012 (`/dashboard`), worst median LCP 940 ms (`/dashboard`, which renders
  the most data), contrast failures 0, unnamed controls 0, horizontal scroll 0, and targets under 44×44
  only in the branch calendar at 360px (the exception documented in design-system § 10). Rescanned on
  2026-09-30 with the droplet bar and the scanner reading vitals before its full-page screenshot (three
  passes): worst CLS 0.0002, worst median LCP 916 ms (`/dashboard` at 1440px), `/profile` at 360px 284 ms,
  the same zeros, and the same single calendar exception. The archive's
  filter plate holds its place until the categories answer; it used to drop in above an already-painted
  grid when the tasks came back first (0.034 at 1024px in one run of three).
- **Task grids resolve their column count before the first paint** (`MasonryColumns` uses a layout
  effect, and every task list shares `TASK_GRID_COLUMNS`/`TASK_GRID_BREAKPOINTS` from `lib/task-grid.ts`:
  three columns from `lg`, two from `sm`, one on a phone). The count used to settle a frame after the
  grid painted, so at 768px three columns became two under the reader. Measured on the production
  build, `/dashboard`, `/tasks`, `/tasks/completed` and `/categories` at every viewport now shift by at
  most 0.0012 (the invariant is 0.0014); before, `/dashboard` reached 0.038 at 1280px and `/tasks`
  0.023 at 768px.
- **The task grid deals in the list's order and glides** (`MasonryColumns`,
  `components/ui/masonry-columns.tsx`). Every card is a child of one box, placed on it by a transform: a
  column is a place, not a parent. Each change of the list or of the column count re-deals from scratch
  on the cards' measured heights (`dealColumns`: in list order, each card to the shortest column, the
  leftmost of those within a row of it — `ROW_PX`, 24px), so the grid reads left to right and top to
  bottom in the sort order, its columns are as even as that order allows, and no column is ever empty
  while one to its right has cards. Columns whose bottoms differ by less than a row are one row to the
  eye, and the leftmost of them takes the next card: with a half-pixel tie a right column 4px shorter took
  it and the card after went left, 4px lower, so that row read the later task first. A card now starts
  higher than the one before it only beside it, to its right, by less than a row; the columns end at most
  a row less even.
  The grid used to keep each card in the column it was first dealt to (a card changing column remounted
  under the old column parents); after a quick filter change that left a full column, an empty one and a
  full one, and a new task at the top of the list landed wherever there was room. Every move now glides on
  `SPRING_LAYOUT` from the speed the card already has, so filters toggled in quick succession bend one
  path; a leaving card fades where it stands and one that comes back mid-fade turns round. A card that
  changes height (opened from hidden, content arriving) pushes the cards below it in step, frame by frame,
  and the grid re-deals around it 180ms after it holds still. The DOM is the list, so Tab and screen
  readers meet the cards in sort order. The first paint — the server's included — is a plain CSS grid; the
  cards are measured and placed before the first client paint. Inside the dashboard's `HeightGlide` the
  grid leaves its height to it (`glideHeight={false}`). Measured on the production build with a mocked API
  (2026-10-19, 1440px): nine category toggles 70ms apart left every settled state in order with no empty
  column or overlap, and no card ever skipped a frame of its path (fastest 9px/ms — the spring's peak on a
  cross-grid trip — at 17ms frames); 900px and 390px re-deal into two and one column.
- On the dashboard, the create panel opens with a softened layout transition and staged field reveal. Its primary plus icon becomes a rotated close action while the panel is open, so the same control pattern can open and close the draft surface.
- **Notices** (`frontend/src/store/toast.ts`, `frontend/src/components/ui/toast.tsx`): Local titles use sentence case, at most 40 characters and no trailing full stop or exclamation mark; errors say "Couldn't …", with the detailed reason in the description. Single-task deletion says "Task deleted". Server-supplied titles keep their producer wording. The ink surface uses 28px corners, a soft border and top highlight, with rounded action/dismiss controls; the positioning list is presentational and each notice retains its status/alert announcement. Every on-screen notice — a success, an error, a deletion that can still be undone — is one ink capsule in a shared stack. In a conversation the stack sits near the header so the composer stays clear. Elsewhere it sits at the bottom centre above docked controls. Moving the mouse over the stack or focusing a control with the keyboard (`:focus-visible`) fans out the notices and pauses every clock. A notice sliding under a stationary cursor keeps its timer. Clicking Undo or ✕ can also focus a button. That focus does not hold the timer after the pointer leaves. Closing a notice that holds the focus hands it to the next notice's ✕, or out of the stack when none is left, and the stack re-reads where focus and pointer are after every change: React runs no blur handler while it commits a removal, so a notice closed from its own button used to leave the stack "focused" and every later notice stayed until closed by hand; repeats are counted (`×2`) rather than stacked; notices can be flicked away, closed, or dismissed with Escape. Undo is one of them: its ring drains with the five-second window, which holds while the stack is being read; closing it — the ✕, Escape or a flick — accepts the deletion and sends it at once. Durations: success 4s, info 5s, warning 6s, error 7s (+1.5s with a description).
- **Task card controls** (`frontend/src/components/todos/todo-card.tsx`): the complete / take-it circle remains in a 32px rail on the card's vertical centre (error ≤0.5 CSS px). The eye always sits directly below it on the same x centre, 23px from the left border and 22px from the bottom. An active rail reserves 106px, making a sparse open card 148px tall with its existing padding and border (it was 118px / 160px, which left a one-line card 54px of empty rail; October 2026); taller cards retain their natural content height. The circle's 44px hit area ends 22px under its centre and the eye's 44px hit area is moved 6px down into the card's bottom padding (`after:` translate), so the two meet without overlapping at the floor and stay apart above it, and the visible circle keeps its 1.06 hover spring and tap animation. Completed cards have no eye or added minimum. Hiding or showing still glides the real height on the existing layout spring while its two shapes cross-fade. The layout algorithm `getTaskWeight`, the skeleton, height-transition hook and other card styling are unchanged by this alignment fix.
- **Error pages** (`frontend/src/components/errors/`): an unknown address (`app/not-found.tsx`), a crash outside the signed-in pages (`app/error.tsx`, `app/global-error.tsx`), a crash inside one (each `(app)` segment's `error.tsx`, now including the archive and a branch), a lost connection, and a task that is gone or not shared (`/branch/[id]`) each get a scene in the product's style: an illustration drawn in the completion circle's ink (the 404's zero is the circle — tick it to go home), what happened with the evidence (the address, a copyable reference), and the ways out as a small pile of task cards that can be ticked, picked up and tossed back. The page retries 650 ms after a connection returns. Going offline again cancels the timer, and selecting Retry takes precedence over it. If the browser denies clipboard access, the reference stays selectable and the page explains how to copy it. The raw error message is never shown.
- **The app bar is a droplet** (`frontend/src/components/layout/navbar.tsx` on `DropletFrame` from `frontend/src/components/layout/droplet.tsx`, rendered once by `AppShell` from `frontend/src/app/(app)/layout.tsx`): a capsule floating over the top of the page, shared by all five signed-in routes. The router keeps that layout mounted across them, so moving between Dashboard, Tasks and Categories leaves the droplet still and flows its ink drop (`layoutId`) to the new tab; a lighter drop follows the pointer across the tabs; only the page below fades (`app/(app)/template.tsx`, opacity only). It breathes with the scroll (`lib/droplet.ts`): scrolling down past 96px it condenses on a desktop to the mark, the current tab and the buttons, and slides away on a phone; scrolling up, the top of the page, pointing at it, focus inside it or an open menu make it whole. Whole is the resting state, and the tabs are always there when it is whole — the droplet it replaced showed them only on hover, so keyboard and touch users never saw them. Search opens the ⌘K palette through `OPEN_PALETTE_EVENT`; the account menu (Profile, Sign out) closes on Escape and returns focus to the avatar; below `sm` the destinations and account actions drip out of the droplet as a menu, the page dimmed and blurred behind it by a backdrop that is a sibling of the capsule. Every control is a real 44px box. The glass is its own layer, so `backdrop-filter` never becomes the menus' containing block. The page keeps the droplet's room with `--bar-clearance`, so the first line of every page starts where it did under the old in-flow bar. Under reduced motion it never condenses or hides.
- The bar no longer creates tasks. It carried a second capture field whose placeholder promised natural-language dates ("tomorrow at 5pm #work") that nothing parsed; creating a task lives on the pages that list tasks (the New task panel) and in the palette's "New task", which goes to `/tasks` and opens that panel from any screen.
- The bar renders before the session restore finishes (only the avatar's initials arrive later), and `AuthGuard` wraps the page content beneath it, so the first paint of a signed-in route is the product's frame rather than a blank screen. `<main id="main">` on every signed-in route is the target of the root layout's "Skip to content" link, which had no target on any of them.
- Task list updates feel instant because mutation-triggered refetches run in "silent" mode (`fetchActiveTodos`/`fetchTodos` accept `{ silent }`): creating a task inserts it from the POST response right away, and create/reopen refreshes no longer flash the skeleton grid over existing cards. The first full page load still shows skeletons; only background reconciliation is silent.
- **Dashboard pages** (`frontend/src/app/(app)/dashboard/page.tsx`): changing page keeps the cards on screen until the next page has arrived — dimmed only if it is slow to come (150ms), with presses held off meanwhile — then deals the new ones in, a beat apart, while the grid glides to their height (`HeightGlide`), so the pager under it rides along. The view glides up to where "Active tasks" starts (never down to it) on the same hold that stops the page clamping while the grid changes height (`lib/scroll-hold.ts`); it used to scroll to the very top while a skeleton of a different height swapped in and out, and the pager jumped 329–632px. The last page asked for is the one shown however the answers race, and a page that cannot be loaded puts the pager back on the page still shown with "Couldn't load that page".
- **Task cards change height as one motion** (`frontend/src/hooks/use-height-transition.ts`, `frontend/src/lib/scroll-hold.ts`): any change of what a card holds glides its height on `SPRING_LAYOUT` — folding, opening, and content that arrives later — and a change mid-glide turns it from where it is, at the speed it has. Hiding a card while scrolled down holds the page still: the view moves only as far as the shorter page or the folded row require, on one critically damped glide, instead of being dragged up by scroll anchoring (62px in a frame on a desktop, 255px on a phone). The toggle that takes focus after a hide or an opening takes it without scrolling; for the keyboard the glide brings it into view. Design system § 9.14.
- **Opening a task** (`frontend/src/components/todos/edit-todo-modal/modal.tsx`, `lazy.tsx`, `frontend/src/hooks/use-warm-editor.ts`): the dialog grows out of the card on the compositor (one `transform`, a Web Animation) rather than on the main thread that is mounting it, and its code is fetched once the screen is idle or at the first press, from the same import the dialog renders. A warmed editor renders on the first press, without the 300ms React holds a lazy component back for. Design system § 9.3.
- **Dropdowns open and close without a blink** (`frontend/src/app/globals.css` `.dropdown-surface`, `frontend/src/hooks/use-exit-presence.ts`): every dropdown — the create panel's Priority / Due date / Category / Share pickers, the task editor's pickers and its composer's attach menu, the archive's date filter, notifications, the account menu, the phone menu and the Radix menus — enters and leaves with one CSS motion. The sheet unfolds out of the control that opened it (from 8px towards it, `scale(0.97, 0.9)` from the trigger's edge), its content settles in a beat behind it, and the rows of its list pour out one after another; it folds back the way it came, faster than it arrived, and the whole entrance ends inside 320ms. They used to animate with framer-motion, and each ended with a blink about half a second after opening: the spring overshot and settled in two waves, and framer's hand-off from the Web Animations API left the surface at its starting opacity for a frame (and, on close, back at full opacity for a frame before it unmounted). CSS has no hand-off, and `will-change` keeps each surface on one layer from its first frame to its last, so nothing changes on screen when the motion stops.
- **Dropdowns close when their field leaves view** (`frontend/src/hooks/use-dismiss-hidden-anchor.ts`): an open menu folds away through its normal exit when its field is fully outside the viewport or clipped by a nested scroll container. A partly visible field and scrolling within the menu leave it open. Portalled menus retain their last visible position during the fold; Radix menus do not return focus to the hidden field and scroll the page back to it.
- **Opening a task leaves the page where it was** (`frontend/src/hooks/use-scroll-lock.ts`): every dialog locks page scroll on `<html>`, the element that actually scrolls, and `scrollbar-gutter: stable` keeps the scrollbar's lane reserved under the lock, so nothing behind the blurred backdrop moves when a task — or any other dialog — opens or closes. The lock used to pad `<body>` by the scrollbar's width on top of that reserved lane, which slid the whole page 5px to the left while the dialog was open and back when it closed; and its `overflow: hidden` on `<body>` never stopped a wheel over the backdrop from scrolling the page.
- In the Task Branch edit modal, the title heading and its inline edit field share the exact same box model (padding, negative margin, border radius and font metrics), so clicking the title to rename it never shifts the heading sideways or changes its size — it simply fades from the hover background into an editable field.
- The Task Branch edit modal (`frontend/src/components/todos/edit-todo-modal`) is **quick-save** with no Save/Cancel buttons: editing the title, priority, due date, category, or visibility/sharing autosaves via the debounced `useAutosave` hook. Owners persist the full task payload; a shared viewer who can manage their own category autosaves only their private category preference. The description ("Author's Note" in the branch) keeps its own explicit editor and is intentionally excluded from the autosave equality check so it is never written twice. There is **no footer panel** — no autosave-status indicator and no `Done` button; the modal closes via the header **✕**, the backdrop, or `Escape`, and a pending edit is flushed on close/unmount. Save failures are toasted once; the autosave retries on the next edit.
- When the owner removes a category during task edit, the editor sends the all-zero GUID — the update endpoint's explicit clear (`docs/API.md`); a plain `null` means "unchanged" there and once left the old category on the server while the screen showed none. The editor's own baseline (`todoToOwnerPayload`) writes "no category" the same way, so opening an uncategorised task saves nothing. `applyCategoryPatch` (`frontend/src/utils/todo-utils.ts`) still zeroes all four category fields (`categoryId`, `categoryName`, `categoryColor`, `categoryIcon`) in local state for either clear value. Clearing the Author's Note sends an empty description for the same reason; the sandbox's demo adapter reads both the same way.
- Todo, dashboard, and completed-task pages enrich author names for public friend tasks as well as direct shared tasks.

## Task Workers ("In Progress")

### Purpose

Allow friends to claim participation slots on public or shared tasks. The task owner sets an optional `RequiredWorkers` capacity. Workers join voluntarily and can leave at any time.

### Implementation

- `Services/TodoApi/Planora.Todo.Domain/Entities/TodoItem.cs` — `AddWorker`, `RemoveWorker`, `SetRequiredWorkers`, `CleanupWorkersOnAccessChange`
- `Services/TodoApi/Planora.Todo.Domain/Entities/TodoItemWorker.cs`
- `Services/TodoApi/Planora.Todo.Domain/Events/TodoWorkerJoinedDomainEvent.cs`
- `Services/TodoApi/Planora.Todo.Domain/Events/TodoWorkerLeftDomainEvent.cs`
- `Services/TodoApi/Planora.Todo.Domain/Events/TodoWorkerRemovedDomainEvent.cs`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos/Commands/JoinTodo/`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos/Commands/LeaveTodo/`
- `frontend/src/components/todos/worker-join-button.tsx`

### Key Rules

| Rule | Detail |
|---|---|
| Top-level owner membership | Owner has no worker row on a top-level task; `/join` returns success with `isWorking: true` without a write. Subtask owners opt in/out through real worker rows. |
| `RequiredWorkers` semantics | Total headcount including owner; `null` means unlimited; `1` means owner-only (always full) |
| Capacity check | `IsCapacityFull` when `RequiredWorkers.HasValue && Workers.Count >= RequiredWorkers - 1` |
| Capacity reduction | Remove the latest joins first. New join timestamps advance by at least one stored microsecond within the task. For older rows with identical timestamps, the higher user ID is removed first because their original order is unavailable. |
| Join guards | Requires authentication and the same live-friend/stored-audience access as reads. Public snapshot rows do not bypass the friendship gate. Non-owner public audience IDs are redacted; capacity and duplicate membership are checked. |
| Leave guard | A top-level owner cannot leave; a subtask owner can. Missing membership throws `EntityNotFoundException`; removing one's existing membership does not require a fresh friendship check. |
| Auto-removal on completion | When a viewer marks a shared/public task done for themselves, their worker row is removed in the same save — on the viewer-preference path the UI uses (`SetViewerPreferenceCommandHandler`, which loads the task tracked when completing) and on the `PUT /{id}` status path (`UpdateTodoCommandHandler`); both are no-ops when the viewer is not a worker. Until October 2026 only the status path did it, so a friend who completed a task from the UI stayed listed as working on it; `TodoCompletedViewerReleasePolicy` removes those rows on its next pass. Reopening does not re-add the worker. Owner completion does not trigger removal because owners are never stored as workers. |
| Active worker task count | `ITodoRepository.GetActiveWorkerTaskCountAsync(userId)` returns the number of non-deleted, non-done tasks the user is currently working on. Called in `JoinTodoCommandHandler` and `LeaveTodoCommandHandler` after `SaveChangesAsync`; the result is stored in a local variable and logged at `Information` level — not returned to the client. |
| Eviction on access change | Direct and frozen All friends tasks keep only workers in the stored audience or the owner. Legacy snapshots retain workers until freeze. Making a task private runs the same cleanup. The removal consumer revokes both the share and the worker row for the ended friendship and preserves the owner's planned capacity. A copy of a directly shared task caps capacity at the revalidated audience plus the owner, or clears it if no recipients qualify. |
| EF Core persistence | Join/Leave handlers use `GetByIdWithIncludesTrackedAsync` (tracked query, no `AsNoTracking`). Change tracking correctly marks new workers as `Added` → `INSERT` and removed workers as orphaned `Deleted` → `DELETE` via `OnDelete(Cascade)`. No explicit `DbSet.Update()` call needed or made. |
| Worker fields in DTO | `workerCount`, `workerUserIds`, `requiredWorkers`, `isWorking` patched on every GET/mutation response |

### Frontend Behavior

- Worker count badge (`X/Y`) shows the current active workers (including owner's InProgress slot) over the total `requiredWorkers` capacity.
- `WorkerJoinButton` renders nothing for the owner; shows "Join" (graphite) for eligible friends; shows disabled "Full" with a lock icon when at capacity; shows "Leave" (outlined) when already working.
- `onJoin` / `onLeave` callbacks on `TodoCard` optimistically update `isWorking` and `workerCount` in local state.

## Task Comments (Collaboration Service)

A verified **Dot ✓ (name)** comment records a message sent through the
[official MCP integration](https://github.com/4Keyy/Planora-MCP).
The name identifies the account that requested the action. Its existing
permissions govern which threads Dot can use. The requester can delete a post.
Editing it requires the same account, a new signed request and the current revision.

### Purpose

Provide a persistent discussion timeline on public and shared tasks: user comments, the
pinned "Author's Note" (the task's description), and auto-generated system comments for lifecycle
events. The timeline is owned by the dedicated **Collaboration** service, decoupled from the Todo
aggregate. The Author's Note is **not** stored as a comment — the description is a single source of
truth on the task (Todo) and is synthesised into the timeline on read, so it shows instantly, always
matches the task card, and exists for tasks created before this service.

### Architecture

The Collaboration service owns the comment data (`planora_collaboration.collaboration.comments`) and
never reads the Todo database. Two integration boundaries keep it consistent (INV-OWN-1):

- **Authorisation + description (synchronous gRPC):** every read/write calls
  `TodoService.CheckTaskCommentAccess`, which returns `exists`, `hasAccess` (owner / shared / public +
  friendship), `ownerId`, `participantIds`, and the live task `description` + `taskCreatedAt` (used to
  synthesise the Author's Note). Collaboration applies no sharing rules of its own and stores no copy
  of the description.
- **System comments (asynchronous, Outbox→Inbox):** Todo publishes lifecycle events;
  Collaboration materializes the corresponding system comments. Its optional bus inbox
  records a hash of event id and handler type **after** handler execution. Inbox errors,
  concurrent deliveries or a crash between the comment save and receipt can repeat a
  comment; this is not guaranteed idempotent consumption. See
  [transaction boundaries](architecture.md#outbox-delivery-semantics).
- **Signaled dispatch:** Todo's `OutboxNotifyInterceptor` pulses an in-process
  `OutboxSignal` after a save inserts an outbox row, avoiding the next idle poll when
  the processor is available. The five-second polling path remains. This reduces
  avoidable idle delay but is not a measured end-to-end subsecond delivery SLA.
- **Author identity (synchronous gRPC):** comment author name + avatar are resolved live via
  `AuthService.GetUserProfilesBatch` (60 s cache), never stored — a profile rename reflects everywhere.

### Implementation

- `Services/CollaborationApi/Planora.Collaboration.Domain/Entities/Comment.cs`
- `Services/CollaborationApi/Planora.Collaboration.Domain/Repositories/ICommentRepository.cs`
- `Services/CollaborationApi/Planora.Collaboration.Application/Features/Comments/Commands/{AddComment,UpdateComment,DeleteComment}/` (handler + FluentValidation validator)
- `Services/CollaborationApi/Planora.Collaboration.Application/Features/Comments/Queries/GetComments/`
- `Services/CollaborationApi/Planora.Collaboration.Application/Features/IntegrationEvents/` (Inbox consumers)
- `Services/CollaborationApi/Planora.Collaboration.Infrastructure/Grpc/{TaskAccessGrpcClient,UserGrpcService,CachingUserService}.cs`
- `Services/TodoApi/Planora.Todo.Api/Grpc/TodoGrpcService.cs` — `CheckTaskCommentAccess`
- `frontend/src/components/todos/edit-todo-modal/branch-feed.tsx`, `comment-formatting.tsx` and `comment-markdown.tsx`

### Formatting a branch message

The branch composer supports **bold**, *italic*, code and links through its formatting
controls. Press the same bold, italic or code control again to remove that formatting
from the selection. Preview uses the same renderer as the posted message. Escape
closes Preview and returns to the selection. Changing the link destination closes
its inspector and clears the previous copy status. Users can also type
headings, lists, read-only checkboxes, tables, quotes, strikethrough and fenced code.
The client loads the parser when needed. Legacy comments and system messages stay plain.
Source indentation and hard breaks survive edits. A conflicting save requires a refresh.

HTTP(S) and `www.` links display the destination host. Long paths, queries and fragments
are abbreviated visually. Equal labels for different destinations are numbered.
Readers can inspect and copy the full URL. Embedded HTML, active images, arbitrary
URL schemes and executable checkboxes are outside this Markdown version.

### Key Rules

| Rule | Detail |
|---|---|
| Read access | any user the Todo access check returns `hasAccess` for (owner, or friend with public/shared visibility) |
| Write access | same `hasAccess` rule; the access decision is owned by Todo, not duplicated here |
| Content limits | comment max 2000 chars; cannot be empty (FluentValidation + domain). The description (Author's Note, max 2000) is validated by Todo, not here |
| Author identity | resolved live via `GetUserProfilesBatch` (name + avatar); the stored `AuthorName` is only a fallback when Auth is unreachable |
| Edit rules | comment author edits their own comment (enforced in `Comment.UpdateContent`); the description is edited on the task (`PUT /todos/...`), owner only |
| Optimistic concurrency | Tracked comment writes check PostgreSQL `xmin`, `Revision` and `IsDeleted`. Markdown edits require the current revision. A stale write returns 409. |
| Delete rules | comment author OR task owner; soft delete; plain system comments cannot be deleted |
| `IsEdited` | true when `UpdatedAt > CreatedAt + 5 seconds` for a user comment; system comments and the synthesised Author's Note never report edited |
| Cascade delete | task delete emits `TaskDeletedIntegrationEvent`; the consumer soft-deletes the timeline |
| User delete | `UserDeletedIntegrationEvent` soft-deletes all comments authored by that user |
| Notifications | adding a comment enqueues a `NotificationEvent` per other participant (Outbox → Realtime/SignalR) |
| Pagination | `GET /comments/{taskId}` accepts `pageNumber` (default 1) and `pageSize` (default 50); oldest-first |

### System Comments

System comments are materialised by the Collaboration consumers from Todo task-lifecycle
integration events. They are never authored by a user — `AuthorId = Guid.Empty`, `AuthorName = ""`,
`isOwn = false`, `isSystemComment = true`. The Author's Note is **not** a stored comment: it is
synthesised on read (`isGenesisComment = true`, `id` = task id, author = task owner) from the live
task description, so it is never materialised by these consumers.

| Todo trigger | Integration event | System comment text | Collaboration consumer |
|---|---|---|---|
| Task created | `TaskCreatedIntegrationEvent` | `"{name} created the task"` | `TaskCreatedEventConsumer` |
| Owner → InProgress | `TaskActivityIntegrationEvent (StartedWorking)` | `"{name} started working on the task"` | `TaskActivityEventConsumer` |
| Owner → Todo (from InProgress) | `TaskActivityIntegrationEvent (Left)` | `"{name} left the task"` | `TaskActivityEventConsumer` |
| Worker joined | `TaskWorkerJoined`→`TaskActivity (StartedWorking)` | `"{name} started working on the task"` | `TaskActivityEventConsumer` |
| Worker left | `TaskActivityIntegrationEvent (Left)` | `"{name} left the task"` | `TaskActivityEventConsumer` |
| Task completed | `TaskActivityIntegrationEvent (Completed)` | `"{name} completed the task"` | `TaskActivityEventConsumer` |

`{name}` is captured in the event by Todo (from `ICurrentUserContext.Name` → `Email` → `UserId`),
so Collaboration needs no extra lookup to render the sentence. Successful inbox records
suppress subsequent replay, but effects and inbox recording are separate saves; failed
inbox operations/concurrent deliveries can duplicate system comments. See
[delivery semantics](architecture.md#outbox-delivery-semantics).

### Frontend Behavior

- `BranchFeed` renders inside the fixed-size branch/edit modal (`edit-todo-modal/branch-feed.tsx`).
- On opening a task, the client requests the first page of comments (oldest first) and the subtask list once each. A failed first read offers Retry and keeps any draft or locally posted messages. A later page failure leaves the same page available for retry.
- A change to the open task’s refresh counter starts catch-up reads after 0.5, 1.5 and 3.5 seconds. Opening a task with an existing counter does not start these retries. Switching tasks cancels the previous timers.
- `isOwn` controls edit/delete button visibility; `isEdited` renders "(edited)" label.
- Ctrl+Enter submits the draft; Escape cancels description mode.
- Soft-deleted comments are removed from local state immediately without a full refetch.
- System comments (`isSystemComment: true`) render on the activity rail with a calm, monochrome badge — a circular grey marker centred on the rail line carrying a simple icon that hints at the event (created = Plus, started working = Play, left = LogOut, completed = Check, other = Circle) — followed by the sentence; no edit/delete. The rail itself is a single continuous gradient line that spans the whole timeline (it lives in a content-height wrapper, so it never breaks when the feed grows and scrolls); user-message avatars are centred on the same line.
- Long unbroken text wraps: message, Author's Note, and system-event text use `overflow-wrap: anywhere` / `word-break: break-word`, so a very long word or URL with no spaces wraps onto the next line instead of forcing a horizontal scrollbar.
- Leaving work never closes the modal: stopping the in-progress status — via the header pill, the compose "+" menu, on either the active feed or the dashboard — keeps the branch modal open so the "left the task" event is read in place.
- **Opens at the newest message:** on first load (and after a take/leave/complete action) the rail pins to the bottom so the latest activity is in view; "load earlier" and description edits preserve position instead of jumping.
- **Live updates without re-opening:** the shared SignalR socket delivers `BranchChanged` and triggers a merge; a 9-second poll remains as a backstop, paused while editing. Post-action catch-up merges reconcile delayed system comments. The merge deduplicates by comment ID and only re-pins when the reader was already at the bottom; sub-second arrival is not a delivery guarantee.
- **Non-owner date popover:** a viewer who is not the task owner sees the priority/date/visibility tokens read-only. The date popover omits the Today/Tomorrow/+3 days/Next week quick-pick row entirely (not merely disabled) — only the read-only calendar remains.
- **Sticky Author's Note:** the pinned card lives at the top of the scrollable rail and scrolls away with content. Once it passes out of view the feed shows a condensed frosted-glass bar (author avatar + truncated first line + animated chevron) at the top of the feed area. Clicking the condensed bar smoothly scrolls back to the full card and fires a graphite attention pulse (`genesis_highlight` keyframe) so the note is easy to spot. The bar animates in/out with a spring (Framer Motion `AnimatePresence`).
- **Compose "+" menu actions:** the menu is visible to all participants (owner and collaborators). The "Description" attachment item is shown only to the task owner and is muted once a description exists (already added); the owner also gets a "Subtask" item (authored in the same compose field). **Once the task is completed the menu offers nothing** — description, subtask, and the take/complete actions are all hidden, so the "+" simply doesn't open on a done task. Two action items are otherwise shown to everyone:
  - **Take into work / Leave task** — mirrors the existing join/leave flow exactly (owner: `status → inProgress` / `status → todo`; viewer: `joinTodo` / `leaveTodo`). The button label and icon flip between "Take into work" (Zap, graphite) and "Leave task" (LogOut, red) depending on the current in-progress state. An optimistic `workOverride` state in the modal flips the pill in the header bar instantly before the parent refetch arrives. Leaving — via this menu **or** the header pill — keeps the modal open so the "left the task" event is read in place.
  - **Complete task / Reopen task** — mirrors the existing complete flow (owner: `status → done`; viewer: `completedByViewer → true`). Closes the modal on success. **Reopening is author-only**: a viewer can mark a shared task done for themselves but cannot return it to work — the completed-state menu shows them only **Duplicate** (see "Completed-task actions" above), and any reopen attempt surfaces the "Only the author can reopen this task" toast.

## Shared Todos And Hidden Viewer Preferences

### Purpose

Allow a viewer to hide a shared/public task without changing the owner's task. Hidden shared/public tasks must not leak owner content.

### Implementation

- `Services/TodoApi/Planora.Todo.Application/Features/Todos/TodoViewerStateResolver.cs`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos/HiddenTodoDtoFactory.cs`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos/Commands/SetTodoHidden`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos/Commands/SetViewerPreference`
- `Services/TodoApi/Planora.Todo.Domain/Entities/UserTodoViewPreference.cs`
- `frontend/src/app/todos/page.tsx`
- `frontend/e2e/auth-todos-sharing-hidden.api.spec.ts`
- `docs/DECISIONS/0004-viewer-specific-todo-visibility.md`

### Key Rules

| Viewer | Hidden behavior |
|---|---|
| Owner/private task | uses `TodoItem.Hidden`; private owner task remains readable even when hidden |
| Owner/shared task | uses viewer preference or legacy global hidden state |
| Non-owner public or directly shared friend task | uses viewer preference only |

### Per-Viewer Completion

Top-level viewer completion is stored in `UserTodoViewPreference.CompletedByViewer` without
completing the owner's aggregate. Global owner completion closes the task for all viewers;
owner reopening a shared/public task clears all viewer completion flags. Subtask completion
is global and is stored on the child aggregate.

**The UI offers top-level reopening to the author.** The backend also lets a viewer clear
personal completion while the owner has not globally completed the task. When the owner
has completed it, clearing an already-completed viewer preference returns
`AUTHOR_ALREADY_COMPLETED`; it is a Result failure, not an unconditional ForbiddenException.
The frontend offers Duplicate to non-owners on completed task cards.

| Participant | Completion stored in | Affects other participants? |
|---|---|---|
| Owner | `TodoItem.Status` / `CompletedAt`; `IsCompleted` is derived | Global completion closes the task for everyone; shared/public reopening clears viewer completion |
| Non-owner viewer | `UserTodoViewPreference.CompletedByViewer` / `CompletedByViewerAt` | No — except that it ends the viewer's own participation (their worker row goes) |

For the viewer, a task they completed only for themselves is completed at `CompletedByViewerAt`: list
reads report it as the row's `completedAt` while the owner has not closed the task (the owner's own
`CompletedAt` wins once they do), the completed archive orders and date-filters by it, and the
retention window is counted from it.

`UserTodoViewPreference` is upserted via `UserTodoViewPreferenceRepository.UpsertAsync`, which checks the EF Core change-tracker for an already-tracked instance before falling back to an `AsNoTracking` read, avoiding the double-query identity-map bug where the same object reference would cause all property assignments to be no-ops.

Redacted shared/public DTOs contain:

- same todo id;
- `UserId = Guid.Empty` for non-owners;
- `Title = "Hidden task"`;
- `Hidden = true`;
- empty/default status, completed flag, tags, shared user ids, created date, and date/completion metadata;
- preserved non-content visual state: `Priority`, `IsPublic`, `HasSharedAudience`, and `IsVisuallyUrgent`, so collapsed cards keep urgent/shared frames after a page refresh without exposing the hidden task body;
- viewer category id/name/color/icon if available.

The frontend performs optimistic collapse/redaction when hiding a shared task, but server-side redaction is the source of truth. Every list hides and opens a task through one hook, `frontend/src/hooks/use-task-visibility.ts`, and an opening waits for the task's content, so the card opens once, at its full height:

- **The owner's own private task** is answered in full by `GET /todos/{id}` even while hidden, so its content is fetched ahead — when the pointer has rested on the folded card for 90ms, when it takes focus (the keyboard cursor landing on it), or when it is pressed (`TodoCard` `onRevealIntent`) — and held aside, never merged into the list, until the card is opened; a fetch older than 20s is made again. Without a fetch ahead (a touch screen), the read starts beside `PATCH /hidden` instead of after it. The card opens when the content is there, or after 350ms with what it has, the rest following as one more glide of its height; a failed write folds it again with "Couldn't update task visibility".
- **A masked task** — one with an audience, or someone else's, the rule in `HiddenTodoDtoFactory.ShouldMask` — can only be read once the server knows it is open, so the card stays folded and pending (dimmed toggle, `aria-busy`) until the write (`PATCH /hidden`, or `viewer-preferences` for a viewer) and then the read are both back; it is never fetched ahead.
- **The opened card keeps its place.** A hidden copy sorts after open tasks within its own band (see "How task lists sort" below), and carries no due date (a masked one no status or creation time either); the full copy used to send the card flying to its date's place — 820px up the list on Tasks — with the keyboard's focus dragging a phone's page after it. `keepPlace` (`frontend/src/utils/sort-tasks.ts`) holds the hidden copy's exact band, hidden position and smart-sort key until anything that decides the opened card's place changes — a priority, a due date, being taken into work — or the list is loaded again.

A second press while an opening or a hide is on its way is ignored, and the keyboard's openings show the same pending state as a press (`TodoCard` `visibilityPending`).

#### How task lists sort

Every task list uses `sortTasks` (`frontend/src/utils/sort-tasks.ts`). Active tasks occupy four bands,
in this order:

1. **Urgent:** the server's `isVisuallyUrgent` is authoritative when present; otherwise Urgent priority,
   overdue or due today. This is the same urgency rule as the card's red frame. "Today" is the
   viewer's own calendar day on both sides: the web client sends its time zone in `X-Time-Zone`,
   and the server judges the flag and the urgent band against that day (`ViewerCalendar`,
   [API](API.md#viewer-time-zone)) — a task due tomorrow is not red at 22:00 in New York, and a
   task due today is red from 00:00 in Moscow. A priority key's instant repaint uses the same
   calendar comparison (`priorityFields` in `frontend/src/hooks/use-priority-writer.ts`).
2. **Priority:** remaining High-priority tasks, plus an Urgent-priority task whose server urgency flag
   is explicitly false. A task that is both High and shared belongs here.
3. **Shared:** remaining tasks with an audience, using `hasSharedAudience` when present and otherwise
   `isPublic` or a non-empty `sharedWithUserIds` list, just as the card's graphite frame does.
4. **Regular:** all other active tasks.

Within **each band**, open tasks precede hidden tasks. Each of those groups keeps the smart sort:
the viewer's own work first — their own task in progress, or someone else's they joined; a friend's
task only counts as the viewer's work if the viewer joined it — then
overdue, today and tomorrow by priority, then this week and later by date, then undated tasks by
priority. When the other smart keys tie, newer creation times come first. A hidden copy carries no
date, so hidden tasks sort as undated: by priority, then newest first, a masked one (no creation time
either) after the rest.
Being in work never moves a task above an earlier band or above open tasks in its own band.
Hidden urgent tasks follow open urgent tasks and precede every Priority task, even when there is no
open urgent task. Hidden High, shared and regular tasks likewise follow the open tasks in their own
band. **Completed tasks come last**, newest completion first.

On **Tasks**, the whole active list is read and sorted at once: page after page of 100 rows (the
server's maximum, `docs/API.md`) until the server reports the last page, the total is reached or a
page comes back short. A task that moves across a page boundary while the pages load is kept once.
The **Dashboard** reads six tasks per page. Before pagination, the server orders the active list
with these very keys (`GET /todos`, docs/API.md), on the viewer's own day and from what each row
tells the viewer, so the Dashboard's first page holds the six tasks Tasks shows first and the pages
run on without a seam; re-sorting a page on the client changes nothing in it. One fixture pins both
sides (`tests/fixtures/active-list-order.json`). Hiding a dashboard card folds it and moves it into the hidden group
of its band; after `HIDE_SETTLE_MS` (650ms), the page is read again silently using that server order.
Opening a hidden card does not re-read the page: `keepPlace` retains its hidden position in its band
until a sorting key changes or the list loads again.

Automated verification: `frontend/e2e/auth-todos-sharing-hidden.api.spec.ts` covers registration, email verification, accepted friendship, shared todo creation, hidden redaction, owner visibility, and reveal behavior through the API Gateway and Docker services.

## Messaging

### Purpose

Send and fetch direct messages.

### Implementation

- `Services/MessagingApi/Planora.Messaging.Api/Controllers/MessagesController.cs`
- `Services/MessagingApi/Planora.Messaging.Application/Features/Messages`
- `Services/MessagingApi/Planora.Messaging.Domain/Entities/Message.cs`

### Key Rules

| Field | Rule |
|---|---|
| `recipientId` | required |
| `subject` | required, max 200 |
| `body` | required, max 10000 |
| `pageSize` | max 100 |

The HTTP controller overwrites sender from the current user context by sending `SenderId = null` into the command.

## Realtime Notifications

### Purpose

A durable, per-user, per-task notification system: when anything happens in a task's branch (a new
message, a subtask, someone taking the task into work, a completion) every **other** participant —
never the actor — gets a notification in real time, shown as a labeled pill on the task card (a
tinted icon chip carrying a people/branch motif glyph, the human label, and the unread count — so a
glance reads *what happened and who/where*), an unread count by the branch composer, a header bell,
an in-app toast, and (for high-signal events) a native OS notification.

### Implementation

- Producers fan out one `NotificationEvent` per recipient (actor excluded) through their transactional
  outbox: `TodoApi/.../Common/NotificationFanout.cs` (wired into JoinTodo, CreateSubtask, UpdateTodo)
  and `CollaborationApi/.../AddComment` for messages/replies.
- `RealtimeApi/.../Handlers/NotificationEventHandler.cs` persists each event to the durable log
  (idempotent on the event id) via `NotificationStore`, then pushes the full shape over SignalR
  (`ReceiveNotification`). Read API: `NotificationReadStore` + `NotificationsController`
  (`summary` / list / `read`).
- Frontend: `store/notifications.ts` (read-model + optimistic mark-read), `lib/notifications/types.ts`
  (type → icon/tint/label/OS flag + people·branch·chat motif), `components/notifications/notification-badge.tsx`
  (`variant="pill"` — the labeled plate on the card; `variant="mark"` — the compact tinted disc on the
  branch composer), `notification-bell.tsx` (header center), `lib/notifications/web-notifications.ts` (OS),
  and the `useNotificationsLifecycle` hook in `lib/realtime/hooks.ts`.

### Key Rules

- **Actor exclusion:** a notification is only ever sent to participants *other than* the person who
  triggered the event — you never notify yourself, and never see a dot for your own action.
- **Recipients** come from Todo's current content audience, excluding the actor.
  Before storing a task notification or retrying a pending push, Realtime asks
  Todo for the audience again using the actor, or the recipient for events
  without an actor ID. An absent task or denied requester suppresses delivery.
  If only the owner is listed and the recipient is missing, Auth may have
  failed to list friendships. Realtime checks the recipient's access separately
  unless that recipient was already the requester. A denial ends the attempt.
  An ambiguous result or an unavailable Todo RPC triggers the broker's retry
  policy. A second lookup alone never authorizes a push.
  This check also applies to ephemeral pushes. It leaves previously stored
  notifications and sends already in flight unchanged.
- A direct `comment.reply` to a subtask carries its ID internally so deleting the
  child also clears that notice. The parent reply and generic `comment.added`
  notices for the other participants survive.
- The viewer preference and status routes use the same completion events for a shared parent task. Repeating an existing personal completion keeps the original timestamp and adds no events.
- **Review milestone (author-only):** when every participant except the author has completed a
  public/shared task, the author gets `task.review` if **all subtasks are also done**, otherwise
  `task.participants_done` (the "people + check" mark). Fires once, only on the completion that
  crosses the threshold, and is suppressed if the author already closed the task themselves.
- **Read-on-view:** opening a task's branch (modal or `/branch/{id}`) marks its notifications read
  after a brief "seen" delay; opening a card marks them read immediately; reading a bell row marks
  that one. Read state is persisted, so the indicator stays inactive across reloads.
- **OS notifications** fire only for high-signal kinds (`comment.reply`, `task.completed`,
  `task.review`, `task.participants_done`) and only while the tab is backgrounded/unfocused (a focused
  user already has the toast). Permission is requested from a user gesture (first bell open).
- **Durable read recovery:** when `RealtimeDatabase` is configured, the event is persisted before
  push and unique `SourceEventId` prevents duplicate rows. Reconnecting or returning
  focus refreshes the unread summary. The bell loads the notification list when
  opened and refreshes it on resync while open. Reconnecting does not replay missed toasts.
  Broker redelivery can retry a pending push with the same ID and current read state.
  The client refreshes counts on `isReplay`. Completed deliveries skip another push.
  The unread summary and bell list share a 429 deadline per session. Focus,
  reconnect, replay and manual retries respect the longest active delay. For
  delays up to a minute a requested page waits with its original cursor and
  a pending summary refresh gets one scheduled read. Another 429 delays
  future refreshes without starting a polling loop. Signing out cancels the
  waits and clears the deadline.
  Without the database, push is ephemeral and the read API is empty.
- **Visual language:** the header dropdown is an **opaque** `bg-white` panel (no translucency), and the
  chrome stays in the app's grayscale (the "Mark all read" action and the bell's unread-count bubble are
  neutral `gray-500`/`gray-900`, the unread-row highlight is `gray-50`). Per-kind icon tints
  follow a **semantic three-family scheme** — graphite = communication/new, greens = completion, ambers =
  needs-attention — with a neutral grey fallback for unknown types (`lib/notifications/types.ts`).
- **Security:** every read/mark-read query is scoped to the JWT subject (no IDOR); live-sync signals
  remain content-free (the client refetches through authorized endpoints).
- `/api/v1/connections/active` returns only the current user's connections;
  `/api/v1/connections/stats` and `/notifications/broadcast` are admin-only. SignalR reads
  `access_token` from the query string for `/hubs` paths; Redis backplane channel prefix is `planora`.

## Live Sync And Branch Presence

### Purpose

Keep shared views current through change signals and show who is typing
in a branch. One SignalR connection per client carries notifications, data
sync signals and typing presence. A disconnected screen can lag behind
the server. See [what happens when access changes](overview.md#share-tasks-with-friends).

### Implementation

- `BuildingBlocks/Planora.BuildingBlocks.Application/Messaging/Events/RealtimeSyncIntegrationEvent.cs` — the single fan-out contract.
- TodoApi command handlers (`CreateTodo`/`UpdateTodo`/`DeleteTodo`/`JoinTodo`/`LeaveTodo`/`CreateSubtask`/`DuplicateTodo`) emit it; feed audience resolved by `Services/TodoApi/Planora.Todo.Application/Common/RealtimeAudience.cs`.
- CollaborationApi `AddComment`/`UpdateComment`/`DeleteComment` emit the branch-scope event.
- `Services/RealtimeApi/.../RealtimeSyncEventHandler.cs` + `RealtimeBroadcaster.cs` fan it out; `NotificationHub.cs` hosts the authorized branch rooms + typing relay.
- Frontend: `frontend/src/lib/realtime/client.ts` (single connection), `hooks.ts` (`useFeedSync` / `useRealtimeResync` / `useBranchRoom` / `useTyping`), `components/realtime-manager.tsx` (lifecycle), wired into `app/(app)/tasks/page.tsx`, `app/(app)/dashboard/page.tsx`, and `components/todos/edit-todo-modal/branch-feed.tsx`.

### Key Rules

- **Feed audience** = task owner + stored shared-with users; accepted friends are added only
  for legacy public rows with a null snapshot. An un-share/un-publish also reaches the users who just lost access, so
  they drop the card. Resolution happens in the producing service; RealtimeApi only routes.
- **Branch rooms** (`task:{id}:user:{userId}`) require authorization through TodoApi.
  Joins fail closed. Branch and typing sends select the current audience again.
  Membership is reference-counted client-side and re-joined on reconnect.
- **Typing** is ephemeral (never persisted), relayed only to rooms the caller joined, throttled on
  send, idle-cleared, and TTL-swept; the indicator reads "&lt;First Last&gt; is typing…" (multi-user aware).
- **Signals carry no content** — only ids + an action string. The client refetches through the
  normal authorized endpoints, so a stale or forged signal can never leak data a user may not read.
- A client **ignores its own echoes** so optimistic updates are never clobbered.
- The branch's 9-second poll remains as a backstop if the socket is temporarily down.
- **Task lists catch up after a drop.** The server does not replay signals sent while a socket
  was down, so Tasks and Dashboard read their lists again when the socket comes back from a drop
  or a failed connect (`realtime.onResync`, never on a session's first connect), and every 30
  seconds while it stays down and the tab is visible and online (`useRealtimeResync`). On Tasks the
  re-read joins the friends' edits queue: it applies at once at the top of an idle list and
  otherwise waits behind the update pill. After SignalR's automatic reconnect gives up, the client
  keeps reconnecting on its connect backoff instead of waiting for the next token refresh.
- **Feed-audience resolution is best-effort:** an Auth-gRPC outage during
  `RealtimeAudience.SafeGetFriendIdsAsync` falls back to owner + explicit shares. Authorization,
  share validation, category validation, database saves and outbox inserts can still fail the write.
- **Friend-id lookups are cached 30s** (`CachingFriendshipService`) to keep the feed-audience hot
  path cheap, but the `AreFriendsAsync` authorization check is never cached — every access decision
  uses a live friendship lookup. Snapshot creation, direct-share validation and list selection use uncached accepted friendships.
  Public join and subtask-creator mutations also require current branch access.
- **Branch access and notification delivery.** For each eligible requester,
  `CheckTaskCommentAccess` uses one fresh accepted-friend list for both the
  requester and the participants. A private or frozen task with no shares
  needs no list. An owner-only result can also indicate a failed lookup.
  In that case a non-owner needs an independent `AreFriends` check, which
  never expands the list. Each task notification and retry requests current
  access separately. No permission is reused across recipients.
- The frontend holds **one** SignalR connection and never opens a second during an automatic
  reconnect (e.g. a token refresh mid-reconnect).

### Finding personal tools

The account menu and mobile navigation include **Insights**, **Focus** and **Chats**.
The command palette also opens the friend code screen. Use **Profile → Friends**
to find the message button for a specific contact or manage blocked contacts.

## Product Analytics Events

### Purpose

Accept a small allowlist of frontend product events and log them through structured business logging.

### Implementation

- `Services/AuthApi/Planora.Auth.Api/Controllers/AnalyticsController.cs`
- `BuildingBlocks/Planora.BuildingBlocks.Application/Services/IBusinessEventLogger.cs`
- `frontend/src/lib/analytics.ts`

### Key Rules

- Endpoint: `POST /auth/api/v1/analytics/events`
- Requires bearer auth and CSRF.
- `eventName` must be allowlisted.
- When supplied and non-null, `properties` must be a JSON object whose serialized UTF-8 form is at most 4,096 bytes.
- [AnalyticsController](../Services/AuthApi/Planora.Auth.Api/Controllers/AnalyticsController.cs) takes the user ID from the authenticated request, passes the event to the business logger and returns `202 Accepted`. The response does not confirm export or durable storage.

#### Interpreting session events

The [client](../frontend/src/lib/analytics.ts) emits two of the allowlisted
names. Neither is a count of all session restoration attempts.

| Signal | Trigger | Limits |
|---|---|---|
| `SESSION_RESTORED` | A refresh succeeded, validation succeeded, or validation was unavailable and the client retained its token | Check `method`. The `validate_unavailable` case still needs an authenticated API request to establish access. |
| `TOKEN_REFRESH_FAILED` | A restore, a refresh following an API rejection, or a scheduled refresh failed | Check `surface`. A rate-limited restore can succeed later. The same session can contribute more than one event. |

The browser attempts scheduled-failure reporting immediately if it has a
token. For failed restore and API refresh paths it can queue the ten latest
events per tab. On login or renewal, it clears the queue before attempting
delivery. A known mismatch between the queued and current user IDs discards
that event. If either ID is unknown, the client can send the event under the
current session. Avoid attributing such events to a particular prior account.
Closing a tab, unavailable storage or a failed request can lose observations.
The client sends the original occurrence time. Auth uses UTC receipt time if
that field is absent. See the [queue tests](../frontend/src/test/lib/analytics.test.ts)
and [request validation tests](../tests/Planora.UnitTests/Services/AuthApi/Controllers/AnalyticsControllerTests.cs).

For example, one successful restore, a scheduled failure and a second successful
restore would yield two success events and one failure event if all arrived.
Dividing two by three would count a scheduled refresh as a restore attempt.
A success rate needs distinct attempts and their final outcomes in the same
time window. These signals alone supply neither a reliable denominator nor
a way to reconcile retries. Report missing observations as unknown.

Allowlisted product event names:

- `SIGNUP_COMPLETED`
- `FIRST_TASK_CREATED`
- `FIRST_CATEGORY_CREATED`
- `FRIEND_REQUEST_SENT`
- `FRIEND_REQUEST_ACCEPTED`
- `TODO_SHARED`
- `HIDDEN_TODO_REVEALED`
- `SESSION_RESTORED`
- `TOKEN_REFRESH_FAILED`

## Sign-in, Create-account, Recovery And Verification Screens

### Purpose

Get a returning person in and a new one signed up, get someone who forgot their password back in
by one visible path, and confirm an email address from the link in the verification email —
spending the visitor's attention on nothing else, and never leaving them at a dead end.

### Implementation

- `frontend/src/app/auth/layout.tsx` → `frontend/src/components/auth/auth-frame.tsx` — the one frame
  every `/auth/*` route shares: a top bar whose wordmark links to `/`, a top-aligned `max-w-md`
  column in `<main id="main">`, and — on the recovery routes — the step scale
- `frontend/src/app/auth/template.tsx` — the card's entrance between auth routes (opacity and
  `y: 8 → 0`; nothing on the first page of a visit, see `lib/route-transition.ts`)
- `frontend/src/app/auth/login/page.tsx`, `register/page.tsx`, `forgot-password/page.tsx`,
  `forgot-password/sent/page.tsx`, `reset-password/page.tsx`, `verify-email/page.tsx`
- `frontend/src/components/auth/auth-chrome.tsx` — `AuthCard`, `AuthMark`, `AuthBanner` (alert and
  info tones), `AUTH_LINK_CLASS`
- `frontend/src/components/auth/password-input.tsx` (reveal toggle, Caps Lock warning),
  `password-checklist.tsx`, `passwords-match.tsx`, `one-time-code-input.tsx`, `email-suggestion.tsx`
- `frontend/src/components/ui/wordmark.tsx` — the product's name and ring mark
- `frontend/src/lib/auth-flow.ts` — recovery steps, email masking, domain-typo fixes, the resend
  cooldown; `frontend/src/lib/password-policy.ts` — `PASSWORD_SCHEMA` and `PASSWORD_RULES`;
  `frontend/src/lib/errors.ts` — `getResetErrorKind`, `getVerifyErrorKind` and the auth messages

### The screens

| Route | What it does |
|---|---|
| `/auth/login` | Email and password, "Keep me signed in for 30 days". When the server asks for a second factor the password stage gives way to six code cells that submit on the sixth digit; "Use a recovery code instead" swaps them for a text field (the server's same field accepts both); "Back" returns to the password with focus on the email field |
| `/auth/register` | First and last name, email, password with a live checklist of the five server rules, and a confirmation field that says "Passwords match" as soon as it does |
| `/auth/forgot-password` | Step 1 of recovery. Stores the address in `sessionStorage` (this tab only) and moves to step 2; comes back pre-filled from "Use a different email" |
| `/auth/forgot-password/sent` | Step 2, new. Names the address masked (`a•••n@gmail.com`), says the link works once and expires within the hour, and offers "Send it again" after a 60-second cooldown counted from the last send |
| `/auth/reset-password?token=` | Step 3. New password with the same checklist and match line; on success step 4, "Password changed", and the scale moves to Done. Without a token, or with a dead one, the card is replaced by one that asks for a new link |
| `/auth/verify-email?token=` | Checks the link once on arrival. Verified → continue (signed in) or sign in; failed → a signed-in visitor can send a new link, a signed-out one signs in; a network failure can be retried |

### Key Rules

| Rule | Why |
|---|---|
| One frame, one card, one layout for phone and desktop | There were two visual systems: a split screen with a dark panel for sign-in and create-account, and a glass card with its own shadow, grey buttons and copy of the logo for the other three |
| The frame lives in the layout, not in a page | The router keeps a layout mounted across its routes, so the recovery step scale survives the move between steps and its marker slides (`layoutId`) instead of two scales mounting in turn |
| The column is top-aligned, and nothing sits below it | A vertically centred column moves whenever the card changes height — a banner appearing, the code stage replacing the password, a form becoming its success card. The frame had a footer; as the one element under the card it moved whenever the card grew, and measured as a layout shift on `/auth/verify-email` |
| The wordmark links to `/` | No auth screen led back to the product's home page |
| Every screen renders at once, in the server HTML | Sign-in and create-account waited for the session restore — a network round trip — behind a blank screen. A visitor who turns out to be signed in is still redirected to the dashboard |
| Sign-in checks that a password is present, not its shape | Someone signing in is recalling a password; "Needs a special character" under a typo names a rule they cannot act on, and any wrong password gets the one server answer |
| Create-account and reset show `PASSWORD_RULES`, not a strength score | The score ("Good") could sit over a password the server was about to refuse. A test holds the checklist and `PASSWORD_SCHEMA` to the same answer for every input |
| The token is never a field | The old reset and verify pages asked people to paste a token; people have a link, and the link already put the token in the address |
| A weak or breached new password lands on the password field | The old reset page answered both with "Check the token and try again" |
| A new password on an existing account is checked the way the server checks it | Reset (and the profile's change form) also refuse common passwords, runs of four ascending characters and four repeats (`PasswordValidator.IsStrongPassword`); `NEW_PASSWORD_SCHEMA` mirrors them, so a fully ticked checklist is never followed by an unexplained refusal. Create-account's server rule does not include them, so neither does its form |
| A dead reset link replaces the form | The server does not distinguish expired from used (`INVALID_TOKEN`), and nothing on the form fixes either; the card that replaces it offers the one thing that helps |
| "If … has an account" on the inbox step | `request-password-reset` answers the same whether or not the address exists, so the page must not claim a link was sent |
| The resend waits 60 seconds | The endpoint is rate-limited; a live button invites the second press that trips it. The countdown sits in a fixed-width span so the button never resizes |
| A domain typo is offered as a one-tap fix, on blur | "<alex@gmial.com>" creates an account whose verification and reset emails go nowhere. Fixes come only from a list of exact known typos |
| Caps Lock is reported under password fields | The characters are masked, so a wrong-case password otherwise surfaces only as a refusal |
| One refusal, one message, one place | Field errors carry `role="alert"` beside the field; form-level refusals use `AuthBanner`; no auth screen fires a toast for a refusal. The only toasts are "Welcome back" and "Account created", which land on the next route |
| Buttons keep their label while working | `Button loading` keeps the label's box and adds `aria-busy`; the old "Sending..."/"Saving..."/"Verifying..." changed both the accessible name and the width |
| A 409 lands on the email field | `Field` marks it `aria-invalid` and announces it |
| The lock message says when it lifts | Five failed sign-ins lock the account for 30 minutes (`AccountLockoutMinutes`); "contact support" sent people looking for help with something a clock resolves |
| Create-account submits both password and confirmation | The current Auth registration contract requires confirmation; the UI checks equality before sending the validated payload |

### Measured

Signed out (`live-scan.mjs --set public --mock --anon`), production build, five passes; sign-in and
create-account at all 9 viewports, the other six routes at 5 (360, 390, 1024, 1440, 1920):

| Route | Median LCP, worst viewport | Max CLS |
|---|---|---|
| `/auth/login` | 128 ms | 0 |
| `/auth/register` | 132 ms | 0 |
| `/auth/forgot-password` | 112 ms | 0 |
| `/auth/forgot-password/sent` | 108 ms | 0 |
| `/auth/reset-password?token=` | 392 ms | 0 |
| `/auth/reset-password` (no token) | 108 ms | 0 |
| `/auth/verify-email?token=` | 100 ms | 0 |
| `/auth/verify-email` (no token) | 104 ms | 0 |

Across all 48 cells: contrast failures 0, unnamed controls 0, targets under 44×44 0 (the footer
links carry `.touch-target`), console errors 0, horizontal scroll 0. A first cut of the
verification page measured CLS 0.0047 at 360 px: its card was re-filled with a longer sentence when
the check failed, sliding the body down. Each state is now its own card, and it measures 0.

## The Landing Page

### Purpose

Say the one thing Planora does that a list app does not — a task carries the list of people who
can see it — and let a signed-out visitor verify it with their hands before making an account.

### Implementation

- `frontend/src/app/page.tsx` — the shell, a **server component**
- `frontend/src/app/_landing/` — the client islands, colocated with the route
- `frontend/src/lib/landing-audience.ts` — the audience derivation and the sharing ceiling
- `frontend/src/lib/landing-card.ts` — block 5's card, its five moves and their sentences
- `frontend/src/lib/landing-branch.ts` — block 6's chapters and the step's cycle

### Key Rules

| Rule | Why |
|---|---|
| The shell is a server component; `"use client"` lives in the islands | The `h1` is the LCP element. The previous version was `"use client"` end to end, which put it inside a tree waiting on hydration |
| The droplet's primary action stays centred on hover | Both **Start for free** and **Open Planora** keep a 44px target and equal 6px top/bottom insets inside the 56px capsule. Hover changes the ink tone without lift or outer shadow; the desktop arrow travels 2px on `duration-fast` / `ease-emphasized`. Reduced motion keeps colour feedback only, and the keyboard outline fits within the capsule. |
| Heavy blocks are `next/dynamic` with **`ssr` left on** | Turning SSR off swaps a placeholder for content after hydration, which is a layout shift |
| Every demo mounts the component the product ships | A copy diverges on the first change and the page starts lying about the product |
| Landing task categories use the product’s metadata | In block 3, Victoria’s task shows the `Home` icon and `CATEGORY_COLOR_SWATCHES[1]`. The viewer has assigned no category, so **Your list** shows none whether the task is collapsed or expanded. The keyboard sandbox resolves current category metadata for every task response, including mutations and subtasks; its icon keys are `Plane`, `Home` and `ShoppingCart`. Ordinary hidden lists use the API’s minimal projection, shared masks carry only the viewer’s effective category, and `revealHidden=true` keeps tasks searchable. |
| The keyboard block runs on the **real data layer** | `api.defaults.adapter` is swapped for an in-memory implementation of the product's own HTTP contract, so the request interceptor (auth header, CSRF echo, `traceparent`), the response interceptor (401-refresh-retry, 403-CSRF-retry, cancellation) and `parseApiResponse` all run unchanged. Only the network hop is replaced |
| The sandbox is disclosed on screen | It seeds a session and answers its own API; saying so is what separates a demo from a deception |
| The sandbox installs only after the real session restore, and never over a real session | Installing on mount raced `restoreSession()`: an anonymous visitor's failed refresh wiped the seeded session (the keys went dead) and broadcast a logout to other tabs; a seeded token already in the store was POSTed to the real `validate-token` through `auth-public.ts`, which the adapter does not cover; a signed-in visitor's real token was overwritten and later erased on leaving `/`. `DemoSandbox` now waits for `hasRestoredSession`, installs only for a visitor with no real session, and shows a signed-in visitor a link to their own list instead |
| The sandbox leaves nothing behind | It saves and restores the page's real `XSRF-TOKEN` (overwriting it made the first write after `/` fail until the 403 retry), removes the persisted demo identity on `pagehide`, and re-seeds silently if a logout broadcast from another tab clears it |
| The console behaves like `/tasks` | Completing waits for the server and says "Task completed"; failures are toasts, never silent rollbacks; priority is owner-only and uses the shared priority writer, sending only `{ priority }`; the list stops listening while the task editor is open |
| The key legend lights the key just pressed | A passive listener, so it cannot change what a key does; row keys light only while the cursor is shown, because with a hidden cursor they do nothing. Keys and meanings are two left-aligned columns — the meanings used to be pushed to the far right, a ragged edge with a column-wide gap between each key and what it does |
| The sandbox never starts realtime | A WebSocket handshake needs a server. Left on, it retried forever — 486 console errors on one page view. With no socket the product falls back to the 9s poll it already documents, and the sandbox answers that, so the demo behaves exactly as the product does when realtime is down |
| `enableDemo` restores the previous adapter on teardown | `api` is a module singleton shared with every authenticated route; an adapter left installed would mean a real session talking to a fake server |
| Nothing on the landing page is public, and the ring never closes | `deriveAudience` and `ringReading` range over private, shared and past eight. Block 2's last legend row is "Protected · Always" — nothing is ever published, there is no link to hand out and no publish button, and even a task shared with every friend stays with the people chosen, the ring only counting them — drawn with a shield, because a closed ring is a state the product never shows. It used to read "Public · Not possible"; the owner's rule is that the word is never shown, not even to deny it, and a test fails if the block's text contains it. It briefly had an all-friends switch that closed the ring; the owner ruled that sharing with every friend is still not public, and it is gone |
| The badge never says public | `RedactionBadge` once announced "Public. Anyone with the link can see this." on every all-friends task — a link the product has never had, on the one sentence whose job is to say exactly who can see a task. It now says "Shared with the friends you had when you shared it.", prints "All friends", and draws the widest open cut: nothing in Planora is public, and the ring never closes |
| Block 7 proves rather than claims | Five of six proofs run live — the product's undo and autosave hooks, a SHA-256 fingerprint, the browser's own list of contacted origins, a PBKDF2 guess timed at 210,000 rounds — and the sixth (delivery across a restart) is captioned as an illustration. Every claim comes from a code-verified list; `crypto`, `performance` and `document` are read only in handlers, never during render |
| Block 7 is one proof at a time | `TrustLab` (`app/_landing/trust-lab.tsx`) replaced two tabs of three side-by-side cards, whose demos ran out of room at a third of the width (a truncated task, a status pill outside its well). An index of six proofs under "Stays put" and "Stays yours" — a column from `lg`, a row of pills that scrolls itself to the chosen one on a phone — drives one full-width stage; the selection is one surface that springs from row to row (`SPRING_STANDARD`), and a stage arrives in three beats (words, well, footer). Arrows, Home and End move through the index. A proof the visitor runs gets a green check on its icon and counts toward "n of 6 tried"; every stage offers **Next**, and nothing advances by itself. The demos say their point in a picture: undo draws the request wire to a server counter that stays at zero, autosave strokes every key against the few saves, the fingerprint shows the key and what is kept side by side, the password timing adds what a million guesses would take on this device (`formatSpan`). Delivery's Change/Notice pills centre their text and lucide checks in equal 28px boxes within the reserved 32px row; screen readers hear "Change saved" / "Notice saved". All six stages share one grid cell, so switching moves nothing; the eight "Also true" facts sit once below, in two columns |
| Block 5 is one card and five moves | `CardMoves` (`app/_landing/card-moves.tsx`) puts the product's own `TodoCard` on a stage and five moves under it, each a real feature users run into: Category cycles Home → Work → Travel → none (the chip and the watermark); Share frames it in graphite and opens the ring for two; Urgency cycles urgent (full priority, red frame) → two days late ("Overdue") → calm; Take it turns the check the category's colour and updates the worker count on shared tasks; Finish presses the card's own circle, so the product's completion — burst, sweep, drawn check — is what plays. The card stays live (its eye folds it, its trash button deletes it). It replaced a builder with a title field and some twenty buttons, which asked visitors to make a task when the point was to see what a card says |
| Block 5 keeps the page still | The card's box is reserved at its tallest state, the sentence under it is the one live region at two lines, the overdue date exists only after mount (from the visitor's clock), cycles show where they are with a row of dots and name their current value, and the first move sends one hint ring on first sight if nothing has been pressed. Pure local state: no `api`, no global stores |
| Block 2 is driven by a row of seats | `SeatRail` (`app/_landing/seat-rail.tsx`) replaced a browser range input flanked by minus and plus buttons: eleven seats — you, then ten people — and a ring slid along them; everyone up to the ring is a face, the rail is inked to it and dashed past the eighth seat. One `role="slider"` with arrows, Page Up/Down and Home/End, drags and presses (`touch-action: pan-y`, so a vertical swipe still scrolls), and a hover preview of the seat a press would pick. One numeric spring animates the seat coordinate; a value clamped to 0–10 drives both the ring's percentage transform and the line's 0–1 fill, so interrupted gestures cannot amplify percentage-string velocity or separate the two visuals. It needs no measuring, the server and client renders agree, and reduced motion jumps directly to the selected seat. The count is centred in the gauge's ring; the gauge, legend and sentence derive from `lib/landing-audience.ts`; the count sweeps 0 → 3 once on first sight and yields to any interaction |
| The hero's seats are pressable | The plus on an empty seat reads as an invitation, and pressing it now lets that person in (pressing their face again lets them out). The seats are pointer targets inside the `aria-hidden` picture (`tabIndex={-1}`); the chips below remain the named, keyboard-reachable control with their pressed state, so the toggle is announced once. The first seat's plus sends out two rings once if nothing has been pressed. Each seat's circle sits exactly on its coordinates — it used to share a centred column with the name, 10px above the point its line aimed at |
| The hero draws the audience with the product's own geometry | `AudienceRing` renders `redactionArc` — the function the 14px `RedactionBadge` uses — at 112px, so the landing picture and the mark on every task cannot disagree. The sentence is built in `lib/landing-circle.ts`, always in seat order, and gives the surprise away whenever Mira is in |
| Every control in the viewer block does what the product does | The block used to set `isCompletedByViewer`, which `TodoCard` never reads (it renders "done" from `variant`), and passed no-op handlers — so "Tick it off for me" did nothing. Now each card's own circle, eye and body are wired, the hidden copy is the server's masked projection, and the rules (a viewer's tick is theirs; reopenable until the owner finishes it for everyone) live in `lib/landing-viewer.ts` |
| The viewer block's dot rides its line | A static wrapper centres each dot on the track and the node inside moves it: framer-motion's `x` replaced the `-translate-y-1/2` that centred it, so the dot ran half its height below the line. A tick you make stops against the wall's near edge (which gives a little as it lands) instead of sinking into it |
| Block 6 tells the branch in six chapters | Note → talk on one rail → a reply hanging under what it answers → a step forking off → the first press takes it into work (amber, "Working", names or a count for other participants) → the second finishes it for everyone (green, with "You completed the step" on the step's own rail). Chapters only ever add at the bottom or change the step already there, so nothing moves above the reader's eye; every row's space is reserved and hidden rows are `visibility: hidden`. The story plays once on first sight and stops; the step's circle is a real button with the product's cycle (take, finish, reopen). On a phone the six chapters become one at a time with Previous and Next, reserved at the tallest. Under reduced motion it opens on the finished branch. Rails are 2px and centred on their markers (main rail x = 16, a step's and a reply's x = 60) |
| The page spine appears only where it fits | A compact mark and count, from 1280px, in the right-hand margin beside `container-app`. It used to be a 218px "Shared 2 · follows the page" pill from 1024px that sat on the content column's right edge at every width up to about 1700px |
| Faces in the audience row are `Avatar`, **not** `PresenceRow` | `PresenceRow` is the worker primitive; its spoken sentence reads "… are working on this", which is false about an audience |
| One `useListNavigation` instance on the route | It is single-instance by construction: the first listener's `preventDefault()` makes a second list deaf |
| No second `ShortcutsOverlay` | `ShortcutsHelp` in `app/layout.tsx` already owns a global capture-phase `?`, so the key already works here |
| Fixtures are labelled as fixtures on screen | The product is not launched; invented people presented as customers would be fabricated social proof |

### Measured

Signed out, production build, 9 viewports (`--set public --mock --anon`):

| | Before | After |
|---|---|---|
| Meaningful blocks | 2 | 9 |
| Live demos | 0 | 5 |
| Interactive targets | 4 | 36 |
| Focus stops without a visible indicator | — | 0 of 37 |
| Headings | 1 `h1`, no `h2` | 1 `h1` + 8 `h2` + 6 `h3`, no level skips |
| CLS | 0.0007 | **0** at every viewport, in all three modes |
| LCP, median of 5 runs, worst viewport | — | 668 ms; 316 ms after blocks 1–6 were reworked (2026-09-29); **244 ms** with the droplet nav, the seat rail and the five moves (2026-09-30, 2560 px) |
| Unnamed controls, contrast failures, targets under 44px, horizontal scroll (2026-09-30) | — | 0, 0, 0, 0 at all 9 viewports |

The LCP figure is a **median of five runs** on purpose: the same code measured 372, 2656, 372,
2708 and 380 ms at 1440 px, so a single run cannot separate a regression from noise.

## Animated Background

The app ships a fragment-shader background (`ColorBends`, raw WebGL) wrapped in a lazy +
Suspense layer (`ColorBendsLayer`) that is dropped once into the root layout and sits behind all
content. **It runs live only on the landing page (`/`)**, and every other route
shows the static gradient in the same palette: a list you work in gains nothing from a render loop
that costs every frame.

### Defaults

| Setting | Value |
|---|---|
| Colors | `tokens.color.lineStrong`, `inkSubtle`, `inkMuted` — `#767676`, `#737373`, `#525252`, read from `lib/design-tokens.ts` rather than re-typed (the shader's `hexToVec3` cannot parse `var(--pl-*)`; passing CSS variables once fed it `NaN`) |
| Rotation | `-65°` |
| Speed | `0.36` |
| Scale | `1.4` |
| Frequency | `1` |
| WarpStrength | `1` |
| MouseInfluence | `0.8` |
| Noise | `0` (disabled) |
| Parallax | `0.65` |
| Iterations | adaptive (1 / 2 / 3 by `navigator.hardwareConcurrency`) |
| Intensity | `1.2` |
| BandWidth | `6` |
| Transparent | `true` |
| ScrollTurn | `14` degrees per viewport height scrolled (landing only) |

### Implementation

- `frontend/src/components/backgrounds/color-bends.tsx` — the raw WebGL component (one program, one quad); exports `ColorBends` and `hexToVec3`.
- `frontend/src/components/backgrounds/color-bends-layer.tsx` — lazy + Suspense wrapper; chooses fragment-shader iterations per device, applies `fixed inset-0 -z-10 pointer-events-none`.
- The idle callback selects the iteration count before mounting the live layer.
  Devices reporting up to two cores stay static. Three cores select one iteration,
  four to seven select two, and eight or more select three.
- Sustained slow frames [reduce the background resolution](frontend.md) for smooth
  bands. The cards and other controls retain their original resolution.
- **Started after `load` and an idle callback**, never at mount. The first frame compiles a program
  and uploads buffers — a long task measured at 244 ms at 1440 px and 733 ms at 2560 px in the audit's
  headless browser — and at mount it landed on top of hydration and the landing page's first paint.
- **Scroll turns the bands** a few degrees per screen (`scrollTurn`). The value is read through a ref
  inside the frame loop and eased like the pointer, so scrolling never re-renders React and never
  reaches the effect that owns the GL context.
- Honours `prefers-reduced-motion: reduce` directly (single static frame, no RAF loop). Framer-motion components honour the same preference via the global `MotionConfig reducedMotion="user"` in `frontend/src/app/layout.tsx`.
- Pauses on `visibilitychange` (tab hidden) and resumes on tab visible.
- Pointer tracking via `window` (not container) so mouse influence still applies through `pointer-events-none`.
- Unmount cancels the frame, disconnects the observer, removes listeners, releases the
  WebGL buffer and program, requests context loss when supported and removes the canvas.

## Automatic data cleanup (retention)

The retention subsystem runs by default, every hour and once shortly after every start (see
`configuration.md`). Until October 2026 it shipped disabled and in dry-run, so none of the following had
ever happened: completed tasks from August were still in the archive under "deletes today", and
notifications from June were still in the bell.

- **Completed tasks auto-delete.** A task left completed for `CompletedTaskDays` (default 30) is deleted
  within the hour its window ends — through the same cascade as a manual delete, so its comment timeline
  and notifications go too, and the whole branch (all subtasks, any status) goes with the root.
  Shared/public tasks are deleted for everyone once the owner's completion is ≥30 days old. A friend's task
  you completed only for yourself (its owner still working on it) leaves **your** lists 30 days after *you*
  completed it, and stays with its owner: the archive shows it with the same countdown, counted from your
  completion — the list reports that moment as the task's `completedAt` for you, and orders and
  date-filters the archive by it — and then the hourly pass marks it hidden for you
  (`TodoCompletedViewerHidePolicy`). Hidden shared/public rows are excluded from the completed archive
  before counting and paging, and the personal completion stays set, so the task does not reappear in
  Active either — it is gone, never shown as a "Hidden task" placeholder. A personal completion with no
  recorded time counts as expired. Until October 2026 such tasks showed no countdown at all, sorted by
  their owner's last edit, and — on a server older than the archive exclusion — sat in the archive as
  "Hidden task" cards for good. Finishing your part also ends your participation: completing a friend's
  task removes your worker row, and `TodoCompletedViewerReleasePolicy` removes the ones older completions
  left behind, so the owner no longer sees a friend "in work" who finished months ago. The
  completed archive reads the effective window from the server. A paused or dry-run
  scheduler shows one pause notice. Without a verified window the page omits dates.
  Otherwise badges show eligibility in local calendar days. Past the exact cutoff
  they read **cleanup pending** until the item leaves the archive. A personal
  completion affects only that reader’s archive. An actual pass can run later.
- **Soft-deleted data is physically purged** after `SoftDeleteGraceDays` (default 7). This database grace
  is separate from the UI's five-second undo delay; there is no general task restore endpoint.
- **Notifications expire.** A read notification is removed `ReadNotificationDays` (default 3) after it was
  read; an unread one after `UnreadNotificationDays` (default 90). Deleting a task or user also removes its
  notifications asynchronously through deletion consumers. User deletion removes notifications
  addressed to that user; it does not emit per-task cleanup for every owned task.
- **Account deletion survives a broker outage.** Auth commits the account's soft-delete and its
  `UserDeletedIntegrationEvent` together in the outbox. Consumers asynchronously soft-delete its own
  tasks, categories and comments, and remove its shares, "in progress" worker rows and per-viewer
  preferences on other people's tasks. The outbox retries delivery after broker failures; exhausted
  retries require operator replay. Avatar deletion is attempted immediately, including when the Redis
  security-stamp update fails. After the grace window, retention retries avatar cleanup before removing
  the account and its friendships, tokens, history, recovery codes and roles. A filesystem failure keeps
  that account and its dependents for the next pass, while other accounts can still be purged.
- **Housekeeping.** Processed outbox/inbox messages (7 days), long-expired refresh tokens (30 days past
  expiry) and spent recovery codes (30 days) are reaped. Login history (180 days), audit logs (365 days),
  terminal friendships (90 days) and messages (365 days) are opt-in.

## Personal task statistics, focus and weekly plans

- **Statistics.** The current owner-only view excludes deleted tasks, hidden tasks,
  subtasks and roots owned by others, even when shared. A deadline is a calendar
  date, using the end of a range. A completion is an instant converted to the chosen
  calendar. The previous 7 or 28 complete days and today have separate totals.
  Reopening a task removes its prior completion from the current view. A later
  completion uses the new timestamp. Hiding or removing a task also changes earlier
  counts. A comparison describes the tasks that remain closed in one current
  snapshot. It cannot reconstruct earlier snapshots or measure historical output.
  Opening a bucket rechecks access and the exact summary snapshot.
- **Dashboard.** The strip and percentages break down visible, owned open tasks by
  deadline. The weekly panel shows how many of the seven full days have closures.
  Use the arrow keys to inspect dates. The active list below also includes shared tasks.
- **Insights.** Daily and weekly bars open the corresponding task list.
  **Running total** follows closures through any selected date in the same snapshot.
  Use the slider or arrow keys, then **Open day** to inspect the tasks. The open-task
  ring and legend use the same four deadline groups as the dashboard.
  The 28-day
  map and the table expose every day. The mean and median include zeroes. Runs
  count consecutive complete days with at least one task still closed, bounded by
  the selected window. The run through yesterday ends at the last complete day.
  The on-time share divides early and same-day closures by all dated closures in
  that window. With no dated closures there is no percentage. Rescheduling can
  change this measure because it uses the current deadline. Overdue tasks split
  at seven days. The due calendar opens the tasks on each of the next seven dates.
- **Inspect results.** Escape closes the calendar, date table or weekday comparison
  and returns to its button. **Cancel loading** stops the next page. After a temporary
  error, **Retry loading** continues from the last verified row. A stale report or a
  change in access clears the list.
- **Compare weeks.** Select one of the last three seven-day groups to compare
  it with the preceding seven days. The latest group ends yesterday. The cards
  show the difference in tasks, average per day including zeroes, and days with
  at least one closure. Selecting either card opens its tasks. A group with
  zero closures still has a meaningful count difference. **Compare weekdays**
  pairs the two Mondays, the two Tuesdays and so on. Either date opens its
  underlying tasks and keeps the selected weeks. The detail list shows the
  completion date, due date and difference in calendar days when available.
  The on-time share uses `<0.01%` and `>99.99%` for values close to either
  extreme. Only exact zero and full shares are shown as 0% and 100%.
- **Focus.** **Most time** jumps to the latest peak in the displayed period.
  **Jump to today** returns to the current date without fetching another report.
  An owner can run or pause one timer, resume it, stop it, delete a session
  or switch directly to a different open root. Switching ends the old session and
  starts the next at one server instant. A completed task can still have its timer
  stopped. Hiding a root stops its timer and excludes its sessions. This also
  applies if sharing the task again reactivates a hidden preference. Removing the task
  removes its sessions and any plan containing it. Task titles come from the current
  authorized task. Private focus data stays out of shared activity and notifications.
- **Time totals.** Up to 50 stopped sessions ending in the selected window are shown,
  newest first. `hasMore` indicates additional records. Per-session seconds cover
  the whole session. Daily totals use every visible interval clipped to the selected
  window, including running time through the report instant and excluding pauses.
  Totals preserve fractional seconds and respect shorter or longer local days.
- **Weekly plan.** Select 1–50 currently open roots. **Review selection** gathers
  choices across due dates. Uncheck and reselect tasks here before saving.
  The original task set remains
  fixed for the Monday-based week in the creation zone. Completion reflects current
  state, so reopening a task changes progress. A missing or hidden item suppresses
  the entire plan to keep the original denominator private and intact. A fresh plan
  can replace an expired or unavailable one. Delete a visible current plan explicitly
  before replacing it. Removing a plan leaves the tasks intact.

## Private conversations and task cards

A conversation belongs to one accepted friendship. Removing the friend or blocking
the contact closes access. Reconnecting starts an empty conversation. Actions from
stale tabs cannot apply an old sequence number to the new conversation. The direct
chat history is separate from the legacy subject-based mailbox.

Open a private root task and use **+ → Invite a friend**. Choose one current
friend and confirm **Share and invite**. This gives the friend immediate access
to the task, notes, subtasks and past discussion. The friend can open the card
in chat and decide whether to start working. Sharing and delivery are separate.
If delivery fails, the friend may already have access. **Retry send** reuses
the same message request after checking access again.

The directory and conversation refresh automatically on live updates, reconnection
and return to the tab. A periodic check covers missed updates. Drafts stay in place.

Messages support replies and a thread view. Reading advances the current user's
position only. Unread counts exclude deleted and self-authored messages. Deleting an
own message clears its text and task reference. A placeholder preserves the order
and links from other replies. Notifications contain a generic message notice.

Ctrl+Enter or Command+Enter sends a message and keeps focus in the composer.
The read receipt and send status update independently. Search keeps the selected
message as the conversation refreshes. An interrupted page load offers a retry
with the current list and filter intact.

Escape closes the attachment picker, Markdown preview and reply one layer at a time.
**Retry tasks** reopens the same page of shared tasks. Failed read receipts and
deletions leave the draft and attachment in place while the friendship remains active.
An in-progress deletion blocks duplicate requests for that message.

Each thread and the main conversation have their own drafts for this tab.
Leaving and returning within the app restores a draft after the server confirms
the same friendship. Reloading the tab or signing out clears drafts. An uncertain
send waits for an explicit retry using the original command. Discarding a draft
leaves any message already delivered in the conversation.

A task card points to an existing visible root owned by the sender. The recipient
must already have access. Sending a card never grants access, adds a worker or
changes the audience. Task titles are resolved on read. When access is lost, the
card has no task ID or title in the response. Free text typed by the sender remains
part of the message until removed.
