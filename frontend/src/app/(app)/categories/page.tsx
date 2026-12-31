"use client"

import { useEffect, useMemo, useRef, useState, useCallback } from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence } from "framer-motion"
import { Plus, Folder } from "lucide-react"
import { api, parseApiResponse, type ApiResponse } from "@/lib/api"
import { sessionSignal } from "@/lib/session-epoch"
import { readCategoryCounts } from "@/lib/task-pages"
import { useAuthStore } from "@/store/auth"
import { Button } from "@/components/ui/button"
import { useToastStore } from "@/store/toast"
import type { Category } from "@/types/category"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { StatusPanel } from "@/components/ui/status-panel"
import { PageHeader } from "@/components/layout/page-header"
import { CategoryCard } from "@/components/categories/category-card"
import { CategoryCardSkeleton } from "@/components/categories/category-card-skeleton"
import type { CategoryFormData } from "@/components/categories/category-dialog"
import { useWarmEditor } from "@/hooks/use-warm-editor"
import { Enter, SkeletonSwap } from "@/components/animated/entrance"
import { forgetOrigin, rememberOrigin } from "@/lib/shared-origin"
import { canHandleCreateShortcut } from "@/lib/create-task-request"
import { describeError } from "@/lib/errors"
import { setCachedCategories, useCategories } from "@/hooks/use-categories"

/**
 * When the page's parts arrive, in ms after it starts: the header line by line, then the
 * cards in reading order — from their moment, or from when they load if that is later.
 */
const CATEGORIES_AT = {
  header: 0,
  cards: 230,
} as const

// Keep the full editor and task picker out of the grid's first render. The import
// is shared by idle warm-up and both dialogs, so a warm open has no suspense delay.
type SheetModule = typeof import("@/components/categories/category-dialog")
let sheetModule: SheetModule | undefined
const loadSheet = () => import("@/components/categories/category-dialog").then(mod => {
  sheetModule = mod
  return mod
})

export default function CategoriesPage() {
  const viewerId = useAuthStore(s => s.user?.userId ?? null)
  return <CategoriesWorkspace key={viewerId} viewerId={viewerId} />
}

function CategoriesWorkspace({ viewerId }: { viewerId: string | null }) {
  const router = useRouter()
  const addToast = useToastStore((s) => s.addToast)
  const isAuthenticated = useAuthStore(s => s.isAuthenticated)
  const clearAuth = useAuthStore(s => s.clearAuth)
  const hasHydrated = useAuthStore(s => s.hasHydrated)

  const { categories, status, reload, onCategoryCreated } = useCategories(Boolean(viewerId) && isAuthenticated && hasHydrated)
  const [counts, setCounts] = useState(() => ({ ready: false, byId: new Map<string, number>() }))
  const loading = status === "loading"
  const mounted = useRef(false)
  const session = sessionSignal()
  // The shared list outlives this page, but never the session that sent the write.
  const isCurrentSession = () => !session.aborted && useAuthStore.getState().user?.userId === viewerId
  const isActivePage = () => mounted.current && isCurrentSession()

  // UI state
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [editingCategory, setEditingCategory] = useState<Category | null>(null)
  const [deletingCategory, setDeletingCategory] = useState<Category | null>(null)
  useWarmEditor(loadSheet)
  const [editor, setEditor] = useState<SheetModule>()
  const CategoryDialog = (editor ?? sheetModule)?.CategoryDialog
  const opening = !CategoryDialog && (isCreateOpen || !!editingCategory)
  useEffect(() => {
    if (!opening) return
    let active = true
    const cancel = () => {
      active = false
      setIsCreateOpen(false)
      setEditingCategory(null)
      forgetOrigin()
    }
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") cancel() }
    window.addEventListener("keydown", escape)
    void loadSheet().then(mod => {
      if (active && !session.aborted) setEditor(mod)
    }, () => {
      if (!active || session.aborted) return
      cancel()
      addToast({ type: "error", title: "Couldn't open the category. Try again." })
    })
    return () => {
      active = false
      window.removeEventListener("keydown", escape)
    }
  }, [opening, session, addToast])
  // A queued autosave can outlive both its editor and the DELETE response.
  const deletions = useRef(new Map<string, "pending" | "deleted">())
  const hasLoadedGrid = useRef(false)
  useEffect(() => {
    if (!loading) hasLoadedGrid.current = true
  }, [loading])

  /**
   * The new-category sheet grows out of whatever opened it — the button, when it was pressed —
   * and from the centre for `C`, which has no place on the page.
   */
  const openCreate = useCallback((from?: HTMLElement | null) => {
    if (from) rememberOrigin(from)
    else forgetOrigin()
    setIsCreateOpen(true)
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (status === "error") addToast({ type: "error", title: "Couldn't load categories" })
  }, [status, addToast])

  // Press "C" — open create modal
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!canHandleCreateShortcut(e)) return
      if (isCreateOpen || editingCategory || deletingCategory) return
      e.preventDefault()
      openCreate(null)
    }
    window.addEventListener("keydown", handler, true)
    return () => window.removeEventListener("keydown", handler, true)
  }, [isCreateOpen, editingCategory, deletingCategory, openCreate])

  /**
   * Initialize on mount
   */
  useEffect(() => {
    if (!hasHydrated) return

    // Check authentication
    if (!isAuthenticated || !useAuthStore.getState().isTokenValid()) {
      clearAuth()
      router.replace("/auth/login")
      return
    }

    const controller = new AbortController()
    // Counts are optional. A slow or failed request must not block editing.
    void readCategoryCounts(controller.signal)
      .then(({ data }) => {
        if (controller.signal.aborted) return
        const snapshot = new Map(data.map(c => [c.categoryId, c.openCount]))
        // The editor can finish a newer read while this initial snapshot is in flight.
        setCounts(prev => ({
          ready: true,
          byId: !prev.ready && prev.byId.size ? new Map([...snapshot, ...prev.byId]) : snapshot,
        }))
      })
      .catch(() => {})
    return () => controller.abort()
  }, [isAuthenticated, hasHydrated, router, clearAuth])

  /**
   * Create new category
   */
  const handleCreate = async (data: CategoryFormData) => {
    try {
      const res = await api.post<ApiResponse<Category>>("/categories/api/v1/categories", {
        name: data.name,
        description: data.description || null,
        color: data.color,
        icon: data.icon,
        displayOrder: 0,
      })
      await onCategoryCreated(parseApiResponse<Category>(res.data))
    } catch (error) {
      if (!isActivePage()) return
      console.error("Failed to create category:", describeError(error))
      addToast({ type: "error", title: "Couldn't create category" })
      // The sheet stays open with what was typed, and says so.
      throw error
    }
    if (isActivePage()) addToast({ type: "success", title: "Category created" })
  }

  /**
   * Autosave an edit to the open category. Called by the modal on every committed
   * change (debounced), so it stays quiet on success and updates the grid after the PUT
   * rather than refetching per keystroke. Errors are toasted and re-thrown so the modal's
   * AutosaveIndicator can show the failed state and retry on the next change.
   */
  const handleEdit = async (data: CategoryFormData) => {
    // A final write can wait behind a previous PUT, even past navigation or logout.
    if (!editingCategory || !isCurrentSession()) return
    const id = editingCategory.id
    const deleted = () => deletions.current.get(id) === "deleted"
    if (deleted()) return

    try {
      const response = await api.put<ApiResponse<Category>>(
        `/categories/api/v1/categories/${id}`,
        {
          name: data.name,
          // UpdateCategory treats null as unchanged. An empty string clears the field.
          description: data.description,
          color: data.color,
          icon: data.icon,
        }
      )
      if (!isCurrentSession() || deleted()) return
      const saved = parseApiResponse<Category>(response.data)
      const descriptionChanged = data.description !== (editingCategory.description ?? "")
      if ((descriptionChanged || saved?.id) && (saved?.id !== id || saved.description !== data.description)) {
        throw new Error("Category update did not confirm the requested description")
      }
      setCachedCategories((prev) =>
        prev.map((c) =>
          c.id === id
            ? { ...c, name: data.name, description: data.description, color: data.color, icon: data.icon }
            : c
        )
      )
    } catch (error) {
      if (!isActivePage() || deleted()) return
      console.error("Failed to update category:", describeError(error))
      addToast({ type: "error", title: "Couldn't save category" })
      throw error
    }
  }

  /**
   * Delete category
   */
  const confirmDelete = async () => {
    if (!deletingCategory || !isCurrentSession()) return
    const { id } = deletingCategory
    if (deletions.current.has(id)) return
    deletions.current.set(id, "pending")

    try {
      await api.delete(`/categories/api/v1/categories/${id}`)
    } catch (error) {
      deletions.current.delete(id)
      if (!isActivePage()) return
      console.error("Failed to delete category:", describeError(error))
      addToast({ type: "error", title: "Couldn't delete category" })
      return
    }
    deletions.current.set(id, "deleted")
    if (!isCurrentSession()) return
    setCachedCategories(prev => prev.filter(c => c.id !== id))
    if (!mounted.current) return
    // The confirmation closed on submit. A different editor may now be open.
    setEditingCategory(current => current?.id === id ? null : current)
    setDeletingCategory(current => current?.id === id ? null : current)
    addToast({ type: "success", title: "Category deleted" })
    router.refresh()
  }

  // Keep the grid stable while a dialog opens or closes. Otherwise Motion
  // measures every card for a layout change even though none has moved.
  const grid = useMemo(() => (
    // The presence wraps the cards, not the grid: wrapped round the grid it had one child
    // that never left, so a deleted category vanished in a frame while its neighbours
    // glided. `relative` is the offset parent a leaving card is pinned to.
    <div className="relative grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      <AnimatePresence mode="popLayout">
        {categories.map((category, index) => (
          <CategoryCard
            key={category.id}
            category={category}
            taskCount={counts.ready ? counts.byId.get(category.id) ?? 0 : undefined}
            onEdit={() => setEditingCategory(category)}
            onDelete={() => setDeletingCategory(category)}
            entrance={{ at: CATEGORIES_AT.cards, index: hasLoadedGrid.current ? 0 : index }}
          />
        ))}
      </AnimatePresence>
    </div>
  ), [categories, counts])

  return (
    <div className="space-y-6">
      {/* Stacked on phones rather than wrapped: as a `flex-wrap` row at 390px the action
          started beside the title and dropped below it once the title block had its final
          height — an 84px jump that put this route's CLS at 0.129. */}
      <PageHeader
        entranceAt={CATEGORIES_AT.header}
        eyebrow="Workspace"
        title="Categories"
        // Constant on purpose: a count here grew the sentence by a line after the list
        // arrived and pushed the full-width button down on a phone — a layout shift decided
        // by data. The grid below is the count.
        description="Group tasks the way you think about them."
        actions={
          // The shortcut hint is visual; `aria-keyshortcuts` carries it to assistive tech,
          // so the button is not announced as "New category c".
          <Button onClick={(e) => openCreate(e.currentTarget)} aria-keyshortcuts="c" className="w-full sm:w-auto">
            <Plus className="h-4 w-4" aria-hidden="true" />
            New category
            <kbd
              aria-hidden="true"
              className="hidden rounded-sm border border-paper/20 bg-paper/10 px-1.5 font-sans text-caption font-semibold text-paper/80 md:inline"
            >
              C
            </kbd>
          </Button>
        }
      />

      {/* Category grid */}
      <SkeletonSwap
        loading={loading}
        skeleton={
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {[...Array(4)].map((_, i) => (
              <CategoryCardSkeleton key={i} showTaskCount />
            ))}
          </div>
        }
      >
        {status === "error" ? (
          <StatusPanel title="Couldn't load categories" tone="alert" action={{ label: "Retry", onClick: reload }} />
        ) : categories.length === 0 ? (
          <Enter tier="panel" at={CATEGORIES_AT.cards}>
            <StatusPanel
              icon={Folder}
              title="No categories yet"
              description="Categories group tasks the way you think about them: home, work, a trip."
              action={{ label: "Create a category", onClick: () => openCreate(null) }}
            />
          </Enter>
        ) : (
          grid
        )}
      </SkeletonSwap>

      {/* The two sheets: one for a new category, one for an existing one. */}
      {opening && <p role="status" className="sr-only">Opening category…</p>}
      {CategoryDialog && <>
      <CategoryDialog
        mode="create"
        open={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onSave={handleCreate}
      />

      <CategoryDialog
        mode="edit"
        open={!!editingCategory}
        category={editingCategory}
        onClose={() => setEditingCategory(null)}
        onSave={handleEdit}
        onDelete={() => editingCategory && setDeletingCategory(editingCategory)}
        onOpenCount={(id, openCount) =>
          setCounts(prev => {
            // Only a completed snapshot can imply zero for an absent ID.
            const known = prev.byId.get(id) ?? (prev.ready ? 0 : undefined)
            if (known === openCount) return prev
            return { ...prev, byId: new Map(prev.byId).set(id, openCount) }
          })
        }
      />

      </>}

      {/* Delete confirmation */}
      <ConfirmDialog
        isOpen={!!deletingCategory}
        onClose={() => setDeletingCategory(null)}
        onConfirm={confirmDelete}
        title="Delete Category?"
        description={`Are you sure you want to delete "${deletingCategory?.name}"? All tasks in this category will become uncategorized.`}
        confirmText="Delete Category"
      />
    </div>
  )
}
