import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { isAxiosError } from "axios"
import { MessageCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Overlay } from "@/components/ui/overlay"
import { useExitPresence } from "@/hooks/use-exit-presence"
import { useFriendList } from "@/hooks/use-friends"
import { fetchTaskById } from "@/lib/api"
import { chatTaskAudience, getChatContext, sendMessage, type Outgoing } from "@/lib/chats"
import { isDemoSession } from "@/lib/demo/flag"
import { sessionSignal } from "@/lib/session-epoch"
import { sameUserId, type Todo } from "@/types/todo"

type Props = { task: Todo; viewer: string }

export function ShareTask({ task, viewer }: Props) {
  const [open, setOpen] = useState(false)
  const [run, setRun] = useState(0)
  const { mounted } = useExitPresence(open)
  if (isDemoSession() || !chatTaskAudience(task, viewer).length) return null
  return (
    <div className="flex shrink-0 justify-end px-4">
      <button type="button" className="flex min-h-11 items-center gap-2 rounded-sm text-body-sm font-semibold text-accent hover:underline"
        onClick={() => { setRun(n => n + 1); setOpen(true) }}>
        <MessageCircle size={16} aria-hidden /> Share in chat
      </button>
      {mounted && <ShareDialog key={run} open={open} task={task} viewer={viewer} close={() => setOpen(false)} />}
    </div>
  )
}

function ShareDialog({ open, task, viewer, close }: Props & { open: boolean; close: () => void }) {
  const { friends, friendStatus, retryFriends } = useFriendList(true)
  const [recipient, setRecipient] = useState("")
  const [filter, setFilter] = useState("")
  const [phase, setPhase] = useState<"ready" | "sending" | "sent" | "failed" | "unknown">("ready")
  const [retry, setRetry] = useState<Outgoing>()
  const [binding, setBinding] = useState<{ friend: string; context: string }>()
  const request = useRef<AbortController | null>(null)
  const audience = new Set(chatTaskAudience(task, viewer).map(id => id.toLowerCase()))
  const choices = friends.filter(f => audience.has(f.id.toLowerCase()))
  const nameOf = (f: typeof choices[number]) => [f.firstName, f.lastName].filter(Boolean).join(" ").trim() || "Friend"
  const matches = choices.filter(f => nameOf(f).toLowerCase().includes(filter.trim().toLowerCase()))
  const chosen = choices.find(f => f.id === recipient)
  const sending = phase === "sending"

  useEffect(() => {
    if (!open || !recipient) return
    const c = new AbortController()
    void getChatContext(recipient, c.signal).then(context => {
      if (!c.signal.aborted) setBinding({ friend: recipient, context })
    }).catch(() => { if (!c.signal.aborted) setPhase("failed") })
    return () => c.abort()
  }, [open, recipient])

  useEffect(() => {
    const session = sessionSignal()
    const abort = () => request.current?.abort()
    session.addEventListener("abort", abort)
    return () => {
      session.removeEventListener("abort", abort)
      abort()
    }
  }, [])

  async function send() {
    if (!open || !chosen || request.current || friendStatus !== "ready" || binding?.friend !== recipient) return
    const c = new AbortController()
    request.current = c
    setPhase("sending")
    let command: Outgoing | undefined
    try {
      // The editor or another tab may have changed the audience since the dialog opened.
      const current = await fetchTaskById(task.id, c.signal)
      if (c.signal.aborted) return
      if (current.id !== task.id || !chatTaskAudience(current, viewer).some(id => sameUserId(id, recipient))) {
        setPhase("failed")
        return
      }
      command = retry ?? { commandId: crypto.randomUUID(), body: "", taskId: task.id }
      await sendMessage(recipient, command, c.signal, binding.context)
      if (!c.signal.aborted) setPhase("sent")
    } catch (error) {
      if (c.signal.aborted) return
      const status = isAxiosError(error) ? error.response?.status : undefined
      if (command && (!status || status === 408 || status === 429 || status >= 500)) {
        setRetry(command)
        setPhase("unknown")
      } else setPhase("failed")
    } finally {
      request.current = null
    }
  }

  return (
    <Overlay open={open} title="Share in chat" onClose={() => { if (!request.current) close() }}
      description="Only existing recipients can open the link. Sending it doesn’t change access or assign work.">
      <div inert={!open} className="space-y-3 p-5 text-body-sm sm:p-6">
        {phase === "sent" ? <p role="status">Task link sent.</p>
          : phase === "unknown" ? <p role="status">Delivery not confirmed. Check the chat or retry the same link.</p>
          : phase === "failed" ? <p role="status">Can’t send this task link. Check the task’s audience and your friendship.</p>
          : friendStatus === "loading" ? <p role="status">Loading friends…</p>
          : friendStatus === "error" ? <Button variant="outline" onClick={retryFriends}>Retry friends</Button>
          : !choices.length ? <p role="status">No current friends in this task’s audience.</p>
          : (
            <>
              <p className="font-semibold [overflow-wrap:anywhere]">{task.title}</p>
              {choices.length > 10 && (
                <input type="search" value={filter} placeholder="Find a recipient" aria-label="Find a recipient"
                  className="field-box min-h-11 w-full rounded-md border border-line bg-paper px-3 text-body"
                  disabled={sending} onChange={event => { setRecipient(""); setFilter(event.target.value) }} />
              )}
              <div className="max-h-[36vh] overflow-y-auto overscroll-contain p-1">
                {matches.map(f => (
                  <label key={f.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 hover:bg-paper-sunken">
                    <input type="radio" name="recipient" disabled={sending} checked={recipient === f.id}
                      className="size-4 shrink-0 accent-ink" onChange={() => {
                        setBinding(undefined)
                        setRecipient(f.id)
                      }} />
                    <span className="[overflow-wrap:anywhere]">{nameOf(f)}</span>
                  </label>
                ))}
                {!matches.length && <p role="status">No matching recipients.</p>}
              </div>
            </>
          )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" disabled={sending} onClick={close}>{phase === "ready" ? "Cancel" : "Close"}</Button>
          {chosen && (phase === "sent" || phase === "unknown") && (
            <Button asChild variant="outline">
              <Link href={"/chats?friendId=" + recipient} prefetch={false}>Open chat</Link>
            </Button>
          )}
          {phase !== "sent" && phase !== "failed" && (
            <Button loading={sending} disabled={!chosen || friendStatus !== "ready" || binding?.friend !== recipient} onClick={send}>
              {retry ? "Retry send" : "Send task link"}
            </Button>
          )}
        </div>
      </div>
    </Overlay>
  )
}
