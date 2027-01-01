import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react"
import Link from "next/link"
import { ArrowDown, ArrowUpRight, ChevronDown, ChevronUp, ListChecks, Loader2, MessageCircle, Reply, Search, Trash2, X } from "lucide-react"
import { FormattedMessage } from "@/components/todos/edit-todo-modal/comment-formatting"
import type { ChatMessage, ChatPage } from "@/lib/chats"
import { formatDateTime } from "@/lib/datetime"
import { cn } from "@/lib/utils"
import { sameUserId } from "@/types/todo"
import type { useConversation } from "./use-conversation"

export const chatAction = "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-1.5 text-caption font-semibold text-ink-muted duration-fast enabled:hover:bg-accent-surface enabled:hover:text-ink enabled:active:bg-paper-muted focus-visible:text-ink disabled:opacity-50 motion-safe:transition-colors sm:px-2"
const icon = cn(chatAction, "shrink-0 rounded-full")
const messageAction = cn(chatAction, "enabled:hover:bg-paper")
const behavior = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"

export function firstUnread(page: ChatPage, viewer: string) {
  return page.items.find(m => !m.deleted && m.seq > page.readThroughSeq && !sameUserId(m.senderId, viewer))?.seq
}

type Reader = (source: string) => string

// Load the exact same Markdown profile as the renderer, only inside an open conversation.
export function useMessageReader() {
  const [reader, setReader] = useState<Reader>()
  useEffect(() => {
    let current = true
    void import("@/components/todos/edit-todo-modal/comment-markdown").then(({ visibleMarkdown }) => {
      if (current) setReader(() => visibleMarkdown)
    }).catch(() => { /* Keep link targets out of plain-text previews on chunk errors. */ })
    return () => { current = false }
  }, [])
  return reader
}

export function excerpt(reader: Reader | undefined, message?: ChatMessage) {
  if (!message || message.deleted) return ""
  const text = (message.body && reader?.(message.body)) || message.task?.displayTitle
    || (message.kind === "task" ? "Task unavailable" : "Show original")
  if (text.length <= 100) return text
  const end = (text.codePointAt(98) ?? 0) > 0xffff ? 98 : 99
  return text.slice(0, end).trimEnd() + "…"
}

type Props = {
  viewer: string; name: string; page: ChatPage; disabled: boolean; reader?: Reader
  chat: ReturnType<typeof useConversation>
  pinned: RefObject<boolean>
  children: ReactNode
  reply: (seq: number) => void; remove: (seq: number) => void; removing?: number
}

export function MessageList({ page, chat, pinned, viewer, name, disabled, reply, remove, removing, reader, children }: Props) {
  const { jump, select, selection: { threadSeq } } = chat
  const list = useRef<HTMLOListElement>(null)
  const [away, setAway] = useState(false)
  const [find, setFind] = useState(false)
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState<number>()
  const trigger = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const query = search.trim().toLowerCase()
  // Several replies can quote the same Markdown. Typing in the composer must
  // not parse the transcript again, and a fresh page must replace every quote.
  const quotes = useMemo(() => {
    const sources = new Map(page.items.map(row => [row.seq, row]))
    const previews = new Map<number, string>()
    for (const { deleted, replyToSeq } of page.items) {
      if (deleted || !replyToSeq || previews.has(replyToSeq)) continue
      const source = sources.get(replyToSeq)
      previews.set(replyToSeq, source ? excerpt(reader, source) || "Deleted" : "Show original")
    }
    return previews
  }, [page.items, reader])
  const searchable = useMemo(() => !find || !reader ? [] : page.items.filter(m => !m.deleted).map(m => ({
    seq: m.seq, text: reader(m.body).toLowerCase(), task: m.task?.displayTitle.toLowerCase(),
  })), [find, reader, page.items])
  const matches = !query ? [] : searchable.filter(row => row.text.includes(query) || row.task?.includes(query))
  const current = Math.max(0, matches.findIndex(row => row.seq === selected))
  const hit = matches[current]?.seq
  const last = page.items.at(-1)?.seq
  const unread = firstUnread(page, viewer)

  function trackPosition(node: HTMLOListElement) {
    pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40
    setAway(!pinned.current)
  }
  function close(restoreFocus = true) {
    setFind(false)
    setSearch("")
    setSelected(undefined)
    if (restoreFocus) {
      // A match already in view may never have emitted a scroll event.
      if (list.current) trackPosition(list.current)
      trigger.current?.focus()
    }
  }
  function closeOnEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.key !== "Escape" || event.nativeEvent.isComposing) return
    event.preventDefault()
    close()
  }
  function move(delta: number) {
    if (matches.length) setSelected(matches[(current + matches.length + delta) % matches.length].seq)
  }
  useEffect(() => { if (find) field.current?.focus() }, [find])

  useEffect(() => {
    const node = list.current
    if (!node) return
    const follow = () => { if (pinned.current) node.scrollTop = node.scrollHeight }
    follow()
    if (typeof ResizeObserver === "undefined") return
    // A formatted message can change height after Markdown finishes loading.
    const observer = new ResizeObserver(follow)
    for (const row of node.children) observer.observe(row)
    return () => observer.disconnect()
  }, [last, pinned])

  useEffect(() => {
    if (!hit) return
    const target = document.getElementById("message-" + hit)
    pinned.current = false
    target?.scrollIntoView?.({ block: "nearest", behavior: behavior() })
  }, [hit, pinned])

  useEffect(() => {
    if (!jump) return
    const target = document.getElementById("message-" + jump.seq)
    pinned.current = false
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: "nearest", behavior: behavior() })
  }, [jump, pinned])

  return (
    <>
      <div className={cn("relative mb-1 flex shrink-0 flex-wrap items-center gap-1 empty:hidden sm:gap-x-2", !!page.items.length && "pr-12")}>
        {!!page.items.length && <button ref={trigger} className={cn(chatAction, find && "bg-accent-surface text-accent forced-colors:underline")}
          aria-expanded={find} aria-label="Find in messages" disabled={!reader}
          onKeyDown={find ? closeOnEscape : undefined} onClick={() => find ? close() : setFind(true)}>
          <Search size={16} aria-hidden /> <span>Find<span className="hidden sm:inline"> in messages</span></span>
        </button>}
        {chat.jump?.back && <button className={cn(chatAction, "bg-paper-sunken text-ink")} disabled={disabled} onClick={chat.backToReply}>Back to reply</button>}
        {children}
        {!!page.items.length && away && (
          <button type="button" className={cn(icon, "absolute right-0 top-0 size-11 bg-ink text-paper enabled:hover:bg-accent enabled:hover:text-paper enabled:active:bg-ink focus-visible:text-paper")}
            aria-label="Bottom of page" title="Bottom of page"
            onClick={() => {
              pinned.current = true
              const row = list.current?.lastElementChild as HTMLElement | null
              row?.focus({ preventScroll: true })
              row?.scrollIntoView?.({ block: "end", behavior: behavior() })
            }}>
            <ArrowDown size={17} aria-hidden className="motion-safe:animate-fade-in" />
          </button>
        )}
      </div>
      {find && (
        <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 rounded-lg border border-line bg-paper-sunken p-2 motion-safe:animate-fade-in sm:grid-cols-[minmax(0,1fr)_6rem_auto] sm:gap-2" role="search">
          <input ref={field} type="search" autoComplete="off" maxLength={2000}
            className="field-box col-span-2 min-h-11 min-w-0 rounded-md border border-line-strong bg-paper px-3 text-body sm:col-span-1"
            aria-label="Find on this page" placeholder="Find on this page" value={search}
            onChange={event => { setSearch(event.target.value); setSelected(undefined) }}
            onKeyDown={event => {
              closeOnEscape(event)
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return
              event.preventDefault()
              move(event.shiftKey ? -1 : 1)
            }} />
          <span role="status" className="mx-1 text-caption font-semibold tabular-nums text-ink-muted sm:text-center">
            {query ? matches.length ? (current + 1) + " of " + matches.length : "No matches" : "This page"}
          </span>
          <div className="flex gap-1">
            <button type="button" className={icon} aria-label="Previous match" onKeyDown={closeOnEscape} disabled={matches.length < 2}
              onClick={() => move(-1)}><ChevronUp aria-hidden size={16} /></button>
            <button type="button" className={icon} aria-label="Next match" onKeyDown={closeOnEscape} disabled={matches.length < 2}
              onClick={() => move(1)}><ChevronDown aria-hidden size={16} /></button>
            <button type="button" className={icon} aria-label="Close search" onKeyDown={closeOnEscape}
              onClick={() => close()}><X size={16} aria-hidden /></button>
          </div>
        </div>
      )}
      {!page.items.length && (
        <div className="grid min-h-44 flex-1 content-center justify-items-center gap-2 rounded-lg bg-gradient-to-b from-paper via-paper-sunken to-paper p-4 text-center text-body-sm text-ink-muted">
          <span className="mb-1 grid size-14 place-items-center rounded-full border border-line bg-paper text-ink shadow-sm motion-safe:animate-scale-in">
            <MessageCircle aria-hidden size={25} strokeWidth={1.7} />
          </span>
          <p className="text-body font-bold text-ink">No messages here yet.</p>
          <p>Write a message or attach a shared task.</p>
        </div>
      )}
      <ol ref={list} aria-label="Messages" hidden={!page.items.length}
        className="min-h-40 flex-1 space-y-3 overflow-y-auto rounded-lg bg-paper-sunken p-2 [scrollbar-gutter:stable] sm:space-y-4 sm:overscroll-contain sm:p-4"
        onScroll={event => trackPosition(event.currentTarget)}>
        {page.items.map(m => {
          const mine = sameUserId(m.senderId, viewer)
          return (
            <li key={m.id} tabIndex={-1} id={"message-" + m.seq} aria-current={hit === m.seq || undefined}
              className="group/message scroll-my-2 rounded-xl motion-safe:animate-fade-in">
              {m.seq === unread && (
                <div className="mb-3 flex items-center gap-3 text-caption font-semibold text-accent">
                  <span className="h-px flex-1 bg-line" />
                  <span className="inline-flex items-center gap-2"><span aria-hidden className="size-1.5 rounded-full bg-accent" />Unread messages</span>
                  <span className="h-px flex-1 bg-line" />
                </div>
              )}
              <div className={cn("w-fit max-w-[94%] rounded-xl border px-3 pb-1.5 pt-3 shadow-sm [overflow-wrap:anywhere] duration-fast motion-safe:transition-colors sm:max-w-[76%] sm:px-4",
                "group-focus/message:outline group-focus/message:outline-2 group-focus/message:outline-offset-2 group-focus/message:outline-focus",
                mine ? "ml-auto rounded-br-sm bg-accent-surface" : "rounded-bl-sm bg-paper",
                hit === m.seq ? "border-accent ring-1 ring-inset ring-accent forced-colors:border-dashed" : "border-line")}>
                <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-caption tabular-nums text-ink-muted sm:mb-3">
                  <strong className="min-w-0 text-body-sm text-ink">{mine ? "You" : name}</strong>
                  <time dateTime={m.createdAtUtc}>{formatDateTime(m.createdAtUtc)}</time>
                  <span className="ml-auto">#{m.seq}</span>
                </div>
                {!m.deleted && m.replyToSeq && (
                  <button className="mb-3 block min-h-11 w-full rounded-md border-l-2 border-accent bg-paper px-3 py-2 text-left text-caption underline-offset-2 duration-fast enabled:hover:underline enabled:active:bg-paper-sunken disabled:opacity-50 motion-safe:transition-colors"
                    type="button" aria-label={"Go to message #" + m.replyToSeq} disabled={disabled}
                    onClick={() => { close(false); chat.goTo(m.replyToSeq!, m.seq, m.rootSeq) }}>
                    <span className="block font-semibold text-accent">Reply to #{m.replyToSeq}</span>
                    <span className="mt-1 line-clamp-2 text-ink-muted">{quotes.get(m.replyToSeq)}</span>
                  </button>
                )}
                {m.deleted ? <p tabIndex={-1} id={"deleted-" + m.seq} className="rounded-sm text-body-sm italic text-ink-muted focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-focus">Message deleted</p> : (
                  <>
                    {m.body && <FormattedMessage source={m.body} />}
                    {m.kind === "task" && (m.task ? (
                      <Link href={"/branch/" + m.task.id} prefetch={false}
                        className="group/task mt-2 flex min-h-16 items-center gap-3 rounded-lg bg-ink px-3 py-3 text-body-sm text-paper duration-fast hover:bg-gray-800 active:bg-gray-900 motion-safe:transition-colors sm:min-w-72 sm:px-4">
                        <ListChecks size={20} aria-hidden className="shrink-0" />
                        <span className="grid min-w-0 flex-1 gap-1">
                          <span className="text-caption font-medium opacity-80">Shared task</span>
                          <span className="font-bold">{m.task.displayTitle}</span>
                          <span className="mt-1 flex items-center gap-1 text-caption font-semibold">
                            Open task
                            <ArrowUpRight size={15} className="shrink-0 duration-fast motion-safe:transition-transform motion-safe:group-hover/task:-translate-y-0.5 motion-safe:group-hover/task:translate-x-0.5" aria-hidden />
                          </span>
                        </span>
                      </Link>
                    ) : <p className="mt-1 text-body-sm text-ink-muted">Task unavailable</p>)}
                  </>
                )}
                <div className="-mx-1 -mb-1 mt-2 flex flex-wrap items-center gap-x-1 empty:hidden sm:gap-x-2">
                  {!m.deleted && (
                    <button className={messageAction} disabled={disabled} onClick={() => reply(m.seq)}><Reply size={15} aria-hidden /> Reply</button>
                  )}
                  {!threadSeq && <button className={messageAction} disabled={disabled}
                    onClick={() => select({ threadSeq: m.rootSeq })}>
                    <MessageCircle size={14} aria-hidden /> View thread
                  </button>}
                  {mine && !m.deleted && (
                    <button id={"remove-" + m.seq} className={cn(icon, "ml-auto enabled:hover:bg-alert-surface enabled:hover:text-alert-ink")}
                      disabled={disabled || !!removing} aria-busy={removing === m.seq || undefined}
                      aria-label="Delete message" onClick={event => {
                        event.currentTarget.focus({ preventScroll: true })
                        remove(m.seq)
                      }}>
                      {removing === m.seq ? <Loader2 size={15} aria-hidden className="motion-safe:animate-spin" /> : <Trash2 size={15} aria-hidden />}
                    </button>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ol>
    </>
  )
}
