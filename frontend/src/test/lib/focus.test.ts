import { afterEach, describe, expect, it, vi } from "vitest"
import { api } from "@/lib/api"
import { addDays, TIME_ZONE_HEADER } from "@/lib/calendar-date"
import { focusClock, getFocus, sendFocusCommand, type FocusReport } from "@/lib/focus"

const signal = new AbortController().signal
const sessionId = "2ee68a4a-9b48-419d-bceb-b559495c85c4"
const taskId = "12f97463-35eb-4cbc-bf16-665629c6be6e"
const endpoint = "/todos/api/v1/todos/focus"

function report(): FocusReport {
  return {
    revision: 3, timeZone: "America/New_York", asOfUtc: "2026-03-12T02:25:00.193518Z",
    from: "2026-03-05", untilExclusive: "2026-03-12", totalSeconds: 30.3,
    active: {
      id: sessionId, taskId, displayTitle: "Draft", status: "running", canResume: false,
      startedAtUtc: "2026-03-12T02:24:30Z", runningSinceUtc: "2026-03-12T02:24:30Z",
      endedAtUtc: null, seconds: 30.193518,
    },
    days: Array.from({ length: 7 }, (_, i) => ({
      date: addDays("2026-03-05", i), seconds: i === 6 ? 30.193518 : i === 3 ? 0.106482 : 0,
    })),
    sessions: [], hasMore: false, plan: {
      id: "61d3424d-331b-4610-8ff3-a8135786476d", total: 1, completed: 0,
      timeZone: "America/New_York", from: "2026-03-09", untilExclusive: "2026-03-16",
      items: [{ taskId, displayTitle: "Draft", completed: false }],
    },
  }
}

afterEach(() => vi.restoreAllMocks())

describe("focus transport", () => {
  it("uses a calendar interval ending tomorrow in the report zone, across DST", async () => {
    const value = report()
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: { value } })
    await expect(getFocus(7, signal)).resolves.toEqual(value)
    expect(get).toHaveBeenCalledWith(endpoint, { params: { days: 7 }, signal })
  })

  it.each<[string, (r: FocusReport) => void]>([
    ["negative time", r => { r.days[0].seconds = -1 }],
    ["total mismatch", r => { r.totalSeconds -= 0.000001 }],
    ["duplicate day", r => { r.days[1].date = r.days[0].date }],
    ["different window", r => { r.untilExclusive = "2026-03-13" }],
    ["impossible date", r => { r.asOfUtc = "2026-02-31T12:00:00Z" }],
    ["bad zone", r => { r.timeZone = "Mars" }],
    ["fractional revision", r => { r.revision = 2.5 }],
    ["future start", r => { r.active!.runningSinceUtc = "2026-03-12T03:00:00Z" }],
    ["resume while running", r => { r.active!.canResume = true }],
    ["paused and running", r => { r.active!.status = "paused" }],
    ["negative session", r => { r.active!.seconds = -1 }],
    ["running in history", r => { r.sessions = [r.active!] }],
    ["bad task id", r => { r.active!.taskId = "../me" }],
    ["missing plan item", r => { r.plan!.total++ }],
    ["wrong completion", r => { r.plan!.completed++ }],
    ["duplicate task", r => { r.plan!.items.push(r.plan!.items[0]); r.plan!.total++ }],
    ["wrong week", r => { r.plan!.from = "2026-03-08" }],
  ])("rejects %s", async (_, mutate) => {
    const value = report()
    mutate(value)
    vi.spyOn(api, "get").mockResolvedValue({ data: value })
    await expect(getFocus(7, signal)).rejects.toThrow()
  })

  it("uses a single revision and the same zone and key for a retry", async () => {
    const body = {
      action: "switch" as const, expectedRevision: 3, sessionId, taskId,
      commandId: "2b5d17e6-8350-4bfc-a5aa-53cdf4424a19",
    }
    const post = vi.spyOn(api, "post").mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue({ data: { revision: 4, replayed: true } })
    await expect(sendFocusCommand(body, "Asia/Tokyo", signal)).rejects.toThrow()
    await expect(sendFocusCommand(body, "Asia/Tokyo", signal)).resolves.toEqual({ revision: 4, replayed: true })
    expect(post).toHaveBeenCalledWith(endpoint + "/commands", body, {
      signal, headers: { [TIME_ZONE_HEADER]: "Asia/Tokyo" },
    })
    expect(post.mock.calls[0]).toEqual(post.mock.calls[1])
  })

  it("does not mistake an empty server response for a receipt", async () => {
    vi.spyOn(api, "post").mockResolvedValue({ data: {} })
    await expect(sendFocusCommand({
      action: "stop", expectedRevision: 2, sessionId, commandId: taskId,
    }, "UTC", signal)).rejects.toThrow()
  })
})

describe("focus clock", () => {
  it.each([[0, "00:00:00"], [59.99, "00:00:59"], [3600, "01:00:00"], [360061, "100:01:01"]])(
    "keeps wall-clock notation for %s seconds without wrapping at midnight", (value, label) => {
      expect(focusClock(value)).toBe(label)
    })
})
