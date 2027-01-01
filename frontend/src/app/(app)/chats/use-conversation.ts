import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { isAxiosError } from "axios"
import {
  getMessages, markChatRead, removeMessage, sendMessage,
  type ChatPage, type ChatSelection, type ChatTask, type Outgoing,
} from "@/lib/chats"
import { useFeedSync } from "@/lib/realtime/hooks"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { forgetConversation, rememberDraft, savedConversation } from "./drafts"
import { useChatSync } from "./use-chat-sync"

type HeldCard = { id: string; context: string; epoch: number }
type Position = { seq: number; selection: ChatSelection }
type Jump = { seq: number; back?: Position }
type Change = { send: Outgoing } | { remove: number } | { read: number }
const status = (error: unknown) => isAxiosError(error) ? error.response?.status : undefined
const denied = (code?: number) => code === 401 || code === 403 || code === 404
const uncertain = "Delivery not confirmed. Retry the same message or check the conversation."
const delivered = "Sent."

export function useConversation(viewer: string, friend: string) {
  const saved = savedConversation(viewer, friend)
  const [selection, setSelection] = useState<ChatSelection>(() => saved?.active ? { threadSeq: saved.active } : {})
  const [jump, setJump] = useState<Jump>()
  const [page, setPage] = useState<ChatPage>()
  const [error, setError] = useState<"unavailable" | "failed">()
  const [draft, setDraft] = useState("")
  const [restored, setRestored] = useState(false)
  const [card, setAttachment] = useState<ChatTask | HeldCard>()
  const attachment = card && "displayTitle" in card ? card : undefined
  const held = card && "context" in card ? card : undefined
  const [reply, setReply] = useState<number>()
  const [rootState, setRootState] = useState<"available" | "deleted" | "missing">("missing")
  const [pending, setPending] = useState<Outgoing>()
  const [activity, setActivity] = useState<"send" | "read" | "remove">()
  const busy = !!activity
  const [notice, setNotice] = useState("")
  const reading = useRef<AbortController | null>(null)
  const writing = useRef<AbortController | null>(null)
  const lifetime = useRef<AbortSignal | null>(null)
  const context = useRef(saved?.context)
  const resume = useRef(true)
  const blocked = useRef(false)
  const refreshAfterWrite = useRef(false)
  const queued = useRef(false)
  const seeking = useRef<number | undefined>(undefined)

  // Persist only after the history API verifies this exact friendship. Pagination
  // changes the rows on screen, never the draft's thread.
  useLayoutEffect(() => {
    if (!page || busy || writing.current || lifetime.current?.aborted || context.current !== page.context) return
    rememberDraft(viewer, friend, page.context, selection.threadSeq, {
      body: draft, reply, taskId: card?.id, pending,
    })
  }, [busy, card?.id, draft, friend, page, pending, reply, selection.threadSeq, viewer])

  const reset = useCallback(() => {
    forgetConversation(viewer, friend)
    seeking.current = undefined
    context.current = undefined
    setPage(undefined)
    setAttachment(undefined)
    setReply(undefined)
    setPending(undefined)
    setDraft("")
    setRestored(false)
    setSelection({})
    setJump(undefined)
  }, [viewer, friend])

  const newConversation = useCallback(() => {
    reset()
    setNotice("Conversation changed. Check the latest messages before sending again.")
  }, [reset])

  const holdTask = useCallback(() => {
    const binding = context.current
    const epoch = sessionEpoch()
    setAttachment(current => {
      if (!binding || !current) return undefined
      return "context" in current ? current : { id: current.id, context: binding, epoch }
    })
  }, [])

  const unavailable = useCallback((code?: number) => {
    if (denied(code)) {
      // No automatic reads after access loss. A manual retry starts a new unbound page.
      blocked.current = true
      reset()
      setNotice("")
      setError("unavailable")
    } else {
      setPage(undefined)
      holdTask()
      setError("failed")
    }
  }, [holdTask, reset])

  const read = useCallback(async function reconcile(clear = false): Promise<void> {
    if (blocked.current || lifetime.current?.aborted || document.visibilityState === "hidden") return
    if (writing.current) {
      // A quick hide/show can clear the transcript during a mutation, including Mark read.
      if (clear) refreshAfterWrite.current = true
      else queued.current = true
      return
    }
    if (!clear && reading.current && !reading.current.signal.aborted) {
      queued.current = true
      return
    }
    queued.current = false
    reading.current?.abort()
    const c = new AbortController()
    reading.current = c
    setError(undefined)
    if (clear) setPage(undefined)
    try {
      const result = await getMessages(viewer, friend, selection, c.signal, context.current)
      if (c.signal.aborted) return
      context.current = result.context
      // The reply may have slid off the original page while its quote was open.
      // Locate it once under the same binding. Later polls must not pull the reader back.
      const destination = seeking.current
      if (destination && !result.items.some(row => row.seq === destination)) {
        const beforeSeq = destination + 1
        if (selection.beforeSeq !== beforeSeq && Number.isSafeInteger(beforeSeq)) {
          setSelection({ threadSeq: selection.threadSeq, beforeSeq })
          return
        }
        setNotice("That message is no longer available.")
        setJump(undefined)
      }
      seeking.current = undefined
      // The newest 30 replies may not contain the root. Resolve that one row using the
      // same binding before offering the default reply target. Never splice old rows in.
      const root = selection.threadSeq
      let rootRow = result.items.find(m => m.seq === root)
      if (root && !rootRow && Number.isSafeInteger(root + 1)) {
        const first = await getMessages(viewer, friend, { threadSeq: root, beforeSeq: root + 1 }, c.signal, result.context)
        if (c.signal.aborted) return
        rootRow = first.items.find(m => m.seq === root)
      }
      setRootState(!rootRow ? "missing" : rootRow.deleted ? "deleted" : "available")
      if (resume.current) {
        resume.current = false
        const previous = savedConversation(viewer, friend)
        const entry = previous?.context === result.context ? previous.drafts.get(root) : undefined
        if (entry) {
          setDraft(entry.body)
          setReply(entry.reply)
          setPending(entry.pending)
          setRestored(!entry.pending)
          if (entry.pending) setNotice(uncertain)
          else if (entry.taskId) setAttachment({ id: entry.taskId, context: result.context, epoch: sessionEpoch() })
        }
      }
      setPage(result)
    } catch (error) {
      if (c.signal.aborted) return
      if (status(error) === 409 && context.current) {
        queued.current = false
        newConversation()
      } else unavailable(status(error))
    } finally {
      if (reading.current === c) {
        reading.current = null
        // Never interrupt a slow read with another push. One trailing read covers the entire burst.
        if (queued.current && !c.signal.aborted) void reconcile()
      }
    }
  }, [friend, viewer, selection, unavailable, newConversation])

  useEffect(() => {
    const session = sessionSignal()
    lifetime.current = session
    const abort = () => {
      reading.current?.abort()
      writing.current?.abort()
    }
    const hide = () => {
      reading.current?.abort()
      setPage(undefined)
      holdTask()
    }
    const visibility = () => document.visibilityState === "hidden" ? hide() : void read(true)
    const show = (event: PageTransitionEvent) => { if (event.persisted) void read(true) }
    session.addEventListener("abort", abort)
    document.addEventListener("visibilitychange", visibility)
    window.addEventListener("pageshow", show)
    window.addEventListener("pagehide", hide)
    void read(true)
    return () => {
      session.removeEventListener("abort", abort)
      document.removeEventListener("visibilitychange", visibility)
      window.removeEventListener("pageshow", show)
      window.removeEventListener("pagehide", hide)
      abort()
    }
  }, [holdTask, read])
  useChatSync(viewer, () => { void read() })
  useFeedSync(({ taskId }) => {
    // Keep an unrelated draft card. The server checks its audience again before delivery.
    if (card && card.id.toLowerCase() === taskId?.toLowerCase()) {
      setAttachment(undefined)
      if (!pending) setNotice("The attached task changed. Check it before attaching it again.")
    }
    if (page?.items.some(m => m.task && m.task.id.toLowerCase() === taskId?.toLowerCase())) void read(true)
  })

  function restoreCard(task?: ChatTask) {
    if (!held || lifetime.current?.aborted || document.visibilityState === "hidden") return
    if (!task || task.id !== held.id || held.epoch !== sessionEpoch()
      || held.context !== page?.context || held.context !== context.current) {
      setAttachment(undefined)
      setNotice("Task removed. Access could not be verified. Your message is still a draft.")
      return
    }
    setAttachment(current => current === held ? task : current)
  }

  function retryRead() {
    blocked.current = false
    void read(true)
  }

  function latest() {
    queued.current = false
    reading.current?.abort()
    setPage(undefined)
    setJump(undefined)
    holdTask()
    setSelection(selection.threadSeq ? { threadSeq: selection.threadSeq } : {})
  }

  function select(next: ChatSelection, destination?: Jump) {
    if (writing.current || pending) return
    reading.current?.abort()
    if (selection.threadSeq !== next.threadSeq) {
      resume.current = true
      setDraft("")
      setReply(undefined)
      setAttachment(undefined)
      setRestored(false)
      setNotice("")
    }
    setPage(undefined)
    seeking.current = destination?.seq
    setJump(destination)
    setSelection(next)
  }

  function goTo(seq: number, replySeq: number, root: number) {
    if (writing.current || pending) return
    const destination = { seq, back: { selection, seq: replySeq } }
    if (page?.items.some(m => m.seq === seq)) setJump(destination)
    else select({ threadSeq: root, beforeSeq: seq + 1 }, destination)
  }

  function backToReply() {
    const back = jump?.back
    if (!back || writing.current || pending) return
    if (selection === back.selection && page?.items.some(row => row.seq === back.seq)) setJump({ seq: back.seq })
    else select({ ...back.selection }, { seq: back.seq })
  }

  async function change(action: Change) {
    if (writing.current || !page || lifetime.current?.aborted || document.visibilityState === "hidden") return
    // A write can supersede an in-flight catch-up. A receipt only acknowledges
    // the local mutation, not any messages that arrived since the previous read.
    if (reading.current && !reading.current.signal.aborted) queued.current = true
    reading.current?.abort()
    const c = new AbortController()
    writing.current = c
    let refreshing = false
    let failed = false
    setActivity("send" in action ? "send" : "remove" in action ? "remove" : "read")
    setNotice("")
    try {
      if ("send" in action) {
        // Leaving the route can abort the response after the server commits.
        // Remember the original command before the request can reach it.
        rememberDraft(viewer, friend, page.context, selection.threadSeq, {
          body: action.send.body, pending: action.send,
        })
        await sendMessage(friend, action.send, c.signal, page.context)
        if (c.signal.aborted) return
        rememberDraft(viewer, friend, page.context, selection.threadSeq)
        setDraft("")
        setRestored(false)
        setAttachment(undefined)
        setPending(undefined)
        setReply(undefined)
        setJump(undefined)
        setNotice(delivered)
      } else if ("remove" in action) {
        await removeMessage(friend, action.remove, c.signal, page.context)
      } else {
        const through = await markChatRead(friend, action.read, c.signal, page.context)
        if (!c.signal.aborted) setPage(p => p && { ...p, readThroughSeq: Math.max(p.readThroughSeq, through) })
      }
    } catch (error) {
      if (c.signal.aborted) return
      failed = true
      const code = status(error)
      if (code === 409) {
        // A replay of a deleted message can conflict under a valid friendship.
        // Only a bound history read can tell whether all its drafts are stale.
        if ("send" in action) {
          setPending(action.send)
          setAttachment(undefined)
        }
        latest()
        setNotice("This action conflicts with the current history. Check the latest messages.")
      } else if (code === 404) {
        // A missing target or a revoked friendship share this status. Revalidate before
        // revealing the draft again. Keep the existing binding for this one fresh GET.
        if ("send" in action && !pending) {
          rememberDraft(viewer, friend, page.context, selection.threadSeq, { body: draft, reply, taskId: card?.id })
        }
        latest()
        setNotice(pending ? "Delivery not confirmed. The reply or attached task may be unavailable."
          : "The message or attached task is no longer available. Review your draft before sending.")
      } else if (denied(code)) unavailable(code)
      else if ("read" in action) setNotice("Couldn’t mark messages as read. Try again.")
      else if ("remove" in action) setNotice("Couldn’t confirm deletion. Check the message before trying again.")
      else if (pending || !code || code === 408 || code === 429 || code >= 500) {
        // Even a later rate limit cannot prove that the first attempt was not committed.
        setPending(action.send)
        if (action.send.taskId) setAttachment(undefined)
        setNotice(code === 429 ? "Too many requests. Wait before retrying this same message." : uncertain)
      } else {
        setPending(undefined)
        setAttachment(undefined)
        setNotice("Couldn’t apply this change. Check the conversation and try again.")
      }
      return
    } finally {
      if (!c.signal.aborted) {
        writing.current = null
        setActivity(undefined)
        if (refreshAfterWrite.current) {
          refreshAfterWrite.current = false
          refreshing = true
          // Replay the read once with the latest selection, never a captured stale thread.
          setSelection(current => ({ ...current }))
        } else if (failed && queued.current) {
          void read()
        }
      }
    }
    if (c.signal.aborted) return
    if ("send" in action && (selection.beforeSeq || selection.afterSeq)) {
      setPage(undefined)
      setSelection({ threadSeq: selection.threadSeq })
    } else if (!refreshing && (queued.current || !("read" in action))) await read()
  }

  const target = pending ? pending.replyToSeq : reply ?? selection.threadSeq
  const targetRow = target ? page?.items.find(m => m.seq === target) : undefined
  const threadTarget = !!target && target === selection.threadSeq
  const targetDeleted = threadTarget ? rootState === "deleted" : !!targetRow?.deleted
  const unavailableTarget = !!target && (threadTarget ? rootState !== "available" : !targetRow || targetDeleted)
  function editDraft(value: string) {
    if (writing.current || pending) return
    if (notice === delivered) setNotice("")
    setDraft(value)
  }
  function send() {
    if (pending) return void change({ send: pending })
    if (held || unavailableTarget || (!draft.trim() && !attachment)) return
    if (!globalThis.crypto?.randomUUID) {
      setNotice("Open Planora in a secure browser to send messages.")
      return
    }
    void change({ send: {
      commandId: crypto.randomUUID(), body: draft,
      ...(target && { replyToSeq: target }), ...(attachment && { taskId: attachment.id }),
    } })
  }
  function check() {
    if (writing.current || !pending) return
    // History has no command IDs. Even an identical body cannot confirm this particular write.
    setNotice("Check the latest messages. Retry with the same key or discard this draft.")
    latest()
  }
  function discard() {
    if (writing.current || (!pending && !restored)) return
    setReply(undefined)
    setAttachment(undefined)
    setDraft("")
    setRestored(false)
    setPending(undefined)
    setNotice(pending ? "Draft discarded. A delivered message stays in the chat." : "Draft discarded.")
  }

  return { page, selection, select, jump, goTo, backToReply, read, retryRead, discard, error, busy, activity, pending, notice, change, send, check,
    draft, setDraft: editDraft, restored, attachment, setAttachment, held, restoreCard, reply, setReply, target, targetRow, targetDeleted, unavailableTarget }
}
