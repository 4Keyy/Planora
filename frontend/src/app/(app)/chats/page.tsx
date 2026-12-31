"use client"

import { useCallback, useEffect, useState, useRef } from "react"
import { isAxiosError } from "axios"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { ArrowLeft, Check, ChevronRight, RefreshCw, Search } from "lucide-react"
import { Enter } from "@/components/animated/entrance"
import { PageHeader } from "@/components/layout/page-header"
import { Button } from "@/components/ui/button"
import { StatusPanel } from "@/components/ui/status-panel"
import { useFriendList } from "@/hooks/use-friends"
import { getChats, validChatId, type ChatList } from "@/lib/chats"
import { formatDateTime } from "@/lib/datetime"
import { isDemoSession } from "@/lib/demo/flag"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/store/auth"
import type { FriendDto } from "@/types/auth"
import { sameUserId } from "@/types/todo"
import { Conversation } from "./conversation"
import { keepCurrentFriends } from "./drafts"

const link = "inline-flex min-h-11 items-center gap-2 rounded-sm text-body-sm font-semibold text-accent underline-offset-4 hover:underline active:opacity-70 motion-safe:transition-opacity duration-fast disabled:opacity-50"
const displayName = (f: FriendDto) => [f.firstName, f.lastName].filter(Boolean).join(" ").trim() || "Friend"

const initials = (f: FriendDto) => [f.firstName, f.lastName]
  .map(part => Array.from(part?.trim() || "")[0]).join("").toUpperCase() || "?"

function resultLabel(shown: number, total: number, unread: boolean) {
  if (!total) return unread ? "No unread conversations in these results." : "No matching friends."
  const noun = unread ? "unread chat" : "friend"
  return (shown < total ? shown + " of " : "") + total + " " + noun + (total === 1 ? "" : "s")
}

function Directory({ friends }: { friends: FriendDto[] }) {
  const [list, setList] = useState<ChatList>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<"unavailable" | "earlier">()
  const [search, setSearch] = useState("")
  const [unread, setUnread] = useState(false)
  const [limit, setLimit] = useState(30)
  const request = useRef<AbortController | null>(null)
  const load = useCallback(async (current?: ChatList) => {
    request.current?.abort()
    const c = new AbortController()
    request.current = c
    setLoading(true)
    setError(undefined)
    try {
      const next = await getChats(c.signal, current?.nextCursor ?? undefined)
      if (c.signal.aborted) return
      const combined = [...(current?.items ?? []), ...next.items]
      const unique = new Map(combined.map(item => [item.friendId.toLowerCase(), item]))
      setList({ items: [...unique.values()], nextCursor: next.nextCursor })
    } catch (reason) {
      if (c.signal.aborted) return
      const code = isAxiosError(reason) ? reason.response?.status : undefined
      if (current && isAxiosError(reason) && (!code || code === 408 || code === 429 || code >= 500)) {
        setError("earlier")
      } else {
        setList(undefined)
        setError("unavailable")
      }
    } finally {
      if (!c.signal.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const session = sessionSignal()
    const abort = () => request.current?.abort()
    const visibility = () => {
      if (document.visibilityState === "hidden") { abort(); setList(undefined) }
      else void load()
    }
    void load()
    document.addEventListener("visibilitychange", visibility)
    session.addEventListener("abort", abort)
    return () => {
      abort()
      session.removeEventListener("abort", abort)
      document.removeEventListener("visibilitychange", visibility)
    }
  }, [load])

  const summaries = new Map(list?.items.map(i => [i.friendId.toLowerCase(), i]))
  const query = search.trim().toLowerCase()
  const onlyUnread = unread && error !== "unavailable"
  const matches = friends.filter(f => validChatId(f.id) && displayName(f).toLowerCase().includes(query)
    && (!onlyUnread || (summaries.get(f.id.toLowerCase())?.unread ?? 0) > 0))
    .sort((a, b) => {
      const aTime = summaries.get(a.id.toLowerCase())?.lastAtUtc
      const bTime = summaries.get(b.id.toLowerCase())?.lastAtUtc
      return (bTime ? Date.parse(bTime) : 0) - (aTime ? Date.parse(aTime) : 0) || displayName(a).localeCompare(displayName(b))
    })
  const visible = matches.slice(0, limit)
  return (
    <>
      <PageHeader title="Chats" description="Direct messages with your friends" className="flex-row items-start justify-between gap-3" actions={
        <button className={link} aria-busy={loading || undefined} disabled={loading} onClick={() => void load()}>
          <RefreshCw size={16} aria-hidden className={cn(loading && "motion-safe:animate-spin")} /> Refresh
        </button>
      } />
      <Enter tier="panel" at={120} className="min-w-0 rounded-xl border border-line bg-paper p-3 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div className="relative min-w-0 flex-[1_1_9rem] sm:flex-[1_1_11rem]">
            <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input type="search" value={search} placeholder="Find a friend" aria-label="Find a friend" autoComplete="off"
              className="field-box min-h-11 w-full rounded-md border border-line-strong bg-paper pl-10 pr-3 text-body"
              onChange={event => { setSearch(event.target.value); setLimit(30) }} />
          </div>
          <button type="button" aria-pressed={onlyUnread} aria-label="Unread only" disabled={!list}
            className={cn("inline-flex min-h-11 items-center justify-center gap-2 rounded-md border px-2 text-body-sm font-semibold duration-fast disabled:opacity-50 motion-safe:transition-colors active:border-accent sm:px-3",
              onlyUnread ? "border-accent bg-accent text-accent-ink forced-colors:underline" : "border-line hover:bg-paper-sunken")}
            onClick={() => { setUnread(!unread); setLimit(30) }}>
            <span className="grid size-4 place-items-center rounded-full border border-current">
              {onlyUnread && <Check size={12} aria-hidden className="motion-safe:animate-scale-in" />}
            </span>
            <span>Unread<span className="hidden min-[380px]:inline"> only</span></span>
          </button>
        </div>
        <p role="status" className="my-3 min-h-4 px-1 text-caption tabular-nums text-ink-muted sm:my-4">
          {onlyUnread && list?.nextCursor ? "Showing loaded conversations. Choose Show more to check earlier chats."
            : loading ? "Checking conversations…"
              : error === "unavailable" ? "Chat activity unavailable. Refresh to try again."
                : resultLabel(visible.length, matches.length, onlyUnread)}
        </p>
        <ul className="divide-y divide-line">
          {visible.map(f => {
            const item = summaries.get(f.id.toLowerCase())
            return (
              <li key={f.id}>
                <Link href={"/chats?friendId=" + f.id} prefetch={false}
                  className="group flex min-h-16 items-center gap-3 rounded-lg px-1 py-3 duration-fast hover:bg-paper-sunken focus-visible:bg-paper-sunken active:bg-accent-surface motion-safe:transition-colors sm:gap-4 sm:px-3 sm:py-4">
                  <span aria-hidden className={cn("grid size-10 shrink-0 place-items-center rounded-full border text-caption font-bold sm:size-11",
                    item?.unread ? "border-transparent bg-accent-surface text-accent" : "border-line bg-paper text-ink-muted")}>
                    {initials(f)}
                  </span>
                  <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
                    <p className={item?.unread ? "font-bold" : "col-span-2 font-semibold"}>{displayName(f)}</p>
                    {item && item.unread > 0 && (
                      <span className="max-w-24 rounded-full bg-ink px-2.5 py-1 text-center text-caption font-semibold tabular-nums text-paper sm:row-span-2 sm:max-w-40">
                        {item.unread} unread
                      </span>
                    )}
                    {item && (
                      <time className="col-span-2 text-caption tabular-nums text-ink-muted sm:col-span-1" dateTime={item.lastAtUtc}>
                        {formatDateTime(item.lastAtUtc)}
                      </time>
                    )}
                  </div>
                  <ChevronRight className="hidden shrink-0 text-ink-muted duration-fast motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 motion-safe:group-focus-visible:translate-x-0.5 sm:block" size={16} aria-hidden />
                </Link>
              </li>
            )
          })}
        </ul>
        {error === "earlier" && <p role="status" className="mt-4 text-body-sm text-ink-muted">Couldn’t load earlier conversations. Choose Show more to retry.</p>}
        {(matches.length > limit || list?.nextCursor) && (
          <Button className="mt-4 w-full" variant="outline" loading={loading} onClick={() => {
            setLimit(n => n + 30)
            if (list?.nextCursor) void load(list)
          }}>Show more</Button>
        )}
      </Enter>
    </>
  )
}

function Messages({ viewer, friend }: { viewer: string; friend: string | null }) {
  const { friends, friendStatus, retryFriends, completeSnapshot } = useFriendList(true)
  useEffect(() => {
    if (completeSnapshot && friendStatus === "ready") keepCurrentFriends(viewer, friends)
  }, [completeSnapshot, friendStatus, friends, viewer])
  // A background refresh retains the last verified list for this sign-in. Keep the same
  // conversation and pending command mounted until membership actually changes. The chat
  // API independently binds every read and write to the current friendship.
  const recipient = friend !== null && validChatId(friend) && !sameUserId(friend, viewer)
    ? friends.find(f => sameUserId(friend, f.id)) : undefined
  if (recipient) return <Conversation key={recipient.id} viewer={viewer} friend={recipient.id} name={displayName(recipient)} />
  if (friendStatus === "loading") return <p role="status">Loading friends…</p>
  if (friendStatus === "error") return <StatusPanel title="Couldn’t load friends" tone="alert"
    action={{ label: "Try again", onClick: retryFriends }} />
  if (friend !== null) return <StatusPanel title="Conversation unavailable"
    action={{ label: "Refresh friends", onClick: retryFriends }} />
  if (!friends.length) return <StatusPanel title="Start a conversation"
    description="Add a friend to exchange messages and task links." action={{ label: "Find friends", href: "/profile#friends" }} />
  return <Directory friends={friends} />
}

export default function Chats() {
  const params = useSearchParams()
  const friend = params.get("friendId")
  const viewer = useAuthStore(s => s.isAuthenticated ? s.user?.userId : undefined)
  const epoch = useAuthStore(() => sessionEpoch())
  return (
    <div className="mx-auto w-full max-w-4xl space-y-3 pb-8 text-ink sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <Link href={friend !== null ? "/chats" : "/dashboard"} className={link}>
          <ArrowLeft size={16} aria-hidden /> {friend !== null ? "Chats" : "Dashboard"}
        </Link>
        <Link href="/profile#friends" className={link} prefetch={false}>Manage friends</Link>
      </div>
      {viewer && !isDemoSession() ? <Messages key={viewer + ":" + epoch} viewer={viewer} friend={friend} />
        : <PageHeader title="Chats" description="Sign in to message friends." />}
    </div>
  )
}
