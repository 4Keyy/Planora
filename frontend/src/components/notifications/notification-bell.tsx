"use client"

import { useDismissHiddenAnchor } from "@/hooks/use-dismiss-hidden-anchor"

import { useEffect, useId, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence } from "framer-motion"
import { motion } from "@/components/ui/motion"
import { Bell, CheckCheck } from "lucide-react"
import { cn } from "@/lib/utils"
import { SPRING_RESPONSIVE } from "@/lib/animations"
import { ICON_BUTTON, POPOVER_SURFACE } from "@/components/ui/surfaces"
import { useExitPresence } from "@/hooks/use-exit-presence"
import { getNotificationKind } from "@/lib/notifications/types"
import { ensurePermission } from "@/lib/notifications/web-notifications"
import { sessionEpoch } from "@/lib/session-epoch"
import { realtime } from "@/lib/realtime/client"
import { useAuthStore } from "@/store/auth"
import { useNotificationStore, type AppNotification } from "@/store/notifications"
import { formatDate } from "@/lib/datetime"

const EMPTY_GUID = "00000000-0000-0000-0000-000000000000"

function formatRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  if (Number.isNaN(diff)) return ""
  const m = Math.floor(diff / 60_000)
  if (m < 1) return "just now"
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d`
  return formatDate(iso)
}

/**
 * The global notification center: a bell with the total-unread badge that opens a dropdown of the
 * user's recent notifications. Lazily loads the list on open, supports "mark all read", and routes
 * to a notification's branch (marking it read) on click. State is shared with the card dots and
 * branch badges, so everything reconciles together.
 */
export function NotificationBell({
  className,
  triggerClassName,
  disabled = false,
  open: openProp,
  onOpenChange,
}: {
  className?: string
  /** Extra classes for the bell button itself — the app's droplet bar rounds it fully. */
  triggerClassName?: string
  disabled?: boolean
  /**
   * Controlled by the app bar, which keeps one popover open at a time. Without these the
   * bell owns its own state, as it does in isolation (tests, any other host).
   */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const router = useRouter()
  const [ownOpen, setOwnOpen] = useState(false)
  const open = openProp ?? ownOpen
  const panel = useExitPresence(open)
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next)
    else setOwnOpen(next)
  }
  const ref = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const requestedPage = useRef(false)
  useDismissHiddenAnchor(open, triggerRef, () => setOpen(false))
  const headingId = useId()
  const panelId = useId()
  const unreadId = useId()
  // The listeners below are attached once per opening; they read the latest setter
  // through this ref instead of re-subscribing on every render.
  const setOpenRef = useRef(setOpen)
  useEffect(() => {
    setOpenRef.current = setOpen
  })

  const viewer = useAuthStore((s) => s.isAuthenticated ? s.user?.userId : undefined)
  const epoch = useAuthStore(() => sessionEpoch())
  const totalUnread = useNotificationStore((s) => s.totalUnread)
  const items = useNotificationStore((s) => s.items)
  const loadList = useNotificationStore((s) => s.loadList)
  const listStatus = useNotificationStore((s) => s.listStatus)
  const hasOlder = useNotificationStore((s) => s.hasOlder)
  const hasNewer = useNotificationStore((s) => s.hasNewer)
  const markAllRead = useNotificationStore((s) => s.markAllRead)
  const markRead = useNotificationStore((s) => s.markRead)

  // The app bar is interactive while the initial session is still being restored.
  useEffect(() => {
    if (!open || !viewer) return
    void loadList()
    const unsubscribe = realtime.onResync(() => {
      if (epoch === sessionEpoch()) void loadList("resync")
    })
    return () => {
      unsubscribe()
      if (epoch === sessionEpoch()) useNotificationStore.getState().cancelListWait()
    }
  }, [open, viewer, epoch, loadList])

  useEffect(() => {
    if (!open) return
    // Opening the bell is a user gesture — the moment to (politely) ask for OS-notification
    // permission so future high-signal events can surface natively while the tab is backgrounded.
    void ensurePermission()
    const handle = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpenRef.current(false)
    }
    // Escape puts focus back on the bell: the focused row unmounts with the panel, and
    // focus would otherwise fall to <body>.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.repeat || e.defaultPrevented) return
      e.preventDefault()
      setOpenRef.current(false)
      triggerRef.current?.focus()
    }
    document.addEventListener("mousedown", handle)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", handle)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])

  const openItem = (n: AppNotification) => {
    setOpen(false)
    if (!n.isRead) void markRead([n.id])
    if (n.taskId && n.taskId !== EMPTY_GUID) router.push(`/branch/${n.taskId}`)
    else triggerRef.current?.focus({ preventScroll: true })
  }

  const badge = totalUnread > 99 ? "99+" : String(totalUnread)
  const pending = listStatus === "loading" || listStatus === "idle"
  const unavailable = listStatus === "error" || (!hasNewer && !pending && items.length === 0 && totalUnread > 0)
  const changePage = (direction: "older" | "newer" | "retry") => {
    if (pending) return
    requestedPage.current = true
    void loadList(direction)
  }
  useEffect(() => {
    if (!open) requestedPage.current = false
    if (!requestedPage.current || pending) return
    requestedPage.current = false
    const list = listRef.current
    if (!list) return
    list.scrollTop = 0
    if (list.contains(document.activeElement) || document.activeElement === document.body) {
      list.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true })
    }
  }, [open, pending])

  return (
    // Positioned only from `sm` up. On a phone the panel resolves against the app bar
    // instead, so it spans the bar's width rather than hanging off the bell.
    <div
      ref={ref}
      className={cn("sm:relative", className)}
      onBlur={event => {
        if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false)
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen(!open)}
        aria-label={totalUnread > 0 ? `Notifications, ${totalUnread} unread` : "Notifications"}
        aria-haspopup="dialog"
        aria-controls={panel.mounted ? panelId : undefined}
        aria-expanded={open}
        className={cn(ICON_BUTTON, triggerClassName)}
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        <AnimatePresence>
          {totalUnread > 0 && (
            <motion.span
              key="count"
              aria-hidden="true"
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              transition={SPRING_RESPONSIVE}
              className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-ink px-1 text-caption font-bold leading-none tabular-nums text-paper ring-2 ring-paper"
            >
              {badge}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      {panel.mounted && (
        <div
          id={panelId}
          {...panel.presenceProps}
          inert={!open}
          className={cn(
            POPOVER_SURFACE,
            // 8px under the droplet's edge at every width: the phone panel hangs from the droplet
            // itself, the desktop one from this 44px button, 6px inside the 56px capsule.
            "dropdown-surface absolute inset-x-0 top-full z-dropdown mt-2 flex max-h-[calc(100dvh-var(--bar-clearance)-2rem)] origin-top flex-col overflow-hidden sm:inset-x-auto sm:right-0 sm:mt-3.5 sm:w-96 sm:origin-top-right",
          )}
          // A dialog, not an ARIA menu: it holds a heading, an action and a list of rows —
          // a menu may contain only menu items, and an empty one is an empty menu.
          role="dialog"
          aria-labelledby={headingId}
        >
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-line pl-4 pr-2">
            <h2 id={headingId} className="text-body-sm font-bold text-ink">Notifications</h2>
            <span id={unreadId} hidden>Unread</span>
            {totalUnread > 0 && (
              <button
                type="button"
                onClick={event => {
                  // The optimistic update removes this button immediately.
                  if (document.activeElement === event.currentTarget) {
                    const list = listRef.current
                    const first = list?.scrollTop === 0 ? list.querySelector<HTMLButtonElement>("button") : null
                    const target = first ?? triggerRef.current
                    target?.focus({ preventScroll: true })
                  }
                  void markAllRead()
                }}
                className="inline-flex h-11 items-center gap-1.5 rounded-md px-2.5 text-caption font-semibold text-ink-muted transition-colors duration-fast hover:bg-paper-sunken hover:text-ink active:bg-line"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Mark all read
              </button>
            )}
          </div>

          <div ref={listRef} data-cascade aria-busy={pending} className="min-h-0 max-h-96 overflow-y-auto overscroll-contain">
            {unavailable && (
              <div className="flex items-center justify-between gap-2 px-4 py-3 text-body-sm text-ink-muted">
                <span role="status">{items.length ? "Couldn't refresh notifications" : "Notifications unavailable"}</span>
                <button
                  type="button"
                  aria-label="Retry notifications"
                  className="h-11 rounded-md px-2 font-semibold text-ink transition-colors duration-fast hover:bg-paper-sunken active:bg-line"
                  onClick={() => changePage("retry")}
                >
                  Retry
                </button>
              </div>
            )}
            {items.length === 0 && !unavailable && (
              <p role="status" className="px-4 py-12 text-center text-body-sm text-ink-muted">
                {pending ? "Loading notifications…" : hasNewer ? "No older notifications" : "You're all caught up"}
              </p>
            )}
            {items.map((n) => {
              const kind = getNotificationKind(n.type)
              const Icon = kind.icon
              return (
                <button
                  key={n.id}
                  type="button"
                  aria-describedby={n.isRead ? undefined : unreadId}
                  onClick={() => openItem(n)}
                  className={cn(
                    "flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left transition-colors duration-fast last:border-b-0 focus-visible:-outline-offset-2 active:bg-line",
                    n.isRead ? "hover:bg-paper-sunken" : "bg-paper-sunken hover:bg-ink/10",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full"
                    style={{ background: `${kind.tint}1f`, color: kind.tint }}
                  >
                    <Icon className="h-4 w-4" strokeWidth={2.25} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-caption font-semibold text-ink">{n.title}</span>
                      <span className="flex-shrink-0 text-caption tabular-nums text-ink-muted">{formatRelative(n.occurredOn)}</span>
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-caption text-ink-muted">{n.message}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full transition-opacity duration-fast", n.isRead && "opacity-0")}
                    style={{ background: kind.tint }}
                  />
                </button>
              )
            })}
            {(hasNewer || hasOlder) && (
              <div className="flex items-center justify-between gap-2 px-3 py-1 text-caption font-semibold text-ink-muted">
                {hasNewer && (
                  <button type="button" aria-label="Newer notifications" aria-disabled={pending}
                    className="h-11 rounded-md px-2 transition-colors duration-fast hover:bg-paper-sunken hover:text-ink active:bg-line aria-disabled:cursor-wait"
                    onClick={() => changePage("newer")}>
                    Newer
                  </button>
                )}
                {pending && <span role="status">Loading…</span>}
                {hasOlder && (
                  <button type="button" aria-label="Older notifications" aria-disabled={pending}
                    className="ml-auto h-11 rounded-md px-2 transition-colors duration-fast hover:bg-paper-sunken hover:text-ink active:bg-line aria-disabled:cursor-wait"
                    onClick={() => changePage("older")}>
                    Older
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
