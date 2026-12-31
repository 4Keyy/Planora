import { api, fetchTaskById, parseApiResponse, type ApiResponse } from "@/lib/api"
import { calendarDayOf } from "@/lib/calendar-date"
import { COMMENT_MAX } from "@/lib/limits"
import { readTaskPage } from "@/lib/task-pages"
import { EMPTY_GUID, isTodoOwner, sameUserId, type Todo } from "@/types/todo"

export type ChatSummary = { friendId: string; lastSeq: number; lastAtUtc: string; unread: number }
export type ChatList = { items: ChatSummary[]; nextCursor: string | null }
export type ChatTask = { id: string; displayTitle: string }
export type ChatMessage = {
  id: string
  seq: number
  senderId: string
  body: string
  createdAtUtc: string
  replyToSeq: number | null
  rootSeq: number
  kind: "text" | "task"
  task: ChatTask | null
  deleted: boolean
}
export type ChatPage = { context: string; items: ChatMessage[]; hasMore: boolean; lastSeq: number; readThroughSeq: number }
export type ChatSelection = { threadSeq?: number; beforeSeq?: number; afterSeq?: number }
export type Outgoing = { commandId: string; body: string; replyToSeq?: number; taskId?: string }
type Receipt = { id: string; seq: number; replayed: boolean }

const limit = 30
const invalid = () => new Error("Inconsistent conversation")
const count = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0
const seq = (n: unknown) => count(n) && n !== 0
const validUtc = (value: string) => typeof value === "string"
  && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,7})?(?:Z|\+00:00)$/.test(value)
  && calendarDayOf(value) === value.slice(0, 10)
export const validChatId = (id: string) => typeof id === "string" && id !== EMPTY_GUID
  && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)

function requireFriendId(friendId: string) {
  if (!validChatId(friendId)) throw invalid()
}

const isContext = (value: unknown) => typeof value === "string" && /^[!-~]{1,1024}$/.test(value)
function headers(context: string) {
  if (!isContext(context)) throw invalid()
  return { "X-Chat-Context": context }
}

// Bind a branch invitation to the current friendship without reading the chat history.
export async function getChatContext(friend: string, signal: AbortSignal): Promise<string> {
  requireFriendId(friend)
  const { data } = await api.get<ApiResponse<{ context: string }>>(`/messaging/api/v1/chats/${friend}/context`, { signal })
  const value = parseApiResponse(data)
  if (!isContext(value?.context)) throw invalid()
  return value.context
}

export async function getChats(signal: AbortSignal, cursor?: string): Promise<ChatList> {
  const { data } = await api.get<ApiResponse<ChatList>>("/messaging/api/v1/chats", { signal, params: { limit, cursor } })
  const list = parseApiResponse(data)
  if (!Array.isArray(list?.items) || list.items.length > limit
    || list.items.some(i => !i || !validChatId(i.friendId) || !validUtc(i.lastAtUtc)
      || !seq(i.lastSeq) || !count(i.unread) || i.unread > i.lastSeq)
    || new Set(list.items.map(i => i.friendId.toLowerCase())).size !== list.items.length
    || (list.nextCursor != null && (!list.items.length || typeof list.nextCursor !== "string"
      || !/^[!-~]{1,8192}$/.test(list.nextCursor) || list.nextCursor === cursor))) throw invalid()
  return list
}

function validMessage(item: ChatMessage, viewer: string, friend: string) {
  if (!item || !validChatId(item.id) || !seq(item.seq) || !seq(item.rootSeq)
    || (item.replyToSeq === null ? item.rootSeq !== item.seq
      : !seq(item.replyToSeq) || item.replyToSeq >= item.seq || item.rootSeq > item.replyToSeq)
    || !validChatId(item.senderId) || (!sameUserId(item.senderId, viewer) && !sameUserId(item.senderId, friend))
    || !validUtc(item.createdAtUtc) || typeof item.deleted !== "boolean"
    || typeof item.body !== "string" || item.body.length > COMMENT_MAX) return false
  if (item.deleted) return item.body === "" && item.task === null && item.kind === "text"
  if (item.kind === "text") return item.task === null && !!item.body.trim()
  return item.kind === "task" && (item.task === null
    || (validChatId(item.task?.id) && typeof item.task.displayTitle === "string"))
}

export async function getMessages(
  viewer: string, friend: string, selection: ChatSelection, signal: AbortSignal, context?: string,
): Promise<ChatPage> {
  const { beforeSeq, afterSeq, threadSeq } = selection
  if (!validChatId(viewer) || sameUserId(viewer, friend) || (beforeSeq != null && afterSeq != null)
    || [beforeSeq, afterSeq, threadSeq].some(v => v != null && !seq(v))) throw invalid()
  if (!context && (beforeSeq || afterSeq || threadSeq)) throw invalid()
  requireFriendId(friend)
  const { data } = await api.get<ApiResponse<ChatPage>>(`/messaging/api/v1/chats/${friend}`, {
    signal, params: { limit, ...selection }, ...(context && { headers: headers(context) }),
  })
  const page = parseApiResponse(data)
  if (!isContext(page?.context) || (context && page.context !== context)
    || !Array.isArray(page?.items) || page.items.length > limit || typeof page.hasMore !== "boolean"
    || (page.hasMore && !page.items.length) || !count(page.lastSeq) || !count(page.readThroughSeq)
    || page.readThroughSeq > page.lastSeq
    || page.items.some((m, i, rows) => !validMessage(m, viewer, friend) || m.seq > page.lastSeq
      || (i > 0 && rows[i - 1].seq >= m.seq) || (threadSeq != null && m.rootSeq !== threadSeq)
      || (beforeSeq != null && m.seq >= beforeSeq) || (afterSeq != null && m.seq <= afterSeq))
    || new Set(page.items.map(m => m.id.toLowerCase())).size !== page.items.length) throw invalid()
  return page
}

export async function sendMessage(friend: string, message: Outgoing, signal: AbortSignal, context: string): Promise<Receipt> {
  if (!validChatId(message.commandId) || message.body.length > COMMENT_MAX
    || (message.taskId != null ? !validChatId(message.taskId) : !message.body.trim())
    || (message.replyToSeq != null && !seq(message.replyToSeq))) throw invalid()
  requireFriendId(friend)
  const { data } = await api.post<ApiResponse<Receipt>>(`/messaging/api/v1/chats/${friend}`, message, {
    signal, headers: headers(context),
  })
  const receipt = parseApiResponse(data)
  if (!validChatId(receipt?.id) || !seq(receipt.seq) || typeof receipt.replayed !== "boolean") throw invalid()
  return receipt
}

export async function markChatRead(friend: string, throughSeq: number, signal: AbortSignal, context: string) {
  if (!seq(throughSeq)) throw invalid()
  requireFriendId(friend)
  const { data } = await api.post<ApiResponse<{ readThroughSeq: number }>>(
    `/messaging/api/v1/chats/${friend}/read`, { throughSeq }, { signal, headers: headers(context) },
  )
  const receipt = parseApiResponse(data)
  if (!count(receipt?.readThroughSeq) || receipt.readThroughSeq < throughSeq) throw invalid()
  return receipt.readThroughSeq
}

export async function removeMessage(friend: string, sequence: number, signal: AbortSignal, context: string) {
  if (!seq(sequence)) throw invalid()
  requireFriendId(friend)
  await api.delete(`/messaging/api/v1/chats/${friend}/${sequence}`, { signal, headers: headers(context) })
}

// "All friends" is a snapshot too. A later friend must not see an older task
// just because the owner kept that setting. Messaging checks both rights again.
export function chatTaskAudience(todo: Todo, viewer: string) {
  if (!todo || !validChatId(todo.id) || !isTodoOwner(todo, viewer) || todo.hidden
    || todo.isCompleted || todo.parentTodoId || !Array.isArray(todo.sharedWithUserIds)) return []
  return todo.sharedWithUserIds.filter(validChatId)
}

// A draft ID is retained in memory across a hidden tab. Resolve it only on an explicit
// review, using the same visibility and audience requirements as the task chooser.
export async function reviewDraftTask(viewer: string, friend: string, id: string, signal: AbortSignal): Promise<ChatTask> {
  if (!validChatId(id) || !validChatId(viewer) || !validChatId(friend) || sameUserId(viewer, friend)) throw invalid()
  const todo = await fetchTaskById(id, signal)
  if (!todo || !sameUserId(todo.id, id) || todo.hidden !== false || todo.isCompleted !== false
    || typeof todo.title !== "string" || !chatTaskAudience(todo, viewer).some(user => sameUserId(user, friend))) throw invalid()
  return { id, displayTitle: todo.title }
}

export async function getSharedTasks(viewer: string, friend: string, pageNumber: number, signal: AbortSignal) {
  const { data } = await readTaskPage({
    params: { pageNumber, pageSize: 30, isCompleted: false, includeSubtasks: false }, signal,
  })
  if (!Array.isArray(data?.items) || typeof data.hasNextPage !== "boolean") throw invalid()
  const tasks = data.items.filter(t => chatTaskAudience(t, viewer).some(id => sameUserId(id, friend))
    && typeof t.title === "string")
    .map(t => ({ id: t.id, displayTitle: t.title }))
  return { tasks, more: data.hasNextPage }
}
