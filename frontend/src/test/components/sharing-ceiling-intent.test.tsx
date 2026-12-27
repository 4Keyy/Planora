import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FIXTURE_FRIENDS } from "@/app/_landing/fixtures"
import { SeatRail } from "@/app/_landing/seat-rail"
import { SharingCeiling } from "@/app/_landing/sharing-ceiling"

const stage = vi.hoisted(() => ({ seen: true, reduce: false }))
vi.mock("framer-motion", async (original) => ({
  ...await original<typeof import("framer-motion")>(),
  useInView: () => stage.seen,
  useReducedMotion: () => stage.reduce,
}))

function mountRail() {
  render(<SharingCeiling />)
  const rail = screen.getByRole("slider", { name: "People who can see it" })
  vi.spyOn(rail, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 110, 64))
  return rail
}

function advance(ms: number) {
  act(() => { vi.advanceTimersByTime(ms) })
}

describe("sharing ceiling handover", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    stage.seen = true
    stage.reduce = false
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each(["Home", "ArrowLeft", "ArrowDown", "PageDown"])("honours %s at the lower bound", (key) => {
    const rail = mountRail()
    expect(fireEvent.keyDown(rail, { key })).toBe(false)
    advance(900)
    expect(rail).toHaveAttribute("aria-valuenow", "0")
    expect(rail).toHaveAttribute("aria-valuetext", "Only you")
  })

  it.each(["mouse", "pen", "touch"])("honours a %s pick on the current seat mid-sweep", (pointerType) => {
    const rail = mountRail()
    advance(410)
    expect(rail).toHaveAttribute("aria-valuenow", "1")
    const press = { pointerType, pointerId: 1, clientX: 15, button: 0 }
    fireEvent.pointerDown(rail, press)
    fireEvent.pointerUp(rail, press)
    advance(500)
    expect(rail).toHaveAttribute("aria-valuenow", "1")
  })

  it("keeps the original sweep after hover, unrelated keys, secondary clicks and cancelled scrolling", () => {
    const rail = mountRail()
    fireEvent.pointerMove(rail, { pointerType: "mouse", clientX: 75 })
    expect(fireEvent.keyDown(rail, { key: "Tab" })).toBe(true)
    fireEvent.pointerDown(rail, { button: 2, clientX: 35 })
    const tap = { pointerType: "touch", pointerId: 3, clientX: 5, clientY: 0, button: 0 }
    fireEvent.pointerDown(rail, tap)
    fireEvent.pointerMove(rail, { ...tap, clientY: 40 })
    fireEvent.pointerCancel(rail, tap)
    advance(399)
    expect(rail).toHaveAttribute("aria-valuenow", "0")
    for (const step of [1, 2, 3]) {
      advance(step === 1 ? 1 : 220)
      expect(rail).toHaveAttribute("aria-valuenow", String(step))
    }
  })

  it("remembers a choice before first sight even with reduced motion", () => {
    stage.seen = false
    stage.reduce = true
    const { rerender } = render(<SharingCeiling />)
    const rail = screen.getByRole("slider")
    fireEvent.keyDown(rail, { key: "Home" })
    stage.seen = true
    rerender(<SharingCeiling />)
    expect(rail).toHaveAttribute("aria-valuenow", "0")
  })

  it.each([false, true])("announces only the current count through rapid changes (reduce=%s)", reduce => {
    stage.reduce = reduce
    const rail = mountRail()
    const live = document.querySelector('[aria-live="polite"]')!
    const line = live.firstElementChild!
    const animate = vi.fn(() => ({ playState: "running" }))
    Object.assign(line, { animate })
    for (const [key, caption] of [
      ["End", "10 people can open it. The ring stopped widening at eight."],
      ["Home", "Only you can open this task."],
      ["ArrowRight", "One person can open it, and the ring opens a crack."],
    ]) {
      fireEvent.keyDown(rail, { key })
      expect(live.textContent).toBe(caption)
      expect(live.firstElementChild).toBe(line)
    }
    expect(animate).toHaveBeenCalledTimes(reduce ? 0 : 1)
  })

  it("keeps onChange reserved for changes", () => {
    const change = vi.fn()
    render(<SeatRail value={0} friends={FIXTURE_FRIENDS} labelledBy="people" onChange={change} />)
    const rail = screen.getByRole("slider")
    fireEvent.keyDown(rail, { key: "Home" })
    expect(change).not.toHaveBeenCalled()
    fireEvent.keyDown(rail, { key: "End" })
    expect(change).toHaveBeenCalledExactlyOnceWith(10)
  })
})
