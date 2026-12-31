import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import CategoriesPage from "@/app/(app)/categories/page"
import { EntranceTimeline } from "@/components/animated/entrance"
import { tokens } from "@/lib/design-tokens"
import { api } from "@/lib/api"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { forgetOrigin, rememberOrigin, takeOrigin } from "@/lib/shared-origin"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"
import { getCachedCategories, resetCategoriesCache } from "@/hooks/use-categories"
import type { Category } from "@/types/category"

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }))
// The sheet's progress stays where each run starts, so its opening pose can be read off the panel;
// a close lands at once.
vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>()
  return {
    ...actual,
    animate: (...args: Parameters<typeof actual.animate>) => {
      const [value, to] = args as unknown as [import("framer-motion").MotionValue<number>, number]
      if (typeof to !== "number" || typeof value?.set !== "function") return actual.animate(...args)
      if (to === 0) value.set(0)
      const done = to === 0 ? Promise.resolve() : new Promise<void>(() => undefined)
      return { stop: () => undefined, then: (onDone: () => void) => done.then(onDone) }
    },
  }
})
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  parseApiResponse: (response: unknown) => response,
}))

const category: Category = { id: "work", name: "Work", description: "Projects", color: "#0EA5E9", icon: "Briefcase" }

function recordStaleCard() {
  const element = document.createElement("div")
  element.getBoundingClientRect = () => new DOMRect(24, 160, 320, 90)
  rememberOrigin(element)
}

beforeEach(() => {
  useToastStore.getState().clear()
  forgetOrigin()
  vi.mocked(api.get).mockResolvedValue({ data: [category] })
  useAuthStore.setState({
    user: { userId: "owner", email: "owner@example.com", firstName: "Owner", lastName: "User" },
    accessToken: "test-access-token",
    accessTokenExpiresAt: "2099-01-01T00:00:00.000Z",
    refreshTokenExpiresAt: "2099-01-01T00:00:00.000Z",
    roles: ["User"], emailVerified: true, isAuthenticated: true, hasHydrated: true, hasRestoredSession: true,
  })
  // Restoring the owner after a viewer switch can start a prefetch. Discard that
  // setup read before each test installs its own list and task counts.
  resetCategoriesCache()
  vi.clearAllMocks()
  vi.mocked(api.post).mockResolvedValue({ data: {} })
  vi.mocked(api.put).mockResolvedValue({ data: {} })
  vi.mocked(api.delete).mockResolvedValue({ data: {} })
})

afterEach(() => useToastStore.getState().clear())

describe("Category motion parity", () => {
  it("uses the category list already fetched for New Task", async () => {
    await getCachedCategories()
    render(<CategoriesPage />)
    expect(await screen.findByText("Work")).toBeInTheDocument()
    expect(vi.mocked(api.get).mock.calls.filter(([url]) => url.endsWith("/api/v1/categories"))).toHaveLength(1)
  })

  it("starts the new viewer's grid with their own categories and counts", async () => {
    let finishCounts!: (response: { data: unknown[] }) => void
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (useAuthStore.getState().user?.userId === "owner") {
        if (url.endsWith("/category-counts")) return new Promise(resolve => { finishCounts = resolve })
        return { data: [category] }
      }
      return url.endsWith("/category-counts")
        ? { data: [{ categoryId: "home", openCount: 2 }] }
        : { data: [{ id: "home", name: "Home" }] }
    })
    render(<CategoriesPage />)
    await waitFor(() => expect(finishCounts).toBeTypeOf("function"))
    act(() => useAuthStore.setState({ user: { ...useAuthStore.getState().user!, userId: "second" } }))
    expect(await screen.findByText("Home")).toBeInTheDocument()
    await act(async () => finishCounts({ data: [{ categoryId: "home", openCount: 9 }] }))
    expect(screen.getByRole("img", { name: "2 open tasks" })).toBeInTheDocument()
    expect(screen.queryByText("Work")).toBeNull()
    await expect(getCachedCategories()).resolves.toEqual([{ id: "home", name: "Home" }])
  })

  it("joins the page timeline with the card entrance when the grid loads", async () => {
    render(<EntranceTimeline><CategoriesPage /></EntranceTimeline>)
    const name = await screen.findByText("Work")
    const card = name.closest("[data-category-card]")!.parentElement as HTMLElement
    expect(card).toHaveClass("enter")
    expect(card.style.getPropertyValue("--enter-duration")).toBe(`${tokens.motion.entrance.card.duration}ms`)
    expect(card.style.getPropertyValue("--enter-delay")).toMatch(/^\d+(\.\d+)?ms$/)
  })

  it("starts the first grid with explicit motion opacity outside a timeline", async () => {
    render(<CategoriesPage />)
    const name = await screen.findByText("Work")
    const card = name.closest("[data-category-card]")!.parentElement as HTMLElement
    expect(card.style.opacity).not.toBe("")
    expect(Number(card.style.opacity)).toBeLessThan(1)
  })

  it.each(["button", "shortcut", "empty state"])("opens New Category with the task's centred motion from the %s", async (path) => {
    if (path === "empty state") vi.mocked(api.get).mockResolvedValue({ data: [] })
    render(<CategoriesPage />)
    await screen.findByText(path === "empty state" ? "No categories yet" : "Work")
    recordStaleCard()
    if (path === "shortcut") {
      fireEvent.keyDown(window, { key: "с", code: "KeyC" })
    } else {
      await userEvent.click(screen.getByRole("button", { name: path === "empty state" ? "Create a category" : "New category" }))
    }
    const dialog = await screen.findByRole("dialog", { name: "New category" }, { timeout: 10000 })
    expect(dialog.style.animation).toBe("none")
    // No usable origin (the button has no box here, the stale card is not this opening's): it
    // rises from just below at 95% instead of growing out of anything.
    await waitFor(() => expect(dialog.style.transform).toContain("translateY(20px) scaleX(0.95) scaleY(0.95)"))
    expect(takeOrigin()).toBeNull()
  })

  it("does not render unchanged sibling cards when opening or closing the editor", async () => {
    const readIcon = vi.fn(() => "Home")
    const sibling = { ...category, id: "home", name: "Home", get icon() { return readIcon() } }
    vi.mocked(api.get).mockImplementation(async url => {
      if (url.endsWith("/categories")) return { data: [category, sibling] }
      if (url.endsWith("/category-counts")) return { data: [] }
      return { data: { items: [], totalCount: 0 } }
    })
    render(<CategoriesPage />)
    const trigger = await screen.findByRole("button", { name: "Edit category Work" })
    await waitFor(() => expect(trigger).toHaveAccessibleDescription("0 open tasks"))
    expect(readIcon).toHaveBeenCalled()
    readIcon.mockClear()
    await userEvent.click(trigger)
    await userEvent.click(await screen.findByRole("button", { name: "Done" }, { timeout: 10000 }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(readIcon).not.toHaveBeenCalled()
  })

  it("keeps typed category data while autosave updates the card, then seeds the next opening", async () => {
    render(<CategoriesPage />)
    await userEvent.click(await screen.findByRole("button", { name: "Edit category Work" }))
    const input = screen.getByRole("textbox", { name: /Name/ })
    await userEvent.clear(input)
    await userEvent.type(input, "Renamed work")
    await waitFor(() => expect(api.put).toHaveBeenCalled())
    expect(input).toHaveValue("Renamed work")
    await userEvent.click(screen.getByRole("button", { name: "Done" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await userEvent.click(screen.getByRole("button", { name: "Edit category Renamed work" }))
    expect(screen.getByRole("textbox", { name: /Name/ })).toHaveValue("Renamed work")
  })

  it("does not open New Category over another category modal via the C shortcut", async () => {
    render(<CategoriesPage />)
    await userEvent.click(await screen.findByRole("button", { name: "Edit category Work" }))
    act(() => screen.getByRole("button", { name: "Done" }).focus())
    fireEvent.keyDown(window, { key: "c", code: "KeyC" })
    expect(screen.queryByRole("dialog", { name: "New category" })).toBeNull()
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
  })
})

describe("Category notices", () => {
  it.each([{ ctrlKey: true }, { shiftKey: true }, { isComposing: true }])("ignores modified or composing C: %o", async (properties) => {
    render(<CategoriesPage />)
    await screen.findByText("Work")
    fireEvent.keyDown(document.body, { key: "с", code: "KeyC", ...properties })
    expect(screen.queryByRole("dialog", { name: "New category" })).toBeNull()
  })

  it("leaves C in a field and behind an unrelated overlay alone", async () => {
    render(<CategoriesPage />)
    await screen.findByText("Work")
    const input = document.body.appendChild(document.createElement("input"))
    fireEvent.keyDown(input, { key: "c", code: "KeyC" })
    const overlay = document.body.appendChild(document.createElement("div"))
    overlay.setAttribute("role", "dialog")
    fireEvent.keyDown(document.body, { key: "c", code: "KeyC" })
    expect(screen.queryByRole("dialog", { name: "New category" })).toBeNull()
    input.remove()
    overlay.remove()
  })
  it("reports a failed load with a concise error heading", async () => {
    vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"))
    render(<CategoriesPage />)
    await waitFor(() => expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ type: "error", title: "Couldn't load categories" }),
    ]))
    expect(screen.queryByText("No categories yet")).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByText("Work")).toBeInTheDocument()
  })

  it("keeps a confirmed creation available to New Task when the next list read fails", async () => {
    const saved = { id: "personal", name: "Personal", displayOrder: 0 }
    vi.mocked(api.post).mockResolvedValueOnce({ data: saved })
    render(<CategoriesPage />)
    await screen.findByText("Work")
    vi.mocked(api.get).mockRejectedValue(new Error("offline"))
    await userEvent.click(screen.getByRole("button", { name: "New category" }))
    await userEvent.type(screen.getByRole("textbox", { name: /Name/ }), saved.name)
    await userEvent.click(screen.getByRole("button", { name: "Create category" }))
    await waitFor(() => expect(useToastStore.getState().toasts[0]?.title).toBe("Category created"))
    await expect(getCachedCategories()).resolves.toEqual([category, saved])
    expect(await screen.findByText("Personal")).toBeInTheDocument()
    expect(vi.mocked(api.get).mock.calls.filter(([url]) => url.endsWith("/api/v1/categories"))).toHaveLength(1)
  })

  it("announces creation calmly after the category has been saved", async () => {
    render(<CategoriesPage />)
    await userEvent.click(await screen.findByRole("button", { name: "New category" }))
    await userEvent.type(screen.getByRole("textbox", { name: /Name/ }), "Personal")
    await userEvent.click(screen.getByRole("button", { name: "Create category" }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/categories/api/v1/categories", expect.objectContaining({ name: "Personal" })))
    await waitFor(() => expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ type: "success", title: "Category created" }),
    ]))
  })
})

describe("Category deletion", () => {
  async function askFromCard(user: ReturnType<typeof userEvent.setup>) {
    // Both responsive card actions are present in jsdom.
    const [remove] = await screen.findAllByRole("button", { name: "Delete category Work" })
    await user.click(remove)
    return screen.findByRole("dialog", { name: "Delete Category?" })
  }

  it("explains what happens to tasks and leaves the category intact on cancel or refusal", async () => {
    const user = userEvent.setup()
    vi.mocked(api.delete).mockRejectedValueOnce(new Error("offline"))
    render(<CategoriesPage />)

    const prompt = await askFromCard(user)
    expect(prompt).toHaveAccessibleDescription(/"Work".*tasks.*uncategorized/i)
    await user.click(within(prompt).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(prompt).not.toBeInTheDocument())
    expect(api.delete).not.toHaveBeenCalled()

    const confirmation = await askFromCard(user)
    await user.click(within(confirmation).getByRole("button", { name: "Delete Category" }))
    await waitFor(() => expect(useToastStore.getState().toasts).toContainEqual(
      expect.objectContaining({ type: "error", title: "Couldn't delete category" }),
    ))
    expect(api.delete).toHaveBeenCalledExactlyOnceWith("/categories/api/v1/categories/work")
    await user.click(await screen.findByRole("button", { name: "Edit category Work" }))
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("Projects")
  })

  it.each(["success", "failure"])("keeps a second confirmation open after a late deletion %s", async outcome => {
    const user = userEvent.setup()
    const pending = Promise.withResolvers<{ data: null }>()
    vi.mocked(api.delete).mockReturnValueOnce(pending.promise)
    vi.mocked(api.get).mockImplementation(async url => url.endsWith("/categories")
      ? { data: [category, { ...category, id: "home", name: "Home" }] }
      : { data: [] })
    render(<CategoriesPage />)
    const first = await askFromCard(user)
    await user.click(within(first).getByRole("button", { name: "Delete Category" }))
    await waitFor(() => expect(first).not.toBeInTheDocument())
    const [remove] = await screen.findAllByRole("button", { name: "Delete category Home" })
    await user.click(remove)
    const second = await screen.findByRole("dialog", { name: "Delete Category?" })
    await act(async () => {
      if (outcome === "success") pending.resolve({ data: null })
      else pending.reject(new Error("offline"))
    })
    expect(second).toBeInTheDocument()
    expect(second).toHaveAccessibleDescription(/"Home"/)
    await user.click(within(second).getByRole("button", { name: "Cancel" }))
    expect(api.delete).toHaveBeenCalledExactlyOnceWith("/categories/api/v1/categories/work")
  })

  it("sends a single delete for repeated confirmations and allows retry after a refusal", async () => {
    const user = userEvent.setup()
    const pending = Promise.withResolvers<{ data: null }>()
    vi.mocked(api.delete).mockReturnValueOnce(pending.promise)
    render(<CategoriesPage />)
    const confirm = async () => {
      const prompt = await askFromCard(user)
      await user.click(within(prompt).getByRole("button", { name: "Delete Category" }))
      await waitFor(() => expect(prompt).not.toBeInTheDocument())
    }
    await confirm()
    await confirm()
    expect(api.delete).toHaveBeenCalledTimes(1)
    await act(async () => pending.reject(new Error("offline")))
    await confirm()
    expect(api.delete).toHaveBeenCalledTimes(2)
    expect(await screen.findByText("No categories yet")).toBeInTheDocument()
  })

  it.each(["success", "failure", "late rejection"])("handles queued edits after delete %s", async outcome => {
    const user = userEvent.setup()
    const first = Promise.withResolvers<{ data: Category }>()
    vi.mocked(api.put).mockReturnValueOnce(first.promise)
    if (outcome === "failure") vi.mocked(api.delete).mockRejectedValueOnce(new Error("offline"))
    render(<CategoriesPage />)
    for (const name of ["Draft", "Latest"]) {
      await user.click(await screen.findByRole("button", { name: "Edit category Work" }))
      fireEvent.change(screen.getByRole("textbox", { name: /Name/ }), { target: { value: name } })
      await user.click(screen.getByRole("button", { name: "Done" }))
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    }
    expect(api.put).toHaveBeenCalledTimes(1)
    const prompt = await askFromCard(user)
    await user.click(within(prompt).getByRole("button", { name: "Delete Category" }))
    await waitFor(() => expect(prompt).not.toBeInTheDocument())
    await act(async () => {
      if (outcome === "late rejection") first.reject(new Error("not found"))
      else first.resolve({ data: { ...category, name: "Draft" } })
    })
    if (outcome !== "failure") {
      expect(api.put).toHaveBeenCalledTimes(1)
      expect(await getCachedCategories()).toEqual([])
      expect(useToastStore.getState().toasts.map(t => t.title)).toEqual(["Category deleted"])
    } else {
      expect(api.put).toHaveBeenCalledTimes(2)
      expect(await screen.findByRole("button", { name: "Edit category Latest" })).toBeVisible()
    }
  })

  it("closes an editor opened from the card while its deletion was pending", async () => {
    const user = userEvent.setup()
    const pending = Promise.withResolvers<{ data: null }>()
    vi.mocked(api.delete).mockReturnValueOnce(pending.promise)
    render(<CategoriesPage />)
    const first = await askFromCard(user)
    await user.click(within(first).getByRole("button", { name: "Delete Category" }))
    await waitFor(() => expect(first).not.toBeInTheDocument())
    await user.click(screen.getByRole("button", { name: "Edit category Work" }))
    await screen.findByRole("button", { name: "Done" })
    await act(async () => pending.resolve({ data: null }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(await screen.findByText("No categories yet")).toBeInTheDocument()
  })

  it("closes the editor after confirmed deletion and keeps the other category", async () => {
    const user = userEvent.setup()
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url.endsWith("/categories")) return { data: [category, { ...category, id: "home", name: "Home" }] }
      if (url.endsWith("/category-counts")) return { data: [{ categoryId: "home", openCount: 1 }] }
      return { data: { items: [], totalCount: 0 } }
    })
    render(<CategoriesPage />)
    await user.click(await screen.findByRole("button", { name: "Edit category Work" }))
    await user.click(screen.getByRole("button", { name: "Delete" }))
    const prompt = await screen.findByRole("dialog", { name: "Delete Category?" })
    await user.click(within(prompt).getByRole("button", { name: "Delete Category" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(api.delete).toHaveBeenCalledExactlyOnceWith("/categories/api/v1/categories/work")
    await waitFor(() => expect(screen.queryByRole("button", { name: "Edit category Work" })).toBeNull())
    expect(screen.getByRole("button", { name: "Edit category Home" })).toHaveAccessibleDescription("1 open task")
  })

  it("does not announce a previous viewer's pending deletion in the next workspace", async () => {
    const user = userEvent.setup()
    const pending = Promise.withResolvers<{ data: null }>()
    vi.mocked(api.delete).mockReturnValueOnce(pending.promise)
    render(<CategoriesPage />)
    const prompt = await askFromCard(user)
    await user.click(within(prompt).getByRole("button", { name: "Delete Category" }))
    expect(api.delete).toHaveBeenCalledTimes(1)

    vi.mocked(api.get).mockImplementation(async (url) =>
      url.endsWith("/category-counts") ? { data: [] } : { data: [{ id: "home", name: "Home" }] })
    act(() => useAuthStore.setState({ user: { ...useAuthStore.getState().user!, userId: "second" } }))
    await screen.findByRole("button", { name: "Edit category Home" })
    await act(async () => pending.resolve({ data: null }))
    expect(screen.getByRole("button", { name: "Edit category Home" })).toBeInTheDocument()
    expect(useToastStore.getState().toasts).toHaveLength(0)
    expect(router.refresh).not.toHaveBeenCalled()
  })
})

describe("Category writes after navigation", () => {
  it.each([
    ["rename", "same session"], ["rename", "new login"],
    ["delete", "same session"], ["delete", "new login"],
  ])("applies a late %s only to the original session (%s)", async (operation, session) => {
    const user = userEvent.setup()
    const pending = Promise.withResolvers<{ data: Category | null }>()
    const { unmount } = render(<CategoriesPage />)
    const renamed = { ...category, name: "Studio" }
    if (operation === "rename") {
      vi.mocked(api.put).mockReturnValueOnce(pending.promise)
      await user.click(await screen.findByRole("button", { name: "Edit category Work" }))
      fireEvent.change(screen.getByRole("textbox", { name: /Name/ }), { target: { value: renamed.name } })
      await user.click(screen.getByRole("button", { name: "Done" }))
      await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    } else {
      vi.mocked(api.delete).mockReturnValueOnce(pending.promise)
      const [remove] = await screen.findAllByRole("button", { name: "Delete category Work" })
      await user.click(remove)
      const prompt = await screen.findByRole("dialog", { name: "Delete Category?" })
      await user.click(within(prompt).getByRole("button", { name: "Delete Category" }))
      expect(api.delete).toHaveBeenCalledTimes(1)
    }
    unmount()
    await expect(getCachedCategories()).resolves.toEqual([category])
    const signedInAgain = session === "new login"
    if (signedInAgain) {
      advanceSessionEpoch()
      useAuthStore.setState({ accessToken: "new-session" })
      await expect(getCachedCategories()).resolves.toEqual([category])
    }
    await act(async () => pending.resolve({ data: operation === "rename" ? renamed : null }))
    const updated = operation === "rename" ? [renamed] : []
    await expect(getCachedCategories()).resolves.toEqual(signedInAgain ? [category] : updated)
    expect(useToastStore.getState().toasts).toHaveLength(0)
    expect(router.refresh).not.toHaveBeenCalled()
    expect(vi.mocked(api.get).mock.calls.filter(([url]) => url.endsWith("/api/v1/categories"))).toHaveLength(signedInAgain ? 2 : 1)
  })
})

describe("Category task counts", () => {
  const serve = (counts: unknown) =>
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (url.endsWith("/category-counts")) {
        if (counts instanceof Error) throw counts
        return { data: counts }
      }
      return { data: [category, { ...category, id: "home", name: "Home", description: null }] }
    })

  it.each([4, 0])("keeps the editor's count of %i when optional counts arrive late", async totalCount => {
    const counts = Promise.withResolvers<{ data: { categoryId: string; openCount: number }[] }>()
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (url.endsWith("/category-counts")) return counts.promise
      if (url.endsWith("/categories")) return { data: [category, { ...category, id: "home", name: "Home" }] }
      return { data: { items: [], totalCount } }
    })
    render(<CategoriesPage />)
    const edit = await screen.findByRole("button", { name: "Edit category Work" })
    const home = screen.getByRole("button", { name: "Edit category Home" })
    expect(edit).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByRole("img", { name: /open task/ })).toBeNull()
    await userEvent.click(edit)
    const dialog = await screen.findByRole("dialog")
    expect(await within(dialog).findByText(new RegExp(`^${totalCount} open`))).toBeInTheDocument()
    expect(home).not.toHaveAttribute("aria-describedby")
    await act(async () => counts.resolve({ data: [{ categoryId: "work", openCount: 2 }] }))
    expect(dialog).toBeInTheDocument()
    expect(edit).toHaveAccessibleDescription(`${totalCount} open tasks`)
    expect(home).toHaveAccessibleDescription("0 open tasks")
  })

  it("offers the first category before the count request finishes", async () => {
    vi.mocked(api.get).mockImplementation(async (url: string) =>
      url.endsWith("/category-counts") ? new Promise(() => {}) : { data: [] })
    render(<CategoriesPage />)
    expect(await screen.findByText("No categories yet")).toBeInTheDocument()
  })

  it("draws each card with its open-task count, and a category with none as having none", async () => {
    serve([{ categoryId: "work", openCount: 3 }])
    render(<CategoriesPage />)
    expect(await screen.findByRole("img", { name: "3 open tasks" })).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "0 open tasks" })).toBeInTheDocument()
  })

  it("leaves the counts off when they cannot be read, and still lists the categories", async () => {
    serve(new Error("old server"))
    render(<CategoriesPage />)
    expect(await screen.findByRole("button", { name: "Edit category Work" })).toBeInTheDocument()
    expect(screen.queryByRole("img", { name: /open task/ })).toBeNull()
  })
})
