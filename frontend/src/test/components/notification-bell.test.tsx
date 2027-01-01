import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react"
import { NotificationBell } from "@/components/notifications/notification-bell"
import { useNotificationStore, type AppNotification } from "@/store/notifications"
import { useAuthStore } from "@/store/auth"
import { realtime } from "@/lib/realtime/client"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))

const TASK = "11111111-1111-1111-1111-111111111111"

function item(over: Partial<AppNotification> = {}): AppNotification {
  return {
    id: over.id ?? crypto.randomUUID(),
    userId: "u",
    taskId: over.taskId ?? TASK,
    actorId: "a",
    type: over.type ?? "comment.added",
    title: over.title ?? "New message",
    message: over.message ?? "Hello",
    occurredOn: over.occurredOn ?? new Date().toISOString(),
    isRead: over.isRead ?? false,
  }
}

const loadList = vi.fn(async () => {})
const markAllRead = vi.fn(async () => {})
const markRead = vi.fn(async () => {})

function seed(over: Partial<ReturnType<typeof useNotificationStore.getState>> = {}) {
  useNotificationStore.setState({
    items: [],
    perTask: {},
    totalUnread: 0,
    listLoaded: false,
    listStatus: "ready",
    hasOlder: false,
    hasNewer: false,
    seen: new Set<string>(),
    loadList,
    markAllRead,
    markRead,
    ...over,
  })
}

describe("NotificationBell", () => {
  beforeEach(() => {
    useAuthStore.setState({ isAuthenticated: true, user: { userId: "u", email: "u@example.test", firstName: "Me", lastName: "Test" } })
    push.mockClear()
    loadList.mockClear()
    markAllRead.mockClear()
    markRead.mockClear()
    seed()
  })
  afterEach(() => vi.restoreAllMocks())

  it("shows the bell with no badge when nothing is unread", () => {
    render(<NotificationBell />)
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument()
  })

  it("loads an already open bell once the session is restored", () => {
    useAuthStore.setState({ isAuthenticated: false })
    render(<NotificationBell />)
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    expect(loadList).not.toHaveBeenCalled()
    act(() => useAuthStore.setState({ isAuthenticated: true }))
    expect(loadList).toHaveBeenCalledOnce()
    act(() => useAuthStore.setState({ accessToken: "refreshed" }))
    expect(loadList).toHaveBeenCalledOnce()
  })

  it("requests reconciliation even when the first response is still in flight", () => {
    const unsubscribe = vi.fn()
    const resync = vi.spyOn(realtime, "onResync").mockReturnValue(unsubscribe)
    render(<NotificationBell />)
    expect(resync).not.toHaveBeenCalled()
    const bell = screen.getByRole("button", { name: "Notifications" })
    fireEvent.click(bell)
    expect(resync).toHaveBeenCalledOnce()
    const reconnect = resync.mock.calls[0][0]
    act(() => useNotificationStore.setState({ listStatus: "loading" }))
    act(reconnect)
    expect(loadList).toHaveBeenCalledTimes(2)
    expect(loadList).toHaveBeenLastCalledWith("resync")
    fireEvent.click(bell)
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it("only offers available directions and requests the chosen notification page", () => {
    seed({ items: [item()], hasOlder: true, hasNewer: true })
    render(<NotificationBell />)
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    fireEvent.click(screen.getByRole("button", { name: "Older notifications" }))
    expect(loadList).toHaveBeenLastCalledWith("older")
    fireEvent.click(screen.getByRole("button", { name: "Newer notifications" }))
    expect(loadList).toHaveBeenLastCalledWith("newer")
  })

  it("shows the unread count, capping at 99+", () => {
    seed({ totalUnread: 150 })
    render(<NotificationBell />)
    expect(screen.getByRole("button", { name: /150 unread/ })).toBeInTheDocument()
    expect(screen.getByText("99+")).toBeInTheDocument()
  })

  it("opens the dropdown and lazily loads the list", async () => {
    render(<NotificationBell />)
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    await waitFor(() => expect(loadList).toHaveBeenCalled())
    expect(screen.getByText("Notifications")).toBeInTheDocument()
    expect(screen.getByText(/all caught up/i)).toBeInTheDocument()
  })

  it.each(["idle", "loading", "ready", "error"] as const)("never claims unread items are cleared when the list is %s", listStatus => {
    seed({ totalUnread: 2, listStatus })
    render(<NotificationBell />)
    fireEvent.click(screen.getByRole("button", { name: /2 unread/ }))
    expect(screen.queryByText(/all caught up/i)).not.toBeInTheDocument()
    if (listStatus === "loading" || listStatus === "idle") {
      expect(screen.getByRole("status")).toHaveTextContent("Loading notifications")
    } else {
      fireEvent.click(screen.getByRole("button", { name: "Retry notifications" }))
      expect(loadList).toHaveBeenCalledTimes(2)
    }
  })

  it("keeps the previous rows available after a failed refresh", () => {
    seed({ items: [item({ title: "Keep me" })], listStatus: "error" })
    render(<NotificationBell />)
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    expect(screen.getByText("Keep me")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Retry notifications" })).toBeInTheDocument()
  })

  it("routes to a notification's branch and marks it read on click", async () => {
    seed({ totalUnread: 1, items: [item({ id: "n1", title: "Reply to you", taskId: TASK })] })
    render(<NotificationBell />)
    fireEvent.click(screen.getByRole("button", { name: /1 unread/ }))
    fireEvent.click(await screen.findByText("Reply to you"))
    expect(markRead).toHaveBeenCalledWith(["n1"])
    expect(push).toHaveBeenCalledWith(`/branch/${TASK}`)
  })

  it("exposes the unread dot as a description until the row is read", () => {
    const row = item({ title: "Shared with you" })
    seed({ totalUnread: 1, items: [row] })
    render(<NotificationBell />)
    fireEvent.click(screen.getByRole("button", { name: /1 unread/ }))
    const button = screen.getByRole("button", { name: /Shared with you/ })
    expect(button).toHaveAccessibleDescription("Unread")
    act(() => seed({ items: [{ ...row, isRead: true }] }))
    expect(button).toBeInTheDocument()
    expect(button).not.toHaveAccessibleDescription()
  })

  it("marks everything read from the header", async () => {
    seed({ totalUnread: 2, items: [item(), item()] })
    render(<NotificationBell />)
    fireEvent.click(screen.getByRole("button", { name: /2 unread/ }))
    fireEvent.click(await screen.findByText("Mark all read"))
    expect(markAllRead).toHaveBeenCalled()
  })

  it.each([true, false])("keeps keyboard focus after Mark all read disappears (rows: %s)", hasRows => {
    seed({ totalUnread: 1, items: hasRows ? [item()] : [], listStatus: hasRows ? "ready" : "loading" })
    markAllRead.mockImplementationOnce(async () => {
      useNotificationStore.setState({ totalUnread: 0 })
    })
    render(<NotificationBell />)
    const bell = screen.getByRole("button", { name: /1 unread/ })
    fireEvent.click(bell)
    const action = screen.getByRole("button", { name: "Mark all read" })
    action.focus()
    fireEvent.click(action)
    expect(action).not.toBeInTheDocument()
    expect(hasRows ? screen.getByRole("button", { name: /New message/ }) : bell).toHaveFocus()
    expect(bell).toHaveAttribute("aria-expanded", "true")
  })

  it("returns focus to the bell when opening a notification without a task", () => {
    seed({ items: [item({ id: "general", taskId: "00000000-0000-0000-0000-000000000000" })] })
    render(<NotificationBell />)
    const bell = screen.getByRole("button", { name: "Notifications" })
    fireEvent.click(bell)
    const panel = screen.getByRole("dialog")
    const row = screen.getByRole("button", { name: /New message/ })
    row.focus()
    fireEvent.click(row)
    expect(markRead).toHaveBeenCalledWith(["general"])
    expect(push).not.toHaveBeenCalled()
    expect(bell).toHaveFocus()
    expect(panel).toHaveAttribute("inert")
  })

  it("does not scroll a history page back to the first row when clearing the badge", () => {
    seed({ totalUnread: 1, items: [item()], hasNewer: true })
    markAllRead.mockImplementationOnce(async () => {
      useNotificationStore.setState({ totalUnread: 0 })
    })
    render(<NotificationBell />)
    const bell = screen.getByRole("button", { name: /1 unread/ })
    fireEvent.click(bell)
    const list = screen.getByRole("dialog").querySelector<HTMLElement>("[aria-busy]")!
    list.scrollTop = 90
    const action = screen.getByRole("button", { name: "Mark all read" })
    action.focus()
    fireEvent.click(action)
    expect(list.scrollTop).toBe(90)
    expect(bell).toHaveFocus()
  })

  it("keeps the bell open through composition but closes when focus leaves the list", () => {
    seed({ totalUnread: 1, items: [item({ title: "Shared with you" })] })
    render(<><NotificationBell /><button>Next section</button></>)
    const trigger = screen.getByRole("button", { name: /1 unread/ })
    fireEvent.click(trigger)
    const row = screen.getByRole("button", { name: /Shared with you/ })
    act(() => row.focus())
    fireEvent.keyDown(row, { key: "Escape", isComposing: true })
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(trigger).toHaveAttribute("aria-controls", screen.getByRole("dialog").id)
    const next = screen.getByRole("button", { name: "Next section" })
    act(() => next.focus())
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(next).toHaveFocus()
  })

  it("closes on Escape", async () => {
    render(<NotificationBell />)
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
    expect(await screen.findByText("Notifications")).toBeInTheDocument()
    fireEvent.keyDown(document, { key: "Escape" })
    await waitFor(() => expect(screen.queryByText(/all caught up/i)).not.toBeInTheDocument())
  })
})
