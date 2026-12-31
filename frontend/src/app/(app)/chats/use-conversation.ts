import { useCallback, useEffect, useRef, useState } from "react"
import { isAxiosError } from "axios"
import {
  getMessages, markChatRead, removeMessage, sendMessage,
  type ChatPage, type ChatSelection, type ChatTask, type Outgoing,
} from "@/lib/chats"
import { useFeedSync } from "@/lib/realtime/hooks"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"

type HeldCard = { id: string; context: string; epoch: number }
type Position = { seq: number; selection: ChatSelection }
type Jump = { seq: number; back?: Position }
type Change = { send: Outgoing } | { remove: number } | { read: number }
const status = (error: unknown) => isAxiosError(error) ? error.response?.status : undefined
const denied = (code?: number) => code === 401 || code === 403 || code === 404

export function useConversation(viewer: string, friend: string) {
  const [selection, setSelection] = useState<ChatSelection>({})
  const [jump, setJump] = useState<Jump>()
  const [page, setPage] = useState<ChatPage>()
  const [error, setError] = useState<"unavailable" | "failed">()
  const [draft, setDraft] = useState("")
  const [card, setAttachment] = useState<ChatTask | HeldCard>()
  const attachment = card && "displayTitle" in card ? card : undefined
  const held = card && "context" in card ? card : undefined
  const [reply, setReply] = useState<number>()
  const [missingRoot, setMissingRoot] = useState(false)
  const [pending, setPending] = useState<Outgoing>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  const reading = useRef<AbortController | null>(null)
  const writing = useRef<AbortController | null>(null)
  const lifetime = useRef<AbortSignal | null>(null)
  const context = useRef<string | undefined>(undefined)
  const blocked = useRef(false)
  const refreshAfterWrite = useRef(false)

  const newConversation = useCallback(() => {
    context.current = undefined
    setPage(undefined)
    setAttachment(undefined)
    setReply(undefined)
    setPending(undefined)
    setDraft("")
    setSelection({})
    setJump(undefined)
    setNotice("Conversation changed. Check the latest messages before sending again.")
  }, [])

  const unavailable = useCallback((code?: number) => {
    setPage(undefined)
    setAttachment(undefined)
    if (denied(code)) {
      // No automatic reads after access loss. A manual retry starts a new unbound page.
      blocked.current = true
      context.current = undefined
      setSelection({})
      setNotice("")
      setDraft("")
      setReply(undefined)
      setPending(undefined)
      setJump(undefined)
      setError("unavailable")
    } else setError("failed")
  }, [])

  const read = useCallback(async (clear = false) => {
    if (blocked.current || lifetime.current?.aborted || document.visibilityState === "hidden") return
    if (writing.current) {
      // A quick hide/show can clear the transcript during a mutation, including Mark read.
      if (clear) refreshAfterWrite.current = true
      return
    }
    reading.current?.abort()
    const c = new AbortController()
    reading.current = c
    setError(undefined)
    if (clear) setPage(undefined)
    try {
      const result = await getMessages(viewer, friend, selection, c.signal, context.current)
      if (c.signal.aborted) return
      context.current = result.context
      // The newest 30 replies may not contain the root. Resolve that one row using the
      // same binding before offering the default reply target. Never splice old rows in.
      const root = selection.threadSeq
      let available = !root || result.items.some(m => m.seq === root && !m.deleted)
      if (root && !result.items.some(m => m.seq === root) && Number.isSafeInteger(root + 1)) {
        const first = await getMessages(viewer, friend, { threadSeq: root, beforeSeq: root + 1 }, c.signal, result.context)
        if (c.signal.aborted) return
        available = first.items.some(m => m.seq === root && !m.deleted)
      }
      setMissingRoot(!available)
      setPage(result)
    } catch (error) {
      if (c.signal.aborted) return
      if (status(error) === 409 && context.current) newConversation()
      else unavailable(status(error))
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
      const binding = context.current
      const epoch = sessionEpoch()
      setAttachment(current => {
        if (!binding || !current) return undefined
        return "context" in current ? current : { id: current.id, context: binding, epoch }
      })
    }
    const visibility = () => document.visibilityState === "hidden" ? hide() : void read(true)
    const show = (event: PageTransitionEvent) => { if (event.persisted) void read(true) }
    const timer = setInterval(() => {
      if (navigator.onLine !== false) void read()
    }, 30_000)
    session.addEventListener("abort", abort)
    document.addEventListener("visibilitychange", visibility)
    window.addEventListener("pageshow", show)
    window.addEventListener("pagehide", hide)
    void read(true)
    return () => {
      clearInterval(timer)
      session.removeEventListener("abort", abort)
      document.removeEventListener("visibilitychange", visibility)
      window.removeEventListener("pageshow", show)
      window.removeEventListener("pagehide", hide)
      abort()
    }
  }, [read])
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
    reading.current?.abort()
    setPage(undefined)
    setJump(undefined)
    setAttachment(undefined)
    setReply(undefined)
    setSelection({})
  }

  function select(next: ChatSelection, destination?: Jump) {
    if (writing.current || pending) return
    reading.current?.abort()
    setReply(undefined)
    setPage(undefined)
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
    if (selection === back.selection) setJump({ seq: back.seq })
    else select(back.selection, { seq: back.seq })
  }

  async function change(action: Change) {
    if (writing.current || !page || lifetime.current?.aborted || document.visibilityState === "hidden") return
    reading.current?.abort()
    const c = new AbortController()
    writing.current = c
    let refreshing = false
    setBusy(true)
    setNotice("")
    try {
      if ("send" in action) {
        await sendMessage(friend, action.send, c.signal, page.context)
        if (c.signal.aborted) return
        setDraft("")
        setAttachment(undefined)
        setPending(undefined)
        setReply(undefined)
        setJump(undefined)
        setNotice("Sent.")
      } else if ("remove" in action) {
        await removeMessage(friend, action.remove, c.signal, page.context)
      } else {
        const through = await markChatRead(friend, action.read, c.signal, page.context)
        if (!c.signal.aborted) setPage(p => p && { ...p, readThroughSeq: Math.max(p.readThroughSeq, through) })
      }
    } catch (error) {
      if (c.signal.aborted) return
      const code = status(error)
      if (code === 409) newConversation()
      else if (code === 404) {
        // A missing target or a revoked friendship share this status. Revalidate before
        // revealing the draft again. Keep the existing binding for this one fresh GET.
        latest()
        setNotice(pending ? "Delivery not confirmed. The reply or attached task may be unavailable."
          : "The message or attached task is no longer available. Review your draft before sending.")
      } else if (denied(code)) unavailable(code)
      else if ("send" in action && (pending || !code || code === 408 || code === 429 || code >= 500)) {
        // Even a later rate limit cannot prove that the first attempt was not committed.
        setPending(action.send)
        if (action.send.taskId) setAttachment(undefined)
        setNotice(code === 429 ? "Too many requests. Wait before retrying this same message."
          : "Delivery not confirmed. Retry the same message or check the conversation.")
      } else {
        setPending(undefined)
        setAttachment(undefined)
        setNotice("Couldn’t apply this change. Check the conversation and try again.")
      }
      return
    } finally {
      if (!c.signal.aborted) {
        writing.current = null
        setBusy(false)
        if (refreshAfterWrite.current) {
          refreshAfterWrite.current = false
          refreshing = true
          // Replay the read once with the latest selection, never a captured stale thread.
          setSelection(current => ({ ...current }))
        }
      }
    }
    if (c.signal.aborted) return
    if ("send" in action && (selection.beforeSeq || selection.afterSeq)) {
      setPage(undefined)
      setSelection({ threadSeq: selection.threadSeq })
    } else if (!refreshing && !("read" in action)) void read()
  }

  const target = pending ? pending.replyToSeq : reply ?? selection.threadSeq
  const deletedTarget = !!target && (target === selection.threadSeq ? missingRoot
    : !page?.items.some(m => m.seq === target && !m.deleted))
  function send() {
    if (pending) return void change({ send: pending })
    if (held || deletedTarget || (!draft.trim() && !attachment)) return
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
    if (writing.current || !pending) return
    setReply(undefined)
    setAttachment(undefined)
    setDraft("")
    setPending(undefined)
    setNotice("Draft discarded. A delivered message stays in the chat.")
  }

  return { page, selection, select, jump, goTo, backToReply, read, retryRead, discard, error, busy, pending, notice, change, send, check, deletedTarget,
    draft, setDraft, attachment, setAttachment, held, restoreCard, reply, setReply, target }
}
