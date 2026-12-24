import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CreateTodoPanel } from "@/components/todos/create-todo-panel"
import { api } from "@/lib/api"
import type { Category } from "@/types/category"

vi.mock("@/hooks/use-categories", () => ({ ensureCategories: vi.fn() }))
vi.mock("@/hooks/use-friend-affinity", () => ({ useFriendAffinity: () => new Map() }))

vi.mock("@/hooks/use-friends", () => ({
  useFriendList: () => ({ friendStatus: "ready", retryFriends: vi.fn(), friends: [
    { id: "friend-1", email: "ada@example.com", firstName: "Ada", lastName: "Lovelace", friendsSince: "2026-05-01T00:00:00.000Z" },
  ] }),
}))

const categories: Category[] = [{ id: "cat-1", name: "Work", color: "#2563eb", icon: "Briefcase" }]

/** A plate as a browser lays it out at 1440px: the second of four, 251px wide. */
const PLATE = { left: 459, width: 251, top: 416, height: 66 }

beforeEach(() => {
  vi.spyOn(api, "get").mockRejectedValue(new Error("Unexpected background read"))
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(1440)
  vi.spyOn(window, "innerHeight", "get").mockReturnValue(900)
  // jsdom has no layout. Every element answers with the plate's box, which is all the
  // portal popover reads: the rect of the plate wrapper it is anchored to.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    left: PLATE.left,
    right: PLATE.left + PLATE.width,
    top: PLATE.top,
    bottom: PLATE.top + PLATE.height,
    width: PLATE.width,
    height: PLATE.height,
    x: PLATE.left,
    y: PLATE.top,
    toJSON: () => ({}),
  } as DOMRect)
})

afterEach(() => {
  const reads = vi.mocked(api.get).mock.calls.map(([url]) => url)
  vi.restoreAllMocks()
  expect(reads).toEqual([])
})

describe("CreateTodoPanel pickers", () => {
  it.each(["success", "failure"])("locks the submitted draft through %s and reopening", async outcome => {
    const user = userEvent.setup()
    let finish!: () => void
    const onSubmit = vi.fn(() => new Promise<void>((resolve, reject) => {
      finish = () => outcome === "success" ? resolve() : reject(new Error("offline"))
    }))
    const props = { categories, onSubmit, onToggle: vi.fn(), onCreateCategory: vi.fn(), onDeleteCategory: vi.fn() }
    const view = render(<CreateTodoPanel {...props} isOpen />)
    const button = (name: string) => screen.getByRole("button", { name })
    const title = screen.getByPlaceholderText("What needs to be done?")
    const details = screen.getByPlaceholderText("Add details — optional.")
    await user.type(title, "A")
    await user.click(button("Due date"))
    await user.click(await screen.findByRole("button", { name: "Today" }))
    await user.click(button("Private task"))
    await user.click(await screen.findByRole("button", { name: "Share with Ada Lovelace" }))
    await user.click(button("Create task"))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      title: "A", description: null, dueDate: expect.any(String), isPublic: true,
    }))

    expect(title).toHaveAttribute("readonly")
    expect(details).toHaveAttribute("readonly")
    await user.type(title, "{Control>}a{/Control}B")
    await user.type(details, "B details")
    expect(title).toHaveValue("A")
    expect(details).toHaveValue("")
    for (const label of ["Priority", "Due date", "Clear due date", "Category", "Shared with all friends"]) {
      expect(button(label)).toBeDisabled()
      await user.click(button(label))
    }
    expect(button("Due date")).toHaveAttribute("aria-expanded", "false")
    expect(button("Shared with all friends")).toHaveAttribute("aria-expanded", "false")
    const request = { nonce: 1, title: "Another task" }
    view.rerender(<CreateTodoPanel {...props} isOpen titleRequest={request} />)
    expect(title).toHaveValue("A")
    await act(async () => finish())
    view.rerender(<CreateTodoPanel {...props} isOpen={false} titleRequest={request} />)
    view.rerender(<CreateTodoPanel {...props} isOpen titleRequest={request} />)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(title).toBeEnabled()
    expect(details).toBeEnabled()
    expect(title).not.toHaveAttribute("readonly")
    expect(details).not.toHaveAttribute("readonly")
    expect(button("Due date")).toBeEnabled()
    if (outcome === "success") {
      expect(title).toHaveValue("")
      expect(button("Due date")).toHaveTextContent("No date")
      expect(button("Private task")).toBeEnabled()
    } else {
      expect(screen.getByRole("alert")).toHaveTextContent("Failed to create task")
      expect(title).toHaveValue("A")
      expect(button("Clear due date")).toBeEnabled()
      expect(button("Shared with all friends")).toBeEnabled()
    }
    await user.type(details, "B details")
    expect(details).toHaveValue("B details")
  })

  it.each([
    ["Priority", "Priority"],
    ["Due date", "Due date"],
    ["Category", "Category"],
    ["Share", "Private task"],
  ])("opens the %s picker centred under its plate", async (_, plateName) => {
    render(
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={categories}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: plateName }))

    const surface = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("body > .dropdown-surface")
      expect(el).not.toBeNull()
      return el as HTMLElement
    })
    const left = parseFloat(surface.style.left)
    const width = parseFloat(surface.style.width)
    // The popover's centre is the plate's centre: it used to hang off the plate's left
    // edge (or, for Share, its right edge) and sit visibly off to one side.
    expect(left + width / 2).toBeCloseTo(PLATE.left + PLATE.width / 2, 5)
    expect(surface.style.transformOrigin).toBe("top center")
  })
})
