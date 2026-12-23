import type { TitleRequest } from "@/components/todos/create-todo-panel"
export { canHandleCreateShortcut } from "@/lib/page-shortcuts"

export const CREATE_TASK_EVENT = "planora:create-task"
const PENDING_MAX_AGE_MS = 5000
let pending: { request: TitleRequest; at: number } | null = null
let lastNonce = 0

/** One request survives navigation to Tasks; the first mounted consumer takes it. */
export function requestNewTask(request: { title?: string } = {}): void {
  const now = Date.now()
  lastNonce = Math.max(now, lastNonce + 1)
  const detail: TitleRequest = { nonce: lastNonce, ...request }
  pending = { request: detail, at: now }
  window.dispatchEvent(new CustomEvent<TitleRequest>(CREATE_TASK_EVENT, { detail }))
}

export function takeCreateTaskRequest(): TitleRequest | null {
  const held = pending
  pending = null
  return held && Date.now() - held.at <= PENDING_MAX_AGE_MS ? held.request : null
}
