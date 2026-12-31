import { useEffect, useRef, useState } from "react"
import { Paperclip, RefreshCw, Send, X } from "lucide-react"
import { PageHeader } from "@/components/layout/page-header"
import { CommentFormatting } from "@/components/todos/edit-todo-modal/comment-formatting"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Overlay } from "@/components/ui/overlay"
import { StatusPanel } from "@/components/ui/status-panel"
import { useExitPresence } from "@/hooks/use-exit-presence"
import { getSharedTasks, reviewDraftTask, type ChatTask } from "@/lib/chats"
import { COMMENT_MAX } from "@/lib/limits"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { cn } from "@/lib/utils"
import { excerpt, firstUnread, MessageList, useMessageReader } from "./message-list"
import { useConversation } from "./use-conversation"

const action = "inline-flex min-h-11 items-center gap-1 rounded-sm text-caption font-semibold text-ink-muted hover:text-ink hover:underline disabled:opacity-50"

function Attach({ open, viewer, friend, close, choose }: {
  open: boolean
  viewer: string; friend: string; close: () => void; choose: (t: ChatTask) => void
}) {
  const [number, setNumber] = useState(1)
  const [list, setList] = useState<Awaited<ReturnType<typeof getSharedTasks>> | null>()
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void getSharedTasks(viewer, friend, number, controller.signal).then(result => {
      if (!controller.signal.aborted) setList(result)
    }).catch(() => { if (!controller.signal.aborted) setList(null) })
    return () => controller.abort()
  }, [open, number, friend, viewer])
  function move(delta: number) {
    setList(undefined)
    setNumber(n => n + delta)
  }
  return (
    <Overlay open={open} title="Attach task" onClose={close}
      description="Choose one of your open tasks already shared with this friend. Sending a link doesn’t change access or assign work.">
      <div inert={!open} className="space-y-3 p-5 sm:p-6">
        {list ? (
          <>
            {list.tasks.length ? (
              <ul className="max-h-[42vh] divide-y divide-line overflow-y-auto overscroll-contain p-1">
                {list.tasks.map(t => (
                  <li key={t.id}>
                    <button className="flex min-h-12 w-full items-center rounded-md px-2 text-left font-semibold [overflow-wrap:anywhere] hover:bg-paper-sunken"
                      onClick={() => choose(t)}>{t.displayTitle}</button>
                  </li>
                ))}
              </ul>
            ) : <p role="status" className="text-body-sm">No shared tasks on this page.</p>}
            <div className="flex flex-wrap items-center gap-3 text-body-sm">
              {number > 1 && <button className={action} onClick={() => move(-1)}>Previous</button>}
              <span>Page {number}</span>
              {list.more && <button className={action} onClick={() => move(1)}>Next</button>}
            </div>
          </>
        ) : <p role="status">{list === null ? "Couldn’t load shared tasks." : "Loading tasks…"}</p>}
        <Button variant="ghost" onClick={close}>Cancel</Button>
      </div>
    </Overlay>
  )
}

function ReviewAttachment({ viewer, friend, chat, context }: {
  viewer: string; friend: string; chat: ReturnType<typeof useConversation>; context: string
}) {
  const request = useRef<AbortController | null>(null)
  const [checked, setChecked] = useState<ChatTask>()
  const [checking, setChecking] = useState(false)
  const { held } = chat
  useEffect(() => () => request.current?.abort(), [])
  if (!held) return null
  const allowed = () => held.context === context && held.epoch === sessionEpoch()
    && !sessionSignal().aborted && document.visibilityState !== "hidden"
  async function review() {
    if (!held || request.current || !allowed()) return
    const c = new AbortController()
    request.current = c
    setChecking(true)
    try {
      const current = await reviewDraftTask(viewer, friend, held.id, c.signal)
      if (!c.signal.aborted && allowed()) setChecked(current)
    } catch {
      if (!c.signal.aborted && allowed()) chat.restoreCard()
    } finally {
      if (!c.signal.aborted) {
        request.current = null
        setChecking(false)
      }
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 rounded-lg bg-paper-sunken px-3 py-1 text-body-sm">
      <span className="min-w-0 flex-[1_1_10rem] [overflow-wrap:anywhere]">
        {checked?.displayTitle ?? "Review the saved task link before sending."}
      </span>
      {checked ? <button type="button" className={action} onClick={() => chat.restoreCard(checked)}>Keep task</button>
        : <button type="button" className={action} disabled={checking} onClick={review}>{checking ? "Checking…" : "Review task"}</button>}
      <button type="button" className={action} onClick={() => chat.setAttachment(undefined)}>Remove task</button>
    </div>
  )
}

export function Conversation({ viewer, friend, name }: { viewer: string; friend: string; name: string }) {
  const chat = useConversation(viewer, friend)
  const { page, selection, select, busy, pending, draft, setDraft, attachment, setAttachment, target, setReply } = chat
  const { threadSeq, afterSeq, beforeSeq } = selection
  const reader = useMessageReader()
  const [picker, setPicker] = useState(false)
  const [run, setRun] = useState(0)
  const { mounted } = useExitPresence(picker)
  const [confirmTask, setConfirmTask] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [remove, setRemove] = useState<number>()
  const input = useRef<HTMLTextAreaElement>(null)
  const last = page?.items.at(-1)?.seq
  const pinned = useRef(true)
  const disabled = busy || !!pending
  const afterRemoval = useRef<number | null>(null)
  useEffect(() => {
    if (!page || !afterRemoval.current) return
    const marker = document.getElementById("deleted-" + afterRemoval.current)
    if (marker) {
      marker.focus()
      afterRemoval.current = null
    }
  }, [page])

  useEffect(() => {
    if (!page) {
      pinned.current = true
      setPicker(false)
      setConfirmTask(false)
      setConfirmDiscard(false)
      setRemove(undefined)
    }
  }, [page])

  if (chat.error) return (
    <StatusPanel tone="alert" title={chat.error === "unavailable" ? "Conversation unavailable" : "Couldn’t load messages"}
      action={{ label: "Try again", onClick: chat.retryRead }} />
  )
  const older = afterSeq ? !!page?.items.length : page?.hasMore
  const newer = beforeSeq ? !!page?.items.length : afterSeq && page?.hasMore

  return (
    <>
      <PageHeader title={<span className="[overflow-wrap:anywhere]">{name}</span>}
        description={page && threadSeq ? "Thread #" + threadSeq : "Direct messages"} actions={
          <button className={action} disabled={busy} onClick={() => void chat.read(true)}>
            <RefreshCw size={15} aria-hidden /> Refresh
          </button>
        } />
      {!page ? <p role="status" className="text-body-sm text-ink-muted">Loading messages…</p> : (
        <section className="min-w-0 rounded-xl border border-line bg-paper p-3 shadow-sm sm:p-6" aria-label="Conversation">
          <div className="flex flex-wrap items-center gap-x-4">
            {threadSeq && <button className={action} disabled={disabled} onClick={() => select({})}>All messages</button>}
            {older && <button className={action} disabled={disabled}
              onClick={() => select({ threadSeq, beforeSeq: page.items[0].seq })}>Older messages</button>}
            {newer && <button className={action} disabled={disabled}
              onClick={() => select({ threadSeq, afterSeq: last })}>Newer messages</button>}
            {(beforeSeq || afterSeq) && (
              <button className={action} disabled={disabled} onClick={() => select({ threadSeq })}>Latest</button>
            )}
            {!threadSeq && last && firstUnread(page, viewer) && (
              <button className={cn(action, "ml-auto")} disabled={disabled}
                onClick={() => void chat.change({ read: last })}>Mark read</button>
            )}
          </div>
          {page.items.length ? (
            <MessageList reader={reader} page={page} chat={chat} viewer={viewer} name={name} pinned={pinned}
              disabled={disabled} remove={setRemove} reply={seq => { setReply(seq); input.current?.focus() }} />
          ) : <p className="py-6 text-body-sm text-ink-muted">No messages here yet.</p>}

          <form className="mt-3 space-y-2 border-t border-line pt-3" onSubmit={event => {
            event.preventDefault()
            if (pending?.taskId) {
              setConfirmTask(true)
              return
            }
            pinned.current = true
            chat.send()
          }}>
            {chat.restored && !pending && !!(draft || chat.held || attachment) && (
              <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-lg bg-paper-sunken px-3 text-caption">
                <span role="status">Draft restored in this tab.</span>
                <button type="button" className={action} disabled={busy} onClick={event => {
                  event.currentTarget.focus({ preventScroll: true })
                  setConfirmDiscard(true)
                }}>Discard draft</button>
              </div>
            )}
            {target && <div className="flex flex-wrap items-center gap-x-3 text-body-sm">
              {chat.unavailableTarget && !pending
                ? chat.targetDeleted ? "Message deleted. Choose a different reply." : "Reply target unavailable here."
                : "Replying to #" + target}
              {chat.unavailableTarget && !chat.targetRow && !pending && target !== threadSeq
                && beforeSeq !== target + 1 && Number.isSafeInteger(target + 1) && (
                  <button type="button" className={action} disabled={disabled}
                    onClick={() => select({ threadSeq, beforeSeq: target + 1 }, { seq: target })}>Show message #{target}</button>
                )}
              {!chat.unavailableTarget && <span className="line-clamp-1 min-w-0 flex-1 text-ink-muted [overflow-wrap:anywhere]">
                {excerpt(reader, chat.targetRow)}
              </span>}
              {chat.reply && !pending && <button type="button" className={action} disabled={disabled}
                onClick={() => setReply(undefined)}>{threadSeq ? "Reply to thread" : "Cancel reply"}</button>}
            </div>}
            {pending?.taskId && (
              <p className="flex items-center gap-2 rounded-md bg-paper-sunken p-3 text-body-sm">
                <Paperclip aria-hidden size={16} className="shrink-0" />
                Task attached. Retrying includes the original task link.
              </p>
            )}
            {chat.held && !pending && <ReviewAttachment viewer={viewer} friend={friend} chat={chat} context={page.context} />}
            {attachment && !pending && (
              <div className="flex items-center justify-between gap-2 rounded-md bg-paper-sunken px-3 text-body-sm [overflow-wrap:anywhere]">
                {attachment.displayTitle}
                <button type="button" aria-label="Remove task" disabled={disabled}
                  className={cn(action, "min-w-11 justify-center")} onClick={() => setAttachment(undefined)}>
                  <X size={15} aria-hidden />
                </button>
              </div>
            )}
            <CommentFormatting input={input} source={draft} disabled={disabled} onChange={setDraft} />
            <textarea ref={input} rows={3} value={draft} aria-label="Message" disabled={disabled}
              className="field-box block min-h-24 w-full resize-y rounded-md border border-line bg-paper p-3 text-body text-ink"
              maxLength={COMMENT_MAX} onChange={e => setDraft(e.target.value)}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              onKeyDown={event => {
                if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return
                event.preventDefault()
                if (!disabled && !chat.held && !event.repeat && !chat.unavailableTarget && (draft.trim() || attachment)) {
                  event.currentTarget.form?.requestSubmit()
                }
              }}
              placeholder={target ? "Write a reply…" : "Write a message…"} />
            <p role="status" className={cn("text-body-sm", !chat.notice && "sr-only")}>{chat.notice}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" className={action} disabled={disabled || !!chat.held} onClick={event => {
                // WebKit can leave the composer focused after a pointer click.
                // Give the dialog a stable return target before it opens.
                event.currentTarget.focus({ preventScroll: true })
                setRun(n => n + 1)
                setPicker(true)
              }}>
                <Paperclip size={15} aria-hidden /> Attach task
              </button>
              <span className="ml-auto text-caption tabular-nums text-ink-muted">
                <span className="mr-3 hidden sm:inline">Ctrl / ⌘ + Enter to send</span>
                {draft.length}/{COMMENT_MAX}
              </span>
              {pending && <>
                <Button type="button" variant="ghost" disabled={busy} onClick={chat.check}>Check chat</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={chat.discard}>Discard draft</Button>
              </>}
              <Button type="submit" disabled={!pending && (!!chat.held || chat.unavailableTarget || (!draft.trim() && !attachment))} loading={busy}>
                <Send size={16} aria-hidden /> {pending ? "Retry send" : "Send"}
              </Button>
            </div>
          </form>
          {mounted && <Attach key={run} open={picker} viewer={viewer} friend={friend} close={() => setPicker(false)} choose={task => {
            setAttachment(task)
            setPicker(false)
          }} />}
          <ConfirmDialog variant="info" isOpen={confirmTask && !!pending?.taskId} title="Retry with attached task?"
            description="This includes the original task link. Access is checked again before delivery. Retrying keeps the same message ID."
            confirmText="Retry with task" onClose={() => setConfirmTask(false)}
            onConfirm={() => {
              setConfirmTask(false)
              if (!pending?.taskId || busy) return
              pinned.current = true
              chat.send()
            }} />
          <ConfirmDialog isOpen={confirmDiscard} title="Discard draft?" confirmText="Discard"
            description="This removes the unsent text and any task link from this draft."
            onClose={() => setConfirmDiscard(false)}
            onConfirm={() => { setConfirmDiscard(false); chat.discard() }} />
          <ConfirmDialog isOpen={!!remove} title="Delete message?" confirmText="Delete"
            description="The text and any task link will be removed. Replies stay in the thread."
            onClose={() => setRemove(undefined)}
            onConfirm={() => {
              if (!remove) return
              afterRemoval.current = remove
              void chat.change({ remove })
            }} />
        </section>
      )}
    </>
  )
}
