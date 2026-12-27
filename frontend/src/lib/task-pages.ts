import { api } from "@/lib/api"
import { createListRetryPolicy } from "@/lib/list-retry"
import { waitForRetry } from "@/lib/retry-delay"
import { sessionSignal } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"
import type { PagedTodosResponse } from "@/types/todo"

const policies = new WeakMap<AbortSignal, {
  viewer: string | undefined
  policy: ReturnType<typeof createListRetryPolicy>
}>()

function currentPolicy() {
  const session = sessionSignal()
  const viewer = useAuthStore.getState().user?.userId
  const current = policies.get(session)
  if (current && current.viewer === viewer) return current.policy
  const policy = createListRetryPolicy()
  policies.set(session, { viewer, policy })
  return policy
}

export const taskPagesLimited = () => currentPolicy().isWaiting()

type PageRequest = {
  params: Record<string, unknown>
  paramsSerializer?: { indexes: null }
  signal?: AbortSignal
  timeout?: number
  suppressErrorLog?: boolean
}

export function readTaskPage(config: PageRequest, current?: () => boolean) {
  return readTasks(() => api.get<PagedTodosResponse>("/todos/api/v1/todos", config), config.signal, current)
}

type CategoryTaskCount = { categoryId: string; openCount: number }

export function readCategoryCounts(signal: AbortSignal) {
  return readTasks(() => api.get<CategoryTaskCount[]>("/todos/api/v1/todos/category-counts", { signal }), signal)
}

/**
 * The same GET quota covers dashboard, lists, category counts and search. Share
 * only the deadline. Each view retains its parameters and its own response,
 * particularly when a search explicitly asks for unredacted results.
 */
async function readTasks<T>(request: () => Promise<T>, signal?: AbortSignal, current?: () => boolean) {
  const retry = currentPolicy()
  const session = sessionSignal()
  while (retry.isWaiting()) {
    const wait = retry.remainingMs()
    const lifetime = signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([signal, session])
      : signal ?? session
    await waitForRetry(wait, lifetime)
    // A resync or pagination click can supersede a read without unmounting.
    if (session.aborted || signal?.aborted || (current && !current()) || retry !== currentPolicy()) {
      throw new DOMException("Task page superseded", "AbortError")
    }
  }

  try {
    return await request()
  } catch (error) {
    // Record a 429 for the next request without replaying this one.
    if (!signal?.aborted && !session.aborted) retry.delay(error, 0)
    throw error
  }
}
