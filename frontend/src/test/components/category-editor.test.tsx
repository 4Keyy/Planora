import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import CategoriesPage from "@/app/(app)/categories/page"
import { getCachedCategories, resetCategoriesCache } from "@/hooks/use-categories"
import { api } from "@/lib/api"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/api", async (load) => ({
  ...(await load<typeof import("@/lib/api")>()),
  api: { get: vi.fn(), put: vi.fn() },
}))

const category = { id: "work", name: "Work", description: "Projects", color: "#0EA5E9", icon: "Briefcase" }

async function openEditor() {
  render(<CategoriesPage />)
  fireEvent.click(await screen.findByRole("button", { name: "Edit category Work" }))
  // The dialog loads on demand. Wait for its module before measuring the UI response.
  await act(async () => { await vi.dynamicImportSettled() })
  await screen.findByText("Nothing in this category yet")
  return screen.getByRole("textbox", { name: "Description" })
}

describe("category editor persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url.startsWith("/categories/")) return { data: [category] }
      if (url.endsWith("/category-counts")) return { data: [] }
      return { data: { items: [], totalCount: 0 } }
    })
    useAuthStore.setState({
      user: { userId: "owner", email: "owner@example.com", firstName: "O", lastName: "U" },
      isAuthenticated: true, hasHydrated: true, hasRestoredSession: true,
      isTokenValid: () => true,
    })
    resetCategoriesCache()
  })

  afterEach(() => {
    cleanup()
    resetCategoriesCache()
    useToastStore.getState().clear()
  })

  it("clears the description with an explicit empty string and caches the confirmed result", async () => {
    vi.mocked(api.put).mockResolvedValue({ data: { value: { ...category, description: "" } } })
    const field = await openEditor()
    fireEvent.change(field, { target: { value: "  " } })
    await screen.findByText("All changes saved", {}, { timeout: 3000 })
    expect(api.put).toHaveBeenCalledWith("/categories/api/v1/categories/work", expect.objectContaining({ description: "" }))
    expect((await getCachedCategories())[0].description).toBe("")
  })

  it.each([category, {}, { id: category.id }, { id: "other", description: "" }])("requires confirmation of a clear from %j", async (response) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      vi.mocked(api.put).mockResolvedValue({ data: { value: response } })
      const field = await openEditor()
      fireEvent.change(field, { target: { value: "" } })
      await screen.findByText("Couldn’t save. Edit to retry.", {}, { timeout: 3000 })
      expect((await getCachedCategories())[0].description).toBe("Projects")
      expect(field).toHaveValue("")
    } finally {
      vi.restoreAllMocks()
    }
  })

  it("does not send a queued draft after a session change with the same user ID", async () => {
    const first = Promise.withResolvers<{ data: typeof category }>()
    vi.mocked(api.put).mockImplementationOnce(() => first.promise)
    const field = await openEditor()
    fireEvent.change(field, { target: { value: "First" } })
    await waitFor(() => expect(api.put).toHaveBeenCalledOnce(), { timeout: 3000 })
    fireEvent.change(field, { target: { value: "Pending" } })
    fireEvent.keyDown(document, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    advanceSessionEpoch()
    await act(async () => { first.resolve({ data: { ...category, description: "First" } }) })
    expect(api.put).toHaveBeenCalledOnce()
    expect((await getCachedCategories())[0].description).toBe("Projects")
  })

  it("saves the final edit on Done without sending it to the next opening", async () => {
    const first = Promise.withResolvers<{ data: typeof category }>()
    vi.mocked(api.put).mockImplementationOnce(() => first.promise).mockResolvedValue({ data: { ...category, description: "Final" } })
    const field = await openEditor()
    fireEvent.change(field, { target: { value: "First" } })
    await waitFor(() => expect(api.put).toHaveBeenCalledOnce(), { timeout: 3000 })
    fireEvent.change(field, { target: { value: "Final" } })
    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    fireEvent.click(screen.getByRole("button", { name: "Edit category Work" }))
    await screen.findByText("Nothing in this category yet")
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("Final")
    await act(async () => { first.resolve({ data: { ...category, description: "First" } }) })
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
    expect(vi.mocked(api.put).mock.calls[1][1]).toMatchObject({ description: "Final" })
    expect((await getCachedCategories())[0].description).toBe("Final")
    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(api.put).toHaveBeenCalledTimes(2)
  })
})
