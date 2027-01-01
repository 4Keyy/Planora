import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { Ban, ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { api, parseApiResponse, type ApiResponse } from "@/lib/api"
import { sessionSignal } from "@/lib/session-epoch"

type Contact = { userId: string; displayName: string }
type Decision = Contact & { unblock: boolean; trigger: HTMLButtonElement }

export function useContactBlocks(onChange: (unblocked: boolean) => void) {
  const [expanded, setExpanded] = useState(false)
  const [rows, setRows] = useState<Contact[] | null>()
  const [confirm, setConfirm] = useState<Decision>()
  const [pendingId, setPendingId] = useState<string>()
  const pending = pendingId !== undefined
  const toggle = useRef<HTMLButtonElement>(null)
  const lock = useRef(false)
  const [failed, setFailed] = useState(false)
  const reading = useRef<AbortController | null>(null)
  useEffect(() => () => reading.current?.abort(), [])

  function collapse() {
    reading.current?.abort()
    setRows(undefined)
    setExpanded(false)
    toggle.current?.focus()
  }

  function onPanelKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!expanded || confirm || pending || event.defaultPrevented || event.key !== "Escape" ||
      event.repeat || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    collapse()
  }

  async function load() {
    reading.current?.abort()
    const active = new AbortController()
    reading.current = active
    const signal = AbortSignal.any([active.signal, sessionSignal()])
    setRows(undefined)
    try {
      const { data } = await api.get<ApiResponse<Contact[]>>("/friendships/blocks", { signal })
      const list = parseApiResponse(data)
      if (!Array.isArray(list) || !list.every(row => typeof row?.userId === "string" && typeof row.displayName === "string")) {
        throw new Error("Missing blocked contacts")
      }
      if (!signal.aborted) setRows(list)
    } catch { if (!signal.aborted) setRows(null) }
  }

  async function apply() {
    if (!confirm || lock.current) return
    lock.current = true
    const signal = sessionSignal()
    const path = `/friendships/blocks/${encodeURIComponent(confirm.userId)}`
    setPendingId(confirm.userId)
    setFailed(false)
    try {
      if (confirm.unblock) await api.delete(path)
      else await api.put(path)
      if (signal.aborted) return
      // The refreshed list removes this row. Don't interrupt someone who already moved on.
      if (document.activeElement === confirm.trigger) toggle.current?.focus()
      onChange(confirm.unblock)
      if (expanded) void load()
    } catch { if (!signal.aborted) setFailed(true) }
    finally {
      lock.current = false
      setPendingId(undefined)
    }
  }

  function ask(decision: Decision) {
    if (pending) return
    // A touch in WebKit may leave focus outside the button that opened the dialog.
    decision.trigger.focus({ preventScroll: true })
    setConfirm(decision)
  }

  return {
    pendingId,
    block: (userId: string, displayName: string, disabled = false) => (
      <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-muted transition-[color,background-color,transform] duration-fast hover:bg-paper-sunken hover:text-alert disabled:opacity-50 aria-disabled:opacity-50 motion-safe:active:scale-95 motion-reduce:transition-none"
        aria-label={"Block " + displayName} title="Block contact" disabled={disabled || (pending && pendingId !== userId)}
        aria-disabled={pending || undefined} aria-busy={pendingId === userId || undefined}
        onClick={event => {
          ask({ userId, displayName, unblock: false, trigger: event.currentTarget })
        }}>
        <Ban size={17} aria-hidden />
      </button>
    ),
    panel: (
      <div className="rounded-xl border border-line bg-paper p-2 transition-[border-color] duration-fast focus-within:border-line-strong motion-reduce:transition-none">
        <button ref={toggle} type="button" aria-expanded={expanded} aria-disabled={pending || undefined}
          onKeyDown={onPanelKeyDown}
          className="flex min-h-11 w-full scroll-mt-[var(--bar-clearance)] items-center justify-between gap-2 rounded-lg px-3 text-body-sm font-semibold text-ink transition-colors duration-fast hover:bg-paper-sunken active:bg-accent-surface aria-expanded:bg-paper-sunken aria-disabled:opacity-50 motion-reduce:transition-none"
          onClick={() => {
            if (pending) return
            if (expanded) return collapse()
            toggle.current?.focus({ preventScroll: true })
            void load()
            setExpanded(true)
          }}>
          Blocked contacts
          <ChevronDown size={16} aria-hidden className={`motion-safe:transition-transform duration-fast ${expanded ? "rotate-180" : ""}`} />
        </button>
        {failed && <p role="alert" className="px-3 py-2 text-body-sm text-alert">Couldn’t confirm the change. Check your contacts and try again.</p>}
        {expanded && (
          <div className="mx-3 py-3 text-body-sm text-ink-muted motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1 motion-safe:duration-fast">
            {rows === null ? <Button variant="secondary" className="h-auto min-h-11 whitespace-normal px-3 py-2" onKeyDown={onPanelKeyDown} onClick={load}>Retry blocked contacts</Button>
              : !rows ? <p role="status">Loading contacts…</p>
                : !rows.length ? <p>No blocked contacts</p> : (
                  <ul className="divide-y divide-line">
                    {rows.map(row => (
                      <li key={row.userId} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                        <span className="min-w-0 flex-[1_1_9rem] font-semibold text-ink [overflow-wrap:anywhere]">{row.displayName}</span>
                        <Button variant="secondary" className="ml-auto min-h-11 aria-disabled:opacity-50" size="sm"
                          onKeyDown={onPanelKeyDown}
                          disabled={pending && pendingId !== row.userId} aria-label={"Unblock " + row.displayName}
                          aria-disabled={pending || undefined} aria-busy={pendingId === row.userId || undefined}
                          onClick={event => {
                            ask({ ...row, unblock: true, trigger: event.currentTarget })
                          }}>Unblock</Button>
                      </li>
                    ))}
                  </ul>
                )}
          </div>
        )}
      </div>
    ),
    dialog: confirm && (
      <ConfirmDialog isOpen onClose={() => setConfirm(undefined)} onConfirm={apply}
        variant={confirm.unblock ? "info" : "danger"}
        title={(confirm.unblock ? "Unblock " : "Block ") + confirm.displayName + "?"}
        description={confirm.unblock ? "This lifts your block. Your previous friendship and requests stay closed."
          : "This ends your friendship and pending requests. Neither of you can send a friend request or open the chat while blocked."}
        confirmText={confirm.unblock ? "Unblock contact" : "Block contact"} />
    ),
  }
}
