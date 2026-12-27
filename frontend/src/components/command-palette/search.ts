import { EMPTY_GUID, isCompletedTodoStatus, sameUserId, toApiTodoStatus, type Todo } from "@/types/todo"
import { getPriorityNumber } from "@/components/todos/edit-todo-modal/utils"
import { calendarDayOf, daysBetween, formatDay, localDay } from "@/lib/calendar-date"

/**
 * Shared task snapshots, query parsing, highlight ranges, smart views and
 * due dates. Matching and ranking stay in the search-only modules.
 */

// ─── Folding ────────────────────────────────────────────────────────────────

/** Fold the whole string so precomposed and combining accents rank alike. */
export function fold(text: string): string {
  if (!/\P{ASCII}/u.test(text)) return text.toLowerCase()
  const stripped = text.normalize("NFD").replace(/\p{M}+/gu, "")
  // A nonempty mark-only token must never turn into includes("").
  if (!stripped) return text
  // Lowercase whole descriptions in one pass. Keep the per-letter form of
  // sigma even at the end of a word, so a standalone query still matches.
  return stripped.replaceAll("Σ", "σ").toLowerCase()
}

/** Merges matched positions into `[start, end)` ranges, for highlighting. */
export function toRanges(indices: number[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  for (const i of [...indices].sort((a, b) => a - b)) {
    const last = ranges[ranges.length - 1]
    if (last && last[1] === i) last[1] = i + 1
    else if (!last || last[1] < i) ranges.push([i, i + 1])
  }
  return ranges
}

// ─── The query ──────────────────────────────────────────────────────────────

/** Which kind of result a leading operator narrows the search to. */
export type Narrow = "categories" | "people" | "shortcuts"

export const OPERATORS: Record<string, Narrow> = { "#": "categories", "@": "people", ">": "shortcuts" }

export interface ParsedQuery {
  /** Set by a leading `#`, `@` or `>`. */
  narrow: Narrow | null
  /** The text without its operator, trimmed. */
  text: string
  /** Whitespace-separated words; every one of them has to match. */
  tokens: string[]
}

export function parseQuery(raw: string): ParsedQuery {
  const trimmed = raw.trimStart()
  const narrow = OPERATORS[trimmed[0] ?? ""] ?? null
  const text = (narrow ? trimmed.slice(1) : trimmed).trim()
  return { narrow, text, tokens: text ? text.split(/\s+/) : [] }
}

// ─── Tasks ──────────────────────────────────────────────────────────────────

export interface PaletteTask {
  id: string
  title: string
  description: string | null
  completed: boolean
  completedAt: string | null
  inProgress: boolean
  dueDate: string | null
  dueDateStart: string | null
  /** 1 (very low) … 5 (urgent). */
  priority: number
  categoryId: string | null
  categoryName: string | null
  categoryColor: string | null
  categoryIcon: string | null
  /** True for the viewer's own task; false for one a friend shared. */
  mine: boolean
  ownerId: string
  ownerName: string | null
  /** Shared with every accepted friend. */
  sharedWithAll: boolean
  sharedWith: string[]
  workers: Array<{ id: string; name: string | null }>
  openSubtasks: number
  urgent: boolean
  /**
   * Hidden by the viewer. It can still be found, but its row stays blurred until it
   * is pointed at, and it is never recommended — "Up next" leaves it out.
   */
  hidden: boolean
  /** Folded description, category and people names: matched as substrings, never as scattered letters. */
  keywords: string
}

/** Both the result row and search keywords use the same normalized friend directory. */
export function paletteName(names: ReadonlyMap<string, string>, id: string): string | undefined {
  return id && id !== EMPTY_GUID ? names.get(id.toLowerCase()) : undefined
}

/**
 * The palette's view of a task. `names` resolves a user id to a display name
 * (friends, plus the API's own `authorName`), so a search for "ada" finds the
 * tasks Ada shares, works on or is shared with.
 */
export function toPaletteTask(todo: Todo, viewerId: string | null, names: Map<string, string>): PaletteTask {
  const completed = Boolean(todo.isCompleted) || isCompletedTodoStatus(todo.status)
  // Ids are compared as every task page compares them (`sameUserId`, audit FE-24).
  const mine = viewerId === null || sameUserId(todo.userId, viewerId)
  const sharedWith = todo.sharedWithUserIds ?? []
  // A list read carries worker ids; only a subtask read carries their names.
  const named = new Map((todo.workers ?? []).map((w) => [w.userId, w.name ?? null]))
  const workerIds = todo.workers?.length ? todo.workers.map((w) => w.userId) : (todo.workerUserIds ?? [])
  const workers = workerIds.map((id) => ({
    id,
    name: sameUserId(id, viewerId) ? "You" : (named.get(id) ?? paletteName(names, id) ?? null),
  }))
  const ownerName = mine ? null : (todo.authorName ?? paletteName(names, todo.userId) ?? null)
  const categoryName = todo.categoryName ?? null
  const people = [
    ownerName,
    ...sharedWith.map((id) => paletteName(names, id)),
    ...workers.filter((w) => !sameUserId(w.id, viewerId)).map((w) => w.name),
  ]
  return {
    id: todo.id,
    title: todo.title,
    description: todo.description?.trim() || null,
    completed,
    completedAt: todo.completedAt ?? null,
    // The API spells it "In Progress"; the normaliser knows every spelling.
    inProgress: toApiTodoStatus(todo.status) === "inprogress" || Boolean(todo.isWorking),
    dueDate: todo.dueDate ?? null,
    dueDateStart: todo.dueDateStart ?? null,
    priority: getPriorityNumber(String(todo.priority)),
    categoryId: todo.categoryId ?? null,
    categoryName,
    categoryColor: todo.categoryColor ?? null,
    categoryIcon: todo.categoryIcon ?? null,
    mine,
    ownerId: todo.userId,
    ownerName,
    sharedWithAll: Boolean(todo.isPublic),
    sharedWith,
    workers,
    openSubtasks: todo.openSubtaskCount ?? 0,
    urgent: Boolean(todo.isVisuallyUrgent),
    hidden: Boolean(todo.hidden),
    keywords: fold([todo.description, categoryName, ...people].filter(Boolean).join(" ")),
  }
}

// ─── Dates ──────────────────────────────────────────────────────────────────



/** Calendar days from today to `iso` in the reader's time zone: 0 today, -1 yesterday. */
export function daysFromToday(iso: string, now: Date): number | null {
  // A due date is a calendar day; "today" is the viewer's own (lib/calendar-date).
  const day = calendarDayOf(iso)
  return day === null ? null : daysBetween(localDay(now), day)
}

export type DueTone = "alert" | "warn" | "muted"

export interface DueLabel {
  label: string
  tone: DueTone
}

/** The short deadline wording a row and the preview share. Nothing for a finished task. */
export function describeDue(task: Pick<PaletteTask, "dueDate" | "completed">, now: Date): DueLabel | null {
  if (!task.dueDate || task.completed) return null
  const days = daysFromToday(task.dueDate, now)
  if (days === null) return null
  if (days < -1) return { label: `${-days} days late`, tone: "alert" }
  if (days === -1) return { label: "Yesterday", tone: "alert" }
  if (days === 0) return { label: "Today", tone: "warn" }
  if (days === 1) return { label: "Tomorrow", tone: "warn" }
  if (days < 7) return { label: formatDay(task.dueDate, { weekday: "short" }), tone: "muted" }
  return { label: formatDay(task.dueDate, { month: "short", day: "numeric" }), tone: "muted" }
}

// ─── Smart views ────────────────────────────────────────────────────────────

export type ViewId = "overdue" | "today" | "week" | "progress" | "shared" | "urgent"

export interface SmartView {
  id: ViewId
  label: string
  hint: string
  tone: "alert" | "warn" | "accent" | "ink"
  test: (task: PaletteTask, now: Date) => boolean
}

const due = (task: PaletteTask, now: Date) => (task.dueDate && !task.completed ? daysFromToday(task.dueDate, now) : null)

/** Saved questions about the open tasks, answered from what the palette already loaded. */
export const SMART_VIEWS: SmartView[] = [
  { id: "overdue", label: "Overdue", hint: "Past their deadline", tone: "alert", test: (t, now) => (due(t, now) ?? 0) < 0 },
  { id: "today", label: "Due today", hint: "Deadline is today", tone: "warn", test: (t, now) => due(t, now) === 0 },
  { id: "week", label: "This week", hint: "Due in the next seven days", tone: "ink", test: (t, now) => { const d = due(t, now); return d !== null && d >= 0 && d < 7 } },
  { id: "progress", label: "In progress", hint: "Someone is working on it", tone: "ink", test: (t) => !t.completed && (t.inProgress || t.workers.length > 0) },
  { id: "shared", label: "Shared", hint: "With friends, or from them", tone: "accent", test: (t) => !t.completed && (!t.mine || t.sharedWithAll || t.sharedWith.length > 0) },
  { id: "urgent", label: "Urgent", hint: "Urgent priority, due or late", tone: "alert", test: (t) => !t.completed && (t.urgent || t.priority >= 5) },
]

/**
 * The order "what to do next" reads in: anything late first, then by deadline,
 * then by priority; tasks without a deadline after every dated one.
 */
export function byUrgency(a: PaletteTask, b: PaletteTask): number {
  const ad = a.dueDate ? new Date(a.dueDate).getTime() : Number.POSITIVE_INFINITY
  const bd = b.dueDate ? new Date(b.dueDate).getTime() : Number.POSITIVE_INFINITY
  if (ad !== bd) return ad - bd
  return b.priority - a.priority
}
