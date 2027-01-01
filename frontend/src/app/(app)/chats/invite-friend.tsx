"use client"

import { useEffect, useId, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { Check, LockKeyhole, Send, UsersRound } from "lucide-react"
import { FriendAvatar } from "@/components/todos/edit-todo-modal/friend-avatar"
import { Button } from "@/components/ui/button"
import { Overlay } from "@/components/ui/overlay"
import { useFriendList } from "@/hooks/use-friends"
import { fetchTaskById } from "@/lib/api"
import { getChatContext, sendMessage, validChatId, type Outgoing } from "@/lib/chats"
import { isDemoSession } from "@/lib/demo/flag"
import { sessionSignal } from "@/lib/session-epoch"
import { cn } from "@/lib/utils"
import { isTodoOwner, sameUserId, type Todo } from "@/types/todo"

type Props = {
  open: boolean
  task: Todo
  viewer: string
  onClose: () => void
  grant: (friend: string) => Promise<void>
  onGranted: (friend: string) => void
}

type Attempt = { recipient: string; context: string; command: Outgoing }
type Phase = "choose" | "checking" | "sharing" | "sending" | "review" | "unknown" | "sent"

/** Sharing and posting are distinct operations. A lost receipt must never grant access a second time. */
export function InviteFriendDialog({ open, task, viewer, onClose, grant, onGranted }: Props) {
  const [selected, setSelected] = useState("")
  const [query, setQuery] = useState("")
  const [limit, setLimit] = useState(30)
  const [phase, setPhase] = useState<Phase>("choose")
  const [retry, setRetry] = useState<Attempt>()
  const [error, setError] = useState("")
  const [lifetime] = useState(sessionSignal)
  const request = useRef<AbortController | null>(null)
  const grantConfirmed = useRef(false)
  const warning = useId()
  const { friends, friendStatus, retryFriends } = useFriendList(true)
  const busy = phase === "checking" || phase === "sharing" || phase === "sending"
  const eligible = useMemo(() => {
    const counts = new Map<string, number>()
    const options = friends.filter(f => validChatId(f.id) && !sameUserId(f.id, viewer)).map(friend => {
      const name = [friend.firstName, friend.lastName].filter(Boolean).join(" ").trim() || "Friend"
      const key = name.toLowerCase()
      counts.set(key, (counts.get(key) ?? 0) + 1)
      return { friend, name, key }
    })
    return options.map(option => ({ ...option, duplicate: counts.get(option.key) !== 1 }))
  }, [friends, viewer])
  const filter = query.trim().toLowerCase()
  const matches = eligible.filter(option => option.key.includes(filter))
  const chosen = eligible.find(option => option.friend.id === selected)

  useEffect(() => {
    const abort = () => request.current?.abort()
    lifetime.addEventListener("abort", abort)
    return () => {
      lifetime.removeEventListener("abort", abort)
      abort()
    }
  }, [lifetime])

  const valid = (todo: Todo) => sameUserId(todo.id, task.id) && isTodoOwner(todo, viewer)
    && !todo.parentTodoId && todo.hidden === false && todo.isCompleted === false && !todo.ownerCompleted
    && todo.isPublic === false && Array.isArray(todo.sharedWithUserIds)

  async function invite() {
    if (!open || request.current || !chosen || friendStatus !== "ready" || !validChatId(task.id)
      || lifetime.aborted || isDemoSession() || !validChatId(viewer) || !isTodoOwner(task, viewer)
      || (!retry && phase !== "choose") || (retry && retry.recipient !== selected)) return
    const c = new AbortController()
    request.current = c
    setPhase("checking")
    setError("")
    let attempt = retry
    try {
      if (!attempt) {
        const [current, context] = await Promise.all([fetchTaskById(task.id, c.signal), getChatContext(selected, c.signal)])
        if (c.signal.aborted) return
        if (!valid(current) || current.hasSharedAudience || current.sharedWithUserIds?.length) {
          setPhase("review")
          return
        }
        attempt = { recipient: selected, context, command: { commandId: crypto.randomUUID(), body: "", taskId: task.id } }
        setRetry(attempt)
        setPhase("sharing")
        try {
          await grant(selected)
          grantConfirmed.current = true
        } catch {
          // A lost response is ambiguous. Verify the actual audience before deciding whether to post.
        }
        if (c.signal.aborted) return
      }

      const current = await fetchTaskById(task.id, c.signal)
      if (c.signal.aborted) return
      if (!valid(current) || current.sharedWithUserIds?.length !== 1 || !sameUserId(current.sharedWithUserIds[0], selected)) {
        setPhase("review")
        return
      }
      if (!grantConfirmed.current) {
        onGranted(selected)
        grantConfirmed.current = true
      }
      setPhase("sending")
      await sendMessage(selected, attempt.command, c.signal, attempt.context)
      if (!c.signal.aborted) setPhase("sent")
    } catch {
      if (c.signal.aborted) return
      if (attempt) setPhase("unknown")
      else {
        setPhase("choose")
        setError("Couldn’t verify this task and friendship. Please try again.")
      }
    } finally {
      request.current = null
    }
  }

  return (
    <Overlay open={open} title="Invite a friend" describedBy={warning} onClose={() => { if (!request.current) onClose() }}>
      <div className="space-y-4 p-4 text-body-sm sm:p-6">
        <div className="flex items-start gap-3 rounded-lg bg-paper-sunken p-3">
          {phase === "choose" ? <LockKeyhole size={17} className="mt-0.5 shrink-0" aria-hidden />
            : <UsersRound size={17} className="mt-0.5 shrink-0" aria-hidden />}
          <div className="min-w-0 space-y-1">
            <p className="font-bold [overflow-wrap:anywhere]">{task.title}</p>
            <p id={warning} className="text-ink-muted [overflow-wrap:anywhere]">
              {phase === "sent" ? "Task shared. The invitation is in your chat."
                : "This friend will see the task, notes, subtasks and past discussion immediately. They can open the invitation in chat and choose whether to start work."}
            </p>
          </div>
        </div>
        {phase === "choose" && (friendStatus === "error" ? <Button variant="outline" onClick={retryFriends}>Retry friends</Button>
          : friendStatus === "loading" ? <p role="status">Loading friends…</p>
          : !eligible.length ? <Link className="inline-flex min-h-11 items-center font-semibold text-accent" href="/profile#friends">Add a friend first</Link>
          : <>
            {eligible.length > 8 && (
              <input type="search" aria-label="Find a friend" placeholder="Find a friend" autoComplete="off" value={query}
                className="field-box min-h-11 w-full rounded-md border border-line bg-paper px-3 text-body"
                onChange={event => { setSelected(""); setLimit(30); setQuery(event.target.value) }} />
            )}
            <div className="max-h-[34dvh] space-y-1 overflow-y-auto overscroll-contain p-1">
              {matches.slice(0, limit).map(({ friend: f, name, duplicate }) => (
                <label key={f.id} className={cn("flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border p-2 duration-fast motion-safe:transition-colors",
                  selected === f.id ? "border-ink bg-accent-surface" : "border-transparent hover:bg-paper-sunken")}>
                  <FriendAvatar friend={f} size={36} />
                  <span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">
                    {name}
                    {duplicate && <span className="block text-caption font-medium text-ink-muted">ID …{f.id.slice(-8)}</span>}
                  </span>
                  <input type="radio" name="invite-recipient" checked={selected === f.id}
                    className="size-4 shrink-0 accent-ink" onChange={() => { setSelected(f.id); setError("") }} />
                </label>
              ))}
              {matches.length > limit && (
                <Button variant="outline" className="w-full" onClick={() => setLimit(n => n + 30)}>Show more</Button>
              )}
              {!matches.length && <p role="status">No matching friends.</p>}
            </div>
          </>)}
        {busy && <p role="status">{phase === "checking" ? "Checking access…" : phase === "sharing" ? "Sharing task…" : "Sending invitation…"}</p>}
        {error && <p role="alert">{error}</p>}
        {phase === "review" && <p role="alert">Couldn’t confirm the expected audience. Check Visibility before trying again.</p>}
        {phase === "unknown" && <p role="alert">The task may already be shared. Delivery is unconfirmed. Check the chat or retry the same invitation without changing access.</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>{phase === "choose" ? "Cancel" : "Close"}</Button>
          {(phase === "sent" || phase === "unknown") && chosen && (
            <Button asChild variant={phase === "sent" ? "default" : "outline"}>
              <Link href={"/chats?friendId=" + selected} prefetch={false}>
                {phase === "sent" && <Check size={16} aria-hidden />} Open chat
              </Link>
            </Button>
          )}
          {phase !== "sent" && phase !== "review" && (
            <Button disabled={!chosen || friendStatus !== "ready" || busy} loading={busy} onClick={invite}>
              <Send size={16} aria-hidden /> {phase === "unknown" ? "Retry send" : "Share and invite"}
            </Button>
          )}
        </div>
      </div>
    </Overlay>
  )
}
