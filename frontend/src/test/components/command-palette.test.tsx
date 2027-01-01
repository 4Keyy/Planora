import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CommandPalette, OPEN_PALETTE_EVENT, preparePalette, requestPalette } from "@/components/command-palette"
import { readRecent, rememberRecent } from "@/components/command-palette/recent"
import { PaletteHost } from "@/components/command-palette/host"
import { requestPreparation } from "@/components/command-palette/request"
import { CreateTodoPanel } from "@/components/todos/create-todo-panel"
import { useNewTaskShortcut } from "@/hooks/use-new-task-shortcut"
import { useTaskVisibility } from "@/hooks/use-task-visibility"
import { setTaskHidden, setViewerPreference } from "@/lib/api"
import { realtime } from "@/lib/realtime/client"
import { CREATE_TASK_EVENT, takeCreateTaskRequest } from "@/lib/create-task-request"
import { OPEN_SHORTCUTS_EVENT } from "@/components/ui/shortcuts-overlay"
import { setCachedCategories } from "@/hooks/use-categories"
import { invalidateFriends } from "@/hooks/use-friends"
import { useAuthStore } from "@/store/auth"
import type { FriendDto } from "@/types/auth"
import type { Todo } from "@/types/todo"
import { day, instant, NOW } from "./command-palette-dates"

const push = vi.fn()
let pathname = "/tasks"
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => pathname }))

const get = vi.fn()
vi.mock("@/lib/api", () => ({
  setTaskHidden: vi.fn(),
  setViewerPreference: vi.fn(),
  api: { get: (...args: unknown[]) => get(...args) },
  // The real unwrapping: the categories endpoint answers `{ value: [...] }`.
  parseApiResponse: (response: unknown) =>
    response !== null && typeof response === "object" && "value" in response ? (response as { value: unknown }).value : response,
}))

// ─── Fixtures ───────────────────────────────────────────────────────────────

/** A fresh account per test: recent items belong to their account. */
let me = ""
let accounts = 0

function todo(over: Partial<Todo> & Pick<Todo, "id" | "title">): Todo {
  return { userId: me, status: "Todo", priority: "Medium", isPublic: false, isCompleted: false, tags: [], createdAt: instant(-20), ...over }
}

const openTasks = () => [
  todo({ id: "t1", title: "Book the flights for the spring trip", description: "Lisbon in April", categoryId: "travel", categoryName: "Travel", categoryColor: "#0ea5e9", categoryIcon: "Plane", dueDate: day(5) }),
  todo({ id: "t2", title: "Renew the household insurance policy", categoryId: "home", categoryName: "Household", dueDate: day(-2), priority: "Urgent" }),
  todo({ id: "t3", title: "Pay the electricity bill", dueDate: day(0), sharedWithUserIds: ["ada"] }),
  todo({ id: "t4", title: "Quarterly report", userId: "ada", isPublic: true, status: "In Progress" }),
  // Carries only its category's id, as some reads do.
  todo({ id: "t5", title: "Pack the bags", categoryId: "home" }),
]
const doneTasks = () => [
  todo({ id: "d1", title: "Buy milk", status: "Done", isCompleted: true, completedAt: instant(-1) }),
]
const CATEGORIES = [
  { id: "travel", name: "Travel", description: "Trips", color: "#0ea5e9", icon: "Plane" },
  { id: "home", name: "Household", color: null, icon: null },
  { id: "nameless", name: "  " },
]
const FRIENDS: FriendDto[] = [
  { id: "ada", email: "ada@example.test", firstName: "Ada", lastName: "Lovelace", profilePictureUrl: null, friendsSince: instant(-100) },
]

function serve({ failTasks = false, failDone = false, open = openTasks(), done = doneTasks(), friends = FRIENDS } = {}) {
  get.mockImplementation((url: string, config?: { params?: { isCompleted?: boolean } }) => {
    if (url === "/todos/api/v1/todos") {
      const completed = Boolean(config?.params?.isCompleted)
      if (completed ? failDone : failTasks) return Promise.reject(new Error("offline"))
      return Promise.resolve({ data: { items: completed ? done : open } })
    }
    if (url === "/categories/api/v1/categories") return Promise.resolve({ data: { value: CATEGORIES } })
    if (url === "/friendships") return Promise.resolve({ data: { items: friends, hasNextPage: false } })
    return Promise.reject(new Error(`unexpected ${url}`))
  })
}

// Framer Motion caches the first media query listener across tests.
vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  useReducedMotion: () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
}))

function mockMotion(reduce = false) {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({
    matches: reduce,
    media: "",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
  vi.clearAllMocks()
  pathname = "/tasks"
  me = `me-${++accounts}`
  invalidateFriends()
  serve()
  useAuthStore.setState({ isAuthenticated: true, user: { userId: me, email: "me@example.test", firstName: "Me", lastName: "Self" } })
  mockMotion()
})

afterEach(() => {
  takeCreateTaskRequest()
  // Unmount first: signing the store out under a mounted palette is an update
  // nobody awaited, and the next read resolving after the test is another.
  cleanup()
  useAuthStore.setState({ isAuthenticated: false, user: undefined })
  document.documentElement.style.overflow = ""
  window.localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

// ─── Helpers ────────────────────────────────────────────────────────────────

const dialog = () => screen.queryByRole("dialog", { name: "Command palette" })
const field = () => screen.getByRole("combobox")
const options = () => screen.getAllByRole("option")
const optionTexts = () => options().map((o) => o.textContent ?? "")

async function openPalette() {
  const user = userEvent.setup()
  render(<CommandPalette />)
  // Flush the shortcut and its resolved task reads in the same React scope.
  await act(async () => {
    fireEvent.keyDown(document.body, { key: "k", code: "KeyK", ctrlKey: true })
  })
  await screen.findByRole("dialog", { name: "Command palette" })
  // Wait for the read, so the lists below are the loaded ones.
  await waitFor(() => expect(screen.queryByText("Loading tasks")).toBeNull())
  return user
}

function activeOption() {
  const id = field().getAttribute("aria-activedescendant")
  return id ? document.getElementById(id) : null
}

function holdTasks(completed = false) {
  let finish!: (items: Todo[]) => void
  const pending = new Promise<{ data: { items: Todo[] } }>((resolve) => {
    finish = items => resolve({ data: { items } })
  })
  const serveOther = get.getMockImplementation()!
  get.mockImplementation((url: string, config?: { params?: { isCompleted?: boolean } }) =>
    url === "/todos/api/v1/todos" && config?.params?.isCompleted === completed ? pending : serveOther(url, config),
  )
  return finish
}

function openOverDraft(initialTitle = "Original draft", initialDetails = "Original details") {
  const onSubmit = vi.fn()
  const onOpen = vi.fn()
  function Draft() {
    const { titleRequest } = useNewTaskShortcut({ enabled: true, onOpen })
    return (
      <CreateTodoPanel
        isOpen
        onToggle={vi.fn()}
        categories={[]}
        onSubmit={onSubmit}
        onCreateCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
        titleRequest={titleRequest}
      />
    )
  }
  render(<><Draft /><CommandPalette /></>)
  const title = screen.getByPlaceholderText("What needs to be done?")
  const details = screen.getByPlaceholderText(/Add details/)
  fireEvent.change(title, { target: { value: initialTitle } })
  fireEvent.change(details, { target: { value: initialDetails } })
  act(() => requestPalette())
  return { title, details, onSubmit, onOpen }
}

// ─── Opening and closing ────────────────────────────────────────────────────

describe("PaletteHost", () => {
  it("keeps text and selection entered while the signed-in module is loading", async () => {
    render(<PaletteHost />)
    fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    const draft = screen.getByRole("searchbox") as HTMLInputElement
    expect(draft).toHaveFocus()
    fireEvent.change(draft, { target: { value: "План работы" } })
    draft.setSelectionRange(2, 4)
    await act(async () => { await vi.dynamicImportSettled() })
    const input = screen.getByRole("combobox") as HTMLInputElement
    expect(input).toHaveFocus()
    expect(input).toHaveValue("План работы")
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 4])
    expect(screen.queryByRole("searchbox")).toBeNull()
  })

  it("lets IME composition finish before handing off to search", async () => {
    render(<PaletteHost />)
    fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    const draft = screen.getByRole("searchbox")
    fireEvent.compositionStart(draft)
    await act(async () => { await vi.dynamicImportSettled() })
    expect(draft).toHaveFocus()
    fireEvent.change(draft, { target: { value: "予定" } })
    fireEvent.compositionEnd(draft)
    expect(await screen.findByRole("combobox")).toHaveValue("予定")
  })

  it("keeps a request made before the signed-in module is ready and returns focus", async () => {
    render(<><button onClick={e => requestPalette(e.currentTarget)}>Search</button><PaletteHost /></>)
    const button = screen.getByRole("button", { name: "Search" })
    button.focus()
    fireEvent.click(button)
    const input = await screen.findByRole("combobox")
    await waitFor(() => expect(input).toHaveFocus())
    fireEvent.keyDown(input, { key: "Escape" })
    await waitFor(() => expect(dialog()).toBeNull())
    expect(button).toHaveFocus()
    const before = get.mock.calls.length
    act(() => requestPreparation())
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(before))
  })

  it("keeps a pending open when Escape cancels text composition", async () => {
    render(<PaletteHost />)
    fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    fireEvent.keyDown(window, { key: "Escape", isComposing: true })
    await act(async () => { await vi.dynamicImportSettled() })
    expect(dialog()).toBeInTheDocument()
  })

  it.each(["Escape", "backdrop", "close button"])("restores focus when %s dismisses the loading dialog", async cancel => {
    render(<><button onClick={e => requestPalette(e.currentTarget)}>Search</button><PaletteHost /></>)
    const trigger = screen.getByRole("button", { name: "Search" })
    trigger.focus()
    fireEvent.click(trigger)
    const loading = screen.getByRole("dialog", { name: "Loading search" })
    const draft = within(loading).getByRole("searchbox", { name: "Search" })
    const backdrop = loading.querySelector<HTMLElement>(".backdrop-surface")!
    expect(backdrop).toHaveAttribute("aria-hidden", "true")
    expect(backdrop).not.toHaveAttribute("role")
    expect(backdrop.tabIndex).toBe(-1)
    expect(fireEvent.keyDown(draft, { key: "Tab" })).toBe(false)
    expect(draft).toHaveFocus()
    if (cancel === "Escape") fireEvent.keyDown(draft, { key: "Escape" })
    else if (cancel === "close button") fireEvent.click(within(loading).getByRole("button", { name: "Close search" }))
    else fireEvent.click(backdrop)
    expect(trigger).toHaveFocus()
    await act(async () => { await vi.dynamicImportSettled() })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it.each(["Escape", "toggle", "sign out"])("cancels a pending shortcut on %s", async cancel => {
    render(<PaletteHost />)
    const toggle = () => fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    expect(toggle()).toBe(false)
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "private draft" } })
    if (cancel === "toggle") toggle()
    if (cancel === "Escape") fireEvent.keyDown(window, { key: "Escape" })
    if (cancel === "sign out") act(() => useAuthStore.setState({ isAuthenticated: false, user: undefined }))
    await act(async () => { await vi.dynamicImportSettled() })
    expect(dialog()).toBeNull()
    expect(screen.queryByRole("searchbox")).toBeNull()
    expect(document.documentElement.style.overflow).toBe("")
    expect(get).not.toHaveBeenCalled()
  })

  it("discards a draft on account switch even during composition", async () => {
    render(<PaletteHost />)
    fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    const draft = screen.getByRole("searchbox")
    fireEvent.compositionStart(draft)
    fireEvent.change(draft, { target: { value: "private draft" } })
    act(() => useAuthStore.setState({ user: { userId: "another", email: "new@example.test", firstName: "Jo", lastName: "Lee" } }))
    await act(async () => { await vi.dynamicImportSettled() })
    expect(screen.queryByRole("searchbox")).toBeNull()
    expect(dialog()).toBeNull()
    fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    expect(await screen.findByRole("combobox")).toHaveValue("")
  })

  it("leaves shortcuts and preparation inactive before sign-in", () => {
    useAuthStore.setState({ isAuthenticated: false, user: undefined })
    render(<PaletteHost />)
    requestPreparation()
    expect(fireEvent.keyDown(window, { key: "k", ctrlKey: true })).toBe(true)
    expect(get).not.toHaveBeenCalled()
  })
})

describe("CommandPalette — opening and closing", () => {
  it("renders nothing for a signed-out visitor", async () => {
    useAuthStore.setState({ isAuthenticated: false })
    render(<CommandPalette />)
    await userEvent.keyboard("{Control>}k{/Control}")
    expect(dialog()).toBeNull()
  })

  it("opens on Ctrl+K, puts focus in the search field and closes on the same chord", async () => {
    const user = await openPalette()
    await waitFor(() => expect(field()).toHaveFocus())
    await user.keyboard("{Control>}k{/Control}")
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it("uses the keyboard drop without measuring a destination rectangle", async () => {
    const geometry = await import("@/hooks/use-origin-morph")
    const measure = vi.spyOn(geometry, "measureAtRest")
    try {
      const user = await openPalette()
      await waitFor(() => expect(field()).toHaveFocus())
      await user.keyboard("{Escape}")
      await waitFor(() => expect(dialog()).toBeNull())
      expect(measure).not.toHaveBeenCalled()
    } finally {
      measure.mockRestore()
    }
  })

  it("releases the keyboard entrance layer once the palette is at rest", async () => {
    const user = await openPalette()
    const panel = screen.getByRole("dialog", { name: "Command palette" })
    await waitFor(() => expect(panel.style.willChange).toBe(""), { timeout: 2000 })
    expect(field()).toHaveFocus()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it("leaves Ctrl+K to the input method while composing a query", async () => {
    await openPalette()
    fireEvent.change(field(), { target: { value: "travel" } })
    expect(fireEvent.keyDown(field(), { key: "k", ctrlKey: true, isComposing: true })).toBe(true)
    expect(field()).toHaveValue("travel")
    expect(field()).toHaveFocus()
  })

  it("answers the chord on a Cyrillic layout too", async () => {
    render(<CommandPalette />)
    fireEvent.keyDown(document.body, { key: "л", code: "KeyK", ctrlKey: true })
    expect(await screen.findByRole("dialog", { name: "Command palette" })).toBeInTheDocument()
  })

  it("ignores the chord with another modifier held", async () => {
    render(<CommandPalette />)
    fireEvent.keyDown(document.body, { key: "k", code: "KeyK", ctrlKey: true, shiftKey: true })
    fireEvent.keyDown(document.body, { key: "t", code: "KeyK", ctrlKey: true })
    expect(dialog()).toBeNull()
  })

  it("shows tasks while categories are pending and fills the open category query later", async () => {
    const pending = Promise.withResolvers<unknown>()
    const normal = get.getMockImplementation()!
    get.mockImplementation((url, config) =>
      url === "/categories/api/v1/categories" ? pending.promise : normal(url, config))
    const user = userEvent.setup()
    render(<CommandPalette />)
    await user.keyboard("{Control>}k{/Control}")
    await user.type(field(), "Pack")
    expect(await screen.findByRole("option", { name: /Pack the bags/ })).toBeVisible()
    await user.clear(field())
    await user.type(field(), "Research expedition")
    expect(activeOption()).toBeNull()
    await user.keyboard("{Enter}")
    expect(field()).toHaveValue("Research expedition")
    expect(field()).toHaveFocus()
    await user.clear(field())
    await user.type(field(), "#trav")
    expect(screen.queryByText(/Nothing matches/)).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent("Loading categories")
    await act(async () => pending.resolve({ data: { value: CATEGORIES } }))
    expect(await screen.findByRole("option", { name: /Travel/ })).toBeVisible()
    expect(field()).toHaveValue("#trav")
    expect(get.mock.calls.filter(([url]) => url === "/categories/api/v1/categories")).toHaveLength(1)
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(2)
  })

  it.each([
    ["#trav", "categories", "/categories/api/v1/categories", "Travel"],
    ["@ada", "friends", "/friendships", "Ada Lovelace"],
  ])("retries only the missing list for %s", async (query, label, endpoint, expected) => {
    const normal = get.getMockImplementation()!
    let failed = false
    get.mockImplementation((url, config) => {
      if (!failed && url === endpoint) {
        failed = true
        return Promise.reject(new Error("offline"))
      }
      return normal(url, config)
    })
    const user = await openPalette()
    await user.type(field(), query)
    expect(screen.queryByText(/Nothing matches/)).toBeNull()
    await user.click(await screen.findByRole("button", { name: "Retry " + label }))
    expect(await screen.findByRole("option", { name: new RegExp(expected) })).toBeVisible()
    expect(get.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(2)
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(2)
  })

  it("reads ahead from the search button and opens with the rows already drawn", async () => {
    render(<CommandPalette />)
    const taskReads = () => get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos").length

    // The pointer reaches the button: the reads start before anything opens.
    act(() => preparePalette())
    act(() => preparePalette())
    expect(taskReads()).toBe(2)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

    const button = document.createElement("button")
    button.getBoundingClientRect = () => ({ top: 20, left: 800, width: 96, height: 44, right: 896, bottom: 64, x: 800, y: 20, toJSON: () => ({}) })
    act(() => requestPalette(button))

    // Drawn with the first render, and the opening reads nothing again.
    await screen.findByRole("dialog", { name: "Command palette" })
    expect(screen.queryByText("Loading tasks")).toBeNull()
    expect(screen.getByText("Up next")).toBeInTheDocument()
    expect(taskReads()).toBe(2)
  })

  it("does not fetch two more task pages when focus returns to Search on close", async () => {
    const user = userEvent.setup()
    render(<><button onFocus={preparePalette} onClick={event => requestPalette(event.currentTarget)}>Search</button><CommandPalette /></>)
    const button = screen.getByRole("button", { name: "Search" })
    await user.click(button)
    await waitFor(() => expect(field()).toHaveFocus())
    await user.keyboard("{Escape}")
    await waitFor(() => expect(button).toHaveFocus())
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(2)
  })

  it.each([false, true])("keeps early typing and returns to the trigger after a cold read (reduced motion %s)", async (reduce) => {
    mockMotion(reduce)
    const finish = holdTasks()
    const user = userEvent.setup()
    render(
      <>
        <button onClick={event => requestPalette(event.currentTarget)}>Search</button>
        <CommandPalette />
      </>,
    )
    const button = screen.getByRole("button", { name: "Search" })
    button.focus()
    fireEvent.click(button)
    // The next animation frame may be delayed on a cold GPU.
    const input = field()
    expect(input).toHaveFocus()
    const staticHint = screen.queryByText("Search tasks, categories, people and shortcuts…")
    if (reduce) expect(staticHint).toBeInTheDocument()
    else expect(staticHint).toBeNull()
    await user.keyboard("flight")
    expect(screen.getByRole("status")).toHaveTextContent("Loading tasks")

    await act(async () => finish(openTasks()))
    await waitFor(() => expect(activeOption()).toHaveTextContent("Book the flights"))
    expect(input).toHaveFocus()
    expect(input).toHaveValue("flight")
    await user.keyboard("{Escape}")
    expect(input).toHaveValue("")
    expect(input).toHaveFocus()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(dialog()).toBeNull())
    expect(button).toHaveFocus()
    expect(document.documentElement.style.overflow).toBe("")
  })

  it("keeps a Tab choice made before the first frame", async () => {
    const user = userEvent.setup()
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => frames.push(callback))
    render(<CommandPalette />)
    act(() => requestPalette())
    expect(field()).toHaveFocus()
    await user.tab()
    const firstTab = within(screen.getByRole("group", { name: "Show" })).getAllByRole("button")[0]
    expect(firstTab).toHaveFocus()
    expect(frames.length).toBeGreaterThan(0)
    act(() => frames.splice(0).forEach(frame => frame(performance.now())))
    expect(firstTab).toHaveFocus()
  })

  it("discards the prepared snapshot when the same user signs in again", async () => {
    render(<CommandPalette />)
    await act(async () => preparePalette())
    act(() => useAuthStore.getState().clearAuth(true))
    act(() => useAuthStore.getState().setAuth({ userId: me, accessToken: "new" }))
    act(() => requestPalette())
    await screen.findByRole("dialog", { name: "Command palette" })
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(4)
  })

  it("retires the visible search results on a direct switch to another account", async () => {
    await openPalette()
    act(() => useAuthStore.getState().setAuth({ userId: "other", accessToken: "other" }))
    expect(dialog()).toBeNull()
    // Let the new viewer's list reads settle. They must not reopen the old dialog.
    await act(async () => { await Promise.all(get.mock.results.map(result => result.value)) })
    expect(dialog()).toBeNull()
  })

  it("reads afresh when the palette is opened again, past the read it was handed", async () => {
    const user = userEvent.setup()
    render(<CommandPalette />)
    act(() => preparePalette())
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await user.keyboard("{Control>}k{/Control}")
    await screen.findByRole("dialog", { name: "Command palette" })
    await user.keyboard("{Escape}")
    await waitFor(() => expect(dialog()).toBeNull())

    await user.keyboard("{Control>}k{/Control}")
    await screen.findByRole("dialog", { name: "Command palette" })
    await waitFor(() => expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(4))
  })

  it("opens when the app bar asks, once however often it asks", async () => {
    render(<CommandPalette />)
    const button = document.createElement("button")
    button.getBoundingClientRect = () => ({ top: 20, left: 800, width: 96, height: 44, right: 896, bottom: 64, x: 800, y: 20, toJSON: () => ({}) })
    const received: Event[] = []
    window.addEventListener(OPEN_PALETTE_EVENT, (e) => received.push(e))
    act(() => requestPalette(button))
    await screen.findByRole("dialog", { name: "Command palette" })
    act(() => requestPalette())
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect((received[0] as CustomEvent).detail).toEqual({ origin: { top: 20, left: 800, width: 96, height: 44 }, from: button })
    expect((received[1] as CustomEvent).detail).toEqual({ origin: undefined })
  })

  it("closes from the backdrop", async () => {
    await openPalette()
    const backdrop = document.querySelector(".backdrop-surface") as HTMLElement
    fireEvent.click(backdrop)
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it("steps back on Escape: the query, then the scope, then the palette", async () => {
    const user = await openPalette()
    await user.type(field(), "#trav")
    await user.keyboard("{Tab}")
    await user.type(field(), "boo")
    await user.keyboard("{Escape}")
    fireEvent.keyDown(field(), { key: "Escape", repeat: true })
    fireEvent.keyDown(field(), { key: "Backspace", repeat: true })
    expect(field()).toHaveValue("")
    expect(screen.getByRole("button", { name: "Stop narrowing to Travel" })).toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("button", { name: "Stop narrowing to Travel" })).toBeNull()
    expect(dialog()).not.toBeNull()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it("offers a pointer close action on an empty search", async () => {
    const user = await openPalette()
    await user.click(screen.getByRole("button", { name: "Close search" }))
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it("locks page scroll through the fold and releases it on detach", async () => {
    await openPalette()
    const surface = dialog()
    expect(document.documentElement.style.overflow).toBe("hidden")
    fireEvent.keyDown(field(), { key: "Escape" })
    expect(surface).toBeInTheDocument()
    expect(surface).toHaveAttribute("inert")
    expect(document.documentElement.style.overflow).toBe("hidden")
    await waitFor(() => expect(surface).not.toBeInTheDocument())
    await waitFor(() => expect(document.documentElement.style.overflow).toBe(""))
  })

  it("brings the first result back into view when a scrolled palette reopens mid-fold", async () => {
    await openPalette()
    const list = screen.getByRole("listbox").parentElement!
    list.scrollTop = 320
    fireEvent.scroll(list)
    fireEvent.keyDown(field(), { key: "Escape" })
    expect(list).toBeInTheDocument()
    act(() => requestPalette())
    expect(screen.getByRole("listbox").parentElement).toBe(list)
    expect(dialog()).not.toHaveAttribute("inert")
    await waitFor(() => expect(screen.queryByText("Loading tasks")).toBeNull())
    expect(activeOption()).toBe(options()[0])
    expect(list.scrollTop).toBe(0)
  })

  it("resets a scrolled list once without forcing a scroll for each letter", async () => {
    await openPalette()
    const list = screen.getByRole("listbox").parentElement!
    const reset = vi.fn()
    Object.defineProperty(list, "scrollTop", { configurable: true, get: () => 0, set: reset })
    fireEvent.change(field(), { target: { value: "f" } })
    fireEvent.scroll(list)
    fireEvent.change(field(), { target: { value: "fl" } })
    fireEvent.change(field(), { target: { value: "fli" } })
    expect(reset).toHaveBeenCalledExactlyOnceWith(0)
  })

  it("keeps the keys pressed inside it away from the page behind", async () => {
    const user = await openPalette()
    const page = vi.fn()
    window.addEventListener("keydown", page)
    await user.type(field(), "x")
    window.removeEventListener("keydown", page)
    expect(page).not.toHaveBeenCalled()
  })

  it("closes when the session ends", async () => {
    await openPalette()
    act(() => useAuthStore.setState({ isAuthenticated: false }))
    expect(dialog()).toBeNull()
    expect(document.documentElement.style.overflow).toBe("")
  })
})

// ─── Nothing typed ──────────────────────────────────────────────────────────

describe("CommandPalette — nothing typed", () => {
  it("starts with what is next, latest deadline last, and the open questions as chips", async () => {
    await openPalette()
    expect(screen.getByText("Up next")).toBeInTheDocument()
    expect(options()[0]).toHaveTextContent("Renew the household insurance policy")
    expect(options()[0]).toHaveTextContent("2 days late")
    expect(screen.getByRole("button", { name: "Overdue, 1 task" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Due today, 1 task" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Urgent/ })).not.toBeNull()
    // Views with nothing in them are not offered.
    expect(screen.queryByRole("button", { name: /^Shared, 0/ })).toBeNull()
  })

  it("narrows to a view from its chip", async () => {
    const user = await openPalette()
    await user.click(screen.getByRole("button", { name: "Due today, 1 task" }))
    expect(screen.getByRole("button", { name: "Stop narrowing to Due today" })).toBeInTheDocument()
    expect(optionTexts()).toEqual([expect.stringContaining("Pay the electricity bill")])
    expect(field()).toHaveFocus()
  })

  it("follows the combobox pattern: focus stays in the field, the selection moves and wraps", async () => {
    const user = await openPalette()
    const first = field().getAttribute("aria-activedescendant")
    await user.keyboard("{ArrowDown}")
    expect(field()).toHaveFocus()
    expect(field().getAttribute("aria-activedescendant")).not.toBe(first)
    await user.keyboard("{ArrowUp}{ArrowUp}")
    expect(activeOption()).toBe(options().at(-1))
    await user.keyboard("{PageUp}")
    expect(activeOption()).toBe(options().at(-6))
    await user.keyboard("{PageDown}{PageDown}")
    expect(activeOption()).toBe(options().at(-1))
  })

  it("follows the pointer, and runs what is clicked", async () => {
    const user = await openPalette()
    const dashboard = options().find((o) => o.textContent?.startsWith("Dashboard"))!
    fireEvent.pointerMove(dashboard)
    expect(dashboard).toHaveAttribute("aria-selected", "true")
    await user.click(dashboard)
    expect(push).toHaveBeenCalledWith("/dashboard")
  })

  it("remembers what was opened, and shows it first next time", async () => {
    const user = await openPalette()
    await user.type(field(), "insurance")
    await user.keyboard("{Enter}")
    expect(push).toHaveBeenCalledWith("/branch/t2")
    expect(readRecent(me)[0]).toEqual({ kind: "task", id: "t2" })
    await waitFor(() => expect(dialog()).toBeNull())
    // As on the first opening, flush the shortcut and the resolved reads together.
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "k", code: "KeyK", ctrlKey: true })
    })
    await screen.findByRole("dialog", { name: "Command palette" })
    // The rows arrive with the read, rendered as a transition.
    expect(await screen.findByText("Recent")).toBeInTheDocument()
    expect(options()[0]).toHaveTextContent("Renew the household insurance policy")
  })

  it("describes the highlighted task beside the list", async () => {
    const user = await openPalette()
    await user.type(field(), "flights")
    const details = screen.getByRole("complementary", { name: "Details" })
    expect(within(details).getByText("Lisbon in April")).toBeInTheDocument()
    expect(within(details).getByRole("img", { name: /Priority 3 of 5/ })).toBeInTheDocument()
    expect(within(details).getByText("Only you")).toBeInTheDocument()
  })

  it("names a task's category from the category list when the task carries only its id", async () => {
    const user = await openPalette()
    await user.type(field(), "pack")
    expect(options()[0]).toHaveTextContent("Household")
    expect(within(screen.getByRole("complementary", { name: "Details" })).getByText("Household")).toBeInTheDocument()
  })
})

// ─── Searching ──────────────────────────────────────────────────────────────

describe("CommandPalette — searching", () => {
  it("finds a task by a subsequence of its title and marks the letters that matched", async () => {
    const user = await openPalette()
    await user.type(field(), "bfl")
    expect(options()[0]).toHaveTextContent("Book the flights")
    expect(Array.from(options()[0].querySelectorAll("mark")).map((m) => m.textContent)).toEqual(["B", "fl"])
  })

  it("says on every tab how many results it holds, and announces the count", async () => {
    const user = await openPalette()
    await user.type(field(), "pay")
    expect(screen.getByRole("button", { name: "Tasks, 1 result" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "People, 0 results" })).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("1 result")
  })

  it("opens the selected task's branch on Enter", async () => {
    const user = await openPalette()
    await user.type(field(), "insurance")
    await user.keyboard("{Enter}")
    expect(push).toHaveBeenCalledWith("/branch/t2")
  })

  it("sends a task to a new tab with Ctrl+Enter or a middle click, and stays open", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const user = await openPalette()
    await user.type(field(), "flights")
    await user.keyboard("{Control>}{Enter}{/Control}")
    expect(open).toHaveBeenCalledWith("/branch/t1", "_blank", "noopener,noreferrer")
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true, repeat: true })
    fireEvent(options()[0], new MouseEvent("auxclick", { bubbles: true, button: 1 }))
    expect(open).toHaveBeenCalledTimes(2)
    expect(push).not.toHaveBeenCalled()
    expect(dialog()).not.toBeNull()
  })

  it.each(["ready", "delayed"])("keeps a draft when searching with Enter (%s tasks)", async timing => {
    const finish = holdTasks()
    const { title, details, onSubmit, onOpen } = openOverDraft()
    // Control the order of the read and Enter without racing the draft's entrance.
    if (timing === "ready") {
      await act(async () => finish(openTasks()))
      expect(screen.getByText("Up next")).toBeInTheDocument()
    }
    fireEvent.change(field(), { target: { value: "flights" } })
    if (timing === "delayed") {
      expect(screen.getByRole("status")).toHaveTextContent("Loading tasks")
      fireEvent.keyDown(field(), { key: "Enter" })
      await act(async () => finish(openTasks()))
      await waitFor(() => expect(activeOption()).toHaveTextContent("Book the flights"))
      expect(field()).toHaveFocus()
      expect(field()).toHaveValue("flights")
      expect(push).not.toHaveBeenCalled()
    }
    fireEvent.keyDown(field(), { key: "Enter" })
    await waitFor(() => expect(dialog()).toBeNull())
    expect(push).toHaveBeenCalledExactlyOnceWith("/branch/t1")
    expect(onOpen).not.toHaveBeenCalled()
    expect(title).toHaveValue("Original draft")
    expect(details).toHaveValue("Original details")
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("returns to the existing draft without replacing its title on explicit creation", async () => {
    const finish = holdTasks()
    const { title, details, onSubmit, onOpen } = openOverDraft()
    await act(async () => finish(openTasks()))
    expect(screen.getByText("Up next")).toBeInTheDocument()
    fireEvent.change(field(), { target: { value: "zzzzzzz" } })
    fireEvent.click(screen.getByRole("option", { name: /Create task/ }))
    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(title).toHaveFocus())
    expect(title).toHaveValue("Original draft")
    expect(details).toHaveValue("Original details")
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("waits for a fresh Enter after an actual empty read before filling a blank panel", async () => {
    serve({ done: [] })
    const finish = holdTasks()
    const { title, details, onSubmit, onOpen } = openOverDraft("", "")
    fireEvent.change(field(), { target: { value: "flights" } })
    expect(activeOption()).toBeNull()
    fireEvent.keyDown(field(), { key: "Enter" })
    await act(async () => finish([]))
    expect(activeOption()).toHaveTextContent("Create task")
    expect(onOpen).not.toHaveBeenCalled()
    fireEvent.keyDown(field(), { key: "Enter" })
    await waitFor(() => expect(title).toHaveValue("flights"))
    expect(details).toHaveValue("")
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it.each(["click", "arrows"])("allows explicit creation during loading by %s", async method => {
    const finish = holdTasks()
    render(<CommandPalette />)
    act(() => requestPalette())
    fireEvent.change(field(), { target: { value: "flights" } })
    const create = screen.getByRole("option", { name: /Create task/ })
    if (method === "click") fireEvent.click(create)
    else {
      fireEvent.keyDown(field(), { key: "ArrowDown" })
      expect(activeOption()).toBe(create)
      fireEvent.keyDown(field(), { key: "Enter" })
    }
    await waitFor(() => expect(dialog()).toBeNull())
    await act(async () => finish(openTasks()))
    expect(takeCreateTaskRequest()).toMatchObject({ title: "flights" })
    expect(push).not.toHaveBeenCalled()
  })

  it("hands a query that matches nothing to the New task panel", async () => {
    const received: CustomEvent[] = []
    const listener = (e: Event) => received.push(e as CustomEvent)
    window.addEventListener(CREATE_TASK_EVENT, listener)
    const user = await openPalette()
    await user.type(field(), "zzzzzzz")
    expect(await screen.findByText(/Nothing matches/)).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("No results")
    await user.keyboard("{Enter}")
    await waitFor(() => expect(received).toHaveLength(1))
    expect(received[0].detail).toEqual({ title: "zzzzzzz", nonce: expect.any(Number) })
    expect(push).not.toHaveBeenCalled()
    window.removeEventListener(CREATE_TASK_EVENT, listener)
  })

  it("goes to Tasks when the current screen has no New task panel", async () => {
    pathname = "/categories"
    const received: CustomEvent[] = []
    const listener = (e: Event) => received.push(e as CustomEvent)
    window.addEventListener(CREATE_TASK_EVENT, listener)
    const user = await openPalette()
    await user.type(field(), "milk run")
    await user.keyboard("{Enter}")
    expect(push).toHaveBeenCalledWith("/tasks")
    expect(received[0].detail).toEqual({ title: "milk run", nonce: expect.any(Number) })
    expect(takeCreateTaskRequest()).toMatchObject({ title: "milk run" })
    window.removeEventListener(CREATE_TASK_EVENT, listener)
  })

  it("opens the shortcut map from its command", async () => {
    const shown = vi.fn()
    window.addEventListener(OPEN_SHORTCUTS_EVENT, shown)
    const user = await openPalette()
    await user.type(field(), ">shortcuts")
    expect(options()[0]).toHaveTextContent("Keyboard shortcuts")
    await user.keyboard("{Enter}")
    await waitFor(() => expect(shown).toHaveBeenCalledTimes(1))
    window.removeEventListener(OPEN_SHORTCUTS_EVENT, shown)
  })

  it("clears the query from its button", async () => {
    const user = await openPalette()
    await user.type(field(), "abc")
    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(field()).toHaveValue("")
    expect(field()).toHaveFocus()
  })

  it("distinguishes a recent screen from its Go to option for the active descendant", async () => {
    rememberRecent(me, { kind: "screen", id: "categories" })
    const user = await openPalette()
    await screen.findByText("Recent")
    const rows = options()
    const categories = rows.filter(row => row.textContent?.startsWith("Categories"))
    expect(categories).toHaveLength(2)
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length)
    await user.hover(categories[1])
    expect(activeOption()).toBe(categories[1])
  })

  it("states the tab limit when a broad query has more matches than fit", async () => {
    serve({ open: Array.from({ length: 51 }, (_, i) => todo({ id: `b${i}`, title: `Book number ${i}` })) })
    const user = await openPalette()
    await user.type(field(), "book")
    await user.click(await screen.findByText("Show top 50 of 51"))
    expect(await screen.findByText("Showing 50 of 51")).toBeInTheDocument()
    expect(options().filter((o) => o.textContent?.startsWith("Book number"))).toHaveLength(50)
  })

  it("shows all of one kind from a section's link", async () => {
    serve({ open: Array.from({ length: 8 }, (_, i) => todo({ id: `b${i}`, title: `Book number ${i}` })) })
    const user = await openPalette()
    await user.type(field(), "book")
    expect(options().filter((o) => o.textContent?.startsWith("Book number"))).toHaveLength(6)
    await user.tab({ shift: true })
    expect(within(screen.getByRole("group", { name: "Show" })).getAllByRole("button").at(-1)).toHaveFocus()
    await user.tab()
    expect(field()).toHaveFocus()
    await user.click(screen.getByText("Show all 8"))
    expect(screen.getByRole("button", { name: "Tasks, 8 results" })).toHaveAttribute("aria-pressed", "true")
    expect(options().filter((o) => o.textContent?.startsWith("Book number"))).toHaveLength(8)
  })

  it("deduplicates tasks that arrive twice", async () => {
    const tasks = openTasks()
    serve({ open: [...tasks, tasks[0]] })
    const user = await openPalette()
    await user.type(field(), "flights")
    expect(options().filter((o) => o.textContent?.includes("Book the flights"))).toHaveLength(1)
  })

  it.each([false, true])("shows matching open tasks while the archive is pending (prepared %s)", async prepared => {
    const finish = holdTasks(true)
    render(<CommandPalette />)
    if (prepared) await act(async () => preparePalette())
    act(() => requestPalette())
    fireEvent.change(field(), { target: { value: "flights" } })
    expect(await screen.findByRole("option", { name: /Book the flights/ })).toBeVisible()
    expect(activeOption()).toHaveTextContent("Book the flights")
    fireEvent.change(field(), { target: { value: "milk" } })
    expect(screen.getByRole("status")).toHaveTextContent("Loading tasks")
    expect(screen.queryByText(/Nothing matches/)).toBeNull()
    expect(activeOption()).toBeNull()
    fireEvent.keyDown(field(), { key: "Enter" })
    await act(async () => finish(doneTasks()))
    expect(field()).toHaveValue("milk")
    expect(activeOption()).toHaveTextContent("Buy milk")
    expect(push).not.toHaveBeenCalled()
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(2)
  })

  it.each(["keyboard", "pointer", "first", "displaced"])("keeps Enter tied to a chosen result during a late read (%s)", async mode => {
    serve({ done: [...doneTasks(), todo({ id: "d2", title: "Buy eggs", status: "Done", isCompleted: true })] })
    const finish = holdTasks()
    render(<CommandPalette />)
    act(() => requestPalette())
    fireEvent.change(field(), { target: { value: "buy" } })
    const title = mode === "first" ? "Buy milk" : "Buy eggs"
    const chosen = await screen.findByRole("option", { name: new RegExp(title) })
    if (mode === "pointer" || mode === "first") fireEvent.pointerMove(chosen)
    else fireEvent.keyDown(field(), { key: "ArrowDown" })
    expect(activeOption()).toBe(chosen)

    const count = mode === "displaced" ? 7 : 1
    await act(async () => finish(Array.from({ length: count }, (_, i) => todo({ id: `tea${i}`, title: `Buy tea ${i}` }))))
    expect(options()[0]).toHaveTextContent("Buy tea")
    if (mode === "displaced") {
      expect(screen.queryByRole("option", { name: /Buy eggs/ })).toBeNull()
      fireEvent.keyDown(field(), { key: "Enter" })
      expect(push).not.toHaveBeenCalled()
      expect(activeOption()).toBeNull()
      fireEvent.keyDown(field(), { key: "ArrowDown" })
      expect(activeOption()).toHaveTextContent("Buy tea 0")
    } else {
      expect(activeOption()).toHaveTextContent(title)
    }
    fireEvent.keyDown(field(), { key: "Enter" })
    const id = mode === "displaced" ? "tea0" : mode === "first" ? "d1" : "d2"
    expect(push).toHaveBeenCalledExactlyOnceWith(`/branch/${id}`)
  })

  it("makes completed tasks searchable while the open list is pending", async () => {
    const finish = holdTasks()
    render(<CommandPalette />)
    act(() => requestPalette())
    fireEvent.change(field(), { target: { value: "milk" } })
    expect(await screen.findByRole("option", { name: /Buy milk/ })).toBeVisible()
    await act(async () => finish(openTasks()))
    expect(activeOption()).toHaveTextContent("Buy milk")
  })

  it.each([false, true])("retries only the failed task list (archive %s)", async archive => {
    serve({ failTasks: !archive, failDone: archive })
    const user = await openPalette()
    const title = archive ? /Book the flights/ : /Buy milk/
    await user.keyboard(archive ? "flights" : "milk")
    expect(activeOption()).toHaveTextContent(title)
    serve()
    const finish = holdTasks(archive)
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(activeOption()).toHaveTextContent(title)
    await act(async () => finish(archive ? doneTasks() : openTasks()))
    expect(screen.queryByText(/didn’t load/)).toBeNull()
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")
      .map(([, config]) => config.params.isCompleted)).toEqual([false, true, archive])
  })

  function limitTaskLists(openSeconds: number | null, archiveSeconds: number) {
    const other = get.getMockImplementation()!
    get.mockImplementation((url: string, config?: { params?: { isCompleted?: boolean } }) => {
      if (url !== "/todos/api/v1/todos") return other(url, config)
      if (config?.params?.isCompleted) {
        return Promise.reject({ isAxiosError: true, response: { status: 429, data: { retryAfter: archiveSeconds } } })
      }
      if (openSeconds === null) return other(url, config)
      return Promise.reject({ isAxiosError: true, response: { status: 429, headers: { "retry-after": String(openSeconds) } } })
    })
    return () => get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos").map(([, config]) => config.params.isCompleted)
  }

  it("holds an archive retry until Retry-After while open tasks stay searchable", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
    const pages = limitTaskLists(null, 2)
    render(<CommandPalette />)
    await act(async () => requestPalette())
    serve()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    fireEvent.change(field(), { target: { value: "flights" } })
    await act(async () => vi.advanceTimersByTimeAsync(1999))
    expect(pages()).toEqual([false, true])
    expect(activeOption()).toHaveTextContent("Book the flights")
    await act(async () => vi.advanceTimersByTimeAsync(1))
    expect(pages()).toEqual([false, true, true])
    expect(field()).toHaveValue("flights")
  })

  it("keeps the longest Retry-After on reopen and cancels an abandoned retry", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
    const pages = limitTaskLists(3, 1)
    render(<CommandPalette />)
    await act(async () => requestPalette())
    serve()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    fireEvent.keyDown(field(), { key: "Escape" })
    await act(async () => vi.advanceTimersByTimeAsync(1200))
    await act(async () => requestPalette())
    await act(async () => vi.advanceTimersByTimeAsync(1799))
    expect(pages()).toEqual([false, true])
    await act(async () => vi.advanceTimersByTimeAsync(1))
    expect(pages()).toEqual([false, true, false, true])
    expect(screen.getByText("Up next")).toBeInTheDocument()
  })

  it("skips hover during Retry-After without delaying a new viewer", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
    const pages = limitTaskLists(2, 1)
    const view = render(<CommandPalette />)
    await act(async () => requestPalette())
    view.unmount()
    serve()
    act(() => preparePalette())
    await act(async () => vi.advanceTimersByTimeAsync(2100))
    expect(pages()).toHaveLength(2)
    limitTaskLists(4, 2)
    const next = render(<CommandPalette />)
    await act(async () => requestPalette())
    next.unmount()
    useAuthStore.setState({ user: { ...useAuthStore.getState().user!, userId: "another" } })
    serve()
    render(<CommandPalette />)
    await act(async () => requestPalette())
    expect(pages()).toHaveLength(6)
    expect(screen.getByText("Up next")).toBeInTheDocument()
  })

  it("cancels an unused hover read on expiry without cancelling the next opening", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
    const finish = holdTasks()
    render(<CommandPalette />)
    act(() => preparePalette())
    const signals = () => get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")
      .map(([, config]) => config.signal?.aborted)
    expect(signals()).toEqual([false, false])
    await act(async () => vi.advanceTimersByTimeAsync(3001))
    expect(signals()).toEqual([true, true])
    act(() => requestPalette())
    expect(signals()).toEqual([true, true, false, false])
    await act(async () => finish(openTasks()))
    expect(screen.getByText("Up next")).toBeInTheDocument()
  })

  it.each(["update", "reconnect"])("retires prepared results on a feed %s without polling", async mode => {
    const feed = vi.spyOn(realtime, "on")
    const resync = vi.spyOn(realtime, "onResync")
    render(<CommandPalette />)
    await act(async () => preparePalette())
    const reads = () => get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")
    const before = reads()
    act(() => {
      if (mode === "reconnect") resync.mock.calls[0]?.[0]()
      else feed.mock.calls.find(([event]) => event === "TaskFeedChanged")?.[1]({
        action: "task.updated", taskId: "t1", actorId: "ada", timestamp: "",
      })
    })
    expect(before.map(([, config]) => config.signal.aborted)).toEqual([true, true])
    expect(reads()).toHaveLength(2)
    serve({ open: [], done: [] })
    await act(async () => requestPalette())
    expect(reads()).toHaveLength(4)
    expect(screen.queryByRole("option", { name: /Book the flights/ })).toBeNull()
  })

  it.each(["update", "reconnect"])("keeps listening for a feed %s between the opening request and mount", async mode => {
    const offFeed = vi.fn()
    const offResync = vi.fn()
    const feed = vi.spyOn(realtime, "on").mockReturnValueOnce(offFeed)
    const resync = vi.spyOn(realtime, "onResync").mockReturnValueOnce(offResync)
    serve({ open: [todo({ id: "shared", userId: "ada", title: "Revoked gift" })] })
    render(<CommandPalette />)
    await act(async () => preparePalette())
    serve({ open: [], done: [] })

    await act(async () => {
      requestPalette()
      // React has queued the opening. The connection can still deliver a signal before commit.
      if (mode === "reconnect") {
        if (!offResync.mock.calls.length) resync.mock.calls[0][0]()
      } else if (!offFeed.mock.calls.length) {
        feed.mock.calls[0][1]({ action: "task.updated", taskId: "shared", actorId: "ada", timestamp: "" })
      }
    })

    expect(field()).toHaveFocus()
    expect(screen.queryByRole("option", { name: /Revoked gift/ })).toBeNull()
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(4)
    expect(offFeed).toHaveBeenCalledOnce()
    expect(offResync).toHaveBeenCalledOnce()
  })

  it("releases speculative feed listeners on handoff and the active listener on close", async () => {
    const offPrepared = vi.fn()
    const offReconnect = vi.fn()
    const offActiveReconnect = vi.fn()
    const offOpen = vi.fn()
    vi.spyOn(realtime, "on").mockReturnValueOnce(offPrepared).mockReturnValueOnce(offOpen)
    vi.spyOn(realtime, "onResync").mockReturnValueOnce(offReconnect).mockReturnValueOnce(offActiveReconnect)
    render(<CommandPalette />)
    await act(async () => preparePalette())
    await act(async () => requestPalette())
    expect(offPrepared).toHaveBeenCalledOnce()
    expect(offReconnect).toHaveBeenCalledOnce()
    expect(offActiveReconnect).not.toHaveBeenCalled()
    expect(offOpen).not.toHaveBeenCalled()
    fireEvent.keyDown(field(), { key: "Escape" })
    expect(offOpen).toHaveBeenCalledOnce()
    expect(offActiveReconnect).toHaveBeenCalledOnce()
  })

  it("retires visible and pending results after missed events without redirecting Enter", async () => {
    const resync = vi.spyOn(realtime, "onResync")
    const shared = todo({ id: "gift", userId: "ada", title: "Gift for Ada" })
    serve({ open: [shared] })
    const finishOld = holdTasks(true)
    render(<CommandPalette />)
    await act(async () => requestPalette())
    fireEvent.change(field(), { target: { value: "gift" } })
    fireEvent.pointerMove(screen.getByRole("option", { name: /Gift for Ada/ }))

    serve({ done: [] })
    const finishNew = holdTasks()
    await act(async () => resync.mock.calls.at(-1)?.[0]())
    expect(screen.queryByRole("option", { name: /Gift for Ada/ })).toBeNull()
    await act(async () => finishOld([{ ...shared, isCompleted: true, status: "Done" }]))
    expect(screen.queryByRole("option", { name: /Gift for Ada/ })).toBeNull()
    await act(async () => finishNew([todo({ id: "other", title: "Gift for Ben" })]))
    expect(screen.getByRole("option", { name: /Gift for Ben/ })).toBeVisible()
    expect(field()).toHaveValue("gift")
    expect(field()).toHaveFocus()
    expect(activeOption()).toBeNull()
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(push).not.toHaveBeenCalled()
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(4)
  })

  it("keeps handed-off results retired if the reconnect read fails and retries only the missing page", async () => {
    const resync = vi.spyOn(realtime, "onResync")
    render(<CommandPalette />)
    await act(async () => preparePalette())
    await act(async () => requestPalette())
    fireEvent.change(field(), { target: { value: "flights" } })
    expect(activeOption()).toHaveTextContent("Book the flights")
    serve({ failTasks: true })
    await act(async () => resync.mock.calls.at(-1)?.[0]())
    expect(screen.queryByRole("option", { name: /Book the flights/ })).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent(/incomplete/i)
    serve({ open: [todo({ id: "new", title: "New flights" })] })
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })))
    expect(activeOption()).toHaveTextContent("New flights")
    expect(field()).toHaveValue("flights")
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(5)
  })

  it.each([false, true])("rechecks a changed audience once, including a late task (pending %s)", async pending => {
    const feed = vi.spyOn(realtime, "on")
    const shared = todo({ id: "shared", userId: "ada", title: "Gift for Ada" })
    const mine = todo({ id: "mine", title: "Gift for Ben" })
    serve({ open: [shared, mine] })
    const finish = pending ? holdTasks() : null
    render(<CommandPalette />)
    await act(async () => requestPalette())
    fireEvent.change(field(), { target: { value: "gift" } })
    const change = feed.mock.calls.find(([event]) => event === "TaskFeedChanged")![1]
    const update = (taskId: string) => change({ action: "task.updated", taskId, actorId: "ada", timestamp: "" })
    if (!pending) {
      fireEvent.pointerMove(screen.getByRole("option", { name: /Gift for Ada/ }))
    }
    serve({ open: [mine] })
    act(() => {
      update("SHARED")
      update("shared")
      update("mine")
      update("unrelated")
    })
    await act(async () => finish?.([shared, mine]))
    expect(screen.queryByRole("option", { name: /Gift for Ada/ })).toBeNull()
    expect(screen.getByRole("option", { name: /Gift for Ben/ })).toBeVisible()
    expect(field()).toHaveValue("gift")
    if (!pending) {
      fireEvent.keyDown(field(), { key: "Enter" })
      expect(push).not.toHaveBeenCalled()
    }
    const reads = () => get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")
    await waitFor(() => expect(reads()).toHaveLength(4), { timeout: 2000 })
    await waitFor(() => expect(screen.getByRole("status")).not.toHaveTextContent("Loading tasks"))
    expect(screen.queryByRole("option", { name: /Gift for Ada/ })).toBeNull()
    expect(screen.getByRole("option", { name: /Gift for Ben/ })).toBeVisible()
  })

  it("restores authorized matches and spaces out checks during sustained editing", async () => {
    const feed = vi.spyOn(realtime, "on")
    render(<CommandPalette />)
    await act(async () => requestPalette())
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] })
    fireEvent.change(field(), { target: { value: "report" } })
    const change = feed.mock.calls.find(([event]) => event === "TaskFeedChanged")![1]
    const edit = () => act(() => change({ action: "task.updated", taskId: "t4", actorId: "ada", timestamp: "" }))
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    const reads = () => get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")
    edit()
    await advance(250)
    expect(reads()).toHaveLength(4)
    expect(activeOption()).toHaveTextContent("Quarterly report")
    edit()
    await advance(2999)
    expect(reads()).toHaveLength(4)
    expect(activeOption()).toBeNull()
    await advance(1)
    expect(reads()).toHaveLength(6)
    expect(activeOption()).toHaveTextContent("Quarterly report")
  })

  it("ignores unrelated and owned updates and cancels the audience check on close", async () => {
    const feed = vi.spyOn(realtime, "on")
    render(<CommandPalette />)
    await act(async () => requestPalette())
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const change = feed.mock.calls.find(([event]) => event === "TaskFeedChanged")![1]
    const update = (taskId: string) => change({ action: "task.updated", taskId, actorId: "ada", timestamp: "" })
    act(() => { update("t1"); update("unrelated") })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(2)
    fireEvent.change(field(), { target: { value: "report" } })
    expect(activeOption()).toHaveTextContent("Quarterly report")
    act(() => update("t4"))
    expect(activeOption()).toBeNull()
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(takeCreateTaskRequest()).toBeNull()
    fireEvent.keyDown(field(), { key: "Escape" })
    fireEvent.keyDown(field(), { key: "Escape" })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(2)
  })

  it("removes a deleted choice and ignores its late archive copy without redirecting Enter", async () => {
    const feed = vi.spyOn(realtime, "on")
    const task = todo({ id: "gift", title: "Gift for Ada" })
    serve({ open: [task, todo({ id: "other", title: "Gift for Ben" })] })
    const finish = holdTasks(true)
    render(<CommandPalette />)
    await act(async () => requestPalette())
    fireEvent.change(field(), { target: { value: "gift" } })
    fireEvent.pointerMove(screen.getByRole("option", { name: /Gift for Ada/ }))
    act(() => feed.mock.calls.find(([event]) => event === "TaskFeedChanged")?.[1]({
      action: "task.deleted", taskId: "GIFT", actorId: "ada", timestamp: "",
    }))
    expect(screen.queryByRole("option", { name: /Gift for Ada/ })).toBeNull()
    await act(async () => finish([{ ...task, isCompleted: true, status: "Done" }]))
    expect(screen.queryByRole("option", { name: /Gift for Ada/ })).toBeNull()
    expect(screen.getByRole("option", { name: /Gift for Ben/ })).toBeVisible()
    expect(activeOption()).toBeNull()
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(push).not.toHaveBeenCalled()
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(2)
  })

  it.each([false, true])("cancels both pending task reads on close (prepared %s)", async prepared => {
    const open = holdTasks()
    const archive = holdTasks(true)
    render(<CommandPalette />)
    if (prepared) act(() => preparePalette())
    act(() => requestPalette())
    const signals = get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos").map(([, config]) => config.signal)
    expect(signals.map(signal => signal?.aborted)).toEqual([false, false])
    fireEvent.keyDown(field(), { key: "Escape" })
    expect(signals.map(signal => signal.aborted)).toEqual([true, true])
    await act(async () => { open(openTasks()); archive(doneTasks()) })
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it("reports an incomplete search on archive failure and retries the same query", async () => {
    serve({ failDone: true })
    const user = await openPalette()
    await user.keyboard("milk")
    expect(screen.getByRole("status")).toHaveTextContent(/incomplete/i)
    expect(screen.getByText(/Completed tasks didn’t load/)).toBeVisible()
    expect(screen.queryByText(/Nothing matches|No results/)).toBeNull()
    expect(activeOption()).toBeNull()
    await user.keyboard("{Enter}")
    serve()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(activeOption()).toHaveTextContent("Buy milk"))
    expect(field()).toHaveValue("milk")
    expect(screen.getByRole("status")).toHaveTextContent(/^1 result$/)
    expect(screen.queryByText(/didn’t load/)).toBeNull()
    expect(takeCreateTaskRequest()).toBeNull()
    await user.keyboard("{Enter}")
    expect(push).toHaveBeenCalledExactlyOnceWith("/branch/d1")
  })

  it("keeps open task matches navigable on archive failure", async () => {
    serve({ failDone: true })
    const user = await openPalette()
    await user.keyboard("flights")
    expect(screen.getByRole("status")).toHaveTextContent(/1 result.*incomplete/i)
    expect(activeOption()).toHaveTextContent("Book the flights")
    await user.keyboard("{Enter}")
    expect(push).toHaveBeenCalledExactlyOnceWith("/branch/t1")
  })

  it.each(["close", "switch account"])("discards a late archive retry after %s", async action => {
    serve({ failDone: true })
    const user = await openPalette()
    serve()
    const finish = holdTasks(true)
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(get.mock.calls.filter(([url, config]) => url === "/todos/api/v1/todos" && config.params.isCompleted)).toHaveLength(2)
    if (action === "close") await user.keyboard("{Escape}")
    else act(() => useAuthStore.getState().setAuth({ userId: "other", accessToken: "other" }))
    await waitFor(() => expect(dialog()).toBeNull())
    serve({ done: [] })
    await act(async () => { requestPalette() })
    await screen.findByText("Up next")
    const taskReads = get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")
    expect(taskReads.filter(([, config]) => config.params.isCompleted)).toHaveLength(3)
    expect(taskReads.filter(([, config]) => !config.params.isCompleted)).toHaveLength(2)
    await user.keyboard("milk")
    await act(async () => finish(doneTasks()))
    expect(screen.getByRole("status")).toHaveTextContent(/^No results$/)
    expect(screen.getByText(/Nothing matches/)).toBeVisible()
    expect(screen.queryByRole("option", { name: /Buy milk/ })).toBeNull()
    expect(screen.queryByText(/didn’t load/)).toBeNull()
  })

  it("does not claim either source is searchable when both task reads fail", async () => {
    serve({ failTasks: true, failDone: true })
    const user = await openPalette()
    await user.keyboard("milk")
    expect(screen.getByText("Your tasks didn’t load. Screens and shortcuts still work.")).toBeVisible()
    expect(screen.getByRole("status")).toHaveTextContent("Search incomplete")
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    expect(activeOption()).toBeNull()
  })

  it("still navigates when the task read fails, and offers to try again", async () => {
    serve({ failTasks: true })
    const user = await openPalette()
    expect(screen.getByText(/didn’t load/)).toBeInTheDocument()
    await user.type(field(), "categor")
    expect(options()[0]).toHaveTextContent("Categories")
    const reads = get.mock.calls.length
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(reads))
    await user.keyboard("{Enter}")
    expect(push).toHaveBeenCalledWith("/categories")
  })
})

// ─── Hidden tasks ───────────────────────────────────────────────────────────

describe("CommandPalette — responsive preview", () => {
  const details = () => screen.getByRole("complementary", { name: "Details" })

  it("updates the details tab stop before the next resize notification in either direction", async () => {
    await openPalette()
    const pane = details()
    let height = 600
    const measure = vi.fn(() => height)
    Object.defineProperties(pane, {
      clientHeight: { value: 300 },
      scrollHeight: { get: measure },
    })
    fireEvent.keyDown(field(), { key: "a" })
    expect(measure).not.toHaveBeenCalled()
    fireEvent.keyDown(field(), { key: "Tab", shiftKey: true })
    expect(pane).toHaveAttribute("tabindex", "0")
    height = 300
    fireEvent.keyDown(field(), { key: "Tab" })
    expect(pane).not.toHaveAttribute("tabindex")
  })

  it("omits hidden details, mounts the current match at tablet width and returns focus on shrink", async () => {
    const changes = new EventTarget()
    const compact = {
      matches: true,
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    }
    const original = window.matchMedia
    vi.stubGlobal("matchMedia", (query: string) =>
      query === "(width < 768px)" ? compact : original(query))
    const resize = (matches: boolean) => act(() => {
      compact.matches = matches
      changes.dispatchEvent(new Event("change"))
    })
    serve({ open: [todo({ id: "a", title: "Flight home", description: "At gate 5" })] })
    const user = await openPalette()
    await user.type(field(), "flight")
    expect(dialog()?.querySelector("aside")).toBeNull()
    resize(false)
    expect(details()).toHaveTextContent("At gate 5")
    expect(field()).toHaveFocus()
    details().tabIndex = 0
    act(() => details().focus())
    expect(details()).toHaveFocus()
    resize(true)
    expect(dialog()?.querySelector("aside")).toBeNull()
    expect(field()).toHaveFocus()
    await user.keyboard(" home")
    expect(field()).toHaveValue("flight home")
    resize(false)
    expect(details()).toHaveTextContent("At gate 5")
    expect(field()).toHaveFocus()
  })
})

describe("CommandPalette — hidden tasks", () => {
  const veil = (row: HTMLElement) => row.querySelector("[data-veil]")?.getAttribute("data-veil")
  const details = () => screen.getByRole("complementary", { name: "Details" })

  it("reads hidden tasks in full, never recommends one, and finds it blurred", async () => {
    serve({ open: [...openTasks(), todo({ id: "h1", title: "Surprise party for Ada", description: "Saturday at eight", hidden: true, dueDate: day(-5) })] })
    const user = await openPalette()
    // The palette is the one reader that asks for hidden rows unredacted.
    const reads = get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")
    expect(reads.length).toBeGreaterThan(0)
    for (const [, config] of reads) expect(config.params.revealHidden).toBe(true)
    // The most overdue open task, and still not in Up next.
    expect(optionTexts().some((text) => text.includes("Surprise party"))).toBe(false)

    await user.type(field(), "surprise")
    const row = options()[0]
    expect(row).toHaveAttribute("aria-selected", "true")
    // First in a fresh list is not reaching for it: still blurred, details held back.
    expect(veil(row)).toBe("veiled")
    expect(details()).toHaveTextContent("Hidden task")
    expect(details()).not.toHaveTextContent("Saturday at eight")

    fireEvent.pointerMove(row)
    expect(veil(row)).toBe("revealed")
    expect(details()).toHaveTextContent("Saturday at eight")

    // A new question veils it again.
    await user.type(field(), " party")
    expect(veil(options()[0])).toBe("veiled")
  })

  it("reveals a hidden task reached with the arrows, and veils it when the highlight moves on", async () => {
    serve({ open: [todo({ id: "a", title: "Surprise party", hidden: true }), todo({ id: "b", title: "Surprise visit" })] })
    const user = await openPalette()
    await user.type(field(), "surprise")
    const hidden = options()[0]
    expect(veil(hidden)).toBe("veiled")
    await user.keyboard("{ArrowDown}{ArrowUp}")
    expect(activeOption()).toBe(hidden)
    expect(veil(hidden)).toBe("revealed")
    await user.keyboard("{ArrowDown}")
    expect(veil(hidden)).toBe("veiled")
  })
})

describe("CommandPalette — hidden task privacy", () => {
  function visibilityFor(task: Todo) {
    return renderHook(() => useTaskVisibility({
      viewerId: me, find: () => task, update: vi.fn(), onError: vi.fn(),
    })).result
  }

  it.each([false, true])("discards search prepared before a hide (shared %s)", async shared => {
    const task = todo({ id: "gift", userId: shared ? "friend" : me, title: "Gift for Ada", dueDate: day(-1) })
    const visibility = visibilityFor(task)
    if (shared) {
      vi.mocked(setViewerPreference).mockResolvedValueOnce({
        todoId: task.id, hiddenByViewer: true, viewerCategoryId: null, completedByViewer: null, ownerCompleted: false,
      })
    } else {
      vi.mocked(setTaskHidden).mockResolvedValueOnce({ hidden: true, categoryId: null, categoryName: null })
    }
    serve({ open: [task], done: [] })
    render(<CommandPalette />)
    await act(async () => preparePalette())
    const old = get.mock.calls.find(([url]) => url === "/todos/api/v1/todos")![1].signal
    await act(() => visibility.current.toggle(task.id))
    if (shared) expect(setViewerPreference).toHaveBeenCalledWith(task.id, { hiddenByViewer: true })
    else expect(setTaskHidden).toHaveBeenCalledWith(task.id, true)
    serve({ open: [{ ...task, hidden: true }], done: [] })
    await act(async () => requestPalette())
    expect(screen.queryByRole("option", { name: /Gift for Ada/ })).toBeNull()
    expect(old.aborted).toBe(true)
    fireEvent.change(field(), { target: { value: "gift" } })
    expect(options()[0]).toHaveAccessibleName("Hidden task. Use the arrow keys to reveal.")
  })

  it("veils a response started during a hide even if the write finishes first", async () => {
    const task = todo({ id: "gift", title: "Gift for Ada", dueDate: day(-1) })
    const visibility = visibilityFor(task)
    const write = Promise.withResolvers<Awaited<ReturnType<typeof setTaskHidden>>>()
    vi.mocked(setTaskHidden).mockReturnValueOnce(write.promise)
    let saving!: Promise<void>
    act(() => { saving = visibility.current.toggle(task.id) })
    const finish = holdTasks()
    render(<CommandPalette />)
    await act(async () => requestPalette())
    await act(async () => {
      write.resolve({ hidden: true, categoryId: null, categoryName: null })
      await saving
      finish([task, ...openTasks()])
    })
    expect(screen.queryByRole("option", { name: /Gift for Ada/ })).toBeNull()
    expect(screen.getByRole("option", { name: /Book the flights/ })).toBeInTheDocument()
    fireEvent.change(field(), { target: { value: "gift" } })
    expect(options()[0]).toHaveAccessibleName("Hidden task. Use the arrow keys to reveal.")
  })

  it("drops a pending preparation after a failed hide and allows the rolled-back task again", async () => {
    const task = todo({ id: "gift", title: "Gift for Ada", dueDate: day(-1) })
    const visibility = visibilityFor(task)
    const write = Promise.withResolvers<Awaited<ReturnType<typeof setTaskHidden>>>()
    vi.mocked(setTaskHidden).mockReturnValueOnce(write.promise)
    let saving!: Promise<void>
    act(() => { saving = visibility.current.toggle(task.id) })
    render(<CommandPalette />)
    const finish = holdTasks()
    act(() => preparePalette())
    const old = get.mock.calls.find(([url]) => url === "/todos/api/v1/todos")![1].signal
    await act(async () => {
      write.reject(new Error("offline"))
      await saving
    })
    expect(old.aborted).toBe(true)
    serve({ open: [task], done: [] })
    await act(async () => requestPalette())
    await act(async () => finish([{ ...task, hidden: true }]))
    expect(screen.getByRole("option", { name: /Gift for Ada/ })).toBeVisible()
  })

  it.each([false, true])("veils a duplicate marked hidden by a late page until a new gesture (archive %s)", async archive => {
    const task = todo({ id: "gift", title: "Gift for Ada" })
    const done = todo({ ...task, status: "Done", isCompleted: true, completedAt: instant(-1) })
    serve({ open: [task], done: [done] })
    const finish = holdTasks(archive)
    render(<CommandPalette />)
    act(() => requestPalette())
    fireEvent.change(field(), { target: { value: "gift" } })
    const visible = await screen.findByRole("option", { name: /Gift for Ada/ })
    fireEvent.pointerMove(visible)
    await act(async () => finish([{ ...(archive ? done : task), hidden: true }]))
    expect(screen.queryByRole("option", { name: /Gift for Ada/ })).toBeNull()
    const veiled = screen.getByRole("option", { name: "Hidden task. Use the arrow keys to reveal." })
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(push).not.toHaveBeenCalled()
    fireEvent.pointerMove(veiled)
    expect(activeOption()).toHaveAccessibleName(/Gift for Ada/)
  })

  it("announces only a generic hidden option until the reader reveals its title and details", async () => {
    const title = "Surprise party for Ada"
    serve({ open: [todo({ id: "secret", title, categoryName: "Private plans", hidden: true, dueDate: day(-5) })], done: [] })
    const user = await openPalette()
    await user.type(field(), "surprise")

    const row = screen.getByRole("option", { name: "Hidden task. Use the arrow keys to reveal." })
    expect(activeOption()).toBe(row)
    expect(row).toHaveAccessibleName("Hidden task. Use the arrow keys to reveal.")
    expect(screen.queryByRole("option", { name: /Surprise party|Private plans|5 days late/ })).toBeNull()
    expect(within(screen.getByRole("complementary", { name: "Details" })).queryByRole("heading", { name: title })).toBeNull()

    fireEvent.pointerMove(row)
    expect(screen.getByRole("option", { name: /Surprise party for Ada.*Private plans.*5 days late/ })).toBe(row)
    expect(within(screen.getByRole("complementary", { name: "Details" })).getByRole("heading", { name: title })).toBeInTheDocument()

    await user.type(field(), " party")
    expect(screen.getByRole("option", { name: "Hidden task. Use the arrow keys to reveal." })).toBe(row)
    expect(screen.queryByRole("option", { name: /Surprise party|Private plans|5 days late/ })).toBeNull()
  })

  it("reveals the accessible title with the arrows and hides it when the selection moves away", async () => {
    serve({ open: [todo({ id: "a", title: "Surprise party", hidden: true }), todo({ id: "b", title: "Surprise visit" })], done: [] })
    const user = await openPalette()
    await user.type(field(), "surprise")
    const row = screen.getByRole("option", { name: "Hidden task. Use the arrow keys to reveal." })

    await user.keyboard("{ArrowDown}{ArrowUp}")
    expect(activeOption()).toBe(row)
    expect(screen.getByRole("option", { name: /Surprise party/ })).toBe(row)
    await user.keyboard("{ArrowDown}")
    expect(screen.getByRole("option", { name: "Hidden task. Use the arrow keys to reveal." })).toBe(row)
    expect(screen.queryByRole("option", { name: /Surprise party/ })).toBeNull()
  })

  it("withholds previously visible tasks on reopening until a fresh hidden read arrives", async () => {
    const title = "Surprise party for Ada"
    const task = todo({ id: "secret", title, dueDate: day(-5) })
    serve({ open: [task], done: [] })
    const user = await openPalette()
    expect(screen.getByRole("option", { name: /Surprise party for Ada/ })).toBeInTheDocument()
    await user.keyboard("{Control>}k{/Control}")
    await waitFor(() => expect(dialog()).toBeNull())

    const finishRead = holdTasks()

    await user.keyboard("{Control>}k{/Control}")
    await screen.findByRole("dialog", { name: "Command palette" })
    expect(screen.queryByRole("option", { name: /Surprise party for Ada/ })).toBeNull()
    expect(screen.queryByRole("heading", { name: title })).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent("Loading tasks")
    await user.type(field(), "surprise")
    expect(screen.queryByRole("option", { name: /Surprise party for Ada/ })).toBeNull()

    await act(async () => finishRead([{ ...task, hidden: true }]))
    const row = await screen.findByRole("option", { name: "Hidden task. Use the arrow keys to reveal." })
    expect(screen.queryByRole("option", { name: /Surprise party for Ada/ })).toBeNull()
    expect(row.querySelector("[data-veil]")).toHaveAttribute("data-veil", "veiled")
    expect(screen.queryByRole("heading", { name: title })).toBeNull()
  })

  it("does not restore stale tasks after a failed reopen and keeps retry available", async () => {
    const title = "Surprise party for Ada"
    const task = todo({ id: "secret", title, dueDate: day(-5) })
    serve({ open: [task], done: [] })
    const user = await openPalette()
    expect(screen.getByRole("option", { name: /Surprise party for Ada/ })).toBeInTheDocument()
    await user.keyboard("{Control>}k{/Control}")
    await waitFor(() => expect(dialog()).toBeNull())

    serve({ failTasks: true, done: [] })
    await user.keyboard("{Control>}k{/Control}")
    await screen.findByRole("dialog", { name: "Command palette" })
    await waitFor(() => expect(screen.queryByText("Loading tasks")).toBeNull())
    expect(screen.queryByRole("option", { name: /Surprise party for Ada/ })).toBeNull()
    expect(screen.queryByRole("heading", { name: title })).toBeNull()
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument()

    serve({ open: [{ ...task, hidden: true }], done: [] })
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull())
    await user.type(field(), "surprise")
    expect(screen.getByRole("option", { name: "Hidden task. Use the arrow keys to reveal." })).toBeInTheDocument()
    expect(screen.queryByRole("option", { name: /Surprise party for Ada/ })).toBeNull()
  })
})
// ─── Narrowing ──────────────────────────────────────────────────────────────

describe("CommandPalette — narrowing", () => {
  it.each(["rename", "delete"])("applies a catalog edit to a late prepared task page (%s)", async mode => {
    setCachedCategories(CATEGORIES)
    const finish = holdTasks()
    render(<CommandPalette />)
    await act(async () => preparePalette())
    act(() => setCachedCategories(current => mode === "rename"
      ? current.map(c => c.id === "travel" ? { ...c, name: "Journeys", icon: null, color: null } : c)
      : current.filter(c => c.id !== "travel")))
    act(() => requestPalette())
    fireEvent.change(field(), { target: { value: "flights" } })
    await act(async () => finish([{ ...openTasks()[0], categoryId: "TRAVEL", userId: "ada", authorCategoryName: "Private" }]))
    const row = await screen.findByRole("option", { name: /Book the flights/ })
    expect(row).not.toHaveTextContent(/Travel|Private/)
    if (mode === "rename") expect(row).toHaveTextContent("Journeys")
    fireEvent.change(field(), { target: { value: "travel" } })
    expect(screen.queryByRole("option", { name: /Book the flights/ })).toBeNull()
    if (mode === "rename") {
      fireEvent.change(field(), { target: { value: "journeys" } })
      expect(screen.getByRole("option", { name: /Book the flights/ })).toBeVisible()
    }
    expect(get.mock.calls.filter(([url]) => url === "/todos/api/v1/todos")).toHaveLength(2)
  })

  it("keeps fresher task labels through an unrelated catalog edit", async () => {
    setCachedCategories(CATEGORIES)
    serve({ open: [{ ...openTasks()[0], categoryName: "Airfare" }] })
    const user = await openPalette()
    await user.keyboard("flights")
    act(() => setCachedCategories(current => current.filter(c => c.id !== "home")))
    expect(activeOption()).toHaveTextContent("Airfare")
  })

  it("does not infer deletion from a category missing before the catalog edit", async () => {
    setCachedCategories(CATEGORIES.filter(c => c.id !== "travel"))
    const user = await openPalette()
    await user.keyboard("flights")
    act(() => setCachedCategories(current => current.filter(c => c.id !== "home")))
    expect(activeOption()).toHaveTextContent("Travel")
  })

  it("counts a viewer category across ID casing without borrowing the author's category", async () => {
    serve({ open: [
      todo({ id: "shared", userId: "ada", title: "Flight tickets", categoryId: "TRAVEL" }),
      todo({ id: "other", userId: "ada", title: "Packing list", categoryId: null, authorCategoryName: "Travel" }),
    ], done: [] })
    const user = await openPalette()
    await user.keyboard("flight")
    expect(options()[0]).toHaveTextContent("Travel")
    await user.clear(field())
    await user.keyboard("#trav")
    expect(options()[0]).toHaveTextContent("1 open task")
    await user.keyboard("{Tab}")
    expect(optionTexts()).toEqual([expect.stringContaining("Flight tickets")])
  })

  it("does not turn a failed open list into empty category results and recovers in place", async () => {
    serve({ failTasks: true })
    const user = await openPalette()
    await user.keyboard("#trav")
    expect(options()[0]).not.toHaveTextContent("0 open tasks")
    expect(screen.queryByText("Nothing open here.")).toBeNull()
    expect(screen.getByRole("button", { name: "Tasks" })).toBeVisible()
    await user.keyboard("{Tab}")
    expect(dialog()).not.toHaveTextContent("0 open")
    expect(screen.queryByText("Nothing open here.")).toBeNull()
    serve()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByRole("option", { name: /Book the flights/ })
    expect(dialog()).toHaveTextContent("1 open")
  })

  it("waits for the open list before confirming that a category really is empty", async () => {
    const finish = holdTasks()
    const user = userEvent.setup()
    render(<CommandPalette />)
    await user.keyboard("{Control>}k{/Control}#trav")
    expect(options()[0]).not.toHaveTextContent("0 open tasks")
    expect(screen.queryByText("Nothing open here.")).toBeNull()
    await act(async () => finish([]))
    await waitFor(() => expect(options()[0]).toHaveTextContent("0 open tasks"))
    expect(screen.getByText("Nothing open here.")).toBeInTheDocument()
  })

  it("keeps the selected category and current query when its label or ID casing changes", async () => {
    setCachedCategories(CATEGORIES)
    const user = await openPalette()
    await user.keyboard("#trav{Tab}flights")
    expect(field()).toHaveAccessibleName("Search in Travel")
    expect(activeOption()).toHaveTextContent("Book the flights")
    const reads = get.mock.calls.length
    const list = screen.getByRole("listbox").parentElement!
    const preview = screen.getByRole("complementary", { name: "Details" })
    for (const pane of [list, preview]) {
      pane.scrollTop = 90
      fireEvent.scroll(pane)
    }

    act(() => setCachedCategories(current => current.map(c => c.id === "travel"
      ? { ...c, id: "TRAVEL", name: "Journeys", color: null, icon: null } : c)))

    expect(field()).toHaveAccessibleName("Search in Journeys")
    expect(field()).toHaveValue("flights")
    expect(field()).toHaveFocus()
    expect(screen.getByRole("button", { name: "Stop narrowing to Journeys" })).toBeVisible()
    expect(activeOption()).toHaveTextContent("Book the flights")
    expect(get.mock.calls).toHaveLength(reads)
    expect([list.scrollTop, preview.scrollTop]).toEqual([90, 90])
    await user.keyboard("{Enter}")
    expect(push).toHaveBeenCalledWith("/branch/t1")
  })

  it("wraps Tab in a narrowed search without landing on the pointer-only chip", async () => {
    const user = await openPalette()
    await user.keyboard("#trav{Tab}")
    expect(field()).toHaveAccessibleName("Search in Travel")
    const back = screen.getByRole("button", { name: "All results" })
    await user.tab({ shift: true })
    expect(back).toHaveFocus()
    await user.tab()
    expect(field()).toHaveFocus()
  })

  it("limits the search with # and narrows into a category with Tab", async () => {
    const user = await openPalette()
    await user.type(field(), "#trav")
    expect(screen.getByRole("button", { name: "Categories, 1 result" })).toHaveAttribute("aria-pressed", "true")
    expect(options()[0]).toHaveTextContent("Travel")
    await user.keyboard("{Tab}")
    expect(field()).toHaveValue("")
    expect(field()).toHaveFocus()
    expect(field()).toHaveAccessibleName("Search in Travel")
    expect(optionTexts()).toEqual([expect.stringContaining("Book the flights")])
    // Inside a category its name is not repeated on every row.
    expect(options()[0]).not.toHaveTextContent("Travel")
    await user.keyboard("{Backspace}")
    expect(screen.queryByRole("button", { name: "Stop narrowing to Travel" })).toBeNull()
    expect(screen.getByText("Up next")).toBeInTheDocument()
  })

  it("narrows to a person with @ and Enter, and back out with the bar", async () => {
    const user = await openPalette()
    await user.type(field(), "@ada")
    expect(options()[0]).toHaveTextContent("Ada Lovelace")
    await user.keyboard("{Enter}")
    const texts = optionTexts()
    expect(texts).toHaveLength(2)
    expect(texts.join(" ")).toContain("from Ada Lovelace")
    expect(texts.join(" ")).toContain("with Ada Lovelace")
    await user.click(screen.getByRole("button", { name: "All results" }))
    expect(screen.getByText("Up next")).toBeInTheDocument()
  })

  it("shows a consistent friend count and name across differently cased IDs", async () => {
    serve({
      friends: [{ ...FRIENDS[0], id: "AdA" }],
      open: [
        todo({ id: "mine", title: "Plan route", sharedWithUserIds: ["ADA"], workerUserIds: ["ada"] }),
        todo({ id: "theirs", title: "Check seats", userId: "Ada" }),
      ],
    })
    const user = await openPalette()
    await user.type(field(), "@ada")
    expect(options()[0]).toHaveTextContent("2 shared tasks")
    await user.keyboard("{Enter}")
    const texts = optionTexts()
    expect(texts).toHaveLength(2)
    expect(texts.join(" ")).toContain("from Ada Lovelace")
    expect(texts.join(" ")).toContain("with Ada Lovelace")
  })

  it("searches inside the scope, and can still create", async () => {
    const user = await openPalette()
    await user.type(field(), "#trav")
    await user.keyboard("{Tab}")
    await user.type(field(), "insurance")
    expect(optionTexts()).toEqual([expect.stringContaining("Create task “insurance”")])
    await user.click(screen.getByRole("button", { name: "Stop narrowing to Travel" }))
    expect(options()[0]).toHaveTextContent("Renew the household insurance policy")
  })

  it("hands the tab back its say when one is chosen over an operator", async () => {
    const user = await openPalette()
    await user.type(field(), "#trav")
    await user.click(screen.getByRole("button", { name: /^Tasks/ }))
    expect(field()).toHaveValue("trav")
    expect(screen.getByRole("button", { name: "Tasks, 1 result" })).toHaveAttribute("aria-pressed", "true")
  })

  it("explains an empty tab", async () => {
    serve({ friends: [] })
    const user = await openPalette()
    await user.click(screen.getByRole("button", { name: "People" }))
    expect(screen.getByText("No friends yet")).toBeInTheDocument()
  })
})
