"use client"

import { useCallback, useEffect, useState, useRef } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { ArrowLeft, ChevronRight, RefreshCw } from "lucide-react"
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

const link = "inline-flex min-h-11 items-center gap-1 rounded-sm text-body-sm font-semibold text-accent hover:underline"
const displayName = (f: FriendDto) => [f.firstName, f.lastName].filter(Boolean).join(" ").trim() || "Friend"

const initials = (f: FriendDto) => [f.firstName, f.lastName]
  .map(part => Array.from(part?.trim() || "")[0]).join("").toUpperCase() || "?"

function Directory({ friends }: { friends: FriendDto[] }) {
  const [list, setList] = useState<ChatList>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [search, setSearch] = useState("")
  const [unread, setUnread] = useState(false)
  const [limit, setLimit] = useState(30)
  const request = useRef<AbortController | null>(null)
  const load = useCallback(async (current?: ChatList) => {
    request.current?.abort()
    const c = new AbortController()
    request.current = c
    setLoading(true)
    setError(false)
    try {
      const next = await getChats(c.signal, current?.nextCursor ?? undefined)
      if (c.signal.aborted) return
      const combined = [...(current?.items ?? []), ...next.items]
      const unique = new Map(combined.map(item => [item.friendId.toLowerCase(), item]))
      setList({ items: [...unique.values()], nextCursor: next.nextCursor })
    } catch {
      if (c.signal.aborted) return
      setList(undefined)
      setError(true)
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
  const onlyUnread = unread && !error
  const matches = friends.filter(f => validChatId(f.id) && displayName(f).toLowerCase().includes(query)
    && (!onlyUnread || (summaries.get(f.id.toLowerCase())?.unread ?? 0) > 0))
    .sort((a, b) => {
      const aTime = summaries.get(a.id.toLowerCase())?.lastAtUtc
      const bTime = summaries.get(b.id.toLowerCase())?.lastAtUtc
      return (bTime ? Date.parse(bTime) : 0) - (aTime ? Date.parse(aTime) : 0) || displayName(a).localeCompare(displayName(b))
    })
  return (
    <>
      <PageHeader title="Chats" description="Direct messages with your friends" actions={
        <button className={link} disabled={loading} onClick={() => void load()}>
          <RefreshCw size={16} aria-hidden /> Refresh
        </button>
      } />
      <Enter tier="panel" at={120} className="rounded-xl border border-line bg-paper p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap gap-2">
          <input type="search" value={search} placeholder="Find a friend" aria-label="Find a friend" autoComplete="off"
            className="field-box min-h-11 min-w-0 flex-[1_1_10rem] rounded-lg border border-line bg-paper px-3 text-body"
            onChange={event => { setSearch(event.target.value); setLimit(30) }} />
          <button type="button" aria-pressed={onlyUnread} disabled={error || !list}
            className={cn("min-h-11 rounded-lg border px-3 text-body-sm font-semibold motion-safe:transition-colors",
              onlyUnread ? "border-accent bg-accent-surface text-accent forced-colors:underline" : "border-line hover:bg-paper-sunken")}
            onClick={() => { setUnread(!unread); setLimit(30) }}>Unread only</button>
        </div>
        {onlyUnread && list?.nextCursor && (
          <p className="mt-2 text-caption text-ink-muted">Showing loaded conversations. Choose Show more to check earlier chats.</p>
        )}
        {error && <p role="status" className="mt-4 text-body-sm text-ink-muted">Chat activity unavailable. Refresh to try again.</p>}
        {loading && <p role="status" className="mt-4 text-body-sm text-ink-muted">Checking conversations…</p>}
        <ul className="mt-2 divide-y divide-line">
          {matches.slice(0, limit).map(f => {
            const item = summaries.get(f.id.toLowerCase())
            return (
              <li key={f.id}>
                <Link href={"/chats?friendId=" + f.id} prefetch={false}
                  className="flex min-h-16 items-center gap-3 rounded-md p-2 transition-colors duration-fast hover:bg-paper-sunken">
                  <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full text-caption font-bold sm:size-11",
                    item?.unread ? "bg-accent-surface text-accent" : "bg-paper-sunken text-ink-muted")}>
                    {initials(f)}
                  </span>
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <p className="font-semibold">{displayName(f)}</p>
                    {item && <time className="text-caption text-ink-muted" dateTime={item.lastAtUtc}>{formatDateTime(item.lastAtUtc)}</time>}
                  </div>
                  {item && item.unread > 0 && (
                    <span className="max-w-[40%] rounded-full bg-ink px-3 py-1 text-caption [overflow-wrap:anywhere] font-semibold tabular-nums text-paper">
                      {item.unread} unread
                    </span>
                  )}
                  <ChevronRight className="shrink-0 text-ink-muted" size={16} aria-hidden />
                </Link>
              </li>
            )
          })}
        </ul>
        {!matches.length && !loading && <p role="status" className="mt-4 text-body-sm text-ink-muted">
          {onlyUnread ? "No unread conversations in these results." : "No matching friends."}
        </p>}
        {(matches.length > limit || list?.nextCursor) && (
          <Button className="mt-4" variant="outline" loading={loading} onClick={() => {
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
    <div className="mx-auto max-w-3xl space-y-4 pb-8 text-ink">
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
