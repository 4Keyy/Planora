import { ensureCategories, invalidateCategories, setCachedCategories } from "@/hooks/use-categories"
import { api } from "@/lib/api"
import { sessionSignal } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"

/** Only the session that sent the DELETE may refresh its tasks and pickers. */
export async function deleteTaskCategory(id: string): Promise<boolean> {
  const session = sessionSignal()
  const viewer = useAuthStore.getState().user?.userId
  if (!viewer) return false
  await api.delete(`/categories/api/v1/categories/${id}`)
  if (session.aborted || useAuthStore.getState().user?.userId !== viewer) return false

  // A limited refresh must not leave the deleted tile selectable. Join a
  // replacement read if updating the cache already superseded an older GET.
  setCachedCategories(list => list.filter(category => category.id !== id))
  invalidateCategories()
  ensureCategories()
  return true
}
