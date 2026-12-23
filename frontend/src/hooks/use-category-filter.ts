"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import type { CategoryListStatus } from "@/hooks/use-categories"
import type { Category } from "@/types/category"
import { readFilter, writeFilter } from "@/utils/category-filter"

/** Tasks and the archive share a selection. Only a user action can overwrite it. */
export function useCategoryFilter(viewerId: string | undefined, categories: Category[], status: CategoryListStatus) {
  const [selection, setSelection] = useState<{ viewerId: string; ids: string[] } | null>(null)

  useEffect(() => {
    setSelection(viewerId ? { viewerId, ids: readFilter(viewerId) } : null)
  }, [viewerId])

  const change = useCallback((ids: string[]) => {
    if (!viewerId) return
    setSelection({ viewerId, ids })
    writeFilter(viewerId, ids)
  }, [viewerId])

  const current = selection?.viewerId === viewerId ? selection : null
  const ids = useMemo(() => {
    if (!current) return []
    // A failed or pending read cannot prove that a saved category was deleted.
    if (status !== "ready" || !current.ids.length) return current.ids
    const available = new Set(categories.map(category => category.id))
    return current.ids.filter(id => available.has(id))
  }, [current, status, categories])

  const ready = !!current && (!ids.length || status === "ready")
  return { ids, change, ready, error: ids.length > 0 && status === "error" }
}
