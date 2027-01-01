import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef, useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { CategoryPopover } from "@/components/todos/edit-todo-modal/popovers/category"
import { api } from "@/lib/api"
import type { Category } from "@/types/category"

vi.mock("@/lib/api", () => ({
  api: { post: vi.fn(), get: vi.fn(), interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } } },
  parseApiResponse: (response: { data?: unknown }) => response.data,
}))

const categories: Category[] = [
  { id: "c-work", name: "Work", color: "#f59e0b", icon: "Briefcase" },
  { id: "c-travel", name: "Travel", color: "#10b981", icon: "Plane" },
  { id: "c-cafe", name: "Café visits", color: "#0ea5e9", icon: null },
  { id: "c-net", name: "Network", color: null, icon: null },
]

function Harness({
  value = null,
  onChange = vi.fn(),
  onCreateCategory = vi.fn().mockResolvedValue(undefined),
  onDeleteCategory,
  canEdit = true,
  list = categories,
  status = "ready",
}: {
  value?: string | null
  onChange?: (id: string | null) => void
  onCreateCategory?: (created: Category) => Promise<void>
  onDeleteCategory?: (id: string) => void
  canEdit?: boolean
  list?: Category[]
  status?: "loading" | "ready" | "error"
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(true)
  const [current, setCurrent] = useState<string | null>(value)
  return (
    <div ref={ref}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>Trigger</button>
      <CategoryPopover
        open={open}
        onClose={() => setOpen(false)}
        value={current}
        onChange={(id) => { setCurrent(id); onChange(id) }}
        categories={list}
        status={status}
        onRetry={vi.fn()}
        onCreateCategory={onCreateCategory}
        onDeleteCategory={onDeleteCategory}
        containerRef={ref}
        canEdit={canEdit}
      />
    </div>
  )
}

const tileNames = () => Array.from(document.querySelectorAll("[data-category-tile]")).map((tile) => tile.textContent)

async function startPendingCategory() {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const reload = vi.fn().mockResolvedValue(undefined)
  let finish!: (success: boolean) => void
  vi.mocked(api.post).mockImplementationOnce(() => new Promise((resolve, reject) => {
    finish = success => {
      if (success) resolve({ data: { data: { id: "zoo", name: "Zoo", icon: null, color: null } } })
      else reject(new Error("offline"))
    }
  }))
  const view = render(<Harness onChange={onChange} onCreateCategory={reload} />)
  await user.type(screen.getByRole("searchbox"), "Zoo{Enter}")
  await user.click(await screen.findByRole("button", { name: "Create" }))
  expect(finish).toBeDefined()
  return { user, onChange, reload, finish, view, trigger: screen.getByRole("button", { name: "Trigger" }) }
}

describe("CategoryPopover", () => {
  it("refreshes the list without selecting after unmount", async () => {
    const { view, onChange, reload, finish } = await startPendingCategory()
    view.unmount()
    await act(async () => finish(true))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it("does not close a later opening when the list refresh settles", async () => {
    const { user, onChange, reload, finish, trigger } = await startPendingCategory()
    let refreshed!: () => void
    reload.mockImplementationOnce(() => new Promise<void>(resolve => { refreshed = resolve }))
    await act(async () => finish(true))
    expect(onChange).toHaveBeenCalledWith("zoo")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    await user.click(trigger)
    await act(async () => refreshed())
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it.each([true, false])("keeps Work and the next opening after Back (POST success: %s)", async success => {
    const { user, onChange, reload, finish, trigger } = await startPendingCategory()
    await user.click(screen.getByRole("button", { name: "Back to categories" }))
    await user.clear(await screen.findByRole("searchbox"))
    await user.click(await screen.findByRole("button", { name: "Work" }))
    expect(onChange).toHaveBeenCalledWith("c-work")
    await user.click(trigger)
    await act(async () => finish(success))
    expect(reload).toHaveBeenCalledTimes(success ? 1 : 0)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("button", { name: "Work" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it.each([true, false])("isolates a fresh form after closing during POST (success: %s)", async success => {
    const { user, onChange, reload, finish, trigger } = await startPendingCategory()
    await user.keyboard("{Escape}")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    await user.click(trigger)
    await user.click(await screen.findByRole("button", { name: "Create new category" }))
    const name = await screen.findByRole("textbox", { name: "Category name" })
    await user.type(name, "Garden")
    await act(async () => finish(success))
    expect(reload).toHaveBeenCalledTimes(success ? 1 : 0)
    expect(onChange).not.toHaveBeenCalled()
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(name).toHaveValue("Garden")
    expect(screen.getByRole("button", { name: "Create" })).toBeEnabled()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("only calls the list empty after a successful read", async () => {
    const view = render(<Harness list={[]} status="loading" />)
    expect(screen.getByRole("status")).toHaveTextContent("Loading categories")
    expect(screen.queryByText("No categories yet")).toBeNull()
    view.rerender(<Harness list={[]} status="error" />)
    expect(screen.getByRole("status")).toHaveTextContent("Couldn’t load categories")
    view.rerender(<Harness list={[categories[0]]} status="error" />)
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible()
    await waitFor(() => expect(screen.getByRole("button", { name: "Work" })).toBeVisible())
    view.rerender(<Harness list={[]} status="ready" />)
    expect(screen.getByText("No categories yet")).toBeInTheDocument()
  })
  it("keeps the preview searchable without selecting, clearing or deleting", async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(<Harness value="c-work" canEdit={false} onChange={onChange} onDeleteCategory={vi.fn()} />)
    for (const name of ["Travel", "No category"]) {
      const tile = screen.getByRole("button", { name })
      expect(tile).toBeDisabled()
      await user.click(tile)
    }
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull()
    await user.type(screen.getByRole("searchbox"), "Travel{Enter}")
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Trigger" })).toHaveAttribute("aria-expanded", "true")
  })

  it("shows every category as a tile, the chosen one pressed, and No category last", () => {
    render(<Harness value="c-travel" />)
    expect(tileNames()).toEqual(["Work", "Travel", "Café visits", "Network", "No category"])
    expect(screen.getByRole("button", { name: "Travel" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Work" })).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("searchbox", { name: "Find a category" })).toHaveAttribute("placeholder", "Find in 4")
  })

  it("picks a tile, or No category, and closes", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness value="c-work" onChange={onChange} />)
    await user.click(screen.getByRole("button", { name: "No category" }))
    expect(onChange).toHaveBeenCalledWith(null)
    const trigger = screen.getByRole("button", { name: "Trigger" })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveFocus()
  })

  it("returns keyboard focus to the trigger after a selection so Tab continues from it", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<><Harness onChange={onChange} /><button>Next field</button></>)
    const trigger = screen.getByRole("button", { name: "Trigger" })
    trigger.focus()
    await user.keyboard("{ArrowDown}{ArrowRight}")
    expect(screen.getByRole("button", { name: "Travel" })).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(onChange).toHaveBeenCalledWith("c-travel")
    expect(trigger).toHaveFocus()
    await waitFor(() => expect(screen.queryByRole("group", { name: "Categories" })).toBeNull())
    await user.tab()
    expect(screen.getByRole("button", { name: "Next field" })).toHaveFocus()
  })

  it("finds by any part of a name, starts first, ignoring case and accents", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const search = screen.getByRole("searchbox", { name: "Find a category" })
    await user.type(search, "CAFE")
    // A tile leaving a search fades out where it stands before it goes.
    await waitFor(() => expect(tileNames()).toEqual(["Café visits"]))
    // No category is a choice, not a name: it stays out of a search.
    await user.clear(search)
    await user.type(search, "w")
    // "Work" starts with it; "Network" only holds it.
    await waitFor(() => expect(tileNames()).toEqual(["Work", "Network"]))
    expect(document.querySelector("mark")?.textContent).toBe("W")
  })

  it("takes the best match on Enter", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await user.type(screen.getByRole("searchbox", { name: "Find a category" }), "tra{Enter}")
    expect(onChange).toHaveBeenCalledWith("c-travel")
  })

  it("does nothing on Enter in an empty search", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await user.click(screen.getByRole("searchbox", { name: "Find a category" }))
    await user.keyboard("{Enter}")
    expect(onChange).not.toHaveBeenCalled()
  })

  it("offers to create a name it cannot find, with the name already in the form", async () => {
    const user = userEvent.setup()
    vi.mocked(api.post).mockResolvedValueOnce({ data: { data: { id: "c-new", name: "Groceries", color: "#262626", icon: null } } })
    const onChange = vi.fn()
    const created = vi.fn().mockResolvedValue(undefined)
    render(<Harness onChange={onChange} onCreateCategory={created} />)
    await user.type(screen.getByRole("searchbox", { name: "Find a category" }), "Groceries")
    expect(screen.getByText("No “Groceries” yet")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Create “Groceries”" }))
    expect(await screen.findByRole("textbox", { name: "Category name" })).toHaveValue("Groceries")
    await user.click(screen.getByRole("button", { name: "Create" }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("c-new"))
    expect(created).toHaveBeenCalledExactlyOnceWith({ id: "c-new", name: "Groceries", color: "#262626", icon: null })
    expect(api.post).toHaveBeenCalledWith("/categories/api/v1/categories", { name: "Groceries", color: "#262626", icon: null, displayOrder: 0 })
  })

  it("opens the prefilled form on Enter when nothing matches, and only says so to a viewer", async () => {
    const user = userEvent.setup()
    const { unmount } = render(<Harness />)
    await user.type(screen.getByRole("searchbox", { name: "Find a category" }), "Zoo{Enter}")
    expect(await screen.findByRole("textbox", { name: "Category name" })).toHaveValue("Zoo")
    unmount()

    render(<Harness canEdit={false} />)
    await user.type(screen.getByRole("searchbox", { name: "Find a category" }), "Zoo{Enter}")
    expect(screen.queryByRole("button", { name: /Create/ })).toBeNull()
    expect(screen.getByText("Try another name.")).toBeInTheDocument()
  })

  it("clears a search on the first Escape and closes on the next", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const search = screen.getByRole("searchbox", { name: "Find a category" })
    await user.type(search, "tr")
    fireEvent.keyDown(search, { key: "Escape", isComposing: true })
    fireEvent.keyDown(search, { key: "Escape", keyCode: 229 })
    expect(search).toHaveValue("tr")
    expect(search).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(search).toHaveValue("")
    expect(search).toHaveFocus()
    expect(screen.getByRole("button", { name: "Trigger" })).toHaveAttribute("aria-expanded", "true")
    await user.keyboard("{Escape}")
    expect(screen.getByRole("button", { name: "Trigger" })).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("button", { name: "Trigger" })).toHaveFocus()
  })

  it("sends the first typed key to the search from the trigger, and keeps it from the page", () => {
    const pageKey = vi.fn()
    window.addEventListener("keydown", pageKey)
    render(<Harness />)
    screen.getByRole("button", { name: "Trigger" }).focus()
    act(() => { fireEvent.keyDown(screen.getByRole("button", { name: "Trigger" }), { key: "t" }) })
    expect(screen.getByRole("searchbox", { name: "Find a category" })).toHaveFocus()
    expect(pageKey).not.toHaveBeenCalled()
    window.removeEventListener("keydown", pageKey)
  })

  it("walks the grid on the arrows: across by one, down by a row, up from the top to the search", () => {
    render(<Harness />)
    const trigger = screen.getByRole("button", { name: "Trigger" })
    trigger.focus()
    const press = (key: string) => act(() => { fireEvent.keyDown(document.activeElement ?? document.body, { key }) })
    press("ArrowDown")
    expect(screen.getByRole("button", { name: "Work" })).toHaveFocus()
    press("ArrowRight")
    expect(screen.getByRole("button", { name: "Travel" })).toHaveFocus()
    press("ArrowDown")
    expect(screen.getByRole("button", { name: "Network" })).toHaveFocus()
    press("ArrowLeft")
    expect(screen.getByRole("button", { name: "Café visits" })).toHaveFocus()
    press("ArrowDown")
    expect(screen.getByRole("button", { name: "No category" })).toHaveFocus()
    press("ArrowDown")
    expect(screen.getByRole("button", { name: "No category" })).toHaveFocus()
    press("ArrowUp")
    press("ArrowUp")
    press("ArrowUp")
    expect(screen.getByRole("searchbox", { name: "Find a category" })).toHaveFocus()
    press("ArrowDown")
    expect(screen.getByRole("button", { name: "Work" })).toHaveFocus()
  })

  it("deletes from a tile's corner when the panel allows it", async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn()
    render(<Harness onDeleteCategory={onDelete} />)
    await user.click(screen.getByRole("button", { name: "Delete Travel" }))
    expect(onDelete).toHaveBeenCalledWith("c-travel")
  })

  it("says there is nothing yet when there are no categories, and hides the search", () => {
    render(<Harness list={[]} />)
    expect(screen.getByText("No categories yet")).toBeInTheDocument()
    expect(screen.queryByRole("searchbox", { name: "Find a category" })).toBeNull()
    expect(tileNames()).toEqual(["No category"])
  })
})
