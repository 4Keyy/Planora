import { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from "axios"
import { demo, DEMO_FRIENDS, DEMO_USER } from "./state"
import type { FriendDto, PagedResult } from "@/types/auth"
import { EMPTY_GUID, type Todo } from "@/types/todo"

/**
 * An axios adapter that answers the product's own HTTP contract from memory.
 *
 * This is the whole point of the demo, and it is worth being precise about what it does
 * and does not replace. It replaces the **transport** — the bottom layer, below
 * everything. Above it, untouched and genuinely exercised, sit:
 *
 *   - the request interceptor: `Authorization` from the auth store, the CSRF echo, the
 *     `traceparent` header (`lib/api.ts:165-197`)
 *   - the response interceptor: the 401-refresh-retry, the 403-CSRF-retry, the
 *     cancellation path, the error-logging policy (`lib/api.ts:206-347`)
 *   - every one of the sixteen typed functions in `lib/api.ts`, unchanged
 *   - `parseApiResponse`, which unwraps all three response envelopes the API uses
 *
 * So the components on the landing page are not talking to a stub with a similar shape.
 * They are making the same calls, through the same client, and reading the same parsed
 * results. The only thing that never happens is a network hop.
 *
 * The response shapes below are the ones the CLIENT reads, verified against `lib/api.ts`
 * and `store/notifications.ts` rather than against the server's DTOs. That distinction
 * is not pedantry: `docs/ui-audit/tools/mock-api.mjs` had four shapes wrong for its
 * entire existence, and one of them meant the branch feed rendered empty under every
 * audit run. Two rules fall out of that and are load-bearing here.
 *
 *   1. **`/comments` is paged, `/subtasks` is bare.** `fetchComments` reads `.items`;
 *      `branch-feed` spreads the subtask response directly. They are not symmetric, and
 *      getting either backwards fails silently.
 *   2. **Order the matchers narrow-to-wide.** `/todos` as a substring swallows
 *      `/todos/{id}/subtasks` and `/todos/{id}/viewer-preferences`, so those are tested
 *      first. This is the same trap the Playwright mock documents in its own comments.
 */

const OK = 200

function respond<T>(config: InternalAxiosRequestConfig, data: T, status = OK): AxiosResponse<T> {
  const response: AxiosResponse<T> = {
    data,
    status,
    statusText: status === OK ? "OK" : String(status),
    headers: {},
    config,
    request: { demo: true },
  }
  if (config.validateStatus && !config.validateStatus(status)) {
    throw new AxiosError(
      `Request failed with status code ${status}`,
      status >= 400 && status < 500 ? AxiosError.ERR_BAD_REQUEST : AxiosError.ERR_BAD_RESPONSE,
      config, response.request, response,
    )
  }
  return response
}

/** The path, without origin or query — the shape every matcher below is written against. */
function pathOf(config: InternalAxiosRequestConfig): string {
  const raw = config.url ?? ""
  const withoutOrigin = raw.replace(/^https?:\/\/[^/]+/, "")
  return withoutOrigin.split("?")[0]
}

function bodyOf(config: InternalAxiosRequestConfig): Record<string, unknown> {
  if (!config.data) return {}
  if (typeof config.data === "string") {
    try {
      return JSON.parse(config.data) as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return config.data as Record<string, unknown>
}

/**
 * The path's resource segments, with the gateway's `/{service}/api/v{n}/` prefix removed.
 *
 * Naively splitting on a marker does not work here, because the service prefix repeats
 * the resource name: `/todos/api/v1/todos/dt-1` contains `/todos/` twice, and taking the
 * first occurrence yields "api" as the task id. Stripping the prefix first makes every
 * endpoint parse the same way:
 *
 *   /todos/api/v1/todos                      -> ["todos"]
 *   /todos/api/v1/todos/dt-1                 -> ["todos", "dt-1"]
 *   /todos/api/v1/todos/dt-1/subtasks        -> ["todos", "dt-1", "subtasks"]
 *   /collaboration/api/v1/comments/dt-1      -> ["comments", "dt-1"]
 *   /friendships                             -> ["friendships"]   (no prefix at all)
 */
function resourceSegments(path: string): string[] {
  const segments = path.split("/").filter(Boolean)
  // Drop a leading {service}/api/v{n} triple when present. No regex: the version
  // segment is simply the one after "api", and a literal check reads clearer here.
  if (segments[1] === "api" && (segments[2] ?? "").startsWith("v")) return segments.slice(3)
  return segments
}

/** The id following a named resource, or null when the request is for the collection. */
function idOf(path: string, resource: string): string | null {
  const segments = resourceSegments(path)
  const at = segments.indexOf(resource)
  if (at === -1) return null
  return segments[at + 1] ?? null
}

function friendships(params: Record<string, unknown>): PagedResult<FriendDto> {
  const pageNumber = Math.max(1, Math.trunc(Number(params.pageNumber)) || 1)
  const size = Math.trunc(Number(params.pageSize))
  const pageSize = size > 0 ? Math.min(size, 100) : 10
  const totalCount = DEMO_FRIENDS.length
  const totalPages = Math.ceil(totalCount / pageSize)
  const offset = (pageNumber - 1) * pageSize
  return {
    items: DEMO_FRIENDS.slice(offset, offset + pageSize).map(friend => ({ ...friend })),
    pageNumber, pageSize, totalCount, totalPages,
    hasPreviousPage: pageNumber > 1, hasNextPage: pageNumber < totalPages,
  }
}

function createCategory(config: InternalAxiosRequestConfig, body: Record<string, unknown>) {
  const { name, description = null, color = null, icon = null, displayOrder = 0 } = body
  if (typeof name !== "string" || !name.trim() || name.length > 50
    || (description !== null && (typeof description !== "string" || description.length > 500))
    || (color !== null && (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)))
    || (icon !== null && typeof icon !== "string")
    || typeof displayOrder !== "number" || !Number.isInteger(displayOrder) || displayOrder < 0) {
    return respond(config, { code: "INVALID_CATEGORY" }, 400)
  }
  return respond(config, demo.createCategory({ name, description, color, icon, displayOrder }), 201)
}

function hasAudience(todo: Todo): boolean {
  return Boolean(todo.isPublic || todo.sharedWithUserIds?.length || todo.hasSharedAudience)
}

function viewerDone(todo: Todo): boolean {
  return todo.userId !== DEMO_USER.userId && todo.isCompletedByViewer === true
}

function participation(todo: Todo, joining: boolean) {
  const workers = new Set(todo.workerUserIds)
  if (joining) workers.add(DEMO_USER.userId)
  else workers.delete(DEMO_USER.userId)
  return { isWorking: joining, workerCount: workers.size, workerUserIds: [...workers] }
}

/** Resolve current category data at the transport boundary, just like the API DTOs. */
function projectTodo(todo: Todo, mode: "detail" | "list" | "revealed-list" = "detail"): Todo {
  const isOwner = todo.userId === DEMO_USER.userId
  const hasSharedAudience = hasAudience(todo)
  const categoryId = !isOwner && hasSharedAudience
    ? demo.get().viewerCategoryIds[todo.id] ?? null
    : todo.categoryId ?? null
  const category = demo.categories().find((c) => c.id === categoryId)
  const categoryFields = {
    categoryId,
    categoryName: category?.name ?? null,
    categoryColor: category?.color ?? null,
    categoryIcon: category?.icon ?? null,
  }

  // Ordinary lists return minimal hidden DTOs; private-owner details stay readable.
  // A shared mask carries only the viewer's effective category, never author metadata.
  const masked = !isOwner || hasSharedAudience
  if (todo.hidden && mode !== "revealed-list" && (masked || mode === "list")) {
    return {
      id: todo.id,
      userId: isOwner ? todo.userId : "00000000-0000-0000-0000-000000000000",
      title: masked ? "Hidden task" : todo.title,
      description: null,
      hidden: true,
      status: masked ? "" : todo.status,
      priority: todo.priority,
      isPublic: todo.isPublic,
      isCompleted: masked ? false : todo.isCompleted,
      tags: [],
      createdAt: masked ? "0001-01-01T00:00:00" : todo.createdAt,
      sharedWithUserIds: [],
      hasSharedAudience,
      isVisuallyUrgent: todo.isVisuallyUrgent,
      ...categoryFields,
      ...(!masked ? {
        ownerCompleted: todo.isCompleted,
        workerCount: todo.workerCount ?? 0,
        workerUserIds: todo.workerUserIds ?? [],
        requiredWorkers: todo.requiredWorkers ?? null,
        isWorking: false,
      } : {}),
    }
  }

  // Only list reads use the viewer's personal completion as the row's effective status.
  const completedByViewer = mode !== "detail" && viewerDone(todo)
  return {
    ...todo,
    ...categoryFields,
    ownerCompleted: todo.isCompleted,
    ...(completedByViewer ? {
      status: "Done", isCompleted: true,
      completedAt: todo.completedAt ?? demo.get().viewerCompletedAt[todo.id],
    } : {}),
    openSubtaskCount: demo.subtasks(todo.id).filter(child => !child.isCompleted).length,
  }
}

export const demoAdapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  const path = pathOf(config)
  const method = (config.method ?? "get").toUpperCase()
  const body = bodyOf(config)
  const params = (config.params ?? {}) as Record<string, unknown>

  // ── auth ────────────────────────────────────────────────────────────────────
  if (path.endsWith("/auth/csrf-token")) return respond(config, { token: readCsrfCookie() })
  if (path.endsWith("/auth/validate-token")) return respond(config, { isValid: true, valid: true })
  if (path.endsWith("/auth/logout")) return respond(config, { success: true })

  // ── friendships (no service prefix; see next.config.js rewrites) ────────────
  if (path.includes("/friendships")) return respond(config, friendships(params))

  // ── notifications ───────────────────────────────────────────────────────────
  // SummaryDto wants { totalUnread, perTask[] }; loadList wants a BARE array of
  // NotificationPayload with userId/taskId/actorId/message/occurredOnUtc. Both were
  // wrong in the Playwright mock, so the bell read zero and no badge ever lit.
  if (path.includes("/notifications/read")) return respond(config, { success: true })
  if (path.includes("/notifications/summary")) {
    return respond(config, { totalUnread: 0, perTask: [] })
  }
  if (path.includes("/notifications")) return respond(config, [])

  // ── categories ──────────────────────────────────────────────────────────────
  if (path.includes("/categories")) {
    if (method === "GET") return respond(config, demo.categories())
    if (method === "POST") return createCategory(config, body)
    return respond(config, demo.categories()[0])
  }

  // ── comments: PAGED ─────────────────────────────────────────────────────────
  if (path.includes("/comments")) {
    const todoId = idOf(path, "comments")
    if (!todoId) return respond(config, { items: [], totalCount: 0 })
    const segments = resourceSegments(path)
    const commentId = segments[2] ?? null

    if (method === "POST") {
      const content = String(body.content ?? "")
      if (body.format != null && body.format !== "plain" && body.format !== "markdown-v1") {
        return respond(config, { error: { code: "INVALID_FORMAT" } }, 400)
      }
      const format = body.format === "markdown-v1" ? "markdown-v1" : "plain"
      // The product sends a nested reference. Older demo callers used flat fields.
      const target = body.replyTo ?? { type: body.replyToType, id: body.replyToId }
      if (body.replyTo == null && body.replyToType == null && body.replyToId == null) {
        return respond(config, demo.addComment(todoId, content, undefined, format))
      }
      if (typeof target !== "object" || !("type" in target) || !("id" in target)
        || (target.type !== "comment" && target.type !== "subtask")
        || typeof target.id !== "string" || !target.id) {
        return respond(config, { error: { code: "INVALID_REPLY" } }, 400)
      }
      const created = demo.addComment(todoId, content, { type: target.type, id: target.id }, format)
      return created ? respond(config, created) : respond(config, {
        error: { code: "NOT_FOUND", message: "The item you replied to is no longer available." },
      }, 404)
    }
    if (method === "PUT" && commentId && commentId !== todoId) {
      const current = demo.comments(todoId).find(c => c.id === commentId)
      if (current && ((body.format != null && body.format !== (current.format ?? "plain"))
        || ((body.expectedRevision != null || current.format === "markdown-v1")
          && body.expectedRevision !== (current.revision ?? 0)))) {
        return respond(config, { error: { code: "COMMENT_CONFLICT" } }, 409)
      }
      const updated = demo.updateComment(todoId, commentId, String(body.content ?? ""))
      return respond(config, updated ? demo.comments(todoId).find(c => c.id === commentId) : {}, updated ? OK : 404)
    }
    if (method === "DELETE" && commentId && commentId !== todoId) {
      demo.deleteComment(todoId, commentId)
      return respond(config, {}, 204)
    }
    const items = demo.comments(todoId)
      .filter(c => !c.isGenesisComment || c.content.trim())
      .sort((a, b) => Number(!!b.isGenesisComment) - Number(!!a.isGenesisComment)
        || Date.parse(a.createdAt) - Date.parse(b.createdAt)
        || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    // The endpoint defaults to 50. PaginationParameters normalizes explicit sizes to 10 or at most 100.
    const requestedSize = Number(params.pageSize ?? 50)
    const pageSize = requestedSize < 1 ? 10 : Math.min(requestedSize, 100)
    const offset = (Math.max(1, Number(params.pageNumber ?? 1)) - 1) * pageSize
    return respond(config, { items: items.slice(offset, offset + pageSize), totalCount: items.length })
  }

  // ── subtasks: BARE ARRAY ────────────────────────────────────────────────────
  if (path.includes("/subtasks")) {
    const parentId = idOf(path, "todos")
    if (!parentId) return respond(config, [])
    if (method === "POST") {
      return respond(config, projectTodo(demo.createSubtask(parentId, String(body.title ?? "Untitled"))))
    }
    return respond(config, demo.subtasks(parentId).map((todo) => projectTodo(todo)))
  }

  // ── viewer preferences ──────────────────────────────────────────────────────
  if (path.includes("/viewer-preferences")) {
    const id = idOf(path, "todos") ?? ""
    const todo = demo.todo(id)
    if (!todo) return respond(config, {}, 404)
    if (todo.userId === DEMO_USER.userId) return respond(config, { code: "OWNER_MUST_USE_HIDDEN_ENDPOINT" }, 400)
    if (body.completedByViewer === false && viewerDone(todo) && todo.isCompleted) {
      return respond(config, { code: "AUTHOR_ALREADY_COMPLETED" }, 400)
    }
    const patch: Partial<Todo> = {}
    if (typeof body.completedByViewer === "boolean") {
      patch.isCompletedByViewer = body.completedByViewer
      if (body.completedByViewer && todo.workerUserIds?.includes(DEMO_USER.userId)) {
        Object.assign(patch, participation(todo, false))
      }
    }
    if (typeof body.hiddenByViewer === "boolean") patch.hidden = body.hiddenByViewer
    if (body.updateViewerCategory === true) {
      const categoryId = typeof body.viewerCategoryId === "string" && body.viewerCategoryId !== EMPTY_GUID
        ? body.viewerCategoryId : null
      if (categoryId !== null && !demo.categories().some(c => c.id === categoryId)) return respond(config, {}, 403)
      demo.get().viewerCategoryIds[id] = categoryId
    }
    const updated = demo.patchTodo(id, patch)
    return respond(config, {
      todoId: id,
      hiddenByViewer: Boolean(updated?.hidden),
      viewerCategoryId: demo.get().viewerCategoryIds[id] ?? null,
      completedByViewer: updated?.isCompletedByViewer ?? false,
      ownerCompleted: todo.isCompleted,
    })
  }

  // ── hidden ──────────────────────────────────────────────────────────────────
  if (path.includes("/hidden")) {
    const id = idOf(path, "todos") ?? ""
    const hidden = Boolean(body.hidden)
    demo.patchTodo(id, { hidden })
    const stored = demo.todo(id)
    const t = stored ? projectTodo(stored) : null
    return respond(config, {
      hidden,
      categoryName: t?.categoryName ?? null,
      categoryId: t?.categoryId ?? null,
    })
  }

  // ── join / leave / duplicate ────────────────────────────────────────────────
  if (path.endsWith("/join") || path.endsWith("/leave")) {
    const id = idOf(path, "todos") ?? ""
    const todo = demo.todo(id)
    if (!todo) return respond(config, {}, 404)
    // On a subtask even the owner joins explicitly. On a parent the owner is implicit.
    const implicit = !todo.parentTodoId && todo.userId === DEMO_USER.userId
    const joined = todo.workerUserIds?.includes(DEMO_USER.userId)
    if (path.endsWith("/leave")) {
      if (implicit) return respond(config, {}, 409)
      if (!joined) return respond(config, {}, 404)
      demo.patchTodo(id, participation(todo, false))
      return respond(config, {}, 204)
    }
    let current = todo
    if (!implicit && !joined) {
      if (todo.requiredWorkers != null && (todo.workerUserIds?.length ?? 0) >= todo.requiredWorkers - 1) {
        return respond(config, {}, 409)
      }
      current = demo.patchTodo(id, participation(todo, true)) ?? todo
    }
    // Join returns worker state without the category lookup done on a detail read.
    const workerUserIds = current.workerUserIds ?? []
    return respond(config, {
      ...projectTodo({ ...current, isWorking: true, workerUserIds, workerCount: workerUserIds.length }),
      categoryName: null, categoryColor: null, categoryIcon: null,
    })
  }
  if (path.endsWith("/duplicate")) {
    const id = idOf(path, "todos") ?? ""
    const source = demo.todo(id)
    return respond(
      config,
      projectTodo(demo.createTodo({
        title: source?.title ?? "Copy",
        description: source?.description,
        priority: source?.priority,
        categoryId: source?.categoryId,
      }))
    )
  }

  // ── todos (widest; must come last) ──────────────────────────────────────────
  if (path.includes("/todos")) {
    const id = idOf(path, "todos")

    if (method === "POST" && !id) return respond(config, projectTodo(demo.createTodo(body as Partial<Todo>)))

    if (id) {
      if (method === "GET") {
        const found = demo.todo(id)
        return found ? respond(config, projectTodo(found)) : respond(config, { error: { code: "NOT_FOUND" } }, 404)
      }
      if (method === "PUT" || method === "PATCH") {
        const patch = { ...body } as Partial<Todo>
        // PUT treats both omitted and null categoryId as unchanged.
        if (body.categoryId == null) delete patch.categoryId
        else if (body.categoryId === EMPTY_GUID) patch.categoryId = null
        else if (!demo.categories().some(c => c.id === body.categoryId)) return respond(config, {}, 403)
        if (typeof body.status === "string") {
          const s = body.status.toLowerCase()
          patch.status = s === "done" ? "Done" : s === "inprogress" ? "InProgress" : "Todo"
          patch.isCompleted = s === "done"
        }
        const updated = demo.patchTodo(id, patch)
        return respond(config, updated ? projectTodo(updated) : {}, updated ? OK : 404)
      }
      if (method === "DELETE") {
        demo.deleteTodo(id)
        return respond(config, {}, 204)
      }
    }

    // The list, with the filters the two product screens actually send.
    const wantCompleted = params.isCompleted === true || params.isCompleted === "true"
    const revealHidden = params.revealHidden === true || params.revealHidden === "true"
    const categories = new Set([params.categoryId, params.categoryIds].flat().filter((id) => typeof id === "string" && id))
    const items = demo.todos()
      .filter((t) => (t.isCompleted || viewerDone(t)) === wantCompleted)
      .filter((t) => !(wantCompleted && t.hidden && hasAudience(t)))
      .map((todo) => projectTodo(todo, revealHidden ? "revealed-list" : "list"))
      .filter((todo) => !categories.size || categories.has(todo.categoryId))
    const pageSize = Math.max(1, Number(params.pageSize ?? items.length))
    const offset = (Math.max(1, Number(params.pageNumber ?? 1)) - 1) * pageSize
    return respond(config, { items: items.slice(offset, offset + pageSize), totalCount: items.length })
  }

  // Anything unmatched answers empty rather than hanging — a pending promise on a
  // landing page is a spinner nobody can explain.
  return respond(config, { items: [], totalCount: 0 })
}

function readCsrfCookie(): string {
  if (typeof document === "undefined") return "demo-csrf"
  const row = document.cookie.split("; ").find((r) => r.startsWith("XSRF-TOKEN="))
  return row ? decodeURIComponent(row.slice(row.indexOf("=") + 1)) : "demo-csrf"
}
