import { describe, expect, it } from "vitest"
import { legacyWeekChart } from "@/app/(app)/dashboard/legacy-week"

const now = Date.parse("2026-03-11T22:00:00Z")
const event = (id: string, completedAt: string | null) => ({ id, completedAt })
const last = event("one", "2026-03-11T22:00:00.0000000+00:00")
const read = (rows: ReturnType<typeof event>[], total = rows.length) =>
  legacyWeekChart(total, rows, "2026-03-11", "America/New_York", now)

describe("dashboard week", () => {
  it("uses seven calendar dates across the spring clock change, including the first midnight", () => {
    const chart = read([
      last, event("first", "2026-03-05T05:00:00Z"), event("second", "2026-03-08T03:59:59.999999Z"),
      event("third", "2026-03-09T00:00:00-04:00"),
    ])
    expect(chart?.days.map(d => d.closed)).toEqual([1, 0, 1, 0, 1, 0, 1])
    expect(chart?.description).toBe("4 completed in the last seven days: Thu 1, Fri 0, Sat 1, Sun 0, Mon 1, Tue 0, Wed 1")
    expect(read([event("early", "2026-03-05T04:59:59.999Z")])).toBeNull()
  })

  it.each([
    null, "", "2026-03-11", "2026-03-11T05:30:00", "2026-03-11T05:30:00+16:00",
    "2026-03-11T22:00:00.001Z", "2026-03-10T24:00:00Z", "2026-03-10T10:60:00Z",
  ])("rejects the whole series when any timestamp is invalid or future: %s", value => {
    expect(read([last, event("second", value)])).toBeNull()
  })

  it.each(["", " ", "one", "ONE", " one "])("rejects a missing or duplicate id: %j", id => {
    expect(read([last, { ...last, id }])).toBeNull()
  })

  it("distinguishes a certified zero from incomplete data", () => {
    expect(read([])?.days.map(d => d.closed)).toEqual([0, 0, 0, 0, 0, 0, 0])
    expect(read([last], 2)).toBeNull()
    expect(legacyWeekChart(1, [last], "2026-03-11", undefined, now)).toBeNull()
  })
})
