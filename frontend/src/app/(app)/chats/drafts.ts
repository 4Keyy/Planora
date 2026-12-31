import type { Outgoing } from "@/lib/chats"
import { sessionSignal } from "@/lib/session-epoch"

// Keep only the task ID. A title can no longer be trusted when the draft is reopened.
type Draft = { body: string; reply?: number; taskId?: string; pending?: Outgoing }
type Thread = number | undefined
type Conversation = {
  context: string
  active: Thread
  drafts: Map<Thread, Draft>
}

const conversations = new Map<string, Conversation>()
let session: AbortSignal | undefined
const key = (viewer: string, friend: string) => viewer.toLowerCase() + ":" + friend.toLowerCase()

export function savedConversation(viewer: string, friend: string) {
  return conversations.get(key(viewer, friend))
}

export function forgetConversation(viewer: string, friend: string) {
  conversations.delete(key(viewer, friend))
}

export function keepCurrentFriends(viewer: string, friends: { id: string }[]) {
  if (!conversations.size) return
  const allowed = new Set(friends.map(f => key(viewer, f.id)))
  for (const id of conversations.keys()) if (!allowed.has(id)) conversations.delete(id)
}

export function rememberDraft(
  viewer: string, friend: string, context: string, thread: Thread, draft?: Draft,
) {
  const id = key(viewer, friend)
  let saved = conversations.get(id)
  if (!draft || (!draft.body && !draft.taskId && !draft.pending)) {
    if (saved?.context !== context) return
    saved.drafts.delete(thread)
    if (!saved.drafts.size) conversations.delete(id)
    else saved.active = undefined
    return
  }
  if (session !== sessionSignal()) {
    session = sessionSignal()
    session.addEventListener("abort", () => conversations.clear(), { once: true })
  }
  if (saved?.context !== context) {
    saved = { context, active: thread, drafts: new Map() }
    conversations.set(id, saved)
  }
  saved.active = thread
  saved.drafts.set(thread, draft)
}
