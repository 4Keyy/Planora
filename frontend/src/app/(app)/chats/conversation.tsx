import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { CheckCheck, Loader2, LockKeyhole, Paperclip, Reply, Send, X } from "lucide-react"
import { CommentFormatting } from "@/components/todos/edit-todo-modal/comment-formatting"
import { FriendAvatar } from "@/components/todos/edit-todo-modal/friend-avatar"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Overlay } from "@/components/ui/overlay"
import { StatusPanel } from "@/components/ui/status-panel"
import { useExitPresence } from "@/hooks/use-exit-presence"
import { getSharedTasks, reviewDraftTask, type ChatTask } from "@/lib/chats"
import { COMMENT_MAX } from "@/lib/limits"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { cn } from "@/lib/utils"
import type { FriendDto } from "@/types/auth"
import { chatAction as action, excerpt, firstUnread, MessageList, useMessageReader } from "./message-list"
import { useConversation } from "./use-conversation"

function Attach({ open, viewer, friend, close, choose }: {
  open: boolean
  viewer: string; friend: string; close: () => void; choose: (t: ChatTask) => void
}) {
  const [request, setRequest] = useState({ number: 1 })
  const panel = useRef<HTMLDivElement>(null)
  const [list, setList] = useState<Awaited<ReturnType<typeof getSharedTasks>> | null>()
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void getSharedTasks(viewer, friend, request.number, controller.signal).then(result => {
      if (!controller.signal.aborted) setList(result)
    }).catch(() => { if (!controller.signal.aborted) setList(null) })
    return () => controller.abort()
  }, [open, request, friend, viewer])
  useLayoutEffect(() => {
    if (open && list !== undefined && document.activeElement === panel.current) {
      panel.current?.querySelector("button")?.focus()
    }
  }, [open, list])
  function load(number: number) {
    // Keep focus inside the dialog while the page button disappears. A move to Cancel wins.
    panel.current?.focus({ preventScroll: true })
    setList(undefined)
    setRequest({ number })
  }
  return (
    <Overlay open={open} title="Attach task" onClose={close} className="overscroll-contain"
      description="Choose one of your open tasks already shared with this friend. Sending a link doesn’t change access or assign work.">
      <div ref={panel} tabIndex={-1} inert={!open} className="space-y-4 p-4 sm:p-6">
        {list ? (
          <>
            {list.tasks.length ? (
              <ul className="max-h-[42dvh] divide-y divide-line overflow-y-auto p-1">
                {list.tasks.map(t => (
                  <li key={t.id}>
                    <button className="group flex min-h-12 w-full items-center gap-3 rounded-md p-3 text-left text-body-sm font-semibold [overflow-wrap:anywhere] duration-fast hover:bg-paper-sunken active:bg-accent-surface motion-safe:transition-colors"
                      onClick={() => choose(t)}>
                      <Paperclip aria-hidden size={16} className="shrink-0 text-ink-muted duration-fast group-hover:text-ink motion-safe:transition-transform motion-safe:group-hover:-rotate-12" />
                      <span className="min-w-0">{t.displayTitle}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p role="status" className="text-body-sm">No shared tasks on this page.</p>}
            <div className="flex flex-wrap items-center justify-center gap-3 border-t border-line pt-3 text-body-sm tabular-nums">
              {request.number > 1 && <button className={action} onClick={() => load(request.number - 1)}>Previous</button>}
              <span>Page {request.number}</span>
              {list.more && <button className={action} onClick={() => load(request.number + 1)}>Next</button>}
            </div>
          </>
        ) : list === null ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-paper-sunken px-3 py-2 text-body-sm">
            <p role="status">Couldn’t load shared tasks.</p>
            <button className={cn(action, "text-ink")} onClick={() => load(request.number)}>Retry tasks</button>
          </div>
        ) : <p role="status">Loading tasks…</p>}
        <Button variant="ghost" className="w-full" onClick={close}>Cancel</Button>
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
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-line bg-paper-sunken px-3 py-2 text-body-sm">
      <span className="min-w-0 flex-[1_1_10rem] [overflow-wrap:anywhere]">
        {checked?.displayTitle ?? "Review the saved task link before sending."}
      </span>
      {checked ? <button type="button" className={action} onClick={() => chat.restoreCard(checked)}>Keep task</button>
        : <button type="button" className={action} disabled={checking} aria-busy={checking || undefined} onClick={review}>{checking ? "Checking…" : "Review task"}</button>}
      <button type="button" className={action} onClick={() => chat.setAttachment(undefined)}>Remove task</button>
    </div>
  )
}

export function Conversation({ viewer, recipient, name }: { viewer: string; recipient: FriendDto; name: string }) {
  const friend = recipient.id
  const chat = useConversation(viewer, friend)
  const { page, selection, select, busy, pending, draft, setDraft, attachment, setAttachment, target, setReply } = chat
  const { threadSeq, afterSeq, beforeSeq } = selection
  const reader = useMessageReader()
  const quote = useMemo(() => excerpt(reader, chat.targetRow), [reader, chat.targetRow])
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
  const [removing, setRemoving] = useState<number>()
  const afterRemoval = useRef<number | null>(null)
  useEffect(() => {
    // Consume this return target once, including when a failed delete leaves the row intact.
    const seq = afterRemoval.current
    if (!seq || removing) return
    afterRemoval.current = null
    if (!page) return
    const active = document.activeElement
    if (active !== document.body && !active?.closest('[role="dialog"][data-state="closed"]')) return
    const marker = document.getElementById("deleted-" + seq)
    const target = marker ?? document.getElementById("remove-" + seq)
    target?.focus()
  }, [page, removing])

  useEffect(() => {
    if (!page) {
      pinned.current = true
      afterRemoval.current = null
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
    <section aria-label="Conversation" data-chat-conversation className="flex h-[calc(100dvh-var(--bar-clearance)-5rem)] min-h-[32rem] min-w-0 flex-col overflow-y-auto rounded-xl border border-line bg-paper p-3 shadow-sm sm:px-5 sm:pb-4 sm:pt-3">
      <header className="mb-1 flex shrink-0 items-center gap-3 border-b border-line pb-3 sm:gap-4">
        <FriendAvatar friend={recipient} size={48} />
        <div className="min-w-0">
          <h1 className="line-clamp-2 text-body font-bold tracking-tight text-ink [overflow-wrap:anywhere] sm:text-title-sm" title={name}>{name}</h1>
          <p className="flex items-center gap-1.5 text-caption font-medium text-ink-muted">
            <LockKeyhole size={13} aria-hidden /> {page && threadSeq ? "Thread #" + threadSeq : "Direct messages"}
          </p>
        </div>
      </header>
      {!page ? <p role="status" className="m-auto flex items-center gap-2 text-body-sm text-ink-muted">
        <Loader2 size={16} aria-hidden className="motion-safe:animate-spin" /> Loading messages…
      </p> : (
        <>
          <MessageList reader={reader} page={page} chat={chat} viewer={viewer} name={name} pinned={pinned}
            disabled={disabled} removing={removing} remove={setRemove} reply={seq => { setReply(seq); input.current?.focus() }}>
            {threadSeq && <button className={action} disabled={disabled} onClick={() => select({})}>All messages</button>}
            {older && <button className={action} disabled={disabled} aria-label="Older messages"
              onClick={() => select({ threadSeq, beforeSeq: page.items[0].seq })}>
              <span>Older<span className="hidden sm:inline"> messages</span></span>
            </button>}
            {newer && <button className={action} disabled={disabled} aria-label="Newer messages"
              onClick={() => select({ threadSeq, afterSeq: last })}>
              <span>Newer<span className="hidden sm:inline"> messages</span></span>
            </button>}
            {(beforeSeq || afterSeq) && (
              <button className={action} disabled={disabled} onClick={() => select({ threadSeq })}>Latest</button>
            )}
            {!threadSeq && last && firstUnread(page, viewer) && (
              <button className={cn(action, "text-ink")} disabled={disabled} aria-busy={chat.activity === "read" || undefined}
                onClick={() => void chat.change({ read: last })}>
                {chat.activity === "read" ? <Loader2 aria-hidden size={16} className="motion-safe:animate-spin" /> : <CheckCheck aria-hidden size={16} />}
                Mark read
              </button>
            )}
          </MessageList>

          <form className="mt-2 min-w-0 shrink-0 space-y-2 border-t border-line pt-2 sm:mt-3 sm:pt-3" onSubmit={event => {
            event.preventDefault()
            if (busy) return
            if (pending?.taskId) {
              setConfirmTask(true)
              return
            }
            pinned.current = true
            chat.send()
          }}>
            {chat.restored && !pending && !!(draft || chat.held || attachment) && (
              <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-lg bg-paper-sunken px-3 py-1 text-caption motion-safe:animate-fade-in">
                <span role="status">Draft restored in this tab.</span>
                <button type="button" className={action} disabled={busy} onClick={event => {
                  event.currentTarget.focus({ preventScroll: true })
                  setConfirmDiscard(true)
                }}>Discard draft</button>
              </div>
            )}
            {target && <div className="flex flex-wrap items-center gap-x-2 rounded-md border-l-2 border-accent bg-paper-sunken px-3 py-2 text-body-sm motion-safe:animate-fade-in">
              <div id="chat-reply" className="min-w-0 flex-[1_1_10rem] py-1 [overflow-wrap:anywhere]">
                <span className="flex items-center gap-2 font-semibold">
                  <Reply aria-hidden size={15} className="shrink-0" />
                  {chat.unavailableTarget && !pending
                    ? chat.targetDeleted ? "Message deleted. Choose a different reply." : "Reply target unavailable here."
                    : "Replying to #" + target}
                </span>
                {!chat.unavailableTarget && chat.targetRow && <span className="mt-1 line-clamp-2 text-caption text-ink-muted">
                  {quote}
                </span>}
              </div>
              {chat.unavailableTarget && !chat.targetRow && !pending && target !== threadSeq
                && beforeSeq !== target + 1 && Number.isSafeInteger(target + 1) && (
                  <button type="button" className={action} disabled={disabled}
                    onClick={() => select({ threadSeq, beforeSeq: target + 1 }, { seq: target })}>Show message #{target}</button>
                )}
              {chat.reply && !pending && <button type="button" className={action} disabled={disabled}
                onClick={() => { setReply(undefined); input.current?.focus() }}>{threadSeq ? "Reply to thread" : "Cancel reply"}</button>}
            </div>}
            {pending?.taskId && (
              <p className="flex items-center gap-2 rounded-md bg-paper-sunken p-3 text-body-sm">
                <Paperclip aria-hidden size={16} className="shrink-0" />
                Task attached. Retrying includes the original task link.
              </p>
            )}
            {chat.held && !pending && <ReviewAttachment viewer={viewer} friend={friend} chat={chat} context={page.context} />}
            {attachment && !pending && (
              <div className="flex items-center gap-2 rounded-md border border-line bg-paper-sunken py-1 pl-3 pr-1 text-body-sm motion-safe:animate-fade-in">
                <Paperclip size={16} aria-hidden className="shrink-0 text-ink-muted" />
                <span className="min-w-0 flex-1 py-1 font-semibold [overflow-wrap:anywhere]">{attachment.displayTitle}</span>
                <button type="button" aria-label="Remove task" disabled={disabled}
                  className={cn(action, "shrink-0 rounded-full")} onClick={() => { setAttachment(undefined); input.current?.focus() }}>
                  <X size={15} aria-hidden />
                </button>
              </div>
            )}
            <CommentFormatting input={input} source={draft} disabled={disabled} onChange={setDraft} />
            <textarea ref={input} rows={2} value={draft} aria-label="Message" disabled={!!pending} readOnly={busy}
              aria-describedby={target ? "chat-reply" : undefined}
              className="field-box block max-h-[35dvh] min-h-16 w-full resize-y rounded-lg border border-line-strong bg-paper px-3 py-2 text-body text-ink disabled:bg-paper-sunken sm:px-4"
              maxLength={COMMENT_MAX} onChange={e => setDraft(e.target.value)}
              aria-keyshortcuts={chat.reply && !disabled ? "Control+Enter Meta+Enter Escape" : "Control+Enter Meta+Enter"}
              onKeyDown={event => {
                if (event.defaultPrevented || event.nativeEvent.isComposing) return
                if (event.key === "Escape" && chat.reply && !disabled && !event.repeat && !picker && !confirmDiscard && !remove) {
                  event.preventDefault()
                  event.stopPropagation()
                  setReply(undefined)
                  return
                }
                if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return
                event.preventDefault()
                if (!disabled && !chat.held && !event.repeat && !chat.unavailableTarget && (draft.trim() || attachment)) {
                  event.currentTarget.form?.requestSubmit()
                }
              }}
              placeholder={target ? "Write a reply…" : "Write a message…"} />
            {pending && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-paper-sunken p-1">
                <Button type="button" variant="ghost" className="flex-1 px-2" disabled={busy} onClick={chat.check}>Check chat</Button>
                <Button type="button" variant="ghost" className="flex-1 px-2" disabled={busy} onClick={chat.discard}>Discard draft</Button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={cn(action, "bg-paper-sunken")} title="Attach task" disabled={disabled || !!chat.held} onClick={event => {
                // WebKit can leave the composer focused after a pointer click.
                // Give the dialog a stable return target before it opens.
                event.currentTarget.focus({ preventScroll: true })
                setRun(n => n + 1)
                setPicker(true)
              }}>
                <Paperclip size={16} aria-hidden /><span className="sr-only min-[360px]:not-sr-only">Attach task</span>
              </button>
              <span className="ml-auto text-caption tabular-nums text-ink-muted">
                {!pending && <span className="mr-3 hidden sm:inline">Ctrl / ⌘ + Enter to send</span>}
                {draft.length}/{COMMENT_MAX}
              </span>
              <Button type="submit" disabled={busy || (!pending && (!!chat.held || chat.unavailableTarget || (!draft.trim() && !attachment)))}
                loading={chat.activity === "send"} className="px-3 sm:px-5">
                <Send size={16} aria-hidden /> {pending ? "Retry send" : "Send"}
              </Button>
            </div>
            <p role="status" className={cn("text-body-sm text-ink-muted", chat.notice ? "motion-safe:animate-fade-in" : "sr-only")}>{chat.notice}</p>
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
              if (!remove || busy || pending || removing) return
              afterRemoval.current = remove
              setRemoving(remove)
              void chat.change({ remove }).finally(() => setRemoving(undefined))
            }} />
        </>
      )}
    </section>
  )
}
