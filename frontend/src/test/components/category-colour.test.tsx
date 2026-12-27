import { act, fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { ColourField } from "@/components/categories/category-look"

const wheel = vi.hoisted(() => Promise.withResolvers<{ ColorPicker: () => React.ReactNode }>())
vi.mock("@/components/todos/edit-todo-modal/color-picker", () => wheel.promise)

it("keeps the user's colour input in place if the wheel arrives while editing", async () => {
  const change = vi.fn()
  render(<ColourField value="#abcdef" onChange={change} reduce />)
  const custom = screen.getByRole("radio", { name: "Custom colour" })
  fireEvent.click(custom)
  const native = screen.getByLabelText("Choose colour")
  expect(native).toHaveValue("#abcdef")
  fireEvent.change(native, { target: { value: "#123456" } })
  expect(change).toHaveBeenCalledWith("#123456")

  await act(async () => {
    wheel.resolve({ ColorPicker: () => <input aria-label="Hex colour" /> })
    await vi.dynamicImportSettled()
  })
  expect(screen.getByLabelText("Choose colour")).toBe(native)
  fireEvent.click(custom)
  fireEvent.click(custom)
  expect(screen.getByLabelText("Hex colour")).toBeInTheDocument()
})
