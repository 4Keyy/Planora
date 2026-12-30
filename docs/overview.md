# Overview

Planora combines personal task lists and shared discussions. One task can
appear in several people's lists. Its owner controls who can work on it.
Each reader can organise it independently.

Start with [what happens when an owner withdraws access](#share-tasks-with-friends).
For a local walkthrough, see [Getting started](getting-started.md).

<!-- contents:start -->
## Contents

- [Product Scope Confirmed By Code](#product-scope-confirmed-by-code)
- [Audiences](#audiences)
- [Domain Model](#domain-model)
- [The Two Devices](#the-two-devices)
- [Main User Scenarios](#main-user-scenarios)
- [Current Boundaries](#current-boundaries)
- [What Planora Deliberately Does Not Do](#what-planora-deliberately-does-not-do)
- [Confirmed Limitations](#confirmed-limitations)
<!-- contents:end -->

## Product Scope Confirmed By Code

| Capability | Status | Evidence |
|---|---|---|
| User registration and login | implemented | `Services/AuthApi/Planora.Auth.Api/Controllers/AuthenticationController.cs` |
| Access/refresh token lifecycle | implemented | `AuthenticationController.cs`, `frontend/src/store/auth.ts`, `frontend/src/lib/auth-public.ts` |
| CSRF double-submit token | implemented | `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Middleware/CsrfProtectionMiddleware.cs`, `frontend/src/lib/csrf.ts` |
| Profile and account security | implemented | `Services/AuthApi/Planora.Auth.Api/Controllers/UsersController.cs` |
| Two-factor authentication | implemented | `UsersController.cs`, `Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/Enable2FA`, `Confirm2FA`, `Disable2FA` |
| Friend requests and friendships | implemented | `Services/AuthApi/Planora.Auth.Api/Controllers/FriendshipsController.cs` |
| Category CRUD | implemented | `Services/CategoryApi/Planora.Category.Api/Controllers/CategoriesController.cs` |
| Todo CRUD and filtering | implemented | `Services/TodoApi/Planora.Todo.Api/Controllers/TodosController.cs` |
| Shared todo hidden/viewer preferences | implemented | `Services/TodoApi/Planora.Todo.Application/Features/Todos/HiddenTodoDtoFactory.cs`, `TodoViewerStateResolver.cs` |
| Task comment timeline | implemented | `Services/CollaborationApi/Planora.Collaboration.Api/Controllers/CommentsController.cs` |
| Direct messages | implemented | `Services/MessagingApi/Planora.Messaging.Api/Controllers/MessagesController.cs` |
| Realtime notifications and branch/feed sync | implemented | `Services/RealtimeApi/Planora.Realtime.Api/Controllers`, `Services/RealtimeApi/Planora.Realtime.Infrastructure/Hubs/NotificationHub.cs` |
| Durable notification list/unread counts | implemented, conditional on `ConnectionStrings__RealtimeDatabase`; no server-side toast replay on reconnect | `Services/RealtimeApi/Planora.Realtime.Application/Handlers/NotificationEventHandler.cs`, `Services/RealtimeApi/Planora.Realtime.Infrastructure/Services/NotificationReadStore.cs` |
| Keyboard-driven task list, command palette, New task panel | implemented; keyboard and palette creation use `CreateTodoPanel`, with a pending title request when navigating to Tasks | `frontend/src/components/command-palette/`, `frontend/src/components/ui/shortcuts-overlay.tsx`, `frontend/src/hooks/use-new-task-shortcut.ts`, `frontend/src/lib/create-task-request.ts` |
| Undo window in place of a delete confirmation | implemented | `frontend/src/components/ui/undo-bar.tsx` (`UNDO_WINDOW_MS` = 5000), `frontend/src/app/(app)/tasks/page.tsx`, `frontend/src/app/(app)/dashboard/page.tsx` |
| Product analytics event intake | implemented as structured business logging, not third-party analytics | `Services/AuthApi/Planora.Auth.Api/Controllers/AnalyticsController.cs`, `BuildingBlocks/Planora.BuildingBlocks.Application/Services/IBusinessEventLogger.cs` |

## Audiences

| Question | Follow the decision |
|---|---|
| Can a new friend read earlier tasks? | [Audience snapshots](features.md#frozen-all-friends-audience) and the [access checks](security-idor-coverage.md#todo-api) |
| What does hiding a task actually do? | [Viewer preferences](#hide-a-shared-task) and [search visibility](design-system.md#search-visibility-and-input) |
| How quickly can someone type into search? | [Measurements and limitations](frontend.md#search-timing) |
| Which session failures are counted? | [Product events](features.md#product-analytics-events) and the [two-tab recovery check](frontend.md#two-tabs-one-draft) |
| Can I run this deployment? | [Deployment prerequisites](deployment.md), [known limitations](known-limitations.md) and [recovery](backup-recovery.md) |

## Domain Model

Every first-class entity belongs to exactly one service and lives in that service's database.
Entities in different services reference each other by bare `Guid` only — there is no foreign key,
no join, and no shared table. A task carries a `CategoryId` but cannot read the category row; a
comment carries a `TaskId` but the Collaboration service owns no task.

Most entities derive from `BaseEntity` (`BuildingBlocks/Planora.BuildingBlocks.Domain/BaseEntity.cs`),
which supplies `Id`, `CreatedAt`/`CreatedBy`, `UpdatedAt`/`UpdatedBy`, and the soft-delete triple
`IsDeleted`/`DeletedAt`/`DeletedBy`. The pure join rows — shares, workers, tags, viewer
preferences, user-role rows — do not: they are keyed by their pair and carry nothing else.

### Auth — `planora_auth_db`

`Services/AuthApi/Planora.Auth.Domain/Entities/`

| Entity | What it is | What owns it → what it owns |
|---|---|---|
| `User` | The account. Holds an `Email` value object, the PBKDF2 hash, first/last name, avatar URL, status, email-verification and password-reset tokens with expiries, failed-login counters and lockout windows, and the TOTP secret | Owned by nobody → owns its `UserRole`, `RefreshToken`, `UserRecoveryCode`, `LoginHistory`, and `PasswordHistory` rows |
| `Role` | A named role with an optional description | Owned by nobody → owns nothing; reached through `UserRole` |
| `UserRole` | The join row between a user and a role | Owned by the pair → owns nothing |
| `RefreshToken` | The server-side half of a rotating session. Records the issuing IP, expiry, `RememberMe`, device fingerprint and name, login count, and — when rotated or revoked — `ReplacedByToken`, `RevokedAt`, `RevokedByIp`, `RevokedReason` | Owned by a `User` → owns nothing |
| `UserRecoveryCode` | One hashed, single-use 2FA recovery code with its spent state | Owned by a `User` → owns nothing |
| `LoginHistory` | One row per login attempt: IP, user agent, success flag, failure reason, timestamp | Owned by a `User` → owns nothing |
| `PasswordHistory` | A previous password hash with the date it was replaced | Owned by a `User` → owns nothing |
| `Friendship` | The relation itself: requester, addressee, status, and the requested/accepted/rejected timestamps | Owned by the pair of users → owns nothing, but gates every share in the Todo service |

### Todo — `planora_todo`

`Services/TodoApi/Planora.Todo.Domain/Entities/`

| Entity | What it is | What owns it → what it owns |
|---|---|---|
| `TodoItem` | The task, and the aggregate root. Title, description, status, priority, `IsPublic`, the estimated-completion date or interval (`DueDateStart` ≤ `DueDate`, both enforced in the domain), `ExpectedDate`/`ActualDate`, `RequiredWorkers`, and `CreatedByUserId` for subtasks added by a collaborator | Owned by a user (`UserId`) → owns its `TodoItemTag`, `TodoItemShare`, and `TodoItemWorker` rows, and its subtasks through `ParentTodoId` |
| `TodoItemTag` | A free-text label on one task, unique per task case-insensitively | Owned by a `TodoItem` → owns nothing |
| `TodoItemShare` | `(TodoItemId, SharedWithUserId)` — one named friend who can see the task. Replacing the set evicts any worker who lost access | Owned by a `TodoItem` → owns nothing |
| `TodoItemWorker` | `(TodoItemId, UserId, JoinedAt)` — somebody who took the task into work. The owner of a normal task never holds one; on a subtask everybody, owner included, opts in | Owned by a `TodoItem` → owns nothing |
| `UserTodoViewPreference` | `(ViewerId, TodoItemId)` with `HiddenByViewer`, `ViewerCategoryId`, `CompletedByViewer`, `CompletedByViewerAt`. The viewer's private opinion of somebody else's task | Owned by the viewer, not by the task → owns nothing |

A subtask is a `TodoItem` with `ParentTodoId` set. It belongs to the parent's owner regardless of
who added it, inherits the parent's category, `IsPublic` flag and share list, never carries a date,
and cannot itself have subtasks.

### Category — `planora_category`

| Entity | What it is | What owns it → what it owns |
|---|---|---|
| `Category` | A user's own label: name, description, colour, icon, display order, archived flag | Owned by a user (`UserId`) → owns its `SubCategories` through `ParentCategoryId` |

`Services/CategoryApi/Planora.Category.Domain/Entities/Category.cs`. The parent/child relation
exists in the domain; the product does not surface it — see
[What Planora Deliberately Does Not Do](#what-planora-deliberately-does-not-do).

### Collaboration — `planora_collaboration`

| Entity | What it is | What owns it → what it owns |
|---|---|---|
| `Comment` | Stored user comment/reply or auto-generated system event. A reply snapshots its target's type, id, author and a preview capped at 300 characters, plus a `ReplyToDeleted` flag. The Author's Note is synthesized from Todo's current description, not a stored genesis row | Associated with a task by `TaskId` alone, without a cross-database FK → owns nothing |

`Services/CollaborationApi/Planora.Collaboration.Domain/Entities/Comment.cs`. Every read and write
is authorised against the Todo service over gRPC, because this service cannot see the task.

### Messaging — `planora_messaging`

| Entity | What it is | What owns it → what it owns |
|---|---|---|
| `Message` | A direct message: subject, body, sender, recipient, `ReadAt`, `IsArchived`, and an `AttachmentUrls` JSON string that the API never populates | Owned by the sender/recipient pair → owns nothing |

### Realtime — `planora_realtime`

`Services/RealtimeApi/Planora.Realtime.Domain/Entities/`

| Entity | What it is | What owns it → what it owns |
|---|---|---|
| `Notification` | Durable notification record: recipient, title/body/type, task/actor UUIDs, read state and unique source event ID. Absent task/actor values use `Guid.Empty`, not null | Owned by a recipient; delivery reference is a value link without FK |
| `NotificationDelivery` | Delivery-state domain/schema scaffold with status, attempt count, delivery time and error; current runtime does not write these rows | Associated by notification/user UUIDs; no configured notification FK |

Persistence is conditional on `ConnectionStrings__RealtimeDatabase`. Without it the service still
runs and still pushes over SignalR, but nothing is stored and the read API returns empty.

### Across Services

| Concept | Meaning | Code |
|---|---|---|
| Integration event | A RabbitMQ-delivered message used for async cross-service work — task lifecycle, category deletion, friendship removal, account state | `BuildingBlocks/Planora.BuildingBlocks.Application/Messaging/Events/` |
| Outbox message | Persisted integration-event envelope dispatched by a five-second polling processor; Todo additionally signals it after saves. Some workflows make multiple commits, so atomicity is scoped to a save boundary | `BuildingBlocks/Planora.BuildingBlocks.Application/Outbox/`, `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Outbox/` |
| Inbox message | Optional replay-suppression record keyed by event and handler. Only Collaboration registers the bus inbox; effects and recording are not one atomic transaction | `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Inbox/`, `Messaging/RabbitMqEventBus.cs` |

The browser sees a flattened view of all of this: `frontend/src/types/todo.ts` folds the task, its
category, its author, its workers, and the viewer's own completion state into one `Todo` object,
and `frontend/src/types/auth.ts` does the same for the account, its sessions, and its friends.

## The Two Devices

Planora is used on a phone and on a desktop, and they are not the same product at different widths.
The phone is the device of the hands: somebody captures a thought while standing up and glances at
what is late, so every primary control sits in the bottom band the thumb can reach and capture is
one key or one tap away. The desktop is the device of the head: the same person sits down, plans,
and works a list, so the keyboard is the primary interface — a command palette, a cursor that moves
on `J`/`K`, priority on `1`–`5`, and a `?` map that prints every binding. The full model, including
the reachability bands and where the phone measurably runs out of room, is in
[`design-system.md` § The two devices](design-system.md#13-the-two-devices).

## Main User Scenarios

### Manage Personal Tasks

The user creates categories, creates todos, assigns category/priority/dates, filters active tasks, and views completed tasks. The frontend pages are `frontend/src/app/(app)/tasks/page.tsx`, `frontend/src/app/(app)/tasks/completed/page.tsx`, `frontend/src/app/(app)/dashboard/page.tsx`, and `frontend/src/app/(app)/categories/page.tsx`; backend behavior is in `TodosController.cs` and `CategoriesController.cs`.

Most of this is reachable without the mouse: `C` opens the New task panel and requests title focus on Dashboard or Tasks; on Categories it opens New category. `⌘K` / `Ctrl K` opens the command palette, whose creation entry is "New task"; from other routes it navigates to Tasks with a pending title request. The task list answers `J`/`K`, `G G`, `Shift G`, `Enter`, `Space`, `E`, `1`–`5`, `X`, and `Delete`. `?` prints the whole map. See [`features.md` § The keyboard over the task list](features.md#the-keyboard-over-the-task-list).

### Share Tasks With Friends

**Book the train** starts as a private task. The owner shares it with one
accepted friend. That friend opens the thread. While the thread is open,
the owner switches the task back to **Private**.

1. **Sharing.** Todo validates the selected friend against Auth and stores
   the share. The friend can contribute without becoming the owner.
   Choosing **All friends** instead would save a snapshot of the current
   audience. Someone who becomes a friend tomorrow would not be added by
   an ordinary title edit. See [the legacy exception](auth-security.md#frozen-all-friends-authorization).
2. **Withdrawal.** The owner clears the share. Subsequent reads use the
   [current audience](../Services/TodoApi/Planora.Todo.Application/Common/TodoAccessPolicy.cs).
   A friendship alone no longer qualifies. Collaboration asks Todo for
   permission before reading or writing comments.
3. **Open screens.** A former recipient can still receive a
   [content-free change signal](features.md#live-sync-and-branch-presence).
   On the branch page a failed access check with `403` replaces the editor
   with “This task isn't here.” Open search removes the match while checking
   access and ignores late copies of that row. A connection loss can delay
   the update. A transient `503` is not proof of withdrawal.
4. **Recovery.** On reconnect the branch and open search check again. They
   cannot recall a title someone has already seen. The permission boundary
   is the server check, independent of how fast the screen catches up.

The [API scenario](../frontend/e2e/frozen-audience.api.spec.ts) changes
friendship and checks both the former recipient and a remaining viewer.
It covers a different route to losing access than the switch to Private.
The [branch tests](../frontend/src/test/app/branch-page-edges.test.tsx)
supply a denial after an update or reconnect. The
[task-list tests](../frontend/src/test/app/todos-page.test.tsx) distinguish a
denial from a temporary outage. These checks cover separate parts of the flow.

### Hide A Shared Task

Hiding changes the viewer's own display. It leaves the task shared and
does not revoke permission. The default task list and detail response
mask a hidden shared task as `Hidden task` while preserving visual cues
and the viewer's category. The [command palette](design-system.md#search-visibility-and-input)
can request searchable content for tasks that this viewer may still read.
See [how the projections differ](features.md#task-read-surfaces).

Implementation:

- `Services/TodoApi/Planora.Todo.Application/Features/Todos/TodoViewerStateResolver.cs`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos/HiddenTodoDtoFactory.cs`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos/Commands/SetViewerPreference/SetViewerPreferenceCommandHandler.cs`
- `frontend/src/app/(app)/tasks/page.tsx`

### Restore A Browser Session

The frontend keeps user metadata and expiry times in session storage. The
access token lives in memory and the refresh token in an httpOnly cookie.
On reload the client normally needs that cookie to renew its session. A
temporary outage while opening a new tab should leave a draft in a working
tab intact. See [the two-tab check](frontend.md#two-tabs-one-draft).

Implementation:

- `frontend/src/store/auth.ts`
- `frontend/src/lib/auth-public.ts`
- `Services/AuthApi/Planora.Auth.Api/Controllers/AuthenticationController.cs`

## Current Boundaries

Confirmed service ownership:

- Auth owns users, roles, sessions, refresh tokens, login history, password history, friendships, audit logs, and auth-side outbox/inbox tables.
- Todo owns todo items/subtasks, tags, shares, workers and viewer preferences, and publishes lifecycle/notification/live-sync events via its outbox.
- Category owns categories.
- Messaging owns messages and messaging-side outbox/inbox tables.
- Collaboration owns stored user/system/reply comments, synthesizes the Author's Note from Todo and authorizes comment operations over gRPC; it never reads Todo's database.
- Realtime owns SignalR connection tracking/backplane and a conditional durable notification read-model; delivery/outbox tables are present but do not imply active delivery audit or event production.
- Gateway owns public routing and ingress-level JWT/rate/CORS behavior.

## What Planora Deliberately Does Not Do

The table distinguishes unsupported product surfaces from current implementation behavior.

| Not supported | How the code says so |
|---|---|
| **Anonymous task publishing.** | Feed, detail, branch and join require authentication. A non-owner needs current friendship and a stored share, except for the [legacy All friends fallback](auth-security.md#frozen-all-friends-authorization). |
| **A dark theme.** The product ships one palette | `frontend/src/app/globals.css` defines its tokens on `:root` only, with no `.dark` block and no `prefers-color-scheme` branch; `tailwind.config.ts` sets `darkMode: ["class"]` but no source file uses a `dark:` utility |
| **Restoring a deleted task.** Delete is final once the undo window closes | `TodosController` exposes `DELETE /{id}` and no inverse. `BaseEntity.Restore()` exists but nothing in the Todo service calls it, and the retention purge removes soft-deleted rows for good after `SoftDeleteGraceDays` |
| **Nested subtasks.** The tree is exactly two levels deep | `TodoItem.CreateSubtask` throws `BusinessRuleViolationException` when the parent is itself a subtask |
| **Category hierarchies in the product.** Categories are a flat list | `Category` carries `ParentCategoryId` and `SubCategories`, but `frontend/src/types/category.ts` has no parent field and no surface sets one |
| **Recurring tasks and reminders.** A task has dates, not a schedule | No recurrence rule, repeat field, or due-date notifier exists anywhere in `Services/TodoApi` |
| **File attachments on tasks or messages.** The only upload in the product is an avatar | `IFormFile` appears twice in the whole solution — the `UsersController.UploadAvatar` parameter and the `UploadAvatarCommand` that carries it, which are the two halves of one avatar upload; `Message.AttachmentUrls` is a column the API never writes |
| **A built-in analytics warehouse.** | Auth accepts a small allowlist of [product events](features.md#product-analytics-events) through structured logging. Storage and export depend on the configured logging pipeline. |

## Confirmed Limitations

| Limitation | Evidence |
|---|---|
| Fly.io templates and CD are committed, but current migration/container/secret prerequisites block a verified clean production rollout. | `deploy/fly/`, `.github/workflows/cd.yml`, [production.md](production.md) |
| Todo can initialize an empty database. Existing installations require compatible schema and migration history. | [Startup tests](../tests/Planora.UnitTests/Services/TodoApi/Infrastructure/TodoDatabaseStartupTests.cs), [database adoption](database.md#startup-and-schema-initialization) |
| No external analytics SDK/table was found; analytics events are allowlisted and logged through business logging. | `AnalyticsController.cs`, `IBusinessEventLogger.cs`, `frontend/src/lib/analytics.ts` |
| Realtime persistence is optional: without `ConnectionStrings__RealtimeDatabase` the service falls back to ephemeral SignalR pushes and an empty read API. | `Services/RealtimeApi/Planora.Realtime.Infrastructure/Persistence/RealtimeDbContext.cs`, `docker-compose.yml` |
| Durable notification recovery uses the read API; no hub reconnect replay or runtime delivery-audit writer exists. | `NotificationEventHandler.cs`, `NotificationHub.cs`, `NotificationService.cs` |
| Outbox/inbox naming does not imply exactly-once consumption or one transaction per handler; some multi-event writes commit separately. | [architecture.md](architecture.md#outbox-delivery-semantics) |
| Gateway route docs must include both canonical friendship route and legacy `/friendships` route because both are present in Ocelot and frontend code uses the legacy route. | `Planora.ApiGateway/ocelot.json`, `frontend/src/hooks/use-friends.ts` |
