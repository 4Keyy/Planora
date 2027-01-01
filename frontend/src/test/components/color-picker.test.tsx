import { fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { expect, it, vi } from "vitest"
import { ColorPicker } from "@/components/todos/edit-todo-modal/color-picker"

it("accepts a pasted six-digit colour with its hash and updates the named hue slider", () => {
  const change = vi.fn()
  function Picker() {
    const [value, setValue] = useState("#ff0000")
    return <ColorPicker value={value} onChange={next => { setValue(next); change(next) }} />
  }
  render(<Picker />)
  const field = screen.getByRole("textbox", { name: "Hex colour" })
  fireEvent.paste(field, { clipboardData: { getData: () => " #00ff00 " } })
  expect(field).toHaveValue("00ff00")
  expect(change).toHaveBeenCalledExactlyOnceWith("#00ff00")
  const hue = screen.getByRole("slider", { name: "Hue" })
  expect(hue).toHaveValue("120")
  fireEvent.change(hue, { target: { value: "240" } })
  expect(change).toHaveBeenLastCalledWith("#0000ff")
  expect(field).toHaveValue("0000ff")

  // Mobile keyboards and autofill can replace the whole value without a paste event.
  expect(field).not.toHaveAttribute("maxlength")
  fireEvent.change(field, { target: { value: "#00ff00" } })
  expect(field).toHaveValue("00ff00")
  expect(hue).toHaveValue("120")
  expect(change).toHaveBeenLastCalledWith("#00ff00")
  fireEvent.change(field, { target: { value: "000ff00" } })
  expect(field).toHaveValue("00ff00")
  expect(change).toHaveBeenCalledTimes(3)
})
