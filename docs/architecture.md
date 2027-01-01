# Architecture

Planora is a microservice-oriented .NET 10 backend with a Next.js 16 frontend. The system uses database-per-service ownership, Ocelot for browser ingress, gRPC for synchronous service-to-service checks, RabbitMQ for asynchronous integration events, Redis for cache/backplane concerns, and PostgreSQL for persistent data.

<!-- contents:start -->
## Contents

- [System Diagram](#system-diagram)
- [Runtime Entry Points](#runtime-entry-points)
- [Service Boundaries](#service-boundaries)
- [Backend Layering](#backend-layering)
- [Browser Ingress](#browser-ingress)
- [Request Flow: Authenticated Todo List](#request-flow-authenticated-todo-list)
- [Request Flow: Login And Refresh](#request-flow-login-and-refresh)
- [Data Ownership And Integration](#data-ownership-and-integration)
- [API Response Model](#api-response-model)
- [Error Handling](#error-handling)
- [Security Architecture](#security-architecture)
- [Observability Architecture](#observability-architecture)
- [Health Probe Architecture](#health-probe-architecture)
- [Architecture Decisions](#architecture-decisions)
- [Known Architectural Risks](#known-architectural-risks)
- [Data Retention subsystem](#data-retention-subsystem)
<!-- contents:end -->

## System Diagram

```mermaid
flowchart LR
  Browser["Browser / Next.js UI\nfrontend/"] --> Gateway["API Gateway\nPlanora.ApiGateway"]

  Gateway --> Auth["Auth API\nusers, sessions, friendships"]
  Gateway --> Todo["Todo API\ntasks, shares, viewer prefs"]
  Gateway --> Category["Category API\nuser categories"]
  Gateway --> Collaboration["Collaboration API\ncomment timeline"]
  Gateway --> Messaging["Messaging API\ndirect messages"]
  Gateway --> Realtime["Realtime API\nSignalR hub + notification log"]

  Auth --> AuthDb[("PostgreSQL\nplanora_auth_db")]
  Todo --> TodoDb[("PostgreSQL\nplanora_todo")]
  Category --> CategoryDb[("PostgreSQL\nplanora_category")]
  Collaboration --> CollaborationDb[("PostgreSQL\nplanora_collaboration")]
  Messaging --> MessagingDb[("PostgreSQL\nplanora_messaging")]
  Realtime --> RealtimeDb[("PostgreSQL\nplanora_realtime")]

  Todo -. gRPC .-> Auth
  Todo -. gRPC .-> Category
  Collaboration -. gRPC .-> Todo
  Collaboration -. gRPC .-> Auth
  Messaging -. gRPC .-> Auth
  Realtime -. gRPC .-> Todo

  Auth --> Rabbit["RabbitMQ"]
  Todo --> Rabbit
  Category --> Rabbit
  Collaboration --> Rabbit
  Messaging --> Rabbit
  Rabbit --> Todo
  Rabbit --> Category
  Rabbit --> Collaboration
  Rabbit --> Realtime

  Auth --> Redis["Redis"]
  Todo --> Redis
  Category --> Redis
  Collaboration --> Redis
  Messaging --> Redis
  Realtime --> Redis
```

The gateway is deliberately absent from the Redis and RabbitMQ edges: it is a pure Ocelot
reverse proxy with an in-process rate limiter and no event bus, so `docker-compose.yml`
sets neither `ConnectionStrings__Redis` nor `RabbitMq__*` on it.

## Runtime Entry Points

| Entry point | Role | Code |
|---|---|---|
| Frontend | browser UI, auth state, API client, CSRF bootstrap | `frontend/src/app`, `frontend/src/lib/api.ts`, `frontend/src/store/auth.ts` |
| Gateway | Ocelot routing, JWT validation, rate limiting, health, CORS | `Planora.ApiGateway/Program.cs`, `Planora.ApiGateway/ocelot*.json` |
| Auth API | authentication, users, sessions, roles, friendships, analytics | `Services/AuthApi/Planora.Auth.Api/Program.cs`, `Controllers` |
| Todo API | todos, sharing, hidden state, viewer categories | `Services/TodoApi/Planora.Todo.Api/Program.cs`, `Controllers/TodosController.cs` |
| Category API | category CRUD and category gRPC | `Services/CategoryApi/Planora.Category.Api/Program.cs` |
| Messaging API | direct message HTTP/gRPC | `Services/MessagingApi/Planora.Messaging.Api/Program.cs` |
| Collaboration API | user/system/reply timeline, synthesized Author's Note and comment notifications | `Services/CollaborationApi/Planora.Collaboration.Api/Program.cs`, `Controllers/CommentsController.cs` |
| Realtime API | SignalR notification hub and notification controllers | `Services/RealtimeApi/Planora.Realtime.Api/Program.cs` |

## Service Boundaries

| Service | Owns | Does not own |
|---|---|---|
| Auth | users, roles, user roles, refresh tokens, login history, password history, friendships, friend codes, audit logs, auth outbox/inbox | todos, categories, messages |
| Todo | todo items, tags, todo shares, viewer preferences, task statistics, personal focus journals and weekly plans, task-lifecycle outbox | user profiles, category definitions, friendship source of truth, comment timeline |
| Category | categories | todo assignments beyond category id references |
| Messaging | messages, direct chats, threads, read positions and messaging outbox/inbox | friendship ownership, task titles and task access |
| Collaboration | stored user/system/reply comments, synthesized task description, notification/sync outbox and active inbox | task aggregate, task access rules (delegated to Todo via gRPC), friendship source of truth |
| Realtime | SignalR connections, notification fan-out, Redis backplane, conditional durable notification read-model (`planora_realtime`) | task/comment aggregates; sync signals carry IDs/actions, while notification payloads carry title/message previews |
| Gateway | public route mapping and ingress concerns | domain rules |

### Task statistics and access boundaries

Todo computes the current archive on demand over the same ownership and
visibility rules as the task list. This keeps reopening, hiding and deletion
visible on the next read. An opaque, account-bound snapshot ties details to
that report. A changed set requires a new read. No historical completion
events are reconstructed from the current task row. Product telemetry in
Auth is independent and never supplies counts to the dashboard.

Focus records explicit timer actions and a user-selected weekly plan in Todo.
Messaging holds references to task IDs. Todo checks access when resolving
those references. A conversation belongs to a particular friendship.
An invitation in a chat cannot grant access to an existing task. Messaging
uses the `ResolveChatTaskCards` RPC in Todo to resolve eligible cards.
The `messaging.user-deleted` subscription handles account erasure for
direct conversations. Keep the subscription active during schema rollouts.

## Backend Layering

Most backend services follow this shape:

```text
Api
  Controllers, Program.cs, gRPC services
Application
  CQRS commands/queries, validators, DTOs, handlers, mappings
Domain
  entities, value objects, domain events, enums, domain exceptions
Infrastructure
  EF Core DbContext/configurations/repositories, external clients, event handlers
```

Shared primitives live in `BuildingBlocks`:

| Building block | Purpose |
|---|---|
| `Planora.BuildingBlocks.Domain` | `Result`, `Error`, base entities, domain exceptions |
| `Planora.BuildingBlocks.Application` | CQRS abstractions, pagination, validation behavior, business event logging interface |
| `Planora.BuildingBlocks.Infrastructure` | middleware, repositories, logging, Redis/RabbitMQ, outbox/inbox, JWT extensions, health helpers |

## Browser Ingress

Every browser request reaches exactly one origin — the gateway (`http://127.0.0.1:5132`
locally, `http://api-gateway:80` inside Compose). Nothing else is meant to be reachable from a
browser; the Compose port publications for the services themselves are `127.0.0.1`-bound
development conveniences.

### Route prefixes

`ocelot.json` (local) and `ocelot.Docker.json` (Compose) hold the same route set against
different downstream hosts. The prefix is what the frontend's `getApiBaseUrl()` appends to:

| Upstream prefix | Downstream | Auth |
|---|---|---|
| `/auth/api/v1/auth/{…}` | Auth `/api/v1/Authentication/{…}` | anonymous — this is where login, refresh and the CSRF token live |
| `/auth/api/v1/users/{…}`, `/friendships`, `/auth/api/v1/analytics/{…}` | Auth | `Bearer` (except `users/verify-email`, which arrives from an email link) |
| `/avatars/{…}` | Auth static files | anonymous |
| `/categories/api/v1/{…}` | Category | `Bearer` |
| `/todos/api/v1/{…}` | Todo | `Bearer` |
| `/collaboration/api/v1/{…}` | Collaboration | `Bearer` |
| `/messaging/api/v1/{…}` | Messaging | `Bearer` |
| `/realtime/api/v1/{…}` | Realtime | `Bearer` |
| `/realtime/{…}` | Realtime, `DownstreamScheme: ws` | `Bearer` |
| `/{service}/health` | that service's `/health` | anonymous |

The gateway validates issuer, audience, lifetime and signature itself, and the downstream
service validates the same token again — the gateway is a convenience, never the only check.
`/health*` is short-circuited with an inline `200` **before** `UseOcelot()`, because Ocelot's
terminal middleware owns the pipeline and has no downstream route for the gateway's own probes.

### Throttling and the Ocelot rate-limiter trap

Edge throttling is the ASP.NET Core rate limiter in `Program.cs`, not Ocelot's per-route
`RateLimitOptions` — every route in both ocelot files carries `EnableRateLimiting: false`.
Ocelot 24.x partitions by a `ClientId` request header and fail-closes with `503` when that
header is absent, which it always is for browser traffic; enabling it rejected every login,
refresh and SignalR connection. Two chained one-minute fixed windows replace it:
250 requests/minute for every gateway request, keyed as `u:<sub>` for a validated JWT
(or `NameIdentifier`), otherwise `ip:<RemoteIpAddress>`; and 60 requests/minute per IP
under `/auth/api/v1/auth` (`OPTIONS` bypasses that second window). The gateway invokes
`UseRateLimiter()` after `UseAuthentication()` and before Ocelot. Its counters are process-local.

All six services also limit after authentication, using the same user/IP partition resolver.
Before this ordering, users behind the gateway shared its IP bucket and could reach 429
within 15–30 seconds. Each service now has its own global 250/minute budget per partition.
With `RateLimiting:Backend=Redis`, replicas share
`planora:rl:<service>:global:<partition>` and `planora:rl:<service>:<policy>:<partition>` keys;
different services no longer pool the former unscoped 100/minute global allowance.
The service scope defaults to the lower-case application name, such as `planora.todo.api`,
and can be overridden with `RateLimiting:Scope`. In-memory service counters are process-local.
See [auth-security.md](auth-security.md#rate-limiting) for all named policy limits.

Gateway and service rejections return `429` with `Retry-After` and JSON
`{ "error": "Too many requests. Please try again later.", "retryAfter": <seconds> }`.
Both values use the rejecting lease's remaining-window metadata, rounded up to whole seconds
(at least 1), with 60 as the fallback when metadata is missing or non-positive.

Anonymous and gateway auth partitioning depend on seeing the real client IP. `UseForwardedHeaders` is registered
**only** when `ForwardedHeaders:KnownProxies` is non-empty: unconditional trust would let any
client spoof `X-Forwarded-For` and poison another user's bucket, while ignoring the header
behind an edge proxy collapses every client into one bucket. Outside Development with an empty
proxy list the gateway logs a warning at boot. Gateway and Auth reject malformed entries at
startup, including CIDR ranges. Both limit forwarding to one hop. Auth keeps the framework's
loopback defaults for a gateway on the same host.

### CORS

Two policies. `Production` is `WithOrigins(Cors:AllowedOrigins)`. The development `AllowAll`
policy accepts the configured origins plus any loopback or RFC1918 private-LAN origin, so a
phone on the same Wi-Fi can open the app at the host's LAN IP. It is a bounded predicate, not
`AllowAnyOrigin()` — that combination is rejected by browsers alongside `AllowCredentials()`,
which both policies set because the refresh cookie needs it.

### CSRF

The double-submit pair is a readable `XSRF-TOKEN` cookie and an `X-CSRF-Token` header that must
match, checked on `POST`/`PUT`/`DELETE`/`PATCH`. Requests with an `application/grpc*`
content type are exempt: the defence protects browser cookie flows, and the exemption is keyed
on content type rather than the old path-plus-HTTP/2 heuristic, which browsers could satisfy.
The mechanism is [ADR-0003](DECISIONS/0003-csrf-double-submit.md); the frontend half — token
bootstrap, the shared in-flight fetch, the single `403` retry — is in
[`frontend.md`](frontend.md) § 4 and `lib/csrf.ts`.

`app.UseCsrfProtection()` is currently registered in **Auth, Category, Todo, Collaboration and
Messaging**. Realtime and the gateway do not register it. [ADR-0005](DECISIONS/0005-csrf-coverage-bounded-to-auth-api.md)
preserves the earlier narrower decision and records the current implementation separately.
The refresh-cookie path remains scoped to Auth's `/auth/api/v1/auth` path.

### CSP and per-request rendering

`frontend/src/proxy.ts` (Next.js 16's proxy, formerly `middleware.ts`) mints a fresh nonce per
request, sets the CSP on both the
**request** headers (Next.js reads it there to stamp the nonce onto its own inline bootstrap
scripts) and the **response** headers (the browser enforces it). Production `script-src` is
`'self' 'nonce-…'` with no `'unsafe-inline'`; `style-src` keeps `'unsafe-inline'` because
Tailwind and Next.js inject critical CSS as inline `<style>` during SSR. In production,
`connect-src` and `img-src` both carry the build-time API origin plus, for a loopback or private-LAN viewer, the
gateway on the host the page was opened from — which is what `getApiBaseUrl()` will actually
dial, and is not necessarily the origin baked at build time. `connect-src` additionally carries
each of those origins in its `ws://`/`wss://` form, because the SignalR hub is reached over a
WebSocket. Production `img-src` is `'self' data:` and those gateway origins and nothing else:
`next/image`'s optimizer serves from `'self'` and fetches only the API host (`remotePatterns`), so a
blanket `https:` added no image, only a way to leak data through an injected `<img>`. Development
keeps `https: http:` for avatars on any local host.

A nonce only works on HTML rendered per request, so `export const dynamic = "force-dynamic"` is
declared once, in `frontend/src/app/layout.tsx`, and cascades to the whole App Router. It is the
only such declaration in the tree — there are no per-segment overrides. The cost (no static
optimisation, no CDN HTML caching) and the sunset condition (hash-based CSP) are
[ADR-0006](DECISIONS/0006-force-dynamic-and-csp-nonce.md). The consequences for component
authors — two renders, no unpinned locale, no `Date.now()` in render — are in
[`frontend.md`](frontend.md) § 2.

## Request Flow: Authenticated Todo List

```mermaid
sequenceDiagram
  participant UI as Next.js UI
  participant API as frontend/src/lib/api.ts
  participant GW as Ocelot Gateway
  participant Todo as Todo API
  participant Auth as Auth gRPC
  participant Cat as Category gRPC
  participant DB as Todo DB

  UI->>API: GET /todos/api/v1/todos
  API->>GW: Authorization: Bearer access_token
  GW->>Todo: /api/v1/todos
  Todo->>Auth: GetFriendships(userId)
  Todo->>DB: Query own + public/direct-shared friend todos
  Todo->>DB: Load UserTodoViewPreference
  opt Viewer categories
    Todo->>Cat: Resolve personal labels by owner and category ID
  end
  opt Visible author hints
    Todo->>Cat: Resolve author labels by owner and category ID
  end
  Todo-->>GW: PagedResult<TodoItemDto>
  GW-->>API: JSON response
  API-->>UI: parsed data
```

The active list sorts in PostgreSQL before applying the page limit. A bounded
lateral join checks whether any share exists for each task. Its first key is
deterministic across the split reads for tags, shares and workers. The check
affects ordering only. Visibility still requires the existing access policy.

For each page, Todo resolves personal categories and author hints separately.
An empty group makes no call. A single pair uses `GetCategoryById`. For two to
100 distinct pairs, `GetCategoryLabels` matches both owner and category ID
in one read. A masked task needs no author lookup. Missing labels leave the
corresponding fields empty and never substitute the other user's category.
Optional label requests on a list page share a two-second timeout, including
fallback calls. The viewer's selection is resolved first. If time runs out,
Todo preserves category IDs, fields already resolved and the page itself.
Caller cancellation still ends the entire read. This timeout does not apply
to access checks or category validation on writes.

Deploy Category before Todo. Only the gRPC `Unimplemented` response from an
older Category server permits fallback to per-item reads. A timeout, throttle
or permission failure cannot trigger that fallback. The client preserves
caller cancellation. No public HTTP contract or schema change is required.

Code:

- `frontend/src/app/(app)/tasks/page.tsx`
- `frontend/src/lib/api.ts`
- `Services/TodoApi/Planora.Todo.Api/Controllers/TodosController.cs`
- `Services/TodoApi/Planora.Todo.Application/Features/Todos/Queries/GetUserTodos/GetUserTodosQueryHandler.cs`
- `GrpcContracts/Protos/auth.proto`
- `GrpcContracts/Protos/category.proto`

## Request Flow: Login And Refresh

```mermaid
sequenceDiagram
  participant UI as Auth UI
  participant PublicClient as auth-public.ts
  participant Auth as Auth API
  participant Store as Zustand auth store

  UI->>PublicClient: GET csrf-token
  PublicClient->>Auth: POST login + X-CSRF-Token
  Auth-->>PublicClient: access token JSON + Set-Cookie refresh_token
  PublicClient->>Store: set access token in memory
  Store->>Store: persist user metadata, not raw token

  UI->>Auth: protected API call through main client
  Auth-->>UI: 401 when access token expires
  UI->>PublicClient: POST refresh + CSRF + httpOnly cookie
  Auth-->>PublicClient: new access token + rotated refresh cookie
```

Startup uses `getCsrfToken()` to reuse an existing readable CSRF cookie, and the CSRF helper shares concurrent token fetches. `auth-public.ts` also serializes concurrent refresh calls and retries one CSRF `403` with a fresh readable token so page reloads do not race CSRF or refresh-token rotation.

Code:

- `Services/AuthApi/Planora.Auth.Api/Controllers/AuthenticationController.cs`
- `frontend/src/lib/auth-public.ts`
- `frontend/src/store/auth.ts`
- `frontend/src/lib/csrf.ts`
- `docs/DECISIONS/0002-http-only-refresh-cookies.md`
- `docs/DECISIONS/0003-csrf-double-submit.md`

## Data Ownership And Integration

### Synchronous gRPC

gRPC contracts are in `GrpcContracts/Protos`.

Auth, Todo, Category, Messaging and Realtime map a gRPC server (`app.MapGrpcService<…>`);
Collaboration does not. Only three of the contracts
have an in-repo caller. `messaging.proto` and `realtime.proto` are served and never dialled —
the notification path to Realtime runs over RabbitMQ, not gRPC.

| Contract | Served by | Called by | Used for |
|---|---|---|---|
| `auth.proto` | Auth API | Todo, Collaboration, Messaging | friendship checks, batched user profiles and avatars |
| `category.proto` | Category API | Todo | category lookup and ownership validation |
| `todo.proto` | Todo API | Collaboration, Realtime | task access rules, subtask reply targets |
| `messaging.proto` | Messaging API | — | no in-repo client |
| `realtime.proto` | Realtime API | — | no in-repo client |

Every client is wired with `ServiceKeyClientInterceptor` and every server with
`ServiceKeyServerInterceptor`, so a call without the shared `x-service-key` is rejected
`Unauthenticated` and counted on `planora.grpc.unauthenticated{reason}` (INV-COMM-2).

Confirmed cross-service checks:

- Todo checks friendship through Auth before exposing public/direct-shared friend todos or accepting shared users.
- Todo asks Category for category metadata and ownership. Page reads use up to two bounded lookups on matching service versions.
- Collaboration authorises every comment read/write through `TodoService.CheckTaskCommentAccess` (owner / shared / public + friendship), so it never reads Todo's database (INV-OWN-1) and never duplicates the sharing rules.
- Collaboration validates **subtask reply targets** through `TodoService.GetSubtaskBrief` (exists / not deleted / child of exactly this task) and snapshots the returned title + author on the reply — the parent/child check stays where the task aggregate lives (INV-OWN-1), and the client can never forge a quote.
- Collaboration batch-fetches current names/avatar URLs from Auth (`GetUserProfilesBatch` gRPC) when serving comment threads. Live enrichment is wrapped by `CachingUserService` (in-memory, 60 s TTL), bounding profile staleness.
- Todo batch-fetches subtask author identity (name + avatar) from Auth (`GetUserProfilesBatch`) when listing subtasks, so the branch's subtask cards show a live byline; the lookup is failure-tolerant (labels go empty, the read never fails).
- Realtime authorises every branch-room join through the same `TodoService.CheckTaskCommentAccess`
  before adding the connection to the `task:{id}` group, and fails closed on an unknown or
  unauthorised id, so a client cannot subscribe its way into a task it may not read.
- Messaging calls `AuthService.AreFriends` in `SendMessageCommandHandler` before accepting a
  direct message, so the friendship rule stays in Auth rather than being copied into Messaging.

### Asynchronous RabbitMQ

RabbitMQ contracts (`IEventBus`, `IIntegrationEventHandler`, `IntegrationEvent`) live in
`BuildingBlocks/Planora.BuildingBlocks.Application/Messaging`, the integration-event types in
`.../Messaging/Events`. The RabbitMQ implementation (`RabbitMqEventBus`,
`RabbitMqConnectionManager`) and the connection lifecycle are in
`BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Messaging`; the outbox drainer is next
door in `.../Infrastructure/Outbox`. Subscriptions are registered explicitly in each service's
`Program.cs`:

| Subscriber | Event |
|---|---|
| Todo API | `CategoryDeletedIntegrationEvent`, `UserDeletedIntegrationEvent`, `FriendshipRemovedIntegrationEvent` |
| Category API | `UserDeletedIntegrationEvent` |
| Collaboration API | `TaskCreatedIntegrationEvent`, `TaskActivityIntegrationEvent`, `TaskDeletedIntegrationEvent`, `SubtaskDeletedIntegrationEvent`, `UserDeletedIntegrationEvent` |
| Realtime API | `NotificationEvent`, `RealtimeSyncIntegrationEvent`, `TaskDeletedIntegrationEvent`, `SubtaskDeletedIntegrationEvent`, `UserDeletedIntegrationEvent` |

Auth and Messaging subscribe to nothing; they are publishers only.

Handlers are registered by their **concrete** type, not by `IIntegrationEventHandler<T>`.
`RabbitMqEventBus` resolves the handler captured at `SubscribeAsync<TEvent, THandler>` with
required DI resolution. A missing handler fails delivery and follows retry/dead-letter handling;
it is not acknowledged as a successful no-op.

Each subscription supplies a stable ID such as `todo.user-deleted` or
`collaboration.user-deleted`. Its durable quorum queue is `planora.<subscriptionId>.v1`,
with an independently bound quorum `.dlq`. Distinct service subscribers receive independent
copies instead of competing on an event-named queue. Quorum dead-letter transfer uses
`at-least-once` and `reject-publish`; verifying broker support, migrating old queues/backlogs
and reconciling historical effects remain deployment gates. See the
[broker transition checks](OPERATIONS.md#broker-transition-checks).

Publishers via outbox:

- Auth queues `UserDeletedIntegrationEvent` atomically with account soft-deletion through its outbox. Removing a friend marks all accepted rows of that pair removed and stages one `FriendshipRemovedIntegrationEvent` in the same Auth commit. The outbox processor retries failed delivery. Todo consumes the event to revoke pair shares and worker slots.
- Category publishes `CategoryDeletedIntegrationEvent` from the category domain-event handler, so Todo can detach the tasks that referenced it.
- Todo publishes `TaskCreated` / `TaskActivity` / `TaskDeleted` / `SubtaskDeleted` on task lifecycle (create, duplicate, complete/start/leave, delete) — these drive the Collaboration timeline instead of the old in-transaction comment writes.
- Todo publishes `NotificationEvent` through `NotificationFanout`, which excludes the actor who triggered the change so nobody is notified of their own action.
- Collaboration publishes `NotificationEvent` per participant when a comment is added; Realtime delivers it over SignalR.
- Messaging publishes `NotificationEvent` to the recipient when a message is sent; the row is written to the Messaging outbox in the same transaction as the message (it does not publish straight to the broker), and the shared `OutboxProcessor` ships it to Realtime.
- Todo and Collaboration publish `RealtimeSyncIntegrationEvent` on every task/comment mutation; Realtime fans it out over SignalR for live UI sync (see below).
- The Todo retention policy republishes `TaskDeletedIntegrationEvent` under a system actor id when it auto-deletes a long-completed task, so the cascade into Collaboration and Realtime is the same one a user delete takes.

### Outbox delivery semantics

Every service has an `OutboxMessages` table, and Auth, Todo, Category, Messaging and
Collaboration run the shared `OutboxProcessor`. Realtime currently consumes and persists
notifications; its outbox schema has no runtime producer/drainer registration.

The processor reads up to 20 rows per pass, publishes persistent messages with publisher
confirms and `mandatory: true`, then marks the row Processed. Auth and Todo additionally wake the
processor with `OutboxSignal`; otherwise the idle polling cadence is five seconds. An
accepted broker publish followed by a crash before the processed save can be repeated:
delivery is **at least once**, subject to the finite retry/dead-letter policy.

Transaction boundaries differ by workflow:

| Producer | Actual persistence boundary |
|---|---|
| Todo create, duplicate, subtask creation, update, delete, join and leave | Business changes and the complete lifecycle/notification/sync event set are tracked with `StageAsync` and persisted by one owner `SaveChangesAsync`. Subtask creation also touches its parent in that save. Other command paths require their own boundary review. |
| Todo friendship removal | Targeted share/worker removal, a monotonic aggregate touch and thin sync events are staged in one owner save. Stale edits on selected aggregates conflict through `xmin`; cross-generation events and late joins on unselected legacy rows remain open boundaries. |
| Collaboration add/update/delete comment | Comment mutation and complete branch-sync/notification fan-out are staged before one owner save. Cross-service profile/access calls do not make the later consumer inbox write atomic. |
| Messaging send | Message is tracked before the outbox add; that add saves the message and its notification row together. |
| Category deletion | `CategoryDbContext.SaveChangesAsync` maps each category deletion to an outbox message before saving. The soft delete and the message commit together. On failure it detaches the staged message and keeps the domain event for retry. The post-save dispatcher skips category deletions. |
| Auth account deletion | Auth locks the owner and stages `UserDeletedIntegrationEvent` with the soft delete and deactivation. The transaction writes both changes, then updates the Redis security stamp before SQL commit. A failed stamp write rolls back SQL. A later commit failure can leave the new stamp in Redis. Best-effort avatar cleanup runs after commit. |

Only Collaboration registers `IInboxRepository` for bus deduplication. Auth/Messaging have
inbox tables but no active subscribers, and Todo/Category/Realtime do not register the bus
inbox. `RabbitMqEventBus` derives a GUID from SHA-256 of `(event ID, handler full name)`,
checks for that key, invokes the handler, then records it. Inbox check/insert failures are
logged and processing continues without deduplication. Effects and inbox recording are
separate commits, so concurrent deliveries and crashes can repeat side effects; this is
not an exactly-once guarantee. Handler replay safety remains necessary.

For a nonempty event ID, the Collaboration timeline derives the system comment
ID from the task and event under a separate namespace. The task lock serializes
checks and inserts, including a retry before the bus receipt exists. A shared
account lock and a fresh check for a local erasure receipt prevent new activity
for a known erased actor while that receipt exists. Previously saved system
text has no actor link. Legacy rows with random IDs cannot be matched by text.

For the five Collaboration subscriptions above, new processed bus receipts
keep the key, type, status and timestamps with `{}` as the body. Pending and
failed messages keep their payload. This does not rewrite existing receipts.

With persistence enabled, [NotificationStore](../Services/RealtimeApi/Planora.Realtime.Infrastructure/Services/NotificationStore.cs)
saves a unique `SourceEventId` and a pending delivery together. The
[consumer](../Services/RealtimeApi/Planora.Realtime.Application/Handlers/NotificationEventHandler.cs)
then sends outside the transaction and marks the pending delivery complete after
SignalR accepts it. This records server acceptance, not receipt by a device.
On broker redelivery a matching pending entry retries with the stored notification
ID, current read state and `isReplay`. A completed entry or a legacy notification
without a pending entry skips the push. A lost acknowledgement can cause duplicate
delivery. On reconnect clients refresh durable state through the authorized read API.

`OutboxMessage.MarkAsFailed` budgets three failures. The first two set retry timestamps
one/five minutes ahead and return the row to Pending. The shared processor and canonical repository
select Pending rows only when `NextRetryUtc` is absent or due, so the backoff is enforced; Failed rows
are selected when their retry is due. The third failure dead-letters the row for operator replay.
An unresolved event type or null deserialization result is dead-lettered immediately.
Broker consumer failures requeue once and then route to `planora-eventbus-dlx`; malformed
JSON is dead-lettered immediately. Replay of terminal rows is an operator action.

The processor runs a recovery sweep at the start of each pass. Its predicate
selects Processing rows whose `UpdatedAt ?? CreatedAt` is older than five minutes
and calls `ReclaimForRetry`, consuming the retry budget. These transitions do not
update the timestamp, so this is **not five minutes measured from the claim**.
An old row can qualify immediately after entering Processing, while a recently
created row is measured from creation. Combined with the lack of an atomic claim,
the configured lease does not establish safe multi-instance recovery.

The processor's `SELECT` of pending/failed rows is **claim-free**, which assumes **one active
`OutboxProcessor` instance per service database**. Running two instances of the same
service would have both drain the same `Pending` rows and double-publish; consumers without
transactional deduplication can repeat side effects. To scale a service horizontally while keeping a single logical
drainer, claim each batch atomically before processing — e.g. `SELECT … FOR UPDATE SKIP LOCKED` or a
guarded `UPDATE … SET Status = Processing … RETURNING` — so every row is owned by exactly one worker.
This is called out in `OutboxProcessor.ProcessOutboxMessagesAsync`.
The [sanitized topology preflight](../tools/outbox/README.md) checks a proposed single-processor
inventory and stop-before-start rollout. It does not discover live ownership or enforce
exclusivity; current deployment settings must not be treated as proof of that precondition.

### Live UI sync (SignalR)

Every client holds one SignalR connection to the unified hub (`/hubs/notifications`, reached as
`/realtime/hubs/notifications` through the gateway, WebSockets with the JWT in `?access_token=`).
The client builds that URL from `getApiBaseUrl()` and connects with `skipNegotiation: true` and
`transport: WebSockets`, so there is no negotiate round-trip and the token can only travel in the
query string — a browser cannot set an `Authorization` header on a WebSocket. The hub multiplexes
four streams over that one socket:

| Stream | Server → client | Mechanism |
|---|---|---|
| Notifications | `ReceiveNotification` | per-user `user:{id}` group, from `NotificationEvent` |
| Feed sync | `TaskFeedChanged` | per-user `user:{id}` group, from `RealtimeSyncIntegrationEvent` (feed scope) |
| Branch sync | `BranchChanged` | per-task `task:{id}` room, from `RealtimeSyncIntegrationEvent` (branch scope) |
| Typing | `UserTyping` / `UserStoppedTyping` | per-task room, ephemeral (never persisted) |

The notification read-model is **durable when `RealtimeDatabase` is configured**: RealtimeApi
persists each `NotificationEvent` before pushing. The UI can query unread counts (`/notifications/summary`) for per-card
dots, per-branch badges and the header bell. The actor who triggered an event is always excluded by
the producer (`NotificationFanout`), and the author-only review milestones (`task.review` /
`task.participants_done`) fire when every collaborator has finished. See `docs/features.md` →
Realtime Notifications. The hub does not replay missed toasts on reconnect; durable
read recovery and live push delivery are distinct. Without a database the service uses
`NullNotificationStore` and an empty read store, with ephemeral push and no deduplication.

`RealtimeSyncIntegrationEvent` carries the feed audience (resolved by the producing service: owner +
shared-with + the owner's accepted friends when public) and/or a branch task id. RealtimeApi only
routes — it makes no authorization decision. Branch rooms are joined via the hub's `JoinTask`, which
authorizes against TodoApi's `CheckTaskCommentAccess` gRPC and fails closed. Payloads are thin
id+action signals; the client refetches through authorized endpoints to reconcile, so a signal never
carries readable content. The Redis backplane fans group sends across all RealtimeApi instances.

Code: `Services/RealtimeApi/Planora.Realtime.Infrastructure/Hubs/NotificationHub.cs`,
`Services/RealtimeApi/Planora.Realtime.Infrastructure/Services/RealtimeBroadcaster.cs`,
`Services/RealtimeApi/Planora.Realtime.Application/Handlers/RealtimeSyncEventHandler.cs`,
`frontend/src/lib/realtime/client.ts` + `hooks.ts`.

Code:

- `Services/TodoApi/Planora.Todo.Api/Program.cs`
- `Services/CategoryApi/Planora.Category.Api/Program.cs`
- `Services/CollaborationApi/Planora.Collaboration.Api/Program.cs`
- `Services/RealtimeApi/Planora.Realtime.Api/Program.cs`
- `BuildingBlocks/Planora.BuildingBlocks.Application/Messaging` (contracts + events)
- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Messaging` (RabbitMQ implementation)

## API Response Model

Backend handlers commonly return `Result<T>` or `PagedResult<T>`. `ResultToActionResultFilter` converts some `Result` values to HTTP responses, while some controllers return raw `Ok(result)` directly.

Frontend code handles both direct values and wrapped responses:

- `frontend/src/lib/api.ts:parseApiResponse`
- `frontend/src/types/category.ts:toCategoryList`

This matters for API consumers: category list responses are returned as a wrapper from `CategoriesController.GetCategories`, while some auth endpoints return anonymous JSON objects directly.

## Error Handling

Most services use `UseEnhancedGlobalExceptionHandling()`, which maps exceptions into a structured `ApiResponse<object>.Failed(...)` JSON response.

Important mappings:

| Exception/status | Response behavior |
|---|---|
| validation exception | `400` |
| domain exception | mapped by domain exception context |
| unauthorized access exception | `401` |
| timeout / external HTTP timeout | `503` |
| gRPC `NotFound` | `404` |
| gRPC `PermissionDenied` | `403` |
| gRPC `Unavailable` / `ResourceExhausted` | `503` |
| EF concurrency exception | `409` |
| operation canceled | `499` |

Code:

- `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Middleware/EnhancedGlobalExceptionMiddleware.cs`
- `tests/Planora.ErrorHandlingTests`

## Security Architecture

Security is split across frontend, gateway, and services:

- access token is kept in memory by `frontend/src/store/auth.ts`;
- refresh token is an httpOnly SameSite Strict cookie set by Auth API;
- state-changing browser requests require double-submit CSRF;
- each service validates JWT issuer/audience/signature locally;
- gateway validates bearer tokens for protected routes;
- CORS uses explicit origins with credentials;
- security headers are set by backend middleware and frontend `next.config.js`;
- passwords are hashed through PBKDF2 (HMAC-SHA512, 210,000 iterations) and checked with configurable strength rules.

The ingress half of this — routes, rate limits, CORS, CSRF scope, CSP — is
[Browser Ingress](#browser-ingress) above. The client half, and the three auth invariants it
must not relax, is [`frontend.md`](frontend.md) § 3.

Detailed security documentation: [`auth-security.md`](auth-security.md).

## Observability Architecture

Services use the shared telemetry extension for OTel registration. Shared Serilog wiring is used by five domain services; Auth and gateway configure logging separately. The pipeline is **safe-by-default**: if no OTLP endpoint is configured, the spans and metrics are still produced in-process but no exporter is registered, so there are no background connections, no log noise, and no need to reconfigure environments before merging telemetry-related changes.

- **Tracing pipeline** — `BuildingBlocks.Infrastructure.Logging.TelemetryConfiguration.AddPlanoraTelemetry(IConfiguration, defaultServiceName)` registers ASP.NET Core request tracing (with a `/health*` filter that suppresses probe noise), HttpClient tracing (covers gRPC-over-HTTP/2 transport), and Entity Framework Core tracing. The wildcard `Planora.*` subscription auto-discovers any service-defined `ActivitySource`.
- **Metrics pipeline** — same extension wires ASP.NET Core request metrics, HttpClient metrics, and .NET runtime metrics (GC, threadpool, exceptions, working set). Custom counters and histograms published through `BuildingBlocks.Infrastructure.Observability.PlanoraMetrics` (Meter name `Planora.BuildingBlocks`) are auto-discovered through the same wildcard.
- **Custom Planora instruments** (`PlanoraMetrics.cs`):
  - `planora.csrf.rejections{reason}` — populated by `CsrfProtectionMiddleware`. Reasons: `missing_header`, `missing_cookie`, `mismatch`.
  - `planora.grpc.unauthenticated{reason}` — populated by `ServiceKeyServerInterceptor`. Reasons: `missing_key`, `short_key`, `mismatch`.
  - `planora.outbox.messages{outcome}` — populated by `OutboxProcessor`. Outcomes: `processed`, `failed`, `type_not_found`, `deserialize_failed`, `retry_exhausted`, `reclaimed_stuck` (rows recovered from a stranded `Processing` state by the crash-recovery sweep).
  - `planora.outbox.batch.duration` (histogram, seconds) — wall-clock per outbox pass.
  - `planora.outbox.message.age` (histogram, seconds) — `now - OccurredOnUtc` at the moment the processor picks the row up; the canonical backpressure signal.
  - `planora.retention.*`, `planora.avatar.*` and `planora.cache.operations` are declared in the same file; the full instrument catalogue and the dashboards built on it are in [`observability.md`](observability.md).
- **Resource attributes** — every span and metric carries `service.name`, `service.version` (from the entry-assembly version), `service.instance.id` (machine hostname), `service.namespace=planora`, and `deployment.environment` (from `ASPNETCORE_ENVIRONMENT`).
- **Configuration keys** — `OpenTelemetry:OtlpEndpoint` (or the standard `OTEL_EXPORTER_OTLP_ENDPOINT` env var), `OpenTelemetry:ServiceName` / `ServiceVersion`, `OpenTelemetry:ConsoleExporter:Enabled` (debug only), `OpenTelemetry:Tracing:Enabled` / `Metrics:Enabled` (kill switches), `OpenTelemetry:Tracing:CaptureDbStatementText` (PII control on EF SQL capture). Full catalogue in [`configuration.md`](configuration.md).
- **Logs** — Serilog enrichers from `BuildingBlocks.Infrastructure.Logging` populate `CorrelationId`, `SpanId`, `OperationName`, `UserId`, and `ServiceName` on every log line.
- **Client errors** — the web client reports uncaught errors, unhandled rejections and caught crashes to Auth's `POST /api/v1/client-errors`, which logs each as one warning line with the client's digest and stack; the report's `traceparent` ties it to the request's trace.

## Health Probe Architecture

Every service and the Gateway publish three health-probe endpoints through a single extension `BuildingBlocks.Infrastructure.Extensions.HealthCheckExtensions.MapPlanoraHealthEndpoints(IEndpointRouteBuilder)`:

| Endpoint | Tag matched | Orchestrator action on failure |
|---|---|---|
| `/health/live` | `live` (vacuously healthy when no `live` checks are registered) | restart the machine — the process is wedged |
| `/health/ready` | `ready` (e.g. `AddDatabaseHealthCheck` tags Npgsql probes with `ready`) | hold traffic off this instance until dependencies recover |
| `/health` | (no predicate — aggregate of every registered check) | retained for backwards-compatible consumers (docker-compose healthchecks, ad-hoc curl) |

Liveness and readiness are deliberately distinct: an aggregate `/health` cannot distinguish "process dead — restart me" from "process alive but Postgres is slow — do not route to me yet". Fly.io's `[[http_service.checks]]` blocks point at the two split endpoints (`deploy/fly/*.fly.toml`).

All six APIs register `RabbitMqHealthCheck` with the `messaging` tag. Realtime
registers it directly and the other APIs use `AddBuildingBlocksInfrastructure`.
It reuses the event bus connection. A broker outage reports **`Degraded`** on
the aggregate `/health` endpoint. Services with an outbox can buffer outgoing
events while delivery is interrupted. Neither split probe checks the broker.

Auth, Todo, Category, Collaboration and Messaging tag both the shared PostgreSQL
probe and their own EF connectivity check with `ready`. Both use the service's
named database connection. Missing or blank configuration stops startup before
registration of its EF context. Realtime tags its own `realtime-dbcontext`
check when `RealtimeDatabase` is configured. A failed database check holds
readiness at HTTP 503 while liveness remains process-only.
Redis checks retain their service-specific/aggregate role; this registration does not prove
that every consumer subscription, schema upgrade or deployment precondition is ready.

## Architecture Decisions

ADRs are stored in [`DECISIONS/`](DECISIONS/):

- [`0001-microservices.md`](DECISIONS/0001-microservices.md) - microservices and database-per-service.
- [`0002-http-only-refresh-cookies.md`](DECISIONS/0002-http-only-refresh-cookies.md) - refresh token storage.
- [`0003-csrf-double-submit.md`](DECISIONS/0003-csrf-double-submit.md) - CSRF model.
- [`0004-viewer-specific-todo-visibility.md`](DECISIONS/0004-viewer-specific-todo-visibility.md) - hidden shared task privacy.
- [`0005-csrf-coverage-bounded-to-auth-api.md`](DECISIONS/0005-csrf-coverage-bounded-to-auth-api.md) - CSRF middleware scope. **Historical decision with a current divergence note**: five services register it; see [CSRF](#csrf).
- [`0006-force-dynamic-and-csp-nonce.md`](DECISIONS/0006-force-dynamic-and-csp-nonce.md) - why the whole App Router renders per request.

## Known Architectural Risks

| Risk | Why it matters | Current mitigation / note |
|---|---|---|
| Multiple response shapes | Frontend consumers must handle raw DTOs, `Result<T>`, and paged wrappers. | `parseApiResponse` handles common wrappers. |
| Configuration drift between launch profiles and Compose | Port/connection examples can become stale. | Prefer Compose/appsettings/Ocelot as source of truth; see `configuration.md`. |
| Task-room authorization depends on Todo gRPC | Realtime checks task access through Todo before allowing a branch-room subscription. | Compose explicitly points both Collaboration and Realtime at `http://todo-api:81`; verify HTTP/2 connectivity when changing deployment addresses. |
| ADR-0005 no longer matches the code | The ADR says CSRF middleware is registered only on Auth API; five services register it today. A reader trusting the ADR will mis-model the middleware pipeline. | The ADR now records the divergence. Scope must be explicitly reconciled as an architecture change; wider middleware coverage alone does not prove a stronger overall policy. |
| Compose service ports are local-development bindings | Compose is a local topology, not a production edge design. | Keep databases, broker, cache, gRPC, and backend service ports private in production. |

## Data Retention subsystem

An hourly background purge that physically removes stale data, keeping storage bounded, honouring data
minimisation and keeping the promises the UI makes (the completed archive counts down to each task's
removal). Design decisions (ADR):

- **Per-service, not central.** Each service owns its database, so the `RetentionBackgroundService` (shared
  `BuildingBlocks.Infrastructure.Retention`) runs inside every service and purges only its own tables — a
  central cleaner cannot reach another service's DB without breaking the ownership boundary.
- **Modelled on `OutboxProcessor`.** A `BackgroundService` that opens a fresh DI scope per policy, on an
  continuous UTC grid from `1970-01-01` at `RunAtHourUtc` (`RunEveryHours`, default 1; 24 gives one
  off-peak pass a day) plus a catch-up pass shortly after every start, instead of a poll loop. The grid
  stays identical across replicas/restarts and does not shorten intervals that do not divide 24 at
  midnight. The archive uses the effective server policy to estimate eligibility. An elapsed window
  does not guarantee deletion on a specific day. A paused worker leaves the rows in place.
- **Safety by construction (`RetentionExecutor`).** Every pass takes a Postgres session-level advisory lock
  (the single-instance guard — there is no other leader election), aborts via a tripwire if more than
  `MaxDeletionsPerRun` rows are eligible, supports a dry-run mode, and deletes in batches. `planora.retention.*`
  metrics expose rows deleted, tripwire trips, errors and duration.
- **Two mechanisms.** Already-soft-deleted rows and processed messages are removed set-based
  (`ExecuteDeleteAsync`) with no events — the cross-service cascade already ran at soft-delete time.
  Completed-task auto-deletion instead goes through the domain **soft-delete + integration-event cascade**,
  so Collaboration comments and Realtime notifications are cleaned up, and the row still gets the normal
  grace window before physical purge (a recovery buffer).
- **Shared-task rule.** For a completed shared/public task the owner's global completion dominates every
  holder's view, so "delete once every holder has held it completed 30 days" reduces to "the owner completed
  it ≥30 days ago" — no friend-audience enumeration. Viewer-only completions are hidden per viewer after 30
  days instead of deleted.
- **Cascade gap closed.** RealtimeApi now consumes `TaskDeleted`/`UserDeleted` to drop the matching
  notifications (they carry a `TaskId`/`UserId` but no cross-service foreign key), so a deleted task/user no
  longer orphans its notification log.

**Runs by default** (`Enabled=true`, `DryRun=false`). It used to ship disabled and in dry-run, waiting for
an operator rollout no environment ever had: until October 2026 every service logged "scheduler idle" and
nothing past its window was ever deleted. Docker Compose forwards all `Retention__*` switches and
windows through a shared environment mapping to all six services; explicit disable/dry-run overrides
take precedence over these defaults. The forensics vectors (login history, audit log) and the
user-content vectors (friendships, messages) stay opt-in. Every policy is exercised live on PostgreSQL by
`tests/Planora.UnitTests/BuildingBlocks/Retention/Postgres` (CI runs them against a service container).
