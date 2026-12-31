import { useCallback, useEffect, useRef, useState } from "react"
import { isAxiosError } from "axios"
import { addDays, endOfWeek, localDay, viewerTimeZone } from "@/lib/calendar-date"
import {
  getFocus, sendFocusCommand, type FocusAction, type FocusCommand, type FocusPeriod, type FocusReport,
} from "@/lib/focus"
import { useFeedSync, useRealtimeResync } from "@/lib/realtime/hooks"
import { sessionSignal } from "@/lib/session-epoch"

type Snapshot = { report: FocusReport; at: number }
type Submission = { command: FocusCommand; zone: string }
type Phase = "reading" | "ready" | "saving" | "uncertain" | "failed"

// One journal lives for one sign-in. Commands never persist in a URL, browser storage or a broadcast.
export function useFocusJournal(onPlanSaved: () => void) {
  const [period, setPeriod] = useState<FocusPeriod>(7)
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [phase, setPhase] = useState<Phase>("reading")
  const [notice, setNotice] = useState("")
  const reading = useRef<AbortController | null>(null)
  const writing = useRef<AbortController | null>(null)
  const unknown = useRef<Submission | null>(null)
  const channel = useRef<BroadcastChannel | null>(null)

  const read = useCallback(async (clear = true) => {
    if (writing.current || unknown.current || document.visibilityState === "hidden") return
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    if (clear) {
      setSnapshot(undefined)
      setPhase("reading")
    }
    try {
      const report = await getFocus(period, controller.signal)
      if (controller.signal.aborted) return
      if (report.untilExclusive !== addDays(localDay(), 1) || report.timeZone !== viewerTimeZone()) {
        throw new Error("Focus calendar changed")
      }
      setSnapshot({ report, at: performance.now() })
      setPhase("ready")
    } catch {
      if (controller.signal.aborted) return
      setSnapshot(undefined)
      setPhase("failed")
    }
  }, [period])

  useEffect(() => {
    const session = sessionSignal()
    const abort = () => {
      reading.current?.abort()
      writing.current?.abort()
    }
    const hide = () => {
      reading.current?.abort()
      setSnapshot(undefined)
    }
    const wake = () => { void read() }
    const visibility = () => document.visibilityState === "hidden" ? hide() : wake()
    const show = (event: PageTransitionEvent) => { if (event.persisted) wake() }
    let date = localDay()
    let zone = viewerTimeZone()
    let last = Date.now()
    const check = () => {
      const now = Date.now()
      const today = localDay()
      const tz = viewerTimeZone()
      if (today !== date || tz !== zone || now < last || now - last > 45_000) wake()
      last = now
      date = today
      zone = tz
    }
    const interval = setInterval(check, 30_000)
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("planora-focus")
      channel.current.onmessage = wake
    }
    session.addEventListener("abort", abort)
    document.addEventListener("visibilitychange", visibility)
    window.addEventListener("pageshow", show)
    window.addEventListener("pagehide", hide)
    void read(false)
    return () => {
      abort()
      clearInterval(interval)
      channel.current?.close()
      channel.current = null
      session.removeEventListener("abort", abort)
      document.removeEventListener("visibilitychange", visibility)
      window.removeEventListener("pageshow", show)
      window.removeEventListener("pagehide", hide)
    }
  }, [read])
  useFeedSync(() => void read())
  useRealtimeResync(() => void read(false))

  async function submit(request: Submission) {
    if (writing.current || document.visibilityState === "hidden") return
    const controller = new AbortController()
    writing.current = controller
    reading.current?.abort()
    setNotice("")
    setPhase("saving")
    try {
      await sendFocusCommand(request.command, request.zone, controller.signal)
      if (controller.signal.aborted) return
    } catch (error) {
      if (controller.signal.aborted) return
      writing.current = null
      setSnapshot(undefined)
      const status = isAxiosError(error) ? error.response?.status : undefined
      if (!status || status >= 500 || status === 408 || status === 429) {
        // A dropped response may already have committed. Keep the exact key, revision, body and zone.
        unknown.current = request
        setPhase("uncertain")
        return
      }
      unknown.current = null
      if (status === 401 || status === 403) {
        setPhase("failed")
        return
      }
      setNotice(status === 409 ? "Your timer or plan changed. Check the latest details and try again."
        : status === 404 ? "That item is no longer available."
        : "Couldn’t save this change. Check the latest details and try again.")
      void read()
      return
    }
    writing.current = null
    unknown.current = null
    if (request.command.action === "plan") onPlanSaved()
    channel.current?.postMessage("refresh")
    setNotice("Saved.")
    void read(false)
  }

  function run(action: FocusAction) {
    if (!snapshot || phase !== "ready" || writing.current || unknown.current) return
    const { report } = snapshot
    if (report.untilExclusive !== addDays(localDay(), 1) || report.timeZone !== viewerTimeZone()) {
      void read()
      return
    }
    if (!globalThis.crypto?.randomUUID) {
      setNotice("Open Planora in a secure browser to save changes.")
      return
    }
    void submit({
      zone: report.timeZone,
      // Retrying a Sunday command on Monday must never silently plan a different week.
      command: {
        ...action, commandId: crypto.randomUUID(), expectedRevision: report.revision,
        ...(action.action === "plan" && { expectedWeekStart: addDays(endOfWeek(addDays(report.untilExclusive, -1)), -6) }),
      },
    })
  }
  function retry() {
    if (unknown.current) void submit(unknown.current)
  }
  function refresh() {
    unknown.current = null
    setNotice("")
    void read()
  }
  function choosePeriod(days: FocusPeriod) {
    if (days === period || writing.current || unknown.current) return
    reading.current?.abort()
    // Keep the timer and the selected period button mounted while the dated report refreshes.
    setPhase("reading")
    setPeriod(days)
  }
  return { snapshot, phase, notice, period, choosePeriod, run, retry, refresh }
}
