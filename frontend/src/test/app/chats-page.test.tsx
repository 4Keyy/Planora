import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Chats from "@/app/(app)/chats/page"
import {
  getChats, getMessages, getSharedTasks, markChatRead, removeMessage, sendMessage,
  type ChatMessage, type ChatPage,
} from "@/lib/chats"
import { api } from "@/lib/api"
import { useFeedSync } from "@/lib/realtime/hooks"
import { useFriendList } from "@/hooks/use-friends"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"

vi.mock("@/lib/chats", async original => ({
  ...await original<typeof import("@/lib/chats")>(), getChats: vi.fn(), getMessages: vi.fn(),
  getSharedTasks: vi.fn(), markChatRead: vi.fn(), removeMessage: vi.fn(), sendMessage: vi.fn(),
}))
vi.mock("@/hooks/use-friends", () => ({ useFriendList: vi.fn() }))
vi.mock("@/lib/realtime/hooks", () => ({ useFeedSync: vi.fn() }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(location.search) }))
const self = "00000000-0000-4000-8000-000000000001"
const other = "00000000-0000-4000-8000-000000000002"
const id = "00000000-0000-4000-8000-000000000003"
const task = { id, displayTitle: "Draft" }
const friend = { id: other, firstName: "Jo", lastName: "Smith", email: "jo@example.test", friendsSince: "2026-03-08" }
const createdAtUtc = "2026-03-08T11:00:00Z"
const message = (patch?: Partial<ChatMessage>): ChatMessage => ({
  id, seq: 1, senderId: other, body: "**Hello**", createdAtUtc, replyToSeq: null, rootSeq: 1,
  kind: "text", task: null, deleted: false, ...patch,
})
const context = "private-chat-context"
const result = (row = message()): ChatPage => ({ context, items: [row], hasMore: false, lastSeq: row.seq, readThroughSeq: 0 })
const read = vi.mocked(getMessages)
const send = vi.mocked(sendMessage)
const button = (name: string) => screen.findByRole("button", { name })
const textbox = () => screen.findByRole("textbox", { name: "Message" })
beforeEach(() => {
  history.replaceState(null, "", "/chats?friendId=" + other)
  useAuthStore.setState({
    user: { userId: self, email: "alex@example.test", firstName: "Alex", lastName: "T" },
    isAuthenticated: true,
  })
  vi.mocked(useFriendList).mockReturnValue({ friends: [friend], friendStatus: "ready", retryFriends: vi.fn() })
  vi.mocked(getChats).mockResolvedValue({
    items: [{ friendId: other, unread: 2, lastAtUtc: createdAtUtc, lastSeq: 3 }], nextCursor: null,
  })
  read.mockResolvedValue(result())
  send.mockResolvedValue({ id, seq: 2, replayed: false })
  vi.mocked(getSharedTasks).mockResolvedValue({ tasks: [task], more: false })
  vi.mocked(markChatRead).mockResolvedValue(1)
})
afterEach(() => {
  cleanup()
  history.replaceState(null, "", "/chats")
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

describe("private conversations", () => {
  it("lists unread counts without opening histories", async () => {
    history.replaceState(null, "", "/chats")
    render(<Chats />)
    const item = await screen.findByRole("link", { name: /Jo Smith.*2 unread/ })
    expect(item).toHaveAttribute("href", "/chats?friendId=" + other)
    expect(screen.getByRole("link", { name: "Manage friends" })).toHaveAttribute("href", "/profile#friends")
    expect(getMessages).not.toHaveBeenCalled()
  })

  it("limits the unread filter to loaded friends and supports fetching older summaries", async () => {
    history.replaceState(null, "", "/chats")
    vi.mocked(getChats).mockResolvedValueOnce({ items: [], nextCursor: "earlier" })
    render(<Chats />)
    const filter = await button("Unread only")
    await waitFor(() => expect(filter).toBeEnabled())
    fireEvent.click(filter)
    expect(await screen.findByText(/Showing loaded conversations/)).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /Jo Smith/ })).toBeNull()
    fireEvent.click(await button("Show more"))
    expect(await screen.findByRole("link", { name: /Jo Smith.*2 unread/ })).toBeInTheDocument()
    expect(getChats).toHaveBeenLastCalledWith(expect.any(AbortSignal), "earlier")
    expect(getMessages).not.toHaveBeenCalled()
  })

  it("keeps a draft and command ID during a shared cache refresh but drops both on removal", async () => {
    const friends = vi.mocked(useFriendList)
    const refresh = (friendStatus: "loading" | "ready" | "error", list = [friend]) =>
      friends.mockReturnValue({ friends: list, friendStatus, retryFriends: vi.fn() })
    const post = Promise.withResolvers<Awaited<ReturnType<typeof sendMessage>>>()
    send.mockImplementationOnce(() => post.promise)
    const view = render(<Chats />)
    const field = await textbox()
    fireEvent.change(field, { target: { value: "Only this friend" } })
    refresh("loading")
    view.rerender(<Chats />)
    expect(await textbox()).toBe(field)
    expect(field).toHaveValue("Only this friend")
    refresh("ready")
    view.rerender(<Chats />)
    fireEvent.click(await button("Send"))
    refresh("loading")
    view.rerender(<Chats />)
    expect(send.mock.calls[0][2].aborted).toBe(false)
    await act(async () => post.reject(new Error("lost receipt")))
    refresh("error")
    view.rerender(<Chats />)
    expect(await button("Retry send")).toBeEnabled()
    refresh("ready")
    view.rerender(<Chats />)
    send.mockRejectedValueOnce(new Error("still unknown"))
    fireEvent.click(await button("Retry send"))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1])
    expect(read).toHaveBeenCalledTimes(1)
    refresh("ready", [])
    view.rerender(<Chats />)
    expect(screen.queryByRole("textbox")).toBeNull()
    refresh("ready")
    view.rerender(<Chats />)
    expect(await textbox()).toHaveValue("")
    expect(screen.queryByRole("button", { name: "Retry send" })).toBeNull()
    expect(read).toHaveBeenLastCalledWith(self, other, {}, expect.any(AbortSignal), undefined)
  })

  it.each([true, false])("verifies the off-page thread root under the current binding · deleted %s", async deleted => {
    const rows = Array.from({ length: 30 }, (_, i) => message({
      seq: i + 2, id: "message-" + i, replyToSeq: 1, body: "Visible reply " + (i + 2),
    }))
    read.mockResolvedValueOnce(result())
      .mockResolvedValueOnce({ ...result(), items: rows, hasMore: true, lastSeq: 31 })
      .mockResolvedValueOnce(result(message({ deleted, body: deleted ? "" : "Root" })))
    render(<Chats />)
    fireEvent.click(await button("View thread"))
    fireEvent.change(await textbox(), { target: { value: "Follow-up" } })
    expect(read).toHaveBeenLastCalledWith(self, other, { threadSeq: 1, beforeSeq: 2 }, expect.any(AbortSignal), context)
    if (deleted) {
      expect(await button("Send")).toBeDisabled()
      expect(send).not.toHaveBeenCalled()
      fireEvent.click(screen.getAllByRole("button", { name: "Reply" })[0])
    }
    fireEvent.click(await button("Send"))
    expect(send).toHaveBeenCalledWith(other, expect.objectContaining({ replyToSeq: deleted ? 2 : 1 }), expect.any(AbortSignal), context)
  })

  it("runs a deferred read immediately after a delayed mark when the tab returns", async () => {
    const saved = Promise.withResolvers<number>()
    vi.mocked(markChatRead).mockReturnValueOnce(saved.promise)
    read.mockResolvedValueOnce(result()).mockResolvedValue({ ...result(), readThroughSeq: 1 })
    render(<Chats />)
    fireEvent.click(await button("Mark read"))
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    fireEvent(document, new Event("visibilitychange"))
    visibility.mockReturnValue("visible")
    fireEvent(document, new Event("visibilitychange"))
    expect(read).toHaveBeenCalledTimes(1)
    await act(async () => saved.resolve(1))
    expect(await textbox()).toBeEnabled()
    expect(read).toHaveBeenCalledTimes(2)
    expect(read).toHaveBeenLastCalledWith(self, other, {}, expect.any(AbortSignal), context)
    expect(screen.queryByRole("button", { name: "Mark read" })).toBeNull()
  })

  it("uses only visible Markdown in excerpts and search and preserves the query on unrelated events", async () => {
    const rows = [
      message({ body: "[Document](https://example.org/a?ref=hidden#private)" }),
      message({ id: "2", seq: 2, replyToSeq: 1, body: "Approved" }),
    ]
    read.mockResolvedValue({ ...result(), items: rows, lastSeq: 2 })
    render(<Chats />)
    const preview = await button("Go to message #1")
    await waitFor(() => expect(preview).toHaveTextContent("Document"))
    expect(preview).not.toHaveTextContent("ref=hidden")
    expect(preview).not.toHaveTextContent("#private")
    fireEvent.click(await button("Find in messages"))
    const field = screen.getByRole("searchbox")
    fireEvent.change(field, { target: { value: "ref=hidden" } })
    expect(screen.getByText("No matches")).toBeInTheDocument()
    fireEvent.change(field, { target: { value: "document" } })
    expect(screen.getByText("1 of 1")).toBeInTheDocument()
    await act(async () => vi.mocked(useFeedSync).mock.calls.at(-1)![0]({
      actorId: other, action: "updated", taskId: id, timestamp: createdAtUtc,
    }))
    expect(field).toHaveFocus()
    expect(field).toHaveValue("document")
    expect(read).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getAllByRole("button", { name: "Reply" })[0])
    expect(document.body.textContent).not.toContain("ref=hidden")
  })

  it("cancels the task read on exit and starts a fresh picker when reopened immediately", async () => {
    vi.mocked(getSharedTasks).mockImplementationOnce(() => new Promise(() => {}))
    render(<Chats />)
    fireEvent.click(await button("Attach task"))
    const first = vi.mocked(getSharedTasks).mock.calls[0][3]
    fireEvent.click(await button("Cancel"))
    expect(first.aborted).toBe(true)
    fireEvent.click(await button("Attach task"))
    expect(await button("Draft")).toBeEnabled()
    expect(getSharedTasks).toHaveBeenCalledTimes(2)
  })

  it("finds visible text and shared titles locally, moves between matches and exits with Escape", async () => {
    const rows = [
      message({ body: "New draft" }),
      message({ id: "2", seq: 2, rootSeq: 2, body: "", kind: "task", task }),
      message({ id: "3", seq: 3, rootSeq: 3, body: "", kind: "task" }),
      message({ id: "4", seq: 4, rootSeq: 4, body: "", deleted: true }),
    ]
    read.mockResolvedValue({ ...result(), items: rows, lastSeq: 4 })
    render(<Chats />)
    const open = await button("Find in messages")
    await waitFor(() => expect(open).toBeEnabled())
    fireEvent.click(open)
    const field = screen.getByRole("searchbox", { name: "Find on this page" })
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: "DRAFT" } })
    expect(screen.getByText("1 of 2")).toBeInTheDocument()
    fireEvent.keyDown(field, { key: "Enter" })
    expect(screen.getByText("2 of 2")).toBeInTheDocument()
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true })
    expect(screen.getByText("1 of 2")).toBeInTheDocument()
    fireEvent.change(field, { target: { value: "task unavailable" } })
    expect(screen.getByText("No matches")).toBeInTheDocument()
    fireEvent.keyDown(field, { key: "Escape" })
    expect(open).toHaveFocus()
    expect(screen.queryByRole("searchbox")).toBeNull()
    expect(location.href).not.toContain("DRAFT")
    expect(read).toHaveBeenCalledTimes(1)
    expect(markChatRead).not.toHaveBeenCalled()
  })

  it("jumps to a loaded reply source and does not send its quote with the reply", async () => {
    const rows = [message({ body: "Private source" }), message({ seq: 2, id: "2", senderId: self, body: "Yes", replyToSeq: 1 })]
    read.mockResolvedValue({ ...result(), items: rows, lastSeq: 2 })
    render(<Chats />)
    const quote = await button("Go to message #1")
    await waitFor(() => expect(quote).toHaveTextContent("Private source"))
    fireEvent.click(quote)
    expect(screen.getAllByRole("listitem")[0]).toHaveFocus()
    expect(await screen.findByText("Unread messages")).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole("button", { name: "Reply" })[0])
    const field = await textbox()
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: "My response" } })
    fireEvent.keyDown(field, { key: "Enter" })
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true, isComposing: true })
    expect(send).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: "Enter", metaKey: true })
    await waitFor(() => expect(send).toHaveBeenCalledWith(
      other, { commandId: expect.any(String), body: "My response", replyToSeq: 1 }, expect.any(AbortSignal), context))
    expect(markChatRead).not.toHaveBeenCalled()
  })

  it("looks up earlier replies with the current context and returns to the original page", async () => {
    read.mockResolvedValueOnce(result(message({ seq: 32, replyToSeq: 1 })))
      .mockResolvedValueOnce(result()).mockResolvedValue(result(message({ seq: 32, replyToSeq: 1 })))
    render(<Chats />)
    fireEvent.click(await button("Go to message #1"))
    await waitFor(() => expect(read).toHaveBeenLastCalledWith(self, other,
      { threadSeq: 1, beforeSeq: 2 }, expect.any(AbortSignal), context))
    await waitFor(() => expect(screen.getByRole("listitem")).toHaveFocus())
    fireEvent.click(await button("Back to reply"))
    await waitFor(() => expect(read).toHaveBeenLastCalledWith(self, other, {}, expect.any(AbortSignal), context))
    await waitFor(() => expect(screen.getByRole("listitem")).toHaveFocus())
    expect(markChatRead).not.toHaveBeenCalled()
  })

  it("drops the search and reply navigation when a new friendship replaces a conversation", async () => {
    read.mockResolvedValueOnce(result(message({ seq: 32, replyToSeq: 1 })))
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    render(<Chats />)
    const find = await button("Find in messages")
    await waitFor(() => expect(find).toBeEnabled())
    fireEvent.click(find)
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "old private search" } })
    fireEvent.click(await button("Go to message #1"))
    await screen.findByText(/Conversation changed/)
    expect(screen.queryByRole("button", { name: "Back to reply" })).toBeNull()
    expect(screen.queryByRole("searchbox")).toBeNull()
    expect(document.body.innerHTML + location.href).not.toContain("old private search")
  })

  it("does not fetch an arbitrary address from a link", async () => {
    history.replaceState(null, "", "/chats?friendId=../profile")
    render(<Chats />)
    expect(read).not.toHaveBeenCalled()
    expect(screen.queryByRole("textbox")).toBeNull()
  })

  it("renders Markdown, replies by sequence and asks for the original thread", async () => {
    render(<Chats />)
    expect((await screen.findByText("Hello")).tagName).toBe("STRONG")
    fireEvent.click(await button("View thread"))
    await waitFor(() => expect(read).toHaveBeenLastCalledWith(self, other, { threadSeq: 1 }, expect.any(AbortSignal), context))
    fireEvent.click(await button("Reply"))
    const input = await textbox()
    fireEvent.change(input, { target: { value: "Thanks!" } })
    fireEvent.click(await button("Send"))
    await waitFor(() => expect(send).toHaveBeenCalledWith(
      other, { commandId: expect.any(String), body: "Thanks!", replyToSeq: 1 }, expect.any(AbortSignal), context,
    ))
    expect(location.href).not.toContain("Thanks")
    expect(markChatRead).not.toHaveBeenCalled()
  })

  it("does not offer Mark read for a page containing only new outgoing messages", async () => {
    read.mockResolvedValue(result(message({ senderId: self })))
    render(<Chats />)
    await textbox()
    expect(screen.queryByRole("button", { name: "Mark read" })).toBeNull()
    expect(screen.queryByText("Unread messages")).toBeNull()
  })

  it("never marks the whole conversation as read when looking at one thread", async () => {
    render(<Chats />)
    expect(await button("Mark read")).toBeInTheDocument()
    fireEvent.click(await button("View thread"))
    await button("All messages")
    expect(screen.queryByRole("button", { name: "Mark read" })).toBeNull()
    fireEvent.click(await button("All messages"))
    fireEvent.click(await button("Mark read"))
    expect(markChatRead).toHaveBeenCalledWith(other, 1, expect.any(AbortSignal), context)
  })

  it("sends a task by id without automatically quoting its title", async () => {
    render(<Chats />)
    fireEvent.click(await button("Attach task"))
    fireEvent.click(await button("Draft"))
    fireEvent.click(await button("Send"))
    await waitFor(() => expect(send).toHaveBeenCalledWith(other,
      { commandId: expect.any(String), body: "", taskId: id }, expect.any(AbortSignal), context))
  })

  it("drops revoked cards and never offers to remove another person’s message", async () => {
    read.mockResolvedValueOnce(result(message({ kind: "task", task, body: "" })))
      .mockResolvedValue(result(message({ kind: "task", task: null, body: "" })))
    render(<Chats />)
    expect(await screen.findByRole("link", { name: /Draft/ })).toHaveAttribute("href", "/branch/" + id)
    fireEvent.click(await button("Refresh"))
    expect(await screen.findByText("Task unavailable")).toBeInTheDocument()
    expect(screen.queryByText("Draft")).toBeNull()
    expect(screen.queryByRole("button", { name: "Delete message" })).toBeNull()
  })

  it("confirms deletion of one’s own message", async () => {
    read.mockResolvedValueOnce(result(message({ senderId: self })))
      .mockResolvedValue(result(message({ senderId: self, deleted: true, body: "" })))
    render(<Chats />)
    fireEvent.click(await button("Delete message"))
    expect(removeMessage).not.toHaveBeenCalled()
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }))
    expect(removeMessage).toHaveBeenCalledWith(other, 1, expect.any(AbortSignal), context)
    const marker = await screen.findByText("Message deleted")
    await waitFor(() => expect(marker).toHaveFocus())
  })

  it("locks uncertain sends and reuses their original key on retry", async () => {
    send.mockRejectedValueOnce(new Error("network"))
    render(<Chats />)
    fireEvent.change(await textbox(), { target: { value: "Lost response" } })
    fireEvent.click(await button("Send"))
    const retry = await button("Retry send")
    expect(await textbox()).toBeDisabled()
    fireEvent.click(retry)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[0][1]).toEqual(send.mock.calls[1][1])
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue(""))
  })

  it.each(["current", "revoked", "new friendship"])("restores a hidden draft card only after explicit review · %s", async state => {
    const get = vi.spyOn(api, "get").mockResolvedValue({
      data: { id, userId: self, title: "Current title", hidden: false, isCompleted: false, parentTodoId: null,
        sharedWithUserIds: state === "revoked" ? [] : [other] },
    })
    render(<Chats />)
    fireEvent.click(await button("Attach task"))
    fireEvent.click(await button("Draft"))
    fireEvent.change(await textbox(), { target: { value: "Review this" } })
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    fireEvent(document, new Event("visibilitychange"))
    expect(screen.queryByText("Draft")).toBeNull()
    if (state === "new friendship") read.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    visibility.mockReturnValue("visible")
    fireEvent(document, new Event("visibilitychange"))
    if (state === "new friendship") {
      await screen.findByText(/Conversation changed/)
      expect(screen.queryByRole("button", { name: "Review task" })).toBeNull()
      expect(await textbox()).toHaveValue("")
      expect(get).not.toHaveBeenCalled()
      return
    }
    const review = await button("Review task")
    expect(get).not.toHaveBeenCalled()
    expect(screen.queryByText("Draft")).toBeNull()
    expect(await button("Send")).toBeDisabled()
    fireEvent.click(review)
    if (state === "revoked") {
      expect(await screen.findByText(/Task removed/)).toBeInTheDocument()
      expect(screen.queryByText("Current title")).toBeNull()
      expect(await textbox()).toHaveValue("Review this")
      expect(send).not.toHaveBeenCalled()
      return
    }
    await screen.findByText("Current title")
    expect(await button("Send")).toBeDisabled()
    fireEvent.click(await button("Keep task"))
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(await button("Send"))
    expect(send).toHaveBeenCalledWith(other, expect.objectContaining({ body: "Review this", taskId: id }), expect.any(AbortSignal), context)
  })

  it("shows a pending task even after hiding the tab and confirms a retry with the original ID", async () => {
    send.mockRejectedValueOnce(new Error("lost receipt"))
    const changed = () => vi.mocked(useFeedSync).mock.calls.at(-1)![0]({
      actorId: self, action: "updated", taskId: other, timestamp: createdAtUtc,
    })
    render(<Chats />)
    fireEvent.click(await button("Attach task"))
    fireEvent.click(await button("Draft"))
    await act(async () => changed())
    expect(await button("Remove task")).toBeEnabled()
    fireEvent.click(await button("Send"))
    await button("Retry send")
    await act(async () => changed())
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    fireEvent(document, new Event("visibilitychange"))
    expect(screen.queryByRole("textbox")).toBeNull()
    visibility.mockReturnValue("visible")
    fireEvent(document, new Event("visibilitychange"))
    expect(await screen.findByText(/Task attached/)).toBeInTheDocument()
    expect(screen.queryByText("Draft")).toBeNull()
    fireEvent.click(await button("Retry send"))
    expect(send).toHaveBeenCalledTimes(1)
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Retry with task" }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[0][1].taskId).toBe(id)
    expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1])
    expect(send.mock.calls[1][3]).toBe(context)
  })

  it("retains the original command through a lost receipt and rate-limited retries", async () => {
    const saved = new Set<string>()
    send.mockImplementationOnce(async (_, payload) => {
      saved.add(payload.commandId)
      throw new Error("receipt lost")
    }).mockRejectedValueOnce({ isAxiosError: true, response: { status: 429 } })
      .mockImplementationOnce(async (_, payload) => {
        saved.add(payload.commandId)
        return { id, seq: 2, replayed: true }
      })
    render(<Chats />)
    fireEvent.change(await textbox(), { target: { value: "Only once" } })
    fireEvent.click(await button("Send"))
    fireEvent.click(await button("Retry send"))
    expect(await screen.findByText(/Too many requests/)).toBeInTheDocument()
    expect(await textbox()).toBeDisabled()
    fireEvent.click(await button("Retry send"))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    expect(saved.size).toBe(1)
    for (const call of send.mock.calls) {
      expect(call[1]).toEqual(send.mock.calls[0][1])
      expect(call[3]).toBe(context)
    }
  })

  it("checks the latest page and stays locked after a failed check until explicit cancellation", async () => {
    read.mockResolvedValueOnce({ ...result(message({ seq: 11, rootSeq: 11 })), hasMore: true })
      .mockResolvedValueOnce(result()).mockRejectedValueOnce(new Error("offline"))
    send.mockRejectedValueOnce(new Error("receipt lost"))
    render(<Chats />)
    fireEvent.click(await button("Older messages"))
    fireEvent.change(await textbox(), { target: { value: "Maybe delivered" } })
    fireEvent.click(await button("Send"))
    fireEvent.click(await button("Check chat"))
    const again = await button("Try again")
    expect(read).toHaveBeenLastCalledWith(self, other, {}, expect.any(AbortSignal), context)
    fireEvent.click(again)
    expect(await textbox()).toBeDisabled()
    expect(await button("Retry send")).toBeEnabled()
    fireEvent.click(await button("Discard draft"))
    expect(await textbox()).toBeEnabled()
    expect(await textbox()).toHaveValue("")
    expect(send).toHaveBeenCalledTimes(1)
  })

  it.each(["same friend", "access revoked", "friend added again"])("rechecks a 404 with the real history validator · %s", async state => {
    const http = await vi.importActual<typeof import("@/lib/chats")>("@/lib/chats")
    read.mockImplementation(http.getMessages)
    const missing = { isAxiosError: true, response: { status: 404 } }
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: { ...result(), context: "fresh-contact" } })
      .mockResolvedValueOnce({ data: result() }).mockResolvedValueOnce({ data: result() })
    if (state === "same friend") get.mockResolvedValueOnce({ data: result() })
    else if (state === "access revoked") get.mockRejectedValueOnce(missing)
    else get.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    send.mockRejectedValueOnce(missing)
    render(<Chats />)
    fireEvent.click(await button("View thread"))
    fireEvent.change(await textbox(), { target: { value: "Retain only for the same friendship" } })
    fireEvent.click(await button("Send"))
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThanOrEqual(3))
    expect(get.mock.calls[2][1]).toMatchObject({ params: { limit: 30 }, headers: { "X-Chat-Context": context } })
    expect(get.mock.calls[2][1]?.params).toEqual({ limit: 30 })
    if (state === "access revoked") {
      const retry = await button("Try again")
      expect(get).toHaveBeenCalledTimes(3)
      fireEvent(document, new Event("visibilitychange"))
      expect(get).toHaveBeenCalledTimes(3)
      expect(screen.queryByRole("textbox")).toBeNull()
      fireEvent.click(retry)
    }
    const field = await textbox()
    expect(field).toHaveValue(state === "same friend" ? "Retain only for the same friendship" : "")
    expect(screen.queryByRole("button", { name: "All messages" })).toBeNull()
    if (state !== "same friend") {
      expect(get).toHaveBeenCalledTimes(4)
      expect(get.mock.calls[3][1]?.params).toEqual({ limit: 30 })
      expect(get.mock.calls[3][1]?.headers).toBeUndefined()
    }
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("clears the transcript when access is revoked", async () => {
    read.mockResolvedValueOnce(result()).mockRejectedValue({ isAxiosError: true, response: { status: 404 } })
    render(<Chats />)
    await screen.findByText("Hello")
    fireEvent.click(await button("Refresh"))
    expect(await screen.findByText("Conversation unavailable")).toBeInTheDocument()
    expect(screen.queryByText("Hello")).toBeNull()
    expect(screen.queryByRole("textbox")).toBeNull()
  })

  it("never tries to reply to a deleted root by default", async () => {
    read.mockResolvedValue(result(message({ deleted: true, body: "" })))
    render(<Chats />)
    fireEvent.click(await button("View thread"))
    fireEvent.change(await textbox(), { target: { value: "Hello" } })
    expect(await button("Send")).toBeDisabled()
    expect(send).not.toHaveBeenCalled()
  })

  it("never carries an old draft, thread or retry into a new friendship", async () => {
    send.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    render(<Chats />)
    fireEvent.click(await button("View thread"))
    fireEvent.change(await textbox(), { target: { value: "private draft" } })
    fireEvent.click(await button("Send"))
    expect(await screen.findByText(/Conversation changed/)).toBeInTheDocument()
    expect(send).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenLastCalledWith(self, other, {}, expect.any(AbortSignal), undefined)
    expect(await textbox()).toHaveValue("")
    expect(document.body.innerHTML + location.href).not.toContain(context)
    expect(screen.queryByRole("button", { name: "Retry send" })).toBeNull()
  })

  it("never publishes a stale response or draft across account changes", async () => {
    let finish!: (value: ChatPage) => void
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(<Chats />)
    const signal = read.mock.calls[0][3]
    await act(async () => {
      advanceSessionEpoch()
      useAuthStore.setState({ isAuthenticated: false })
      finish(result())
    })
    expect(signal.aborted).toBe(true)
    expect(screen.queryByText("Hello")).toBeNull()
    expect(screen.queryByRole("textbox")).toBeNull()
  })
})
