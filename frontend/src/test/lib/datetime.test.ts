import { describe, expect, it, vi } from "vitest"
import { UI_LOCALE, formatDate, formatDateLong, formatDateTime } from "@/lib/datetime"

/**
 * The language is fixed but the calendar day follows the viewer's time zone.
 * Supply local wall time and check literal English output.
 */

const ISO = new Date(2026, 8, 13, 9, 41).toISOString()

describe("UI_LOCALE", () => {
  it("is the language the document declares", () => {
    // `<html lang="en">` in app/layout.tsx. If one changes, so must the other.
    expect(UI_LOCALE).toBe("en-US")
  })
})

describe("formatDate()", () => {
  it("renders a short, unambiguous calendar date", () => {
    expect(formatDate(ISO)).toBe("Sep 13, 2026")
  })

  it("does not vary with the host locale", () => {
    const format = vi.spyOn(Date.prototype, "toLocaleDateString")
    try {
      expect(formatDate(ISO)).toBe("Sep 13, 2026")
      expect(format).toHaveBeenCalledWith("en-US", expect.any(Object))
    } finally {
      format.mockRestore()
    }
  })

  it("uses the viewer's date on either side of local midnight", () => {
    const midnight = new Date(2026, 8, 13).getTime()
    expect(formatDate(new Date(midnight - 1).toISOString())).toBe("Sep 12, 2026")
    expect(formatDate(new Date(midnight).toISOString())).toBe("Sep 13, 2026")
  })

  it("renders an em dash for nothing at all", () => {
    expect(formatDate(null)).toBe("—")
    expect(formatDate(undefined)).toBe("—")
    expect(formatDate("")).toBe("—")
  })

  it("renders an em dash rather than 'Invalid Date' for junk", () => {
    expect(formatDate("not-a-date")).toBe("—")
  })
})

describe("formatDateLong()", () => {
  it("spells the month out", () => {
    expect(formatDateLong(ISO)).toBe("September 13, 2026")
  })

  it("guards the same empty and invalid inputs", () => {
    expect(formatDateLong(null)).toBe("—")
    expect(formatDateLong("nonsense")).toBe("—")
  })
})

describe("formatDateTime()", () => {
  it("includes the time to the minute", () => {
    expect(formatDateTime(ISO)).toMatch(/^Sep 13, 2026, 09:41\sAM$/)
  })

  it("guards the same empty and invalid inputs", () => {
    expect(formatDateTime(null)).toBe("—")
    expect(formatDateTime("nonsense")).toBe("—")
  })
})
