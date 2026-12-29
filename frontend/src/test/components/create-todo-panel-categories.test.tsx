import { useState } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { AxiosError, AxiosHeaders } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AuthGuard } from "@/components/auth-guard"
import { CreateTodoPanel } from "@/components/todos/create-todo-panel"
import { getCachedCategories, resetCategoriesCache, useCategories } from "@/hooks/use-categories"
import { api } from "@/lib/api"
import { useAuthStore } from "@/store/auth"

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }))
vi.mock("@/hooks/use-friend-affinity", () => ({ useFriendAffinity: () => new Map() }))
vi.mock("@/hooks/use-friends", () => ({
  useFriendList: () => ({ friendStatus: "ready", friends: [], retryFriends: vi.fn() }),
}))

function Panel() {
  const [open, setOpen] = useState(true)
  const { categories, status, onCategoryCreated } = useCategories(true)
  return (
    <CreateTodoPanel
      isOpen={open}
      onToggle={() => setOpen(value => !value)}
      categories={categories}
      categoryStatus={status}
      onCreateCategory={onCategoryCreated}
      onDeleteCategory={vi.fn()}
      onSubmit={vi.fn()}
    />
  )
}

function signIn(userId: string) {
  useAuthStore.setState({
    hasHydrated: true, isAuthenticated: true, hasRestoredSession: true, accessToken: "test",
    user: { userId, email: userId + "@example.test", firstName: "Test", lastName: "User" },
  })
}

const response = (name: string) => ({
  data: { items: [{ id: name, name }] },
  status: 200, statusText: "OK", headers: {}, config: { headers: new AxiosHeaders() },
})
const button = (name: string) => screen.getByRole("button", { name })
const title = () => screen.getByPlaceholderText("What needs to be done?")
const details = () => screen.getByPlaceholderText("Add details — optional.")

function openPending() {
  fireEvent.click(button("Category"))
  expect(button("Category")).toHaveAttribute("aria-expanded", "true")
  expect(screen.getByText("Loading categories…")).toBeInTheDocument()
  expect(screen.queryByText("No categories yet")).toBeNull()
}

describe("New task with the shared category read", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(api, "get").mockRejectedValue(new Error("Unexpected read"))
  })

  afterEach(() => {
    cleanup()
    useAuthStore.setState({ isAuthenticated: false, user: undefined, accessToken: undefined })
    resetCategoriesCache()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it("makes the first response selectable without another click on the trigger", async () => {
    const read = Promise.withResolvers<ReturnType<typeof response>>()
    vi.mocked(api.get).mockReturnValueOnce(read.promise)
    signIn("one")
    render(<AuthGuard><Panel /></AuthGuard>)
    openPending()
    await act(async () => read.resolve(response("Weekend")))
    fireEvent.click(button("Weekend"))
    expect(button("Category")).toHaveAttribute("aria-expanded", "false")
    expect(button("Clear category")).toBeEnabled()
    expect(api.get).toHaveBeenCalledOnce()
  })

  it("fills the open picker after Retry-After across panel reopening without losing the draft", async () => {
    const first = Promise.withResolvers<never>()
    vi.mocked(api.get).mockReturnValueOnce(first.promise).mockResolvedValueOnce(response("Studio"))
    signIn("one")
    render(<AuthGuard><Panel /></AuthGuard>)
    fireEvent.change(title(), { target: { value: "Prepare" } })
    fireEvent.change(details(), { target: { value: "Keep these notes" } })
    openPending()
    await act(async () => {
      first.reject(new AxiosError("Limited", "ERR_BAD_REQUEST", undefined, undefined, {
        status: 429, statusText: "", config: { headers: new AxiosHeaders() },
        headers: { "retry-after": "3" }, data: {},
      }))
    })
    fireEvent.click(button("Close create task panel"))
    fireEvent.click(button("Open create task panel"))
    openPending()
    await act(async () => { await vi.advanceTimersByTimeAsync(2999) })
    expect(api.get).toHaveBeenCalledOnce()
    expect(screen.getByText("Loading categories…")).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    fireEvent.click(button("Studio"))
    expect(button("Clear category")).toBeEnabled()
    expect(title()).toHaveValue("Prepare")
    expect(details()).toHaveValue("Keep these notes")
    fireEvent.click(button("Category"))
    expect(button("Studio")).toHaveAttribute("aria-pressed", "true")
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it("refreshes a stale list on reopening after a creation and an interrupted connection", async () => {
    const local = { id: "local", name: "Local" }
    const limited = new AxiosError("Limited", "ERR_BAD_REQUEST", undefined, undefined, {
      status: 429, statusText: "", config: { headers: new AxiosHeaders() },
      headers: { "retry-after": "2" }, data: {},
    })
    vi.mocked(api.get).mockResolvedValueOnce(response("Home")).mockRejectedValueOnce(limited)
      .mockRejectedValue(new AxiosError("Offline", "ERR_NETWORK"))
    vi.spyOn(api, "post").mockResolvedValueOnce({ ...response("Local"), data: local })
    signIn("one")
    await getCachedCategories()
    vi.setSystemTime(Date.now() + 60_000)
    render(<AuthGuard><Panel /></AuthGuard>)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    fireEvent.change(title(), { target: { value: "Prepare" } })
    fireEvent.click(button("Category"))
    const search = screen.getByRole("searchbox")
    fireEvent.change(search, { target: { value: "Local" } })
    fireEvent.keyDown(search, { key: "Enter" })
    await act(async () => fireEvent.click(button("Create")))
    expect(button("Clear category")).toBeEnabled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1998) })
    expect(api.get).toHaveBeenCalledTimes(2)
    await act(async () => { await vi.advanceTimersByTimeAsync(1 + 600 + 1500 + 4000) })
    expect(api.get).toHaveBeenCalledTimes(6)

    fireEvent.click(button("Close create task panel"))
    const remote = response("Remote")
    remote.data.items.push(local, { id: "Home", name: "Home" })
    vi.mocked(api.get).mockResolvedValueOnce(remote)
    await act(async () => fireEvent.click(button("Open create task panel")))
    expect(api.get).toHaveBeenCalledTimes(7)
    fireEvent.click(button("Category"))
    expect(button("Remote")).toBeEnabled()
    expect(button("Local")).toHaveAttribute("aria-pressed", "true")
    expect(title()).toHaveValue("Prepare")
  })

  it("discards the previous draft and a late success while the next account is choosing", async () => {
    const previous = Promise.withResolvers<ReturnType<typeof response>>()
    const current = Promise.withResolvers<ReturnType<typeof response>>()
    vi.mocked(api.get).mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
    signIn("one")
    render(<AuthGuard><Panel /></AuthGuard>)
    fireEvent.change(title(), { target: { value: "Private title" } })
    openPending()
    act(() => signIn("two"))
    expect(title()).toHaveValue("")
    openPending()
    await act(async () => current.resolve(response("Second list")))
    expect(button("Second list")).toBeEnabled()
    await act(async () => previous.resolve(response("Private category")))
    expect(document.body).not.toHaveTextContent("Private category")
    expect(screen.queryByLabelText("Delete Private category")).toBeNull()
    expect(button("Second list")).toBeEnabled()
    expect(api.get).toHaveBeenCalledTimes(2)
  })
})
