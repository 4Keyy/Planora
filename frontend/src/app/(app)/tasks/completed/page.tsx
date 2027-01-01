"use client"

import Link from "next/link"
import { useEffect, useState, useCallback, useMemo, useRef } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft, CheckCircle2, History, CalendarSearch, AlertTriangle, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { readTaskPage } from "@/lib/task-pages"
import { describeError } from "@/lib/errors"
import { useAuthStore } from "@/store/auth"
import { Button } from "@/components/ui/button"
import { Todo, type UpdateTodoPayload, isTodoOwner } from "@/types/todo"
import { TodoCard } from "@/components/todos/todo-card"
import { TaskDeletionBadge } from "@/components/todos/task-deletion-badge"
import { MasonryColumns } from "@/components/ui/masonry-columns"
import { TASK_GRID_BREAKPOINTS, TASK_GRID_COLUMNS } from "@/lib/task-grid"
import { useToastStore } from "@/store/toast"
import { useCategories } from "@/hooks/use-categories"
// Edit modal mounts only when the user clicks a completed task. Lazy-loaded, from the one import
// `useWarmEditor` warms ahead of it (`components/todos/edit-todo-modal/lazy.tsx`).
import { LazyEditTodoModal as EditTodoModal } from "@/components/todos/edit-todo-modal/lazy"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { getTaskWeight } from "@/utils/sort-tasks"
import { TodoSkeleton } from "@/components/todos/todo-skeleton"
import { readHintSeen, writeHintSeen } from "@/utils/category-filter"
import { useCategoryFilter } from "@/hooks/use-category-filter"
import { canToggleCategoryFilter } from "@/lib/page-shortcuts"
import { CategoryFilterModal } from "@/components/todos/category-filter-modal"
import { QuickFilterBar } from "@/components/todos/quick-filter-bar"
import { DateFilterPopover } from "@/components/todos/date-filter-popover"
import { formatDueRange } from "@/components/todos/edit-todo-modal/utils"
import { buildCompletionWindow } from "@/utils/completion-window"
import { getDeletionCountdown, parseArchiveRetention, type ArchiveRetention } from "@/utils/deletion-countdown"
import { StatusPanel } from "@/components/ui/status-panel"
import { Pagination } from "@/components/ui/pagination"
import { PageHeader } from "@/components/layout/page-header"
import { Enter, SkeletonSwap } from "@/components/animated/entrance"
import { useTaskActionLock } from "../use-list-completion"
import { useListNavigation } from "@/hooks/use-list-navigation"
import { useAuthorNames } from "@/hooks/use-author-names"
import { useTaskModalAccess } from "@/hooks/use-task-modal-access"
import { useTaskActions } from "@/hooks/use-task-actions"
import { useTaskVisibility } from "@/hooks/use-task-visibility"
import { useWarmEditor } from "@/hooks/use-warm-editor"
import { rememberOrigin } from "@/lib/shared-origin"

const PAGE_SIZE = 20

/**
 * When each part of the archive arrives, in ms after the page starts — the way back, the
 * header line by line, the filter, then the cards in reading order (from their moment, or
 * when they load if that is later), and the pager under them.
 */
const COMPLETED_AT = {
  back: 0,
  header: 50,
  filter: 270,
  cards: 350,
  pager: 450,
} as const

export default function CompletedTasksPage() {
  const router = useRouter()
  const addToast = useToastStore((s) => s.addToast)
  const isAuthenticated = useAuthStore(s => s.isAuthenticated)
  const clearAuth = useAuthStore(s => s.clearAuth)
  const hasHydrated = useAuthStore(s => s.hasHydrated)
  const user = useAuthStore(s => s.user)

  const [todos, setTodos] = useState<Todo[]>([])
  const [retention, setRetention] = useState<ArchiveRetention>(null)
  const [now, setNow] = useState(() => new Date())
  // Shared with every screen and read as soon as the session is restored (`use-categories.ts`).
  const { categories, status: categoryStatus, reload: fetchCategories, onCategoryCreated } = useCategories(hasHydrated && isAuthenticated)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [totalCount, setTotalCount] = useState(0)
  const [editingTodo, setEditingTodo] = useState<Todo | null>(null)
  /** `E` opens the editor with the title already in edit mode; `Enter` and a click do not. */
  const [openInTitleEdit, setOpenInTitleEdit] = useState(false)
  const [deletingTodo, setDeletingTodo] = useState<Todo | null>(null)
  const { ids: filterCategoryIds, change: handleFilterChange, ready, error: categoryError } =
    useCategoryFilter(user?.userId, categories, categoryStatus)
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false)
  // Completion-date search — a single day or an interval ("when was it roughly finished?"). The
  // shape mirrors the estimated-completion date model (DueRange): a lone target day lives in `end`,
  // an interval fills both bounds with `start` ≤ `end`. Empty strings mean "no date filter".
  const [searchStart, setSearchStart] = useState("")
  const [searchEnd, setSearchEnd] = useState("")
  const hasDateFilter = !!(searchStart || searchEnd)
  const [hintDismissed, setHintDismissed] = useState(false)
  const hintDismissedRef = useRef<boolean>(false)
  // Friends' names on the page's tasks, read once per friend (`useAuthorNames`).
  const { enrich: enrichTodosWithAuthorNames, nameOf: authorNameOf } = useAuthorNames(user?.userId)
  // The archive only ever reopens, and every non-owner reopens their own completion.
  const actions = useTaskActions({
    viewerId: user?.userId,
    completion: { direction: "reopen", viewerPreference: "non-owner" },
    log: true,
  })
  // The editor's chunk, fetched before the first open (`useWarmEditor`).
  useWarmEditor()
  const todosRequest = useRef<AbortController | null>(null)
  const requestEpoch = useRef(0)

  // ── Category filter (mirrors /tasks: "F" hotkey + chip + per-user persistence) ──
  useEffect(() => {
    const seen = readHintSeen()
    setHintDismissed(seen)
    hintDismissedRef.current = seen
  }, [])

  useEffect(() => {
    setCurrentPage(1)
  }, [user?.userId])

  // A name/color refresh doesn't change the set of GUIDs sent to the server.
  const categoryKey = filterCategoryIds.join(",")
  const query = useMemo(() => ready ? {
    page: currentPage, start: searchStart, end: searchEnd, userId: user?.userId, categoryKey,
  } : null, [ready, currentPage, searchStart, searchEnd, user?.userId, categoryKey])
  const queryRef = useRef(query)
  queryRef.current = query
  const [loaded, setLoaded] = useState<typeof query>(null)
  const loadedRef = useRef(loaded)
  loadedRef.current = loaded
  const hasLoadedTodos = !!query && !!loaded && loaded.userId === query.userId && loaded.categoryKey === categoryKey

  // One timer for the page. A badge can change at midnight or when its window
  // ends during the day, even if the user never reloads the archive.
  useEffect(() => {
    if (!hasLoadedTodos || typeof retention !== "number" || !todos.length) return
    const midnight = new Date(now)
    midnight.setHours(24, 0, 0, 0)
    let next = midnight.getTime()
    for (const todo of todos) {
      const countdown = getDeletionCountdown(todo.completedAt, retention, now)
      if (countdown && !countdown.expired) next = Math.min(next, countdown.eligibleAt.getTime())
    }
    const timer = setTimeout(() => setNow(new Date()), Math.max(1, next - Date.now()))
    return () => clearTimeout(timer)
  }, [hasLoadedTodos, retention, todos, now])

  const changingResults = hasLoadedTodos && (
    loaded.page !== currentPage || loaded.start !== searchStart || loaded.end !== searchEnd
  )

  // The write lock ends even on failure. Only successful writes need a subsequent
  // archive read before their old cards can accept commands again.
  const completion = useTaskActionLock()
  const [awaitingRefresh, setAwaitingRefresh] = useState<ReadonlySet<string>>(new Set())
  // A memoized card can keep a callback across a filter change or finish its animation late.
  const actionable = useRef<Todo[]>([])
  actionable.current = hasLoadedTodos && !changingResults && !error
    ? todos.filter(todo => !awaitingRefresh.has(todo.id))
    : []
  const findActionable = (id: string) => actionable.current.find(todo => todo.id === id)

  // A catalog update can also remove a selected category while on a later page.
  const [previousKey, setPreviousKey] = useState(categoryKey)
  if (previousKey !== categoryKey) {
    setPreviousKey(categoryKey)
    setCurrentPage(1)
  }

  useEffect(() => {
    if (hintDismissed) return
    const t = setTimeout(() => {
      setHintDismissed(true)
      hintDismissedRef.current = true
      writeHintSeen()
    }, 7000)
    return () => clearTimeout(t)
  }, [hintDismissed])

  // Press "F" — toggle the category filter modal (ignored while typing).
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!canToggleCategoryFilter(e, isCategoryModalOpen)) return
      e.preventDefault()
      setIsCategoryModalOpen(prev => !prev)
      if (!hintDismissedRef.current) {
        setHintDismissed(true)
        hintDismissedRef.current = true
        writeHintSeen()
      }
    }
    window.addEventListener("keydown", handler, true)
    return () => window.removeEventListener("keydown", handler, true)
  }, [isCategoryModalOpen])

  // Picking a completion-date window restarts paging at 1 so results aren't stranded on an
  // out-of-range page; the request effect observes the window and page together.
  const handleDateRangeChange = useCallback((start: string | null, end: string | null) => {
    setSearchStart(start ?? "")
    setSearchEnd(end ?? "")
    setCurrentPage(1)
  }, [])

  const clearDateFilter = useCallback(() => {
    setSearchStart("")
    setSearchEnd("")
    setCurrentPage(1)
  }, [])


  // Read current criteria even when a memoized card retains an older mutation callback.
  const fetchCompletedTodos = useCallback(async (membershipChanged = false) => {
    const request = queryRef.current
    if (!request) return
    const epoch = ++requestEpoch.current
    todosRequest.current?.abort()
    const controller = new AbortController()
    todosRequest.current = controller
    const { page, start, end, categoryKey } = request
    const isCurrent = () => !controller.signal.aborted && epoch === requestEpoch.current && request === queryRef.current
    setLoading(true)
    setError(null)

    try {
      // Translate the selected day(s) into an inclusive UTC instant window (pure + unit-tested in
      // utils/completion-window): a single pick lives in `searchEnd`, an interval fills both, and the
      // bounds are widened to the user's local day edges so "20 Jun" matches everything finished that
      // day regardless of the stored UTC time-of-day.
      const ids = categoryKey ? categoryKey.split(",") : []
      const params: Record<string, string | number | boolean | string[]> = {
        pageNumber: page,
        pageSize: PAGE_SIZE,
        isCompleted: true,
        ...buildCompletionWindow(start, end),
      }

      if (ids.length === 1) params.categoryId = ids[0]
      if (ids.length > 1) params.categoryIds = ids
      const res = await readTaskPage({
        params, paramsSerializer: { indexes: null }, signal: controller.signal,
      }, isCurrent)
      if (!isCurrent()) return

      const items = res.data.items ?? []
      const enriched = await enrichTodosWithAuthorNames(items)
      if (!isCurrent()) return

      setTodos(enriched)
      setRetention(parseArchiveRetention(res.headers?.["x-completed-task-retention"]))
      setNow(new Date())
      setTotalCount(res.data.totalCount ?? 0)
      setLoaded(request)
      // Each successful write starts a newer request, superseding all earlier reads.
      setAwaitingRefresh(new Set())
    } catch (err) {
      if (!isCurrent()) return
      console.error("Failed to fetch completed todos:", describeError(err))
      const message = err instanceof Error ? err.message : "Failed to load completed tasks"
      const previous = loadedRef.current
      // Keep a failed reconciliation's current results, but never label old results
      // with a new page or date window that failed to load.
      if (!membershipChanged && previous && previous.userId === request.userId && previous.categoryKey === categoryKey &&
        previous.page === page && previous.start === start && previous.end === end) {
        addToast({ type: "error", title: "Couldn't refresh completed tasks", description: message })
      } else {
        setError(message)
      }
    } finally {
      if (isCurrent()) {
        setLoading(false)
        todosRequest.current = null
      }
    }
  }, [enrichTodosWithAuthorNames, addToast])

  useEffect(() => {
    if (!hasHydrated) return

    if (!isAuthenticated || !useAuthStore.getState().isTokenValid()) {
      clearAuth()
      router.replace("/auth/login")
      return
    }

    if (!query) return
    void fetchCompletedTodos()
    return () => todosRequest.current?.abort()
  }, [isAuthenticated, hasHydrated, router, fetchCompletedTodos, clearAuth, query])

  useEffect(() => {
    if (loading || error || !query || loaded !== query) return

    if (totalCount === 0) {
      if (currentPage !== 1) setCurrentPage(1)
      return
    }

    const pages = Math.ceil(totalCount / PAGE_SIZE)
    if (currentPage > pages) {
      setCurrentPage(pages)
      return
    }

    if (todos.length === 0 && currentPage > 1) {
      setCurrentPage(currentPage - 1)
    }
  }, [loading, error, query, loaded, totalCount, currentPage, todos.length])

  useTaskModalAccess(editingTodo, user?.userId, id => {
    setEditingTodo(null)
    setTodos(prev => prev.filter(t => t.id !== id))
    void fetchCompletedTodos(true)
  })

  const reconcile = (id: string) => {
    setAwaitingRefresh(previous => new Set(previous).add(id))
    return fetchCompletedTodos()
  }

  // A viewer reopens THEIR OWN completion (clears CompletedByViewer); the owner reopens the task
  // globally. Either is refused once the AUTHOR has completed the whole task — then it is closed
  // for everyone and the only path forward is to duplicate it (`useTaskActions`, `reopen` rules).
  const handleComplete = (todoId: string) =>
    actions.complete(findActionable(todoId), () => reconcile(todoId))

  // The copy is active, so it is not on this page: the notice says where it went.
  const handleDuplicate = (todoId: string) => actions.duplicate(todoId)

  const requestDelete = (id: string) => {
    const todo = findActionable(id)
    if (todo && !completion.pending.has(id) && isTodoOwner(todo, user?.userId)) setDeletingTodo(todo)
  }

  // ConfirmDialog closes this prompt synchronously. A later prompt belongs to another action.
  const confirmDelete = () => {
    const todo = deletingTodo && findActionable(deletingTodo.id)
    if (!todo) return
    void completion.run([todo.id], () => actions.remove(todo, () => reconcile(todo.id)))
  }

  // Keep the row available for subsequent autosaves while the editor is open.
  // On close, let the server refill this page and recompute the count.
  const [categoryEdit, setCategoryEdit] = useState<typeof query>(null)
  useEffect(() => {
    if (!categoryEdit || editingTodo) return
    setCategoryEdit(null)
    if (categoryEdit === query) void fetchCompletedTodos(true)
  }, [categoryEdit, editingTodo, query, fetchCompletedTodos])

  // Autosave path: keep the modal open and quiet; the in-modal indicator confirms the save, and a
  // failure reaches it.
  const handleUpdate = (todoId: string, payload: UpdateTodoPayload) => actions.save(
    todos.find((t) => t.id === todoId),
    payload,
    (saved, existing) => {
      if (query?.categoryKey && existing.categoryId !== saved.categoryId) setCategoryEdit(query)
      const authorName = existing.authorName ?? authorNameOf(saved.userId)
      setTodos((prev) => prev.map((t) => (t.id === todoId ? { ...saved, authorName } : t)))
    },
  )

  const handleSaveViewerPreference = useCallback((todoId: string, viewerCategoryId: string | null) => actions.saveViewerCategory(
    todos.find((t) => t.id === todoId),
    viewerCategoryId,
    (fullTask, existing) => {
      if (query?.categoryKey && existing.categoryId !== viewerCategoryId) setCategoryEdit(query)
      const authorName = existing.authorName ?? authorNameOf(fullTask.userId)
      const enriched = authorName ? { ...fullTask, authorName } : fullTask
      setTodos((prev) => prev.map((t) => (t.id === todoId ? { ...t, ...enriched } : t)))
    },
  ), [todos, actions, authorNameOf, query])

  // Hiding and opening a task, as every list does it (`useTaskVisibility`).
  const visibility = useTaskVisibility({
    find: findActionable,
    update: (id, change) => setTodos(prev => prev.map(t => t.id === id ? change(t) : t)),
    viewerId: user?.userId,
    authorName: authorNameOf,
    onError: () => addToast({ type: "error", title: "Couldn't update task visibility" }),
  })
  const handleToggleHidden = visibility.toggle

  const totalPages = Math.ceil(totalCount / PAGE_SIZE)

  // ── The keyboard ───────────────────────────────────────────────────────────
  /*
   * The archive's cards answer the same keys as every other list of cards: `J`/`K` move,
   * Enter opens, `E` opens into the title, Space reopens (the card's own circle does the
   * same), Delete asks first, as the card's own delete does here. Finished cards show no
   * priority, so the number keys pass them by; and there is no bulk action to select for.
   */
  const navIds = useMemo(() => hasLoadedTodos && !error ? todos.map(t => t.id) : [], [todos, hasLoadedTodos, error])
  const openTask = (id: string, trigger: "click" | "Enter" | "E") => {
    const todo = findActionable(id)
    if (!todo || completion.pending.has(id)) return
    if (trigger !== "click") rememberOrigin(nav.getRowNode(id))
    setOpenInTitleEdit(trigger === "E")
    setEditingTodo(todo)
  }
  const nav = useListNavigation({
    ids: navIds,
    enabled: !changingResults && !editingTodo && !deletingTodo && !isCategoryModalOpen,
    selection: false,
    onActivate: (id) => openTask(id, "Enter"),
    onEdit: (id) => openTask(id, "E"),
    onToggleComplete: (id) => {
      if (findActionable(id)) void completion.run([id], () => handleComplete(id))
    },
    onDelete: requestDelete,
  })

  return (
    <div className="space-y-4 sm:space-y-6" aria-busy={!categoryError && (!query || loading)}>
      <div>
        <Enter tier="chip" at={COMPLETED_AT.back} className="-ml-2 mb-3 w-fit sm:mb-4">
          <Button asChild variant="ghost" size="sm" className="min-h-11 px-2 motion-reduce:active:scale-100">
            <Link href="/tasks">
              <ArrowLeft className="size-4 duration-fast motion-safe:transition-transform motion-safe:group-hover:-translate-x-0.5 motion-safe:group-focus-visible:-translate-x-0.5" aria-hidden="true" />
              Back to tasks
            </Link>
          </Button>
        </Enter>
        <PageHeader
          entranceAt={COMPLETED_AT.header}
          // Keep the same footprint during the initial read and a filter change.
          // Neither a guessed zero nor the old count describes the incoming page.
          actionsReady={hasLoadedTodos && !error}
          eyebrow="Archive"
          title="Completed tasks"
          description={hasLoadedTodos && !error && !categoryError && retention === "paused"
            ? "Automatic cleanup is paused. You can still restore or copy a task."
            : "Everything you have finished, newest first. Restore a task or copy it to start again."}
          actions={error || categoryError ? null : !hasLoadedTodos ? (
            <div aria-hidden="true" className="h-9 w-44 rounded-full bg-paper-sunken" />
          ) : (
            <div className="flex min-h-9 min-w-44 items-center justify-center gap-2 rounded-full border border-line bg-paper px-3.5 py-1 text-body-sm">
              {changingResults ? (
                <span role="status" className="inline-flex items-center gap-2 font-semibold text-ink-muted">
                  <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
                  <span aria-hidden="true">Updating…</span>
                  <span className="sr-only">Updating completed tasks…</span>
                </span>
              ) : (
                <>
                  <History className="size-4 text-ink-muted" aria-hidden="true" />
                  <span className="text-body-sm font-bold tabular-nums text-ink">{totalCount}</span>
                  <span className="text-body-sm font-semibold text-ink-muted">completed</span>
                </>
              )}
            </div>
          )}
        />
      </div>

      {/* Quick Filter plate — the applied-filter summary lives inside it (shared with /tasks). The
          completion-date filter is embedded *into* the plate via the dateControl slot: it opens as a
          floating popover, so it never grows the plate or pushes the page down. Shown only when there
          is something to search (any completed task, or a window already applied).

          NOT gated on `!loading`: the bar is a control surface, not results. Gating it on loading
          unmounted it on every refetch — including the one a date pick triggers — which destroyed the
          date popover's open state, so the calendar snapped shut after the first pick instead of
          waiting for the second. Keep the same plate even when categories arrive late or empty. */}
        <Enter tier="panel" at={COMPLETED_AT.filter} className="relative z-30">
          <QuickFilterBar
            categories={categories}
            selectedIds={categoryStatus === "ready" ? filterCategoryIds : []}
            onOpen={() => setIsCategoryModalOpen(true)}
            onClear={() => handleFilterChange([])}
            dateControl={
              (hasLoadedTodos && totalCount > 0) || hasDateFilter || categoryKey ? (
                <DateFilterPopover
                  start={searchStart}
                  end={searchEnd}
                  onChange={handleDateRangeChange}
                  onClear={clearDateFilter}
                />
              ) : !hasLoadedTodos && !categoryError && !error ? (
                // The date control occupies a separate row on phones. Reserve it on the first read.
                <span aria-hidden="true" className="h-11 sm:hidden" />
              ) : undefined
            }
          />
        </Enter>

      <SkeletonSwap
        loading={!categoryError && !hasLoadedTodos && !error}
        skeleton={
          <MasonryColumns
            items={[...Array(PAGE_SIZE)].map((_, i) => ({ id: `completed-skeleton-${i}` }))}
            getKey={(item) => item.id}
            renderItem={() => <TodoSkeleton completed />}
            columns={TASK_GRID_COLUMNS}
            breakpoints={TASK_GRID_BREAKPOINTS}
          />
        }
      >
        {categoryError ? (
          <StatusPanel
            tone="alert"
            title="Couldn't load categories"
            description="Retry to use your saved filter or clear it to see all categories."
            action={{ label: "Retry categories", onClick: fetchCategories }}
            secondaryAction={{ label: "Clear category filter", onClick: () => handleFilterChange([]) }}
          />
        ) : error ? (
          <Enter tier="panel" at={COMPLETED_AT.cards}>
            <StatusPanel
              tone="alert"
              icon={AlertTriangle}
              title="Couldn't load your completed tasks"
              description={error}
              action={{ label: "Try again", onClick: () => void fetchCompletedTodos() }}
            />
          </Enter>
        ) : totalCount === 0 ? (
          <Enter tier="panel" at={COMPLETED_AT.cards}>
            {categoryKey ? (
              <StatusPanel
                icon={CalendarSearch}
                title="No completed tasks in these categories"
                description={hasDateFilter ? "Try a wider date range or clear the category filter." : "Choose other categories or clear the filter."}
                action={{ label: "Show all categories", onClick: () => handleFilterChange([]) }}
              />
            ) : hasDateFilter ? (
              <StatusPanel
                icon={CalendarSearch}
                title="No tasks finished in this period"
                description={`Nothing was completed ${formatDueRange(searchStart, searchEnd)}. Try a wider range.`}
                action={{ label: "Clear date filter", onClick: clearDateFilter }}
              />
            ) : (
              <StatusPanel
                icon={CheckCircle2}
                title="No completed tasks yet"
                description="Finish a task and it will appear here."
                action={{ label: "Go to active tasks", href: "/tasks" }}
              />
            )}
          </Enter>
        ) : (
          <>
            <MasonryColumns
              items={todos}
              getKey={(todo) => todo.id}
              getItemWeight={getTaskWeight}
              columns={TASK_GRID_COLUMNS}
              breakpoints={TASK_GRID_BREAKPOINTS}
              entranceAt={COMPLETED_AT.cards}
              renderItem={(todo) => (
                <div>
                  <div
                    inert={changingResults || awaitingRefresh.has(todo.id) || completion.pending.has(todo.id)}
                    className={cn("motion-safe:transition-opacity motion-safe:duration-fast",
                      (changingResults || awaitingRefresh.has(todo.id)) && "opacity-60")}
                  >
                    <TodoCard
                      todo={todo}
                      variant="completed"
                      rowProps={nav.getRowProps(todo.id)}
                      {...completion.cardProps(todo.id)}
                      onComplete={() => handleComplete(todo.id)}
                      onDelete={() => requestDelete(todo.id)}
                      onEdit={() => openTask(todo.id, "click")}
                      onToggleHidden={() => handleToggleHidden(todo.id)}
                    />
                    {!awaitingRefresh.has(todo.id) && typeof retention === "number" && (
                      <TaskDeletionBadge
                        completedAt={todo.completedAt}
                        retentionDays={retention}
                        now={now}
                        personal={todo.isCompletedByViewer === true && !todo.ownerCompleted}
                        className="ml-1 mt-2 min-h-6 max-w-full py-1"
                      />
                    )}
                  </div>
                  {awaitingRefresh.has(todo.id) && !changingResults && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-paper-sunken px-3 py-1 text-body-sm text-ink-muted">
                      <span role="status">
                        <span className="sr-only">{todo.title}. </span>
                        Waiting for archive refresh
                      </span>
                      {!loading && (
                        <Button variant="ghost" size="sm" className="min-h-11 motion-reduce:active:scale-100" onClick={() => void fetchCompletedTodos()}>
                          Retry refresh
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
            />

          </>
        )}
      </SkeletonSwap>

      {/* Outside the loading branch: the pager stays mounted while the next page loads,
          so the button just pressed keeps keyboard focus instead of unmounting under it. */}
      {hasLoadedTodos && !error ? (
        <Pagination
          entranceAt={COMPLETED_AT.pager}
          className="py-1"
          page={currentPage}
          totalPages={totalPages}
          onChange={(page) => {
            setCurrentPage(Math.min(totalPages, Math.max(1, page)))
            const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
            window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" })
          }}
        />
      ) : null}

      {editingTodo && (
        <EditTodoModal
          todo={editingTodo}
          categories={categories}
          openInTitleEdit={openInTitleEdit}
          onClose={() => setEditingTodo(null)}
          onSave={(payload) => handleUpdate(editingTodo.id, payload)}
          onSaveViewerPreference={(payload) => handleSaveViewerPreference(editingTodo.id, payload.viewerCategoryId)}
          onCreateCategory={onCategoryCreated}
          onCompleteTask={isTodoOwner(editingTodo, user?.userId)
            ? () => completion.run([editingTodo.id], () => handleComplete(editingTodo.id))
            : undefined}
          onDuplicate={() => handleDuplicate(editingTodo.id)}
          onDescriptionChange={(desc) => {
            setTodos((prev) => prev.map(t => t.id === editingTodo.id ? { ...t, description: desc } : t))
            setEditingTodo(prev => prev?.id === editingTodo.id ? { ...prev, description: desc } : prev)
          }}
        />
      )}

      <ConfirmDialog
        isOpen={!!deletingTodo}
        onClose={() => setDeletingTodo(null)}
        onConfirm={confirmDelete}
        title="Delete Task?"
        description={`Are you sure you want to delete "${deletingTodo?.title}"? This action cannot be undone.`}
        confirmText="Delete Task"
      />

      <CategoryFilterModal
        isOpen={isCategoryModalOpen}
        onClose={() => setIsCategoryModalOpen(false)}
        categories={categories}
        selected={filterCategoryIds}
        onChange={handleFilterChange}
      />
    </div>
  )
}
