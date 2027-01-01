import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CommandPalette } from "@/components/command-palette"
import { CreateTodoPanel } from "@/components/todos/create-todo-panel"
import { useAuthStore } from "@/store/auth"

vi.mock("next/navigation", () => ({ usePathname: () => "/tasks", useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/hooks/use-friends", () => ({
  useFriendList: () => ({ friendStatus: "ready", retryFriends: vi.fn(), friends: [] }),
}))
vi.mock("@/hooks/use-categories", () => ({
  ensureCategories: vi.fn(),
  peekCategories: () => [],
  useCategories: () => ({ categories: [], status: "ready", reload: vi.fn() }),
}))
vi.mock("@/lib/api", () => ({
  api: {
    get: async (_url: string, { params }: { params: { isCompleted: boolean } }) => ({
      data: { items: params.isCompleted ? [] : [{
        id: "t1", userId: "owner", title: "Book flights", isCompleted: false, tags: [],
        priority: "Medium", status: "Todo", createdAt: "2026-05-01T00:00:00.000Z",
      }] },
    }),
  },
}))

const initialSession = useAuthStore.getState()
afterEach(() => {
  cleanup()
  useAuthStore.setState(initialSession, true)
  window.localStorage.removeItem("planora:palette-recent:owner")
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("CreateTodoPanel shortcuts", () => {
  it("leaves Escape and submit shortcuts to an unrelated text field", () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const onToggle = vi.fn()
    render(<>
      <CreateTodoPanel isOpen categories={[]} onSubmit={onSubmit} onToggle={onToggle}
        onCreateCategory={vi.fn()} onDeleteCategory={vi.fn()} />
      <textarea aria-label="Separate editor" />
    </>)
    const title = screen.getByPlaceholderText("What needs to be done?")
    fireEvent.change(title, { target: { value: "Keep this draft" } })
    fireEvent.keyDown(title, { key: "Escape", keyCode: 229 })
    fireEvent.keyDown(title, { key: "Enter", ctrlKey: true, isComposing: true })
    fireEvent.keyDown(title, { key: "Enter", metaKey: true, keyCode: 229 })
    const editor = screen.getByRole("textbox", { name: "Separate editor" })
    editor.focus()
    fireEvent.keyDown(editor, { key: "Escape" })
    fireEvent.keyDown(editor, { key: "Enter", ctrlKey: true })
    expect(onToggle).not.toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()
    expect(editor).toHaveFocus()
    expect(title).toHaveValue("Keep this draft")
  })

  it("yields even before a dialog takes focus and ignores its closed exit", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const onToggle = vi.fn()
    render(<>
      <CreateTodoPanel isOpen categories={[]} onSubmit={onSubmit} onToggle={onToggle}
        onCreateCategory={vi.fn()} onDeleteCategory={vi.fn()} />
      <div role="dialog" aria-modal="true" />
    </>)
    const title = screen.getByPlaceholderText("What needs to be done?")
    fireEvent.change(title, { target: { value: "Draft" } })
    fireEvent.keyDown(window, { key: "a" })
    expect(title).not.toHaveFocus()
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true })
    fireEvent.keyDown(window, { key: "Escape" })
    expect(onSubmit).not.toHaveBeenCalled()
    expect(onToggle).not.toHaveBeenCalled()
    screen.getByRole("dialog").dataset.state = "closed"
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true })
    await waitFor(() => expect(title).toHaveValue(""))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it.each(["Control", "Meta"])("yields %s+Enter and both Escapes to search, then resumes", async modifier => {
    const user = userEvent.setup()
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    vi.stubGlobal("matchMedia", () => ({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(),
    }))
    useAuthStore.setState({
      isAuthenticated: true,
      user: { userId: "owner", firstName: "Test", lastName: "Owner", email: "owner@example.test" },
    })
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const onToggle = vi.fn()
    render(<>
      <CreateTodoPanel isOpen categories={[]} onSubmit={onSubmit} onToggle={onToggle}
        onCreateCategory={vi.fn()} onDeleteCategory={vi.fn()} />
      <CommandPalette />
    </>)
    const title = screen.getByPlaceholderText("What needs to be done?")
    fireEvent.change(title, { target: { value: "Pending draft" } })
    await user.keyboard("{Control>}k{/Control}")
    const search = await screen.findByRole("combobox")
    await user.type(search, "flights")
    await screen.findByRole("option", { name: /Book flights/ })
    const submit = `{${modifier}>}{Enter}{/${modifier}}`
    await user.keyboard(submit)
    expect(open).toHaveBeenCalledWith("/branch/t1", "_blank", "noopener,noreferrer")
    expect(open).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
    await user.keyboard("{Escape}")
    expect(search).toHaveValue("")
    expect(onToggle).not.toHaveBeenCalled()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(search).not.toBeInTheDocument())
    expect(onToggle).not.toHaveBeenCalled()
    expect(title).toHaveValue("Pending draft")
    await user.keyboard(submit)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: "Pending draft" }))
  })
})
