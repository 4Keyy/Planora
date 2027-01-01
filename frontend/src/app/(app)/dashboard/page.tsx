"use client"

import { lazy, Suspense, useEffect, useMemo, useState, useCallback, useRef } from "react"
import { useCollapseScroll } from "@/hooks/use-collapse-scroll"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { AnimatePresence } from "framer-motion"
import { Plus, CheckCircle2, AlertTriangle, ArrowRight } from "lucide-react"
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
import { calendarDayOf } from "@/lib/calendar-date"
import { useDashboardWeek } from "./use-dashboard-week"
import { TodoSkeleton } from "@/components/todos/todo-skeleton"
import { StatusPanel } from "@/components/ui/status-panel"
import { Pagination } from "@/components/ui/pagination"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { NumberRoll } from "@/components/ui/number-roll"
import { WeekBars } from "@/components/ui/week-bars"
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

// The dock is fixed and only visible to hover-capable pointers. Keep it
// off the phone's initial request path, including when a mouse is attached later.
const KeyHintsDock = lazy(() => import("@/components/todos/keyboard-hints").then(m => ({ default: m.KeyHintsDock })))

function DashboardKeyHints({ hidden }: { hidden: boolean }) {
  const [canHover, setCanHover] = useState(false)
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return
    const query = window.matchMedia("(hover: hover)")
    const sync = () => setCanHover(query.matches)
    sync()
    query.addEventListener?.("change", sync)
    return () => query.removeEventListener?.("change", sync)
  }, [])

  return canHover ? <Suspense fallback={null}><KeyHintsDock hidden={hidden} /></Suspense> : null
}

const PageStats = lazy(() => import("./page-stats"))
const metricLink = "grid min-h-11 min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 rounded-md px-2 py-1 text-caption font-medium transition-[color,background-color,border-color,transform] duration-fast motion-safe:active:scale-[0.98] sm:px-3"
const closureLink = metricLink + " bg-paper/10 text-paper-muted hover:bg-paper/20 hover:text-paper active:bg-paper/25"
const sectionLink = "touch-target group flex items-center gap-1 rounded-sm text-paper underline decoration-transparent underline-offset-4 transition-colors duration-fast hover:decoration-current focus-visible:decoration-current active:text-paper-muted motion-reduce:transition-none"
const sectionArrow = "size-3.5 shrink-0 transition-transform duration-fast motion-safe:group-hover:translate-x-0.5 motion-safe:group-focus-visible:translate-x-0.5 motion-reduce:transition-none"
const FIRST_RUN_STORAGE_KEY = "planora-first-run"
const DUE_FILTERS = [
  { id: "overdue", label: "Overdue", tone: "bg-alert" },
  { id: "today", label: "Due today", tone: "bg-ink" },
  { id: "later", label: "Later", tone: "bg-ink-subtle" },
  { id: "undated", label: "No due date", tone: "bg-ink-faint" },
] as const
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

export default function DashboardPage() {
  const router = useRouter()
  const addToast = useToastStore(s => s.addToast)
  const isAuthenticated = useAuthStore(s => s.isAuthenticated)
  const clearAuth = useAuthStore(s => s.clearAuth)
  const hasHydrated = useAuthStore(s => s.hasHydrated)
  const user = useAuthStore(s => s.user)

  const [todos, setTodos] = useState<Todo[]>([])
  const { week, refresh: fetchStats, invalidate: invalidateStats, refreshOpen, stamp } = useDashboardWeek()
  const [retryingWeek, setRetryingWeek] = useState(false)
  const weekSummary = useRef<HTMLDivElement>(null)
  const returnToWeek = useRef(false)
  const listCalendar = useRef(stamp)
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
  const view = useRef({ page: 1, shown: 0, seq: 0, deleting: new Map<string, number>(), signal: undefined as AbortSignal | undefined })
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
  const editingRef = useRef(editingTodo)
  todosRef.current = todos
  editingRef.current = editingTodo
  const findTodo = useCallback((id: string) =>
    todosRef.current.find(t => t.id === id) ?? (editingRef.current?.id === id ? editingRef.current : undefined), [])

  // Smooth scroll to top when create panel collapses
  useCollapseScroll(isCreateOpen)
  // The editor's chunk, fetched before the first open (`useWarmEditor`).
  useWarmEditor()

  // Shared with every screen and read as soon as the session is restored (`use-categories.ts`).
  const { categories, status: categoryStatus, onCategoryCreated } = useCategories(isAuthenticated && hasHydrated && mounted)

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
  // The actor can also be this account on another device. Coalesce bursts,
  // including local echoes, into one silent refresh of both populations.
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
    invalidateStats()
    scheduleLiveSync()
  })
  useFeedSync(scheduleLiveSync)
  useEffect(() => {
    if (listCalendar.current === stamp) return
    listCalendar.current = stamp
    // Both client ordering and the server's page boundaries depend on the local calendar.
    setTodos(previous => previous.slice())
    void fetchTodos()
  }, [stamp, fetchTodos])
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

  const archive = week?.archive
  // The disabled retry loses focus and may disappear altogether on success.
  useEffect(() => {
    if (retryingWeek || !returnToWeek.current) return
    returnToWeek.current = false
    const summary = weekSummary.current
    if (!summary || document.activeElement !== document.body || document.visibilityState !== "visible") return
    const target = summary.querySelector<HTMLElement>("a, button:enabled") ?? summary
    target.focus({ preventScroll: true })
  }, [retryingWeek])
  // The list below also includes shared tasks. Never use that larger count as
  // a placeholder for the owner's sum while the four buckets are in flight.
  const activeStatsCount = archive ? DUE_FILTERS.reduce((n, item) => n + archive.open[item.id], 0) : totalCount
  const headlineKnown = !!archive || (week !== undefined && countsKnown)

  // Filter out tasks that are completed by the viewer (for shared/public tasks)
  const activeTodos = useMemo(() => {
    const filtered = todos.filter(t => t.isCompletedByViewer !== true)
    return sortTasks(filtered, user?.userId)
  }, [todos, user?.userId])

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
        refreshOpen()
      },
    })
  }, [actions, runUndoable, fetchTodos, refreshOpen, pageSize])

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
      if (calendarDayOf(saved.dueDate) !== calendarDayOf(findTodo(todoId)?.dueDate)) refreshOpen()
      const applyMerge = (t: Todo) =>
        t.id !== todoId ? t : { ...saved, authorName: t.authorName ?? authorNameOf(saved.userId) }
      setTodos(prev => prev.map(applyMerge))
    },
  )

  const handleSaveViewerPreference = useCallback((todoId: string, viewerCategoryId: string | null) => actions.saveViewerCategory(
    findTodo(todoId),
    viewerCategoryId,
    (fullTask, existing) => {
      const authorName = existing.authorName ?? authorNameOf(fullTask.userId)
      const enriched = authorName ? { ...fullTask, authorName } : fullTask
      setTodos(prev => prev.map(t => t.id === todoId ? { ...t, ...enriched } : t))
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
      setEditingTodo(prev => prev ? upd(prev) : prev)
    },
  ), [actions, findTodo, authorNameOf])

  const handleLeave = useCallback((todoId: string) => actions.stopWork(
    findTodo(todoId),
    (work) => {
      const upd = (t: Todo) => t.id !== todoId ? t : work.patch(t)
      setTodos(prev => prev.map(upd))
      // Reflect the change in the open branch modal (if any) WITHOUT closing it — leaving work
      // keeps the modal open so the "left the task" event is read in place (BranchFeed polls it in).
      setEditingTodo(prev => prev ? upd(prev) : prev)
    },
  ), [findTodo, actions])

  // The copy arrives with a silent re-read of the page. The editor shows a failure as its own line,
  // which here has always read "duplicate failed" rather than the server's message.
  const handleDuplicate = useCallback((todoId: string) =>
    actions.duplicate(todoId, () => { void fetchTodos(); refreshOpen() }).catch(() => {
      throw new Error("duplicate failed")
    }), [actions, fetchTodos, refreshOpen])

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
    if (todo && !view.current.signal?.aborted) refreshOpen()
    if (!hiding || view.current.signal?.aborted) return
    if (hideSettleRef.current) clearTimeout(hideSettleRef.current)
    hideSettleRef.current = setTimeout(() => {
      hideSettleRef.current = null
      void fetchTodos()
    }, HIDE_SETTLE_MS)
  }, [toggleVisibility, fetchTodos, refreshOpen])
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
    <div className="space-y-7 sm:space-y-10">
      {completion.dialog}
      <Enter
        as="section"
        tier="hero"
        at={DASH.overview}
        aria-label="Overview"
        className="rounded-xl border border-line bg-paper p-2 shadow-sm"
      >
        <div className="grid min-w-0 items-stretch gap-1 lg:grid-cols-[minmax(0,1.52fr)_minmax(22rem,1fr)]">
          <div className="min-w-0 self-center px-3 py-4 sm:px-6 sm:py-5">
            <Enter as="p" tier="text" at={DASH.label} className={FIELD_LABEL_CLASS}>Overview</Enter>
            <Enter
              as="h1"
              tier="text"
              at={DASH.headline}
              ready={headlineKnown || (todosLoaded && week !== undefined)}
              className="mt-2 text-balance text-title font-bold tracking-tight text-ink max-[375px]:min-h-[2lh] max-[375px]:content-center sm:text-display-sm"
            >
              {headlineKnown ? (
                <>
                  {archive ? "You own" : "You have"}{" "}
                  <span className="tabular-nums">
                    <NumberRoll value={activeStatsCount} announce />
                  </span>{" "}
                  {activeStatsCount === 1 ? "open task." : "open tasks."}
                </>
              ) : loading || week === undefined ? "Loading open tasks…" : "Open task count unavailable"}
            </Enter>
            {week === undefined ? (
              <>
                <p className="mt-4 text-caption text-ink-muted" role="status">Checking personal totals…</p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-hidden>
                  {DUE_FILTERS.map(item => <div key={item.id} className="h-20 rounded-lg bg-paper-sunken" />)}
                </div>
              </>
            ) : archive ? (
              <Enter tier="text" at={DASH.stats} className="mt-2">
                <p className="text-caption text-ink-muted">My visible top-level tasks</p>
                <div aria-hidden className="mt-5 flex h-2 gap-0.5 overflow-hidden rounded-full bg-paper-sunken">
                  {DUE_FILTERS.map(({ id, tone }) => archive.open[id] > 0 && (
                    <span key={id} className={cn("min-w-px rounded-full motion-safe:animate-fade-in motion-safe:transition-[flex-grow] duration-slow ease-emphasized", tone)}
                      style={{ flex: archive.open[id] }} />
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {DUE_FILTERS.map(({ id, label, tone }) => (
                    <Link
                      key={id}
                      href={`/insights?bucket=${id}`}
                      tabIndex={0}
                      prefetch={false}
                      className={cn(
                        "group flex min-h-20 min-w-0 flex-col justify-center gap-1 rounded-lg border px-2.5 py-2 text-caption font-medium transition-[background-color,border-color,transform] duration-fast motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.98] sm:px-3",
                        id === "overdue" && archive.open.overdue > 0
                          ? "border-alert/25 bg-alert-surface text-alert hover:border-alert"
                          : "border-line text-ink-muted hover:border-line-strong hover:bg-paper-sunken hover:text-ink",
                      )}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", id === "overdue" && !archive.open.overdue ? "bg-ink-faint" : tone)} />
                        {label}
                      </span>
                      <span className="flex w-full flex-wrap items-baseline justify-between gap-x-1">
                        <strong className={cn("text-title-sm tabular-nums", !(id === "overdue" && archive.open.overdue) && "text-ink")}>
                          <NumberRoll value={archive.open[id]} />
                        </strong>
                        {activeStatsCount > 0 && (
                          <span aria-hidden className="grid items-center justify-items-end tabular-nums">
                            <span className="col-start-1 row-start-1 transition-opacity duration-fast group-hover:opacity-0 group-focus-visible:opacity-0">
                              {Math.round(archive.open[id] * 100 / activeStatsCount)}%
                            </span>
                            <ArrowRight className="col-start-1 row-start-1 size-4 opacity-0 transition-[transform,opacity] duration-fast group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:-translate-x-1 motion-safe:group-hover:translate-x-0 motion-safe:group-focus-visible:translate-x-0" />
                          </span>
                        )}
                      </span>
                    </Link>
                  ))}
                </div>
              </Enter>
            ) : (
              <>
                <p className="mt-4 flex flex-wrap gap-x-2 text-caption text-ink-muted">
                  <span>On this page</span>·<span>Opens all tasks</span>
                </p>
                <Suspense fallback={<div className="mt-2 h-24 sm:h-11 lg:h-24 xl:h-11" />}>
                  <PageStats tasks={activeTodos} today={stamp.today} known={countsKnown} ready={todosLoaded}
                    at={DASH.stats} openTasks={() => router.push("/tasks")} />
                </Suspense>
              </>
            )}
          </div>

          <div className="min-w-0 rounded-lg bg-ink px-4 py-5 text-paper sm:px-6">
            <div ref={weekSummary} role="group" aria-label="Weekly stats" tabIndex={-1}
              className="min-h-44 min-w-0 rounded-md" aria-busy={week === undefined} data-dashboard-week="">
              <Enter as="p" tier="text" at={DASH.weekLabel}
                className={cn(FIELD_LABEL_CLASS, "flex flex-wrap items-center justify-between gap-x-2 gap-y-4 text-paper-muted max-[375px]:tracking-normal")}>
                {archive ? (
                  <>
                    <Link href="/insights" tabIndex={0} prefetch={false} className={sectionLink}>
                      Insights · 7 full days
                      <ArrowRight className={sectionArrow} aria-hidden="true" />
                    </Link>
                    <Link href="/focus" tabIndex={0} prefetch={false} className={sectionLink}>
                      Focus <ArrowRight className={sectionArrow} aria-hidden="true" />
                    </Link>
                  </>
                ) : "Last 7 days"}
              </Enter>
              {week === null ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 motion-safe:animate-fade-in">
                  <p role="status" className="text-body-sm text-paper-muted">
                    {retryingWeek ? "Retrying weekly stats…" : "Weekly stats unavailable"}
                  </p>
                  <Button size="sm" variant="secondary" className="h-auto min-h-11 whitespace-normal"
                    loading={retryingWeek}
                    onClick={async event => {
                      returnToWeek.current = document.activeElement === event.currentTarget
                      setRetryingWeek(true)
                      try { await fetchStats() } finally { setRetryingWeek(false) }
                    }}>
                    Retry weekly stats
                  </Button>
                </div>
              ) : week === undefined ? (
                <p className="mt-2 text-body-sm text-paper-muted">Loading weekly stats…</p>
              ) : (
                <>
                  <Enter as="p" tier="text" at={DASH.weekCount} className="mt-2 flex flex-wrap items-baseline gap-x-2">
                    <span className="text-display-sm font-bold tabular-nums text-paper">
                      <NumberRoll value={week.total} />
                    </span>
                    <span className="text-body-sm font-medium text-paper-muted">{archive ? "still closed" : "completed"}</span>
                    {week.chart && (
                      <span className="ml-auto text-caption font-medium tabular-nums text-paper-muted">
                        {week.chart.days.filter(day => day.closed > 0).length} of 7 days active
                      </span>
                    )}
                  </Enter>
                  {week.chart ? (
                    <WeekBars inverse interactive={!!archive} className="mt-2" entranceAt={DASH.week} chart={week.chart} />
                  ) : <p className="mt-3 text-caption text-paper-muted">Daily breakdown unavailable</p>}
                  {archive && (
                    <Enter tier="text" at={DASH.week} className="mt-3 grid grid-cols-2 gap-2 text-ink-muted">
                      <Link href={"/insights?bucket=closedDay&date=" + archive.untilExclusive} tabIndex={0} prefetch={false}
                        className={closureLink}>
                        Closed today <strong className="text-body-sm text-paper"><NumberRoll value={archive.closedToday} /></strong>
                      </Link>
                      <Link href="/insights?bucket=closedWithoutTime" tabIndex={0} prefetch={false}
                        aria-label={"Closed · No timestamp " + archive.closedWithoutTime} className={closureLink}>
                        No timestamp <strong className="text-body-sm text-paper"><NumberRoll value={archive.closedWithoutTime} /></strong>
                      </Link>
                    </Enter>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </Enter>

      <section ref={listStartRef} aria-labelledby="active-tasks-heading" aria-busy={!todosLoaded} className="space-y-4 sm:space-y-6">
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
          <p className="text-caption text-ink-muted">Including shared tasks</p>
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
      <DashboardKeyHints hidden={!!editingTodo || isCreateOpen} />

      <UndoBar pending={undoable.pending} onUndo={undoable.undo} onHold={undoable.hold} onRelease={undoable.release} onDismiss={undoable.settle} />

    </div>
  )
}
