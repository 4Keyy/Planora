"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { isAxiosError } from "axios"
import { localDay, viewerTimeZone } from "@/lib/calendar-date"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { getTaskStatistics, type TaskStatistics } from "@/lib/task-statistics-summary"
import { useAuthStore } from "@/store/auth"
import { weekChart, type WeekChart } from "@/utils/dashboard-week"

type Calendar = { today: string; zone?: string }
type Week = {
  total: number
  chart: WeekChart | null
  archive?: Pick<TaskStatistics, "open" | "closedToday" | "closedWithoutTime" | "untilExclusive">
}
type Result = { viewer: string; epoch: number; week: Week | null }

const calendar = (): Calendar => ({ today: localDay(), zone: viewerTimeZone() })
const isCurrentDay = ({ today, zone }: Calendar) => today === localDay() && zone === viewerTimeZone()

async function readWeek(stamp: Calendar, signal: AbortSignal, current: () => boolean): Promise<Week> {
  try {
    const report = await getTaskStatistics(7, signal)
    if (report.untilExclusive !== stamp.today || report.timeZone !== stamp.zone) {
      throw new Error("Unexpected report calendar")
    }
    const { closedInWindow, days, open, closedToday, closedWithoutTime } = report
    return {
      total: closedInWindow,
      chart: weekChart(closedInWindow, days, true),
      archive: { open, closedToday, closedWithoutTime, untilExclusive: report.untilExclusive },
    }
  } catch (error) {
    // Older gateways do not serve this route. Never replace a failed/unauthorised
    // report with a different population just because that older read might work.
    const status = isAxiosError(error) ? error.response?.status : undefined
    if ((status !== 404 && status !== 405) || !current()) throw error
    const { readLegacyWeek } = await import("./legacy-week")
    return readLegacyWeek(stamp, signal, current)
  }
}

export function useDashboardWeek() {
  const viewer = useAuthStore(s => s.isAuthenticated ? s.user?.userId : undefined)
  const epoch = useAuthStore(() => sessionEpoch())
  const [result, setResult] = useState<Result>()
  const [stamp, setStamp] = useState(calendar)
  const pending = useRef<AbortController | null>(null)
  const active = useRef(false)
  const legacy = useRef(false)
  const period = useRef<Calendar | null>(null)

  const invalidate = useCallback(() => {
    pending.current?.abort()
    setResult(undefined)
  }, [])

  const refresh = useCallback(async () => {
    if (!active.current || !viewer || epoch !== sessionEpoch()) return
    const currentViewer = () => {
      const state = useAuthStore.getState()
      return state.isAuthenticated && state.user?.userId === viewer && epoch === sessionEpoch()
    }
    if (!currentViewer()) return
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    const current = () => !controller.signal.aborted && currentViewer()
    // A midnight crossed in flight needs a new range even if the tab's timer was throttled.
    while (current()) {
      const stamp = calendar()
      period.current = stamp
      setStamp(previous => previous.today === stamp.today && previous.zone === stamp.zone ? previous : stamp)
      let week: Week | null
      try {
        week = await readWeek(stamp, controller.signal, () => current() && isCurrentDay(stamp))
      } catch {
        week = null
      }
      if (!current()) return
      if (isCurrentDay(stamp)) {
        legacy.current = week !== null && !week.archive
        setResult({ viewer, epoch, week })
        return
      }
      setResult(undefined)
    }
  }, [epoch, viewer])

  useEffect(() => {
    if (!viewer) return
    active.current = true
    legacy.current = false
    const session = sessionSignal()
    const abort = () => pending.current?.abort()
    session.addEventListener("abort", abort)
    let timer: ReturnType<typeof setTimeout>
    const arm = () => {
      clearTimeout(timer)
      const next = new Date()
      next.setHours(24, 0, 0, 0)
      timer = setTimeout(() => resume(false), Math.max(1, next.getTime() - Date.now()))
    }
    const resume = (force: boolean) => {
      if (period.current && (force || !isCurrentDay(period.current))) {
        invalidate()
        void refresh()
      }
      arm()
    }
    const onFocus = () => resume(false)
    const onVisibility = () => { if (document.visibilityState === "visible") resume(true) }
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) resume(true) }
    // A visible browser can change its time zone without a focus or visibility event.
    const watch = setInterval(() => {
      if (document.visibilityState === "visible" && period.current && !isCurrentDay(period.current)) resume(false)
    }, 30_000)
    arm()
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("focus", onFocus)
    window.addEventListener("pageshow", onShow)
    return () => {
      active.current = false
      abort()
      clearInterval(watch)
      clearTimeout(timer)
      session.removeEventListener("abort", abort)
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("focus", onFocus)
      window.removeEventListener("pageshow", onShow)
    }
  }, [invalidate, refresh, viewer])

  // Open-task mutations cannot affect the older completed-only endpoint.
  const refreshOpen = useCallback(() => {
    if (!legacy.current) void refresh()
  }, [refresh])

  const week = result && result.viewer === viewer && result.epoch === epoch ? result.week : undefined
  return { week, refresh, invalidate, refreshOpen, stamp }
}
