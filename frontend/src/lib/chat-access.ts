import { EMPTY_GUID, isTodoOwner, type Todo } from "@/types/todo"

export const validChatId = (id: string) => typeof id === "string" && id !== EMPTY_GUID
  && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)

// "All friends" is a snapshot too. A later friend must not see an older task
// just because the owner kept that setting. Messaging checks both rights again.
export function chatTaskAudience(todo: Todo, viewer: string) {
  if (!todo || !validChatId(todo.id) || !isTodoOwner(todo, viewer) || todo.hidden
    || todo.isCompleted || todo.parentTodoId || !Array.isArray(todo.sharedWithUserIds)) return []
  return todo.sharedWithUserIds.filter(validChatId)
}
