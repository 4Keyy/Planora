"use client"

import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react"
import { usePathname, useRouter } from "next/navigation"
import { LayoutGroup, useReducedMotion } from "framer-motion"
import { CloudOff, Search, X } from "lucide-react"
import { motion } from "@/components/ui/motion"
import { ModalPortal } from "@/components/ui/modal-portal"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { Kbd, OPEN_SHORTCUTS_EVENT, useIsApplePlatform } from "@/components/ui/shortcuts-overlay"
import { requestNewTask } from "@/lib/create-task-request"
import { useExitPresence } from "@/hooks/use-exit-presence"
import { useFocusTrap } from "@/hooks/use-focus-trap"
import { useFriendList } from "@/hooks/use-friends"
import { cornerRadius, dropMorph, measureAtRest, morphFrom, useOriginMorph } from "@/hooks/use-origin-morph"
import { useScrollLock } from "@/hooks/use-scroll-lock"
import { readTaskPage, taskPagesLimited } from "@/lib/task-pages"
import { DURATION_FAST, DURATION_UI, EASE_STANDARD, SPRING_LAYOUT, SPRING_STANDARD } from "@/lib/animations"
import { tokens } from "@/lib/design-tokens"
import type { OriginRect } from "@/lib/shared-origin"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/store/auth"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { realtime } from "@/lib/realtime/client"
import { createAudienceRefresh, mayChangeAudience, mergeTaskPages, pendingHides, visibilitySignal } from "@/lib/task-list-visibility"
import type { FriendDto } from "@/types/auth"
import { ensureCategories, peekCategories, useCategories } from "@/hooks/use-categories"
import type { Category } from "@/types/category"
import { isTodoOwner, type Todo } from "@/types/todo"
import { applyCategoryPatch } from "@/utils/todo-utils"
import { EmptyState, Footer, RollingHint, ScopeBar, ScopeChip, SkeletonRows, TabBar, ViewChips } from "./chrome"
import { PreviewPane } from "./preview"
import { listenForPalette, rectOf } from "./request"
import type { PendingSearch } from "./host"
import { readRecent, rememberRecent, type RecentEntry } from "./recent"
import { RowContent } from "./rows"
import { parseQuery, toPaletteTask, type SmartView } from "./search"
import {
  buildResults,
  countOpenByPerson,
  countViews,
  flatten,
  inScope,
  LIMIT_ONE,
  SECTION_TAB,
  type PaletteCategory,
  type PaletteItem,
  type PalettePerson,
  type Scope,
  type Tab,
} from "./sections"

/**
 * Command palette — ⌘K on a Mac, Ctrl+K everywhere else, or the search button in
 * the app bar, out of which it grows.
 *
 * One field that reaches everything the product holds: tasks (open and recently
 * done), categories, friends, the smart views ("Overdue", "Due today"), every
 * screen and the two global actions. What it is built around:
 *
 * - **Nothing typed is still an answer.** The empty palette shows where you were
 *   (Recent), what is next (Up next, by deadline) and a row of view chips that
 *   doubles as a status line — "Overdue 3" before a single key is pressed.
 * - **Typing ranks across kinds.** Fuzzy, accent-insensitive matching marks the
 *   letters it matched; the group holding the best match comes first, every tab
 *   says how many results it holds, and `#` `@` `>` limit the search to categories,
 *   people or shortcuts. The hint in the empty field rolls through exactly those.
 * - **Narrowing, not navigating.** Tab (or Enter) on a category, a person or a
 *   view narrows the search to it, shown as a chip in the field; Backspace in the
 *   empty field widens it again, and Escape steps back one level at a time.
 * - **Nothing is a dead end.** A query that matches nothing offers to become a
 *   task — the New task panel opens with the text already typed.
 * - **The highlighted row explains itself.** On a desktop the column beside the
 *   results shows the task — deadline, priority, people, steps — glowing in its
 *   category's colour, so the right one of three similar titles is picked first time.
 *
 * Accessibility follows the ARIA combobox-with-listbox pattern: the input keeps
 * focus and owns `aria-activedescendant`, so the arrows move the highlight while a
 * screen reader announces the row without focus ever leaving the field; groups are
 * labelled, the result count is announced politely, and every key is in the `?` map.
 */

export { OPEN_PALETTE_EVENT, requestPalette, type PaletteRequest } from "./request"

/** Opened from the keyboard: from just above, a touch smaller. */
const DROP = dropMorph(parseFloat(tokens.radius.xl), -12, 0.97)

/** The search button's corners: its own radius, or round ends when it cannot be read. */
function controlRadius(control: Element | null, origin: OriginRect): number {
  const declared = cornerRadius(control)
  return Number.isFinite(declared) ? declared : origin.height / 2
}

/**
 * Starts the palette's reads before it opens — when the pointer reaches the search button or
 * the keyboard focuses it — so the rows are drawn with the palette's first frame instead of
 * arriving in the middle of its entrance. An opening takes a read at most this old, which keeps
 * the rule that every opening shows freshly read tasks; a read nobody took is dropped.
 */
const PREPARED_MAX_AGE_MS = 3_000

type PreparedRead = {
  viewer: string
  session: AbortSignal
  at: number
  read: TaskRead
  release: () => void
  discard: () => void
}

let prepared: PreparedRead | null = null

export function preparePalette(): void {
  const state = useAuthStore.getState()
  const viewer = state.user?.userId
  if (!state.isAuthenticated || !viewer) return
  // Restoring focus to Search during the exit is not intent to open it again.
  if (document.querySelector("[data-command-palette]")) return
  if (prepared?.viewer === viewer && performance.now() - prepared.at < PREPARED_MAX_AGE_MS) return
  prepared?.discard()
  if (taskPagesLimited()) return
  const session = sessionSignal()
  const visibility = visibilitySignal()
  // The feed may announce a changed audience, or a reconnect after missed
  // events. Discard the speculative pages, leaving the next read to the user.
  const offFeed = realtime.on("TaskFeedChanged", discard)
  const offResync = realtime.onResync(discard)
  function release() {
    clearTimeout(timer)
    offFeed()
    offResync()
    session.removeEventListener("abort", discard)
    visibility.removeEventListener("abort", discard)
    if (prepared === entry) prepared = null
  }
  function discard() {
    release()
    entry.read.cancel()
  }
  const timer = setTimeout(discard, PREPARED_MAX_AGE_MS)
  ensureCategories()
  const entry: PreparedRead = { viewer, session, at: performance.now(), read: readSnapshot(), release, discard }
  prepared = entry
  session.addEventListener("abort", discard, { once: true })
  visibility.addEventListener("abort", discard, { once: true })
}

/** Keep invalidation listeners attached until the opening commits. */
function freshPrepared(viewer: string | null | undefined) {
  const entry = prepared
  if (!entry) return null
  if (entry.session.aborted || !viewer || entry.viewer !== viewer || performance.now() - entry.at >= PREPARED_MAX_AGE_MS) {
    entry.discard()
    return null
  }
  return entry
}

// ─── Data ───────────────────────────────────────────────────────────────────

/** The screens that mount New task; anywhere else the request waits for Tasks. */
const CREATE_ROUTES = new Set(["/dashboard", "/tasks"])

/** Rows PageUp and PageDown jump. */
const PAGE = 5

// Undefined is pending, null is a failed page. An empty array is a successful read.
interface Snapshot {
  checkingAccess?: boolean
  initialCatalog?: readonly Category[]
  hiding?: ReadonlySet<string>
  open?: Todo[] | null
  done?: Todo[] | null
}

interface TaskRead {
  snapshot: Snapshot
  cancel: () => void
  publish?: (snapshot: Snapshot, fromFeed?: boolean) => void
}

const TASK_ERRORS = {
  open: "Open tasks didn’t load. Completed tasks are still searchable.",
  completed: "Completed tasks didn’t load. Open tasks are still searchable.",
  both: "Your tasks didn’t load. Screens and shortcuts still work.",
}

/**
 * Settle the two task reads independently so the other list survives a failure.
 * Categories and friends update from their own caches. A retry in either cache
 * must never hold up the task results or the keyboard selection.
 *
 * `revealHidden`: the lists send a hidden task redacted ("Hidden task", nothing else)
 * so that a list never holds what its owner hid. The palette is the one place a hidden
 * task can be looked for by name (owner's ruling, 2026-10-07; ADR 0004), so it asks
 * for the real rows — and keeps every one of them blurred until it is pointed at.
 * A server without the flag ignores it and the rows simply stay redacted.
 */
function readSnapshot(previous?: Snapshot): TaskRead {
  const controller = new AbortController()
  const { signal } = controller
  const read: TaskRead = {
    snapshot: {
      initialCatalog: previous?.initialCatalog ?? peekCategories(),
      open: previous?.open ?? undefined, done: previous?.done ?? undefined,
      hiding: new Set([...(previous?.hiding ?? []), ...pendingHides()]),
    },
    cancel() {
      read.publish = undefined
      controller.abort()
    },
  }
  async function load(page: "open" | "done") {
    const isCompleted = page === "done"
    let rows: Todo[] | null
    try {
      const { data } = await readTaskPage({
        params: { pageNumber: 1, pageSize: isCompleted ? 30 : 100, isCompleted, revealHidden: true },
        signal, suppressErrorLog: true,
      })
      rows = data?.items ?? []
    } catch {
      rows = null
    }
    if (signal.aborted) return
    read.snapshot = { ...read.snapshot, [page]: rows }
    read.publish?.(read.snapshot)
  }
  if (!read.snapshot.open) void load("open")
  if (!read.snapshot.done) void load("done")
  return read
}

function categoryField(embedded: string | null | undefined, previous: string | null | undefined, current: string | null | undefined) {
  return embedded != null && embedded !== previous ? embedded : current ?? null
}

function mergeTasks({ open, done, hiding }: Snapshot): Todo[] {
  const pages = mergeTaskPages(open ?? [], done ?? [], hiding ?? new Set())
  return pages.open.concat(pages.done)
}

function personName(friend: FriendDto): string {
  return [friend.firstName, friend.lastName].filter(Boolean).join(" ").trim() || friend.email || ""
}

/** What Enter does to the highlighted row, in the footer's one word. */
type FooterVerb = "open" | "go" | "narrow" | "create" | "capture" | "show"

/** The highlighted row, and the key of the row the user reached for, if they did. */
interface Highlighted {
  index: number
  reached: string | null
}

const TOP: Highlighted = { index: 0, reached: null }

// A gesture on a visible copy is not a request to reveal a later hidden copy.
const selectionKey = (item: PaletteItem) => item.task?.hidden ? `hidden:${item.key}` : item.key

// ─── A row ──────────────────────────────────────────────────────────────────

interface OptionProps {
  item: PaletteItem
  openNotice?: string
  index: number
  id: string
  active: boolean
  /** A hidden task's row was reached for, so it shows itself. */
  revealed: boolean
  now: Date
  names: Map<string, string>
  hideCategory: boolean
  onPoint: (index: number, key: string) => void
  onRun: (item: PaletteItem, options?: { newTab?: boolean }) => void
}

/** Clicking a row must not take focus out of the field. */
const keepFocus = (event: ReactMouseEvent) => event.preventDefault()

/**
 * One result. The highlight is a single drop shared between rows (`layoutId`), so
 * moving the selection slides it rather than switching it — the same liquid the
 * app bar's tabs are made of. On a task it glows in the task's category colour,
 * the way a task card does under the pointer. Rows follow the pointer on
 * `pointermove`, not `pointerenter`: a list scrolled by the keyboard slides rows
 * under a resting pointer, and those must not steal the highlight.
 *
 * A hidden task's row is blurred until it is reached for. The first row of a fresh
 * list is highlighted without anyone choosing it, so pointing at that row has to
 * count too: the move reveals it even though the highlight is already there.
 */
const Option = memo(function Option({ item, index, id, active, revealed, now, names, hideCategory, onPoint, onRun, openNotice }: OptionProps) {
  const reduce = useReducedMotion() ?? false
  const veiled = Boolean(item.task?.hidden)
  // A veiled row does not glow in its category's colour either: the colour is the task's.
  const color = item.task && !item.task.completed && (!veiled || revealed) ? item.task.categoryColor : null
  const glow = color ? ({ "--row-glow": `color-mix(in srgb, ${color} 34%, transparent)` } as CSSProperties) : undefined
  const opensElsewhere = item.action.type === "open-task" || item.action.type === "navigate"

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- the combobox pattern: focus stays in the search field, which takes the keys and points at this row with aria-activedescendant
    <div
      id={id}
      role="option"
      aria-selected={active}
      data-index={index}
      onPointerMove={() => {
        if (!revealed) onPoint(index, selectionKey(item))
      }}
      onMouseDown={keepFocus}
      onClick={(event) => onRun(item, { newTab: event.metaKey || event.ctrlKey })}
      onAuxClick={(event) => {
        if (event.button !== 1 || !opensElsewhere) return
        event.preventDefault()
        onRun(item, { newTab: true })
      }}
      className="relative flex min-h-12 scroll-mt-10 cursor-pointer select-none items-center gap-3 rounded-md px-3 py-2"
    >
      <RowContent
        item={item}
        openNotice={openNotice}
        active={active}
        revealed={revealed}
        now={now}
        names={names}
        hideCategory={hideCategory}
        highlight={active ? (
          <motion.span
            layoutId="palette-active"
            aria-hidden="true"
            style={glow}
            transition={reduce ? { duration: 0 } : SPRING_STANDARD}
            className="absolute inset-0 rounded-md bg-ink/5 shadow-[0_8px_20px_-10px_var(--row-glow,transparent)]"
          />
        ) : null}
      />
    </div>
  )
})

// ─── The palette ────────────────────────────────────────────────────────────

type HostProps = { pending?: RefObject<PendingSearch | null> }

export function CommandPalette({ pending }: HostProps) {
  const epoch = useAuthStore(() => sessionEpoch())
  const viewer = useAuthStore(s => s.isAuthenticated ? s.user?.userId : undefined)
  // An open palette can contain unredacted search results. Retire the entire
  // instance before the next account can render, even on a same-user login.
  return <SessionPalette key={`${epoch}:${viewer ?? ""}`} pending={pending} />
}

function SessionPalette({ pending }: HostProps) {
  const router = useRouter()
  const pathname = usePathname()
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const viewerId = useAuthStore((s) => s.user?.userId ?? null)
  const reduce = useReducedMotion() ?? false

  /*
   * Resolved after mount, never during render, and shared with the `?` map so the
   * two cannot print different spellings of the same key. A render-time read of
   * `navigator.platform` once made the server print "Ctrl" and a Mac print "⌘",
   * and React threw away the whole server pass over the mismatch on every page.
   */
  const isApple = useIsApplePlatform()

  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const listboxId = `palette-${uid}-results`
  // A destination can occur in both Recent and Go to. Each option needs its own DOM id.
  const optionId = (index: number) => `cmd-${uid}-${index}`

  const [open, setOpen] = useState(false)
  const [handoff, setHandoff] = useState(false)
  const [query, setQuery] = useState("")
  const [tab, setTab] = useState<Tab>("all")
  const [selectedScope, setScope] = useState<Scope | null>(null)
  /*
   * The highlighted row, and the row the user reached for — by pointing at it or by moving
   * to it with the keys. A hidden task stays blurred until it is reached for, and creating
   * from incomplete results requires a choice. Every reset (a new query, tab
   * or scope) also veils again whatever was revealed: a reveal answers one gesture.
   */
  const [highlight, setHighlight] = useState<Highlighted>(TOP)
  const active = highlight.index
  const [recent, setRecent] = useState<RecentEntry[]>([])
  const [now, setNow] = useState(() => new Date())
  const [snapshot, setSnapshot] = useState<Snapshot>({})
  const [deleted, setDeleted] = useState<ReadonlySet<string> | null>(null)
  const [retry, setRetry] = useState<Snapshot | undefined>()
  const [pressed, setPressed] = useState<readonly string[]>([])

  const inputRef = useRef<HTMLInputElement>(null)
  const caret = useRef<[number, number] | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const originRef = useRef<OriginRect | null>(null)
  const originElement = useRef<HTMLElement | null>(null)
  const pendingRead = useRef<PreparedRead | null>(null)
  const activeRead = useRef<TaskRead | null>(null)
  const changedTasks = useRef(new Set<string>())
  const [audienceRefresh] = useState(createAudienceRefresh)
  const openRef = useRef(open)
  openRef.current = open
  const keyboardMove = useRef(false)
  const listScrolled = useRef(false)
  const pressTimer = useRef<number | undefined>(undefined)

  const trapRef = useFocusTrap<HTMLDivElement>(open, undefined, '[role="combobox"]')
  const { mounted, finishExit, presenceProps } = useExitPresence(open, DURATION_UI * 1000)
  // Keep the page and its scroll-sensitive search button still until the fold
  // lands. Focus can return immediately, even when the exit is interrupted.
  useScrollLock(mounted)

  // ── open / close ──────────────────────────────────────────────────────────

  /**
   * Every opening starts clean: a palette that remembers the last query makes the
   * user delete their previous search before they can start the next one. The
   * task read must be fresh too: its hidden preference may have changed elsewhere.
   */
  const show = useCallback((origin: OriginRect | null, from: HTMLElement | null = null, field?: HTMLInputElement) => {
    // Ctrl+K during a fold reverses the same surface. Once detached, a
    // keyboard opening starts a fresh drop with no button to return to.
    if (origin || !panelRef.current) {
      originRef.current = origin
      originElement.current = from
    }
    const ready = freshPrepared(viewerId)
    pendingRead.current = ready
    changedTasks.current.clear()
    setDeleted(null)
    setRetry(undefined)
    setHandoff(!!field)
    caret.current = field ? [field.selectionStart ?? 0, field.selectionEnd ?? 0] : null
    setQuery(field?.value ?? "")
    setTab("all")
    setScope(null)
    setHighlight(TOP)
    setNow(new Date())
    setRecent(readRecent(viewerId))
    setSnapshot(ready?.read.snapshot ?? {})
    setOpen(true)
  }, [viewerId])

  const close = useCallback(() => setOpen(false), [])

  useLayoutEffect(() => {
    if (!isAuthenticated) {
      setOpen(false)
      return
    }
    if (pending?.current) {
      const { origin, from, field } = pending.current
      pending.current = null
      show(origin ?? null, from, field)
    }
    return listenForPalette((request, toggle) => {
      if (!openRef.current) show(request.origin ?? null, request.from ?? null)
      else if (toggle) setOpen(false)
    }, preparePalette)
  }, [isAuthenticated, show, pending])

  // ── data ──────────────────────────────────────────────────────────────────

  // A transition: the rows that arrive while the palette is still opening render between the
  // entrance's frames instead of holding one of them.
  useLayoutEffect(() => {
    if (!open) return
    // A feed event or reconnect can arrive after show() but before React commits.
    // Replace any invalidated preview before paint, then listen on the active read.
    const preview = pendingRead.current
    pendingRead.current = null
    const handedOff = preview && preview === freshPrepared(viewerId) ? preview.read : null
    if (handedOff) preview?.release()
    else if (preview) setSnapshot({})
    const read = handedOff ?? readSnapshot(retry)
    activeRead.current = read
    const reload = () => {
      audienceRefresh.cancel()
      read.cancel()
      changedTasks.current.clear()
      setSnapshot({})
      setRetry({})
    }
    read.publish = (fresh, fromFeed) => {
      // An update can also be an unshare. Never display an affected foreign
      // row from a request that predates the signal, even if it arrives late.
      const changed = changedTasks.current
      if (changed.size) {
        const keep = (task: Todo) => !task?.id || !changed.has(task.id.toLowerCase()) || isTodoOwner(task, viewerId)
        const open = fresh.open?.filter(keep) ?? fresh.open
        const done = fresh.done?.filter(keep) ?? fresh.done
        if (open?.length !== fresh.open?.length || done?.length !== fresh.done?.length) {
          setSnapshot({ ...fresh, open, done, checkingAccess: true })
          // One read pair for a burst of audience changes, e.g. losing a friendship.
          audienceRefresh.schedule(reload)
          return
        }
        // Once both reads have settled no late row can match an unrelated signal.
        if (open !== undefined && done !== undefined) changed.clear()
      }
      if (!fromFeed) startTransition(() => setSnapshot(fresh))
    }
    // A prepared page may have settled between the opening event and this effect.
    if (handedOff || retry) read.publish(read.snapshot)
    // Missed feed events may have revoked access. Retire both pages immediately,
    // including late responses, while preserving the query and the reached key.
    const unsubscribe = realtime.onResync(reload)
    return () => {
      audienceRefresh.cancel()
      activeRead.current = null
      unsubscribe()
      read.cancel()
    }
  }, [open, viewerId, retry, audienceRefresh])

  const { friends, friendStatus, retryFriends } = useFriendList(mounted)
  const { categories: catalog, status: categoryStatus, reload: retryCategories } = useCategories(open)

  // A refresh can rename the category or change the casing of its ID.
  // Match the same viewer catalog used to resolve each task's category.
  // Keep the filter through a missing row instead of widening the search.
  const scope = useMemo<Scope | null>(() => {
    if (selectedScope?.kind !== "category") return selectedScope
    const id = selectedScope.id.toLowerCase()
    const category = catalog.find(c => c.id.toLowerCase() === id)
    if (!category) return selectedScope
    return {
      kind: "category",
      id: category.id,
      label: category.name,
      color: category.color ?? null,
      icon: category.icon ?? null,
    }
  }, [selectedScope, catalog])

  // Keep deletions separate from the pages. A late transition or a retry
  // can still contain the old row and must not make it selectable again.
  useLayoutEffect(() => {
    if (!open) return
    return realtime.on("TaskFeedChanged", ({ action, taskId }) => {
      if (typeof taskId !== "string" || !taskId) return
      const id = taskId.toLowerCase()
      if (action === "task.deleted") {
        setDeleted(previous => previous?.has(id) ? previous : new Set(previous).add(id))
      } else if (mayChangeAudience(action)) {
        const read = activeRead.current
        if (changedTasks.current.has(id)) return
        changedTasks.current.add(id)
        read?.publish?.(read.snapshot, true)
      }
    })
  }, [open])

  const todos = useMemo(() => {
    const rows = mergeTasks(snapshot)
    return deleted ? rows.filter(todo => !deleted.has(todo.id.toLowerCase())) : rows
  }, [snapshot, deleted])
  /** Display names by user id: friends, plus the API's own author names. */
  const names = useMemo(() => {
    const map = new Map<string, string>()
    for (const friend of friends) {
      const name = personName(friend)
      if (name) map.set(friend.id.toLowerCase(), name)
    }
    for (const todo of todos) {
      const owner = todo.userId?.toLowerCase()
      if (owner && todo.authorName && !map.has(owner)) map.set(owner, todo.authorName)
    }
    return map
  }, [friends, todos])

  const tasks = useMemo(() => {
    // A prepared page can outlive a viewer's edit. Reconcile only the fields
    // that changed during this read. Other task labels may be fresher than the cache.
    const byId = new Map(catalog.map((c) => [c.id.toLowerCase(), c]))
    const before = snapshot.initialCatalog
    const previous = before && before !== catalog && categoryStatus === "ready"
      ? new Map(before.map(c => [c.id.toLowerCase(), c]))
      : undefined
    return todos.map((todo) => {
      const id = todo.categoryId?.toLowerCase()
      if (!id) return toPaletteTask(todo, viewerId, names)
      const category = byId.get(id)
      const old = previous?.get(id)
      if (!category) return toPaletteTask(old ? applyCategoryPatch(todo, null) : todo, viewerId, names)
      return toPaletteTask({
        ...todo,
        // Use the viewer's catalog spelling for counts and scope matching.
        categoryId: category.id,
        categoryName: categoryField(todo.categoryName, old?.name, category.name),
        categoryColor: categoryField(todo.categoryColor, old?.color, category.color),
        categoryIcon: categoryField(todo.categoryIcon, old?.icon, category.icon),
      }, viewerId, names)
    })
  }, [todos, catalog, categoryStatus, snapshot.initialCatalog, viewerId, names])

  const categories = useMemo<PaletteCategory[]>(() => {
    const openIn = new Map<string, number>()
    for (const task of tasks) {
      if (!task.completed && task.categoryId) openIn.set(task.categoryId, (openIn.get(task.categoryId) ?? 0) + 1)
    }
    return catalog.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description?.trim() || null,
      color: c.color ?? null,
      icon: c.icon ?? null,
      open: openIn.get(c.id) ?? 0,
    }))
  }, [catalog, tasks])

  const people = useMemo<PalettePerson[]>(() => {
    const list: PalettePerson[] = []
    if (!friends.length) return list
    const shared = countOpenByPerson(tasks)
    for (const friend of friends) {
      const name = personName(friend)
      if (!name) continue
      list.push({
        id: friend.id,
        name,
        email: friend.email || null,
        avatar: friend.profilePictureUrl ?? null,
        shared: shared.get(friend.id.toLowerCase()) ?? 0,
      })
    }
    // The people you actually share work with first.
    return list.sort((a, b) => b.shared - a.shared || a.name.localeCompare(b.name))
  }, [friends, tasks])

  // ── results ───────────────────────────────────────────────────────────────

  const parsed = useMemo(() => parseQuery(query), [query])
  const shownTab: Tab = parsed.narrow ?? tab
  const views = useMemo(() => countViews(tasks, now), [tasks, now])
  const { sections, counts } = useMemo(
    () => buildResults({ query: parsed, tab, scope, tasks, categories, people, views, recent, now }),
    [parsed, tab, scope, tasks, categories, people, views, recent, now],
  )
  const items = useMemo(() => flatten(sections), [sections])
  const scopeCounts = useMemo(() => {
    let openCount = 0
    let doneCount = 0
    if (scope) {
      for (const task of tasks) {
        if (!inScope(task, scope, now)) continue
        if (task.completed) doneCount += 1
        else openCount += 1
      }
    }
    return { open: openCount, done: doneCount }
  }, [scope, tasks, now])

  // A late list can insert rows above an explicit choice or push it past the result limit.
  // Keep the chosen destination. If it vanished, wait for a new gesture before accepting Enter.
  const current = highlight.reached !== null && (!items[active] || selectionKey(items[active]) !== highlight.reached)
    ? items.findIndex(item => selectionKey(item) === highlight.reached)
    : active
  const loading = snapshot.checkingAccess || snapshot.open === undefined || snapshot.done === undefined
  const missingTasks = loading ? null : snapshot.open === null
    ? snapshot.done === null ? "both" : "open"
    : snapshot.done === null ? "completed" : null
  const openNotice = snapshot.open === undefined ? "Loading open tasks…"
    : snapshot.open === null ? "Open tasks unavailable" : undefined
  const searching = parsed.tokens.length > 0
  const home = !scope && !searching && !parsed.narrow && tab === "all"
  const found = items.filter((item) => item.kind !== "create").length
  const incomplete = missingTasks && (scope !== null || shownTab === "all" || shownTab === "tasks")
  const noMatchesYet = searching && shownTab === "all" && !scope && found === 0
  const pendingList = (shownTab === "categories" || noMatchesYet) && categoryStatus !== "ready"
    ? { label: "categories", status: categoryStatus, retry: retryCategories }
    : (shownTab === "people" || noMatchesYet) && friendStatus !== "ready"
      ? { label: "friends", status: friendStatus, retry: retryFriends }
      : null
  const candidate = items[current]
  // An early Enter is a search, not consent to turn a provisional miss into a task.
  // Leave the row available for a click or deliberate keyboard selection.
  const provisional = candidate?.kind === "create"
    && (loading || !!missingTasks || !!pendingList)
    && highlight.reached !== candidate.key
  const activeItem = provisional ? null : candidate ?? null
  // Reached for, and still the row the highlight is on.
  const revealed = activeItem !== null && highlight.reached === selectionKey(activeItem)

  // ── keys ──────────────────────────────────────────────────────────────────

  const press = useCallback((...keys: string[]) => {
    setPressed(keys)
    window.clearTimeout(pressTimer.current)
    pressTimer.current = window.setTimeout(() => setPressed([]), 150)
  }, [])
  useEffect(() => () => window.clearTimeout(pressTimer.current), [])

  const move = useCallback((index: number, key: string | undefined) => {
    keyboardMove.current = true
    setHighlight({ index, reached: key ?? null })
  }, [])

  const point = useCallback((index: number, key: string) => {
    keyboardMove.current = false
    setHighlight({ index, reached: key })
  }, [])

  const narrowTo = useCallback((next: Scope | null) => {
    setScope(next)
    setQuery("")
    setHighlight(TOP)
    inputRef.current?.focus()
  }, [])

  const run = useCallback((item: PaletteItem, { newTab = false }: { newTab?: boolean } = {}) => {
    const action = item.action
    if (action.type === "open-task" || action.type === "navigate") {
      const href = action.type === "open-task" ? `/branch/${action.taskId}` : action.href
      rememberRecent(viewerId, action.type === "open-task" ? { kind: "task", id: action.taskId } : { kind: "screen", id: action.screen })
      if (newTab) {
        // The palette stays open, so several tasks can be sent to tabs in a row.
        window.open(href, "_blank", "noopener,noreferrer")
        return
      }
      setOpen(false)
      router.push(href)
      return
    }
    if (action.type === "scope") {
      const next = action.scope
      if (next.kind === "category" || next.kind === "person") rememberRecent(viewerId, { kind: next.kind, id: next.id })
      narrowTo(next)
      return
    }
    setOpen(false)
    if (action.type === "capture") {
      // On a screen with New task it opens in place, a frame after the palette has
      // handed focus back; anywhere else the request waits for Tasks to mount it.
      if (CREATE_ROUTES.has(pathname ?? "")) {
        window.requestAnimationFrame(() => requestNewTask({ title: action.title }))
      } else {
        requestNewTask({ title: action.title })
        router.push("/tasks")
      }
      return
    }
    window.requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(OPEN_SHORTCUTS_EVENT)))
  }, [viewerId, router, pathname, narrowTo])

  const selectTab = useCallback((next: Tab) => {
    setTab(next)
    // An operator would overrule the tab that was just chosen; the tab decides now.
    setQuery((value) => {
      const current = parseQuery(value)
      return current.narrow ? current.text : value
    })
    setHighlight(TOP)
    inputRef.current?.focus()
  }, [])

  const pickView = useCallback((view: SmartView) => {
    narrowTo({ kind: "view", id: view.id, label: view.label })
  }, [narrowTo])

  /**
   * Escape peels one layer at a time: the query, then the scope, then the palette.
   * Claimed in the capture phase so nothing behind the palette — a dialog it was
   * opened over, the list's own keys — sees the key; a dialog opened on top of the
   * palette (the shortcut map) keeps its own Escape.
   */
  const stepBack = useRef<() => void>(() => undefined)
  stepBack.current = () => {
    if (query) {
      setQuery("")
      setHighlight(TOP)
    } else if (scope) {
      setScope(null)
      setHighlight(TOP)
    } else {
      setOpen(false)
    }
  }

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return
      const owner = event.target instanceof Element ? event.target.closest("[role='dialog']") : null
      if (owner && owner !== panelRef.current) return
      event.preventDefault()
      event.stopPropagation()
      press("esc")
      stepBack.current()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [open, press])

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    const count = items.length
    const moveTo = (index: number) => move(index, selectionKey(items[index]))
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault()
        press("down")
        if (count) moveTo((current + 1) % count)
        return
      case "ArrowUp":
        event.preventDefault()
        press("up")
        if (count) moveTo(current <= 0 ? count - 1 : current - 1)
        return
      case "PageDown":
        event.preventDefault()
        if (count) moveTo(Math.min(count - 1, current + PAGE))
        return
      case "PageUp":
        event.preventDefault()
        if (count) moveTo(Math.max(0, current - PAGE))
        return
      case "Enter": {
        event.preventDefault()
        const newTab = event.metaKey || event.ctrlKey
        if (newTab) press("mod", "enter")
        else press("enter")
        if (activeItem) run(activeItem, { newTab })
        return
      }
      case "Tab":
        // Tab narrows into the highlighted category, person or view; on any other
        // row it is ordinary Tab, and the focus trap keeps it inside the palette.
        if (event.shiftKey || !activeItem || activeItem.action.type !== "scope") return
        event.preventDefault()
        press("tab")
        run(activeItem)
        return
      case "Backspace":
        if (query !== "" || !scope) return
        event.preventDefault()
        setScope(null)
        setHighlight(TOP)
        return
    }
  }

  /**
   * Keys pressed inside the palette stay inside it. The list behind it answers to
   * bare letters (`x`, `e`, Delete) whenever focus is not in a text field — which
   * it is not while a tab or a chip here has focus.
   */
  const isolateKeys = (event: ReactKeyboardEvent) => {
    if (event.key === "Tab") return
    event.stopPropagation()
    event.nativeEvent.stopImmediatePropagation()
  }

  // An interrupted fold reuses the scroll container, even if the new
  // search has the same empty query. Avoid forcing layout for every letter.
  useLayoutEffect(() => {
    if (!open) return
    keyboardMove.current = false
    if (!listScrolled.current) return
    listScrolled.current = false
    if (listRef.current) listRef.current.scrollTop = 0
  }, [open, query, tab, selectedScope])

  // Keep the highlighted row in view when the keys walk past the edge.
  useEffect(() => {
    if (!keyboardMove.current) return
    // A new query can arrive before the browser delivers the scroll event.
    listScrolled.current = true
    listRef.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView?.({ block: "nearest" })
  }, [current])

  // ── entrance and exit ─────────────────────────────────────────────────────

  /**
   * Opened from the search button, the palette is that button, grown. The surface starts as the
   * button itself — its rectangle and its round ends — and opens into the panel on the task
   * editor's critically damped spring; the content keeps its natural size, is uncovered by the
   * growing surface and fades in once there is room for it. Closing runs the same path back into
   * the button where it is now (measured again: the bar may have condensed meanwhile): the content
   * fades first, the surface folds into the button and is gone as it lands. It used to scale the
   * whole panel uniformly with a floor of 0.55, so a palette closing into a 98×44 button ended as a
   * 445×333 box centred on it — mostly above the screen, under the bar — and read as flying away.
   *
   * The geometry is `useOriginMorph`'s, shared with the category sheets. Opened from the keyboard
   * it drops in from just above instead.
   */
  // A slow chunk can arrive after the search field is already on screen.
  // Keep it at rest on handoff. Detach resets the next entrance to zero.
  const { close: fold, morph, play, stop, reset, surfaceStyle, contentStyle } = useOriginMorph(DROP, !!pending)
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const attachPanel = useCallback((node: HTMLDivElement | null) => {
    trapRef(node)
    panelRef.current = node
    // The fallback can remove the panel while animation frames are suspended.
    // Reset only after detach so a live, interrupted fold can still reverse.
    if (!node) {
      if (openRef.current) stop()
      else {
        reset()
        originRef.current = null
        originElement.current = null
      }
    }
    setPanel(node)
  }, [reset, stop, trapRef])

  // The trap has saved the return target by now. Don't leave the first keystroke
  // on Search while a cold render delays the trap's animation frame.
  useEffect(() => {
    if (!open || !panel) return
    inputRef.current?.focus({ preventScroll: true })
    if (caret.current) inputRef.current?.setSelectionRange(...caret.current)
    caret.current = null
  }, [open, panel])

  const wasOpen = useRef(false)
  const animationRun = useRef(0)

  useLayoutEffect(() => {
    if (!panel) return
    const measureOrigin = (origin?: OriginRect) => {
      const control = originElement.current?.isConnected ? originElement.current : null
      const source = origin ?? rectOf(control) ?? morph.get().origin
      originRef.current = source
      if (!source) return
      const { rect, radius } = measureAtRest(panel)
      if (!rect) return morph.set(DROP)
      const next = morphFrom(source, rect, controlRadius(control, source), radius)
      // Results can change the panel's height between two paints. Anchor its
      // top edge during the spring so a shorter list cannot lift it offscreen.
      if (open) next.y = source.top - rect.top
      morph.set(next)
    }
    if (!open) {
      if (!wasOpen.current) return
      wasOpen.current = false
      stop()
      panel.style.transformOrigin = ""
      const exitRun = ++animationRun.current
      if (!reduce) measureOrigin()
      const grow = morph.get().grow && !reduce
      const duration = grow ? DURATION_UI : DURATION_FAST
      const finish = () => {
        if (animationRun.current === exitRun && !wasOpen.current) finishExit()
      }
      fold(panel, duration, finish)
      if (!grow) return

      // The native keyframes contain the old viewport's offsets and scale.
      // Continue from the visible progress and keep the original deadline.
      const deadline = performance.now() + duration * 1000
      const onResize = () => {
        if (!panel.isConnected || wasOpen.current || animationRun.current !== exitRun) return
        stop()
        measureOrigin()
        fold(panel, Math.max(0, deadline - performance.now()) / 1000, finish)
      }
      window.addEventListener("resize", onResize)
      return () => window.removeEventListener("resize", onResize)
    }
    if (wasOpen.current) return
    wasOpen.current = true
    const entranceRun = ++animationRun.current
    stop()
    const origin = originRef.current
    // A keyboard drop scales the content with the panel. Give it a stable raster
    // layer before the first frame. The button morph already counter-scales its content.
    panel.style.willChange = origin || reduce ? "" : "transform, opacity"
    // Both drops use the panel's rounded-xl token. Only a button morph
    // needs to clear the transform and synchronously measure the layout.
    let release: (() => void) | undefined
    if (reduce) morph.set(dropMorph(DROP.restRadius, 0, 1))
    else if (!origin) morph.set(DROP)
    else {
      panel.style.transformOrigin = "top"
      measureOrigin(origin)
      const onResize = () => measureOrigin()
      window.addEventListener("resize", onResize)
      const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(([entry]) => {
        const height = entry?.borderBoxSize?.[0]?.blockSize
        const current = morph.get()
        if (!height || !current.origin) return
        const sy = current.origin.height / height
        if (sy !== current.sy) morph.set({ ...current, sy })
      })
      observer?.observe(panel, { box: "border-box" })
      release = () => {
        observer?.disconnect()
        window.removeEventListener("resize", onResize)
      }
    }
    void play(1, reduce ? { duration: DURATION_FAST, ease: EASE_STANDARD } : {
      ...SPRING_LAYOUT, restDelta: 0.0005, restSpeed: 0.005,
    }).then(() => {
      release?.()
      // Retire the temporary keyboard layer at rest. A late completion must
      // leave the layer of a newer run (including an interrupted exit) alone.
      if (animationRun.current === entranceRun && wasOpen.current) panel.style.willChange = ""
    })
    return release
  }, [panel, open, reduce, finishExit, morph, play, fold, stop])

  useLayoutEffect(() => () => {
    ++animationRun.current
    stop()
  }, [stop])

  if (!isAuthenticated) return null

  // ── render ────────────────────────────────────────────────────────────────

  let empty: { title: string; hint: string } | null = null
  if (!loading && !incomplete && !pendingList && found === 0) {
    if (searching) {
      const canCreate = !parsed.narrow && (scope !== null || tab === "all" || tab === "tasks")
      empty = {
        title: `Nothing matches “${parsed.text}”`,
        hint: canCreate
          ? "Press ↵ to make it a task, or try # @ > to look elsewhere."
          : "Try another word, or another tab.",
      }
    } else if (scope) {
      empty = { title: `Nothing in ${scope.label} yet`, hint: "Backspace widens the search back out." }
    } else if (shownTab === "people") {
      empty = { title: "No friends yet", hint: "Add friends on your profile, and the tasks you share show up here." }
    } else if (shownTab === "categories") {
      empty = { title: "No categories yet", hint: "Make one on the Categories screen to group your tasks." }
    } else if (shownTab === "tasks") {
      empty = { title: "No tasks yet", hint: "Choose New task to create the first one." }
    }
  }

  const resultCount = `${found} ${found === 1 ? "result" : "results"}`
  let status = searching ? (found ? resultCount : "No results") : ""
  if (loading) status = "Loading tasks"
  else if (pendingList) status = pendingList.status === "loading"
    ? `Loading ${pendingList.label}`
    : `Couldn’t load ${pendingList.label}`
  else if (incomplete) status = searching && found ? `${resultCount}. Search incomplete` : "Search incomplete"

  const verb: FooterVerb | null = activeItem ? footerVerb(activeItem) : null
  const escape = query ? "clear" : scope ? "back" : "close"

  let index = -1

  return (
    <ModalPortal>
      {mounted ? (
        <div
          className={cn(
            "fixed inset-0 z-modal flex items-start justify-center px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-4 sm:pt-[12vh]",
            !open && "pointer-events-none",
          )}
        >
          <div
            data-state={handoff && open ? undefined : presenceProps["data-state"]}
            onClick={close}
            aria-hidden="true"
            className="backdrop-surface absolute inset-0 bg-ink/40 backdrop-blur-[3.6px]"
          />

          {/* Two clipped fills keep the 1px edge without rasterizing a changing elliptical stroke. */}
          <motion.div
            ref={attachPanel}
            data-command-palette=""
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            tabIndex={-1}
            style={surfaceStyle}
            onKeyDown={isolateKeys}
            className="relative flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-transparent bg-line shadow-xl outline-none before:pointer-events-none before:absolute before:inset-0 before:bg-paper forced-colors:border-[CanvasText]"
          >
            {/* The content at its own size, uncovered by the surface as it grows. */}
            <motion.div style={contentStyle} className="relative flex min-h-0 flex-1 flex-col">
            <LayoutGroup id="palette">
              {/* The question */}
              <div className="flex h-14 flex-shrink-0 items-center gap-3 border-b border-line px-4">
                <Search className="h-5 w-5 flex-shrink-0 text-ink-subtle" aria-hidden="true" />
                {scope ? <ScopeChip scope={scope} onRemove={() => narrowTo(null)} /> : null}
                <div className="relative flex min-w-0 flex-1 items-center">
                  <input
                    ref={inputRef}
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value)
                      setHighlight(TOP)
                    }}
                    onKeyDown={onInputKeyDown}
                    placeholder={scope ? `Search in ${scope.label}` : "Search tasks, categories, people and shortcuts"}
                    aria-label={scope ? `Search in ${scope.label}` : "Search tasks and shortcuts"}
                    role="combobox"
                    aria-expanded="true"
                    aria-controls={listboxId}
                    aria-autocomplete="list"
                    aria-activedescendant={activeItem ? optionId(current) : undefined}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    enterKeyHint="go"
                    className="field-naked h-12 w-full min-w-0 bg-transparent text-body font-medium tracking-tight text-ink placeholder:text-transparent sm:text-title-sm"
                  />
                  {query === "" ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center overflow-hidden text-body font-medium tracking-tight text-ink-subtle sm:text-title-sm"
                    >
                      <RollingHint scopeLabel={scope?.label} />
                    </span>
                  ) : null}
                </div>
                {query ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={keepFocus}
                    onClick={() => {
                      setQuery("")
                      setHighlight(TOP)
                      inputRef.current?.focus()
                    }}
                    aria-label="Clear search"
                    className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors duration-fast hover:bg-ink/5 hover:text-ink"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <span aria-hidden="true" className="hidden flex-shrink-0 sm:inline-flex">
                    <Kbd>Esc</Kbd>
                  </span>
                )}
              </div>

              {/* Where to look */}
              <div className="flex h-11 flex-shrink-0 items-center border-b border-line px-2 sm:px-3">
                {scope ? (
                  <ScopeBar scope={scope} open={scopeCounts.open} done={scopeCounts.done} openNotice={openNotice} onBack={() => narrowTo(null)} />
                ) : (
                  <TabBar tab={shownTab} counts={counts && {
                    tasks: loading || missingTasks ? undefined : counts.tasks,
                    categories: categoryStatus === "ready" ? counts.categories : undefined,
                    people: friendStatus === "ready" ? counts.people : undefined,
                    shortcuts: counts.shortcuts,
                  }} onSelect={selectTab} />
                )}
              </div>

              <div className="flex min-h-0 flex-1">
                <motion.div
                  ref={listRef}
                  layoutScroll
                  onScroll={() => { listScrolled.current = true }}
                  className="max-h-[min(27rem,62dvh)] min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-2 md:h-[min(27rem,58vh)] md:max-h-none"
                >
                  {missingTasks ? (
                    <div className="mx-1 mt-3 flex items-center gap-3 rounded-md bg-paper-sunken px-3 py-2.5 text-caption font-medium text-ink-muted">
                      <CloudOff className="h-4 w-4 flex-shrink-0 text-ink-subtle" aria-hidden="true" />
                      <span className="min-w-0 flex-1">{TASK_ERRORS[missingTasks]}</span>
                      <button
                        type="button"
                        onMouseDown={keepFocus}
                        onClick={() => setRetry(snapshot)}
                        className="flex-shrink-0 font-semibold text-ink underline underline-offset-2 transition-colors duration-fast hover:text-ink-muted"
                      >
                        Try again
                      </button>
                    </div>
                  ) : null}

                  {pendingList && !loading && (
                    <div className="mx-1 mt-3 flex items-center justify-between gap-2 rounded-md bg-paper-sunken px-3 py-2.5 text-caption font-medium text-ink-muted">
                      <span aria-hidden="true">{status}</span>
                      {pendingList.status === "error" && (
                        <button
                          type="button"
                          onMouseDown={keepFocus}
                          onClick={pendingList.retry}
                          className="touch-target flex-shrink-0 rounded-sm font-semibold text-ink underline underline-offset-2"
                        >
                          Retry {pendingList.label}
                        </button>
                      )}
                    </div>
                  )}
                  {home && snapshot.open !== undefined ? <ViewChips views={views} onPick={pickView} /> : null}
                  {home && loading && !tasks.length ? <SkeletonRows /> : null}
                  {empty ? <EmptyState title={empty.title} hint={empty.hint} /> : null}

                  {/* Keep small icons out of the changing raster scale on the bounded home list. */}
                  <div
                    role="listbox"
                    id={listboxId}
                    aria-label="Results"
                    className={cn("pb-2", home && !reduce && "[&_svg]:[transform:translateZ(0)]")}
                  >
                    {sections.map((section) => {
                      const headingId = `${listboxId}-${section.id}`
                      const target = !scope && shownTab === "all" ? SECTION_TAB[section.id] : undefined
                      const more = section.total && section.total > section.items.length ? section.total : 0
                      return (
                        <div key={section.id} role="group" aria-labelledby={headingId}>
                          <div
                            id={headingId}
                            role="presentation"
                            className={cn(FIELD_LABEL_CLASS, "sticky top-0 z-[1] flex items-center justify-between bg-paper px-3 pb-1.5 pt-3 text-ink-subtle")}
                          >
                            <span>{section.title}</span>
                            {more && target ? (
                              <button
                                type="button"
                                tabIndex={-1}
                                aria-hidden="true"
                                onMouseDown={keepFocus}
                                onClick={() => selectTab(target)}
                                className="normal-case tracking-normal text-ink-muted transition-colors duration-fast hover:text-ink"
                              >
                                {more > LIMIT_ONE ? `Show top ${LIMIT_ONE} of ${more}` : `Show all ${more}`}
                              </button>
                            ) : more ? (
                              <span className="normal-case tracking-normal">Showing {section.items.length} of {more}</span>
                            ) : null}
                          </div>
                          {section.items.map((item) => {
                            index += 1
                            return (
                              <Option
                                key={item.key}
                                item={item}
                                openNotice={openNotice}
                                index={index}
                                id={optionId(index)}
                                active={index === current && activeItem !== null}
                                revealed={index === current && revealed}
                                now={now}
                                names={names}
                                hideCategory={scope?.kind === "category"}
                                onPoint={point}
                                onRun={run}
                              />
                            )
                          })}
                        </div>
                      )
                    })}
                  </div>
                </motion.div>

                <PreviewPane inputRef={inputRef} item={activeItem} scope={scope} tasks={tasks} openNotice={openNotice} now={now} names={names} revealed={revealed} />
              </div>

              <Footer
                pressed={pressed}
                isApple={isApple}
                primary={verb}
                newTab={activeItem?.action.type === "open-task" || activeItem?.action.type === "navigate"}
                narrow={activeItem?.action.type === "scope"}
                filters={!scope}
                escape={escape}
              />
              <div role="status" aria-live="polite" className="sr-only">{status}</div>
            </LayoutGroup>
            </motion.div>
          </motion.div>
        </div>
      ) : null}
    </ModalPortal>
  )
}

function footerVerb(item: PaletteItem): FooterVerb {
  switch (item.action.type) {
    case "open-task":
      return "open"
    case "navigate":
      return "go"
    case "scope":
      return "narrow"
    case "capture":
      return item.kind === "create" ? "create" : "capture"
    case "shortcuts":
      return "show"
  }
}
