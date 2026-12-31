"use client"

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type CSSProperties } from "react"
import { AnimatePresence, LayoutGroup, useIsPresent } from "framer-motion"
import { motion } from "@/components/ui/motion"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { cn } from "@/lib/utils"
import { Pencil, Trash2, Send, Plus, FileText, X, ChevronUp, Zap, LogOut, CheckCircle2, Loader2, Check, Play, Circle, ListTree, Reply, RotateCcw, Copy, type LucideIcon } from "lucide-react"
import {
  addComment, updateComment, deleteComment,
  fetchSubtasks, createSubtask, updateSubtask, deleteSubtask,
  joinTodo, leaveTodo,
  getApiErrorMessage,
} from "@/lib/api"
import { sameUserId, type TodoComment, type Todo, type TodoWorker, type ReplyTargetType } from "@/types/todo"
import { SPRING_LAYOUT, SPRING_RESPONSIVE, SPRING_STANDARD, TWEEN_EXIT, TWEEN_FAST, TWEEN_UI } from "@/lib/animations"
import { useAuthStore } from "@/store/auth"
import { useNotificationStore, useTaskUnread } from "@/store/notifications"
import { useBranchRoom, useTyping } from "@/lib/realtime/hooks"
import { NotificationBadge } from "@/components/notifications/notification-badge"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { getBoolPreference, setBoolPreference, SUPPRESS_INCOMPLETE_SUBTASK_WARNING } from "@/lib/ui-preferences"
import { INCOMPLETE_SUBTASK_DIALOG, incompleteSubtaskDescription } from "@/lib/subtask-warning"
import { FriendAvatar } from "./friend-avatar"
import { sessionSignal } from "@/lib/session-epoch"
import { useCommentPages } from "@/hooks/use-comment-pages"
import { isKeyboardFocus } from "@/components/layout/droplet"
import { tokens } from "@/lib/design-tokens"
import { useExitPresence } from "@/hooks/use-exit-presence"
import { useDismissHiddenAnchor } from "@/hooks/use-dismiss-hidden-anchor"
import {
  formatDayLabel,
  formatTimeHHMM,
} from "./utils"
import { COMMENT_MAX, SUBTASK_TITLE_MAX, TASK_DESCRIPTION_MAX } from "@/lib/limits"
import { CommentFormatting, FormattedMessage } from "./comment-formatting"
import markdownStyles from "./comment-markdown.module.css"

/** "Ada Lovelace is typing…" — names of others currently typing in this branch. */
function formatTyping(names: string[]): string {
  if (names.length === 0) return ""
  if (names.length === 1) return `${names[0]} is typing…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`
  return `${names[0]} and ${names.length - 1} more are typing…`
}

// Snappy spring for subtask micro-interactions (toggle pop, card enter/exit).
const SPRING_SNAP = SPRING_STANDARD
const BRANCH_POLL_MS = 9000

// Activity-rail geometry. The rail line is centred at RAIL_CENTER within a wrapper that pads its
// content by RAIL_GUTTER, and every marker is centred on that same x so avatars and system-event
// badges sit exactly on the line. Markers are placed at: left = RAIL_CENTER - RAIL_GUTTER - size/2.
const RAIL_GUTTER = 40
const RAIL_CENTER = 20

// Reply sub-branch (thread) geometry. A reply thread hangs beneath its root as a tidy indented
// column with its own sub-rail. The thread wrapper is a flow child of the main rail container
// (content origin RAIL_GUTTER), so its local x=0 maps to that origin; the main rail therefore sits
// at local THREAD_MAIN_RAIL_X. Two variants:
//  • under a MESSAGE — indented onto its own sub-rail (THREAD_RAIL_X) and forked off the main rail
//    by an elbow;
//  • under a SUBTASK — aligned onto the subtask's OWN sub-branch x (so the green/amber subtask line
//    continues straight down into the reply avatars — no detour to the main rail). See ReplyThread.
const THREAD_CONTENT      = 32                       // message variant: left padding (sub-rail + avatar)
const THREAD_RAIL_X       = 10                       // message variant: sub-rail x within the thread
const THREAD_SUB_CONTENT  = 26                       // subtask variant: left padding
const THREAD_MAIN_RAIL_X  = RAIL_CENTER - RAIL_GUTTER // main rail x in the thread's local coords (-20)
const THREAD_AVATAR       = 22                       // reply avatar size (smaller than a rail message)
const THREAD_AVATAR_CY    = 21                       // avatar centre y from a reply row's top (margin+top+r)

/**
 * Maps a system-event comment to a simple, monochrome icon that hints at its meaning.
 *
 * @legacy-data — the Russian keywords below are STORED DATA, not interface copy.
 *
 * The product's UI is English, and a sweep for Cyrillic is a legitimate thing to run
 * against it. These five lines must survive that sweep: rows written before the UI
 * moved to English are still in the database, verbatim, and they are never rewritten.
 * Dropping the keywords would not change a single string a user reads — it would
 * silently blank the icon on every event older than the migration, which is the kind
 * of regression that looks like a rendering bug for months.
 *
 * Markers are intentionally greyscale (see SystemEvent) so the rail stays calm.
 */
function getSystemEventIcon(content: string): LucideIcon {
  const t = content.toLowerCase()
  if (t.includes("subtask") || t.includes("под-задач") || t.includes("подзадач")) return ListTree
  if (t.includes("complet") || t.includes("завершил") || t.includes("выполнил")) return Check
  if (t.includes("start") || t.includes("working") || t.includes("взял в работу") || t.includes("присоединил")) return Play
  if (t.includes("left") || t.includes("leav") || t.includes("покинул") || t.includes("приостановил")) return LogOut
  if (t.includes("creat") || t.includes("создал")) return Plus
  return Circle
}

// Completion is global: anyone with access marks a subtask done for everyone, so the entity status
// is the single source of truth (no per-viewer state).
function isSubtaskDone(s: Todo): boolean {
  const st = String(s.status).toLowerCase()
  return st === "done" || st === "completed"
}

// The list survives the editor. Only confirmed changes belong on its card, even when a
// write settles after close. Track identities because a room read can beat the create reply.
function trackOpenSubtasks(count: number, report: (count: number) => void) {
  const session = sessionSignal()
  let open = new Set<string>()
  const publish = (next: number) => {
    if (session.aborted || next === count) return
    count = next
    report(count)
  }
  return {
    read(rows: Todo[], protectedIds: Set<string>) {
      const next = new Set<string>()
      for (const row of rows) {
        if (!protectedIds.has(row.id) && !isSubtaskDone(row)) next.add(row.id)
      }
      for (const id of protectedIds) if (open.has(id)) next.add(id)
      open = next
      publish(open.size)
    },
    write(id: string, isOpen: boolean) {
      // Before the first successful list, new children add to the parent's seed.
      if (open.has(id) === isOpen) return
      if (isOpen) open.add(id)
      else open.delete(id)
      publish(count + (isOpen ? 1 : -1))
    },
  }
}

function compareSubtaskCreation(a: Todo, b: Todo): number {
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0
}
// "In work" is GLOBAL and identical for every viewer — derived from the worker rows, not status:
//  • workers     = WHO took the subtask into work (live identity), shown to everyone;
//  • workerCount = how many (kept in lock-step with `workers`, used as a count fallback);
//  • isWorking   = whether THIS viewer is one of them (drives only their own take/leave toggle).
function subtaskWorkerCount(s: Todo): number {
  return s.workerCount ?? (s.workers?.length ?? 0)
}
function subtaskWorkers(s: Todo): TodoWorker[] {
  return s.workers ?? []
}
/** Stable identity fingerprint of a subtask's workers, so polling re-renders on a real change
 *  (someone joined/left) but not on identical data — even when the worker count is unchanged. */
function workersSignature(s: Todo): string {
  return (s.workers ?? []).map((w) => w.userId).sort().join("|")
}
/** First name (or a graceful fallback) for a worker chip. */
function workerFirstName(w: TodoWorker): string {
  const n = (w.name ?? "").trim()
  return n ? n.split(/\s+/)[0] : "Someone"
}
/** "Anna" · "Anna, Ivan" · "Anna, Ivan +2" — who is working, compactly. */
function workersLabel(workers: TodoWorker[], count: number): string {
  if (workers.length === 0) return `${count} working`
  const names = workers.map(workerFirstName)
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]}, ${names[1]}`
  return `${names[0]}, ${names[1]} +${names.length - 2}`
}

interface BranchFeedProps {
  todoId: string
  isOwner: boolean
  refreshKey?: number
  // Persists the task description (the single source of truth, owned by Todo). The pinned
  // "Author's Note" is this description — editing/adding/clearing it goes through here, not a
  // stored genesis comment. Undefined for non-owners (read-only note).
  onSaveDescription?: (text: string) => Promise<void>
  // ── Compose-panel task actions (surfaced inside the "+" menu) ──
  // Whether the viewer currently has this task in progress (owner) / is working on it (viewer).
  inProgress?: boolean
  // Whether the task is already completed (toggles the complete action into a "reopen").
  isCompleted?: boolean
  // The author's real completion (global Status == Done). When true, a non-owner may NOT reopen —
  // the task is closed for everyone — so the Restore action is hidden for them and only Duplicate
  // remains. A non-owner may still restore their own per-viewer completion while this is false.
  ownerCompleted?: boolean
  // Server-fetched open-subtask count from the parent task DTO. Serves as a safe fallback for
  // the "still has unfinished subtasks?" guard before the live subtask list has finished its
  // first async load — prevents the race condition where the guard reads 0 from the empty
  // initial state and lets a completion through silently. Authoritative once subtasks are loaded.
  openSubtaskCount?: number
  onOpenSubtaskCountChange?: (count: number) => void
  // Take the task into work (owner → In Progress, viewer → join). Hidden when undefined.
  onStartWork?: () => Promise<void>
  // Stop working / leave the task. Hidden when undefined.
  onStopWork?: () => Promise<void>
  // Complete (or reopen) the task. Hidden when undefined.
  onCompleteTask?: () => Promise<void>
  // Duplicate the task into a fresh copy (owner-only; surfaced once the task is completed).
  onDuplicate?: () => Promise<void>
}

// Compose modes — a plain branch message, the task description, or a new subtask. Subtasks are
// authored exactly like the description: pick it from the "+" menu, type into the same field, send.
type ComposeMode = "text" | "description" | "subtask"

const COMPOSER_TEXT = {
  text: {
    label: "Branch message", submit: "Send message", compact: "Write in branch…",
    placeholder: "Write in branch… ↵ to send · ⇧↵ new line",
  },
  description: {
    label: "Task description", submit: "Save description", compact: "Description…",
    placeholder: "Enter task description… ↵ to save · ⇧↵ new line",
  },
  subtask: {
    label: "Subtask title", submit: "Add subtask", compact: "Add a subtask…",
    placeholder: "Add a subtask… ↵ to add",
  },
} as const

// What the composer is currently replying to. Captured client-side purely for the chip preview —
// the server re-validates the target and takes its own snapshot on write.
interface ReplyDraft {
  type: ReplyTargetType
  id: string
  authorId?: string | null
  authorName?: string | null
  authorAvatarUrl?: string | null
  preview: string
}

// Quote accents follow the branch surface, the subtask work state, or the
// neutral divider for a deleted target.
const QUOTE_ACCENT_COMMENT = "var(--pl-accent-surface)"
const QUOTE_ACCENT_SUBTASK = "var(--pl-warn-surface)"
const QUOTE_ACCENT_DELETED = "var(--pl-line)"

// Completion attribution for a subtask, parsed from its (now hidden) "completed a subtask" system
// comment and rendered as a no-icon reply in the subtask's sub-branch. Creation is intentionally
// NOT surfaced — a subtask never shows a "created" notification.
interface SubtaskMeta {
  completedBy?: string
  completedAt?: string
}

// A single reply inside a thread, paired with whether its quote should show. The quote is shown
// ONLY when the reply answers another reply (its branch position already says it belongs to the
// root, so a direct reply to the root needs no quote). See resolveThreads.
interface ThreadReply {
  comment: TodoComment
  showQuote: boolean
}

// Main-rail items. A regular message and a subtask card each carry the (flattened, chronological)
// thread of replies that hang beneath them as a sub-branch. System events and unresolved
// "orphan" replies (whose root is on an unloaded page) stand alone on the rail.
type FeedItem =
  | { type: "separator"; label: string; key: string }
  | { type: "comment";   comment: TodoComment; replies: ThreadReply[] }
  | { type: "subtask";   subtask: Todo; meta: SubtaskMeta; replies: ThreadReply[] }
  | { type: "orphan";    comment: TodoComment }

// A reply's ultimate thread root: a top-level message ("comment") or a subtask card ("subtask").
type ThreadRoot = { kind: "comment" | "subtask"; id: string }

const CompactActions = createContext(false)
const reduceBranchMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true
// Real 44px columns keep neighbouring hit areas disjoint. Only the inner tiles
// are painted, preserving the compact appearance without covering the input.
const COMPOSE_BUTTON = "group/compose grid h-11 w-11 shrink-0 cursor-pointer place-items-center p-0 disabled:cursor-default"
const COMPOSE_TILE = "pointer-events-none grid h-8 w-8 place-items-center rounded-[10px] transition-colors duration-fast"

// Resolves, for every reply, the root its thread hangs from — by walking the reply chain up until
// it reaches a top-level message or a subtask. Returns:
//  • repliesByRoot — root key ("c:<id>" / "s:<id>") → its flattened, chronological replies;
//  • orphanIds     — replies whose root isn't on the rail (including a missing subtask).
function resolveThreads(comments: TodoComment[], byId: Map<string, TodoComment>, cards: ReadonlyMap<string, SubtaskMeta>): {
  repliesByRoot: Map<string, ThreadReply[]>
  orphanIds: Set<string>
} {
  const rootCache = new Map<string, ThreadRoot | null>()

  const rootOf = (c: TodoComment, seen: Set<string>): ThreadRoot | null => {
    const cached = rootCache.get(c.id)
    if (cached !== undefined) return cached
    if (seen.has(c.id)) return null // defensive cycle guard
    seen.add(c.id)

    let result: ThreadRoot | null
    if (c.replyToType === "subtask") {
      result = c.replyToId && cards.has(c.replyToId) ? { kind: "subtask", id: c.replyToId } : null
    } else if (c.replyToType === "comment" && c.replyToId) {
      const target = byId.get(c.replyToId)
      if (!target) result = null                          // target on an unloaded page
      else if (!target.replyToType) result = { kind: "comment", id: target.id } // target is a root message
      else result = rootOf(target, seen)                  // target is itself a reply → keep climbing
    } else {
      result = null
    }
    rootCache.set(c.id, result)
    return result
  }

  // A reply shows its quote iff the thing it directly answers is itself a reply. A direct reply to
  // a root message or a subtask shows none — the sub-branch already conveys the target.
  const showQuoteFor = (c: TodoComment): boolean => {
    if (c.replyToType === "subtask") return false
    if (c.replyToType === "comment" && c.replyToId) {
      const target = byId.get(c.replyToId)
      if (!target) return true            // unknown target → keep the quote for context
      return !!target.replyToType         // quote only when answering another reply
    }
    return false
  }

  const repliesByRoot = new Map<string, ThreadReply[]>()
  const orphanIds = new Set<string>()

  for (const c of comments) {
    if (c.isSystemComment || !c.replyToType) continue // system events & root messages aren't thread members
    const root = rootOf(c, new Set())
    if (!root) { orphanIds.add(c.id); continue }
    const key = `${root.kind === "subtask" ? "s" : "c"}:${root.id}`
    const list = repliesByRoot.get(key) ?? []
    list.push({ comment: c, showQuote: showQuoteFor(c) })
    repliesByRoot.set(key, list)
  }

  // Each thread is shown oldest-first, like the main rail.
  for (const list of repliesByRoot.values()) {
    list.sort((a, b) => Date.parse(a.comment.createdAt) - Date.parse(b.comment.createdAt))
  }

  return { repliesByRoot, orphanIds }
}

// Match the first lifecycle verb, before the optional title. The title itself
// can contain "completed a subtask:" and must never supply the actor.
const SUBTASK_ACTIVITY = /^(.*?)\s+(added|completed) a subtask(?::|$)/i

// Author profiles and quotes are enriched on read, independently of the reply's edit time.
function sameBranchComment(a: TodoComment, b: TodoComment): boolean {
  return a.content === b.content && a.updatedAt === b.updatedAt && a.isEdited === b.isEdited &&
    a.format === b.format && a.revision === b.revision &&
    a.authorName === b.authorName && (a.authorAvatarUrl ?? null) === (b.authorAvatarUrl ?? null) &&
    (a.sourceSubtaskId ?? null) === (b.sourceSubtaskId ?? null) &&
    (a.replyToType ?? null) === (b.replyToType ?? null) && (a.replyToId ?? null) === (b.replyToId ?? null) &&
    (a.replyToAuthorId ?? null) === (b.replyToAuthorId ?? null) &&
    (a.replyToAuthorName ?? null) === (b.replyToAuthorName ?? null) &&
    (a.replyToAuthorAvatarUrl ?? null) === (b.replyToAuthorAvatarUrl ?? null) &&
    (a.replyToPreview ?? null) === (b.replyToPreview ?? null) && !!a.replyToDeleted === !!b.replyToDeleted
}

function compareBranchTime(a: string, b: string): number {
  if (a === b) return 0
  const millis = Date.parse(a) - Date.parse(b)
  if (millis) return millis
  // Date.parse truncates to milliseconds. The API can include up to seven fractional digits.
  const fraction = (iso: string) => Number(iso.match(/\.\d+/)?.[0] ?? 0)
  return fraction(a) - fraction(b)
}

function compareBranchComments(a: TodoComment, b: TodoComment): number {
  const pinned = Number(!!b.isGenesisComment) - Number(!!a.isGenesisComment)
  if (pinned) return pinned
  const time = compareBranchTime(a.createdAt, b.createdAt)
  if (time) return time
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

// Framer applies temporary transforms while neighbouring rows move. Read layout
// coordinates so the scroll correction uses the settled position of the row.
function rowTop(row: HTMLElement) {
  let top = 0
  for (let node: HTMLElement | null = row; node; node = node.offsetParent as HTMLElement | null) top += node.offsetTop
  return top
}

// Builds the rail. Top-level messages, subtask cards and system events sit on the main rail in
// chronological order; **replies do not** — each reply is grouped into a flattened sub-branch
// (thread) hanging beneath its root message/subtask (see resolveThreads), so the branch reads as
// nested conversations rather than one flat stream. A subtask's lifecycle system comments are
// hidden from the rail entirely (creation never shown; completion folded into the icon-less
// completion reply). Cards anchor on their own creation time; threads hang under their root.
function buildFeed(comments: TodoComment[], subtasks: Todo[]) {
  const metaById = new Map<string, SubtaskMeta>()
  for (const s of subtasks) metaById.set(s.id, {})

  // Resolve the reply threads once; the result keys each root to its flattened replies.
  const byId = new Map(comments.filter(c => !c.isSystemComment).map((c) => [c.id, c]))
  const { repliesByRoot, orphanIds } = resolveThreads(comments, byId, metaById)

  type Ev =
    | { time: string; order: number; kind: "comment"; comment: TodoComment }
    | { time: string; order: number; kind: "subtask"; subtask: Todo }
    | { time: string; order: number; kind: "orphan";  comment: TodoComment }
  const evs: Ev[] = []
  for (const c of comments) {
    const activity = c.isSystemComment && SUBTASK_ACTIVITY.exec(c.content)
    if (activity) {
      // Only a source ID links an event to a card. Legacy rows stay hidden
      // without guessing from a title, even when it happens to be unique.
      const meta = c.sourceSubtaskId && metaById.get(c.sourceSubtaskId)
      if (meta && activity[2].toLowerCase() === "completed" &&
          (!meta.completedAt || compareBranchTime(meta.completedAt, c.createdAt) < 0)) {
        meta.completedBy = activity[1].trim() || undefined
        meta.completedAt = c.createdAt
      }
      continue
    }
    // Replies live inside their root's sub-branch, not on the main rail — unless their root could
    // not be resolved (its ancestor is on an older, unloaded page), in which case they stand alone
    // so they are never lost.
    if (!c.isSystemComment && c.replyToType) {
      if (orphanIds.has(c.id)) evs.push({ time: c.createdAt, order: 0, kind: "orphan", comment: c })
      continue
    }
    evs.push({ time: c.createdAt, order: 0, kind: "comment", comment: c })
  }
  // The subtask card anchors on its own creation time; order:1 keeps it after same-time comments.
  for (const s of subtasks) evs.push({ time: s.createdAt, order: 1, kind: "subtask", subtask: s })
  evs.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || a.order - b.order)

  const items: FeedItem[] = []
  let lastDay = ""
  for (const e of evs) {
    // Keep one separator per local calendar day. Keying by the first message
    // would leave a duplicate in the exit animation after that message disappears.
    const day = new Date(e.time).toDateString()
    if (day !== lastDay) {
      items.push({ type: "separator", label: formatDayLabel(e.time), key: `sep-${day}` })
      lastDay = day
    }
    if (e.kind === "comment") {
      items.push({ type: "comment", comment: e.comment, replies: repliesByRoot.get(`c:${e.comment.id}`) ?? [] })
    } else if (e.kind === "subtask") {
      items.push({
        type: "subtask",
        subtask: e.subtask,
        meta: metaById.get(e.subtask.id) ?? {},
        replies: repliesByRoot.get(`s:${e.subtask.id}`) ?? [],
      })
    } else {
      items.push({ type: "orphan", comment: e.comment })
    }
  }
  return items
}

export function BranchFeed(props: BranchFeedProps) {
  return <BranchTimeline key={props.todoId} {...props} />
}

function BranchTimeline({
  todoId, isOwner, refreshKey, onSaveDescription,
  inProgress = false, isCompleted = false, ownerCompleted = false,
  openSubtaskCount: seedOpenSubtaskCount = 0, onOpenSubtaskCountChange,
  onStartWork, onStopWork, onCompleteTask, onDuplicate,
}: BranchFeedProps) {
  // One listener for the whole feed. A touch user cannot hover over the delete strip.
  const [compactActions, setCompactActions] = useState(false)
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 639.98px), (hover: none), (pointer: coarse)")
    if (!media) return
    const sync = () => setCompactActions(media.matches)
    sync()
    media.addEventListener("change", sync)
    return () => media.removeEventListener("change", sync)
  }, [])

  const [subtasks,   setSubtasks]   = useState<Todo[]>([])
  const [newContent, setNewContent] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [editor, setEditor] = useState<{ source: TodoComment; content: string; version: number } | null>(null)
  const editorVersion = useRef(0)
  const editSource = editor?.source
  const editingId = editSource?.id ?? null
  const editContent = editor?.content ?? ""
  const setEditContent = (content: string) => setEditor(prev => prev && { ...prev, content })
  const [formatting, setFormatting] = useState(false)
  const [editingGenesis,   setEditingGenesis]   = useState(false)
  const [genesisEditContent, setGenesisEditContent] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [composeMode, setComposeMode] = useState<ComposeMode>("text")
  const [plusMenuOpen, setPlusMenuOpen] = useState(false)
  // Pinned Author's Note: condensed sticky header is shown once the full card scrolls away.
  const [genesisOutOfView, setGenesisOutOfView] = useState(false)
  const [genesisHighlight,  setGenesisHighlight]  = useState(false)
  // Which task action (if any) is currently awaiting its async handler.
  const [actionPending, setActionPending] = useState<null | "work" | "complete" | "duplicate">(null)
  // Per-subtask in-flight guard so double-clicks can't race (and polling won't clobber optimism).
  const [subtaskPending, setSubtaskPending] = useState<Set<string>>(new Set())
  // What the composer is replying to (chip above the compose box); null = a plain message.
  const [replyDraft, setReplyDraft] = useState<ReplyDraft | null>(null)
  // Feed node currently pulsing after a quote-jump ("c-{id}" / "s-{id}").
  const [flashKey, setFlashKey] = useState<string | null>(null)
  const [unloadedQuote, setUnloadedQuote] = useState<string | null>(null)
  // Whether the "finish a task that still has unfinished subtasks?" confirmation is open.
  const [completeWarnOpen, setCompleteWarnOpen] = useState(false)

  // Live presence: who else is typing in this branch right now, and a notifier to call on keystroke.
  // The full viewer profile (name + avatar) feeds the optimistic "in work" presence when the viewer
  // takes a subtask into work, so their chip appears instantly before the server reload confirms it.
  const viewerUser = useAuthStore((s) => s.user)
  const viewerId = viewerUser?.userId
  const { typingNames, notifyTyping } = useTyping(todoId, true)

  // Unread notifications for this branch — shown by the composer, then marked read once the viewer
  // has had a moment to see them (the "becomes inactive once seen" behavior). New notifications that
  // arrive while the branch is open flash the count, then clear on the next tick.
  const branchUnread = useTaskUnread(todoId)
  const perTaskTruncated = useNotificationStore((s) => s.perTaskTruncated)
  const markTaskRead = useNotificationStore((s) => s.markTaskRead)
  useEffect(() => {
    if (!todoId || (!branchUnread?.count && !perTaskTruncated)) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      clearTimeout(timer)
      if (document.visibilityState !== "visible") return
      timer = setTimeout(() => {
        if (document.visibilityState === "visible") void markTaskRead(todoId)
      }, 1200)
    }
    schedule()
    document.addEventListener("visibilitychange", schedule)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", schedule)
    }
  }, [todoId, branchUnread, perTaskTruncated, markTaskRead])

  const feedRef           = useRef<HTMLDivElement>(null)
  const beforeFormatting  = useRef<number | null>(null)
  const composeRef        = useRef<HTMLTextAreaElement>(null)
  const genesisEditRef    = useRef<HTMLTextAreaElement>(null)
  const genesisCardRef    = useRef<HTMLDivElement>(null)
  const plusBtnRef        = useRef<HTMLButtonElement>(null)
  const plusMenuRef       = useRef<HTMLDivElement>(null)
  const highlightTimer    = useRef<ReturnType<typeof setTimeout> | null>(null)
  // After a full (replace) load, pin the view to the newest message at the bottom.
  const pinBottomRef      = useRef(false)
  // Subtasks currently mid-write — polling must not revert their optimistic state.
  const subtaskPendingRef = useRef<Set<string>>(new Set())
  // Each list request owns the IDs it must leave alone, even if a write finishes
  // before the response arrives. A later request supersedes the earlier one.
  const activeSubtaskRead = useRef<Set<string> | null>(null)
  // System-comment ids hidden client-side after a subtask delete, until the async cascade lands —
  // keeps the deleted subtask's announcement(s) from flickering back via polling/reloads.
  const suppressedCommentIds = useRef<Set<string>>(new Set())
  // Pending post-action catch-up reloads (the status system-comment is produced asynchronously).
  const retryTimers       = useRef<ReturnType<typeof setTimeout>[]>([])
  // Feed item DOM nodes by key ("c-{commentId}" / "s-{subtaskId}") for quote-jump scrolling.
  const itemNodes         = useRef(new Map<string, HTMLDivElement>())
  const flashTimers       = useRef<ReturnType<typeof setTimeout>[]>([])
  // True after the first successful fetchSubtasks response. Before that, the live subtask list
  // is empty (initial state) and cannot be trusted for the completion guard — we fall back to
  // the seed count from the parent DTO to avoid a race condition where plain (Todo-status)
  // subtasks are silently ignored because the guard ran before the list loaded.
  const subtasksLoadedRef = useRef(false)
  const subtaskSnapshotAt = useRef<number | null>(null)
  const [confirmed] = useState(() => onOpenSubtaskCountChange &&
    trackOpenSubtasks(seedOpenSubtaskCount, onOpenSubtaskCountChange))

  const setSubtaskBusy = (id: string, on: boolean) => {
    const pending = subtaskPendingRef.current
    if (on) {
      pending.add(id)
      activeSubtaskRead.current?.add(id)
    } else {
      pending.delete(id)
    }
    setSubtaskPending(new Set(pending))
  }

  const {
    items: comments, setTimeline, remove, loading, initialReadFailed, pending, hasMore, readLatest, reload, loadMore,
    invalidateRefresh,
  } = useCommentPages(todoId, true)

  const reading = useRef<{ key: string; top: number; scroll: number } | null>(null)
  const rememberPosition = useCallback((keep: (key: string) => boolean) => {
    reading.current = null
    const feed = feedRef.current
    if (!feed || feed.scrollTop <= 0 || feed.scrollHeight - feed.scrollTop - feed.clientHeight < 48) return
    const viewport = feed.getBoundingClientRect()
    for (const [key, row] of itemNodes.current) {
      if (!keep(key)) continue
      const bounds = row.getBoundingClientRect()
      if (bounds.bottom <= viewport.top || bounds.top >= viewport.bottom) continue
      reading.current = { key, top: rowTop(row), scroll: feed.scrollTop }
      break
    }
  }, [])
  const displayed = useRef(comments)
  useLayoutEffect(() => {
    displayed.current = comments
    const anchor = reading.current
    reading.current = null
    const feed = feedRef.current
    if (!anchor || !feed || feed.scrollTop !== anchor.scroll) return
    const row = itemNodes.current.get(anchor.key)
    if (row) feed.scrollTop += rowTop(row) - anchor.top
  }, [comments])

  // A POST can be committed before its response reaches the composer. Retain
  // only the IDs removed during that one write, never the removed message text.
  const deletionsDuringPost = useRef<Set<string> | null>(null)
  const redactMessage = useCallback((id: string) => {
    deletionsDuringPost.current?.add(id)
    setEditor(prev => prev?.source.id === id ? null : prev)
    setReplyDraft(prev => prev?.type === "comment" && prev.id === id ? null : prev)
    rememberPosition(key => key !== "c-" + id)
    remove(id)
    setTimeline(prev => ({
      ...prev,
      items: prev.items.map(row => row.replyToType === "comment" && row.replyToId === id
        ? { ...row, replyToDeleted: true, replyToPreview: null }
        : row),
    }))
  }, [rememberPosition, remove, setTimeline])

  // The composer is independent of the feed. Keep the unsent text, but never
  // keep displaying a removed or superseded quote in the chip after a refresh.
  useLayoutEffect(() => {
    // Missing from a partial list does not mean deleted. A confirmed deletion
    // event handles the sparse case immediately, even while the read is offline.
    const complete = !loading && !initialReadFailed && !hasMore
    if (replyDraft?.type === "comment") {
      const target = comments.find(c => c.id === replyDraft.id)
      if (!target && complete) setReplyDraft(null)
      else {
        const preview = !target || target.format === "markdown-v1" ? "Reply to message" : target.content
        if (preview !== replyDraft.preview) setReplyDraft({ ...replyDraft, preview })
      }
    }
    if (complete && editingId && !comments.some(c => c.id === editingId)) setEditor(null)
  }, [comments, editingId, replyDraft, loading, initialReadFailed, hasMore])

  // Fetch the parent's subtasks and merge by id, so server truth flows in (other users' edits,
  // completions, the inherited category) without flickering away an in-flight optimistic change.
  const loadSubtasks = useCallback(async () => {
    const requestedAt = Date.now()
    const protectedIds = new Set(subtaskPendingRef.current)
    activeSubtaskRead.current = protectedIds
    try {
      // Best-effort enrichment + polling — failures are swallowed, so don't log them.
      const list = await fetchSubtasks(todoId, { silent: true })
      if (activeSubtaskRead.current !== protectedIds) return
      setSubtasks((prev) => {
        const prevById = new Map(prev.map((s) => [s.id, s]))
        const byId = new Map<string, Todo>()
        let changed = false
        for (const s of list) {
          const existing = prevById.get(s.id)
          // A protected ID absent locally was deleted. Never reinsert it from this read.
          if (protectedIds.has(s.id)) {
            if (existing) byId.set(s.id, existing)
            continue
          }
          // Refresh on any change a viewer must see — including another participant joining/leaving
          // (so the live "who's working" presence updates) and the viewer's own membership. Compare
          // the worker identity set, not just the count, so a same-count swap still re-renders.
          if (!existing || existing.status !== s.status || existing.title !== s.title ||
              (existing.workerCount ?? 0) !== (s.workerCount ?? 0) || !!existing.isWorking !== !!s.isWorking ||
              workersSignature(existing) !== workersSignature(s)) {
            changed = true
          }
          byId.set(s.id, s)
        }
        // A read started before a write can also be missing the row entirely.
        for (const s of prev) {
          if (byId.has(s.id)) continue
          if (protectedIds.has(s.id)) byId.set(s.id, s)
          else changed = true
        }
        if (!changed && byId.size === prev.length) return prev
        return Array.from(byId.values()).sort(compareSubtaskCreation)
      })
      // Mark the list as having loaded at least once so requestComplete can trust the live count
      // instead of falling back to the parent DTO seed. Set after setSubtasks so any subsequent
      // synchronous read of openSubtaskCount already reflects the fetched data.
      subtasksLoadedRef.current = true
      subtaskSnapshotAt.current = requestedAt
      confirmed?.read(list, protectedIds)
    } catch {
      // Keep the last known count for completion, but retry on the next branch signal.
      if (activeSubtaskRead.current === protectedIds) subtaskSnapshotAt.current = null
    } finally {
      if (activeSubtaskRead.current === protectedIds) activeSubtaskRead.current = null
    }
  }, [todoId, confirmed])

  const isAtBottom = () => {
    const el = feedRef.current
    if (!el) return true
    return el.scrollHeight - el.scrollTop - el.clientHeight < 48
  }

  // Live-merge the newest page into the feed without disrupting the reader's scroll position.
  // Adds comments the client hasn't seen yet (new messages, the async status system-comment) and
  // refreshes any whose content/edit-time changed — picked up by polling and post-action retries,
  // so other users' activity appears without re-opening the modal.
  const mergeLatest = useCallback(async (reconcile = false) => {
    try {
      const tail = await readLatest(reconcile)
      if (!tail?.isCurrent()) return

      const stickToBottom = isAtBottom()
      if (!stickToBottom && tail.prefixLength !== undefined &&
          displayed.current.some((row, i) => row.id !== tail.items[i]?.id || row.content !== tail.items[i]?.content)) {
        const remaining = new Set(tail.items.map(row => "c-" + row.id))
        rememberPosition(key => key.startsWith("s-") || remaining.has(key))
      }
      setTimeline((prev) => {
        const byId = new Map(prev.items.map((c) => [c.id, c]))
        if (tail.prefixLength !== undefined) {
          // A complete read of the opened window is authoritative for membership.
          // Unioning its IDs into the previous list would resurrect deleted rows.
          const items = tail.items.map(c => {
            const existing = byId.get(c.id)
            return existing && ((existing.revision ?? 0) > (c.revision ?? 0) || sameBranchComment(existing, c))
              ? existing : c
          })
          if (items.length === prev.items.length && items.every((c, i) => c === prev.items[i]) &&
              prev.totalCount === tail.totalCount && prev.prefixLength === tail.prefixLength) return prev
          if (stickToBottom && items.some(c => !byId.has(c.id))) pinBottomRef.current = true
          return { ...prev, items, totalCount: tail.totalCount, prefixLength: tail.prefixLength, livePages: tail.livePages }
        }
        let changed = false
        for (const c of tail.items) {
          const existing = byId.get(c.id)
          if (existing && (existing.revision ?? 0) > (c.revision ?? 0)) continue
          if (!existing || !sameBranchComment(existing, c)) {
            byId.set(c.id, c); changed = true
          }
        }
        if (!changed) return prev.totalCount === tail.totalCount ? prev : { ...prev, totalCount: tail.totalCount }
        // Only re-pin to the bottom when the reader was already there and new content arrived.
        if (stickToBottom) pinBottomRef.current = true
        const merged = Array.from(byId.values()).sort(compareBranchComments)
        const livePages = [...new Set([...(prev.livePages ?? []), ...tail.livePages])]
        return { ...prev, items: merged, totalCount: tail.totalCount, livePages }
      })
    } catch {
      /* silent — polling is best-effort */
    }
  }, [readLatest, rememberPosition, setTimeline])

  const reloadMessages = useCallback(() => {
    void reload(() => { pinBottomRef.current = true })
  }, [reload])

  useEffect(() => {
    reloadMessages()
    void loadSubtasks()
    return () => { activeSubtaskRead.current = null }
  }, [reloadMessages, loadSubtasks, refreshKey])

  // After an action bumps refreshKey, the resulting status system-comment is materialised
  // asynchronously (Outbox → Inbox). Schedule a few short catch-up merges so it appears within
  // ~1–2s without the user re-opening the modal. Subtasks are pulled on the same cadence so a
  // freshly-created card snaps in beneath its announcement.
  const previousRefreshKey = useRef(refreshKey)
  useEffect(() => {
    // The parent counter can already be nonzero when this task opens. The
    // initial read above is sufficient until an action changes the counter.
    const changed = refreshKey !== previousRefreshKey.current
    previousRefreshKey.current = refreshKey
    if (changed && refreshKey !== undefined) {
      retryTimers.current = [500, 1500, 3500]
        .map((ms) => setTimeout(() => { void mergeLatest(); void loadSubtasks() }, ms))
    }
    // Local writes also add retries, including on pages without a refresh key.
    return () => { retryTimers.current.forEach(clearTimeout); retryTimers.current = [] }
  }, [refreshKey, mergeLatest, loadSubtasks])

  // Gentle live polling while the branch is open — picks up other participants' messages/edits and
  // subtask changes. Paused while the viewer is editing so a refresh never clobbers a draft. The
  // 9s cadence is a backstop for missed room events, including actions in another tab.
  useEffect(() => {
    if (editingId || editingGenesis) return
    let checking = false
    const id = setInterval(() => {
      if (!checking) {
        checking = true
        void mergeLatest(true).finally(() => { checking = false })
      }
      void loadSubtasks()
    }, BRANCH_POLL_MS)
    return () => clearInterval(id)
  }, [mergeLatest, loadSubtasks, editingId, editingGenesis])

  // ── Live push ──────────────────────────────────────────────────────────────
  // Join this task's branch room. When anyone else adds/edits/deletes a message, changes a subtask,
  // or the task's status changes, pull the delta instantly instead of waiting for the 9s poll above
  // (which also repairs missed room events). A comment edit or deletion may originate on a
  // second device signed into the same account. The actor ID cannot distinguish those events.
  useBranchRoom(
    todoId,
    useCallback(
      (payload) => {
        const removed = payload.action === "comment.deleted"
        const changed = removed || payload.action === "comment.updated"
        if (!changed && sameUserId(payload.actorId, viewerId)) return
        if (removed && payload.entityId) redactMessage(payload.entityId)
        void mergeLatest(changed)
        // Comments cannot mutate the subtask list. Keep the full refresh for activity,
        // new event types and recovery, including a failed read after a good snapshot.
        const commentOnly = payload.action === "comment.added" ||
          payload.action === "comment.updated" || payload.action === "comment.deleted"
        const age = subtaskSnapshotAt.current === null ? -1 : Date.now() - subtaskSnapshotAt.current
        // A paused or throttled poll cannot repair a missed subtask event on schedule.
        if (!commentOnly || editingId || editingGenesis || age < 0 || age >= BRANCH_POLL_MS) {
          void loadSubtasks()
        }
      },
      [mergeLatest, loadSubtasks, viewerId, editingId, editingGenesis, redactMessage],
    ),
  )

  const genesis = comments.find((c) => c.isGenesisComment) ?? null
  // Keep suppressed rows in the raw page until the server cascade changes its offsets.
  const stream = comments.filter(c => !c.isGenesisComment && !suppressedCommentIds.current.has(c.id))

  const scrollToBottom = () => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight
    }
  }

  // A reader scrolling up or following a quote takes precedence over late layout.
  const releasePin = () => { pinBottomRef.current = false; reading.current = null }

  // Preview and its lazy content shrink the viewport in separate frames.
  // Follow only a reader who was flush with the bottom before each resize.
  useLayoutEffect(() => {
    const feed = feedRef.current
    if (!formatting || composeMode !== "text" || !feed) return
    let previous = beforeFormatting.current ?? feed.clientHeight
    beforeFormatting.current = null
    const resize = () => {
      const height = feed.clientHeight
      if (height < previous && feed.scrollHeight - feed.scrollTop <= previous + 1) {
        feed.scrollTop = feed.scrollHeight - height
      }
      previous = height
    }
    resize()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(resize)
    observer.observe(feed)
    return () => observer.disconnect()
  }, [formatting, composeMode])

  // Honour a pending pin-to-bottom request once the new content has laid out. The programmatic
  // scrollTop change fires onScroll, which re-evaluates the condensed-note visibility.
  useEffect(() => {
    if (!pinBottomRef.current) return
    // Stay pinned across the initial settle: late layout (avatar images decoding, async subtask
    // cards arriving in a SEPARATE fetch) used to land *after* the one-shot scroll and leave the
    // branch stranded above the newest message. We scroll now + over the next frames, and only
    // RELEASE the pin ~600ms after the last comments/subtasks change (each re-run cancels the
    // pending release, so it always waits for content to settle). The programmatic scrollTop also
    // fires onScroll, refreshing the condensed-note visibility.
    const followLatest = () => { if (pinBottomRef.current) scrollToBottom() }
    followLatest()
    const raf = requestAnimationFrame(followLatest)
    const t1 = setTimeout(followLatest, 120)
    const t2 = setTimeout(followLatest, 360)
    const release = setTimeout(releasePin, 600)
    return () => { cancelAnimationFrame(raf); clearTimeout(t1); clearTimeout(t2); clearTimeout(release) }
  }, [comments, subtasks])

  // ── Pinned Author's Note: show the condensed header once the full card scrolls past the top ──
  const updateGenesisVisibility = useCallback(() => {
    const scroller = feedRef.current
    const card     = genesisCardRef.current
    if (!scroller || !card) {
      setGenesisOutOfView(false)
      return
    }
    // Reveal the condensed bar when all but the last ~24px of the card has scrolled away.
    const threshold = card.offsetTop + card.offsetHeight - 24
    setGenesisOutOfView(scroller.scrollTop > threshold)
  }, [])

  // Re-evaluate visibility whenever the feed (re)loads or the note appears/disappears.
  useEffect(() => {
    const id = requestAnimationFrame(updateGenesisVisibility)
    return () => cancelAnimationFrame(id)
  }, [updateGenesisVisibility, loading, comments.length, editingGenesis])

  // Focus the destination before the floating shortcut leaves the screen.
  const scrollToGenesis = useCallback(() => {
    releasePin()
    const instant = reduceBranchMotion()
    genesisCardRef.current?.focus({ preventScroll: true })
    feedRef.current?.scrollTo({ top: 0, behavior: instant ? "instant" : "smooth" })
    setGenesisHighlight(instant)
    if (highlightTimer.current) clearTimeout(highlightTimer.current)
    if (instant) {
      highlightTimer.current = setTimeout(() => setGenesisHighlight(false), 1100)
      return
    }
    // Defer the pulse a touch so it lands as the card settles into view.
    highlightTimer.current = setTimeout(() => {
      setGenesisHighlight(true)
      highlightTimer.current = setTimeout(() => setGenesisHighlight(false), 1100)
    }, 220)
  }, [])

  useEffect(() => () => { if (highlightTimer.current) clearTimeout(highlightTimer.current) }, [])
  useEffect(() => () => { flashTimers.current.forEach(clearTimeout) }, [])

  // ── Replies ────────────────────────────────────────────────────────────────────────────────

  // Ref-callback registry: feed rows register themselves so a quote click can scroll to its
  // target. Keys: "c-{commentId}" for messages/replies, "s-{subtaskId}" for subtask cards.
  const registerNode = useCallback((key: string) => (el: HTMLDivElement | null) => {
    if (el) itemNodes.current.set(key, el)
    else itemNodes.current.delete(key)
  }, [])

  // Begin replying: drop any special compose mode (a reply is a plain branch message),
  // show the chip and put the caret in the composer.
  const startReply = useCallback((draft: ReplyDraft) => {
    setComposeMode("text")
    setPlusMenuOpen(false)
    setReplyDraft(draft)
    // The textarea stays mounted. A delayed focus can steal the next keystroke.
    composeRef.current?.focus()
  }, [])

  const cancelReply = useCallback(() => setReplyDraft(null), [])

  useLayoutEffect(() => {
    if (unloadedQuote && itemNodes.current.has(unloadedQuote)) setUnloadedQuote(null)
  }, [comments, subtasks, unloadedQuote])

  // Loading an earlier page is a separate choice. Never steal focus after a late response.
  const jumpToQuoted = useCallback((type: ReplyTargetType, id: string) => {
    const key = type === "subtask" ? `s-${id}` : `c-${id}`
    const el = itemNodes.current.get(key)
    if (!el) {
      setUnloadedQuote(key)
      return
    }
    setUnloadedQuote(null)
    releasePin()
    const instant = reduceBranchMotion()
    el.focus({ preventScroll: true })
    el.scrollIntoView({ behavior: instant ? "instant" : "smooth", block: "center" })
    flashTimers.current.forEach(clearTimeout)
    setFlashKey(instant ? key : null)
    flashTimers.current = [
      ...(instant ? [] : [setTimeout(() => setFlashKey(key), 240)]),
      setTimeout(() => setFlashKey(null), 1500),
    ]
  }, [])

  // Run a compose-panel task action (take/leave/complete/restore/duplicate) with a pending indicator.
  const runAction = async (kind: "work" | "complete" | "duplicate", fn?: () => Promise<void>) => {
    if (!fn || actionPending) return
    setActionPending(kind)
    try {
      await fn()
    } catch (e) {
      setError(getApiErrorMessage(e))
    } finally {
      setActionPending(null)
      setPlusMenuOpen(false)
    }
  }

  // Subtasks of this branch still open — drives the "finish anyway?" confirmation.
  // Uses the live subtask list once it has been fetched (authoritative); falls back to the
  // seed count from the parent DTO while the first async load is still in-flight.  Without
  // the fallback a race condition silently clears the guard: subtasks starts as [] so the
  // filter always returns 0 until fetchSubtasks resolves, causing plain (Todo-status)
  // subtasks to be ignored when the user clicks "Complete task" quickly after opening the modal.
  const liveOpenSubtaskCount = subtasks.filter((s) => !isSubtaskDone(s)).length
  const openSubtaskCount = subtasksLoadedRef.current
    ? liveOpenSubtaskCount
    : Math.max(liveOpenSubtaskCount, seedOpenSubtaskCount)

  // Complete the task, but first warn when it still has unfinished subtasks (unless the viewer opted
  // out). Confirming runs the normal complete action; "Keep working" just dismisses.
  const requestComplete = () => {
    if (!onCompleteTask || actionPending) return
    if (openSubtaskCount > 0 && !getBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING)) {
      setPlusMenuOpen(false)
      setCompleteWarnOpen(true)
      return
    }
    void runAction("complete", onCompleteTask)
  }

  const showWorkAction     = !!(inProgress ? onStopWork : onStartWork)
  const showCompleteAction = !!onCompleteTask
  const showDuplicate      = !!onDuplicate
  const showDescription    = !!onSaveDescription

  // ── Subtask mutations (live inline in the branch; no separate panel) ──────────────────────────

  // Anyone with access can complete/reopen — it applies globally (server-side, status-based).
  const toggleSubtaskComplete = async (s: Todo) => {
    if (subtaskPendingRef.current.has(s.id)) return
    const nextStatus = isSubtaskDone(s) ? "todo" : "done"
    setSubtaskBusy(s.id, true)
    setSubtasks((prev) => prev.map((it) => it.id === s.id
      ? { ...it, status: nextStatus === "done" ? "Done" : "Todo" } : it))
    try {
      await updateSubtask(s.id, { status: nextStatus })
      confirmed?.write(s.id, nextStatus === "todo")
      // A "completed a subtask" system event is emitted async; pull it in shortly.
      retryTimers.current.push(setTimeout(() => { void mergeLatest() }, 600))
    } catch (e) {
      setSubtasks((prev) => prev.map((it) => it.id === s.id ? s : it)) // revert
      setError(getApiErrorMessage(e))
    } finally {
      setSubtaskBusy(s.id, false)
    }
  }

  // Take a subtask into work / step back out. "In work" is a GLOBAL, shared state: the worker rows
  // are the single source of truth and every viewer sees the same people on the card. Each viewer
  // joins/leaves only their OWN row (the owner included); `isWorking` is just whether the viewer
  // holds one, and drives only their personal take/leave control.
  const toggleSubtaskWork = async (s: Todo) => {
    if (subtaskPendingRef.current.has(s.id) || !viewerId) return
    const amWorking = !!s.isWorking
    setSubtaskBusy(s.id, true)
    // Optimistic: add/remove MY own chip so the shared presence updates instantly (the live reload
    // and RealTime SubtaskChanged push then reconcile everyone to the authoritative worker list).
    const myChip: TodoWorker = {
      userId: viewerId,
      name: [viewerUser?.firstName, viewerUser?.lastName].filter(Boolean).join(" ").trim()
        || viewerUser?.email || null,
      avatarUrl: viewerUser?.profilePictureUrl ?? null,
    }
    setSubtasks((prev) => prev.map((it) => {
      if (it.id !== s.id) return it
      const others = (it.workers ?? []).filter((w) => !sameUserId(w.userId, viewerId))
      const nextWorkers = amWorking ? others : [...others, myChip]
      return { ...it, isWorking: !amWorking, workerCount: nextWorkers.length, workers: nextWorkers }
    }))
    try {
      if (amWorking) await leaveTodo(s.id)
      else await joinTodo(s.id)
      // Pull the fresh, authoritative worker list so other participants settle quickly.
      retryTimers.current.push(setTimeout(() => { void loadSubtasks() }, 500))
    } catch (e) {
      setSubtasks((prev) => prev.map((it) => it.id === s.id ? s : it)) // revert
      setError(getApiErrorMessage(e))
    } finally {
      setSubtaskBusy(s.id, false)
    }
  }

  const saveSubtaskTitle = async (s: Todo, title: string) => {
    const { id } = s
    const trimmed = title.trim()
    if (!trimmed || subtaskPendingRef.current.has(id)) return
    setSubtaskBusy(id, true)
    setSubtasks((prev) => prev.map((it) => it.id === id ? { ...it, title: trimmed } : it))
    try {
      await updateSubtask(id, { title: trimmed })
    } catch (e) {
      setSubtasks(prev => prev.map(it => it.id === id && it.title === trimmed ? { ...it, title: s.title } : it))
      setError(getApiErrorMessage(e))
    } finally {
      setSubtaskBusy(id, false)
    }
  }

  const removeSubtask = async (s: Todo) => {
    // The parent owner OR the subtask's own creator may delete it.
    const canManage = isOwner || sameUserId(s.createdByUserId, viewerId)
    if (!canManage || subtaskPendingRef.current.has(s.id)) return
    setSubtaskBusy(s.id, true)

    // Suppress only this source's activity until the async cascade lands. Legacy rows have no
    // trustworthy source identity and are preserved by both the client and the server.
    const related = comments.filter(
      (c) => c.isSystemComment && c.sourceSubtaskId === s.id,
    )
    related.forEach(c => suppressedCommentIds.current.add(c.id))
    setSubtasks((prev) => prev.filter((it) => it.id !== s.id)) // optimistic (animates out)

    try {
      await deleteSubtask(s.id)
      confirmed?.write(s.id, false)
    } catch (e) {
      related.forEach(c => suppressedCommentIds.current.delete(c.id))
      setSubtasks(prev => prev.some(it => it.id === s.id) ? prev : [...prev, s].sort(compareSubtaskCreation))
      setError(getApiErrorMessage(e))
    } finally {
      setSubtaskBusy(s.id, false)
    }
  }

  const beginMessageEdit = (id: string, value: string) => {
    // Keep the revision captured at edit start, even if an in-flight poll finishes later.
    const source = comments.find(comment => comment.id === id)
    if (source) setEditor({ source, content: value, version: ++editorVersion.current })
  }

  const handleEditSave = async (id: string) => {
    if (!editor || !editSource || editSource.id !== id || !editContent.trim() || submitting) return
    const markdown = editSource.format === "markdown-v1"
    const content = markdown ? editContent : editContent.trim()
    if (markdown && editSource.revision === undefined) {
      setError("Refresh the discussion before editing this message.")
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const updated = editSource.revision !== undefined
        ? await updateComment(todoId, id, content, {
            format: editSource.format ?? "plain", expectedRevision: editSource.revision,
          })
        : await updateComment(todoId, id, content)
      invalidateRefresh()
      // Patch only what an edit changes — keep the row's existing reply-quote, live author and
      // ordering fields. The server PUT response can omit the reply-target / resolved-author data
      // that fetchComments provides, so a wholesale replace made an edited reply flash as a bare,
      // mis-positioned message until the next poll reconciled it.
      setTimeline(prev => ({
        ...prev,
        items: prev.items.map(c => c.id === id && (c.revision ?? 0) <= (updated.revision ?? editSource.revision ?? 0)
          ? {
              ...c, content: updated.content ?? content, isEdited: true, updatedAt: updated.updatedAt ?? c.updatedAt,
              format: updated.format ?? c.format, revision: updated.revision ?? c.revision,
              ...(updated.replyToDeleted ? { replyToDeleted: true, replyToPreview: null } : {}),
            }
          : c.replyToType === "comment" && c.replyToId === id ? { ...c, replyToPreview: null } : c),
      }))
      // The reply only acknowledges this exact submission. Preserve typing
      // during the write and base the next save on the acknowledged revision.
      setEditor(prev => {
        if (!prev || prev.version !== editor.version) return prev
        if (prev.content === editContent) return null
        return {
          ...prev,
          source: { ...prev.source, content: updated.content ?? content, revision: updated.revision ?? prev.source.revision },
        }
      })
    } catch (e) {
      if (editorVersion.current === editor.version) setError(getApiErrorMessage(e))
    } finally {
      setSubmitting(false)
    }
  }

  const handleGenesisSave = async () => {
    if (submitting || !onSaveDescription) return
    const content = genesisEditContent.trim()
    setSubmitting(true)
    setError(null)
    try {
      // Persist to the task itself (single source of truth). Empty clears the description.
      // Reload so the pinned note reflects the live task value (synthesised server-side).
      // Keep the view at the top (the note lives there) instead of pinning to the bottom.
      await onSaveDescription(content)
      await reload()
      setEditingGenesis(false)
    } catch (e) {
      setError(getApiErrorMessage(e))
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    setError(null)
    try {
      await deleteComment(todoId, id)
      redactMessage(id)
    } catch (e) {
      setError(getApiErrorMessage(e))
    }
  }

  const autoResize = (el: HTMLTextAreaElement) => {
    el.style.height = "auto"
    el.style.height = el.scrollHeight + "px"
  }

  // Auto-size the genesis textarea to its full content height when editing opens
  useEffect(() => {
    if (!editingGenesis || !genesisEditRef.current) return
    const el = genesisEditRef.current
    el.style.height = "auto"
    el.style.height = el.scrollHeight + "px"
    el.focus()
  }, [editingGenesis])

  // Close plus menu on outside click
  useEffect(() => {
    if (!plusMenuOpen) return
    const handle = (e: MouseEvent) => {
      if (
        plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node) &&
        plusBtnRef.current  && !plusBtnRef.current.contains(e.target as Node)
      ) {
        setPlusMenuOpen(false)
      }
    }
    document.addEventListener("mousedown", handle)
    return () => document.removeEventListener("mousedown", handle)
  }, [plusMenuOpen])

  const enterComposeMode = (mode: ComposeMode) => {
    setComposeMode(mode)
    // Keep whatever the user already typed — switching to a subtask/description should carry the
    // draft over, not throw it away (especially handy when promoting a message into a description).
    setPlusMenuOpen(false)
    setReplyDraft(null) // a description/subtask draft is never a reply
    const el = composeRef.current
    if (!el) return
    el.focus()
    // Caret to the end of the preserved text.
    el.setSelectionRange(el.value.length, el.value.length)
  }

  const exitComposeMode = () => {
    // Return to a plain message but keep the text — the draft becomes a normal branch message.
    setComposeMode("text")
  }

  const handleSubmitWithMode = async () => {
    if (!newContent.trim() || submitting || deletionsDuringPost.current) return
    const content = composeMode === "text" ? newContent : newContent.trim()
    setSubmitting(true)
    setError(null)
    try {
      if (composeMode === "description") {
        // The description lives on the task; persist it there and reload the synthesised note.
        // Keep the view at the top so the freshly-added Author's Note is in sight.
        if (onSaveDescription) {
          await onSaveDescription(content)
          await reload()
        }
        setComposeMode("text")
        setNewContent("")
      } else if (composeMode === "subtask") {
        // Subtasks are authored exactly like the description: from the same field. No priority.
        const created = await createSubtask(todoId, { title: content })
        activeSubtaskRead.current?.add(created.id)
        confirmed?.write(created.id, !isSubtaskDone(created))
        setSubtasks(prev => prev.some(it => it.id === created.id) ? prev : [...prev, created])
        setNewContent("")
        // Creating a subtask closes the subtask composer and returns to plain-message mode.
        setComposeMode("text")
        // The "added a subtask" announcement is emitted async — pull it in so the card anchors
        // beneath it.
        retryTimers.current.push(
          setTimeout(() => { void mergeLatest() }, 350),
          setTimeout(() => { void mergeLatest() }, 1000),
          setTimeout(() => { void mergeLatest() }, 2000),
        )
        setTimeout(scrollToBottom, 60)
      } else {
        const session = sessionSignal()
        const removed = new Set<string>()
        deletionsDuringPost.current = removed
        const posted = await addComment(
          todoId, content,
          replyDraft ? { type: replyDraft.type, id: replyDraft.id } : undefined,
          "markdown-v1",
        )
        if (session.aborted) return
        const c = posted.replyToType === "comment" && posted.replyToId && removed.has(posted.replyToId)
          ? { ...posted, replyToPreview: null, replyToDeleted: true }
          : posted
        invalidateRefresh()
        setTimeline(prev => {
          if (removed.has(c.id) || prev.items.some(item => item.id === c.id)) return prev
          return {
            ...prev,
            items: [...prev.items, c].sort(compareBranchComments),
            totalCount: prev.totalCount + 1,
          }
        })
        setNewContent("")
        setReplyDraft(null)
        setFormatting(false)
        setTimeout(scrollToBottom, 40)
      }
      if (composeRef.current) composeRef.current.style.height = "auto"
    } catch (e) {
      setError(getApiErrorMessage(e))
    } finally {
      deletionsDuringPost.current = null
      setSubmitting(false)
    }
  }

  const feed = buildFeed(stream, subtasks)

  // Renders a root's reply sub-branch, wiring the shared branch handlers. A plain element factory
  // (not an inline component) so the stable top-level ReplyThread keeps its children mounted.
  const renderReplyThread = (key: string, replies: ThreadReply[], variant: "comment" | "subtask", lineColor?: string) => (
    <ReplyThread
      key={key}
      replies={replies}
      variant={variant}
      lineColor={lineColor}
      isOwner={isOwner}
      editingId={editingId}
      editContent={editContent}
      submitting={submitting}
      flashKey={flashKey}
      registerNode={registerNode}
      onEditStart={beginMessageEdit}
      onEditCancel={() => setEditor(null)}
      onEditSave={handleEditSave}
      onEditContentChange={setEditContent}
      onDelete={handleDelete}
      onReplyTo={(rc) => startReply({
        type: "comment", id: rc.id,
        authorId: rc.authorId, authorName: rc.authorName,
        authorAvatarUrl: rc.authorAvatarUrl, preview: rc.format === "markdown-v1" ? "Reply to message" : rc.content,
      })}
      onQuoteJump={jumpToQuoted}
    />
  )

  const composerText = COMPOSER_TEXT[composeMode]
  const composeAccent = composeMode === "text" ? "var(--pl-ink)" : "var(--pl-accent)"

  // While the task is active the "+" menu offers description / subtask / take-into-work + complete.
  // Once it is completed those are hidden and the menu instead offers the completed-task actions.
  // Restore (reopen) is allowed for whoever has a completion to undo — the owner reopens the task
  // globally, a non-owner clears their own per-viewer completion — UNLESS the author has completed
  // the whole task globally (ownerCompleted), in which case it is closed for everyone and a non-owner
  // sees only Duplicate, their way to fork a fresh copy instead of reopening the shared task.
  const canRestore                = showCompleteAction && (isOwner || !ownerCompleted)
  const menuShowsDescription      = showDescription && !isCompleted
  // Any branch participant (owner or a friend the task is shared with) can add a subtask — the
  // backend authorises access; completion/"in work" are already collaborator-capable.
  const menuShowsSubtask          = !isCompleted
  const menuShowsActions          = (showWorkAction || showCompleteAction) && !isCompleted
  const menuShowsCompletedActions = isCompleted && (canRestore || showDuplicate)
  const hasMenuItems              = menuShowsDescription || menuShowsSubtask || menuShowsActions || menuShowsCompletedActions
  // The attach menu folds back into the + button instead of vanishing (`.dropdown-surface`).
  const plusMenu                  = useExitPresence(plusMenuOpen && hasMenuItems)
  useDismissHiddenAnchor(plusMenuOpen, plusBtnRef, () => setPlusMenuOpen(false))

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 0, height: "100%", minHeight: 0 }}>

      {/* ── Feed area (relative anchor for the condensed sticky note) ── */}
      <div style={{ position: "relative", flex: 1, minHeight: 0 }}>

        {/*
          Condensed Author's Note — slides in once the full card scrolls away.

          It sits on an opaque paper shelf that spans the feed's width, with the shelf's last
          12px fading out. The pill used to float 6px below the top edge on a translucent,
          blurred fill, so the rows scrolling underneath showed through it and in the strip
          above it — a reply's name and "REPLY" peeking out over the note.
        */}
        <AnimatePresence>
          {genesis && genesisOutOfView && !editingGenesis && (
            <motion.div
              key="pinned-note"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8, transition: TWEEN_EXIT }}
              transition={SPRING_STANDARD}
              className="absolute inset-x-0 top-0 z-10 bg-paper px-1.5 pb-3 pt-1.5 [mask-image:linear-gradient(to_bottom,black_calc(100%-0.75rem),transparent)]"
            >
              <button
                type="button"
                onClick={scrollToGenesis}
                aria-label="Scroll up to the author's note"
                className="flex w-full items-center gap-3 rounded-lg border border-line bg-paper px-4 py-2.5 text-left shadow-md transition-colors duration-fast hover:bg-paper-sunken"
              >
                <FriendAvatar
                  friend={{
                    id: genesis.authorId,
                    firstName: genesis.authorName?.split(" ")[0],
                    lastName: genesis.authorName?.split(" ")[1],
                    profilePictureUrl: genesis.authorAvatarUrl,
                  }}
                  size={24}
                />
                <span className="min-w-0 flex-1">
                  <span className={FIELD_LABEL_CLASS}>Author&apos;s note</span>
                  <span className="mt-0.5 block truncate text-caption font-semibold text-ink">{genesis.content}</span>
                </span>
                <span aria-hidden="true" className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md bg-paper-sunken text-ink-muted">
                  <ChevronUp size={14} strokeWidth={2.4} />
                </span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Timeline rail (scrolls; the pinned note lives at its top and scrolls away) ── */}
        <div
          ref={feedRef}
          className="branch-scroll"
          onScroll={updateGenesisVisibility}
          onWheel={releasePin}
          onTouchMove={releasePin}
          onPointerDown={releasePin}
          onFocusCapture={releasePin}
          onKeyDownCapture={releasePin}
          style={{
            position: "relative",
            // Keyboard focus and quote navigation should land below the pinned author's note.
            scrollPaddingTop: genesis && genesisOutOfView && !editingGenesis ? 72 : undefined,
            paddingLeft: 6,
            paddingRight: 4,
            paddingTop: 4,
            paddingBottom: 4,
            height: "100%",
            overflowY: "auto",
          }}
        >

      {/* ── Pinned author card (a distinct header; the activity rail begins below it) ── */}
      {!loading && genesis && (
        <div
          ref={genesisCardRef}
          tabIndex={-1}
          className={genesisHighlight ? cn("genesis-highlight", markdownStyles.jumpTarget) : undefined}
          style={{
            position: "relative",
            zIndex: 1,
            background: "var(--pl-paper-sunken)",
            border: "1px solid var(--pl-line)",
            borderRadius: 18,
            padding: "16px 18px 18px",
            marginLeft: -6,
            marginRight: -4,
            marginBottom: 14,
          }}
        >
          {/* Header row */}
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
              <FriendAvatar
                friend={{
                  id: genesis.authorId,
                  firstName: genesis.authorName?.split(" ")[0],
                  lastName: genesis.authorName?.split(" ")[1],
                  profilePictureUrl: genesis.authorAvatarUrl,
                }}
                size={32}
              />
              <div className="min-w-0">
                <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--pl-ink-muted)", lineHeight: 1.2 }}>
                  Author&apos;s Note
                </div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 2 }}>
                  <span className="truncate" title={genesis.authorName} style={{ fontSize: 14, fontWeight: 700, letterSpacing: "-0.015em", color: "var(--pl-ink)" }}>
                    {genesis.authorName}
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--pl-ink-muted)" }}>
                    {formatTimeHHMM(genesis.createdAt)}
                  </span>
                </div>
              </div>
            </div>

            {/* Edit button — owner only */}
            {isOwner && !editingGenesis && (
              // `.touch-target` lifts the 32px chip to a 44px hit area; the hover is a class, not
              // two handlers writing inline background colours.
              <button
                type="button"
                onClick={() => { setEditingGenesis(true); setGenesisEditContent(genesis.content) }}
                className="touch-target inline-flex h-8 items-center gap-1.5 rounded-sm border border-line bg-paper px-3 text-caption font-semibold uppercase tracking-wider text-ink-muted transition-colors duration-fast hover:bg-paper-sunken hover:text-ink"
              >
                <Pencil size={12} aria-hidden="true" />
                Edit
              </button>
            )}
          </div>

          {/* Body */}
          {editingGenesis ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <textarea
                ref={genesisEditRef}
                value={genesisEditContent}
                onChange={(e) => {
                  setGenesisEditContent(e.target.value)
                  e.target.style.height = "auto"
                  e.target.style.height = e.target.scrollHeight + "px"
                }}
                maxLength={TASK_DESCRIPTION_MAX}
                onKeyDown={(e) => {
                  if (e.defaultPrevented || e.nativeEvent.isComposing) return
                  // Enter saves; Shift+Enter inserts a newline (project-wide convention).
                  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleGenesisSave() }
                  if (e.key === "Escape") { e.stopPropagation(); setEditingGenesis(false) }
                }}
                // A boxed field: ink edge and halo on focus (globals.css "Field focus").
                className="field-box border border-line hover:border-line-strong transition-[border-color,background-color,box-shadow] duration-base ease-emphasized"
                style={{
                  width: "100%", background: "var(--pl-paper)", borderRadius: 12,
                  padding: 12, fontSize: 14, lineHeight: 1.6, resize: "none",
                  fontFamily: "inherit", color: "var(--pl-ink)", boxSizing: "border-box",
                  minHeight: 60, overflowY: "hidden",
                }}
              />
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button
                  onClick={() => setEditingGenesis(false)}
                  style={{
                    background: "transparent", border: "none", cursor: "pointer",
                    fontSize: 12, fontWeight: 700, color: "var(--pl-ink-muted)",
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleGenesisSave}
                  disabled={submitting}
                  style={{
                    background: "var(--pl-ink)", border: "none", borderRadius: 9,
                    padding: "6px 12px", cursor: "pointer",
                    fontSize: 12, fontWeight: 700, letterSpacing: "0.05em",
                    textTransform: "uppercase", color: "var(--pl-paper)",
                  }}
                >
                  {submitting ? "…" : genesisEditContent.trim() ? "Save" : "Delete"}
                </button>
              </div>
            </div>
          ) : (
            <p
              onDoubleClick={() => {
                // Double-click to edit the description, mirroring subtask titles. Owner-only,
                // matching the Edit button's gating. Works in both the modal and the page.
                if (isOwner) { setEditingGenesis(true); setGenesisEditContent(genesis.content) }
              }}
              title={isOwner ? "Double-click to edit" : undefined}
              style={{
                fontSize: 14, fontWeight: 500, lineHeight: 1.65, color: "var(--pl-ink)",
                whiteSpace: "pre-wrap", letterSpacing: "-0.005em", margin: 0,
                overflowWrap: "anywhere", wordBreak: "break-word",
                cursor: isOwner ? "text" : "default",
              }}
            >
              {genesis.content}
            </p>
          )}
        </div>
      )}

        {loading && (
          <p style={{ fontSize: 12, color: "var(--pl-ink-muted)" }}>Loading…</p>
        )}

        {initialReadFailed && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1 text-caption">
            <p role="alert" className="text-alert">Couldn’t load messages.</p>
            <button
              type="button"
              onClick={reloadMessages}
              disabled={pending}
              aria-busy={pending}
              className="touch-target font-bold text-ink underline underline-offset-2 disabled:text-ink-muted"
            >
              Try again
            </button>
          </div>
        )}

        {!loading && !initialReadFailed && feed.length === 0 && (
          <p style={{ fontSize: 12, color: "var(--pl-ink-muted)", fontStyle: "italic" }}>
            No messages yet
          </p>
        )}

        {/* ── Activity rail ── A single relative wrapper whose height equals its content, so the
            timeline line spans every item without breaking when the feed grows and scrolls. */}
        {feed.length > 0 && (
          <div style={{ position: "relative", paddingLeft: RAIL_GUTTER }}>
            {/* Continuous rail line — gradient fades softly at both ends. */}
            <div style={{
              position: "absolute",
              left: RAIL_CENTER - 1,
              top: 4,
              bottom: 4,
              width: 2,
              borderRadius: 1,
              background: "linear-gradient(to bottom, transparent 0, var(--pl-line) 14px, var(--pl-line) calc(100% - 14px), transparent 100%)",
              pointerEvents: "none",
            }} />

            {/* One LayoutGroup round the rail: when any presence inside it finishes an exit
                (a message, a subtask, a completion note, a footer chip) it re-renders the whole
                group, so every row is measured in the commit that removes the child and glides
                to its new place. Without it the rows below snapped up once the exit ended —
                the same unmeasured change the navbar's name once caused. */}
            <LayoutGroup id="branch-feed">
            <CompactActions.Provider value={compactActions}>
            <AnimatePresence initial={false}>
              {feed.map((item) => {
                if (item.type === "separator") {
                  return <DaySeparator key={item.key} label={item.label} />
                }

                if (item.type === "subtask") {
                  const s = item.subtask
                  return [
                    <SubtaskCard
                      key={`sub-${s.id}`}
                      subtask={s}
                      meta={item.meta}
                      isOwner={isOwner || sameUserId(s.createdByUserId, viewerId)}
                      done={isSubtaskDone(s)}
                      workerCount={subtaskWorkerCount(s)}
                      workers={subtaskWorkers(s)}
                      viewerWorking={!!s.isWorking}
                      pending={subtaskPending.has(s.id)}
                      flash={flashKey === `s-${s.id}`}
                      nodeRef={registerNode(`s-${s.id}`)}
                      hasReplies={item.replies.length > 0}
                      onToggleComplete={() => toggleSubtaskComplete(s)}
                      onToggleWork={() => toggleSubtaskWork(s)}
                      onDelete={() => removeSubtask(s)}
                      onSaveTitle={(title) => saveSubtaskTitle(s, title)}
                      onReply={() => startReply({
                        type: "subtask", id: s.id,
                        authorId: s.userId, authorName: s.authorName,
                        authorAvatarUrl: s.authorAvatarUrl, preview: s.title,
                      })}
                    />,
                    item.replies.length > 0
                      ? renderReplyThread(
                          `thread-s-${s.id}`, item.replies, "subtask",
                          // Continue the subtask's own sub-branch colour into the reply rail.
                          isSubtaskDone(s) ? "var(--pl-positive-surface)" : subtaskWorkerCount(s) > 0 ? "var(--pl-warn-surface)" : "var(--pl-line)",
                        )
                      : null,
                  ]
                }

                if (item.type === "orphan") {
                  // Keep the snapshot visible until the root is available again.
                  const c = item.comment
                  return (
                    <MessageItem
                      key={c.id}
                      comment={c}
                      isOwner={isOwner}
                      editingId={editingId}
                      editContent={editContent}
                      submitting={submitting}
                      flash={flashKey === `c-${c.id}`}
                      nodeRef={registerNode(`c-${c.id}`)}
                      onEditStart={beginMessageEdit}
                      onEditCancel={() => setEditor(null)}
                      onEditSave={handleEditSave}
                      onEditContentChange={setEditContent}
                      onDelete={handleDelete}
                      onReply={() => startReply({
                        type: "comment", id: c.id,
                        authorId: c.authorId, authorName: c.authorName,
                        authorAvatarUrl: c.authorAvatarUrl, preview: c.format === "markdown-v1" ? "Reply to message" : c.content,
                      })}
                      onQuoteJump={c.replyToType === "subtask" ? undefined : jumpToQuoted}
                    />
                  )
                }

                const c = item.comment
                if (c.isSystemComment) {
                  return <SystemEvent key={c.id} comment={c} />
                }
                return [
                  <MessageItem
                    key={c.id}
                    comment={c}
                    isOwner={isOwner}
                    editingId={editingId}
                    editContent={editContent}
                    submitting={submitting}
                    flash={flashKey === `c-${c.id}`}
                    nodeRef={registerNode(`c-${c.id}`)}
                    onEditStart={beginMessageEdit}
                    onEditCancel={() => setEditor(null)}
                    onEditSave={handleEditSave}
                    onEditContentChange={setEditContent}
                    onDelete={handleDelete}
                    onReply={() => startReply({
                      type: "comment", id: c.id,
                      authorId: c.authorId, authorName: c.authorName,
                      authorAvatarUrl: c.authorAvatarUrl, preview: c.format === "markdown-v1" ? "Reply to message" : c.content,
                    })}
                    onQuoteJump={jumpToQuoted}
                  />,
                  item.replies.length > 0
                    ? renderReplyThread(`thread-c-${c.id}`, item.replies, "comment")
                    : null,
                ]
              })}
            </AnimatePresence>
            </CompactActions.Provider>
            </LayoutGroup>
          </div>
        )}
        {hasMore && !loading && (
          <button
            type="button"
            disabled={pending}
            onClick={loadMore}
            style={{
              display: "block", marginTop: 10,
              background: "none", border: "none", cursor: "pointer",
              fontSize: 12, fontWeight: 700, letterSpacing: "0.05em",
              textTransform: "uppercase", color: "var(--pl-ink)",
            }}
            onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.textDecoration = "underline" }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.textDecoration = "none" }}
          >
            Load more messages
          </button>
        )}
        </div>
      </div>

      {unloadedQuote && (
        <p role="status" className="py-1 text-caption font-medium text-ink-muted">
          {hasMore ? "The original message is not loaded. Choose Load more messages, then try the quote again."
            : "The original message is unavailable."}
        </p>
      )}
      {error && (
        <p style={{ fontSize: 12, color: "var(--pl-alert)", padding: "4px 0" }}>{error}</p>
      )}

      {/* ── Compose ── */}
      <div className={formatting && composeMode === "text" ? markdownStyles.formatComposer : undefined}
        style={{ position: "relative", marginTop: 8 }}>

        {/* Reply chip — the quoted target the next message will answer. Animates its height so
            the composer grows/settles smoothly instead of jumping — on a tween: a spring on
            `height` overshot by a couple of pixels and wobbled the whole chat column above. */}
        <AnimatePresence initial={false}>
          {replyDraft && composeMode === "text" && (
            <motion.div
              key={`reply-${replyDraft.type}-${replyDraft.id}`}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ height: TWEEN_UI, opacity: TWEEN_FAST }}
              style={{ overflow: "hidden" }}
            >
              <div style={{
                display: "flex", alignItems: "center", gap: 8,
                marginBottom: 6, padding: "7px 8px 7px 10px",
                background: "var(--pl-paper-sunken)",
                border: "1px solid var(--pl-line)",
                borderLeft: `2.5px solid ${replyDraft.type === "subtask" ? QUOTE_ACCENT_SUBTASK : QUOTE_ACCENT_COMMENT}`,
                borderRadius: 12,
              }}>
                <Reply size={12} color="var(--pl-ink-subtle)" strokeWidth={2.2} style={{ flexShrink: 0 }} />
                <FriendAvatar
                  friend={{
                    id: replyDraft.authorId ?? "",
                    firstName: replyDraft.authorName?.split(" ")[0],
                    lastName: replyDraft.authorName?.split(" ")[1],
                    profilePictureUrl: replyDraft.authorAvatarUrl,
                  }}
                  size={20}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <span style={{
                      fontSize: 12, fontWeight: 700, letterSpacing: "0.05em",
                      textTransform: "uppercase", color: "var(--pl-ink-muted)", lineHeight: 1.2,
                    }}>
                      Replying to
                    </span>
                    <span style={{
                      fontSize: 12, fontWeight: 700, letterSpacing: "-0.01em",
                      color: "var(--pl-ink)", whiteSpace: "nowrap", overflow: "hidden",
                      textOverflow: "ellipsis", lineHeight: 1.2,
                    }}>
                      {replyDraft.authorName || "Unknown"}
                    </span>
                    {replyDraft.type === "subtask" && (
                      <span style={{
                        display: "inline-flex", alignItems: "center", gap: 3,
                        fontSize: 12, fontWeight: 700, letterSpacing: "0.05em",
                        textTransform: "uppercase", color: "var(--pl-warn)",
                        background: "var(--pl-warn-surface)", border: "1px solid var(--pl-warn-surface)",
                        padding: "1px 6px", borderRadius: 5, flexShrink: 0,
                      }}>
                        <ListTree size={8} strokeWidth={2.6} />
                        Subtask
                      </span>
                    )}
                  </div>
                  <div style={{
                    fontSize: 12, fontWeight: 500, color: "var(--pl-ink-muted)", lineHeight: 1.35,
                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                    marginTop: 1,
                  }}>
                    {replyDraft.preview}
                  </div>
                </div>
                <button
                  onClick={cancelReply}
                  aria-label="Cancel reply"
                  title="Cancel reply (Esc)"
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center",
                    width: 22, height: 22, borderRadius: 7, border: "none",
                    background: "transparent", cursor: "pointer", padding: 0,
                    color: "var(--pl-ink-subtle)", flexShrink: 0,
                    transition: "background 120ms, color 120ms",
                  }}
                  onMouseEnter={(e) => {
                    (e.currentTarget as HTMLButtonElement).style.background = "var(--pl-gray-150)"
                    ;(e.currentTarget as HTMLButtonElement).style.color = "var(--pl-ink-muted)"
                  }}
                  onMouseLeave={(e) => {
                    (e.currentTarget as HTMLButtonElement).style.background = "transparent"
                    ;(e.currentTarget as HTMLButtonElement).style.color = "var(--pl-ink-subtle)"
                  }}
                >
                  <X size={11} strokeWidth={2.5} />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Mode chip — slides in above compose box when authoring the description or a subtask */}
        {composeMode !== "text" && (
          <div style={{
            display: "flex", alignItems: "center", gap: 6,
            marginBottom: 6,
            animation: "chip_enter 180ms var(--pl-ease-emphasized) both",
          }}>
            <div style={{
              display: "inline-flex", alignItems: "center", gap: 5,
              background: "var(--pl-accent-surface)", border: "1px solid var(--pl-accent-surface)",
              borderRadius: 8, padding: "4px 8px 4px 7px",
            }}>
              {composeMode === "description"
                ? <FileText size={11} color="var(--pl-accent)" strokeWidth={2.2} />
                : <ListTree size={11} color="var(--pl-accent)" strokeWidth={2.2} />}
              <span style={{
                fontSize: 12, fontWeight: 700, letterSpacing: "0.05em",
                textTransform: "uppercase", color: "var(--pl-accent)",
              }}>
                {composeMode === "description" ? "Description" : "Subtask"}
              </span>
              <button
                onClick={exitComposeMode}
                aria-label={composeMode === "description" ? "Cancel writing a description" : "Cancel adding a subtask"}
                className="touch-target"
                style={{
                  display: "flex", alignItems: "center", justifyContent: "center",
                  width: 16, height: 16, borderRadius: 4, border: "none",
                  background: "transparent", cursor: "pointer", padding: 0,
                  color: "var(--pl-accent)", marginLeft: 1,
                }}
                onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "var(--pl-accent-surface)" }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "transparent" }}
                title="Cancel"
              >
                <X size={10} strokeWidth={2.5} />
              </button>
            </div>
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--pl-ink-muted)" }}>
              {composeMode === "description" ? "task description · ↵ to save · ⇧↵ new line" : "a step in this task · ↵ to add"}
            </span>
          </div>
        )}

        {/* Live "is typing" presence + this branch's unread mark — sits just above the compose box. */}
        <div
          style={{
            minHeight: 18, padding: "0 4px 4px",
            display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
          }}
          aria-live="polite"
        >
          <AnimatePresence>
            {typingNames.length > 0 && (
              <motion.div
                key="typing"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={TWEEN_FAST}
                style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, fontSize: 12, fontWeight: 600, color: "var(--pl-accent)" }}
              >
                <span style={{ display: "inline-flex", gap: 2 }}>
                  <span className="branch-typing-dot" style={{ animationDelay: "-0.32s" }} />
                  <span className="branch-typing-dot" style={{ animationDelay: "-0.16s" }} />
                  <span className="branch-typing-dot" />
                </span>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {formatTyping(typingNames)}
                </span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Unread for this branch — icon + count, mirroring the card mark. Auto-clears once seen. */}
          <AnimatePresence>
            {branchUnread && branchUnread.count > 0 && (
              <motion.div
                key="branch-unread"
                initial={{ opacity: 0, scale: 0.7, x: 8 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.7, x: 8 }}
                transition={SPRING_SNAP}
                style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0, marginLeft: "auto" }}
              >
                <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--pl-ink-muted)" }}>
                  {branchUnread.count} new
                </span>
                <NotificationBadge type={branchUnread.latestType} count={branchUnread.count} showCount size={22} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {composeMode === "text" && formatting && (
          <div className={markdownStyles.formatRegion}>
            <CommentFormatting input={composeRef} source={newContent} disabled={submitting} onChange={value => {
              setNewContent(value)
              if (composeRef.current) autoResize(composeRef.current)
              notifyTyping()
            }} />
          </div>
        )}

        {/* Compose box — position:relative anchors the floating menu. The box IS the field:
            while the textarea inside has focus its edge turns ink with a soft halo
            (globals.css `.field-shell`), and the mode change still crossfades its fill. */}
        <div
          className={cn(
            "field-shell",
            composeMode !== "text" ? "border-[1.5px] border-accent-surface bg-accent-surface" : "border border-line bg-paper-sunken",
          )}
          style={{ position: "relative", borderRadius: 14, padding: "4px 0", display: "flex", alignItems: "center" }}
        >

          {/* Attach menu — absolutely above the compose box (empty/closed on a completed task).
              It unfolds upwards out of the + button and its rows follow it out. */}
          {plusMenu.mounted && (
            <div
              ref={plusMenuRef}
              {...plusMenu.presenceProps}
              data-cascade
              className="dropdown-surface dropdown-above"
              style={{
                position: "absolute",
                bottom: "calc(100% + 8px)",
                left: 0,
                background: "var(--pl-paper)",
                border: "1px solid var(--pl-gray-150)",
                borderRadius: 14,
                boxShadow: "var(--pl-shadow-lg)",
                padding: 6,
                minWidth: 200,
                zIndex: tokens.layer.popover,
                transformOrigin: "bottom left",
              }}
            >
              {/* Author-only: add the task description (disabled once one exists) */}
              {menuShowsDescription && (
                <>
                  <MenuSectionLabel>Attach</MenuSectionLabel>
                  <button
                    onClick={() => { if (!genesis) enterComposeMode("description") }}
                    disabled={!!genesis}
                    style={{
                      width: "100%", display: "flex", alignItems: "center", gap: 10,
                      padding: "8px 10px", borderRadius: 10, border: "none",
                      cursor: genesis ? "not-allowed" : "pointer",
                      background: "transparent", textAlign: "left",
                      opacity: genesis ? 0.45 : 1,
                      transition: "background 100ms, opacity 100ms",
                    }}
                    onMouseEnter={(e) => {
                      if (!genesis) (e.currentTarget as HTMLButtonElement).style.background = "var(--pl-gray-100)"
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLButtonElement).style.background = "transparent"
                    }}
                  >
                    <div style={{
                      width: 28, height: 28, borderRadius: 8, flexShrink: 0,
                      background: genesis ? "var(--pl-gray-100)" : "var(--pl-accent-surface)",
                      display: "flex", alignItems: "center", justifyContent: "center",
                    }}>
                      <FileText size={13} color={genesis ? "var(--pl-ink-subtle)" : "var(--pl-accent)"} strokeWidth={1.8} />
                    </div>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: genesis ? "var(--pl-ink-subtle)" : "var(--pl-ink)", letterSpacing: "-0.01em" }}>
                        Description
                      </div>
                      <div style={{ fontSize: 12, fontWeight: 500, color: "var(--pl-ink-muted)", marginTop: 1 }}>
                        {genesis ? "Already added" : "Task description"}
                      </div>
                    </div>
                    {genesis && (
                      <div style={{
                        marginLeft: "auto", fontSize: 12, fontWeight: 700,
                        letterSpacing: "0.05em", textTransform: "uppercase",
                        color: "var(--pl-accent)", background: "var(--pl-accent-surface)",
                        padding: "2px 7px", borderRadius: 6,
                      }}>
                        Added
                      </div>
                    )}
                  </button>
                </>
              )}

              {/* Add a subtask (any branch participant) — authored in the same field, appears inline in the branch */}
              {menuShowsSubtask && (
                <>
                  {!menuShowsDescription && <MenuSectionLabel>Attach</MenuSectionLabel>}
                  <button
                    onClick={() => enterComposeMode("subtask")}
                    style={{
                      width: "100%", display: "flex", alignItems: "center", gap: 10,
                      padding: "8px 10px", borderRadius: 10, border: "none", cursor: "pointer",
                      background: "transparent", textAlign: "left", transition: "background 100ms",
                    }}
                    onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "var(--pl-gray-100)" }}
                    onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "transparent" }}
                  >
                    <div style={{
                      width: 28, height: 28, borderRadius: 8, flexShrink: 0,
                      background: "var(--pl-accent-surface)", display: "flex", alignItems: "center", justifyContent: "center",
                    }}>
                      <ListTree size={14} color="var(--pl-accent)" strokeWidth={1.9} />
                    </div>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: "var(--pl-ink)", letterSpacing: "-0.01em" }}>
                        Subtask
                      </div>
                      <div style={{ fontSize: 12, fontWeight: 500, color: "var(--pl-ink-muted)", marginTop: 1 }}>
                        Add a step to this task
                      </div>
                    </div>
                  </button>
                </>
              )}

              {/* Task actions — available to everyone (owner & collaborators), hidden once done */}
              {menuShowsActions && (
                <>
                  {menuShowsDescription && (
                    <div style={{ height: 1, background: "var(--pl-gray-100)", margin: "6px 8px" }} />
                  )}
                  <MenuSectionLabel>Actions</MenuSectionLabel>

                  {showWorkAction && (
                    inProgress ? (
                      <MenuActionItem
                        icon={<LogOut size={13} color="var(--pl-alert)" strokeWidth={1.9} />}
                        iconBg="var(--pl-alert-surface)"
                        title="Leave task"
                        subtitle="Stop working on this"
                        pending={actionPending === "work"}
                        disabled={actionPending !== null}
                        onClick={() => runAction("work", onStopWork)}
                      />
                    ) : (
                      <MenuActionItem
                        icon={<Zap size={13} color="var(--pl-accent)" strokeWidth={1.9} />}
                        iconBg="var(--pl-accent-surface)"
                        title="Take into work"
                        subtitle="Start working on this"
                        pending={actionPending === "work"}
                        disabled={actionPending !== null}
                        onClick={() => runAction("work", onStartWork)}
                      />
                    )
                  )}

                  {showCompleteAction && (
                    <MenuActionItem
                      icon={<CheckCircle2 size={13} color="var(--pl-positive)" strokeWidth={1.9} />}
                      iconBg="var(--pl-positive-surface)"
                      title={isCompleted ? "Reopen task" : "Complete task"}
                      subtitle={isCompleted ? "Move back to active" : "Mark this task done"}
                      pending={actionPending === "complete"}
                      disabled={actionPending !== null}
                      onClick={requestComplete}
                    />
                  )}
                </>
              )}

              {/* Completed-task actions — restore (reopen) + duplicate. Shown only on a done task,
                  so the "+" menu stays useful instead of being a dead end. */}
              {menuShowsCompletedActions && (
                <>
                  <MenuSectionLabel>Actions</MenuSectionLabel>

                  {canRestore && (
                    <MenuActionItem
                      icon={<RotateCcw size={13} color="var(--pl-positive)" strokeWidth={1.9} />}
                      iconBg="var(--pl-positive-surface)"
                      title="Restore task"
                      subtitle="Bring this back to active"
                      pending={actionPending === "complete"}
                      disabled={actionPending !== null}
                      onClick={() => runAction("complete", onCompleteTask)}
                    />
                  )}

                  {showDuplicate && (
                    <MenuActionItem
                      icon={<Copy size={13} color="var(--pl-accent)" strokeWidth={1.9} />}
                      iconBg="var(--pl-accent-surface)"
                      title="Duplicate task"
                      subtitle="Create a fresh copy"
                      pending={actionPending === "duplicate"}
                      disabled={actionPending !== null}
                      onClick={() => runAction("duplicate", onDuplicate)}
                    />
                  )}
                </>
              )}
            </div>
          )}

          {/* + button — direct flex child, no wrapper div */}
          <button
            ref={plusBtnRef}
            type="button"
            aria-label="Add a subtask or attachment"
            aria-expanded={plusMenuOpen}
            className={COMPOSE_BUTTON}
            onClick={() => setPlusMenuOpen((v) => !v)}
            title="Attach"
          >
            <span className={cn(COMPOSE_TILE, plusMenuOpen ? "bg-line text-ink" : "text-ink-subtle group-hover/compose:bg-gray-100 group-hover/compose:text-ink-muted")}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
            </span>
          </button>

          <textarea
            ref={composeRef}
            aria-label={composerText.label}
            value={newContent}
            onChange={(e) => {
              setNewContent(e.target.value)
              autoResize(e.target)
              notifyTyping()
            }}
            onKeyDown={(e) => {
              if (e.defaultPrevented || e.nativeEvent.isComposing) return
              // Project-wide convention: Enter sends/adds in every mode (message, subtask,
              // description); Shift+Enter inserts a newline.
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                handleSubmitWithMode()
              }
              if (e.key === "Escape" && (replyDraft || composeMode !== "text")) {
                // Escape peels affordances back one layer: first the reply chip, then the mode.
                // Consume the event so the modal's global Escape handler doesn't also close.
                e.stopPropagation()
                if (replyDraft) cancelReply()
                else exitComposeMode()
              }
            }}
            rows={1}
            placeholder={compactActions ? composerText.compact : composerText.placeholder}
            maxLength={
              composeMode === "description" ? TASK_DESCRIPTION_MAX
                : composeMode === "subtask" ? SUBTASK_TITLE_MAX
                  : COMMENT_MAX
            }
            disabled={submitting}
            className={cn("field-naked", markdownStyles.composer)}
            style={{
              flex: 1, background: "transparent", border: "none",
              minWidth: 0, minHeight: 44, padding: compactActions ? "10px 4px" : "11px 10px", fontSize: 14, fontWeight: 500, lineHeight: 1.5,
              fontFamily: "inherit", color: "var(--pl-ink)",
              resize: "none", maxHeight: "var(--branch-input-height, 80px)", overflowY: "auto",
            }}
          />
          {composeMode === "text" && (
            <button type="button" className={COMPOSE_BUTTON}
              aria-expanded={formatting} aria-label="Format message" title="Format message" disabled={submitting}
              onMouseDown={event => { if (document.activeElement === composeRef.current) event.preventDefault() }}
              onClick={() => {
                if (!formatting) beforeFormatting.current = feedRef.current?.clientHeight ?? null
                setPlusMenuOpen(false)
                setFormatting(open => !open)
              }}>
              <span className={cn(COMPOSE_TILE, "text-sm font-bold", formatting ? "bg-accent-surface text-accent" : "text-ink-muted group-hover/compose:bg-gray-100")}>Aa</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleSubmitWithMode}
            className={COMPOSE_BUTTON}
            aria-label={composerText.submit}
            disabled={!newContent.trim() || submitting}
          >
            <span className={COMPOSE_TILE} style={{ background: newContent.trim() && !submitting ? composeAccent : "var(--pl-line)" }}>
              {submitting && composeMode === "subtask"
                ? <Loader2 size={14} color="var(--pl-paper)" className="animate-spin" />
                : <Send size={14} color={newContent.trim() && !submitting ? "var(--pl-paper)" : "var(--pl-ink-subtle)"} />}
            </span>
          </button>
        </div>
      </div>

      {/* Warn before finishing a task that still has unfinished subtasks. Confirming runs the normal
          complete action; "Keep working" just dismisses. */}
      <ConfirmDialog
        isOpen={completeWarnOpen}
        onClose={() => setCompleteWarnOpen(false)}
        onConfirm={(dontAskAgain) => {
          if (dontAskAgain) setBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING, true)
          if (onCompleteTask) void runAction("complete", onCompleteTask)
        }}
        variant="warning"
        title={INCOMPLETE_SUBTASK_DIALOG.title}
        description={incompleteSubtaskDescription(openSubtaskCount)}
        confirmText={INCOMPLETE_SUBTASK_DIALOG.confirmText}
        cancelText={INCOMPLETE_SUBTASK_DIALOG.cancelText}
        dontAskAgainLabel={INCOMPLETE_SUBTASK_DIALOG.dontAskAgainLabel}
      />
    </div>
  )
}

/* ── Compose "+" menu helpers ── */
function MenuSectionLabel({ children }: { children: ReactNode }) {
  return (
    <div style={{
      fontSize: 12, fontWeight: 700, letterSpacing: "0.05em",
      textTransform: "uppercase", color: "var(--pl-ink-muted)",
      padding: "4px 10px 8px",
    }}>
      {children}
    </div>
  )
}

interface MenuActionItemProps {
  icon: ReactNode
  iconBg: string
  title: string
  subtitle: string
  pending?: boolean
  disabled?: boolean
  onClick: () => void
}

function MenuActionItem({ icon, iconBg, title, subtitle, pending, disabled, onClick }: MenuActionItemProps) {
  const muted = disabled && !pending
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        width: "100%", display: "flex", alignItems: "center", gap: 10,
        padding: "8px 10px", borderRadius: 10, border: "none",
        cursor: disabled ? "default" : "pointer",
        background: "transparent", textAlign: "left",
        opacity: muted ? 0.45 : 1,
        transition: "background 100ms, opacity 100ms",
      }}
      onMouseEnter={(e) => { if (!disabled) (e.currentTarget as HTMLButtonElement).style.background = "var(--pl-gray-100)" }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "transparent" }}
    >
      <div style={{
        width: 28, height: 28, borderRadius: 8, flexShrink: 0,
        background: iconBg,
        display: "flex", alignItems: "center", justifyContent: "center",
      }}>
        {icon}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: "var(--pl-ink)", letterSpacing: "-0.01em" }}>
          {title}
        </div>
        <div style={{ fontSize: 12, fontWeight: 500, color: "var(--pl-ink-muted)", marginTop: 1 }}>
          {subtitle}
        </div>
      </div>
      {pending && (
        <Loader2 size={14} color="var(--pl-ink-subtle)" className="animate-spin" style={{ marginLeft: "auto", flexShrink: 0 }} />
      )}
    </button>
  )
}

/* ── Day separator ── */
function DaySeparator({ label }: { label: string }) {
  const present = useIsPresent()
  if (!present) return retiredRow()
  return (
    <motion.div layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: TWEEN_FAST }} transition={FEED_ROW_TRANSITION} style={{ position: "relative", display: "flex", alignItems: "center", padding: "10px 0 6px", marginLeft: -RAIL_GUTTER, zIndex: 1 }}>
      <span style={{
        background: "var(--pl-paper)",
        border: "1px solid var(--pl-line)",
        borderRadius: 100,
        padding: "2px 10px",
        fontSize: 12,
        fontWeight: 700,
        letterSpacing: "0.05em",
        textTransform: "uppercase",
        color: "var(--pl-ink-muted)",
        whiteSpace: "nowrap",
        flexShrink: 0,
        position: "relative",
        zIndex: 1,
      }}>
        {label}
      </span>
      <div style={{ flex: 1, height: 1, background: "var(--pl-gray-100)", marginLeft: 8 }} />
    </motion.div>
  )
}

/* ── System event ── */
const SYSTEM_MARKER = 22
/** Keep the layout node during exit while immediately removing deleted or relocated text. */
function retiredRow() {
  return <motion.div layout="position" hidden exit={{ opacity: 0 }} transition={TWEEN_FAST} />
}

const FEED_ROW_TRANSITION = { ...TWEEN_FAST, layout: SPRING_LAYOUT }
function SystemEvent({ comment }: { comment: TodoComment }) {
  const present = useIsPresent()
  if (!present) return retiredRow()
  const Icon = getSystemEventIcon(comment.content)
  // System comments carry no stored author name (the name is inline in the sentence), so render
  // the sentence as-is and bold the leading name when one is present.
  const author = comment.authorName?.trim()
  const body = author
    ? comment.content.replace(new RegExp("^" + author + "\\s*"), "")
    : comment.content

  return (
    <motion.div layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: TWEEN_FAST }} transition={FEED_ROW_TRANSITION} style={{ position: "relative", padding: "6px 0", minHeight: SYSTEM_MARKER + 8 }}>
      {/* Marker — centred on the rail, tinted to the event type */}
      <div style={{
        position: "absolute",
        left: RAIL_CENTER - RAIL_GUTTER - SYSTEM_MARKER / 2,
        top: 2,
        width: SYSTEM_MARKER,
        height: SYSTEM_MARKER,
        borderRadius: "50%",
        background: "var(--pl-paper)",
        boxShadow: "0 0 0 3px var(--pl-paper), inset 0 0 0 1.5px var(--pl-line)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 2,
      }}>
        <Icon size={11} color="var(--pl-ink-subtle)" strokeWidth={2.2} />
      </div>

      {/* Text row */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: SYSTEM_MARKER }}>
        <p style={{ flex: 1, minWidth: 0, margin: 0, fontSize: 12, fontWeight: 600, color: "var(--pl-ink-muted)", lineHeight: 1.35, overflowWrap: "anywhere", wordBreak: "break-word" }}>
          {author && (
            <strong style={{ fontWeight: 700, color: "var(--pl-ink)" }}>{author} </strong>
          )}
          {body}
        </p>
        <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--pl-ink-muted)", flexShrink: 0 }}>
          {formatTimeHHMM(comment.createdAt)}
        </span>
      </div>
    </motion.div>
  )
}

/* ── Subtask cluster ── one integrated thread on the rail: a minimal "added a subtask" caption,
   the card itself (with an all-viewers "In progress" indicator), and — when done — a compact
   completion "reply" the rail gently bends down to. The card's completion toggle is the primary
   rail marker; the green completion node sits just below it. The subtask's create/complete system
   comments are folded in here (parsed into `meta`) instead of appearing as separate rail nodes. */
// The subtask's completion toggle sits alone on the sub-branch rail with the
// card beside it, so widening it costs no neighbour any room. 26 was below the
// WCAG 2.5.8 floor once the ring's own stroke is discounted.
const SUBTASK_TOGGLE = 32
const SUBTASK_DELETE_ZONE = 50
// Shared box model for the subtask title's view (<span>) and edit (<textarea>) states, so
// double-clicking to edit fades in place with zero layout shift (identical padding/border/metrics).
const SUBTASK_TITLE_BOX = {
  flex: 1, minWidth: 0, boxSizing: "border-box" as const,
  padding: "5px 9px", borderRadius: 8,
  fontSize: 14, fontWeight: 400, lineHeight: 1.45,
  fontFamily: "inherit",
} satisfies CSSProperties
// x of the rail centre within a cluster's content box (content starts RAIL_GUTTER from the wrapper).
const RAIL_X = RAIL_CENTER - RAIL_GUTTER
// A subtask branches off the main rail into its own little sub-branch: the card + its completion
// reply sit offset to the side (SUBTASK_OFFSET), joined back to the rail by connectors. The ONLY
// marker is the subtask's completion toggle, which lives on the sub-branch (SUB_TOGGLE_X) — the
// completion reply is just another (icon-less) reply on that sub-branch.
const SUBTASK_OFFSET = 28    // card / reply content left edge (the sub-branch column)
const SUB_TOGGLE_X = 4       // the toggle's centre x — the subtask's sole marker, on the sub-branch
/**
 * Shared "in work" presence chip for a subtask — the avatars + names of everyone who took it into
 * work, shown identically to EVERY viewer (the global, single-source-of-truth presence). When the
 * viewer is one of the workers the chip doubles as their Leave control: hovering cross-fades the
 * amber chip to a red "Leave" and a click steps only them out. Non-workers see it read-only and
 * keep the separate "Take into work" button.
 */
function SubtaskWorkPresence({
  workers, workerCount, viewerWorking, pending, hovered, onHoverChange, onLeave,
}: {
  workers: TodoWorker[]
  workerCount: number
  viewerWorking: boolean
  pending: boolean
  hovered: boolean
  onHoverChange: (v: boolean) => void
  onLeave: () => void
}) {
  const [focused, setFocused] = useState(false)
  const present = useIsPresent()
  const canLeave = viewerWorking && !pending && present
  const leaving = canLeave && (hovered || focused)
  const shown = workers.slice(0, 3)
  const extra = Math.max(workerCount, workers.length) - shown.length
  const label = workersLabel(workers, workerCount)
  const fullList = workers.map((w) => (w.name ?? "").trim() || "Someone").join(", ")
  const ringColor = leaving ? "var(--pl-alert-surface)" : "var(--pl-warn-surface)"

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.7 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.7 }}
      transition={SPRING_RESPONSIVE}
      onMouseEnter={() => { if (canLeave) onHoverChange(true) }}
      onMouseLeave={() => onHoverChange(false)}
      title={canLeave ? "You're working on this — click to leave" : `In work · ${fullList || label}`}
      style={{
        position: "relative",
        display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 1, minWidth: 0, maxWidth: "min(188px, 100%)",
        background: leaving ? "linear-gradient(180deg,var(--pl-alert-surface),var(--pl-alert-surface))" : "linear-gradient(180deg,var(--pl-warn-surface),var(--pl-warn-surface))",
        border: `1px solid ${leaving ? "var(--pl-alert-surface)" : "var(--pl-warn-surface)"}`,
        padding: "2px 9px 2px 4px", borderRadius: 999,
        boxShadow: "var(--pl-shadow-sm)",
        cursor: canLeave ? "pointer" : "default",
        transition: "background 200ms ease, border-color 200ms ease",
      }}
    >
      {/* Avatar stack — WHO is working (overlapping, oldest-join first) */}
      {shown.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
          {shown.map((w, i) => (
            <FriendAvatar
              key={w.userId}
              friend={{
                id: w.userId,
                firstName: w.name?.split(/\s+/)[0],
                lastName: w.name?.split(/\s+/)[1],
                profilePictureUrl: w.avatarUrl,
              }}
              size={18}
              ringColor={ringColor}
              style={{ marginLeft: i === 0 ? 0 : -7, position: "relative", zIndex: shown.length - i }}
            />
          ))}
          {extra > 0 && (
            <span style={{
              marginLeft: -5, position: "relative", zIndex: 0,
              width: 18, height: 18, borderRadius: "50%",
              background: "var(--pl-warn-surface)", boxShadow: `0 0 0 2px ${ringColor}`,
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 12, fontWeight: 700, color: "var(--pl-warn)", letterSpacing: "-0.02em",
            }}>
              +{extra}
            </span>
          )}
        </div>
      )}
      {/* Names / Leave — crossfade in a single slot (viewer-as-worker only) */}
      <span style={{ position: "relative", display: "inline-block", minWidth: 0 }}>
        <span style={{
          display: "block",
          fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase",
          whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 116,
          color: "var(--pl-warn)", opacity: leaving ? 0 : 1, transition: "opacity 160ms ease", userSelect: "none",
        }}>
          {label}
        </span>
        {canLeave && (
          <span aria-hidden="true" style={{
            position: "absolute", inset: 0,
            display: "flex", alignItems: "center", justifyContent: "center",
            color: "var(--pl-alert)", fontSize: 12, fontWeight: 700, letterSpacing: "0.05em",
            textTransform: "uppercase", opacity: leaving ? 1 : 0,
            transition: "opacity 160ms ease", userSelect: "none",
          }}>
            Leave
          </span>
        )}
      </span>
      {canLeave && (
        <button
          type="button"
          aria-label="Leave subtask"
          className="touch-target"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onClick={e => { e.stopPropagation(); onLeave() }}
          style={{ position: "absolute", inset: 0, zIndex: 4, borderRadius: "inherit", background: "transparent", cursor: "pointer" }}
        />
      )}
    </motion.div>
  )
}

interface SubtaskCardProps {
  subtask: Todo
  meta: SubtaskMeta
  isOwner: boolean
  done: boolean
  /** How many people are working on this subtask — the shared, global count (count fallback). */
  workerCount: number
  /** WHO is working — live identities shown to everyone as the shared "in work" presence. */
  workers: TodoWorker[]
  /** Whether THIS viewer is one of them (drives their own take-into-work / step-out toggle). */
  viewerWorking: boolean
  pending: boolean
  /** Pulse the card after a quote-jump landed on it. */
  flash?: boolean
  /** Registers the card's DOM node so reply quotes can scroll to it. */
  nodeRef?: (el: HTMLDivElement | null) => void
  /** Whether this subtask has a reply thread hanging beneath it — extends the sub-branch line down
      so the marker connects to its replies with no gap. */
  hasReplies?: boolean
  onToggleComplete: () => void
  onToggleWork: () => void
  onDelete: () => void
  onSaveTitle: (title: string) => void
  onReply: () => void
}

function SubtaskCard({
  subtask, meta, isOwner, done, workerCount, workers, viewerWorking, pending, flash, nodeRef, hasReplies,
  onToggleComplete, onToggleWork, onDelete, onSaveTitle, onReply,
}: SubtaskCardProps) {
  const present = useIsPresent()
  const [hovered, setHovered] = useState(false)
  const [deleteHovered, setDeleteHovered] = useState(false)
  // Keyboard focus on the delete button slides its panel in, as the pointer does over the strip.
  const [deleteFocused, setDeleteFocused] = useState(false)
  const [editFocused, setEditFocused] = useState(false)
  const deleteOpen = deleteHovered || deleteFocused
  const [workPillHovered, setWorkPillHovered] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editTitle, setEditTitle] = useState(subtask.title)
  const editInputRef = useRef<HTMLTextAreaElement>(null)

  const beginEdit = () => {
    if (!isOwner || pending) return
    setEditTitle(subtask.title)
    setEditing(true)
  }
  // Size + focus the editor BEFORE paint (useLayoutEffect), so opening edit mode never flashes a
  // 1-row field that then jumps to the full height — it fades in already at the right size.
  useLayoutEffect(() => {
    if (!editing) return
    const el = editInputRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = el.scrollHeight + "px"
  }, [editing])
  useEffect(() => {
    if (editing) { const el = editInputRef.current; el?.focus(); el?.select() }
  }, [editing])
  const commitEdit = () => {
    const t = editTitle.trim()
    if (t && t !== subtask.title) onSaveTitle(t)
    setEditing(false)
  }

  const compactActions = useContext(CompactActions)
  const showStrip = isOwner && !editing && !compactActions
  const bodyPaddingRight = showStrip ? SUBTASK_DELETE_ZONE - 2 : 12

  const completedName = meta.completedBy?.trim()
  const completedAt = meta.completedAt
  // Someone (anyone) is working on it → amber accents; the viewer's own membership drives the toggle.
  const someoneWorking = workerCount > 0 || workers.length > 0
  // Sub-branch accent — the little branch the subtask hangs from, tinted to its state.
  const branchColor = done ? "var(--pl-positive-surface)" : someoneWorking ? "var(--pl-warn-surface)" : "var(--pl-line)"

  // A subtask is taken into work and completed through this ONE marker — exactly like a normal task,
  // with no separate "lightning" affordance. First click takes it into work (per-user join), a
  // second click (now that you're working) completes it; on a done subtask it reopens.
  const handleMarkerClick = () => {
    if (pending) return
    if (done) { onToggleComplete(); return }        // reopen (global)
    if (!viewerWorking) { onToggleWork(); return }  // 1st click → take into work (per-user)
    onToggleComplete()                              // 2nd click → complete (global)
  }
  // Marker border tracks the stage: grey idle → amber once in work → green hint when a click
  // would complete it (you're working and hovering).
  const markerBorderColor = viewerWorking && hovered ? "var(--pl-positive)"
    : someoneWorking ? "var(--pl-warn)"
    : hovered ? "var(--pl-warn)"
    : "var(--pl-line-strong)"
  const markerAriaLabel = done ? "Reopen subtask" : viewerWorking ? "Complete subtask" : "Take subtask into work"

  return (
    <motion.div
      // Position only, and no height in the exit: a size `layout` stretched the card's text
      // while a completion note grew under it, and `height: 0` re-laid out the whole feed on
      // every frame. The feed's LayoutGroup closes the gap with a glide once the exit ends.
      layout="position"
      ref={nodeRef}
      tabIndex={-1}
      inert={!present}
      className={flash ? cn("reply-flash", markdownStyles.jumpTarget) : undefined}
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, transition: TWEEN_FAST }}
      transition={{ ...SPRING_SNAP, layout: SPRING_LAYOUT }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => { setHovered(false); setDeleteHovered(false) }}
      style={{
        position: "relative", padding: "6px 0", borderRadius: 14,
      }}
    >
      {/* ── Card row ── the subtask forks off the main rail into its own sub-branch. The completion
          toggle is the subtask's ONLY marker, sitting on the sub-branch at the card's VERTICAL
          CENTRE; a fork connector reaches in from the main rail, and (when done) the sub-branch
          continues downward to the completion reply. */}
      <div style={{ position: "relative", paddingLeft: SUBTASK_OFFSET }}>
        {/* Fork — main rail → the sub-branch toggle */}
        <span style={{
          position: "absolute", left: RAIL_X, top: "50%", transform: "translateY(-50%)",
          width: SUB_TOGGLE_X - RAIL_X, height: 2, borderRadius: 1,
          background: branchColor, transition: "background 200ms",
        }} />
        {/* Stem — toggle → the offset card */}
        <span style={{
          position: "absolute", left: SUB_TOGGLE_X, top: "50%", transform: "translateY(-50%)",
          width: SUBTASK_OFFSET - SUB_TOGGLE_X, height: 2, borderRadius: 1,
          background: branchColor, transition: "background 200ms",
        }} />
        {/* Sub-branch continuation downward — drawn whenever the subtask continues below the marker:
            to the completion reply (done) and/or to its reply thread (hasReplies). Reaches past the
            card row so it visually meets the reply thread's connector, leaving no gap from the
            marker to the replies. */}
        {(done || hasReplies) && (
          <span style={{
            position: "absolute", left: SUB_TOGGLE_X - 1, top: "50%", bottom: hasReplies ? -16 : -6, width: 2,
            background: branchColor, transition: "background 200ms",
          }} />
        )}
        {/* Completion toggle — the subtask's sole marker, on the sub-branch, vertically centred */}
        <button
          onClick={handleMarkerClick}
          disabled={pending}
          aria-label={markerAriaLabel}
          className="touch-target"
          style={{
            position: "absolute",
            left: SUB_TOGGLE_X - SUBTASK_TOGGLE / 2,
            top: "50%",
            width: SUBTASK_TOGGLE, height: SUBTASK_TOGGLE, borderRadius: "50%",
            border: done ? "none" : `2px solid ${markerBorderColor}`,
            background: done ? "var(--pl-positive)" : "var(--pl-paper)",
            boxShadow: done
              ? "0 0 0 3px var(--pl-paper), var(--pl-shadow-md)"
              : "0 0 0 3px var(--pl-paper)",
            display: "flex", alignItems: "center", justifyContent: "center",
            cursor: pending ? "default" : "pointer", padding: 0, zIndex: 3,
            transition: "background 160ms, border-color 160ms, transform 120ms, box-shadow 160ms",
            transform: `translateY(-50%) scale(${hovered && !done ? 1.12 : 1})`,
          }}
        >
          <AnimatePresence mode="wait" initial={false}>
            {done ? (
              <motion.span key="done" initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 0 }} transition={SPRING_RESPONSIVE}>
                <Check size={15} color="var(--pl-paper)" strokeWidth={3} />
              </motion.span>
            ) : viewerWorking && hovered ? (
              // You're working and hovering → a click completes it.
              <motion.span key="complete" initial={{ scale: 0 }} animate={{ scale: 1 }}>
                <Check size={14} color="var(--pl-positive)" strokeWidth={3} />
              </motion.span>
            ) : someoneWorking ? (
              // In work (you and/or others) → a still amber dot.
              <motion.span key="work" initial={{ scale: 0 }} animate={{ scale: 1 }} style={{ display: "flex" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--pl-warn)" }} />
              </motion.span>
            ) : hovered ? (
              // Idle + hovering → hint that a click takes it into work (a small amber dot, no bolt).
              <motion.span key="take" initial={{ scale: 0 }} animate={{ scale: 1 }} style={{ display: "flex" }}>
                <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--pl-warn)" }} />
              </motion.span>
            ) : null}
          </AnimatePresence>
        </button>

        {/* Card body — taller, task-like; overflow:hidden clips the delete strip + rounded corners.
            Stacked: the title row on top, the footer (author identity + work controls) below. */}
        <div style={{
          position: "relative", overflow: "hidden",
          display: "flex", flexDirection: "column",
          padding: "11px 12px", paddingRight: bodyPaddingRight,
          borderRadius: 12,
          background: done ? "var(--pl-positive-surface)" : someoneWorking ? "var(--pl-warn-surface)" : "var(--pl-paper-sunken)",
          border: `1px solid ${done ? "var(--pl-positive-surface)" : someoneWorking && !done ? "var(--pl-warn-surface)" : "var(--pl-line)"}`,
          transition: "background 200ms, border-color 200ms, padding 160ms",
        }}>
          {/* ── Title row ── (wraps freely) or inline editor. The <span> and <textarea> share an
              IDENTICAL box model (border-box, same padding, transparent vs. indigo 1.5px border,
              radius, font metrics) so entering edit mode fades the text into a field in place —
              no horizontal/vertical jump or resize. Mirrors the modal title's h1↔textarea trick. */}
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          {editing ? (
            <textarea
              ref={editInputRef}
              value={editTitle}
              onChange={(e) => {
                setEditTitle(e.target.value)
                e.target.style.height = "auto"
                e.target.style.height = e.target.scrollHeight + "px"
              }}
              onKeyDown={(e) => {
                if (e.defaultPrevented || e.nativeEvent.isComposing) return
                // Enter saves; Shift+Enter inserts a newline (project-wide convention).
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commitEdit() }
                if (e.key === "Escape") { e.stopPropagation(); setEditing(false) }
              }}
              onBlur={commitEdit}
              maxLength={SUBTASK_TITLE_MAX}
              rows={1}
              className="field-box border-[1.5px] border-accent-surface transition-[border-color,background-color,box-shadow] duration-base ease-emphasized"
              style={{ ...SUBTASK_TITLE_BOX, background: "var(--pl-paper)", color: "var(--pl-ink)", resize: "none", maxHeight: 160, overflowY: "auto" }}
            />
          ) : (
            <span
              onDoubleClick={beginEdit}
              onMouseEnter={(e) => { if (isOwner) (e.currentTarget as HTMLSpanElement).style.background = "var(--pl-paper)" }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLSpanElement).style.background = "transparent" }}
              title={isOwner ? "Double-click to edit" : undefined}
              style={{
                ...SUBTASK_TITLE_BOX,
                display: "block", whiteSpace: "pre-wrap",
                border: "1.5px solid transparent", background: "transparent",
                color: done ? "var(--pl-ink-subtle)" : "var(--pl-ink)",
                textDecoration: done ? "line-through" : "none",
                overflowWrap: "anywhere", wordBreak: "break-word",
                cursor: isOwner ? "text" : "default",
                transition: "background 140ms, color 200ms",
              }}
            >
              {subtask.title}
            </span>
          )}

          {/* Inline actions — revealed on hover, hidden under the delete panel. Taking a
              subtask into work lives in the footer below; the only title-row action is
              owner editing. */}
          {/* gap 8, not 2. These buttons carry `.touch-target`, which expands the hit
              area 4px on every side; at gap 2 a second button's expanded area would
              OVERLAP this one by 6px and the two would steal each other's taps. The
              utility documents that constraint and this is the row it applies to. */}
          {showStrip && (
            <div onFocus={() => setEditFocused(true)} onBlur={() => setEditFocused(false)} style={{
              display: "flex", alignItems: "center", gap: 8, flexShrink: 0, marginTop: 1,
              opacity: editFocused || (hovered && !deleteOpen) ? 1 : 0, transition: "opacity 140ms",
              pointerEvents: hovered && !deleteOpen ? "auto" : "none",
            }}>
              <SubtaskIconButton label="Edit subtask" title="Edit" color="var(--pl-ink-muted)" hoverBg="var(--pl-line)" onClick={beginEdit} disabled={pending}>
                <Pencil size={13} strokeWidth={2} />
              </SubtaskIconButton>
            </div>
          )}
          </div>

          {/* ── Footer ── the subtask's byline + work controls: who added this step on the
              left; reply + the work cluster on the right. The in-work pill is the SAME pill
              as always (amber pulse, crossfade to "Leave" on hover) — just anchored at the
              bottom of the card. */}
          {!editing && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 9, minHeight: 22 }}>
              {subtask.authorName && (
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flexShrink: 1 }}>
                  <FriendAvatar
                    friend={{
                      id: subtask.userId,
                      firstName: subtask.authorName.split(" ")[0],
                      lastName: subtask.authorName.split(" ")[1],
                      profilePictureUrl: subtask.authorAvatarUrl,
                    }}
                    size={16}
                  />
                  <span style={{
                    fontSize: 12, fontWeight: 700, color: "var(--pl-ink-muted)", lineHeight: 1.3,
                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                    transition: "color 200ms",
                  }}>
                    {subtask.authorName}
                  </span>
                </div>
              )}
              {!compactActions && <button
                onClick={(e) => { e.stopPropagation(); onReply() }}
                aria-label="Reply to subtask"
                title="Reply in branch"
                className="touch-target ml-auto"
                style={{
                  display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0,
                  minHeight: 36, padding: "0 10px", borderRadius: 10, border: "none",
                  background: "transparent", cursor: "pointer",
                  fontSize: 12, fontWeight: 700, letterSpacing: "0.05em",
                  textTransform: "uppercase", color: "var(--pl-ink-muted)", lineHeight: 1,
                  transition: "color 140ms, background 140ms",
                }}
                onMouseEnter={(e) => {
                  (e.currentTarget as HTMLButtonElement).style.color = "var(--pl-ink-muted)"
                  ;(e.currentTarget as HTMLButtonElement).style.background = "var(--pl-paper-sunken)"
                }}
                onMouseLeave={(e) => {
                  (e.currentTarget as HTMLButtonElement).style.color = "var(--pl-ink-subtle)"
                  ;(e.currentTarget as HTMLButtonElement).style.background = "transparent"
                }}
              >
                <Reply size={10} strokeWidth={2.4} />
                Reply
              </button>}

              <AnimatePresence initial={false}>
                {/* In-work presence — a GLOBAL, shared chip shown identically to EVERY viewer:
                    the avatars + names of who took this subtask into work. For the viewer who is
                    one of them it doubles as the Leave control (hover cross-fades amber→red into
                    "Leave"), so there is no separate exit button. */}
                {someoneWorking && !done && (
                  <SubtaskWorkPresence
                    key="work-pill"
                    workers={workers}
                    workerCount={workerCount}
                    viewerWorking={viewerWorking}
                    pending={pending}
                    hovered={workPillHovered}
                    onHoverChange={setWorkPillHovered}
                    onLeave={onToggleWork}
                  />
                )}

                {/* Take into work — explicit footer button mirroring the screenshot's
                    affordance, styled like the project's primary pills (white → ink on
                    hover). The marker keeps its click behaviour too; this is the visible,
                    labelled path. */}
                {!viewerWorking && !done && (
                  <motion.button
                    key="take-into-work"
                    type="button"
                    initial={{ opacity: 0, scale: 0.85 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.85 }}
                    transition={SPRING_RESPONSIVE}
                    onClick={(e) => { e.stopPropagation(); if (!pending) onToggleWork() }}
                    disabled={pending}
                    aria-label="Take subtask into work"
                    title="Take into work"
                    className="touch-target"
                    style={{
                      display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0,
                      maxWidth: "100%", minHeight: compactActions ? 44 : 36,
                      padding: compactActions ? "5px 8px" : "5px 12px", borderRadius: 999,
                      border: "1px solid var(--pl-gray-150)", background: "var(--pl-paper)",
                      cursor: pending ? "default" : "pointer",
                      fontSize: 12, fontWeight: 700, letterSpacing: compactActions ? "normal" : "0.05em",
                      textTransform: compactActions ? "none" : "uppercase", color: "var(--pl-ink-muted)", lineHeight: 1.3,
                      whiteSpace: "normal", textAlign: "center",
                      boxShadow: "var(--pl-shadow-sm)",
                      transition: "background 160ms, color 160ms, border-color 160ms",
                      fontFamily: "inherit",
                    }}
                    onMouseEnter={(e) => {
                      if (pending) return
                      const b = e.currentTarget as HTMLButtonElement
                      b.style.background = "var(--pl-ink)"; b.style.color = "var(--pl-paper)"; b.style.borderColor = "var(--pl-ink)"
                    }}
                    onMouseLeave={(e) => {
                      const b = e.currentTarget as HTMLButtonElement
                      b.style.background = "var(--pl-paper)"; b.style.color = "var(--pl-ink-muted)"; b.style.borderColor = "var(--pl-line)"
                    }}
                  >
                    {pending
                      ? <Loader2 size={9} className="animate-spin" />
                      : <Play size={9} strokeWidth={2.6} fill="currentColor" />}
                    Take into work
                  </motion.button>
                )}
              </AnimatePresence>
            </div>
          )}

          {compactActions && !editing && (
            <div role="group" aria-label="Subtask actions" className="-mx-1 mt-2 flex flex-wrap items-center justify-between border-t border-line pt-1">
              <SubtaskIconButton label="Reply to subtask" title="Reply" color="var(--pl-ink-muted)" hoverBg="var(--pl-line)" onClick={onReply}>
                <Reply size={16} />
              </SubtaskIconButton>
              {isOwner && (
                <>
                  <SubtaskIconButton label="Edit subtask" title="Edit" color="var(--pl-ink-muted)" hoverBg="var(--pl-line)" onClick={beginEdit} disabled={pending}>
                    <Pencil size={15} />
                  </SubtaskIconButton>
                  <SubtaskIconButton label="Delete subtask" title="Delete" color="var(--pl-ink-muted)" hoverBg="var(--pl-alert-surface)" onClick={onDelete} disabled={pending}>
                    <Trash2 size={15} />
                  </SubtaskIconButton>
                </>
              )}
            </div>
          )}

          {/* Delete strip — slides in from the right, identical in feel to a task card's delete panel.
              The button stays mounted, parked to the right of the strip that clips it, so Tab
              reaches it last in the card (the pointer cannot: a clipped button takes no hits).
              Keyboard focus slides it in; focus from a press does not, so a pointer that drags
              off the strip parks it just as before. */}
          {showStrip && (
            <div
              onMouseEnter={() => setDeleteHovered(true)}
              onMouseLeave={() => setDeleteHovered(false)}
              style={{
                position: "absolute", top: 0, right: 0, bottom: 0,
                width: SUBTASK_DELETE_ZONE, zIndex: 2,
                display: "flex", alignItems: "center", justifyContent: "center",
                overflow: "hidden", cursor: pending ? "default" : "pointer",
              }}
            >
              <motion.button
                type="button"
                onClick={(e) => { e.stopPropagation(); if (!pending) onDelete() }}
                onFocus={(e) => setDeleteFocused(isKeyboardFocus(e.currentTarget))}
                onBlur={() => setDeleteFocused(false)}
                disabled={pending}
                aria-label="Delete subtask"
                // Ring inside the edge: the strip clips its overflow, which would cut an outward one away.
                className="focus-visible:-outline-offset-2"
                variants={{
                  hidden: { x: "100%", transition: TWEEN_EXIT },
                  visible: { x: 0, transition: TWEEN_UI },
                }}
                initial="hidden"
                animate={deleteOpen ? "visible" : "hidden"}
                whileHover={{ filter: "brightness(1.1)" }}
                style={{
                  position: "absolute", inset: 0, border: "none", padding: 0,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  color: "var(--pl-paper)", cursor: pending ? "default" : "pointer",
                  background: "linear-gradient(to right, color-mix(in srgb, var(--pl-alert) 0%, transparent) 0%, color-mix(in srgb, var(--pl-alert) 85%, transparent) 38%, var(--pl-alert) 100%)",
                }}
              >
                <motion.div
                  variants={{
                    hidden: { scale: 0.5, opacity: 0, y: 6 },
                    visible: { scale: 1, opacity: 1, y: 0, transition: { ...SPRING_RESPONSIVE, delay: 0.06 } },
                  }}
                  style={{ display: "flex" }}
                >
                  {pending ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} strokeWidth={2.2} />}
                </motion.div>
              </motion.button>
            </div>
          )}
        </div>
      </div>

      {/* ── Completion reply ── its own green completion node on the rail (vertically centred) with
          an offset note; shown whenever the subtask is done. The name fills in once the folded
          system comment lands, otherwise a nameless "Completed" shows immediately. */}
      <AnimatePresence initial={false}>
        {done && (
          <SubtaskCompletionReply
            key="completion"
            name={completedName}
            at={completedAt}
          />
        )}
      </AnimatePresence>
    </motion.div>
  )
}

/* ── Completion reply ── another reply hanging off the subtask's sub-branch, with NO rail icon.
   A soft "└" elbow continues the sub-branch from the card down into an icon-less note. */
const REPLY_ROW = 26
function SubtaskCompletionReply({ name, at }: { name?: string; at?: string }) {
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ ...SPRING_SNAP, layout: SPRING_LAYOUT }}
      style={{ position: "relative", paddingLeft: SUBTASK_OFFSET, minHeight: REPLY_ROW }}
    >
      {/* "└" elbow — continues the sub-branch down from the card, then curves into the note.
          No node/icon: the completion is just a reply on the sub-branch. */}
      <span style={{
        position: "absolute", left: SUB_TOGGLE_X - 1, top: -8,
        width: SUBTASK_OFFSET - SUB_TOGGLE_X, height: REPLY_ROW / 2 + 8,
        borderLeft: "2px solid var(--pl-positive-surface)", borderBottom: "2px solid var(--pl-positive-surface)",
        borderBottomLeftRadius: 12, pointerEvents: "none",
      }} />

      {/* Note (icon-less) */}
      <div style={{ display: "flex", alignItems: "center", gap: 7, minHeight: REPLY_ROW }}>
        <span style={{ fontSize: 12, fontWeight: 500, color: "var(--pl-ink-muted)", lineHeight: 1.3 }}>
          {name
            ? <><strong style={{ color: "var(--pl-ink)", fontWeight: 700 }}>{name}</strong> completed sub task</>
            : <strong style={{ color: "var(--pl-positive)", fontWeight: 700 }}>Sub task completed</strong>}
        </span>
        {at && (
          <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", color: "var(--pl-ink-muted)" }}>
            {formatTimeHHMM(at)}
          </span>
        )}
      </div>
    </motion.div>
  )
}

interface SubtaskIconButtonProps {
  label: string
  title: string
  color: string
  hoverBg: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}
function SubtaskIconButton({ label, title, color, hoverBg, disabled, onClick, children }: SubtaskIconButtonProps) {
  const compactActions = useContext(CompactActions)
  return (
    <button
      type="button"
      onClick={(event) => { event.stopPropagation(); onClick() }}
      disabled={disabled}
      aria-label={label}
      title={title}
      className={compactActions ? "h-11 w-11" : "touch-target h-9 w-9"}
      style={{
        borderRadius: 10, border: "none",
        display: "flex", alignItems: "center", justifyContent: "center",
        background: "transparent", cursor: disabled ? "default" : "pointer", color,
        transition: "background 120ms",
      }}
      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = hoverBg }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "transparent" }}
    >
      {children}
    </button>
  )
}

/* ── Reply quote ── the compact quoted-target block above a reply's body: accent bar, the
   quoted author's avatar + name and a one-line excerpt. Clicking it travels up the branch to
   the original (when it is loaded) with a soft pulse; a deleted target renders muted and inert. */
function ReplyQuote({
  comment: c,
  onJump,
}: {
  comment: TodoComment
  onJump?: (type: ReplyTargetType, id: string) => void
}) {
  if (!c.replyToType || !c.replyToId) return null

  const isSubtask = c.replyToType === "subtask"
  const deleted = !!c.replyToDeleted
  const clickable = !deleted && !!onJump
  const accent = deleted ? QUOTE_ACCENT_DELETED : isSubtask ? QUOTE_ACCENT_SUBTASK : QUOTE_ACCENT_COMMENT

  return (
    <button
      type="button"
      onClick={() => { if (clickable) onJump!(c.replyToType!, c.replyToId!) }}
      className="bg-gray-100 enabled:hover:bg-gray-200 enabled:focus-visible:bg-gray-200"
      tabIndex={clickable ? 0 : -1}
      disabled={!clickable}
      aria-label={clickable
        ? (isSubtask ? "Go to the quoted subtask" : "Go to the quoted message")
        : undefined}
      title={clickable
        ? (isSubtask ? "Go to subtask" : "Go to message")
        : undefined}
      style={{
        display: "flex", alignItems: "center", gap: 7,
        width: "100%", boxSizing: "border-box", textAlign: "left",
        marginBottom: 6, padding: "5px 9px 5px 8px",
        border: "none",
        borderLeft: `2.5px solid ${accent}`,
        borderRadius: 10,
        cursor: clickable ? "pointer" : "default",
        fontFamily: "inherit",
        transition: "background 140ms",
      }}
    >
      {!deleted && (
        <FriendAvatar
          friend={{
            id: c.replyToAuthorId ?? "",
            firstName: c.replyToAuthorName?.split(" ")[0],
            lastName: c.replyToAuthorName?.split(" ")[1],
            profilePictureUrl: c.replyToAuthorAvatarUrl,
          }}
          size={16}
        />
      )}
      {isSubtask && (
        <ListTree size={10} color={deleted ? "var(--pl-ink-subtle)" : "var(--pl-warn)"} strokeWidth={2.4} style={{ flexShrink: 0 }} />
      )}
      {c.replyToAuthorName && (
        <span title={c.replyToAuthorName} style={{
          fontSize: 12, fontWeight: 700, letterSpacing: "-0.01em",
          color: deleted ? "var(--pl-ink-subtle)" : "var(--pl-ink-muted)",
          whiteSpace: "nowrap", maxWidth: "40%", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", lineHeight: 1.3,
        }}>
          {c.replyToAuthorName}
        </span>
      )}
      <span style={{
        flex: 1, minWidth: 0,
        fontSize: 12, fontWeight: 500, lineHeight: 1.35,
        color: deleted ? "var(--pl-ink-subtle)" : "var(--pl-ink-subtle)",
        fontStyle: deleted ? "italic" : "normal",
        whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
      }}>
        {deleted
          ? (isSubtask ? "Subtask deleted" : "Message deleted")
          : (c.replyToPreview || "Reply to message")}
      </span>
      {deleted && (
        <span style={{
          fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase",
          color: "var(--pl-ink-muted)", background: "var(--pl-gray-100)", padding: "1px 6px", borderRadius: 5,
          flexShrink: 0,
        }}>
          Deleted
        </span>
      )}
    </button>
  )
}

/* ── Reply thread ── the reply sub-branch hanging beneath a root message or subtask. All replies
   that descend from the root are flattened into one tidy indented column with its own sub-rail,
   branched off the main rail by a soft elbow at the top. A direct reply to the root shows no quote
   (the nesting already says what it answers); a reply to another reply shows the compact quote of
   the reply it answers. Avatars sit on the sub-rail exactly as messages sit on the main rail. */
interface ReplyThreadProps {
  replies: ThreadReply[]
  /** Where the thread hangs from — a message (indented, forked off the main rail) or a subtask
      (aligned onto the subtask's own sub-branch line so it reads as one continuous branch). */
  variant: "comment" | "subtask"
  /** Sub-rail colour — for a subtask this is the subtask's own branch colour, so the green/amber
      subtask line flows seamlessly into the reply rail. Defaults to the neutral message colour. */
  lineColor?: string
  isOwner: boolean
  editingId: string | null
  editContent: string
  submitting: boolean
  flashKey: string | null
  registerNode: (key: string) => (el: HTMLDivElement | null) => void
  onEditStart: (id: string, content: string) => void
  onEditCancel: () => void
  onEditSave: (id: string) => void
  onEditContentChange: (v: string) => void
  onDelete: (id: string) => void
  onReplyTo: (c: TodoComment) => void
  onQuoteJump: (type: ReplyTargetType, id: string) => void
}

const THREAD_LINE = "var(--pl-line)"

function ReplyThread({
  replies, variant, lineColor, isOwner, editingId, editContent, submitting, flashKey, registerNode,
  onEditStart, onEditCancel, onEditSave, onEditContentChange, onDelete, onReplyTo, onQuoteJump,
}: ReplyThreadProps) {
  const present = useIsPresent()
  if (!replies.length) return null
  if (!present) return retiredRow()

  const isSub = variant === "subtask"
  const line  = lineColor ?? THREAD_LINE
  // Subtask replies share the subtask's own sub-branch x (SUB_TOGGLE_X) so the line continues
  // straight down into them; message replies get their own indented sub-rail.
  const railX       = isSub ? SUB_TOGGLE_X : THREAD_RAIL_X
  const contentPad  = isSub ? THREAD_SUB_CONTENT : THREAD_CONTENT
  const avatarLeft  = railX - contentPad - THREAD_AVATAR / 2
  const railLeftRow = railX - contentPad - 1   // sub-rail x inside a reply row (row box starts at contentPad)
  const lastIndex   = replies.length - 1

  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={TWEEN_FAST}
      style={{ position: "relative", paddingLeft: contentPad, marginTop: -6, marginBottom: 8 }}
    >
      {/* Parent connector — joins the thread to whatever sits directly above it, ending exactly at
          the FIRST reply's avatar (no line below the last avatar; that's handled per-row). */}
      {isSub ? (
        // Subtask: a straight vertical that continues the subtask's own sub-branch line down into
        // the first reply avatar — so the green/amber subtask branch flows into the conversation.
        <span style={{
          position: "absolute",
          left: railX - 1,
          top: -22,
          height: 22 + THREAD_AVATAR_CY,
          width: 2,
          background: line,
          pointerEvents: "none",
        }} />
      ) : (
        // Message: an elbow rising along the main rail and curving into the first reply avatar.
        <span style={{
          position: "absolute",
          left: THREAD_MAIN_RAIL_X - 1,
          top: -20,
          width: railX - (THREAD_MAIN_RAIL_X - 1),
          height: 20 + THREAD_AVATAR_CY,
          borderLeft: `2px solid ${line}`,
          borderBottom: `2px solid ${line}`,
          borderBottomLeftRadius: 14,
          pointerEvents: "none",
        }} />
      )}

      <AnimatePresence initial={false}>
        {replies.map(({ comment: r, showQuote }, i) => (
          <motion.div
            key={r.id}
            layout="position"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={SPRING_SNAP}
            style={{ position: "relative" }}
          >
            {/* Inter-avatar rail — drawn per row so the line connects consecutive avatars and
                STOPS at the last one (no dangling segment below it). Slight overlaps keep it gapless;
                the avatar's white ring masks the joint. */}
            {i > 0 && (
              <span style={{
                position: "absolute", left: railLeftRow, top: -4, height: THREAD_AVATAR_CY + 4,
                width: 2, background: line, pointerEvents: "none",
              }} />
            )}
            {i < lastIndex && (
              <span style={{
                position: "absolute", left: railLeftRow, top: THREAD_AVATAR_CY, bottom: -4,
                width: 2, background: line, pointerEvents: "none",
              }} />
            )}
            <MessageItem
              comment={r}
              isOwner={isOwner}
              editingId={editingId}
              editContent={editContent}
              submitting={submitting}
              flash={flashKey === `c-${r.id}`}
              nodeRef={registerNode(`c-${r.id}`)}
              avatarSize={THREAD_AVATAR}
              avatarLeft={avatarLeft}
              showQuote={showQuote}
              onEditStart={onEditStart}
              onEditCancel={onEditCancel}
              onEditSave={onEditSave}
              onEditContentChange={onEditContentChange}
              onDelete={onDelete}
              onReply={() => onReplyTo(r)}
              onQuoteJump={onQuoteJump}
            />
          </motion.div>
        ))}
      </AnimatePresence>
    </motion.div>
  )
}

/* ── Message item ── */
interface MessageItemProps {
  comment: TodoComment
  isOwner: boolean
  editingId: string | null
  editContent: string
  submitting: boolean
  /** Pulse the row after a quote-jump landed on it. */
  flash?: boolean
  /** Registers the row's DOM node so reply quotes can scroll to it. */
  nodeRef?: (el: HTMLDivElement | null) => void
  /** Avatar size — smaller inside a reply thread. */
  avatarSize?: number
  /** Avatar absolute left so it centres on the relevant rail (main rail vs. thread sub-rail). */
  avatarLeft?: number
  /** Whether to render the quote block. Defaults to "render when this is a reply" — a thread
      passes false for a direct reply to its root (the nesting already says what it answers). */
  showQuote?: boolean
  onEditStart: (id: string, content: string) => void
  onEditCancel: () => void
  onEditSave: (id: string) => void
  onEditContentChange: (v: string) => void
  onDelete: (id: string) => void
  onReply: () => void
  onQuoteJump?: (type: ReplyTargetType, id: string) => void
}

function MessageItem({
  comment: c, isOwner, editingId, editContent, submitting, flash, nodeRef,
  avatarSize = 26, avatarLeft = RAIL_CENTER - RAIL_GUTTER - 26 / 2, showQuote,
  onEditStart, onEditCancel, onEditSave, onEditContentChange, onDelete, onReply, onQuoteJump,
}: MessageItemProps) {
  const editRef = useRef<HTMLTextAreaElement>(null)
  const [hovered, setHovered] = useState(false)
  const compactActions = useContext(CompactActions)
  const [actionsFocused, setActionsFocused] = useState(false)
  const present = useIsPresent()
  if (!present) return retiredRow()
  const showActions = compactActions || hovered || actionsFocused
  const actionClass = "flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent hover:bg-line"
  const isEditing = editingId === c.id
  const canAct    = c.isOwn || isOwner
  // Default: show the quote whenever this comment is a reply (main rail / orphan). Threads override.
  const quoteVisible = showQuote ?? !!c.replyToType
  const actions = !isEditing && (
    <div
      className={cn(
        "flex flex-wrap",
        compactActions ? "-mx-2 mt-1 justify-end" : "-mr-2 -mt-2 ml-auto",
        showActions ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
      )}
      onFocus={() => setActionsFocused(true)}
      onBlur={() => setActionsFocused(false)}
    >
      <button
        type="button"
        onClick={onReply}
        aria-label="Reply"
        title="Reply"
        className={actionClass}
      >
        <Reply size={15} color="var(--pl-ink-muted)" strokeWidth={2.2} />
      </button>
      {c.isOwn && (
        <button
          type="button"
          onClick={() => onEditStart(c.id, c.content)}
          aria-label="Edit message"
          title="Edit"
          className={actionClass}
        >
          <Pencil size={15} color="var(--pl-ink-muted)" />
        </button>
      )}
      {canAct && (
        <button
          type="button"
          onClick={() => onDelete(c.id)}
          aria-label="Delete message"
          title="Delete"
          className={actionClass}
        >
          <Trash2 size={15} color="var(--pl-ink-muted)" />
        </button>
      )}
    </div>
  )

  return (
    <motion.div
      ref={nodeRef}
      tabIndex={-1}
      inert={!present}
      layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: TWEEN_FAST }} transition={FEED_ROW_TRANSITION}
      className={flash ? cn("reply-flash", markdownStyles.jumpTarget) : undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: "relative",
        padding: "9px 10px 9px 10px",
        margin: "2px 0",
        borderRadius: 12,
        background: hovered || actionsFocused ? "var(--pl-paper-sunken)" : "transparent",
        transition: "background 140ms",
      }}
    >
      {/* Avatar marker — centred on the rail (main rail, or the thread sub-rail when nested) */}
      <div style={{
        position: "absolute",
        left: avatarLeft,
        top: 8,
        zIndex: 2,
      }}>
        <FriendAvatar
          friend={{
            id: c.authorId,
            firstName: c.authorName?.split(" ")[0],
            lastName: c.authorName?.split(" ")[1],
            profilePictureUrl: c.authorAvatarUrl
          }}
          size={avatarSize}
          style={{ boxShadow: "0 0 0 3px white" }}
        />
      </div>

      {/* Header row */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 7, marginBottom: 3 }}>
        <span className="max-w-full truncate" title={c.authorName} style={{ fontSize: 14, fontWeight: 700, letterSpacing: "-0.01em", color: "var(--pl-ink)" }}>
          {c.authorName}
        </span>
        {c.isOwn && (
          <span style={{
            background: "var(--pl-gray-150)", color: "var(--pl-ink-muted)",
            padding: "1px 6px", borderRadius: 5,
            fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase",
          }}>
            YOU
          </span>
        )}
        <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--pl-ink-muted)" }}>
          {formatTimeHHMM(c.createdAt)}
        </span>
        {c.isEdited && (
          <span style={{ fontSize: 12, color: "var(--pl-ink-muted)", fontStyle: "italic" }}>edited</span>
        )}

        {/* Reserve space on desktop so keyboard focus doesn't move the header. */}
        {!compactActions && actions}
      </div>

      {/* Quoted target — rendered above the body so the reply reads top-down like a thread.
          Hidden for a direct reply inside a thread (its position already conveys the target). */}
      {!isEditing && c.replyToType && quoteVisible && (
        <ReplyQuote comment={c} onJump={onQuoteJump} />
      )}

      {/* Body */}
      {isEditing ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {c.format === "markdown-v1" && (
            <CommentFormatting input={editRef} source={editContent} disabled={submitting} onChange={onEditContentChange} />
          )}
          <textarea
            ref={editRef}
            aria-label="Message source"
            value={editContent}
            onChange={(e) => onEditContentChange(e.target.value)}
            maxLength={COMMENT_MAX}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the edit box replaces the text the person chose to edit, and focus follows it
            autoFocus
            rows={2}
            onKeyDown={(e) => {
              if (e.defaultPrevented || e.nativeEvent.isComposing) return
              // Enter saves; Shift+Enter inserts a newline (project-wide convention).
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onEditSave(c.id) }
              if (e.key === "Escape") { e.stopPropagation(); onEditCancel() }
            }}
            className={cn(markdownStyles.editor, "field-box border border-line hover:border-line-strong transition-[border-color,background-color,box-shadow] duration-base ease-emphasized")}
            style={{
              width: "100%", borderRadius: 10,
              padding: "10px 12px", lineHeight: 1.55, fontFamily: "inherit",
              background: "var(--pl-paper)", color: "var(--pl-ink)", boxSizing: "border-box",
            }}
          />
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="min-h-11" onClick={() => onEditSave(c.id)} disabled={submitting} style={{
              background: "var(--pl-ink)", border: "none", borderRadius: 8, padding: "4px 10px",
              fontSize: 12, fontWeight: 700, color: "var(--pl-paper)", cursor: "pointer",
            }}>Save</button>
            <button type="button" className="min-h-11" onClick={onEditCancel} style={{
              background: "none", border: "none", padding: "4px 8px",
              fontSize: 12, fontWeight: 600, color: "var(--pl-ink-muted)", cursor: "pointer",
            }}>Cancel</button>
          </div>
        </div>
      ) : c.format === "markdown-v1" ? (
        <FormattedMessage source={c.content} />
      ) : (
        <p style={{
          fontSize: 14, lineHeight: 1.55, fontWeight: 500, color: "var(--pl-ink)",
          whiteSpace: "pre-wrap", letterSpacing: "-0.005em", margin: 0,
          overflowWrap: "anywhere", wordBreak: "break-word",
        }}>
          {c.content}
        </p>
      )}
      {compactActions && actions}
    </motion.div>
  )
}
