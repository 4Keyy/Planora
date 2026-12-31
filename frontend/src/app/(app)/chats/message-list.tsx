import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react"
import Link from "next/link"
import { ArrowDown, ArrowUpRight, ChevronDown, ChevronUp, MessageCircle, Reply, Search, Trash2, X } from "lucide-react"
import { FormattedMessage } from "@/components/todos/edit-todo-modal/comment-formatting"
import type { ChatMessage, ChatPage } from "@/lib/chats"
import { formatDateTime } from "@/lib/datetime"
import { cn } from "@/lib/utils"
import { sameUserId } from "@/types/todo"
import type { useConversation } from "./use-conversation"

export const chatAction = "inline-flex min-h-11 items-center gap-1.5 rounded-sm px-1 text-caption font-semibold text-ink-muted duration-fast hover:text-ink hover:underline disabled:opacity-50 motion-safe:transition-colors"
const icon = cn(chatAction, "min-w-11 justify-center rounded-full hover:bg-paper-sunken")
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
  reply: (seq: number) => void; remove: (seq: number) => void
}

export function MessageList({ page, chat, pinned, viewer, name, disabled, reply, remove, reader, children }: Props) {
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

  function close(restoreFocus = true) {
    setFind(false)
    setSearch("")
    setSelected(undefined)
    if (restoreFocus) trigger.current?.focus()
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
      <div className="flex flex-wrap items-center gap-x-2 sm:gap-x-4">
        {!!page.items.length && <button ref={trigger} className={cn(chatAction, find && "bg-accent-surface text-accent")} aria-expanded={find} disabled={!reader}
          onClick={() => find ? close() : setFind(true)}>
          <Search size={15} aria-hidden /> Find in messages
        </button>}
        {chat.jump?.back && <button className={chatAction} disabled={disabled} onClick={chat.backToReply}>Back to reply</button>}
        {children}
      </div>
      {find && (
        <div className="mb-2 flex flex-wrap items-center gap-x-2 rounded-lg border border-line bg-paper-sunken p-2 motion-safe:animate-fade-in" role="search">
          <input ref={field} type="search" autoComplete="off" maxLength={2000}
            className="field-box min-h-11 min-w-0 flex-[1_1_100%] rounded-md border border-line-strong bg-paper px-3 text-body sm:basis-40"
            aria-label="Find on this page" placeholder="Find on this page" value={search}
            onChange={event => { setSearch(event.target.value); setSelected(undefined) }}
            onKeyDown={event => {
              closeOnEscape(event)
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return
              event.preventDefault()
              move(event.shiftKey ? -1 : 1)
            }} />
          <span role="status" className="mx-1 text-caption tabular-nums text-ink-muted">
            {query ? matches.length ? (current + 1) + " of " + matches.length : "No matches" : "This page"}
          </span>
          <div className="ml-auto flex">
            <button type="button" className={icon} aria-label="Previous match" onKeyDown={closeOnEscape} disabled={matches.length < 2}
              onClick={() => move(-1)}><ChevronUp aria-hidden size={16} /></button>
            <button type="button" className={icon} aria-label="Next match" onKeyDown={closeOnEscape} disabled={matches.length < 2}
              onClick={() => move(1)}><ChevronDown aria-hidden size={16} /></button>
            <button type="button" className={icon} aria-label="Close search" onKeyDown={closeOnEscape}
              onClick={() => close()}><X size={16} aria-hidden /></button>
          </div>
        </div>
      )}
      {!page.items.length && <p className="py-6 text-center text-body-sm text-ink-muted">No messages here yet.</p>}
      <ol ref={list} aria-label="Messages" hidden={!page.items.length}
        className="max-h-[clamp(12rem,calc(100dvh-var(--bar-clearance)-27rem),36rem)] space-y-4 overflow-y-auto overscroll-contain p-1 [scrollbar-gutter:stable]"
        onScroll={event => {
          const node = event.currentTarget
          pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40
          setAway(!pinned.current)
        }}>
        {page.items.map(m => {
          const mine = sameUserId(m.senderId, viewer)
          return (
            <li key={m.id} tabIndex={-1} id={"message-" + m.seq} aria-current={hit === m.seq || undefined} className="scroll-my-1 rounded-xl">
              {m.seq === unread && (
                <div className="mb-2 flex items-center gap-2 text-caption font-semibold text-accent">
                  <span className="h-px flex-1 bg-line" />Unread messages<span className="h-px flex-1 bg-line" />
                </div>
              )}
              <div className={cn("w-fit max-w-full rounded-xl border p-3 [overflow-wrap:anywhere] duration-fast motion-safe:transition-colors sm:max-w-[85%] sm:px-4",
                mine ? "ml-auto rounded-br-sm bg-accent-surface" : "rounded-bl-sm bg-paper-sunken",
                hit === m.seq ? "border-accent ring-1 ring-accent" : "border-line")}>
                <div className="mb-2 flex flex-wrap items-baseline gap-x-2 text-caption text-ink-muted">
                  <strong className="text-ink">{mine ? "You" : name}</strong>
                  <time dateTime={m.createdAtUtc}>{formatDateTime(m.createdAtUtc)}</time>
                  <span>#{m.seq}</span>
                </div>
                {!m.deleted && m.replyToSeq && (
                  <button className="mb-2 block min-h-11 w-full rounded-md border-l-2 border-accent bg-paper px-2 py-1 text-left text-caption hover:underline"
                    type="button" aria-label={"Go to message #" + m.replyToSeq} disabled={disabled}
                    onClick={() => { close(false); chat.goTo(m.replyToSeq!, m.seq, m.rootSeq) }}>
                    <span className="block font-semibold text-accent">Reply to #{m.replyToSeq}</span>
                    <span className="line-clamp-2">{quotes.get(m.replyToSeq)}</span>
                  </button>
                )}
                {m.deleted ? <p tabIndex={-1} id={"deleted-" + m.seq} className="text-body-sm italic text-ink-muted">Message deleted</p> : (
                  <>
                    {m.body && <FormattedMessage source={m.body} />}
                    {m.kind === "task" && (m.task ? (
                      <Link href={"/branch/" + m.task.id} prefetch={false}
                        className="mt-2 flex min-h-12 items-center justify-between gap-3 rounded-md border border-line bg-paper p-2 text-body-sm font-semibold text-accent hover:underline">
                        {m.task.displayTitle}<ArrowUpRight size={16} className="shrink-0" aria-hidden />
                      </Link>
                    ) : <p className="mt-1 text-body-sm text-ink-muted">Task unavailable</p>)}
                  </>
                )}
                <div className="-mb-2 mt-1 flex flex-wrap gap-x-1 sm:gap-x-3">
                  {!m.deleted && (
                    <button className={chatAction} disabled={disabled} onClick={() => reply(m.seq)}><Reply size={14} aria-hidden /> Reply</button>
                  )}
                  {!threadSeq && <button className={chatAction} disabled={disabled}
                    onClick={() => select({ threadSeq: m.rootSeq })}>
                    <MessageCircle size={14} aria-hidden /> View thread
                  </button>}
                  {mine && !m.deleted && (
                    <button className={cn(icon, "ml-auto hover:text-alert")} disabled={disabled}
                      aria-label="Delete message" onClick={() => remove(m.seq)}>
                      <Trash2 size={15} aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ol>
      {away && (
        <button type="button" className={cn(chatAction, "mx-auto flex text-accent")}
          onClick={() => {
            pinned.current = true
            const row = list.current?.lastElementChild as HTMLElement | null
            row?.focus({ preventScroll: true })
            row?.scrollIntoView?.({ block: "end", behavior: behavior() })
          }}><ArrowDown size={15} aria-hidden /> Bottom of page</button>
      )}
    </>
  )
}
