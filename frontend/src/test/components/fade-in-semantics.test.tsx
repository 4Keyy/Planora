import { fireEvent, render, screen } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { motionValue } from "framer-motion"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FadeIn, SlideIn, StaggerContainer, StaggerItem } from "@/components/animated/fade-in"

const motion = vi.hoisted(() => ({ reduce: false }))
vi.mock("framer-motion", async (original) => ({
  ...await original<typeof import("framer-motion")>(),
  useReducedMotion: () => motion.reduce,
}))

afterEach(() => { vi.restoreAllMocks() })

it("renders a StaggerItem MotionValue as text without forwarding the object", () => {
  motion.reduce = true
  render(<StaggerItem>{motionValue("Reading")}</StaggerItem>)
  expect(screen.getByText("Reading")).toBeInTheDocument()
})

const wrappers = [["FadeIn", FadeIn], ["StaggerItem", StaggerItem], ["SlideIn", SlideIn]] as const
describe.each(wrappers)("%s DOM contract", (_, Wrapper) => {
  it("hydrates a reduced-motion page without stranding server opacity or replacing children", () => {
    const tree = (
      <StaggerContainer>
        <Wrapper id="hydrated" role="group"><input aria-label="Draft" /></Wrapper>
      </StaggerContainer>
    )
    motion.reduce = false
    const container = document.body.appendChild(document.createElement("div"))
    container.innerHTML = renderToString(tree)
    const input = container.querySelector("input")!
    input.value = "typed before hydration"
    motion.reduce = true
    const errors = vi.spyOn(console, "error")
    render(tree, { container, hydrate: true })
    expect(errors).not.toHaveBeenCalled()
    const group = screen.getByRole("group")
    expect(group.style.opacity).not.toBe("0")
    expect(group.style.transform).toBe("")
    expect(screen.getByLabelText("Draft")).toBe(input)
    expect(input.value).toBe("typed before hydration")
  })

  it.each([false, true])("preserves semantics and native events with reduced motion = %s", (reduce) => {
    motion.reduce = reduce
    const click = vi.fn()
    const keyDown = vi.fn()
    render(
      <Wrapper
        id="item"
        role="button"
        aria-label="Select"
        aria-pressed={false}
        tabIndex={0}
        data-item="42"
        title="Pick"
        className="item"
        style={{ color: "red", padding: 4 }}
        onClick={click}
        onKeyDown={keyDown}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 1 }}
        custom="private"
        layoutId="demo"
        viewport={{ once: true }}
        whileHover={{ scale: 2 }}
      >
        Content
      </Wrapper>,
    )
    const element = screen.getByRole("button", { name: "Select" })
    expect(element).toHaveAttribute("id", "item")
    expect(element).toHaveAttribute("aria-pressed", "false")
    expect(element).toHaveAttribute("tabindex", "0")
    expect(element).toHaveAttribute("data-item", "42")
    expect(element).toHaveAttribute("title", "Pick")
    expect(element).toHaveClass("item")
    expect(element.style.color).toBe("red")
    expect(element.style.padding).toBe("4px")
    for (const prop of ["initial", "animate", "exit", "transition", "custom", "layoutid", "viewport", "whilehover"]) {
      expect(element).not.toHaveAttribute(prop)
    }
    if (reduce) expect(element.style.opacity).toBe("")
    fireEvent.click(element)
    fireEvent.keyDown(element, { key: "Enter" })
    expect(click).toHaveBeenCalledOnce()
    expect(keyDown).toHaveBeenCalledOnce()
  })

  it("does not apply gestures, motion styles as DOM props, or inherited variants when reduced", () => {
    motion.reduce = true
    render(
      <StaggerContainer>
        <Wrapper drag="x" variants={{ hidden: { opacity: 0 } }} style={{ x: 8 }} onTap={vi.fn()}>
          Static
        </Wrapper>
      </StaggerContainer>,
    )
    const element = screen.getByText("Static")
    expect(element).not.toHaveAttribute("drag")
    expect(element).not.toHaveAttribute("variants")
    expect(element).not.toHaveAttribute("draggable")
    expect(element).not.toHaveAttribute("tabindex")
    expect(element.style.opacity).toBe("")
    expect(element.style.getPropertyValue("x")).toBe("")
    expect(element.style.transform).toBe("translateX(8px)")
  })
})
