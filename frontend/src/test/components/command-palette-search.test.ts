import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  SMART_VIEWS,
  byUrgency,
  daysFromToday,
  describeDue,
  fold,
  parseQuery,
  toPaletteTask,
  toRanges,
  type PaletteTask,
} from "@/components/command-palette/search"
import { createMatcher, fuzzyMatch } from "@/components/command-palette/matching"
import type { Todo } from "@/types/todo"
import { day, instant, NOW } from "./command-palette-dates"

const ME = "me"

function todo(over: Partial<Todo> = {}): Todo {
  return {
    id: "t",
    userId: ME,
    title: "A task",
    status: "Todo",
    priority: "Medium",
    isPublic: false,
    isCompleted: false,
    tags: [],
    createdAt: instant(-30),
    ...over,
  }
}

function task(over: Partial<PaletteTask> = {}): PaletteTask {
  return {
    id: "t",
    title: "A task",
    description: null,
    completed: false,
    completedAt: null,
    inProgress: false,
    dueDate: null,
    dueDateStart: null,
    priority: 3,
    categoryId: null,
    categoryName: null,
    categoryColor: null,
    categoryIcon: null,
    mine: true,
    ownerId: ME,
    ownerName: null,
    sharedWithAll: false,
    sharedWith: [],
    workers: [],
    openSubtasks: 0,
    urgent: false,
    hidden: false,
    keywords: "",
    ...over,
  }
}

describe("fold", () => {
  it("lower-cases and strips accents without expanding sharp s", () => {
    expect(fold("Éclair Café")).toBe("eclair cafe")
    expect(fold("Ёлка")).toBe("елка")
    expect(fold("Straße")).toHaveLength("Straße".length)
  })

  it("uses the same letter forms in a whole title and in a partial query", () => {
    expect(fold("ΟΣ Σος Σ")).toBe("οσ σος σ")
    expect(fuzzyMatch("ΟΣ", "σ")?.indices).toEqual([1])
    expect(fold("\u0301\u0308")).toBe("\u0301\u0308")
    expect(fold("Ёжик · A\u0301 · 🎯")).toBe("ежик · a · 🎯")
  })
})

describe("fuzzyMatch", () => {
  it("prefers a run at the start of a word over one inside a word", () => {
    const m = fuzzyMatch("conflict flights", "fl")
    expect(m?.indices).toEqual([9, 10])
    expect(m!.score).toBeLessThan(6)
  })

  it("falls back to the first run inside a word", () => {
    const m = fuzzyMatch("conflict", "fl")
    expect(m?.indices).toEqual([3, 4])
    expect(m!.score).toBeGreaterThanOrEqual(6)
  })

  it("matches a subsequence and scores it below any run", () => {
    const m = fuzzyMatch("Book the flights", "bfl")
    expect(m?.indices).toEqual([0, 9, 10])
    expect(m!.score).toBeGreaterThanOrEqual(20)
  })

  it("highlights both halves of a supplementary character in a subsequence", () => {
    expect(fuzzyMatch("A😀 long tail", "😀t")?.indices).toEqual([1, 2, 9])
    expect(fuzzyMatch("🚀😀 extra", "🚀😀e")?.indices).toEqual([0, 1, 2, 3, 5])
  })

  it("is case- and accent-insensitive", () => {
    expect(fuzzyMatch("Résumé review", "resume")?.indices).toEqual([0, 1, 2, 3, 4, 5])
  })

  it("ranks decomposed titles equally and highlights original UTF-16 ranges", () => {
    const title = "Résumé 😀 fin".normalize("NFD")
    expect(fuzzyMatch(title, "resume")).toEqual({ score: 0, indices: [0, 1, 2, 3, 4, 5, 6, 7] })
    expect(fuzzyMatch("Résumé", title.slice(0, 8))).toEqual({ score: 0, indices: [0, 1, 2, 3, 4, 5] })
    const scattered = fuzzyMatch(title, "é😀f")!
    expect(scattered.score).toBe(fuzzyMatch(title.normalize("NFC"), "é😀f")?.score)
    expect(toRanges(scattered.indices)).toEqual([[1, 3], [9, 11], [12, 13]])
    expect(fuzzyMatch(title, "fin")?.indices).toEqual([12, 13, 14])
  })

  it("keeps multiple marks with their base without matching everything for a lone mark", () => {
    expect(fuzzyMatch("a\u0302\u0301b", "a")?.indices).toEqual([0, 1, 2])
    expect(fuzzyMatch("abc", "\u0301")).toBeNull()
    expect(createMatcher(["\u0301"]).task(task({ keywords: "xyz" }))).toBeNull()
  })

  it("returns null when the letters are not there in order, and matches everything for an empty needle", () => {
    expect(fuzzyMatch("Book the flights", "xyz")).toBeNull()
    expect(fuzzyMatch("abc", "cba")).toBeNull()
    expect(fuzzyMatch("anything", "")).toEqual({ score: 0, indices: [] })
  })
})

describe("toRanges", () => {
  it("merges adjacent positions into half-open ranges", () => {
    expect(toRanges([4, 0, 1, 2, 7, 8])).toEqual([[0, 3], [4, 5], [7, 9]])
    expect(toRanges([2, 2])).toEqual([[2, 3]])
    expect(toRanges([])).toEqual([])
  })
})

describe("parseQuery", () => {
  it("reads a leading operator and splits the rest into words", () => {
    expect(parseQuery("  #work  stuff ")).toEqual({ narrow: "categories", text: "work  stuff", tokens: ["work", "stuff"] })
    expect(parseQuery("@ada")).toMatchObject({ narrow: "people", tokens: ["ada"] })
    expect(parseQuery(">short")).toMatchObject({ narrow: "shortcuts", tokens: ["short"] })
    expect(parseQuery("plain words")).toMatchObject({ narrow: null, tokens: ["plain", "words"] })
    expect(parseQuery("#")).toEqual({ narrow: "categories", text: "", tokens: [] })
    expect(parseQuery("")).toEqual({ narrow: null, text: "", tokens: [] })
  })
})

describe("createMatcher", () => {
  it("uses the current display name and keeps accents significant in email addresses", () => {
    const row = { name: "Résumé" }
    const match = createMatcher(["RESUME"])
    expect(match.name(row)?.indices).toEqual([0, 1, 2, 3, 4, 5])
    row.name = "Reports"
    expect(match.name(row)).toBeNull()
    expect(match.email("résumé@example.test")).toBe(false)
    expect(match.email("Resume@example.test")).toBe(true)
  })

  const flights = task({ title: "Book the flights", keywords: fold("Lisbon in April Travel Ada Lovelace") })

  it("requires every token, in the title or as a substring of the keywords", () => {
    expect(createMatcher(["book", "lisbon"]).task(flights)?.indices).toEqual([0, 1, 2, 3])
    expect(createMatcher(["ada"]).task(flights)).not.toBeNull()
    expect(createMatcher(["isbo"]).task(flights)).toEqual({ score: 25, indices: [] })
    expect(createMatcher(["book", "paris"]).task(flights)).toBeNull()
  })

  it.each(["description", "categoryName"] as const)("matches decomposed %s like NFC", field => {
    for (const value of ["Résumé", "Résumé".normalize("NFD")]) {
      const item = toPaletteTask(todo({ title: "XYZ", [field]: value }), ME, new Map())
      for (const token of ["resume", "Résumé".normalize("NFD")]) {
        expect(createMatcher([token]).task(item)).toEqual({ score: 25, indices: [] })
      }
    }
  })

  it("never matches the keywords as scattered letters", () => {
    // "lsbn" is a subsequence of "lisbon" but not of the title.
    expect(createMatcher(["lsbn"]).task(flights)).toBeNull()
  })

  it("accepts a scattered match in the title", () => {
    expect(createMatcher(["btf"]).task(flights)?.indices).toEqual([0, 5, 9])
  })

  it("ranks a finished task below an open one", () => {
    const open = createMatcher(["book"]).task(flights)!
    const done = createMatcher(["book"]).task({ ...flights, completed: true })!
    expect(done.score).toBeGreaterThan(open.score)
  })
})

describe("dates", () => {
  it("counts calendar days in the reader's time zone", () => {
    expect(daysFromToday(day(0), NOW)).toBe(0)
    expect(daysFromToday(day(-1), NOW)).toBe(-1)
    expect(daysFromToday(day(9), NOW)).toBe(9)
    expect(daysFromToday("not a date", NOW)).toBeNull()
  })

  it("words a deadline the way a row reads it", () => {
    expect(describeDue({ dueDate: day(-3), completed: false }, NOW)).toEqual({ label: "3 days late", tone: "alert" })
    expect(describeDue({ dueDate: day(-1), completed: false }, NOW)).toEqual({ label: "Yesterday", tone: "alert" })
    expect(describeDue({ dueDate: day(0), completed: false }, NOW)).toEqual({ label: "Today", tone: "warn" })
    expect(describeDue({ dueDate: day(1), completed: false }, NOW)).toEqual({ label: "Tomorrow", tone: "warn" })
    expect(describeDue({ dueDate: day(3), completed: false }, NOW)).toEqual({ label: "Sat", tone: "muted" })
    expect(describeDue({ dueDate: day(10), completed: false }, NOW)).toEqual({ label: "Oct 17", tone: "muted" })
  })

  it("says nothing for a finished task, a task without a deadline or a broken date", () => {
    expect(describeDue({ dueDate: day(-3), completed: true }, NOW)).toBeNull()
    expect(describeDue({ dueDate: null, completed: false }, NOW)).toBeNull()
    expect(describeDue({ dueDate: "nope", completed: false }, NOW)).toBeNull()
  })
})

describe("SMART_VIEWS", () => {
  const view = (id: string) => SMART_VIEWS.find((v) => v.id === id)!

  it("answers each saved question about the open tasks", () => {
    expect(view("overdue").test(task({ dueDate: day(-1) }), NOW)).toBe(true)
    expect(view("overdue").test(task({ dueDate: day(-1), completed: true }), NOW)).toBe(false)
    expect(view("overdue").test(task(), NOW)).toBe(false)
    expect(view("today").test(task({ dueDate: day(0) }), NOW)).toBe(true)
    expect(view("week").test(task({ dueDate: day(6) }), NOW)).toBe(true)
    expect(view("week").test(task({ dueDate: day(7) }), NOW)).toBe(false)
    expect(view("week").test(task({ dueDate: day(-1) }), NOW)).toBe(false)
    expect(view("progress").test(task({ inProgress: true }), NOW)).toBe(true)
    expect(view("progress").test(task({ workers: [{ id: "w", name: "Ada" }] }), NOW)).toBe(true)
    expect(view("progress").test(task(), NOW)).toBe(false)
    expect(view("shared").test(task({ mine: false }), NOW)).toBe(true)
    expect(view("shared").test(task({ sharedWithAll: true }), NOW)).toBe(true)
    expect(view("shared").test(task({ sharedWith: ["ada"] }), NOW)).toBe(true)
    expect(view("shared").test(task(), NOW)).toBe(false)
    expect(view("urgent").test(task({ priority: 5 }), NOW)).toBe(true)
    expect(view("urgent").test(task({ urgent: true }), NOW)).toBe(true)
    expect(view("urgent").test(task({ priority: 5, completed: true }), NOW)).toBe(false)
  })
})

describe("byUrgency", () => {
  it("orders by deadline, undated last, then by priority", () => {
    const late = task({ id: "late", dueDate: day(-2) })
    const soon = task({ id: "soon", dueDate: day(1), priority: 1 })
    const sameDayHigh = task({ id: "high", dueDate: day(1), priority: 5 })
    const undated = task({ id: "undated", priority: 5 })
    const sorted = [undated, soon, late, sameDayHigh].sort(byUrgency).map((t) => t.id)
    expect(sorted).toEqual(["late", "high", "soon", "undated"])
  })
})

describe("toPaletteTask", () => {
  const names = new Map([["ada", "Ada Lovelace"], ["ben", "Ben Okri"]])

  it("reads the API's spelling of the status and the worker ids of a list read", () => {
    const t = toPaletteTask(todo({ status: "In Progress", workerUserIds: ["ben", ME] }), ME, names)
    expect(t.inProgress).toBe(true)
    expect(t.workers).toEqual([{ id: "ben", name: "Ben Okri" }, { id: ME, name: "You" }])
    expect(t.keywords).toContain("ben okri")
    expect(t.keywords).not.toContain("you")
  })

  it("knows the viewer's own task and work whatever the case of the ids", () => {
    const viewer = "9F1C2E3A-0000-4000-8000-0000000000AB"
    const own = viewer.toLowerCase()
    const t = toPaletteTask(todo({ userId: own, workerUserIds: [own] }), viewer, names)
    expect(t.mine).toBe(true)
    expect(t.ownerName).toBeNull()
    expect(t.workers).toEqual([{ id: own, name: "You" }])
  })

  it("prefers the names a subtask read carries", () => {
    const t = toPaletteTask(todo({ workers: [{ userId: "ada", name: "Ada L." }] }), ME, names)
    expect(t.workers).toEqual([{ id: "ada", name: "Ada L." }])
  })

  it("finds the owner, workers and recipients by name when task IDs differ in case", () => {
    const shared = toPaletteTask(todo({
      userId: "ADA", authorName: null, workerUserIds: ["BEN"],
      sharedWithUserIds: ["LEE"],
    }), ME, new Map([...names, ["lee", "Lee Smith"]]))
    expect(shared.ownerName).toBe("Ada Lovelace")
    expect(shared.workers).toEqual([{ id: "BEN", name: "Ben Okri" }])
    expect(shared.keywords).toContain("lee smith")
  })

  it("names the owner of a task a friend shared, and searches by them", () => {
    const shared = toPaletteTask(todo({ userId: "ada", authorName: null, description: "  " }), ME, names)
    expect(shared.mine).toBe(false)
    expect(shared.ownerName).toBe("Ada Lovelace")
    expect(shared.description).toBeNull()
    expect(shared.keywords).toContain("ada lovelace")
  })

  it("maps completion, priority and audience", () => {
    const t = toPaletteTask(
      todo({ status: "Done", priority: "Urgent", isPublic: true, sharedWithUserIds: ["ada"], categoryName: "Café", openSubtaskCount: 2, isVisuallyUrgent: true }),
      ME,
      names,
    )
    expect(t).toMatchObject({ completed: true, priority: 5, sharedWithAll: true, sharedWith: ["ada"], openSubtasks: 2, urgent: true })
    expect(t.keywords).toContain("cafe")
  })

  it("keeps whether the viewer hid the task", () => {
    expect(toPaletteTask(todo({ hidden: true }), ME, names).hidden).toBe(true)
    expect(toPaletteTask(todo({}), ME, names).hidden).toBe(false)
  })

  it("treats every task as the viewer's own when nobody is signed in", () => {
    expect(toPaletteTask(todo({ userId: "someone" }), null, names).mine).toBe(true)
  })
})

describe("weekday labels", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("uses the product's locale, not the machine's", () => {
    vi.setSystemTime(NOW)
    expect(describeDue({ dueDate: day(2), completed: false }, new Date())?.label).toBe("Fri")
  })
})
