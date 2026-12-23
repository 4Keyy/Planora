import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { restoreTimeZone, setTimeZone } from "@/test/time-zone"
import {
  computeNextDueRange,
  dueRangeDays,
  formatDueRange,
  formatRelativeDay,
  type DueRange,
} from "@/components/todos/edit-todo-modal/utils"

const empty: DueRange = { start: null, end: null }

describe("computeNextDueRange — two-click selection", () => {
  it("sets a single target date from empty", () => {
    expect(computeNextDueRange(empty, "2026-06-20")).toEqual({ start: null, end: "2026-06-20" })
  })

  it("clears when the same single date is clicked again", () => {
    const single: DueRange = { start: null, end: "2026-06-20" }
    expect(computeNextDueRange(single, "2026-06-20")).toEqual({ start: null, end: null })
  })

  it("makes an interval when an earlier day is clicked — the earlier becomes the left edge", () => {
    const single: DueRange = { start: null, end: "2026-06-20" }
    // Click a day BEFORE the standing date: it becomes the start, the standing date stays the deadline.
    expect(computeNextDueRange(single, "2026-06-15")).toEqual({ start: "2026-06-15", end: "2026-06-20" })
  })

  it("makes an interval when a later day is clicked — the standing date becomes the left edge", () => {
    const single: DueRange = { start: null, end: "2026-06-20" }
    // Click a day AFTER the standing date: the standing date becomes the start, the new day the deadline.
    expect(computeNextDueRange(single, "2026-06-25")).toEqual({ start: "2026-06-20", end: "2026-06-25" })
  })

  it("restarts as a fresh single date once a full interval exists", () => {
    const range: DueRange = { start: "2026-06-15", end: "2026-06-20" }
    expect(computeNextDueRange(range, "2026-07-01")).toEqual({ start: null, end: "2026-07-01" })
  })
})

describe("dueRangeDays", () => {
  it("is 0 with no end", () => expect(dueRangeDays(null, null)).toBe(0))
  it("is 1 for a single date", () => expect(dueRangeDays(null, "2026-06-20")).toBe(1))
  it("is inclusive of both bounds", () => expect(dueRangeDays("2026-06-20", "2026-06-25")).toBe(6))
})

describe("formatDueRange", () => {
  beforeEach(() => {
    setTimeZone("America/Los_Angeles")
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-06-20T16:00:00Z"))
  })

  afterEach(() => {
    vi.useRealTimers()
    restoreTimeZone()
  })

  it("uses the chosen UTC day and the viewer's local year across New Year", () => {
    vi.setSystemTime(new Date("2027-01-01T04:00:00Z"))
    expect(formatDueRange("2026-12-31", "2027-01-01T00:00:00Z")).toBe("31 Dec – 1 Jan 2027")
    expect(formatRelativeDay("2027-01-01")).toBe("tomorrow")
  })

  it.each(["America/Los_Angeles", "UTC", "Europe/Moscow"])("compares whole days in %s", (zone) => {
    setTimeZone(zone)
    expect(formatRelativeDay("2026-06-19")).toBe("yesterday")
    expect(formatRelativeDay("2026-06-20T00:00:00Z")).toBe("today")
    expect(formatRelativeDay("2026-06-21")).toBe("tomorrow")
  })

  it("moves to the next day at the viewer's midnight", () => {
    setTimeZone("Europe/Moscow")
    vi.setSystemTime(new Date("2026-06-20T20:59:59Z"))
    expect(formatRelativeDay("2026-06-21")).toBe("tomorrow")
    vi.advanceTimersByTime(1000)
    expect(formatRelativeDay("2026-06-21")).toBe("today")
  })

  it("returns an empty string with no end", () => expect(formatDueRange(null, null)).toBe(""))
  it("formats a single date", () => expect(formatDueRange(null, "2026-06-20")).toBe("20 Jun"))
  it("collapses a same-month interval", () => expect(formatDueRange("2026-06-20", "2026-06-25")).toBe("20 – 25 Jun"))
  it("keeps both months for a cross-month interval", () =>
    expect(formatDueRange("2026-06-28", "2026-07-03")).toBe("28 Jun – 3 Jul"))
})
