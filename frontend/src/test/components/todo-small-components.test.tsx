import { useState } from "react"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { CategoryFilterModal } from "@/components/todos/category-filter-modal"
import { TodoSkeleton } from "@/components/todos/todo-skeleton"
import type { Category } from "@/types/category"

const category = (id: string, overrides: Partial<Category> = {}): Category => ({
  id,
  name: `Category ${id}`,
  color: "#007BFF",
  icon: "Folder",
  ...overrides,
})

describe("small todo components", () => {
  it("renders a stable todo skeleton", () => {
    const { container } = render(<TodoSkeleton />)

    expect(container.firstElementChild).toHaveClass("animate-pulse")
  })

  it("renders category filter modal, toggles, resets, and closes by Escape", async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onChange = vi.fn()
    const categories = [
      category("cat-1", { name: "Work" }),
      category("cat-2", { name: "Home", icon: "MissingIcon" }),
    ]

    function Filter() {
      const [selected, setSelected] = useState(["cat-1"])
      return (
        <CategoryFilterModal
          isOpen
          onClose={onClose}
          categories={categories}
          selected={selected}
          onChange={ids => {
            onChange(ids)
            setSelected(ids)
          }}
        />
      )
    }

    render(<Filter />)

    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    expect(screen.getByText("Work")).toBeInTheDocument()
    expect(screen.getByText("Home")).toBeInTheDocument()
    expect(screen.getByText("1 Selected")).toBeInTheDocument()

    await user.click(screen.getByText("Work"))
    expect(onChange).toHaveBeenNthCalledWith(1, [])
    expect(screen.queryByRole("button", { name: "Reset All" })).toBeNull()

    await user.click(screen.getByText("Work"))
    expect(onChange).toHaveBeenNthCalledWith(2, ["cat-1"])
    await user.click(screen.getByText("Home"))
    expect(onChange).toHaveBeenNthCalledWith(3, ["cat-1", "cat-2"])
    expect(onChange).toHaveBeenCalledTimes(3)
    expect(screen.getByText("2 Selected")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Reset All" }))
    expect(onChange).toHaveBeenCalledTimes(4)
    expect(onChange).toHaveBeenLastCalledWith([])
    expect(screen.queryByText(/\d+ Selected/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Reset All" })).toBeNull()

    await user.keyboard("{Escape}")
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("renders category empty state and show-all action", async () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <CategoryFilterModal
        isOpen
        onClose={vi.fn()}
        categories={[]}
        selected={[]}
        onChange={onChange}
      />,
    )

    await waitFor(() => expect(screen.getByText("No categories found")).toBeInTheDocument())

    rerender(
      <CategoryFilterModal
        isOpen
        onClose={vi.fn()}
        categories={[category("cat-1", { name: "Work" })]}
        selected={[]}
        onChange={onChange}
      />,
    )

    await userEvent.click(await screen.findByText("Show All Tasks"))
    expect(onChange).toHaveBeenCalledWith([])
  })
})
