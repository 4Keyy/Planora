import { act, fireEvent, render, waitFor } from "@testing-library/react"
import { useIsPresent } from "framer-motion"
import { type ComponentProps } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { EntranceTimeline } from "@/components/animated/entrance"
import { MasonryColumns } from "@/components/ui/masonry-columns"

const probe = vi.hoisted(() => ({ rows: vi.fn(), reduced: false }))

vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  useReducedMotion: () => probe.reduced,
}))

// Keep the real motion element and observe its row's props and presence subscription.
vi.mock("@/components/ui/motion", async (importOriginal) => {
  const { motion } = await importOriginal<typeof import("@/components/ui/motion")>()
  function Div(props: ComponentProps<typeof motion.div>) {
    const present = useIsPresent()
    if ("data-masonry-card" in props) probe.rows(present)
    return <motion.div {...props} />
  }
  return { motion: { ...motion, div: Div } }
})

afterEach(() => {
  probe.rows.mockClear()
  probe.reduced = false
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("masonry row updates", () => {
  it("updates one card's pending state and handler without rendering the 60 motion rows again", () => {
    const items = Array.from({ length: 60 }, (_, i) => String(i))
    const select = vi.fn()
    const grid = (pending: boolean) => (
      <EntranceTimeline>
        <MasonryColumns
          items={items}
          columns={3}
          entranceAt={0}
          getKey={id => id}
          renderItem={id => (
            <button aria-busy={pending && id === "59"} onClick={() => select(id, pending)}>{id}</button>
          )}
        />
      </EntranceTimeline>
    )
    const { getByText, rerender } = render(grid(false))
    expect(probe.rows.mock.calls.length).toBeGreaterThanOrEqual(60)
    const last = getByText("59")
    last.focus()
    probe.rows.mockClear()
    rerender(grid(true))
    expect(getByText("59")).toBe(last)
    expect(last).toHaveFocus()
    expect(last).toHaveAttribute("aria-busy", "true")
    fireEvent.click(last)
    expect(select).toHaveBeenCalledWith("59", true)
    expect(probe.rows.mock.calls).toHaveLength(0)
  })

  it("measures width separately from the height that restacking writes", () => {
    probe.reduced = true
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(100)
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900)
    const observed = new Set<Element>()
    let notify: ResizeObserverCallback
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) { notify = callback }
      observe(target: Element) { observed.add(target) }
      unobserve(target: Element) { observed.delete(target) }
      disconnect() { observed.clear() }
    })
    const { getByText } = render(
      <MasonryColumns items={["a", "b"]} columns={2} getKey={id => id} renderItem={id => <button>{id}</button>} />,
    )
    const row = getByText("b").closest<HTMLElement>("[data-masonry-card]")!
    const box = row.parentElement!
    expect(observed.has(box)).toBe(false)
    const target = [...observed].find(node => node.parentElement === box && !node.hasAttribute("data-masonry-card"))
    expect(target).toBeDefined()
    width.mockReturnValue(600)
    act(() => notify([{ target } as ResizeObserverEntry], {} as ResizeObserver))
    // The second column starts after one card and the 16px gutter.
    expect(row.style.transform).toContain("translateX(308px)")
  })

  it.each([false, true])("revives a filtered last row and tracks its fold and reveal (reduced = %s)", async (reduced) => {
    probe.reduced = reduced
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(148)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900)
    let notify: ResizeObserverCallback
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) { notify = callback }
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    const list = (items: string[]) => (
      <MasonryColumns items={items} columns={1} getKey={id => id} renderItem={id => <button>{id}</button>} />
    )
    const { getByText, rerender } = render(list(["a", "b"]))
    const row = getByText("b").closest("[data-masonry-card]")!
    const box = row.parentElement!
    rerender(list(["a"]))
    expect(row).toHaveAttribute("inert")
    rerender(list(["a", "b"]))
    expect(getByText("b").closest("[data-masonry-card]")).toBe(row)
    expect(row).not.toHaveAttribute("inert")
    const resize = (blockSize: number) => {
      const entry = { target: row, borderBoxSize: [{ blockSize }] } as unknown as ResizeObserverEntry
      act(() => notify([entry], {} as ResizeObserver))
    }
    for (const height of [46, 148]) {
      if (!reduced) resize(87.5)
      resize(height)
      const atTarget = () => expect(box.style.height).toBe(String(148 + 16 + height) + "px")
      // A filter can leave the grid spring in flight. Its retarget still has to land.
      if (reduced) atTarget()
      else await waitFor(atTarget, { timeout: 1800 })
    }
  })
})
