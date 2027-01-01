import { useEffect, useEffectEvent } from "react"
import { realtime } from "@/lib/realtime/client"
import { sessionSignal } from "@/lib/session-epoch"
import { sameUserId } from "@/types/todo"

// Neither the notification nor the personal signal is a message. Re-read just the
// active view through its authorized API, including after a missed connection.
export function useChatSync(viewer: string, reconcile: () => void) {
  const sync = useEffectEvent(reconcile)
  useEffect(() => {
    const lifetime = sessionSignal()
    let active = true
    let ticks = 0
    const catchUp = () => {
      if (!active || lifetime.aborted || document.visibilityState === "hidden" || navigator.onLine === false) return
      ticks = 0
      sync()
    }
    const offMessage = realtime.on("ReceiveNotification", event => {
      if (event.type === "MessageReceived" && sameUserId(event.userId, viewer)) catchUp()
    })
    const offChange = realtime.on("ChatChanged", catchUp)
    const offResync = realtime.onResync(catchUp)
    window.addEventListener("online", catchUp)
    // Occasional reconciliation also covers an interrupted broker while SignalR is connected.
    const timer = setInterval(() => {
      if (!realtime.isConnected || ++ticks >= 5) catchUp()
    }, 6_000)
    return () => {
      active = false
      offMessage()
      offChange()
      offResync()
      window.removeEventListener("online", catchUp)
      clearInterval(timer)
    }
  }, [viewer])
}
