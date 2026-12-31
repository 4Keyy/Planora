import { AlertTriangle, CalendarClock, Users } from "lucide-react"
import { StatRow } from "@/components/ui/stat-row"
import { calendarDayOf } from "@/lib/calendar-date"
import type { Todo } from "@/types/todo"

interface PageStatsProps {
  tasks: Todo[]
  today: string
  ready: boolean
  known: boolean
  at: number
  openTasks: () => void
}

// Older gateways and summary outages leave only the current page to count.
// Keep these counts (including shared tasks) separate from the owner's report.
export default function PageStats({ tasks, today, ready, known, at, openTasks }: PageStatsProps) {
  let overdue = 0
  let dueToday = 0
  let shared = 0
  for (const t of tasks) {
    const due = calendarDayOf(t.dueDate)
    if (due && due < today) overdue++
    if (due === today) dueToday++
    if (t.hasSharedAudience ?? (t.isPublic || (t.sharedWithUserIds?.length ?? 0) > 0)) shared++
  }
  return (
    <StatRow
      className="mt-2 grid grid-cols-2 sm:flex lg:grid xl:flex [&>button]:min-h-11 [&>button]:gap-1 [&>button]:px-2 max-sm:[&>button>svg]:hidden"
      entranceAt={at}
      ready={ready}
      stats={[
        { id: "overdue", label: "overdue", value: known ? overdue : null, icon: AlertTriangle, tone: "alert", onSelect: openTasks },
        { id: "today", label: "due today", value: known ? dueToday : null, icon: CalendarClock, onSelect: openTasks },
        { id: "shared", label: "shared", value: known ? shared : null, icon: Users, onSelect: openTasks },
      ]}
    />
  )
}
