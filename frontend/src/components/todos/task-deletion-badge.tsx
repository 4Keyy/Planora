import { Clock } from "lucide-react"
import { cn } from "@/lib/utils"
import { getDeletionCountdown } from "@/utils/deletion-countdown"
import { formatDateLong } from "@/lib/datetime"

interface TaskDeletionBadgeProps {
  /** When the task became completed for the reader (`todo.completedAt`). */
  completedAt?: string | null
  retentionDays: number
  now?: Date
  /**
   * The reader completed a friend's task only for themselves. When the window ends it leaves the
   * reader's lists, not the author's, and the tooltip says so.
   */
  personal?: boolean
  className?: string
}

export function TaskDeletionBadge({ completedAt, retentionDays, now, personal = false, className }: TaskDeletionBadgeProps) {
  const info = getDeletionCountdown(completedAt, retentionDays, now)
  if (!info) return null

  const { daysLeft, eligibleAt, expired } = info
  const urgent = !expired && daysLeft <= 3

  const label =
    expired ? "cleanup pending"
    : daysLeft === 0 ? "expires today"
    : daysLeft === 1 ? "expires tomorrow"
    : `expires in ${daysLeft} days`

  const instant = eligibleAt.toISOString()
  const exactDate = formatDateLong(instant)
  const title = personal
    ? `This task can leave your archive on or after ${exactDate}. It stays with its author.`
    : `Eligible for automatic deletion from ${exactDate}.`

  return (
    <time
      dateTime={instant}
      title={title}
      aria-label={`${label}. ${title}`}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-caption font-medium leading-none select-none",
        urgent
          ? "border-warn-surface bg-warn-surface text-warn"
          : "border-line bg-paper-sunken text-ink-subtle",
        className,
      )}
    >
      <Clock className="h-3 w-3" aria-hidden="true" />
      {label}
    </time>
  )
}
