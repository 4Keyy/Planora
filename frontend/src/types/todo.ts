export enum TodoStatus {
  Pending = "Pending",
  InProgress = "InProgress",
  Done = "Done",
  Completed = "Completed",
  Cancelled = "Cancelled",
}

/**
 * Backend accepts only: "todo" | "inprogress" | "done" (case-insensitive).
 * Frontend historically used additional aliases; this helper normalizes them for API writes.
 */
export function toApiTodoStatus(status: TodoStatus | string | null | undefined): "todo" | "inprogress" | "done" {
  const s = String(status ?? "").toLowerCase()

  if (s === "todo" || s === "pending") return "todo"
  if (s === "inprogress" || s === "in progress") return "inprogress"
  if (s === "done" || s === "completed") return "done"

  // Default safe status
  return "todo"
}

export function isCompletedTodoStatus(status: TodoStatus | string | null | undefined): boolean {
  const s = String(status ?? "").toLowerCase()
  return s === "done" || s === "completed"
}

export enum TodoPriority {
  VeryLow = "VeryLow",
  Low = "Low",
  Medium = "Medium",
  High = "High",
  Urgent = "Urgent",
}

// Legacy aliases for backward compat
export const TodoStatusLabels: Record<string, string> = {
  Pending: "Pending",
  pending: "Pending",
  InProgress: "In Progress",
  inprogress: "In Progress",
  Done: "Done",
  done: "Done",
  Completed: "Done",
  completed: "Done",
  Cancelled: "Cancelled",
  cancelled: "Cancelled",
}

export const TodoPriorityLabels: Record<string, string> = {
  VeryLow: "Very Low",
  Low: "Low",
  Medium: "Medium",
  High: "High",
  Urgent: "Urgent",
  // Legacy numeric values from backend
  "1": "Very Low",
  "2": "Low",
  "3": "Medium",
  "4": "High",
  "5": "Urgent",
  // Legacy names
  Critical: "Urgent",
}

export const TodoPriorityOrder: Record<string, number> = {
  VeryLow: 1, Low: 2, Medium: 3, High: 4, Urgent: 5, Critical: 5,
  "1": 1, "2": 2, "3": 3, "4": 4, "5": 5,
}

/** Unknown historic values may use a visual fallback, but must never become implicit writes. */
export function knownPriorityLevel(priority: string | number | null | undefined): number | undefined {
  const level = TodoPriorityOrder[String(priority)]
  return typeof level === "number" ? level : undefined
}

/** A single worker's live display identity for a subtask's shared "in work" presence. */
export type TodoWorker = {
  userId: string
  name?: string | null
  avatarUrl?: string | null
}

export type Todo = {
  id: string
  userId: string
  /** Who created the item. Only set for subtasks (the collaborator who added it); a subtask's
   *  creator may rename/delete it as well as the parent owner. Null for top-level tasks. */
  createdByUserId?: string | null
  title: string
  description?: string | null
  status: TodoStatus | string
  categoryId?: string | null
  /** Estimated-completion date — a single target date, or the END (later bound) of an interval
   *  when {@link dueDateStart} is set. The deadline bound used by overdue/sort logic. */
  dueDate?: string | null
  /** Optional START (earlier bound) of the estimated-completion interval. Null for a single-date
   *  or no-date task; when set it is always ≤ {@link dueDate}. */
  dueDateStart?: string | null
  expectedDate?: string | null
  actualDate?: string | null
  priority: TodoPriority | string
  isPublic: boolean
  isCompleted: boolean
  hidden?: boolean
  completedAt?: string | null
  isOnTime?: boolean | null
  delay?: string | null
  tags: string[]
  createdAt: string
  updatedAt?: string | null
  categoryName?: string | null
  categoryColor?: string | null
  categoryIcon?: string | null
  authorCategoryName?: string | null
  authorCategoryColor?: string | null
  authorCategoryIcon?: string | null
  authorName?: string | null
  sharedWithUserIds?: string[] | null
  hasSharedAudience?: boolean | null
  isVisuallyUrgent?: boolean | null
  requiredWorkers?: number | null
  workerCount?: number
  isWorking?: boolean
  workerUserIds?: string[] | null
  /** Live display identity of everyone working on this item (subtask reads). Drives the branch's
   *  shared "in work" presence — who took it into work — for every viewer, not an anonymous count. */
  workers?: TodoWorker[] | null
  isCompletedByViewer?: boolean | null
  /** The author's real completion state (global `Status == Done`), independent of any per-viewer
   *  completion. When true the task is closed for everyone and a viewer reopen is rejected
   *  server-side with `AUTHOR_ALREADY_COMPLETED`; the UI uses it to gate the reopen affordance. */
  ownerCompleted?: boolean | null
  /** When set, this todo is a subtask (child) of the given parent task. */
  parentTodoId?: string | null
  /** Number of this task's subtasks still open (not done). Drives the "finish a task that still has
   *  unfinished subtasks?" warning. 0/undefined when there are none or the surface skips the count. */
  openSubtaskCount?: number
  /** Live author avatar (subtask reads — resolved from Auth server-side, never stored). */
  authorAvatarUrl?: string | null
  /**
   * Client-only: the place a card opened from hidden keeps in its list until something that
   * decides its place changes (`keepPlace` in utils/sort-tasks.ts). Never sent to the server.
   */
  heldPlace?: { place: readonly number[]; open: readonly number[] } | null
}

export type PagedTodosResponse = {
  items: Todo[]
  totalCount: number
  /** The page size the server applied — it clamps larger requests (max 100). */
  pageSize?: number
  hasNextPage?: boolean
}

/** What a reply quotes: another comment/reply, or a subtask card in the same branch. */
export type ReplyTargetType = "comment" | "subtask"

export type TodoComment = {
  id: string
  todoItemId: string
  authorId: string
  agent?: { id: string; name: string; verified: boolean; requestedById: string; requestedByName: string } | null
  authorName: string
  authorAvatarUrl?: string | null
  content: string
  format?: "plain" | "markdown-v1" | null
  revision?: number
  createdAt: string
  updatedAt?: string | null
  isOwn: boolean
  isEdited: boolean
  isSystemComment?: boolean
  isGenesisComment?: boolean
  /** The source of subtask activity; absent/null on legacy entries and regular comments. */
  sourceSubtaskId?: string | null
  // ── Reply reference (present only on replies) ──
  // The quoted author is resolved live server-side; the preview is the live target text
  // for comment targets (snapshot fallback when deleted) and the title snapshot for subtasks.
  replyToType?: ReplyTargetType | null
  replyToId?: string | null
  replyToAuthorId?: string | null
  replyToAuthorName?: string | null
  replyToAuthorAvatarUrl?: string | null
  replyToPreview?: string | null
  /** True when the quoted target was deleted — the quote renders muted and un-clickable. */
  replyToDeleted?: boolean
}

export type CreateTodoPayload = {
  userId?: string | null
  title: string
  description?: string | null
  categoryId?: string | null
  /** END / single target date (ISO). */
  dueDate?: string | null
  /** Optional START of the estimated-completion interval (ISO). Requires dueDate to be set. */
  dueDateStart?: string | null
  priority?: number
  isPublic?: boolean
  sharedWithUserIds?: string[]
  requiredWorkers?: number | null
}

export type UpdateTodoPayload = {
  title?: string
  description?: string | null
  categoryId?: string | null
  /** END / single target date (ISO). Use clearDueDate to remove the date entirely. */
  dueDate?: string | null
  /** Optional START of the estimated-completion interval (ISO). Requires dueDate to be set. */
  dueDateStart?: string | null
  /** Explicitly clears the due date/interval — a bare null dueDate reads as "unchanged" server-side. */
  clearDueDate?: boolean
  priority?: number
  isPublic?: boolean
  sharedWithUserIds?: string[]
  /** Previously acknowledged direct audience, checked when access changes. */
  expectedSharedWithUserIds?: string[]
  expectedIsPublic?: boolean
  status?: "todo" | "inprogress" | "done"
  requiredWorkers?: number | null
  clearRequiredWorkers?: boolean
}

/**
 * The all-zero GUID. On a task update it is the server's "clear this" value for a category (a
 * plain `null` means "unchanged"); it never names a real user or category.
 */
export const EMPTY_GUID = "00000000-0000-0000-0000-000000000000"

export function sameUserId(left: string | null | undefined, right: string | null | undefined): boolean {
  if (!left || !right) return false
  const normalizedLeft = left.toLowerCase()
  const normalizedRight = right.toLowerCase()
  return normalizedLeft !== EMPTY_GUID && normalizedLeft === normalizedRight
}

export function isTodoOwner(todo: Pick<Todo, "userId">, viewerId: string | null | undefined): boolean {
  return sameUserId(todo.userId, viewerId)
}
