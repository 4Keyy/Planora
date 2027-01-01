const MS_PER_DAY = 24 * 60 * 60 * 1000

export type ArchiveRetention = number | "paused" | null

/** An older server or a proxy may omit the header. Never guess a deletion date. */
export function parseArchiveRetention(value: unknown): ArchiveRetention {
  if (value === "paused") return value
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/.test(value)) return null
  const days = Number(value)
  return Number.isSafeInteger(days) && days <= 2_147_483_647 ? days : null
}

export interface DeletionCountdown {
  /** Calendar days remaining in the reader's time zone, capped at zero. */
  daysLeft: number
  /** The end of the window, not a guarantee of when the next pass runs. */
  eligibleAt: Date
  expired: boolean
}

/**
 * The archive reports the reader's own completion time when they finish a friend's task
 * for themselves. That window only governs removal from the reader's lists.
 */
export function getDeletionCountdown(
  completedAt: string | null | undefined,
  retentionDays: number,
  now: Date = new Date(),
): DeletionCountdown | null {
  if (!completedAt || !Number.isSafeInteger(retentionDays) || retentionDays < 0) return null
  const eligibleAt = new Date(Date.parse(completedAt) + retentionDays * MS_PER_DAY)
  if (!Number.isFinite(eligibleAt.getTime())) return null

  // Count local calendar days. Rounding absorbs a 23- or 25-hour day around a clock change.
  const daysLeft = Math.max(0, Math.round((startOfLocalDay(eligibleAt) - startOfLocalDay(now)) / MS_PER_DAY))

  return { daysLeft, eligibleAt, expired: eligibleAt <= now }
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}
