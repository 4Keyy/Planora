import { sessionSignal } from "@/lib/session-epoch"
import { isGuid } from "@/lib/utils"

const ICON_URL = "/favicon.svg"

function isSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window
}

/** Current OS-notification permission, or "unsupported" when the API is unavailable (SSR/old browser). */
export function notificationPermission(): NotificationPermission | "unsupported" {
  return isSupported() ? Notification.permission : "unsupported"
}

/**
 * Politely request OS-notification permission. Must be called from a user gesture (e.g. opening the
 * bell) so the browser actually shows the prompt. A no-op when unsupported or already decided.
 */
export async function ensurePermission(): Promise<NotificationPermission | "unsupported"> {
  if (!isSupported()) return "unsupported"
  if (Notification.permission !== "default") return Notification.permission
  try {
    return await Notification.requestPermission()
  } catch {
    return Notification.permission
  }
}

export interface SystemNotificationInput {
  title: string
  body: string
  taskId?: string
  /** Coalescing tag — a newer notification for the same task replaces the previous one. */
  tag?: string
}

/**
 * Fire a native Windows/macOS notification from the Planora site — but ONLY when the tab is
 * backgrounded or unfocused (a focused user already sees the in-app toast), and only when permission
 * has been granted. Clicking it focuses the tab and opens the task's branch. Fully guarded so it is
 * a safe no-op under SSR, in an insecure context, or when the browser lacks the API.
 */
export function notifySystem(input: SystemNotificationInput): void {
  if (!isSupported() || Notification.permission !== "granted") return

  // Don't double-notify someone who is actively looking at the app.
  const focused =
    typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus()
  if (focused) return

  try {
    const lifetime = sessionSignal()
    const notification = new Notification(input.title, {
      body: input.body,
      tag: input.tag ?? (input.taskId ? `planora-task-${input.taskId}` : "planora"),
      icon: ICON_URL,
      badge: ICON_URL,
    })
    // The OS notification can outlive the account that received it. A click
    // already queued by the browser must also lose permission to navigate.
    let active = true
    function release() {
      active = false
      lifetime.removeEventListener("abort", dismiss)
      notification.onclick = notification.onclose = notification.onerror = null
    }
    function dismiss() {
      if (!active) return
      release()
      try {
        notification.close()
      } catch {
        /* native close is best-effort, the callback is already revoked */
      }
    }
    notification.onclose = notification.onerror = release
    notification.onclick = () => {
      if (!active || lifetime.aborted) return
      try {
        window.focus()
      } catch {
        /* focus may be blocked — navigation below still works */
      }
      try {
        if (active && !lifetime.aborted && isGuid(input.taskId)) {
          window.location.href = `/branch/${input.taskId}`
        }
      } finally {
        dismiss()
      }
    }
    if (lifetime.aborted) dismiss()
    else lifetime.addEventListener("abort", dismiss, { once: true })
  } catch {
    /* some browsers throw if a Notification is constructed outside a permitted context */
  }
}
