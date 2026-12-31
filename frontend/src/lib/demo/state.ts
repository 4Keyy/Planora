/**
 * @colour-data — the three category colours below stand in for a user's own choices.
 *
 * A category colour is data in this product, not theme: the real thing is whatever the
 * person picked, stored against their row, and `lib/icon-map.ts` carries the same
 * exemption for the default a new category gets. Routing these through the semantic
 * tokens would be the actual mistake — it would imply the palette owns them, and the
 * next token sweep would "correct" a user's colour.
 */
import type { ReplyTargetType, Todo, TodoComment } from "@/types/todo"
import type { Category } from "@/types/category"

/**
 * The demo sandbox's data, and the mutations that change it.
 *
 * This is the part of the landing page that makes "real user experience" more than a
 * claim. The previous demos held their own React state, which meant the product's data
 * layer — `lib/api.ts` with its auth header, CSRF echo, traceparent, 401-refresh-retry
 * and 403-CSRF-retry — was bypassed entirely. Here the components call the same
 * functions they call in production; only the transport is replaced, one layer below
 * everything that could be wrong.
 *
 * Mutations really mutate. That matters more than it sounds: an optimistic update that
 * is never contradicted proves nothing, and a refetch that returns stale data is how a
 * demo quietly diverges from the product it is demonstrating.
 *
 * Every id and name here is invented, and the page says so on screen. The product is
 * not launched; a name presented as a customer would be fabricated social proof.
 */

export const DEMO_USER = {
  userId: "d0000000-0000-4000-8000-000000000001",
  email: "you@example.com",
  firstName: "You",
  lastName: "",
} as const

/**
 * A fixed instant. The server renders this page and the client renders it again, and
 * `Date.now()` is the classic way to make the two disagree — React throws away the whole
 * server pass on a mismatch. Relative dates are derived from this, not from the clock.
 */
const EPOCH = Date.parse("2026-03-02T09:00:00.000Z")
const iso = (dayOffset: number) => new Date(EPOCH + dayOffset * 86_400_000).toISOString()

export const DEMO_FRIENDS = [
  { id: "d0000000-0000-4000-8000-000000000002", firstName: "Victoria", lastName: "Whitfield" },
  { id: "d0000000-0000-4000-8000-000000000003", firstName: "Mira", lastName: "Sandoval" },
  { id: "d0000000-0000-4000-8000-000000000004", firstName: "Tom", lastName: "Achebe" },
].map((friend, index) => ({
  ...friend,
  email: `${friend.firstName.toLowerCase()}@example.com`,
  profilePictureUrl: null,
  friendsSince: iso(index - 30),
}))

export interface DemoState {
  todos: Todo[]
  categories: Category[]
  viewerCategoryIds: Record<string, string | null>
  viewerCompletedAt: Record<string, string>
  /** Keyed by task id. The Author's Note is synthesised, not stored — see `comments()`. */
  comments: Record<string, TodoComment[]>
  subtasks: Record<string, Todo[]>
}

function task(partial: Partial<Todo> & Pick<Todo, "id" | "title">): Todo {
  return {
    userId: DEMO_USER.userId,
    status: "Todo",
    priority: "Medium",
    isPublic: false,
    isCompleted: false,
    tags: [],
    createdAt: iso(-6),
    ...partial,
  }
}

function seed(): DemoState {
  return {
    categories: [
      { id: "dc-1", name: "Travel", color: "#525252", icon: "Plane", displayOrder: 0 },
      { id: "dc-2", name: "Home", color: "#15803d", icon: "Home", displayOrder: 1 },
      { id: "dc-3", name: "Money", color: "#a16207", icon: "ShoppingCart", displayOrder: 2 },
    ].map(category => ({
      ...category, userId: DEMO_USER.userId, description: null, createdAt: iso(-10), updatedAt: null,
    })),
    viewerCategoryIds: {},
    viewerCompletedAt: {},

    todos: [
      task({
        id: "dt-1",
        title: "Book the flights for the spring trip",
        description:
          "Outbound looks cheapest midweek. Two seats, and we need to be back before the 14th.",
        priority: "High",
        categoryId: "dc-1",
        categoryName: "Travel",
        sharedWithUserIds: [DEMO_FRIENDS[0].id, DEMO_FRIENDS[1].id],
        hasSharedAudience: true,
        workerUserIds: [DEMO_FRIENDS[0].id],
        workerCount: 1,
      }),
      task({
        id: "dt-2",
        title: "Renew the household insurance policy",
        priority: "High",
        categoryId: "dc-2",
        categoryName: "Home",
      }),
      task({
        id: "dt-3",
        title: "Split last month's shared expenses",
        priority: "Low",
        categoryId: "dc-3",
        categoryName: "Money",
        sharedWithUserIds: [DEMO_FRIENDS[2].id],
        hasSharedAudience: true,
      }),
    ],

    comments: {
      "dt-1": [
        {
          id: "dcm-1",
          todoItemId: "dt-1",
          authorId: DEMO_FRIENDS[0].id,
          authorName: "Victoria Whitfield",
          content: "Outbound is cheapest on the Tuesday. Shall I hold two seats?",
          createdAt: iso(-2),
          isOwn: false,
          isEdited: false,
        },
        {
          id: "dcm-2",
          todoItemId: "dt-1",
          authorId: DEMO_FRIENDS[1].id,
          authorName: "Mira Sandoval",
          content: "Tuesday works. I cannot do the early flight though.",
          createdAt: iso(-1),
          isOwn: false,
          isEdited: false,
        },
        {
          id: "dcm-3",
          todoItemId: "dt-1",
          authorId: DEMO_USER.userId,
          authorName: "You",
          content: "Holding the later one then.",
          createdAt: iso(-1),
          isOwn: true,
          isEdited: false,
          replyToType: "comment",
          replyToId: "dcm-2",
          replyToAuthorId: DEMO_FRIENDS[1].id,
          replyToAuthorName: "Mira Sandoval",
          replyToPreview: "Tuesday works. I cannot do the early flight though.",
        },
      ],
    },

    subtasks: {
      "dt-1": [
        task({
          id: "dst-1",
          title: "Compare three airlines",
          parentTodoId: "dt-1",
          status: "Done",
          isCompleted: true,
          completedAt: iso(-1),
          categoryId: "dc-1",
          categoryName: "Travel",
        }),
        task({
          id: "dst-2",
          title: "Check passport expiry dates",
          parentTodoId: "dt-1",
          categoryId: "dc-1",
          categoryName: "Travel",
          workerCount: 1,
          workerUserIds: [DEMO_FRIENDS[0].id],
        }),
        task({
          id: "dst-3",
          title: "Reserve the airport transfer",
          parentTodoId: "dt-1",
          categoryId: "dc-1",
          categoryName: "Travel",
        }),
      ],
    },
  }
}

let state: DemoState = seed()
// Never reuse a deleted reply target's ID, even if the same text is posted again.
let nextBranchId = 1
// List length can shrink while an earlier creation with the same title still exists.
let nextTodoId = 1
let nextCategoryId = 1

// Mirrors Comment.TruncatePreview in Collaboration.
function quotePreview(text: string) {
  const flat = text.split(/[\r\n]/).map(line => line.trim()).filter(Boolean).join(" ")
  if (flat.length <= 300) return flat || null
  // The ellipsis takes the final unit. Keep both halves of a surrogate pair together.
  const end = (flat.codePointAt(298) ?? 0) > 0xffff ? 298 : 299
  return flat.slice(0, end).trimEnd() + "…"
}

function replyQuote(todoId: string, type: ReplyTargetType, id: string) {
  if (type === "subtask") {
    const task = state.subtasks[todoId]?.find(t => t.id === id)
    return task && {
      replyToAuthorId: task.userId,
      replyToAuthorName: task.authorName ?? (task.userId === DEMO_USER.userId ? "You" : null),
      replyToPreview: quotePreview(task.title),
    }
  }
  const comment = state.comments[todoId]?.find(c => c.id === id)
  if (!comment || comment.isSystemComment || comment.isGenesisComment) return null
  return {
    replyToAuthorId: comment.authorId,
    replyToAuthorName: comment.authorName,
    replyToPreview: comment.format === "markdown-v1" ? null : quotePreview(comment.content),
  }
}

export const demo = {
  get: () => state,
  reset: () => {
    state = seed()
  },

  todos: () => state.todos.filter((t) => !t.parentTodoId),
  todo: (id: string) =>
    state.todos.find((t) => t.id === id) ?? Object.values(state.subtasks).flat().find((s) => s.id === id),
  categories: () => state.categories,

  createCategory: (draft: Omit<Category, "id">) => {
    const category = {
      ...draft,
      id: `dc-new-${nextCategoryId++}`,
      userId: DEMO_USER.userId,
      color: draft.color ?? "#000000",
      createdAt: nextStamp(),
      updatedAt: null,
    }
    state.categories = [...state.categories, category].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
    return category
  },

  /**
   * The Author's Note is synthesised from the task's description rather than stored as a
   * row, because that is what the server does: `CheckTaskCommentAccessResponse` carries
   * `description` and `task_created_at` precisely so Collaboration can build it. A mock
   * that stored it as a comment would be modelling the wrong thing, and the branch would
   * behave differently the moment a description changed.
   */
  comments: (todoId: string): TodoComment[] => {
    const parent = state.todos.find((t) => t.id === todoId)
    const rows = state.comments[todoId] ?? []
    const byId = new Map(rows.map(row => [row.id, row]))
    const subtaskIds = new Set(state.subtasks[todoId]?.map(task => task.id))
    const stored = rows.map(row => {
      if (!row.replyToType || !row.replyToId) return row
      if (row.replyToType === "subtask") {
        return subtaskIds.has(row.replyToId)
          ? { ...row, replyToDeleted: false }
          : { ...row, replyToPreview: null, replyToDeleted: true }
      }
      // Only a live plain-text target may supply a preview.
      const live = byId.get(row.replyToId)
      return live
        ? { ...row, replyToPreview: live.format === "markdown-v1" ? null : quotePreview(live.content), replyToDeleted: false }
        : { ...row, replyToPreview: null, replyToDeleted: true }
    })
    if (!parent?.description) return stored
    const genesis: TodoComment = {
      id: `genesis-${todoId}`,
      todoItemId: todoId,
      authorId: parent.userId,
      authorName: parent.authorName ?? "You",
      content: parent.description,
      createdAt: parent.createdAt,
      isOwn: parent.userId === DEMO_USER.userId,
      isEdited: false,
      isGenesisComment: true,
    }
    return [genesis, ...stored]
  },

  subtasks: (parentId: string) => state.subtasks[parentId] ?? [],

  addComment: (
    todoId: string, content: string, replyTo?: { type: ReplyTargetType; id: string },
    format: NonNullable<TodoComment["format"]> = "plain",
  ) => {
    const quote = replyTo && replyQuote(todoId, replyTo.type, replyTo.id)
    if (replyTo && !quote) return null
    const created: TodoComment = {
      id: `dcm-new-${nextBranchId++}`,
      todoItemId: todoId,
      authorId: DEMO_USER.userId,
      authorName: "You",
      content,
      format,
      revision: 0,
      createdAt: nextStamp(),
      isOwn: true,
      isEdited: false,
      ...(replyTo && { replyToType: replyTo.type, replyToId: replyTo.id, replyToDeleted: false, ...quote }),
    }
    state.comments[todoId] = [...(state.comments[todoId] ?? []), created]
    return created
  },

  updateComment: (todoId: string, commentId: string, content: string) => {
    const list = state.comments[todoId] ?? []
    const idx = list.findIndex((c) => c.id === commentId)
    if (idx === -1) return null
    const next = { ...list[idx], content, isEdited: true, revision: (list[idx].revision ?? 0) + 1, updatedAt: nextStamp() }
    state.comments[todoId] = [...list.slice(0, idx), next, ...list.slice(idx + 1)]
    return next
  },

  deleteComment: (todoId: string, commentId: string) => {
    state.comments[todoId] = (state.comments[todoId] ?? []).filter((c) => c.id !== commentId)
  },

  patchTodo: (id: string, patch: Partial<Todo>) => {
    const idx = state.todos.findIndex((t) => t.id === id)
    if (idx !== -1) {
      const current = state.todos[idx]
      const updated = { ...current, ...patch, updatedAt: nextStamp() }
      if (current.isCompleted && patch.isCompleted === false) updated.isCompletedByViewer = false
      if (!updated.isCompletedByViewer) delete state.viewerCompletedAt[id]
      else if (patch.isCompletedByViewer) state.viewerCompletedAt[id] = updated.updatedAt
      state.todos = [...state.todos.slice(0, idx), updated, ...state.todos.slice(idx + 1)]
      return updated
    }
    for (const [parent, list] of Object.entries(state.subtasks)) {
      const si = list.findIndex((s) => s.id === id)
      if (si === -1) continue
      const next = { ...list[si], ...patch, updatedAt: nextStamp() }
      state.subtasks[parent] = [...list.slice(0, si), next, ...list.slice(si + 1)]
      return next
    }
    return null
  },

  createTodo: (payload: Partial<Todo>) => {
    const created = task({
      ...payload,
      id: `dt-new-${nextTodoId++}`,
      title: payload.title ?? "Untitled",
      createdAt: nextStamp(),
    })
    state.todos = [created, ...state.todos]
    return created
  },

  deleteTodo: (id: string) => {
    state.todos = state.todos.filter((t) => t.id !== id)
    delete state.comments[id]
    delete state.subtasks[id]
    delete state.viewerCategoryIds[id]
    delete state.viewerCompletedAt[id]
    for (const [parent, list] of Object.entries(state.subtasks)) {
      state.subtasks[parent] = list.filter((s) => s.id !== id)
    }
  },

  createSubtask: (parentId: string, title: string) => {
    const parent = demo.todo(parentId)
    const created = task({
      id: `dst-new-${nextBranchId++}`,
      title,
      parentTodoId: parentId,
      categoryId: parent?.categoryId ?? null,
      createdAt: nextStamp(),
    })
    state.subtasks[parentId] = [...(state.subtasks[parentId] ?? []), created]
    return created
  },
}

/**
 * A monotonic clock that is not the wall clock.
 *
 * Comment order matters in a branch, and `Date.now()` is unavailable to us for the
 * hydration reason above. This advances a minute per call from the fixed epoch, so
 * anything the visitor writes sorts after everything seeded and keeps its own order.
 */
let tick = 0
function nextStamp(): string {
  tick += 1
  return new Date(EPOCH + tick * 60_000).toISOString()
}
