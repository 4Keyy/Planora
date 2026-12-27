import { sessionSignal } from "@/lib/session-epoch"
import type { Todo } from "@/types/todo"

// UpdateTodo notifies both the old and new audience, including when a
// completion or reopening also changes who can see the task.
export function mayChangeAudience(action: string) {
  return action === "task.updated" || action === "task.completed" || action === "task.reopened"
}

/** Per open surface. Batch a burst, then leave room for other task reads. */
export function createAudienceRefresh() {
  let next = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    schedule(reload: () => void) {
      timer ??= setTimeout(() => {
        timer = undefined
        next = performance.now() + 3_000
        reload()
      }, Math.max(250, next - performance.now()))
    },
    cancel() {
      clearTimeout(timer)
      timer = undefined
    },
  }
}

type Visibility = {
  changed: AbortController
  hides: Set<{ id: string }>
}

const sessions = new WeakMap<AbortSignal, Visibility>()

function current() {
  const session = sessionSignal()
  let state = sessions.get(session)
  if (!state) {
    state = { changed: new AbortController(), hides: new Set() }
    sessions.set(session, state)
  }
  return state
}

function invalidate(state: Visibility) {
  const previous = state.changed
  state.changed = new AbortController()
  previous.abort()
}

/** Discard speculative reads on either side of a visibility write, including a rollback. */
export function beginVisibilityChange(id: string, hiding: boolean) {
  const state = current()
  const write = { id: id.toLowerCase() }
  if (hiding) state.hides.add(write)
  invalidate(state)
  return () => {
    state.hides.delete(write)
    invalidate(state)
  }
}

export const visibilitySignal = () => current().changed.signal

/** Capture at request time. A late response may still describe the task before the hide. */
export function pendingHides() {
  return new Set(Array.from(current().hides, write => write.id))
}

/**
 * Both search and category details request unredacted rows. Keep the first row's
 * position and fields, but honour a hide from either page or a concurrent write.
 */
export function mergeTaskPages(open: Todo[], done: Todo[], hiding: ReadonlySet<string>) {
  const seen = new Map<string, { page: Todo[]; index: number }>()
  function collect(items: Todo[]) {
    const page: Todo[] = []
    for (const todo of items) {
      if (!todo?.id || typeof todo.title !== "string") continue
      const id = todo.id.toLowerCase()
      const previous = seen.get(id)
      if (previous) {
        const first = previous.page[previous.index]
        if (todo.hidden && !first.hidden) previous.page[previous.index] = { ...first, hidden: true }
        continue
      }
      seen.set(id, { page, index: page.length })
      page.push(hiding.has(id) && !todo.hidden ? { ...todo, hidden: true } : todo)
    }
    return page
  }
  return { open: collect(open), done: collect(done) }
}
