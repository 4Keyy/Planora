import { act, render, screen, waitFor, within } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { useReducedMotion } from "framer-motion"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { Navbar } from "@/components/layout/navbar"
import { OPEN_PALETTE_EVENT } from "@/components/command-palette"
import { listenForPalette } from "@/components/command-palette/request"
import { api } from "@/lib/api"
import { clearCsrfToken } from "@/lib/csrf"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"

const routerMocks = vi.hoisted(() => ({
  push: vi.fn(),
  prefetch: vi.fn(),
  pathname: "/dashboard",
}))

vi.mock("framer-motion", async importOriginal => {
  const actual = await importOriginal<typeof import("framer-motion")>()
  return { ...actual, useReducedMotion: vi.fn(actual.useReducedMotion) }
})

vi.mock("next/navigation", () => ({
  usePathname: () => routerMocks.pathname,
  useRouter: () => ({
    push: routerMocks.push,
    prefetch: routerMocks.prefetch,
  }),
}))

vi.mock("@/lib/csrf", async () => {
  const actual = await vi.importActual<typeof import("@/lib/csrf")>("@/lib/csrf")
  return {
    ...actual,
    clearCsrfToken: vi.fn(),
  }
})

describe("Navbar", () => {
  beforeEach(() => {
    routerMocks.push.mockClear()
    routerMocks.prefetch.mockClear()
    routerMocks.pathname = "/dashboard"
    vi.mocked(clearCsrfToken).mockClear()
    vi.spyOn(api, "post").mockResolvedValue({ data: {} })
    vi.spyOn(api, "get").mockResolvedValue({ data: [] })
    useToastStore.setState({ toasts: [] })
    useAuthStore.setState({
      user: {
        userId: "user-1",
        email: "ada@example.com",
        firstName: "Ada",
        lastName: "Lovelace",
      },
      accessToken: "access-token",
      isAuthenticated: true,
      hasRestoredSession: true,
    })
  })

  const tabs = () => within(screen.getByTestId("navbar-desktop"))

  it("links the wordmark to the dashboard", () => {
    render(<Navbar />)
    expect(screen.getByRole("link", { name: "Planora, go to dashboard" })).toHaveAttribute("href", "/dashboard")
  })

  it("shows the three destinations without any hover, and marks the current one", () => {
    // They used to appear only while the pointer hovered over a pill — invisible on a
    // desktop until you went looking, and never shown to a keyboard user at all.
    routerMocks.pathname = "/tasks/completed"
    render(<Navbar />)
    const links = tabs().getAllByRole("link")
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/dashboard", "/tasks", "/categories"])
    expect(tabs().getByRole("link", { name: "Tasks" })).toHaveAttribute("aria-current", "page")
    expect(tabs().getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current")
  })

  it("renders user initials in the avatar button once mounted", async () => {
    render(<Navbar />)
    await waitFor(() => expect(screen.getAllByText("AL").length).toBeGreaterThan(0))
  })

  it("opens the account menu with the right attributes and the person's details", async () => {
    const user = userEvent.setup()
    render(<Navbar />)

    const trigger = await screen.findByRole("button", { name: /User menu for Ada Lovelace/i })
    // A disclosure, not an ARIA menu: two plain buttons need no arrow-key contract.
    expect(trigger).not.toHaveAttribute("aria-haspopup")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveAttribute("aria-controls", "navbar-account")

    await user.click(trigger)
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    const menu = document.getElementById("navbar-account") as HTMLElement
    expect(within(menu).getByText("Ada Lovelace")).toBeInTheDocument()
    expect(within(menu).getByText("ada@example.com")).toBeInTheDocument()
  })

  it("warms the workspace route on keyboard intent and identifies the open profile", async () => {
    routerMocks.pathname = "/profile"
    const user = userEvent.setup()
    render(<Navbar />)
    await user.click(await screen.findByRole("button", { name: /User menu for Ada/ }))
    const menu = within(document.getElementById("navbar-account")!)
    expect(routerMocks.prefetch).not.toHaveBeenCalledWith("/chats", expect.anything())
    act(() => menu.getByRole("link", { name: "Chats" }).focus())
    expect(routerMocks.prefetch).toHaveBeenCalledWith("/chats", { kind: "full" })
    expect(menu.getByRole("button", { name: "Profile" })).toHaveAttribute("aria-current", "page")
    expect(routerMocks.push).not.toHaveBeenCalled()
  })

  it("navigates to the profile from the account menu", async () => {
    const user = userEvent.setup()
    render(<Navbar />)
    expect(routerMocks.prefetch).not.toHaveBeenCalled()
    await user.click(await screen.findByRole("button", { name: /Ada Lovelace/i }))
    // The whole route is fetched as the menu opens, so the press renders the page at once
    // instead of holding its loading state up.
    expect(routerMocks.prefetch).toHaveBeenCalledWith("/profile", { kind: "full" })
    await user.click(screen.getByRole("button", { name: "Profile" }))
    expect(routerMocks.push).toHaveBeenCalledWith("/profile")
  })

  it("signs out through the API, clears local auth and CSRF, and redirects", async () => {
    const user = userEvent.setup()
    render(<Navbar />)
    await user.click(await screen.findByRole("button", { name: /Ada Lovelace/i }))
    await user.click(screen.getByRole("button", { name: "Sign out" }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/auth/api/v1/auth/logout", undefined, { signal: expect.any(AbortSignal) }))
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(clearCsrfToken).toHaveBeenCalledOnce()
    expect(useToastStore.getState().toasts[0]).toMatchObject({ type: "success", title: "Signed out" })
    expect(routerMocks.push).toHaveBeenCalledWith("/auth/login")
  })

  it("still clears local state when the logout call fails", async () => {
    vi.spyOn(api, "post").mockRejectedValueOnce(new Error("offline"))
    const user = userEvent.setup()
    render(<Navbar />)
    await user.click(await screen.findByRole("button", { name: /Ada Lovelace/i }))
    await user.click(screen.getByRole("button", { name: "Sign out" }))
    await waitFor(() => expect(useAuthStore.getState().isAuthenticated).toBe(false))
    expect(routerMocks.push).toHaveBeenCalledWith("/auth/login")
    expect(useToastStore.getState().toasts[0]).toMatchObject({ type: "warning", title: "Signed out locally" })
    expect(clearCsrfToken).toHaveBeenCalledOnce()
  })

  it.each(["user-1", "user-2"])("leaves a replacement session for %s alone when an old logout settles", async (userId) => {
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.post).mockReturnValueOnce(pending.promise)
    const user = userEvent.setup()
    render(<Navbar />)
    await user.click(await screen.findByRole("button", { name: /Ada Lovelace/i }))
    await user.click(screen.getByRole("button", { name: "Sign out" }))
    expect(api.post).toHaveBeenCalledOnce()
    await act(async () => {
      advanceSessionEpoch()
      useAuthStore.setState({
        user: { ...useAuthStore.getState().user!, userId },
        accessToken: "replacement",
      })
      if (userId === "user-1") pending.resolve({ data: {} })
      else pending.reject(new Error("offline"))
    })
    expect(useAuthStore.getState().accessToken).toBe("replacement")
    expect(clearCsrfToken).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts).toEqual([])
    expect(routerMocks.push).not.toHaveBeenCalled()
  })

  it("coalesces repeated sign out attempts during a pending logout", async () => {
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.post).mockReturnValueOnce(pending.promise)
    const user = userEvent.setup()
    render(<Navbar />)
    for (let i = 0; i < 2; i++) {
      await user.click(await screen.findByRole("button", { name: /Ada Lovelace/i }))
      await user.click(screen.getByRole("button", { name: "Sign out" }))
    }
    await act(async () => pending.resolve({ data: {} }))
    expect(api.post).toHaveBeenCalledOnce()
    expect(routerMocks.push).toHaveBeenCalledOnce()
  })

  it.each([/Ada Lovelace/i, /Open menu/])("folds %s when keyboard focus moves to another bar control", async name => {
    const user = userEvent.setup()
    render(<Navbar />)
    const trigger = await screen.findByRole("button", { name })
    await user.click(trigger)
    const bell = screen.getByRole("button", { name: /^Notifications/ })
    act(() => bell.focus())
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(bell).toHaveFocus()
  })

  it("gives search a durable return target when opened from an account action", async () => {
    const user = userEvent.setup()
    render(<Navbar />)
    const trigger = await screen.findByRole("button", { name: /Ada Lovelace/i })
    await user.click(trigger)
    act(() => screen.getByRole("button", { name: "Sign out" }).focus())
    const capture = vi.fn(() => document.activeElement)
    const stop = listenForPalette(capture)
    try {
      await user.keyboard("{Control>}k{/Control}")
      expect(capture).toHaveReturnedWith(trigger)
    } finally {
      stop()
    }
  })

  it("closes the account menu when keyboard focus reaches the next page control", async () => {
    const user = userEvent.setup()
    render(<><Navbar /><button>Next section</button></>)
    const trigger = await screen.findByRole("button", { name: /Ada Lovelace/i })
    await user.click(trigger)
    act(() => screen.getByRole("button", { name: "Sign out" }).focus())
    act(() => screen.getByRole("button", { name: "Next section" }).focus())
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("button", { name: "Next section" })).toHaveFocus()
  })

  it("closes the account menu on an outside click, and on Escape with focus returned", async () => {
    const user = userEvent.setup()
    render(<Navbar />)
    const trigger = await screen.findByRole("button", { name: /Ada Lovelace/i })

    await user.click(trigger)
    await user.click(document.body)
    await waitFor(() => expect(document.getElementById("navbar-account")).toBeNull())

    await user.click(trigger)
    await user.keyboard("{Escape}")
    await waitFor(() => expect(document.getElementById("navbar-account")).toBeNull())
    expect(trigger).toHaveFocus()
  })

  it("keeps cached identity and account actions private until the session is verified", async () => {
    const user = userEvent.setup()
    useAuthStore.setState({ isAuthenticated: false, accessToken: undefined, hasRestoredSession: false })
    render(<Navbar />)
    const menu = screen.getByRole("button", { name: /User menu for/ })
    expect(menu).not.toHaveAccessibleName(/Ada/)
    expect(menu).toBeDisabled()
    expect(screen.queryAllByText("AL")).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Open menu" }))
    const sheet = within(screen.getByTestId("navbar-mobile"))
    expect(sheet.queryByText("ada@example.com")).toBeNull()
    expect(sheet.getByRole("button", { name: "Sign out" })).toBeDisabled()
    expect(sheet.getByRole("button", { name: "Profile" })).toBeDisabled()
    act(() => useAuthStore.setState({
      user: { userId: "other", firstName: "Sam", lastName: "Lee", email: "sam@example.com" },
      isAuthenticated: true, hasRestoredSession: true, accessToken: "restored",
    }))
    expect(menu).toBeEnabled()
    expect(menu).toHaveAccessibleName(/Sam Lee/)
    expect(sheet.getByText("sam@example.com")).toBeVisible()
    expect(sheet.getByRole("button", { name: "Sign out" })).toBeEnabled()
  })

  it("keeps the search trigger busy until the viewer is known", () => {
    useAuthStore.setState({ isAuthenticated: false })
    render(<Navbar />)
    const search = screen.getByRole("button", { name: "Search" })
    expect(search).toBeDisabled()
    expect(search).toHaveAttribute("aria-busy", "true")
  })

  it("opens the command palette from the search button", async () => {
    const user = userEvent.setup()
    const received: Event[] = []
    const listener = (e: Event) => received.push(e)
    window.addEventListener(OPEN_PALETTE_EVENT, listener)
    render(<Navbar />)
    // One button at every width: the droplet shows its ⌘K hint beside the icon from lg.
    const search = screen.getByRole("button", { name: "Search" })
    expect(search).toHaveAttribute("aria-keyshortcuts")
    search.getBoundingClientRect = () => ({ top: 22, left: 834, width: 98, height: 44, right: 932, bottom: 66, x: 834, y: 22, toJSON: () => ({}) })
    await user.click(search)
    expect(received).toHaveLength(1)
    // The palette grows out of the button, so the request says where the button is.
    expect((received[0] as CustomEvent).detail).toEqual({ origin: { top: 22, left: 834, width: 98, height: 44 }, from: search })
    window.removeEventListener(OPEN_PALETTE_EVENT, listener)
  })

  it("hydrates without changing button attributes when the browser requests reduced motion", () => {
    useAuthStore.setState({ user: undefined, accessToken: undefined, isAuthenticated: false, hasRestoredSession: false })
    const preference = vi.mocked(useReducedMotion).mockReturnValue(null)
    const errors = vi.spyOn(console, "error")
    try {
      const container = document.createElement("div")
      container.innerHTML = renderToString(<Navbar />)
      document.body.appendChild(container)
      preference.mockReturnValue(true)
      render(<Navbar />, { container, hydrate: true })
      expect(errors.mock.calls.some(args => /hydrat/i.test(String(args[0])))).toBe(false)
      expect(within(container).getByRole("button", { name: "Open menu" })).toBeEnabled()
      expect(within(container).getByRole("button", { name: "Search" })).toBeDisabled()
    } finally {
      preference.mockReset()
      errors.mockRestore()
    }
  })

  it("enables the bell and phone menu after hydration while the session is still pending", async () => {
    useAuthStore.setState({ user: undefined, accessToken: undefined, isAuthenticated: false, hasRestoredSession: false })
    const container = document.createElement("div")
    container.innerHTML = renderToString(<Navbar />)
    const toggle = within(container).getByRole("button", { name: "Open menu" })
    const bell = within(container).getByRole("button", { name: /^Notifications/ })
    expect(toggle).toBeDisabled()
    expect(bell).toBeDisabled()
    document.body.appendChild(container)
    render(<Navbar />, { container, hydrate: true })
    expect(toggle).toBeEnabled()
    expect(bell).toBeEnabled()
    await userEvent.setup().click(bell)
    expect(bell).toHaveAttribute("aria-expanded", "true")
    await userEvent.setup().click(toggle)
    expect(bell).toHaveAttribute("aria-expanded", "false")
    const sheet = within(await screen.findByTestId("navbar-mobile"))
    expect(sheet.getByRole("link", { name: "Tasks" })).toHaveAttribute("href", "/tasks")
    expect(sheet.getByRole("button", { name: "Sign out" })).toBeDisabled()
  })

  it("opens a sheet with the destinations and account actions on a phone", async () => {
    const user = userEvent.setup()
    render(<Navbar />)
    expect(screen.queryByTestId("navbar-mobile")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Open menu" }))
    const sheet = within(await screen.findByTestId("navbar-mobile"))
    expect(sheet.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page")
    expect(sheet.getByRole("link", { name: "Tasks" })).toHaveAttribute("href", "/tasks")
    expect(sheet.getByRole("link", { name: "Categories" })).toHaveAttribute("href", "/categories")
    expect(sheet.getByRole("button", { name: "Profile" })).toBeInTheDocument()
    expect(sheet.getByRole("button", { name: "Sign out" })).toBeInTheDocument()

    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByTestId("navbar-mobile")).toBeNull())
    // Focus returns to the toggle rather than falling to <body> with the unmounted sheet.
    expect(screen.getByRole("button", { name: "Open menu" })).toHaveFocus()
  })

  it("floats as a droplet: a fixed capsule, its glass on a layer of its own", () => {
    const { container } = render(<Navbar />)
    const header = container.querySelector("header") as HTMLElement
    expect(header.parentElement).toHaveClass("fixed")
    // The blur is on a child layer, never on the header: backdrop-filter would make the
    // header the containing block of the menus' fixed descendants.
    expect(header.className).not.toContain("backdrop-blur")
    expect(header.querySelector('[aria-hidden="true"].backdrop-blur-xl')).not.toBeNull()
  })

  it("marks the current page with the ink drop", () => {
    routerMocks.pathname = "/categories"
    render(<Navbar />)
    const current = tabs().getByRole("link", { name: "Categories" })
    expect(current).toHaveClass("text-paper")
    expect(tabs().getByRole("link", { name: "Tasks" })).toHaveClass("text-ink-muted")
  })

  it("keeps one popover open at a time: the bell closes the phone sheet", async () => {
    const user = userEvent.setup()
    render(<Navbar />)
    await user.click(screen.getByRole("button", { name: "Open menu" }))
    expect(await screen.findByTestId("navbar-mobile")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /^Notifications/ }))
    await waitFor(() => expect(screen.queryByTestId("navbar-mobile")).toBeNull())
    expect(screen.getByRole("dialog", { name: "Notifications" })).toBeInTheDocument()
  })
})
