"use client"

import { useEffect, useMemo, useState, useCallback, useRef } from "react"
import { useCollapseScroll } from "@/hooks/use-collapse-scroll"
import { useRouter } from "next/navigation"
import { AnimatePresence, useReducedMotion } from "framer-motion"
import { motion } from "@/components/ui/motion"
import { Plus, CheckCircle2, AlertTriangle, CalendarClock, Users, ArrowRight } from "lucide-react"
import { api, parseApiResponse, type ApiResponse } from "@/lib/api"
import { readTaskPage } from "@/lib/task-pages"
import { useAuthStore } from "@/store/auth"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Todo, isCompletedTodoStatus, isTodoOwner, sameUserId, type CreateTodoPayload, type UpdateTodoPayload } from "@/types/todo"
import { useFeedSync, useRealtimeResync } from "@/lib/realtime/hooks"
import { TodoCard } from "@/components/todos/todo-card"
import { useToastStore } from "@/store/toast"
import { useCategories } from "@/hooks/use-categories"
import { deleteTaskCategory } from "@/components/todos/delete-category"
import dynamic from "next/dynamic"
// The editing surface loads on first use, from the one import `useWarmEditor` warms ahead of it
// (`components/todos/edit-todo-modal/lazy.tsx`). Cuts dashboard First Load JS without touching UX.
import { LazyEditTodoModal as EditTodoModal } from "@/components/todos/edit-todo-modal/lazy"
const CreateTodoPanel = dynamic(
  () => import("@/components/todos/create-todo-panel").then((m) => ({ default: m.CreateTodoPanel })),
  // The collapsed panel is always on screen, so its place is held while the chunk loads —
  // without this the task grid below it dropped 105px when the panel arrived.
  { ssr: false, loading: () => <CreatePlatePlaceholder /> },
)
import { MasonryColumns } from "@/components/ui/masonry-columns"
import { HeightGlide } from "@/components/ui/height-glide"
import { Enter, SkeletonSwap } from "@/components/animated/entrance"
import { TASK_GRID_BREAKPOINTS, TASK_GRID_COLUMNS } from "@/lib/task-grid"
import { CreatePlatePlaceholder } from "@/components/todos/plate-placeholder"
import { sortTasks, getTaskWeight } from "@/utils/sort-tasks"
import { putBack } from "@/utils/todo-utils"
import { addDays, calendarDayOf, localDay } from "@/lib/calendar-date"
import { buildCompletionWindow } from "@/utils/completion-window"
import { TodoSkeleton } from "@/components/todos/todo-skeleton"
import { StatusPanel } from "@/components/ui/status-panel"
import { Pagination } from "@/components/ui/pagination"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { NumberRoll } from "@/components/ui/number-roll"
import { WeekBars } from "@/components/ui/week-bars"
import { StatRow } from "@/components/ui/stat-row"
import { DURATION_DELIBERATE, EASE_OUT_EXPO } from "@/lib/animations"
import { useNewTaskShortcut } from "@/hooks/use-new-task-shortcut"
import { UndoBar, useUndoableAction } from "@/components/ui/undo-bar"
import { openSubtaskCountPatch, useListCompletion } from "../tasks/use-list-completion"
import { useListNavigation } from "@/hooks/use-list-navigation"
import { usePriorityWriter } from "@/hooks/use-priority-writer"
import { useAuthorNames } from "@/hooks/use-author-names"
import { useTaskModalAccess } from "@/hooks/use-task-modal-access"
import { useTaskActions } from "@/hooks/use-task-actions"
import { useTaskVisibility } from "@/hooks/use-task-visibility"
import { useWarmEditor } from "@/hooks/use-warm-editor"
import { rememberOrigin } from "@/lib/shared-origin"
import { barClearance, holdScroll, isScrollHeld } from "@/lib/scroll-hold"
import { KeyHintsDock } from "@/components/todos/keyboard-hints"

const STATS_COMPLETED_PREVIEW_SIZE = 100
const STATS_REQUEST_TIMEOUT_MS = 30000
const FIRST_RUN_STORAGE_KEY = "planora-first-run"
/** A hidden card's fold and its glide to the page's end, before the page is read again. */
const HIDE_SETTLE_MS = 650

/**
 * When each part of the dashboard arrives, in ms after the page starts — top to bottom,
 * the order the eye reads it. The cards' moment is when they may start: data that comes
 * later starts them on arrival, never later than that.
 */
const DASH = {
  overview: 0,
  label: 90,
  headline: 150,
  ring: 190,
  stats: 230,
  weekLabel: 250,
  weekCount: 300,
  week: 340,
  listHeading: 210,
  listCount: 260,
  allTasks: 270,
  newTask: 280,
  cards: 360,
  pager: 440,
} as const
function ProgressCircle({ value, total }: { value: number; total: number }) {
  const percentage = total > 0 ? Math.round((value / total) * 100) : 0
  const reduce = useReducedMotion() ?? false
  return (
    <div className="relative h-24 w-24 flex-shrink-0">
      <svg className="h-full w-full -rotate-90" viewBox="0 0 36 36" aria-hidden="true">
        {/* The track — the whole of the week, unfilled. */}
        <circle cx="18" cy="18" r="15.9155" className="stroke-line" strokeWidth="3" fill="none" />
        {/*
         * The ring is DRAWN, not revealed: `pathLength` is framer-motion's one
         * sanctioned non-transform animation, and it lets the arc be expressed as the
         * fraction it is (0-1). Drawing over `deliberate` (480ms) puts it on the same
         * beat as the numeral rolling beside it: the two are one statement about the
         * week. `MotionConfig` does not reach `pathLength`, hence the explicit branch.
         */}
        <motion.circle
          cx="18"
          cy="18"
          r="15.9155"
          className="stroke-ink"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
          initial={reduce ? false : { pathLength: 0 }}
          animate={{ pathLength: percentage / 100 }}
          transition={{ duration: reduce ? 0 : DURATION_DELIBERATE, ease: EASE_OUT_EXPO }}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-title-sm font-bold tabular-nums text-ink">
        <NumberRoll value={percentage} />
        <span className="text-body-sm font-semibold">%</span>
      </span>
    </div>
  )
}

export default function DashboardPage() {
  const router = useRouter()
  const addToast = useToastStore(s => s.addToast)
  const isAuthenticated = useAuthStore(s => s.isAuthenticated)
  const clearAuth = useAuthStore(s => s.clearAuth)
  const hasHydrated = useAuthStore(s => s.hasHydrated)
  const user = useAuthStore(s => s.user)

  const [todos, setTodos] = useState<Todo[]>([])
  const [statsTodos, setStatsTodos] = useState<Todo[]>([])
  // Undefined while loading, null on failure. Only the server can report a real zero.
  const [weekTotal, setWeekTotal] = useState<number | null>()
  /** The first active read settled. Even on failure the status must make its entrance. */
  const [todosLoaded, setTodosLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const pageSize = 6
  const [currentPage, setCurrentPage] = useState(1)
  // The next page is on its way; the cards on screen stay until it is here.
  const [lastFetchedPage, setLastFetchedPage] = useState(1)
  const paging = currentPage !== lastFetchedPage
  const [totalCount, setTotalCount] = useState(0)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [editingTodo, setEditingTodo] = useState<Todo | null>(null)
  const { panelRef: createPanelRef, titleRequest } = useNewTaskShortcut({
    enabled: isAuthenticated && !editingTodo,
    onOpen: () => setIsCreateOpen(true),
  })
  /** `E` opens the editor with the title already in edit mode; `Enter` and a click do not. */
  const [openInTitleEdit, setOpenInTitleEdit] = useState(false)
  /** Deletions wait five seconds in here instead of behind a confirmation dialog. */
  const undoable = useUndoableAction()
  const actions = useTaskActions({
    viewerId: user?.userId,
    work: { started: "Task taken", startFailed: "Couldn't take task", stopped: "Left task", stopFailed: "Couldn't leave task" },
  })
  const [mounted, setMounted] = useState(false)
  const [firstRun, setFirstRun] = useState(false)
  const firstRunAutoOpenedRef = useRef(false)
  // Friends' names on the page's tasks, read once per friend (`useAuthorNames`).
  const { enrich: enrichTodosWithAuthorNames, nameOf: authorNameOf } = useAuthorNames(user?.userId)
  const view = useRef({ page: 1, shown: 0, seq: 0, stats: 0, deleting: new Map<string, number>(), signal: undefined as AbortSignal | undefined })
  // Only edits that overlap the current page read need protecting. A later
  // read starts with no overrides, including after a page or session change.
  const pageEdits = useRef<{
    unavailable: Set<string>
    visibility: Set<string>
    priorities: Map<string, Partial<Todo>>
    openCounts: Map<string, (row: Todo) => Todo>
  } | null>(null)

  // PERF: TodoCard is memoized and ignores callback identity, so the handlers it
  // holds may be from an earlier render. We mirror the live lists into refs and
  // read them inside the handlers, guaranteeing those (possibly stale) closures
  // always operate on the current data while staying referentially stable.
  const todosRef = useRef(todos)
  const statsTodosRef = useRef(statsTodos)
  todosRef.current = todos
  statsTodosRef.current = statsTodos
  const findTodo = useCallback((id: string) =>
    todosRef.current.find(t => t.id === id) ?? statsTodosRef.current.find(t => t.id === id), [])

  // Smooth scroll to top when create panel collapses
  useCollapseScroll(isCreateOpen)
  // The editor's chunk, fetched before the first open (`useWarmEditor`).
  useWarmEditor()

  // Shared with every screen and read as soon as the session is restored (`use-categories.ts`).
  const { categories, status: categoryStatus, onCategoryCreated } = useCategories(isAuthenticated && hasHydrated && mounted)

  const fetchStats = useCallback(async () => {
    const state = view.current
    const { signal } = state
    if (signal?.aborted) return
    const seq = ++state.stats
    const latest = () => seq === state.stats && !signal?.aborted
    const today = localDay()
    const range = buildCompletionWindow(addDays(today, -6), today)
    const pageSize = STATS_COMPLETED_PREVIEW_SIZE
    const read = (pageNumber: number) => readTaskPage({
      params: { pageNumber, pageSize, isCompleted: true, includeSubtasks: true, ...range },
      signal,
      timeout: STATS_REQUEST_TIMEOUT_MS,
    }, latest)
    try {
      const { data: { items, totalCount } } = await read(1)
      if (!latest()) return
      // The count covers the full window. Only draw a chart we can finish in two reads.
      let rows = items
      if (totalCount > pageSize && totalCount <= 2 * pageSize) {
        const second = await read(2).catch(() => null)
        if (!latest()) return
        if (second?.data.totalCount === totalCount) rows = items.concat(second.data.items)
      }
      setStatsTodos(rows)
      setWeekTotal(totalCount)
    } catch {
      if (latest()) setWeekTotal(null)
    }
  }, [])

  /*
   * The last request wins: a page asked for after another one is the one shown, however the
   * two answers race. `paging` keeps the cards on screen while the next page is on its way —
   * the skeleton that used to stand in for them was a different height, and the page under the
   * pager jumped twice (measured, 2026-10-12) — and goes back to the page still shown if the next
   * one cannot be had.
   */
  const fetchTodos = useCallback(async (page = view.current.page, silent = true) => {
    const state = view.current
    const { signal } = state
    if (signal?.aborted) return
    const seq = ++state.seq
    const edits = {
      unavailable: new Set<string>(), visibility: new Set<string>(),
      priorities: new Map<string, Partial<Todo>>(), openCounts: new Map<string, (row: Todo) => Todo>(),
    }
    pageEdits.current = edits
    const latest = () => seq === state.seq && !signal?.aborted
    state.page = page
    setCurrentPage(page)
    try {
      // A newer silent read inherits the initial load or the page transition it replaces.
      if (!silent) {
        state.shown = 0
        setLoading(true)
      }
      const res = await readTaskPage({
        params: {
          pageNumber: page,
          pageSize,
          status: "Todo,InProgress",
          isCompleted: false, // Explicitly request active tasks (backend now handles per-viewer completion)
        },
        signal,
      }, latest)
      if (!latest()) return
      const items = await enrichTodosWithAuthorNames(res.data.items ?? [])
      if (!latest()) return
      // The server still counts an Undo on another page. On this page it may
      // already have applied a DELETE whose response hasn't reached us yet.
      const total = res.data.totalCount ?? 0
      let hidden = 0
      for (const [id, origin] of state.deleting) {
        if (items.some(t => t.id === id)) {
          state.deleting.set(id, page)
          hidden++
        } else if (items.length === total) {
          // A complete response confirms this task has already left the active list.
          state.deleting.set(id, 0)
        } else if (origin && origin !== page) hidden++
      }
      const visible = items.filter(t => !state.deleting.has(t.id) && !edits.unavailable.has(t.id))
      if (!edits.visibility.size && !edits.priorities.size && !edits.openCounts.size) {
        setTodos(visible)
      } else {
        // A hide schedules a page read. The user may already have reopened
        // that card while its older (possibly masked) copy was in transit.
        // Never insert an absent task or carry data over to a different owner.
        setTodos(previous => visible.map(item => {
          if (edits.visibility.has(item.id)) {
            const current = previous.find(t => t.id === item.id && sameUserId(t.userId, item.userId))
            if (current && current.hidden !== item.hidden) return current
          }
          item = edits.openCounts.get(item.id)?.(item) ?? item
          const priority = edits.priorities.get(item.id)
          return priority && !item.hidden && sameUserId(item.userId, user?.userId)
            ? { ...item, ...priority } : item
        }))
      }
      setTotalCount(Math.max(0, total - hidden))
      state.shown = page
      setLastFetchedPage(page)
      // A page that loaded answers the failure before it: without this, Try again read the tasks
      // and still showed "Couldn't load your tasks" until the page was reloaded.
      setError(null)
    } catch (err) {
      if (!latest()) return
      if (!state.shown) setError(err instanceof Error && err.message ? err.message : "Failed to load todos")
      else if (page !== state.shown) {
        state.page = state.shown
        setCurrentPage(state.page)
        addToast({ type: "error", title: "Couldn't load that page" })
      }
    } finally {
      if (pageEdits.current === edits) pageEdits.current = null
      if (latest()) {
        setLoading(false)
        setTodosLoaded(true)
      }
    }
  }, [pageSize, enrichTodosWithAuthorNames, addToast, user?.userId])

  // Set mounted flag on client side to prevent hydration mismatches
  useEffect(() => {
    setMounted(true)
    try {
      setFirstRun(sessionStorage.getItem(FIRST_RUN_STORAGE_KEY) === "1")
    } catch {
      setFirstRun(false)
    }
  }, [])

  // A settled request can be a failure. Only a successful read establishes an empty list.
  const countsKnown = todosLoaded && error === null
  useEffect(() => {
    if (!firstRun || firstRunAutoOpenedRef.current || loading || !countsKnown || totalCount !== 0 || isCreateOpen) return
    firstRunAutoOpenedRef.current = true
    setIsCreateOpen(true)
  }, [firstRun, loading, countsKnown, totalCount, isCreateOpen])

  // ── Live cross-user sync ──────────────────────────────────────────────────
  // A friend changed a task we can see. The dashboard is paginated + drives weekly stats, so the
  // cleanest reconcile is a silent refetch of the current page and the stats set. A short debounce
  // coalesces bursts (e.g. a friend completing several tasks) into one refresh. Own echoes are
  // skipped — the local optimistic update already reflected them.
  const liveSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleLiveSync = useCallback(() => {
    if (liveSyncTimerRef.current) clearTimeout(liveSyncTimerRef.current)
    liveSyncTimerRef.current = setTimeout(() => {
      void Promise.all([fetchTodos(), fetchStats()])
    }, 400)
  }, [fetchTodos, fetchStats])
  useTaskModalAccess(editingTodo, user?.userId, id => {
    pageEdits.current?.unavailable.add(id)
    setEditingTodo(null)
    setTodos(prev => prev.filter(t => t.id !== id))
    setStatsTodos(prev => prev.filter(t => t.id !== id))
    scheduleLiveSync()
  })
  useFeedSync(useCallback((signal) => {
    if (sameUserId(signal.actorId, user?.userId)) return
    scheduleLiveSync()
  }, [scheduleLiveSync, user?.userId]))
  // Signals missed while the socket was down are not replayed: read the page again when it comes
  // back, and every 30 s while it stays down.
  useRealtimeResync(scheduleLiveSync)
  // Cancel any pending debounced refresh on unmount so it never setStates an unmounted page.
  useEffect(() => () => {
    if (liveSyncTimerRef.current) clearTimeout(liveSyncTimerRef.current)
  }, [])


  useEffect(() => {
    // Only run once store is hydrated AND component is mounted
    if (!hasHydrated || !mounted) return

    // Check if user is authenticated and has valid token
    if (!isAuthenticated) {
      router.replace("/auth/login")
      return
    }

    const tokenValid = useAuthStore.getState().isTokenValid()
    if (!tokenValid) {
      clearAuth()
      router.replace("/auth/login")
      return
    }

    // Cancel both mount-time fetches on unmount or auth change so a
    // rapid route switch does not race setState on an unmounted component.
    const controller = new AbortController()
    const state = view.current
    state.signal = controller.signal
    void Promise.all([
      fetchTodos(state.page, false),
      fetchStats(),
    ])
    return () => controller.abort()
  }, [isAuthenticated, hasHydrated, mounted, fetchTodos, fetchStats, clearAuth, router])

  const activeStatsCount = totalCount

  const chartReady = statsTodos.length === weekTotal && statsTodos.every(t => t.completedAt)
    && new Set(statsTodos.map(t => t.id)).size === weekTotal

  // Filter out tasks that are completed by the viewer (for shared/public tasks)
  const activeTodos = useMemo(() => {
    const filtered = todos.filter(t => t.isCompletedByViewer !== true)
    return sortTasks(filtered, user?.userId)
  }, [todos, user?.userId])

  /**
   * The three questions a person actually arrives at a dashboard with: what is
   * late, what is today, and what are other people waiting on me for. A total —
   * which is all this hero used to say — answers none of them.
   *
   * Computed from the active list already in memory: no extra request, and the
   * numbers cannot disagree with the cards underneath them.
   */
  const heroStats = useMemo(() => {
    // Due dates are calendar days; "today" is the viewer's own (lib/calendar-date).
    const today = localDay()

    let overdue = 0
    let dueToday = 0
    let shared = 0

    for (const t of activeTodos) {
      const dueDay = calendarDayOf(t.dueDate)
      if (dueDay) {
        if (dueDay < today) overdue++
        else if (dueDay === today) dueToday++
      }
      if (t.hasSharedAudience ?? (t.isPublic || (t.sharedWithUserIds?.length ?? 0) > 0)) shared++
    }
    return { overdue, dueToday, shared }
  }, [activeTodos])

  const totalPages = Math.ceil(totalCount / pageSize)
  const lastPage = Math.max(1, totalPages)
  const correcting = currentPage > lastPage && !error
  useEffect(() => {
    if (correcting && !loading) void fetchTodos(lastPage, false)
  }, [correcting, loading, lastPage, fetchTodos])

  const handleCreate = async (payload: CreateTodoPayload) => {
    const res = await api.post<ApiResponse<Todo>>("/todos/api/v1/todos", payload)
    setIsCreateOpen(false)
    setFirstRun(false)
    try {
      sessionStorage.removeItem(FIRST_RUN_STORAGE_KEY)
    } catch { }
    addToast({ type: "success", title: "Task created" })
    // Surface the new task immediately, then reconcile silently in the background.
    const created = parseApiResponse<Todo>(res.data)
    if (created?.id) {
      const [enriched] = await enrichTodosWithAuthorNames([created])
      setTodos((prev) => prev.some((t) => t.id === created.id) ? prev : [enriched, ...prev])
      setTotalCount((c) => c + 1)
    }
    // Reconcile in the background — don't block on the slow refetch. The create panel's resetForm
    // runs only after onSubmit resolves, so awaiting here left the fields filled for seconds.
    void Promise.all([fetchTodos(1), fetchStats()])
  }

  /**
   * Delete with a window, not a dialog — the same affordance `/tasks` has.
   *
   * Two screens that delete the same object two different ways is not a nuance a
   * user models; it is a product that contradicts itself. The dialog here also
   * claimed "This action cannot be undone", which was true of the request and
   * false of the intent — the whole point of the window is that the request has
   * not been sent yet.
   *
   * Remember the card's page and place. The completed chart is independent of
   * these active cards. The request is sent only when the
   * five-second window closes; undo cancels the timer and nothing reaches the
   * server. See components/ui/undo-bar.tsx for why that is the honest shape: the
   * API has no restore endpoint.
   */
  const runUndoable = undoable.run
  const requestDelete = useCallback((todo: Todo) => {
    const listIndex = todosRef.current.findIndex((t) => t.id === todo.id)
    const wasCompleted = isCompletedTodoStatus(todo.status)
    const { deleting, shown } = view.current

    actions.removeWithUndo(todo, runUndoable, {
      take: () => {
        deleting.set(todo.id, shown)
        setTodos((prev) => prev.filter((t) => t.id !== todo.id))
        if (!wasCompleted) setTotalCount((c) => Math.max(0, c - 1))
      },
      restore: () => {
        const origin = deleting.get(todo.id)
        deleting.delete(todo.id)
        if (!origin) return
        if (view.current.shown === origin) setTodos((prev) => putBack(prev, todo, listIndex).slice(0, pageSize))
        if (!wasCompleted) setTotalCount((c) => c + 1)
      },
      after: () => {
        deleting.delete(todo.id)
        void fetchTodos()
      },
    })
  }, [actions, runUndoable, fetchTodos, pageSize])

  /*
   * What the press sends and says is `useTaskActions`'s; here only where it lands. A completed card
   * leaves the active page at once and a reopened one comes back with the page's next read, while
   * the week's numbers take the server's answer.
   */
  const handleComplete = useCallback(async (todoId: string) => {
    await actions.complete(findTodo(todoId), (done) => {
      const state = view.current
      if (!done.reopened && state.page === state.shown && todosRef.current.some(t => t.id === todoId)) {
        // A refresh started before confirmation still counts this card as open.
        state.seq++
        setTodos(prev => prev.filter(t => t.id !== todoId))
        setTotalCount(prev => Math.max(0, prev - 1))
      } else {
        void fetchTodos()
      }
      void fetchStats()
    })
  }, [actions, findTodo, fetchTodos, fetchStats])


  // Autosave path: keep the modal open and quiet (the in-modal indicator confirms it); do not
  // refresh `editingTodo` so the open modal's local field state is never clobbered. A failure
  // reaches the modal's autosave indicator.
  const handleUpdate = (todoId: string, payload: UpdateTodoPayload) => actions.save(
    findTodo(todoId),
    payload,
    (saved) => {
      const applyMerge = (t: Todo) =>
        t.id !== todoId ? t : { ...saved, authorName: t.authorName ?? authorNameOf(saved.userId) }
      setTodos(prev => prev.map(applyMerge))
      setStatsTodos(prev => prev.map(applyMerge))
    },
  )

  const handleSaveViewerPreference = useCallback((todoId: string, viewerCategoryId: string | null) => actions.saveViewerCategory(
    findTodo(todoId),
    viewerCategoryId,
    (fullTask, existing) => {
      const authorName = existing.authorName ?? authorNameOf(fullTask.userId)
      const enriched = authorName ? { ...fullTask, authorName } : fullTask
      setTodos(prev => prev.map(t => t.id === todoId ? { ...t, ...enriched } : t))
      setStatsTodos(prev => prev.map(t => t.id === todoId ? { ...t, ...enriched } : t))
    },
  ), [findTodo, actions, authorNameOf])

  // Taking a friend's task shows the task as joined, with its author's name kept.
  const handleJoin = useCallback((todoId: string) => actions.startWork(
    findTodo(todoId),
    (work) => {
      let change = work.patch
      if (work.via === "worker") {
        const authorName = work.todo.authorName ?? authorNameOf(work.updated.userId)
        const enriched = authorName ? { ...work.updated, authorName } : work.updated
        change = () => enriched
      }
      const upd = (t: Todo) => t.id !== todoId ? t : change(t)
      setTodos(prev => prev.map(upd))
      setStatsTodos(prev => prev.map(upd))
      setEditingTodo(prev => prev ? upd(prev) : prev)
    },
  ), [actions, findTodo, authorNameOf])

  const handleLeave = useCallback((todoId: string) => actions.stopWork(
    findTodo(todoId),
    (work) => {
      const upd = (t: Todo) => t.id !== todoId ? t : work.patch(t)
      setTodos(prev => prev.map(upd))
      setStatsTodos(prev => prev.map(upd))
      // Reflect the change in the open branch modal (if any) WITHOUT closing it — leaving work
      // keeps the modal open so the "left the task" event is read in place (BranchFeed polls it in).
      setEditingTodo(prev => prev ? upd(prev) : prev)
    },
  ), [findTodo, actions])

  // The copy arrives with a silent re-read of the page. The editor shows a failure as its own line,
  // which here has always read "duplicate failed" rather than the server's message.
  const handleDuplicate = useCallback((todoId: string) =>
    actions.duplicate(todoId, () => { void fetchTodos() }).catch(() => {
      throw new Error("duplicate failed")
    }), [actions, fetchTodos])

  /*
   * Hiding a card and opening it again (`useTaskVisibility`), as every list does it. Opening
   * waits for the task's content, fetched ahead while the pointer rests on the card, so the
   * card opens once with everything in it — and keeps its place in the list.
   */
  const visibility = useTaskVisibility({
    find: findTodo,
    update: (id, change) => {
      pageEdits.current?.visibility.add(id)
      const apply = (prev: Todo[]) => prev.map(t => t.id === id ? change(t) : t)
      setTodos(apply)
      setStatsTodos(apply)
    },
    viewerId: user?.userId,
    authorName: authorNameOf,
    onError: () => addToast({ type: "error", title: "Couldn't update task visibility" }),
  })

  /*
   * The server pages hidden tasks after the open ones, so a card hidden here belongs on the last
   * pages. It folds and glides to the end of this page first, then — once that has settled — the
   * page is read again and the next open task takes its place. An opened card is not re-read:
   * it keeps the place it was opened in (`keepPlace`) until the list loads again.
   */
  const hideSettleRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const toggleVisibility = visibility.toggle
  const handleToggleHidden = useCallback(async (todoId: string) => {
    const todo = todosRef.current.find(t => t.id === todoId)
    const hiding = !!todo && !todo.hidden
    await toggleVisibility(todoId)
    if (!hiding || view.current.signal?.aborted) return
    if (hideSettleRef.current) clearTimeout(hideSettleRef.current)
    hideSettleRef.current = setTimeout(() => {
      hideSettleRef.current = null
      void fetchTodos()
    }, HIDE_SETTLE_MS)
  }, [toggleVisibility, fetchTodos])
  useEffect(() => () => {
    if (hideSettleRef.current) clearTimeout(hideSettleRef.current)
  }, [])

  const handleDeleteCategory = async (categoryId: string) => {
    if (await deleteTaskCategory(categoryId)) void Promise.all([fetchTodos(), fetchStats()])
  }

  // ── The keyboard ───────────────────────────────────────────────────────────
  /*
   * The same keys as Tasks and the landing page's console, on the same cards: `J`/`K`
   * move, Enter opens, `E` opens into the title, Space completes, Delete deletes with
   * five seconds to undo, `1`–`5` set the priority — of the card under the pointer, or of
   * the cursor's. No selection here: there is no bulk action on this screen to spend it on.
   */
  const writePriority = usePriorityWriter({
    read: findTodo,
    patch: (id, fields) => {
      const priorities = pageEdits.current?.priorities
      if (priorities) priorities.set(id, { ...priorities.get(id), ...fields })
      const merge = (prev: Todo[]) => prev.map(t => t.id === id ? { ...t, ...fields } : t)
      setTodos(merge)
      setStatsTodos(merge)
    },
    save: async (id, level) => {
      const res = await api.put<ApiResponse<Todo>>(`/todos/api/v1/todos/${id}`, { priority: level })
      return parseApiResponse(res.data)
    },
    onError: () => addToast({ type: "error", title: "Couldn't change the priority" }),
  })

  /** The owner's open task only: a hidden card holds the server's redacted copy. */
  const handlePriority = useCallback((todoId: string, level: number) => {
    const todo = todosRef.current.find(t => t.id === todoId)
    if (!todo || todo.hidden || !isTodoOwner(todo, user?.userId)) return
    writePriority(todoId, level)
  }, [writePriority, user?.userId])

  const openTask = useCallback((todoId: string, titleEdit: boolean, origin: HTMLElement | null) => {
    const todo = todosRef.current.find(t => t.id === todoId)
    if (!todo) return
    // A hidden card opens itself, as a press on it does. The editor is never handed the
    // redacted copy: an autosave from it would write that copy back.
    if (todo.hidden) {
      void handleToggleHidden(todoId)
      return
    }
    // Hand over the same rect a click would, so a key and a pointer open it identically.
    rememberOrigin(origin)
    setOpenInTitleEdit(titleEdit)
    setEditingTodo(todo)
  }, [handleToggleHidden])


  const navIds = useMemo(() => activeTodos.map(t => t.id), [activeTodos])
  const completion = useListCompletion(activeTodos, user?.userId, handleComplete, visibility.isPending)
  const nav = useListNavigation({
    ids: navIds,
    enabled: !editingTodo && !isCreateOpen && !completion.confirming,
    selection: false,
    onActivate: (id) => openTask(id, false, nav.getRowNode(id)),
    onEdit: (id) => openTask(id, true, nav.getRowNode(id)),
    onToggleComplete: (id) => completion.request([id]),
    onDelete: (id) => {
      const todo = todosRef.current.find(t => t.id === id)
      // Only the owner can delete; anyone else's Delete would be undone by the server.
      if (todo && isTodoOwner(todo, user?.userId)) requestDelete(todo)
    },
    onPriority: handlePriority,
  })

  /*
   * A page change keeps the cards on screen until the next page is here, then deals the new
   * ones in while the grid glides to their height (`HeightGlide`), so the pager under it rides
   * along instead of jumping. The view glides up to where the list starts — never down to it —
   * on the hold that also keeps the page from clamping while the grid changes height under it
   * (`lib/scroll-hold.ts`). It used to scroll smoothly to the very top while a skeleton of a
   * different height swapped in and out below, and the two fought: the pager jumped 329px.
   */
  const listStartRef = useRef<HTMLElement>(null)
  const pagingHoldRef = useRef<(() => void) | null>(null)
  const handlePageChange = useCallback((page: number) => {
    if (page === currentPage) return
    void fetchTodos(page)
    const start = listStartRef.current
    if (!start) return
    const to = Math.max(0, start.getBoundingClientRect().top + window.scrollY - barClearance() - 12)
    if (to >= window.scrollY) return
    pagingHoldRef.current?.()
    pagingHoldRef.current = holdScroll({ to })
    // Reduced motion holds nothing and glides nothing: it simply goes there.
    if (!isScrollHeld()) window.scrollTo({ top: to, behavior: "auto" })
  }, [currentPage, fetchTodos])

  // The view is let go once the next page is on screen and its grid has begun its glide.
  useEffect(() => {
    if (paging || !pagingHoldRef.current) return
    pagingHoldRef.current()
    pagingHoldRef.current = null
  }, [paging, todos])
  useEffect(() => () => pagingHoldRef.current?.(), [])


  return (
    <div className="space-y-10">
      {completion.dialog}
      {/*
        The week, stated once. It used to be a gradient card with two blurred orbs behind
        it, a "WORKSPACE OVERVIEW" pill, a hover shadow on the whole card and a second
        glass card nested inside it for the ring; each piece arrived on its own delay.
        Now it is one paper card, and the only things that move are the numbers.
      */}
      {/*
        The page arrives top to bottom on one timeline (components/animated/entrance.tsx):
        the overview card first, as the largest thing on the page, and its contents a beat
        behind it, label, headline, the stats one by one; the ring and the week on the right;
        then the heading of the list, the New task plate, and the cards in reading order as
        soon as they are here. Numbers keep rolling and the ring keeps drawing on their own.
      */}
      <Enter
        as="section"
        tier="hero"
        at={DASH.overview}
        aria-label="Overview"
        className="rounded-xl border border-line bg-paper p-6 shadow-sm sm:p-8"
      >
        <div className="flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <Enter as="p" tier="text" at={DASH.label} className={FIELD_LABEL_CLASS}>Overview</Enter>
            <Enter
              as="h1"
              tier="text"
              at={DASH.headline}
              ready={todosLoaded}
              className="mt-2 text-title font-bold tracking-tight text-ink sm:text-display-sm"
            >
              {countsKnown ? (
                <>
                  You have{" "}
                  <span className="tabular-nums">
                    <NumberRoll value={activeStatsCount} announce />
                  </span>{" "}
                  {activeStatsCount === 1 ? "open task." : "open tasks."}
                </>
              ) : loading ? "Loading open tasks…" : "Open task count unavailable"}
            </Enter>
            <p className="mt-4 flex gap-2 text-caption text-ink-muted">
              <span>On this page</span>·<span>Opens all tasks</span>
            </p>
            <StatRow
              className="mt-2"
              entranceAt={DASH.stats}
              ready={todosLoaded}
              stats={[
                { id: "overdue", label: "overdue", value: countsKnown ? heroStats.overdue : null, icon: AlertTriangle, tone: "alert", onSelect: () => router.push("/tasks") },
                { id: "today", label: "due today", value: countsKnown ? heroStats.dueToday : null, icon: CalendarClock, onSelect: () => router.push("/tasks") },
                { id: "shared", label: "shared", value: countsKnown ? heroStats.shared : null, icon: Users, onSelect: () => router.push("/tasks") },
              ]}
            />
          </div>

          <div className="flex items-center gap-6 border-t border-line pt-6 lg:w-96 lg:flex-shrink-0 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            {weekTotal != null && countsKnown && (
              <Enter tier="chip" at={DASH.ring} className="flex-shrink-0">
                <ProgressCircle value={weekTotal} total={activeStatsCount + weekTotal} />
              </Enter>
            )}
            <div className="min-w-0 flex-1">
              <Enter as="p" tier="text" at={DASH.weekLabel} className={FIELD_LABEL_CLASS}>Last 7 days</Enter>
              {weekTotal === null ? (
                <Button size="sm" variant="ghost" onClick={fetchStats}>Retry weekly stats</Button>
              ) : weekTotal === undefined ? <div className="h-24" /> : (
                <>
                  <Enter as="p" tier="text" at={DASH.weekCount} className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-title font-bold tabular-nums text-ink">
                      <NumberRoll value={weekTotal} />
                    </span>
                    <span className="text-body-sm font-medium text-ink-muted">completed</span>
                  </Enter>
                  {chartReady ? (
                    <WeekBars className="mt-3" entranceAt={DASH.week} completions={statsTodos.map(t => t.completedAt)} />
                  ) : <p className="mt-3 text-caption text-ink-muted">Daily breakdown unavailable</p>}
                </>
              )}
            </div>
          </div>
        </div>
      </Enter>

      <section ref={listStartRef} aria-labelledby="active-tasks-heading" className="space-y-6">
        <div>
          <div className="flex items-center justify-between gap-4">
            <Enter
              as="h2"
              tier="text"
              at={DASH.listHeading}
              id="active-tasks-heading"
              aria-label={countsKnown ? undefined : "Active tasks count unavailable"}
              className="flex items-center gap-3 text-title-sm font-bold tracking-tight text-ink"
            >
              Active tasks
              <Enter
                as="span"
                tier="chip"
                at={DASH.listCount}
                ready={todosLoaded}
                className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-paper-sunken px-2 text-caption font-semibold tabular-nums text-ink-muted ring-1 ring-inset ring-line"
              >
                {countsKnown ? totalCount : "—"}
              </Enter>
            </Enter>
            <Enter tier="chip" at={DASH.allTasks} className="-mr-3">
              <Button size="sm" variant="ghost" onClick={() => router.push("/tasks")}>
                All tasks
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </Enter>
          </div>
        </div>

        {/* The create panel spans the column. It sat alone in a sidebar a third of the
            page wide, which squeezed the task cards into three narrow columns beside a
            mostly empty one. */}
        <Enter ref={createPanelRef} tier="panel" at={DASH.newTask}>
          <CreateTodoPanel
            isOpen={isCreateOpen}
            titleRequest={titleRequest}
            onToggle={() => setIsCreateOpen(!isCreateOpen)}
            categories={categories}
            categoryStatus={categoryStatus}
            onSubmit={handleCreate}
            onCreateCategory={onCategoryCreated}
            onDeleteCategory={handleDeleteCategory}
          />
        </Enter>

        <SkeletonSwap
          loading={loading || correcting}
          skeleton={
            <MasonryColumns
              items={[...Array(pageSize)].map((_, i) => ({ id: `skeleton-${i}` }))}
              getKey={(item) => item.id}
              renderItem={() => <TodoSkeleton />}
              columns={TASK_GRID_COLUMNS}
              breakpoints={TASK_GRID_BREAKPOINTS}
            />
          }
        >
          {error ? (
            <Enter tier="panel" at={DASH.cards}>
              <StatusPanel
                tone="alert"
                icon={AlertTriangle}
                title="Couldn't load your tasks"
                description={error}
                action={{ label: "Try again", onClick: () => void fetchTodos(undefined, false) }}
              />
            </Enter>
          ) : (
            <HeightGlide
              shape={lastFetchedPage}
              aria-busy={paging || undefined}
              className={cn(
                "transition-opacity duration-base ease-standard",
                // Dimmed only if the next page is slow to come: a quick one simply replaces it.
                paging && "pointer-events-none opacity-60 delay-150",
              )}
            >
              {activeTodos.length === 0 ? (
                firstRun ? (
                  <Enter tier="panel" at={DASH.cards} className="rounded-xl border border-dashed border-line bg-paper px-6 py-12 text-center sm:px-12">
                    <h3 className="text-title font-bold tracking-tight text-ink">Welcome to Planora</h3>
                    <p className="mx-auto mt-2 max-w-md text-body text-ink-muted">
                      Start with one task, then invite the person you want to coordinate with.
                    </p>
                    <ol className="mx-auto mt-8 grid max-w-3xl gap-3 text-left sm:grid-cols-2 lg:grid-cols-4">
                      {[
                        ["1", "Create a task", "Write down one concrete thing."],
                        ["2", "Make a category", "Group tasks the way you think about them."],
                        ["3", "Invite a friend", "Send a request by email from your profile."],
                        ["4", "Share a task", "Choose that friend when you edit the task."],
                      ].map(([step, title, body]) => (
                        <li key={step} className="rounded-lg border border-line bg-paper-sunken p-4">
                          <p className={FIELD_LABEL_CLASS}>Step {step}</p>
                          <p className="mt-2 text-body-sm font-bold text-ink">{title}</p>
                          <p className="mt-1 text-caption text-ink-muted">{body}</p>
                        </li>
                      ))}
                    </ol>
                    <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                      <Button size="lg" onClick={() => setIsCreateOpen(true)}>
                        <Plus className="h-5 w-5" aria-hidden="true" />
                        Create your first task
                      </Button>
                      <Button size="lg" variant="outline" onClick={() => router.push("/profile")}>
                        Invite a friend
                      </Button>
                    </div>
                  </Enter>
                ) : (
                  <Enter tier="panel" at={DASH.cards}>
                    <StatusPanel
                      icon={CheckCircle2}
                      title="Nothing open right now"
                      description="Everything you had is done. Add the next thing when it comes up."
                      action={{ label: "New task", onClick: () => setIsCreateOpen(true) }}
                    />
                  </Enter>
                )
              ) : (
                <MasonryColumns
                  items={activeTodos}
                  getKey={(todo) => todo.id}
                  getItemWeight={getTaskWeight}
                  columns={TASK_GRID_COLUMNS}
                  breakpoints={TASK_GRID_BREAKPOINTS}
                  entranceAt={DASH.cards}
                  deal={lastFetchedPage}
                  // The HeightGlide round it glides the grid's height; two glides would chase.
                  glideHeight={false}
                  renderItem={(todo) => (
                    <TodoCard
                      todo={todo}
                      variant="default"
                      rowProps={nav.getRowProps(todo.id)}
                      {...completion.cardProps(todo.id)}
                      onComplete={() => handleComplete(todo.id)}
                      onDelete={() => requestDelete(todo)}
                      onEdit={() => { setOpenInTitleEdit(false); setEditingTodo(todo) }}
                      onToggleHidden={() => handleToggleHidden(todo.id)}
                      onRevealIntent={() => visibility.prefetch(todo.id)}
                      visibilityPending={visibility.isPending(todo.id)}
                      onJoin={async () => handleJoin(todo.id)}
                      onPriority={(level) => handlePriority(todo.id, level)}
                    />
                  )}
                />
              )}
            </HeightGlide>
          )}
        </SkeletonSwap>

        {/* Outside the loading branch: the pager stays mounted while the next page loads,
            so the button just pressed keeps keyboard focus instead of unmounting under it. */}
        {!error ? (
          <Pagination className="pt-4" page={currentPage} totalPages={totalPages} onChange={handlePageChange} entranceAt={DASH.pager} />
        ) : null}
      </section>

      <AnimatePresence>
        {editingTodo && (
          <EditTodoModal
            todo={editingTodo}
            categories={categories}
            openInTitleEdit={openInTitleEdit}
            onClose={() => setEditingTodo(null)}
            onSave={payload => handleUpdate(editingTodo.id, payload)}
            onSaveViewerPreference={(payload) => handleSaveViewerPreference(editingTodo.id, payload.viewerCategoryId)}
            onCreateCategory={onCategoryCreated}
            onDeleteCategory={handleDeleteCategory}
            onOpenSubtaskCountChange={(openSubtaskCount) => {
              const patch = openSubtaskCountPatch(editingTodo, openSubtaskCount)
              actions.protectOpenSubtaskCount(editingTodo.id, patch)
              pageEdits.current?.openCounts.set(editingTodo.id, patch)
              setTodos(prev => prev.map(patch))
            }}
            onDescriptionChange={(desc) => {
              const update = (prev: Todo[]) => prev.map(t => t.id === editingTodo.id ? { ...t, description: desc } : t)
              setTodos(update)
              setStatsTodos(update)
              setEditingTodo(prev => prev?.id === editingTodo.id ? { ...prev, description: desc } : prev)
            }}
            onLeave={editingTodo ? async () => handleLeave(editingTodo.id) : undefined}
            onStartWork={editingTodo ? async () => handleJoin(editingTodo.id) : undefined}
            onCompleteTask={editingTodo ? async () => handleComplete(editingTodo.id) : undefined}
            onDuplicate={editingTodo ? async () => handleDuplicate(editingTodo.id) : undefined}
          />
        )}
      </AnimatePresence>

      {/* The card keys, in the corner until asked for — hidden while a dialog
          owns the screen. */}
      <KeyHintsDock hidden={!!editingTodo || isCreateOpen} />

      <UndoBar pending={undoable.pending} onUndo={undoable.undo} onHold={undoable.hold} onRelease={undoable.release} onDismiss={undoable.settle} />

    </div>
  )
}
