import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState, type ComponentProps } from "react"
import { openSubtaskCountPatch, useListCompletion } from "@/app/(app)/tasks/use-list-completion"
import { useListNavigation } from "@/hooks/use-list-navigation"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { BranchFeed } from "@/components/todos/edit-todo-modal/branch-feed"
import { formatDayLabel } from "@/components/todos/edit-todo-modal/utils"
import { useAuthStore } from "@/store/auth"
import { useNotificationStore } from "@/store/notifications"
import { api as http } from "@/lib/api"
import { useBranchRoom } from "@/lib/realtime/hooks"
import { TodoPriority, TodoStatus, type Todo, type TodoComment } from "@/types/todo"

// The branch is the task's conversation: messages, replies, subtasks and the author's note, each
// written through the API helpers mocked here. The realtime room and typing presence are
// stubbed; `typing.names` stands in for other people typing.
const api = vi.hoisted(() => ({
  fetchComments: vi.fn(),
  addComment: vi.fn(),
  updateComment: vi.fn(),
  deleteComment: vi.fn(),
  fetchSubtasks: vi.fn(),
  createSubtask: vi.fn(),
  updateSubtask: vi.fn(),
  deleteSubtask: vi.fn(),
  joinTodo: vi.fn(),
  leaveTodo: vi.fn(),
}))
vi.mock("@/lib/api", () => ({
  ...api,
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  getApiErrorMessage: (error: unknown, fallback = "Something went wrong") =>
    error instanceof Error ? error.message : fallback,
}))

const typing = vi.hoisted(() => ({ names: [] as string[], notify: vi.fn() }))
vi.mock("@/lib/realtime/hooks", () => ({
  useBranchRoom: vi.fn(),
  useTyping: () => ({ typingNames: typing.names, notifyTyping: typing.notify }),
}))

const TODO_ID = "todo-1"
const ME = "user-me"

const message = (overrides: Partial<TodoComment> = {}): TodoComment => ({
  id: "c-1",
  todoItemId: TODO_ID,
  authorId: "user-ada",
  authorName: "Ada Lovelace",
  authorAvatarUrl: null,
  content: "The draft is ready",
  createdAt: "2026-10-26T09:00:00Z",
  updatedAt: null,
  isOwn: false,
  isEdited: false,
  ...overrides,
})

const subtask = (overrides: Partial<Todo> = {}): Todo => ({
  id: "s-1",
  userId: ME,
  createdByUserId: ME,
  parentTodoId: TODO_ID,
  title: "Book the venue",
  description: null,
  status: TodoStatus.Pending,
  categoryId: null,
  dueDate: null,
  expectedDate: null,
  actualDate: null,
  priority: TodoPriority.Medium,
  isPublic: false,
  isCompleted: false,
  hidden: false,
  completedAt: null,
  isOnTime: null,
  delay: null,
  tags: [],
  createdAt: "2026-10-26T08:00:00Z",
  updatedAt: null,
  sharedWithUserIds: [],
  isWorking: false,
  workerCount: 0,
  workers: [],
  ...overrides,
})

function serve(comments: TodoComment[], subtasks: Todo[] = []) {
  api.fetchComments.mockResolvedValue({ items: comments, totalCount: comments.length })
  api.fetchSubtasks.mockResolvedValue(subtasks)
}

// Pointer tests position the mouse explicitly before clicking.
const hoverUser = () => userEvent.setup({ skipHover: true })

it("keeps verified agent messages distinct from ordinary own messages", async () => {
  serve([message({
    authorId: ME, authorName: "Grace Hopper", isOwn: true,
    agent: { id: "planora.dot", name: "Dot", verified: true, requestedById: ME, requestedByName: "Grace Hopper" },
  })])
  renderFeed()
  expect(await screen.findByRole("img", { name: "Verified Planora agent" })).toBeVisible()
  expect(screen.getByText("Grace Hopper")).toBeVisible()
  expect(screen.queryByRole("button", { name: "Edit message" })).toBeNull()
  expect(screen.getByRole("button", { name: "Delete message" })).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Reply" }))
  await waitFor(() => expect(screen.getByText("Dot (Grace Hopper)")).toBeVisible())
  expect(screen.getAllByText("DO")).toHaveLength(2)
})

function subtaskConversation() {
  const reply = message({
    id: "reply", content: "Venue reply", replyToType: "subtask", replyToId: "s-1", replyToPreview: "Original venue",
  })
  const child = message({
    id: "child", content: "Nested answer", replyToType: "comment", replyToId: reply.id,
    replyToPreview: reply.content, createdAt: "2026-10-26T09:05:00Z",
  })
  return [reply, child]
}

function expectConversationOnce() {
  expect(screen.getAllByText(/^(Venue reply|Nested answer)$/, { selector: "p" })
    .map(row => row.textContent)).toEqual(["Venue reply", "Nested answer"])
}

/**
 * A subtask's delete button stays mounted but parked outside a 50px strip at the card's right
 * edge, which clips it. The pointer slides it in by hovering that strip, keyboard focus by
 * reaching the button. The strip has no role or name of its own: found here by its position.
 */
function deleteStripOf(title: string | HTMLElement): HTMLElement {
  let node: HTMLElement | null = typeof title === "string" ? screen.getByText(title) : title
  while (node) {
    const strip = [...node.children].find((child): child is HTMLElement =>
      child instanceof HTMLElement && child.style.position === "absolute" && child.style.right === "0px" && child.style.width === "50px")
    if (strip) return strip
    node = node.parentElement
  }
  throw new Error(`no delete strip around "${typeof title === "string" ? title : title.textContent}"`)
}

/** Where the delete button sits: parked to the right of its clipping strip, or slid in. */
const PARKED = { transform: "translateX(100%)" }
const SLID_IN = { transform: "none" }

async function tabTo(user: ReturnType<typeof userEvent.setup>, target: HTMLElement) {
  for (let presses = 0; presses < 40 && document.activeElement !== target; presses++) await user.tab()
  expect(target).toHaveFocus()
}

function renderFeed(props: Partial<ComponentProps<typeof BranchFeed>> = {}) {
  return render(<BranchFeed todoId={TODO_ID} isOwner {...props} />)
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  typing.names = []
  serve([])
  useAuthStore.setState({
    user: { userId: ME, email: "me@example.com", firstName: "Grace", lastName: "Hopper" },
    isAuthenticated: true,
  })
})

describe("BranchFeed", () => {
  it.each([true, false])("only counts uninterrupted foreground time before marking read (truncated=%s)", async truncated => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
    const post = vi.mocked(http.post).mockResolvedValue({ data: { totalUnread: 1000, perTask: [] } })
    const perTask = truncated
      ? [{ taskId: "another", count: 1000, latestType: "task.shared" }]
      : [{ taskId: TODO_ID, count: 1, latestType: "task.shared" }]
    vi.mocked(http.get).mockResolvedValueOnce({ data: { totalUnread: 1001, perTask, perTaskTruncated: truncated } })
    try {
      await useNotificationStore.getState().hydrate()
      const view = renderFeed()
      await act(async () => vi.advanceTimersByTimeAsync(800))
      visibility.mockReturnValue("hidden")
      fireEvent(document, new Event("visibilitychange"))
      await act(async () => vi.advanceTimersByTimeAsync(2000))
      expect(post).not.toHaveBeenCalled()
      visibility.mockReturnValue("visible")
      fireEvent(document, new Event("visibilitychange"))
      await act(async () => vi.advanceTimersByTimeAsync(1199))
      expect(post).not.toHaveBeenCalled()
      await act(async () => vi.advanceTimersByTimeAsync(1))
      expect(post).toHaveBeenCalledExactlyOnceWith("/realtime/api/v1/notifications/read", { taskId: TODO_ID }, expect.anything())
      view.unmount()
    } finally {
      visibility.mockRestore()
      vi.useRealTimers()
      post.mockReset()
      act(() => useNotificationStore.getState().reset())
    }
  })

  it.each([true, false])("offers a touch action row without hover for owner=%s", async isOwner => {
    const media = { matches: true, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }
    const original = window.matchMedia
    vi.stubGlobal("matchMedia", (query: string) => query.includes("pointer: coarse")
      ? media : original?.(query) ?? { ...media, matches: false })
    try {
      serve([], [subtask({ createdByUserId: "ada" })])
      const user = userEvent.setup()
      const view = renderFeed({ isOwner })
      await screen.findByText("Book the venue")
      expect(screen.getByRole("textbox", { name: "Branch message" })).toHaveAttribute("placeholder", "Write in branch…")
      const actions = within(screen.getByRole("group", { name: "Subtask actions" }))
      expect(actions.queryByRole("button", { name: "Delete subtask" }) !== null).toBe(isOwner)
      expect(actions.queryByRole("button", { name: "Edit subtask" }) !== null).toBe(isOwner)
      if (isOwner) {
        await user.click(actions.getByRole("button", { name: "Edit subtask" }))
        const input = screen.getByDisplayValue("Book the venue")
        await user.type(input, " now")
        fireEvent.keyDown(input, { key: "Enter", isComposing: true })
        fireEvent.keyDown(input, { key: "Escape", isComposing: true })
        expect(input).toHaveFocus()
        await user.keyboard("{Escape}")
        expect(api.updateSubtask).not.toHaveBeenCalled()
      }
      await user.click(screen.getByRole("button", { name: "Reply to subtask" }))
      // The reply strip mounts at zero opacity before its first animation frame.
      await waitFor(() => expect(screen.getByRole("button", { name: "Cancel reply" })).toBeVisible())
      expect(api.deleteSubtask).not.toHaveBeenCalled()
      view.unmount()
      expect(media.removeEventListener).toHaveBeenCalledWith("change", expect.any(Function))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each(["wheel", "touch", "keyboard", "none"])("respects %s input while pinning the initial feed", async input => {
    // Leave the shared Framer Motion frame loop on the browser clock.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      serve([message()])
      const view = renderFeed()
      const feed = view.container.querySelector<HTMLElement>(".branch-scroll")!
      Object.defineProperty(feed, "scrollHeight", { configurable: true, value: 800 })
      await act(async () => vi.advanceTimersByTimeAsync(50))
      expect(feed.scrollTop).toBe(800)
      // More content settles after initial paint. Only follow it if the reader hasn't intervened.
      Object.defineProperty(feed, "scrollHeight", { value: 1000 })
      if (input === "wheel") fireEvent.wheel(feed, { deltaY: -180 })
      if (input === "touch") fireEvent.touchMove(feed)
      if (input === "keyboard") fireEvent.keyDown(feed, { key: "PageUp" })
      if (input !== "none") feed.scrollTop = 620
      await act(async () => vi.advanceTimersByTimeAsync(650))
      expect(feed.scrollTop).toBe(input === "none" ? 1000 : 620)
      view.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it("follows a shrinking Markdown viewport only when already at the bottom", async () => {
    const observers = new Map<Element, () => void>()
    vi.stubGlobal("ResizeObserver", class {
      constructor(private resize: () => void) {}
      observe(target: Element) { observers.set(target, this.resize) }
      unobserve(target: Element) { observers.delete(target) }
      disconnect() { observers.forEach((fn, key) => { if (fn === this.resize) observers.delete(key) }) }
    })
    try {
      const view = renderFeed()
      const feed = view.container.querySelector<HTMLElement>(".branch-scroll")!
      const toggle = await screen.findByRole("button", { name: "Format message" })
      fireEvent.wheel(feed)
      let height = 400
      Object.defineProperty(feed, "scrollHeight", { value: 1000 })
      Object.defineProperty(feed, "clientHeight", { get: () => height })
      feed.scrollTop = 600
      fireEvent.click(toggle)
      fireEvent.click(screen.getByRole("button", { name: "Preview" }))
      height = 250
      observers.get(feed)?.()
      expect(feed.scrollTop).toBe(750)
      feed.scrollTop = 680
      height = 200
      observers.get(feed)?.()
      expect(feed.scrollTop).toBe(680)
      fireEvent.click(toggle)
      expect(observers.has(feed)).toBe(false)
    } finally { vi.unstubAllGlobals() }
  })

  it("shows the conversation and who is typing", async () => {
    typing.names = ["Ada Lovelace"]
    serve([
      message(),
      message({ id: "c-2", authorId: ME, authorName: "Grace Hopper", content: "Thanks, reading it now", isOwn: true, isEdited: true }),
    ])

    renderFeed()

    expect(await screen.findByText("The draft is ready")).toBeInTheDocument()
    expect(screen.getByText("Thanks, reading it now")).toBeInTheDocument()
    expect(screen.getByText("YOU")).toBeInTheDocument()
    expect(screen.getByText(/Ada Lovelace is typing/)).toBeInTheDocument()
    expect(api.fetchComments).toHaveBeenCalledWith(TODO_ID, 1, 50, { silent: true })
    expect(api.fetchSubtasks).toHaveBeenCalledWith(TODO_ID, { silent: true })
  })

  it("sends a message on Enter, keeps Shift+Enter for a new line, and tells others it is typing", async () => {
    const user = userEvent.setup()
    api.addComment.mockResolvedValue(message({ id: "c-new", authorId: ME, authorName: "Grace Hopper", content: "On it\ntoday", isOwn: true }))
    renderFeed()
    const box = await screen.findByPlaceholderText(/Write in branch/)

    await user.type(box, "On it{Shift>}{Enter}{/Shift}today")
    expect(typing.notify).toHaveBeenCalled()
    fireEvent.keyDown(box, { key: "Enter", isComposing: true })
    expect(api.addComment).not.toHaveBeenCalled()
    await user.keyboard("{Enter}")

    await waitFor(() => expect(api.addComment).toHaveBeenCalledWith(TODO_ID, "On it\ntoday", undefined, "markdown-v1"))
    expect(await screen.findByText(/On it/)).toBeInTheDocument()
    expect(box).toHaveValue("")
  })

  it("does not send an empty message", async () => {
    renderFeed()
    const send = await screen.findByRole("button", { name: "Send message" })

    expect(send).toBeDisabled()
    await userEvent.setup().type(screen.getByPlaceholderText(/Write in branch/), "   {Enter}")
    expect(api.addComment).not.toHaveBeenCalled()
  })

  it("tabs through the attachment panel and dismisses only that layer without losing the draft", async () => {
    const user = userEvent.setup()
    const parentKey = vi.fn()
    render(<div onKeyDown={parentKey}><BranchFeed todoId={TODO_ID} isOwner /></div>)
    const input = await screen.findByRole("textbox", { name: "Branch message" })
    await user.type(input, "Meeting notes")
    const add = screen.getByRole("button", { name: "Add a subtask or attachment" })
    await user.tab({ shift: true })
    expect(add).toHaveFocus()
    await user.keyboard("{Enter}")
    const subtask = screen.getByRole("button", { name: /Subtask Add a step/ })
    expect(subtask).toHaveFocus()
    fireEvent.keyDown(subtask, { key: "Escape", isComposing: true })
    expect(add).toHaveAttribute("aria-expanded", "true")
    parentKey.mockClear()
    await user.keyboard("{Escape}")
    expect(parentKey).not.toHaveBeenCalled()
    expect(add).toHaveFocus()
    expect(add).toHaveAttribute("aria-expanded", "false")
    await user.keyboard(" ")
    await user.tab()
    expect(input).toHaveFocus()
    expect(add).toHaveAttribute("aria-expanded", "false")
    expect(input).toHaveValue("Meeting notes")
    expect(api.createSubtask).not.toHaveBeenCalled()
  })

  it("keeps the active draft when cancelling a reply or leaving a compose mode by pointer", async () => {
    const user = hoverUser()
    serve([message()])
    renderFeed()
    await user.hover(await screen.findByText("The draft is ready"))
    const input = screen.getByRole("textbox", { name: "Branch message" })
    fireEvent.change(input, { target: { value: "Keep me" } })
    await user.click(screen.getByRole("button", { name: "Reply" }))
    await user.click(screen.getByRole("button", { name: "Cancel reply" }))
    expect(input).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Add a subtask or attachment" }))
    await user.click(screen.getByRole("button", { name: /Subtask Add a step/ }))
    await user.click(screen.getByRole("button", { name: "Cancel adding a subtask" }))
    expect(input).toHaveFocus()
    expect(input).toHaveValue("Keep me")
  })

  it("previews Markdown and submits the same source, preserving leading and trailing spaces", async () => {
    const user = userEvent.setup()
    const content = "    https://example.org  \n**Ready**  "
    api.addComment.mockResolvedValue(message({ id: "c-new", content, format: "markdown-v1", revision: 0 }))
    renderFeed()
    const input = await screen.findByRole("textbox", { name: "Branch message" })
    fireEvent.change(input, { target: { value: content } })
    await user.click(screen.getByRole("button", { name: "Format message" }))
    await user.click(screen.getByRole("button", { name: "Preview" }))
    const preview = screen.getByRole("region", { name: "Message preview" })
    expect(await within(preview).findByText("Ready", { selector: "strong" })).toBeVisible()
    expect(within(preview).queryByRole("link")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Send message" }))
    await waitFor(() => expect(api.addComment).toHaveBeenCalledWith(TODO_ID, content, undefined, "markdown-v1"))
    await waitFor(() => expect(screen.queryByRole("region", { name: "Message preview" })).toBeNull())
    expect(await screen.findByText("Ready", { selector: "strong" })).toBeInTheDocument()
    expect(screen.getByText("https://example.org", { selector: "code" })).toBeInTheDocument()
  })

  it("closes Markdown preview before cancelling a message edit and ignores IME Escape", async () => {
    const user = hoverUser()
    serve([message({ content: "**Saved**", authorId: ME, isOwn: true, format: "markdown-v1", revision: 1 })])
    renderFeed()
    await user.hover(await screen.findByText("Saved", { selector: "strong" }))
    await user.click(screen.getByRole("button", { name: "Edit message" }))
    const input = screen.getByRole("textbox", { name: "Message source" })
    fireEvent.change(input, { target: { value: "Unsent changes" } })
    const preview = screen.getByRole("button", { name: "Preview" })
    await user.click(preview)
    input.focus()
    fireEvent.keyDown(input, { key: "Escape", isComposing: true })
    expect(preview).toHaveAttribute("aria-pressed", "true")
    await user.keyboard("{Escape}")
    expect(preview).toHaveAttribute("aria-pressed", "false")
    expect(input).toHaveFocus()
    expect(input).toHaveValue("Unsent changes")
    await user.keyboard("{Escape}")
    expect(input).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Edit message" })).toHaveFocus()
    expect(api.updateComment).not.toHaveBeenCalled()
  })

  it("keeps historical text literal, applies format-only refreshes and edits the original revision", async () => {
    const user = hoverUser()
    const own = message({ content: "**Ready**", authorId: ME, isOwn: true })
    serve([own])
    renderFeed()
    expect(await screen.findByText("**Ready**")).toBeInTheDocument()
    const formatted = { ...own, format: "markdown-v1" as const, revision: 3 }
    serve([formatted])
    await notifyBranch()
    await user.hover(await screen.findByText("Ready", { selector: "strong" }))
    await user.click(screen.getByRole("button", { name: "Edit message" }))
    const input = screen.getByDisplayValue("**Ready**")
    const edited = "    https://example.org  "
    api.updateComment.mockResolvedValue({ ...formatted, content: edited, revision: 4 })
    fireEvent.change(input, { target: { value: edited } })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(api.updateComment).toHaveBeenCalledWith(TODO_ID, own.id, edited, {
      format: "markdown-v1", expectedRevision: 3,
    }))
    expect(await screen.findByText("https://example.org", { selector: "code" })).toBeVisible()
    await notifyBranch()
    expect(screen.getByText("https://example.org", { selector: "code" })).toBeInTheDocument()
  })

  it.each(["reply", "subtask"] as const)("does not steal focus back after starting a %s", async mode => {
    serve([], [subtask()])
    renderFeed()
    const title = await screen.findByText("Book the venue")
    fireEvent.mouseEnter(title)
    const remove = screen.getByRole("button", { name: "Delete subtask" })
    const composer = screen.getByPlaceholderText(/Write in branch/)
    fireEvent.change(composer, { target: { value: "Keep this draft" } })
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      if (mode === "reply") {
        fireEvent.click(screen.getByRole("button", { name: "Reply to subtask" }))
      } else {
        fireEvent.click(screen.getByRole("button", { name: "Add a subtask or attachment" }))
        fireEvent.click(screen.getByRole("button", { name: /Subtask Add a step/ }))
      }
      const focusedOnEntry = document.activeElement === composer
      act(() => remove.focus())
      await act(async () => vi.advanceTimersByTimeAsync(100))
      expect(remove).toHaveFocus()
      expect(focusedOnEntry).toBe(true)
      expect(composer).toHaveValue("Keep this draft")
    } finally {
      vi.useRealTimers()
    }
  })

  it("replies to a message with a quote of it, and Escape drops the reply first", async () => {
    const user = hoverUser()
    serve([message()])
    api.addComment.mockResolvedValue(message({ id: "c-reply", authorId: ME, authorName: "Grace Hopper", content: "Looks good", isOwn: true, replyToType: "comment", replyToId: "c-1", replyToAuthorName: "Ada Lovelace", replyToPreview: "The draft is ready" }))
    renderFeed()

    await user.hover(await screen.findByText("The draft is ready"))
    await user.click(screen.getByRole("button", { name: "Reply" }))
    expect(screen.getByRole("button", { name: "Cancel reply" })).toBeInTheDocument()

    const box = screen.getByPlaceholderText(/Write in branch/)
    await user.type(box, "{Escape}")
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel reply" })).not.toBeInTheDocument())

    await user.hover(screen.getByText("The draft is ready"))
    await user.click(screen.getByRole("button", { name: "Reply" }))
    await user.type(box, "Looks good{Enter}")
    await waitFor(() => expect(api.addComment).toHaveBeenCalledWith(TODO_ID, "Looks good", { type: "comment", id: "c-1" }, "markdown-v1"))
  })

  it("edits its own message and marks the row edited", async () => {
    const user = hoverUser()
    serve([message({ id: "c-own", authorId: ME, authorName: "Grace Hopper", content: "Meet at ten", isOwn: true })])
    api.updateComment.mockResolvedValue({ content: "Meet at eleven", updatedAt: "2026-10-26T09:05:00Z" })
    renderFeed({ isOwner: false })

    await user.hover(await screen.findByText("Meet at ten"))
    await user.click(screen.getByRole("button", { name: "Edit message" }))
    const editor = screen.getByDisplayValue("Meet at ten")
    await user.clear(editor)
    await user.type(editor, "Meet at eleven")
    fireEvent.keyDown(editor, { key: "Enter", isComposing: true })
    fireEvent.keyDown(editor, { key: "Escape", isComposing: true })
    expect(api.updateComment).not.toHaveBeenCalled()
    expect(editor).toHaveFocus()
    await user.keyboard("{Enter}")

    await waitFor(() => expect(api.updateComment).toHaveBeenCalledWith(TODO_ID, "c-own", "Meet at eleven"))
    expect(await screen.findByText("Meet at eleven")).toBeInTheDocument()
    expect(screen.queryByDisplayValue("Meet at eleven")).not.toBeInTheDocument()
  })

  it("leaves the message as it was when an edit is cancelled with Escape", async () => {
    const user = hoverUser()
    serve([message({ id: "c-own", authorId: ME, content: "Meet at ten", isOwn: true })])
    renderFeed({ isOwner: false })

    await user.hover(await screen.findByText("Meet at ten"))
    await user.click(screen.getByRole("button", { name: "Edit message" }))
    await user.type(screen.getByDisplayValue("Meet at ten"), " sharp{Escape}")

    expect(api.updateComment).not.toHaveBeenCalled()
    expect(screen.getByText("Meet at ten")).toBeInTheDocument()
  })

  it("offers edit and delete only on messages the viewer may manage", async () => {
    const user = userEvent.setup()
    serve([message()])
    renderFeed({ isOwner: false })

    await user.hover(await screen.findByText("The draft is ready"))
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Edit message" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Delete message" })).not.toBeInTheDocument()
  })

  it("deletes a message, and keeps it with the reason when the server refuses", async () => {
    const user = hoverUser()
    serve([message({ id: "c-1", content: "First", isOwn: true }), message({ id: "c-2", content: "Second", isOwn: true })])
    api.deleteComment.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("You can no longer delete this message"))
    renderFeed()

    const first = await screen.findByText("First")
    await user.hover(first)
    await user.click(within(first.parentElement!).getByRole("button", { name: "Delete message" }))
    await waitFor(() => expect(screen.queryByText("First")).not.toBeInTheDocument())
    expect(api.deleteComment).toHaveBeenCalledWith(TODO_ID, "c-1")

    await user.hover(screen.getByText("Second"))
    await user.click(screen.getByRole("button", { name: "Delete message" }))
    expect(await screen.findByText("You can no longer delete this message")).toBeInTheDocument()
    expect(screen.getByText("Second")).toBeInTheDocument()
  })

  it("blocks repeated deletion while pending and announces a refusal before allowing a retry", async () => {
    const user = hoverUser()
    const removing = Promise.withResolvers<void>()
    api.deleteComment.mockReturnValueOnce(removing.promise).mockResolvedValueOnce(undefined)
    serve([message({ isOwn: true, authorId: ME })])
    renderFeed()
    await user.hover(await screen.findByText("The draft is ready"))
    const remove = screen.getByRole("button", { name: "Delete message" })
    await user.dblClick(remove)
    expect(api.deleteComment).toHaveBeenCalledTimes(1)
    expect(remove).toHaveAttribute("aria-busy", "true")
    expect(screen.getByRole("button", { name: "Edit message" })).toBeDisabled()
    await act(async () => removing.reject(new Error("Please try again")))
    expect(await screen.findByRole("alert")).toHaveTextContent("Please try again")
    expect(remove).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(api.deleteComment).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(remove).not.toBeInTheDocument())
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("lets a participant reply from the keyboard without granting management actions", async () => {
    serve([message()])
    const user = userEvent.setup()
    renderFeed({ isOwner: false })
    await screen.findByText("The draft is ready")
    const reply = screen.getByRole("button", { name: "Reply" })
    await tabTo(user, reply)
    expect(reply).toBeVisible()
    expect(screen.queryByRole("button", { name: /^(Edit|Delete) message$/ })).toBeNull()
    await user.keyboard("{Enter}")
    await waitFor(() => expect(screen.getByPlaceholderText(/Write in branch/)).toHaveFocus())
    expect(screen.getByRole("button", { name: "Cancel reply" })).toBeInTheDocument()
  })

  it("lets the author edit a nested reply with Space and keeps its target", async () => {
    const user = userEvent.setup()
    serve([message(), message({ id: "mine", content: "Ready", isOwn: true, authorId: ME, replyToType: "comment", replyToId: "c-1" })])
    api.updateComment.mockResolvedValue({ content: "Ready now" })
    renderFeed({ isOwner: false })
    await screen.findByText("Ready")
    const edit = screen.getByRole("button", { name: "Edit message" })
    await tabTo(user, edit)
    expect(edit).toBeVisible()
    await user.keyboard(" ")
    expect(screen.getByDisplayValue("Ready")).toHaveFocus()
    await user.keyboard("{End} now{Enter}")
    expect(api.updateComment).toHaveBeenCalledWith(TODO_ID, "mine", "Ready now")
    expect(await screen.findByText("Ready now")).toBeInTheDocument()
  })

  it("lets the task owner delete another author's message by keyboard but not edit it", async () => {
    const user = userEvent.setup()
    serve([message()])
    renderFeed()
    await screen.findByText("The draft is ready")
    expect(screen.queryByRole("button", { name: "Edit message" })).toBeNull()
    const remove = screen.getByRole("button", { name: "Delete message" })
    await tabTo(user, remove)
    expect(remove).toBeVisible()
    await user.keyboard("{Enter}")
    expect(api.deleteComment).toHaveBeenCalledWith(TODO_ID, "c-1")
    await waitFor(() => expect(screen.queryByText("The draft is ready")).toBeNull())
  })

  it.each(["{Enter}", " "])("leaves only the viewer's work by keyboard (%s) without completing the subtask", async key => {
    const user = userEvent.setup()
    const workers = [{ userId: ME, name: "Grace", avatarUrl: null }, { userId: "ada", name: "Ada", avatarUrl: null }]
    serve([], [subtask({ isWorking: true, workerCount: 2, workers, createdByUserId: "ada" })])
    const leave = Promise.withResolvers<void>()
    api.leaveTodo.mockReturnValue(leave.promise)
    renderFeed({ isOwner: false })
    await screen.findByText("Grace, Ada")
    const button = screen.getByRole("button", { name: "Leave subtask" })
    await tabTo(user, button)
    expect(screen.getByText("Leave")).toBeVisible()
    await user.keyboard(key)
    expect(api.leaveTodo).toHaveBeenCalledExactlyOnceWith("s-1")
    expect(api.updateSubtask).not.toHaveBeenCalled()
    expect(api.joinTodo).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Leave subtask" })).toBeNull()
    await act(async () => leave.resolve())
    expect(screen.getByText("Ada")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Leave subtask" })).toBeNull()
  })

  it.each(["create", "complete", "delete"])("uses the confirmed count on Space after closing the branch (%s)", async action => {
    const user = userEvent.setup()
    const creating = action === "create"
    const child = subtask({ isWorking: true, workerCount: 1 })
    const complete = vi.fn(async () => {})
    serve([], creating ? [] : [child])
    api.createSubtask.mockResolvedValue(child)
    api.updateSubtask.mockResolvedValue({ ...child, status: "Done" })
    api.deleteSubtask.mockResolvedValue(undefined)

    function List({ editing }: { editing: boolean }) {
      const [count, setCount] = useState(creating ? 0 : 1)
      const row = subtask({ id: TODO_ID, parentTodoId: null, openSubtaskCount: count })
      const completion = useListCompletion([row], ME, complete, () => false)
      useListNavigation({
        ids: [row.id], enabled: !editing && !completion.confirming,
        onToggleComplete: id => completion.request([id]),
      })
      return editing
        ? <BranchFeed todoId={row.id} isOwner openSubtaskCount={count} onOpenSubtaskCountChange={setCount} />
        : completion.dialog
    }

    const view = render(<List editing />)
    if (creating) {
      await user.click(await screen.findByRole("button", { name: "Add a subtask or attachment" }))
      await user.click(screen.getByRole("button", { name: /Subtask/ }))
      await user.type(screen.getByPlaceholderText(/Add a subtask/), "Book the venue{Enter}")
      await screen.findByText(child.title)
    } else {
      await user.click(await screen.findByRole("button", { name: action === "complete" ? "Complete subtask" : "Delete subtask" }))
      expect(action === "complete" ? api.updateSubtask : api.deleteSubtask).toHaveBeenCalledOnce()
    }
    view.rerender(<List editing={false} />)
    await user.keyboard("j ")
    expect(api.fetchSubtasks).toHaveBeenCalledOnce()
    expect(complete).toHaveBeenCalledTimes(creating ? 0 : 1)
    expect(!!screen.queryByText(/1 unfinished subtask/)).toBe(creating)
  })

  it("reports confirmed changes once across room reads, a late create and a new session", async () => {
    const user = userEvent.setup()
    const report = vi.fn()
    const create = Promise.withResolvers<Todo>()
    api.createSubtask.mockReturnValue(create.promise)
    renderFeed({ onOpenSubtaskCountChange: report })
    await user.click(await screen.findByRole("button", { name: "Add a subtask or attachment" }))
    await user.click(screen.getByRole("button", { name: /Subtask/ }))
    await user.type(screen.getByPlaceholderText(/Add a subtask/), "Book the venue{Enter}")
    api.fetchSubtasks.mockResolvedValue([subtask()])
    await notifyBranch("subtask.changed")
    await act(async () => create.resolve(subtask()))
    expect(report.mock.calls).toEqual([[1]])
    const remove = Promise.withResolvers<void>()
    api.deleteSubtask.mockReturnValue(remove.promise)
    await user.click(screen.getByRole("button", { name: "Delete subtask" }))
    await notifyBranch("subtask.changed")
    expect(report.mock.calls).toEqual([[1]])
    advanceSessionEpoch()
    await act(async () => remove.resolve())
    expect(report.mock.calls).toEqual([[1]])
  })

  it("reports confirmed changes after close but retires the old branch read", async () => {
    const report = vi.fn()
    const removing = Promise.withResolvers<void>()
    const lateRead = Promise.withResolvers<Todo[]>()
    serve([], [subtask()])
    api.deleteSubtask.mockReturnValue(removing.promise)
    const view = renderFeed({ openSubtaskCount: 1, onOpenSubtaskCountChange: report })
    await screen.findByText("Book the venue")
    api.fetchSubtasks.mockReturnValueOnce(lateRead.promise)
    await notifyBranch("subtask.changed")
    await userEvent.setup().click(screen.getByRole("button", { name: "Delete subtask" }))
    view.unmount()
    expect(report).not.toHaveBeenCalled()
    await act(async () => removing.resolve())
    await act(async () => lateRead.resolve([subtask(), subtask({ id: "another" })]))
    expect(report.mock.calls).toEqual([[0]])
  })

  it("applies the count to a late parent read without unmasking or replacing other fields", () => {
    const row = subtask({ id: TODO_ID, parentTodoId: null, openSubtaskCount: 1 })
    const patch = openSubtaskCountPatch(row, 0)
    const fresh = { ...row, title: "Another title" }
    expect(patch(fresh)).toEqual({ ...fresh, openSubtaskCount: 0 })
    for (const other of [{ ...row, hidden: true }, { ...row, userId: "another" }, { ...row, id: "other" }]) {
      expect(patch(other)).toBe(other)
    }
  })

  it("adds a subtask from the + menu and goes back to writing messages", async () => {
    const user = userEvent.setup()
    api.createSubtask.mockResolvedValue(subtask({ id: "s-new", title: "Order the cake" }))
    renderFeed()

    await user.click(await screen.findByRole("button", { name: "Add a subtask or attachment" }))
    await user.click(screen.getByRole("button", { name: /Subtask/ }))
    const box = screen.getByPlaceholderText(/Add a subtask/)
    await user.type(box, "Order the cake{Enter}")

    await waitFor(() => expect(api.createSubtask).toHaveBeenCalledWith(TODO_ID, { title: "Order the cake" }))
    expect(await screen.findByText("Order the cake")).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/Write in branch/)).toBeInTheDocument()
  })

  it("takes a subtask into work, then completes it, with the marker naming each step", async () => {
    const user = userEvent.setup()
    serve([], [subtask()])
    api.joinTodo.mockResolvedValue(subtask({ isWorking: true }))
    api.updateSubtask.mockResolvedValue(subtask({ status: "Done" as Todo["status"] }))
    renderFeed()

    // The round marker and the labelled footer button both take it into work.
    const [marker] = await screen.findAllByRole("button", { name: "Take subtask into work" })
    await user.click(marker)
    expect(api.joinTodo).toHaveBeenCalledWith("s-1")
    await user.click(await screen.findByRole("button", { name: "Complete subtask" }))
    await waitFor(() => expect(api.updateSubtask).toHaveBeenCalledWith("s-1", { status: "done" }))
    expect(await screen.findByRole("button", { name: "Reopen subtask" })).toBeInTheDocument()
  })

  it("puts a subtask back when completing it fails", async () => {
    const user = userEvent.setup()
    serve([], [subtask({ isWorking: true, workers: [{ userId: ME, name: "Grace Hopper", avatarUrl: null }], workerCount: 1 })])
    api.updateSubtask.mockRejectedValue(new Error("The subtask was deleted"))
    const report = vi.fn()
    renderFeed({ openSubtaskCount: 1, onOpenSubtaskCountChange: report })

    await user.click(await screen.findByRole("button", { name: "Complete subtask" }))

    expect(await screen.findByText("The subtask was deleted")).toBeInTheDocument()
    expect(report).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Complete subtask" })).toBeInTheDocument()
  })

  it("keeps a subtask conversation through a failed read, recovery and a deleted quote", async () => {
    const [reply, child] = subtaskConversation()
    serve([reply, child], [subtask()])
    api.fetchSubtasks.mockRejectedValueOnce(new Error("Unavailable"))
    renderFeed()
    await screen.findByText("Original venue")
    expectConversationOnce()
    expect(screen.getByText("Original venue")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Go to the quoted subtask" })).toBeNull()
    expect(screen.getByRole("button", { name: "Go to the quoted message" })).toBeEnabled()

    await notifyBranch()
    expect(await screen.findByText("Book the venue")).toBeInTheDocument()
    expectConversationOnce()
    expect(screen.queryByText("Original venue")).toBeNull()
    serve([reply, child])
    await notifyBranch("subtask.changed")
    expectConversationOnce()
    await waitFor(() => expect(screen.queryByText("Book the venue")).toBeNull())
    expectConversationOnce()
    expect(screen.queryByText("Deleted")).toBeNull()
    serve([{ ...reply, replyToDeleted: true }, child])
    await notifyBranch()
    expect(await screen.findByText("Deleted")).toBeInTheDocument()
    expect(screen.queryByText("Original venue")).toBeNull()
    expect(screen.getByText("Subtask deleted").closest("button")).toBeDisabled()
    expectConversationOnce()
  })

  it("catches up from a missed signal on the next comment when polling is paused for edits", async () => {
    const user = hoverUser()
    serve([message({ id: "c-own", authorId: ME, content: "Meet at ten", isOwn: true })], [subtask()])
    renderFeed({ isOwner: false })
    await user.hover(await screen.findByText("Meet at ten"))
    await user.click(screen.getByRole("button", { name: "Edit message" }))
    const editor = screen.getByDisplayValue("Meet at ten")
    await user.type(editor, " sharp")
    api.fetchSubtasks.mockResolvedValue([])
    await notifyBranch()
    await waitFor(() => expect(screen.queryByText("Book the venue")).toBeNull())
    expect(api.fetchSubtasks).toHaveBeenCalledTimes(2)
    expect(editor).toHaveValue("Meet at ten sharp")
  })

  it("catches up from a missed signal when the browser defers the poll", async () => {
    const now = vi.spyOn(Date, "now")
    try {
      serve([], [subtask()])
      const view = renderFeed()
      await screen.findByText("Book the venue")
      now.mockReturnValue(Date.now() + 9000)
      await notifyBranch()
      expect(api.fetchSubtasks).toHaveBeenCalledTimes(2)
      view.unmount()
    } finally { now.mockRestore() }
  })

  it("retries a failed subtask refresh on the next comment and then reuses the result", async () => {
    serve([], [subtask()])
    renderFeed()
    await screen.findByText("Book the venue")
    api.fetchSubtasks.mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue([subtask({ title: "Recovered venue" })])
    await notifyBranch("subtask.changed")
    expect(screen.getByText("Book the venue")).toBeInTheDocument()
    await notifyBranch()
    expect(await screen.findByText("Recovered venue")).toBeInTheDocument()
    await notifyBranch()
    expect(api.fetchSubtasks).toHaveBeenCalledTimes(3)
  })

  it("refreshes messages without rereading a loaded subtask list on every comment", async () => {
    // Keep animation frames live. Advance only the branch reconciliation callback.
    const intervals = vi.spyOn(globalThis, "setInterval")
    try {
      serve([], [subtask()])
      const view = renderFeed()
      await screen.findByText("Book the venue")
      expect(api.fetchSubtasks).toHaveBeenCalledTimes(1)
      for (const action of ["comment.added", "comment.updated", "comment.deleted"]) {
        await notifyBranch(action)
      }
      expect(api.fetchComments).toHaveBeenCalledTimes(4)
      expect(api.fetchSubtasks).toHaveBeenCalledTimes(1)

      await notifyBranch("subtask.changed")
      await notifyBranch("branch.activity")
      await notifyBranch("future.action")
      expect(api.fetchSubtasks).toHaveBeenCalledTimes(4)
      const poll = intervals.mock.calls.find(([, ms]) => ms === 9000)?.[0]
      if (typeof poll !== "function") throw new Error("Missing branch poll")
      await act(async () => { poll() })
      expect(api.fetchComments).toHaveBeenCalledTimes(8)
      expect(api.fetchSubtasks).toHaveBeenCalledTimes(5)
      view.unmount()
    } finally { intervals.mockRestore() }
  })

  it.each([0, 7])("reserves catch-up reads for changes after opening at key %i", async refreshKey => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    // The branch interval is longer than either catch-up window.
    try {
      const view = renderFeed({ refreshKey })
      await act(async () => vi.advanceTimersByTimeAsync(4000))
      expect(api.fetchComments).toHaveBeenCalledTimes(1)
      expect(api.fetchSubtasks).toHaveBeenCalledTimes(1)
      view.rerender(<BranchFeed todoId={TODO_ID} isOwner refreshKey={refreshKey + 1} />)
      await act(async () => vi.advanceTimersByTimeAsync(3600))
      expect(api.fetchComments).toHaveBeenCalledTimes(5)
      expect(api.fetchSubtasks).toHaveBeenCalledTimes(5)
      view.rerender(<BranchFeed todoId="another-task" isOwner refreshKey={refreshKey + 1} />)
      await act(async () => vi.advanceTimersByTimeAsync(4000))
      expect(api.fetchComments).toHaveBeenCalledTimes(6)
      expect(api.fetchSubtasks).toHaveBeenCalledTimes(6)
      view.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps both replies when late reads straddle a successful subtask deletion", async () => {
    const user = userEvent.setup()
    const deleting = Promise.withResolvers<void>()
    const before = Promise.withResolvers<Todo[]>()
    const during = Promise.withResolvers<Todo[]>()
    serve(subtaskConversation(), [subtask()])
    api.deleteSubtask.mockReturnValue(deleting.promise)
    const report = vi.fn()
    renderFeed({ openSubtaskCount: 1, onOpenSubtaskCountChange: report })
    await screen.findByText("Book the venue")
    api.fetchSubtasks.mockReturnValueOnce(before.promise).mockReturnValueOnce(during.promise)
    await notifyBranch("subtask.changed")
    await user.click(screen.getByRole("button", { name: "Delete subtask" }))
    expectConversationOnce()
    await waitFor(() => expect(screen.queryByText("Book the venue")).toBeNull())
    await act(async () => before.resolve([subtask(), subtask({ id: "s-2", title: "From first poll" })]))
    expect(screen.getByText("From first poll")).toBeInTheDocument()
    expect(screen.queryByText("Book the venue")).toBeNull()
    expectConversationOnce()
    await notifyBranch("subtask.changed")
    await act(async () => deleting.resolve())
    await act(async () => during.resolve([subtask(), subtask({ id: "s-2", title: "From second poll" })]))
    expect(await screen.findByText("From second poll")).toBeInTheDocument()
    expect(report.mock.calls).toEqual([[2], [1]])
    expect(screen.queryByText("Book the venue")).toBeNull()
    expectConversationOnce()
  })

  it.each(["rename", "delete"])("isolates a failed %s from a later successful rename and list changes", async action => {
    const user = userEvent.setup()
    const a = subtask()
    const b = subtask({ id: "s-2", title: "Invites", createdAt: "2026-10-26T08:30:00Z" })
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    serve(subtaskConversation(), [a, b, subtask({ id: "removed", title: "Removed elsewhere" })])
    renderFeed()
    await screen.findByText(a.title)
    if (action === "rename") {
      api.updateSubtask.mockReturnValueOnce(first.promise)
      await user.dblClick(screen.getByText(a.title))
      await user.keyboard("Draft{Enter}")
      expect(api.updateSubtask).toHaveBeenCalledWith(a.id, { title: "Draft" })
    } else {
      api.deleteSubtask.mockReturnValueOnce(first.promise)
      await user.click(within(deleteStripOf(a.title)).getByRole("button", { name: "Delete subtask" }))
      await waitFor(() => expect(screen.queryByText(a.title)).toBeNull())
    }
    api.updateSubtask.mockReturnValueOnce(second.promise)
    await user.dblClick(screen.getByText(b.title))
    await user.keyboard("Sent{Enter}")
    expect(api.updateSubtask).toHaveBeenCalledWith(b.id, { title: "Sent" })
    const read = Promise.withResolvers<Todo[]>()
    api.fetchSubtasks.mockReturnValueOnce(read.promise)
    await notifyBranch("subtask.changed")
    await act(async () => second.resolve())
    await act(async () => read.resolve([a, b, subtask({ id: "new", title: "Added elsewhere" })]))
    await act(async () => first.reject(new Error("Write refused")))
    expect(await screen.findByText("Write refused")).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText("Removed elsewhere")).toBeNull())
    expect(screen.getByText(a.title)).toBeInTheDocument()
    expect(screen.getByText("Sent")).toBeInTheDocument()
    expect(screen.getByText("Added elsewhere")).toBeInTheDocument()
    expect(screen.queryByText("Original venue")).toBeNull()
    expectConversationOnce()
  })

  it("ignores an older subtask list that arrives after a newer list", async () => {
    const initial = Promise.withResolvers<Todo[]>()
    api.fetchSubtasks.mockReturnValueOnce(initial.promise).mockResolvedValue([subtask({ title: "Latest venue" })])
    renderFeed()
    await notifyBranch()
    await screen.findByText("Latest venue")
    await act(async () => initial.resolve([subtask()]))
    expect(screen.getByText("Latest venue")).toBeInTheDocument()
    expect(screen.queryByText("Book the venue")).toBeNull()
  })

  it("attributes completion to its source when an older open subtask has the same title", async () => {
    const completed = {
      ...message({ isSystemComment: true, content: "Bob completed a subtask: Same title" }),
      sourceSubtaskId: "s-2",
    }
    serve([completed], [
      subtask({ title: "Same title" }),
      subtask({ id: "s-2", title: "Same title", status: TodoStatus.Done, createdAt: "2026-10-26T08:30:00Z" }),
    ])
    renderFeed()

    expect(await screen.findByText("Bob")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Reopen subtask" })).toBeInTheDocument()
    expect(screen.queryByText("Bob completed a subtask: Same title")).not.toBeInTheDocument()
  })

  it("keeps completion attribution after an identity-backed subtask is renamed", async () => {
    const completed = {
      ...message({ isSystemComment: true, content: "Bob completed a subtask: Original title" }),
      sourceSubtaskId: "s-1",
    }
    serve([completed], [subtask({ title: "Renamed title", status: TodoStatus.Done })])
    renderFeed()

    expect(await screen.findByText("Bob")).toBeInTheDocument()
    expect(screen.getByText("Renamed title")).toBeInTheDocument()
    expect(screen.queryByText("Bob completed a subtask: Original title")).not.toBeInTheDocument()
  })

  it("retains another same-title subtask's completion through deletion and live polling", async () => {
    const user = hoverUser()
    const first = subtask({ title: "Same title", status: TodoStatus.Done })
    const second = subtask({ id: "s-2", title: "Same title", status: TodoStatus.Done, createdAt: "2026-10-26T08:30:00Z" })
    const firstActivity = {
      ...message({ id: "complete-first", isSystemComment: true, content: "Alice completed a subtask: Same title" }),
      sourceSubtaskId: first.id,
    }
    const secondActivity = {
      ...message({ id: "complete-second", isSystemComment: true, content: "Bob completed a subtask: Same title" }),
      sourceSubtaskId: second.id,
    }
    serve([firstActivity, secondActivity], [first, second])
    api.deleteSubtask.mockImplementationOnce(async () => {
      serve([secondActivity], [second])
    })
    renderFeed()
    await screen.findByText("Bob")
    const strip = deleteStripOf(screen.getAllByText("Same title")[0])
    await user.hover(strip)
    await user.click(within(strip).getByRole("button", { name: "Delete subtask" }))
    await waitFor(() => expect(screen.getAllByText("Same title")).toHaveLength(1))

    const onChange = vi.mocked(useBranchRoom).mock.calls.at(-1)![1]
    await act(async () => {
      onChange({ action: "SubtaskChanged", taskId: TODO_ID, entityId: first.id, actorId: "someone-else", timestamp: firstActivity.createdAt })
    })

    await waitFor(() => expect(api.fetchComments.mock.calls.length).toBeGreaterThanOrEqual(2))
    expect(screen.getByText("Bob")).toBeInTheDocument()
    expect(screen.queryByText("Alice")).not.toBeInTheDocument()
    expect(api.deleteSubtask).toHaveBeenCalledWith(first.id)
  })

  it.each([undefined, null])("keeps legacy activity without guessing a source from a unique title (%s)", async (sourceSubtaskId) => {
    serve([message({ isSystemComment: true, content: "Legacy Actor completed a subtask: Book the venue", sourceSubtaskId })], [
      subtask({ status: TodoStatus.Done }),
    ])
    renderFeed()

    expect(await screen.findByText("Sub task completed")).toBeInTheDocument()
    expect(screen.queryByText("Legacy Actor")).not.toBeInTheDocument()
    expect(screen.queryByText("Legacy Actor completed a subtask: Book the venue")).not.toBeInTheDocument()
  })

  it("preserves ambiguous legacy activity through deletion and learns its source from polling", async () => {
    const user = hoverUser()
    const first = subtask({ title: "Same title", status: TodoStatus.Done })
    const second = subtask({ id: "s-2", title: "Same title", status: TodoStatus.Done, createdAt: "2026-10-26T08:30:00Z" })
    const legacy = message({ isSystemComment: true, content: "Bob completed a subtask: Same title", sourceSubtaskId: null })
    serve([legacy], [first, second])
    api.deleteSubtask.mockResolvedValue(undefined)
    renderFeed()
    await waitFor(() => expect(screen.getAllByText("Sub task completed")).toHaveLength(2))
    expect(screen.queryByText("Bob")).not.toBeInTheDocument()
    const strip = deleteStripOf(screen.getAllByText("Same title")[0])
    await user.hover(strip)
    await user.click(within(strip).getByRole("button", { name: "Delete subtask" }))
    await waitFor(() => expect(screen.getAllByText("Same title")).toHaveLength(1))
    expect(screen.queryByText("Bob")).not.toBeInTheDocument()
    serve([{ ...legacy, sourceSubtaskId: second.id }], [second])

    const onChange = vi.mocked(useBranchRoom).mock.calls.at(-1)![1]
    await act(async () => {
      onChange({ action: "SubtaskChanged", taskId: TODO_ID, entityId: second.id, actorId: "someone-else", timestamp: legacy.createdAt })
    })

    expect(await screen.findByText("Bob")).toBeInTheDocument()
    expect(screen.queryByText("Sub task completed")).not.toBeInTheDocument()
  })

  it("never pairs another source's activity by a matching display title", async () => {
    serve([message({ isSystemComment: true, content: "Other Actor completed a subtask: Book the venue", sourceSubtaskId: "deleted-source" })], [
      subtask({ status: TodoStatus.Done }),
    ])
    renderFeed()

    expect(await screen.findByText("Sub task completed")).toBeInTheDocument()
    expect(screen.queryByText("Other Actor")).not.toBeInTheDocument()
  })

  it("orders sub-millisecond completions by the full API timestamp", async () => {
    serve([
      message({ id: "z", sourceSubtaskId: "s-1", isSystemComment: true, content: "Alice completed a subtask: Earlier", createdAt: "2026-10-26T10:00:00.123101Z" }),
      message({ id: "a", sourceSubtaskId: "s-1", isSystemComment: true, content: "Bob completed a subtask: Later", createdAt: "2026-10-26T10:00:00.123102Z" }),
    ], [subtask({ status: TodoStatus.Done })])
    renderFeed()
    expect(await screen.findByText("Bob")).toBeInTheDocument()
    expect(screen.queryByText("Alice")).toBeNull()
  })

  it("folds subtask events without title detail into their source card", async () => {
    serve([
      message({ id: "added", sourceSubtaskId: "s-1", isSystemComment: true, content: "Alice added a subtask" }),
      message({ id: "done", sourceSubtaskId: "s-1", isSystemComment: true, content: "Bob completed a subtask" }),
      message({ id: "plain", content: "I've completed a subtask" }),
    ], [subtask({ status: TodoStatus.Done })])
    renderFeed()
    expect(await screen.findByText("I've completed a subtask")).toBeInTheDocument()
    expect(screen.queryByText("Alice added a subtask")).toBeNull()
    expect(screen.queryByText("Bob completed a subtask")).toBeNull()
    expect(screen.getByText("Bob")).toBeInTheDocument()
  })

  it("ignores a completion verb inside a title in the creation event", async () => {
    serve([message({
      isSystemComment: true, content: "Alice added a subtask: Bob completed a subtask: demo", sourceSubtaskId: "s-1",
    })], [subtask({ status: TodoStatus.Done })])
    renderFeed()
    expect(await screen.findByText("Sub task completed")).toBeInTheDocument()
    expect(screen.queryByText("Alice added a subtask: Bob")).toBeNull()
  })

  it("uses the latest loaded completion for an exact source and ignores newer legacy text", async () => {
    serve([
      message({ id: "old", isSystemComment: true, content: "Alice completed a subtask: Original title", sourceSubtaskId: "s-1", createdAt: "2026-10-26T10:00:00.1Z" }),
      message({ id: "new", isSystemComment: true, content: "Bob completed a subtask: Different title", sourceSubtaskId: "s-1", createdAt: "2026-10-26T10:00:00.11Z" }),
      message({ id: "legacy", isSystemComment: true, content: "Legacy Actor completed a subtask: Renamed title", createdAt: "2026-10-26T11:00:00Z" }),
    ], [subtask({ title: "Renamed title", status: TodoStatus.Done })])
    renderFeed()

    expect(await screen.findByText("Bob")).toBeInTheDocument()
    expect(screen.queryByText("Alice")).not.toBeInTheDocument()
    expect(screen.queryByText("Legacy Actor")).not.toBeInTheDocument()
  })

  it("restores the selected source's attribution when deletion fails", async () => {
    const user = hoverUser()
    serve([
      message({ id: "first", isSystemComment: true, content: "Alice completed a subtask: Previous title", sourceSubtaskId: "s-1" }),
      message({ id: "second", isSystemComment: true, content: "Bob completed a subtask: Same title", sourceSubtaskId: "s-2" }),
    ], [
      subtask({ title: "Renamed title", status: TodoStatus.Done }),
      subtask({ id: "s-2", title: "Same title", status: TodoStatus.Done, createdAt: "2026-10-26T08:30:00Z" }),
    ])
    api.deleteSubtask.mockRejectedValue(new Error("Synthetic delete refusal"))
    renderFeed()
    await screen.findByText("Alice")
    const strip = deleteStripOf("Renamed title")
    await user.hover(strip)
    await user.click(within(strip).getByRole("button", { name: "Delete subtask" }))

    expect(await screen.findByText("Synthetic delete refusal")).toBeInTheDocument()
    expect(await screen.findByText("Alice")).toBeInTheDocument()
    expect(screen.getByText("Bob")).toBeInTheDocument()
    expect(screen.getByText("Renamed title")).toBeInTheDocument()
  })

  it("deletes a subtask, and brings it back with the reason when the server refuses", async () => {
    const user = hoverUser()
    serve([], [subtask(), subtask({ id: "s-2", title: "Send invites", createdAt: "2026-10-26T08:30:00Z" })])
    api.deleteSubtask.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Only the author can delete this subtask"))
    renderFeed()

    await screen.findByText("Book the venue")
    const venueStrip = deleteStripOf("Book the venue")
    await user.hover(venueStrip)
    await user.click(within(venueStrip).getByRole("button", { name: "Delete subtask" }))
    await waitFor(() => expect(screen.queryByText("Book the venue")).not.toBeInTheDocument())
    expect(api.deleteSubtask).toHaveBeenCalledWith("s-1")

    const invitesStrip = deleteStripOf("Send invites")
    await user.hover(invitesStrip)
    await user.click(within(invitesStrip).getByRole("button", { name: "Delete subtask" }))
    expect(await screen.findByText("Only the author can delete this subtask")).toBeInTheDocument()
    expect(screen.getByText("Send invites")).toBeInTheDocument()
  })

  it("deletes a subtask from the keyboard alone, the panel sliding in when Tab reaches it", async () => {
    const user = userEvent.setup()
    serve([], [subtask()])
    api.deleteSubtask.mockResolvedValue(undefined)
    renderFeed()
    await screen.findByText("Book the venue")

    // The delete button comes last in the card, after the controls the card already had.
    const [marker] = screen.getAllByRole("button", { name: "Take subtask into work" })
    await tabTo(user, marker)
    for (const name of ["Edit subtask", "Reply to subtask", "Take subtask into work", "Delete subtask"]) {
      await user.tab()
      expect(document.activeElement).toHaveAccessibleName(name)
    }
    const remove = screen.getByRole("button", { name: "Delete subtask" })
    await waitFor(() => expect(remove).toHaveStyle(SLID_IN))

    await user.tab({ shift: true })
    await waitFor(() => expect(remove).toHaveStyle(PARKED))
    await user.tab()
    await waitFor(() => expect(remove).toHaveStyle(SLID_IN))

    await user.keyboard("{Enter}")
    await waitFor(() => expect(screen.queryByText("Book the venue")).not.toBeInTheDocument())
    expect(api.deleteSubtask).toHaveBeenCalledWith("s-1")
  })

  it("slides the delete panel in for the pointer only over the strip, and pointer focus does not hold it", async () => {
    const user = userEvent.setup()
    serve([], [subtask()])
    renderFeed()
    const title = await screen.findByText("Book the venue")
    const remove = screen.getByRole("button", { name: "Delete subtask" })
    expect(remove).toHaveStyle(PARKED)

    // The card's own actions hide under an open panel, so showing them means it is closed.
    const cardActions = screen.getByRole("button", { name: "Edit subtask" }).parentElement!
    await user.hover(title)
    expect(cardActions).toHaveStyle({ opacity: "1" })
    expect(remove).toHaveStyle(PARKED)
    await user.hover(deleteStripOf("Book the venue"))
    expect(cardActions).toHaveStyle({ opacity: "0" })
    await waitFor(() => expect(remove).toHaveStyle(SLID_IN))

    // Pressing the button focuses it, as a click does on Windows; dragging off before letting go
    // must park the panel all the same, because that focus came from the pointer.
    await user.pointer({ keys: "[MouseLeft>]", target: remove })
    expect(remove).toHaveFocus()
    await user.pointer({ target: title })
    await user.pointer({ keys: "[/MouseLeft]", target: title })
    await waitFor(() => expect(remove).toHaveStyle(PARKED))
    expect(remove).toHaveFocus()
    expect(api.deleteSubtask).not.toHaveBeenCalled()
  })

  it("gives the delete button only to the task owner or the subtask's creator", async () => {
    serve([], [
      subtask({ title: "Mine" }),
      subtask({ id: "s-2", title: "Ada's", userId: "user-ada", createdByUserId: "user-ada", createdAt: "2026-10-26T08:30:00Z" }),
    ])
    renderFeed({ isOwner: false })
    await screen.findByText("Ada's")

    expect(screen.getAllByRole("button", { name: "Delete subtask" })).toHaveLength(1)
    expect(within(deleteStripOf("Mine")).getByRole("button", { name: "Delete subtask" })).toBeInTheDocument()
  })

  it("writes the task description from the + menu and reloads the note", async () => {
    const user = userEvent.setup()
    const onSaveDescription = vi.fn().mockResolvedValue(undefined)
    renderFeed({ onSaveDescription })

    await user.click(await screen.findByRole("button", { name: "Add a subtask or attachment" }))
    await user.click(screen.getByRole("button", { name: /Task description/ }))
    await user.type(screen.getByPlaceholderText(/Enter task description/), "Agenda and owners{Enter}")

    await waitFor(() => expect(onSaveDescription).toHaveBeenCalledWith("Agenda and owners"))
    await waitFor(() => expect(api.fetchComments.mock.calls.length).toBeGreaterThanOrEqual(2))
  })

  it("edits the author's note in place for the owner", async () => {
    const user = userEvent.setup()
    const onSaveDescription = vi.fn().mockResolvedValue(undefined)
    serve([message({ id: "genesis", isGenesisComment: true, authorName: "Grace Hopper", content: "Agenda" })])
    renderFeed({ onSaveDescription })

    expect(await screen.findByText("Agenda")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Edit" }))
    const note = screen.getByDisplayValue("Agenda")
    await user.clear(note)
    await user.type(note, "Agenda and owners")
    fireEvent.keyDown(note, { key: "Enter", isComposing: true })
    fireEvent.keyDown(note, { key: "Escape", isComposing: true })
    expect(onSaveDescription).not.toHaveBeenCalled()
    expect(note).toHaveFocus()
    await user.keyboard("{Enter}")

    await waitFor(() => expect(onSaveDescription).toHaveBeenCalledWith("Agenda and owners"))
  })

  it("only closes the submitted note draft, keeping later edits through a reload and failed retry", async () => {
    const user = userEvent.setup()
    const save = Promise.withResolvers<void>()
    const onSaveDescription = vi.fn().mockReturnValueOnce(save.promise).mockRejectedValueOnce(new Error("Offline"))
    const note = message({ id: "note", isGenesisComment: true, content: "Agenda" })
    serve([note])
    renderFeed({ onSaveDescription })
    await user.click(await screen.findByRole("button", { name: "Edit" }))
    const input = screen.getByDisplayValue("Agenda")
    fireEvent.change(input, { target: { value: "First" } })
    await user.keyboard("{Enter}{Enter}")
    expect(onSaveDescription).toHaveBeenCalledTimes(1)
    fireEvent.change(input, { target: { value: "Second" } })
    serve([{ ...note, content: "First" }])
    await act(async () => save.resolve())
    expect(input).toHaveFocus()
    expect(input).toHaveValue("Second")
    await user.keyboard("{Enter}")
    expect(onSaveDescription).toHaveBeenLastCalledWith("Second")
    expect(await screen.findByRole("alert")).toHaveTextContent("Offline")
    expect(input).toHaveValue("Second")
  })

  it("asks before completing a task that still has open subtasks", async () => {
    const user = userEvent.setup()
    const onCompleteTask = vi.fn().mockResolvedValue(undefined)
    serve([], [subtask(), subtask({ id: "s-2", title: "Send invites" })])
    renderFeed({ onCompleteTask })

    await screen.findByText("Send invites")
    await user.click(screen.getByRole("button", { name: "Add a subtask or attachment" }))
    await user.click(screen.getByRole("button", { name: /Complete task/ }))

    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("Some subtasks are still open")).toBeInTheDocument()
    expect(within(dialog).getByText(/2 unfinished subtasks/)).toBeInTheDocument()
    expect(onCompleteTask).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole("button", { name: "Complete anyway" }))
    await waitFor(() => expect(onCompleteTask).toHaveBeenCalledTimes(1))
  })

  it("completes at once when every subtask is done", async () => {
    const user = userEvent.setup()
    const onCompleteTask = vi.fn().mockResolvedValue(undefined)
    serve([], [subtask({ status: "Done" as Todo["status"] })])
    renderFeed({ onCompleteTask })

    await screen.findByText("Book the venue")
    await user.click(screen.getByRole("button", { name: "Add a subtask or attachment" }))
    await user.click(screen.getByRole("button", { name: /Complete task/ }))

    await waitFor(() => expect(onCompleteTask).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("appends the last page in server order, including after saving the author's note", async () => {
    const user = userEvent.setup()
    const note = message({ id: "note", isGenesisComment: true, content: "Agenda" })
    const rows = activities(50)
    const timeline = [note, ...rows]
    servePages(timeline)
    renderFeed({ onSaveDescription: async content => { timeline[0] = { ...note, content } } })

    for (const edit of [false, true]) {
      if (edit) {
        await user.click(screen.getByRole("button", { name: "Edit" }))
        await user.type(screen.getByDisplayValue("Agenda"), " updated")
        await user.click(screen.getByRole("button", { name: "Save" }))
        expect(await screen.findByText("Agenda updated", { selector: "p" })).toBeInTheDocument()
      }
      await user.click(await screen.findByRole("button", { name: "Load more messages" }))
      expect(api.fetchComments.mock.calls.at(-1)).toEqual([TODO_ID, 2, 50, { silent: true }])
      expect(activityTexts()).toEqual(rows.map(c => c.content))
      expect(screen.queryByRole("button", { name: /Load .*messages/ })).toBeNull()
    }
  })

  it("merges repeated realtime reads and a pending page click without duplicate rows", async () => {
    const rows = activities(51)
    servePages(rows)
    renderFeed()
    const more = await screen.findByRole("button", { name: /Load .*messages/ })
    let finish!: () => void
    api.fetchComments.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ items: rows.slice(50), totalCount: rows.length })
    }))
    await userEvent.click(more)
    expect(more).toBeDisabled()
    await notifyBranch()
    await notifyBranch()
    await act(async () => finish())
    expect(activityTexts()).toEqual(rows.map(c => c.content))
    expect(screen.queryByRole("button", { name: /Load .*messages/ })).toBeNull()
  })

  it("rereads the opened prefix for an edit from another device on the same account", async () => {
    const first = message({ id: "000", authorId: ME, isOwn: true, format: "markdown-v1", revision: 1, content: "**Before**" })
    const rows = [first, ...activities(51).slice(1)]
    servePages(rows)
    renderFeed()
    await userEvent.click(await screen.findByRole("button", { name: "Load more messages" }))
    await screen.findByText("Before", { selector: "strong" })
    rows[0] = { ...first, content: "**After**", revision: 2 }
    await notifyBranch("comment.updated", first.id, ME)
    expect(await screen.findByText("After", { selector: "strong" })).toBeVisible()
    expect(screen.queryByText("Before")).toBeNull()
    // The edit can arrive before the last row has finished fading in.
    await waitFor(() => expect(screen.getByText("Activity 50")).toBeVisible())
  })

  it("reconciles an equal-count deletion and addition on a missed room event without losing the open pages", async () => {
    const intervals = vi.spyOn(globalThis, "setInterval")
    try {
      const all = activities(52).map((row, i) => ({
        ...row, createdAt: new Date(Date.parse(row.createdAt) + i).toISOString(),
      }))
      const rows = all.slice(0, 51)
      servePages(rows)
      renderFeed()
      await userEvent.click(await screen.findByRole("button", { name: "Load more messages" }))
      expect(activityTexts()).toHaveLength(51)
      const day = screen.getByText(formatDayLabel(rows[0].createdAt))
      rows.splice(0, rows.length, ...all.slice(1))
      const poll = intervals.mock.calls.find(([, ms]) => ms === 9000)?.[0]
      if (typeof poll !== "function") throw new Error("Missing branch poll")
      await act(async () => { poll() })
      expect(activityTexts()).toEqual(rows.map(row => row.content))
      expect(screen.getByText(formatDayLabel(rows[0].createdAt))).toBe(day)
      expect(screen.queryByRole("button", { name: "Load more messages" })).toBeNull()
    } finally { intervals.mockRestore() }
  })

  it("redacts a deleted row, its quote and reply chip even if refresh fails and an old request arrives", async () => {
    const [target, child] = subtaskConversation()
    const delayed = Promise.withResolvers<{ items: TodoComment[]; totalCount: number }>()
    serve([target, child], [subtask()])
    renderFeed()
    const body = await screen.findByText(target.content, { selector: "p" })
    fireEvent.mouseEnter(body)
    fireEvent.click(within(body.parentElement!).getByRole("button", { name: "Reply" }))
    const composer = screen.getByPlaceholderText(/Write in branch/)
    fireEvent.change(composer, { target: { value: "Keep my unsent draft" } })
    expect(screen.getAllByText(target.content).length).toBeGreaterThan(1)
    api.fetchComments.mockReturnValueOnce(delayed.promise).mockRejectedValueOnce(new Error("Offline"))
    await notifyBranch()
    await notifyBranch("comment.deleted", target.id)
    await waitFor(() => expect(screen.queryByText(target.content)).toBeNull())
    expect(screen.getByText("Message deleted")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cancel reply" })).toBeNull()
    expect(composer).toHaveValue("Keep my unsent draft")
    await act(async () => delayed.resolve({ items: [target, child], totalCount: 2 }))
    expect(screen.queryByText(target.content)).toBeNull()
    expect(screen.getByText("Message deleted")).toBeInTheDocument()
  })

  it.each(["source", "reply"])("does not restore a deleted %s from a delayed POST when the verification read fails", async deleted => {
    const target = message({ content: "Private original text", format: "plain" })
    const posted = message({
      id: "just-created", content: "Pending response", authorId: ME, isOwn: true,
      replyToType: "comment", replyToId: target.id, replyToPreview: target.content,
    })
    const response = Promise.withResolvers<TodoComment>()
    serve([target])
    api.addComment.mockReturnValueOnce(response.promise)
    renderFeed()
    await screen.findByText(target.content)
    fireEvent.click(screen.getByRole("button", { name: "Reply" }))
    const composer = screen.getByPlaceholderText(/Write in branch/)
    fireEvent.change(composer, { target: { value: posted.content } })
    fireEvent.click(screen.getByRole("button", { name: "Send message" }))
    expect(api.addComment).toHaveBeenCalledTimes(1)
    api.fetchComments.mockRejectedValue(new Error("Offline"))
    await notifyBranch("comment.deleted", deleted === "source" ? target.id : posted.id, ME)
    await act(async () => response.resolve(posted))
    expect(composer).toHaveValue("")
    if (deleted === "source") {
      expect(screen.getByText(posted.content)).toBeInTheDocument()
      expect(screen.getByText("Message deleted")).toBeInTheDocument()
      await waitFor(() => expect(screen.queryByText(target.content)).toBeNull())
    } else {
      expect(screen.queryByText(posted.content)).toBeNull()
      await waitFor(() => expect(screen.getAllByText(target.content)).toHaveLength(1))
    }
  })

  it("keeps a sparse live page and its edited draft as a new page starts, until a confirmed removal", async () => {
    const mine = message({ id: "149", isOwn: true, authorId: ME, content: "Message 150" })
    const rows = [...activities(149), mine]
    servePages(rows)
    renderFeed()
    await screen.findByText("Activity 49")
    await notifyBranch()
    const body = await screen.findByText(mine.content)
    fireEvent.mouseEnter(body)
    fireEvent.click(screen.getByRole("button", { name: "Edit message" }))
    fireEvent.change(screen.getByLabelText("Message source"), { target: { value: "Not saved" } })
    rows.push(message({ id: "150", content: "Message 151" }))
    await notifyBranch("comment.updated", "002")
    await notifyBranch("comment.updated", "003")
    expect(screen.getByText("Message 151")).toBeInTheDocument()
    expect(screen.getByText("Activity 100")).toBeInTheDocument()
    expect(screen.getByLabelText("Message source")).toHaveValue("Not saved")
    expect(api.fetchComments.mock.calls.map(call => call[1])).not.toContain(2)
    rows.splice(149, 1)
    api.fetchComments.mockRejectedValue(new Error("Offline"))
    await notifyBranch("comment.deleted", mine.id, ME)
    expect(screen.queryByLabelText("Message source")).toBeNull()
    expect(screen.queryByText(mine.content)).toBeNull()
  })

  it.each(["same", "other"])("keeps a newer %s message draft when the previous PUT resolves", async next => {
    const a = message({ id: "a", content: "First", isOwn: true, authorId: ME, revision: 1, format: "plain" })
    const b = message({ ...a, id: "b", content: "Second" })
    const response = Promise.withResolvers<TodoComment>()
    api.updateComment.mockReturnValueOnce(response.promise).mockResolvedValueOnce({ ...a, content: "New draft", revision: 3 })
    serve([a, b])
    renderFeed()
    const edit = (body: HTMLElement) => {
      fireEvent.mouseEnter(body)
      fireEvent.click(within(body.parentElement!).getByRole("button", { name: "Edit message" }))
    }
    edit(await screen.findByText(a.content))
    const input = () => screen.getByLabelText("Message source")
    fireEvent.change(input(), { target: { value: "Saving" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    if (next === "other") edit(screen.getByText(b.content))
    fireEvent.change(input(), { target: { value: "New draft" } })
    await act(async () => response.resolve({ ...a, content: "Saving", revision: 2 }))
    expect(input()).toHaveValue("New draft")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(api.updateComment).toHaveBeenLastCalledWith(TODO_ID, next === "same" ? a.id : b.id, "New draft", {
      format: "plain", expectedRevision: next === "same" ? 2 : 1,
    })
    await waitFor(() => expect(screen.queryByLabelText("Message source")).toBeNull())
  })

  it("explains an unloaded quote and focuses the original after the missing page is opened", async () => {
    const [original, answer] = subtaskConversation()
    const rows = [...activities(100), answer]
    rows[50] = original
    serve([], [subtask()])
    servePages(rows)
    renderFeed()
    await screen.findByText("Activity 49")
    await notifyBranch()
    const jump = () => screen.getByRole("button", { name: "Go to the quoted message" })
    fireEvent.click(jump())
    expect(screen.getByText(/The original message is not loaded/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Load more messages" }))
    const body = await screen.findByText(original.content, { selector: "p" })
    expect(screen.queryByText(/The original message is not loaded/)).toBeNull()
    fireEvent.click(jump())
    expect(body.parentElement).toHaveFocus()
  })

  it("focuses and highlights a quote and the author's note immediately with reduced motion", async () => {
    const media = window.matchMedia
    const reduced = { matches: true, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }
    vi.stubGlobal("matchMedia", (query: string) => query.includes("prefers-reduced-motion")
      ? reduced : media?.(query) ?? { ...reduced, matches: false })
    try {
      const [original, answer] = subtaskConversation()
      serve([message({ id: "note", isGenesisComment: true, content: "Branch overview" }), original, answer], [subtask()])
      const view = renderFeed()
      const row = (await screen.findByText(original.content, { selector: "p" })).parentElement!
      row.scrollIntoView = vi.fn()
      fireEvent.click(screen.getByRole("button", { name: "Go to the quoted message" }))
      expect(row).toHaveFocus()
      expect(row).toHaveClass("reply-flash")
      expect(row.scrollIntoView).toHaveBeenCalledWith({ behavior: "instant", block: "center" })
      const feed = view.container.querySelector<HTMLElement>(".branch-scroll")!
      feed.scrollTo = vi.fn()
      fireEvent.scroll(feed, { target: { scrollTop: 160 } })
      fireEvent.click(screen.getByRole("button", { name: "Scroll up to the author's note" }))
      expect(feed.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "instant" })
      expect(document.activeElement).toHaveClass("genesis-highlight")
    } finally { vi.unstubAllGlobals() }
  })

  it("refreshes a live quote and removes its detached snapshot without an edit to the reply", async () => {
    const reply = message({
      replyToType: "comment", replyToId: "target", replyToAuthorId: "author",
      replyToAuthorName: "Original author", replyToPreview: "Original quote",
    })
    serve([reply])
    renderFeed()
    await screen.findByText("Original quote")
    serve([{ ...reply, replyToPreview: "Edited quote" }])
    await notifyBranch()
    expect(screen.getByText("Edited quote")).toBeInTheDocument()
    serve([message()])
    await notifyBranch()
    expect(screen.queryByText("Edited quote")).toBeNull()
    expect(screen.queryByText("Original author")).toBeNull()
    expect(screen.getByText(reply.content)).toBeInTheDocument()
  })

  it.each(["initial", "room", "page"])("ignores an older %s read arriving after a quote has been cleared", async source => {
    const reply = message({
      replyToType: "comment", replyToId: "target", replyToPreview: "Former quote", replyToDeleted: true,
    })
    const prefix = source === "page" ? activities(50) : []
    const totalCount = prefix.length + 1
    const delayed = Promise.withResolvers<{ items: TodoComment[]; totalCount: number }>()
    if (source === "initial") api.fetchComments.mockReturnValueOnce(delayed.promise)
    else servePages([...prefix, reply])
    renderFeed()
    if (source === "room") {
      await screen.findByText("Message deleted")
      expect(screen.queryByText("Former quote")).toBeNull()
      api.fetchComments.mockReturnValueOnce(delayed.promise)
      await notifyBranch()
    } else if (source === "page") {
      const more = await screen.findByRole("button", { name: "Load more messages" })
      api.fetchComments.mockReturnValueOnce(delayed.promise)
      await userEvent.click(more)
    }
    servePages([...prefix, message()])
    await notifyBranch()
    expect(await screen.findByText(reply.content)).toBeInTheDocument()
    expect(screen.queryByText("Former quote")).toBeNull()
    await act(async () => delayed.resolve({ items: [reply], totalCount }))
    expect(screen.queryByText("Former quote")).toBeNull()
    expect(screen.queryByText("Message deleted")).toBeNull()
    expect(screen.getByText(reply.content)).toBeInTheDocument()
  })

  it("still applies a pending room update when the next request fails", async () => {
    serve([message()])
    renderFeed()
    await screen.findByText("The draft is ready")
    const pending = Promise.withResolvers<{ items: TodoComment[]; totalCount: number }>()
    api.fetchComments.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error("Offline"))
    await notifyBranch()
    await notifyBranch()
    await act(async () => pending.resolve({ items: [message({ content: "Latest edit" })], totalCount: 1 }))
    expect(screen.getByText("Latest edit")).toBeInTheDocument()
  })

  it("refreshes the prefix after a deletion between the two pages of a room update", async () => {
    const rows = activities(50)
    servePages(rows)
    renderFeed()
    await screen.findByText("Activity 49")
    const after = activities(51).slice(1)
    api.fetchComments.mockResolvedValueOnce({ items: rows, totalCount: 51 })
      .mockResolvedValueOnce({ items: [], totalCount: 50 })
    servePages(after)
    await notifyBranch()
    expect(api.fetchComments.mock.calls.map(call => call[1])).toEqual([1, 1, 2, 1])
    await waitFor(() => expect(screen.queryByText("Activity 0")).toBeNull())
    expect(activityTexts()).toEqual(after.map(row => row.content))
  })

  it("reads a newly started last page on the realtime notification that announces it", async () => {
    const rows = activities(50)
    servePages(rows)
    renderFeed()
    await screen.findByText("Activity 49")
    rows.push(message({
      id: "new", content: "Activity 50", isSystemComment: true, authorName: "",
      createdAt: "2026-10-26T09:00:00.100Z",
    }))
    await notifyBranch()
    expect(api.fetchComments.mock.calls.map(call => call[1])).toEqual([1, 1, 2])
    expect(activityTexts()).toEqual(rows.map(c => c.content))
  })

  it("fills the middle page ahead of an already visible realtime tail", async () => {
    const rows = activities(101)
    servePages(rows)
    renderFeed()
    await screen.findByText("Activity 49")
    await notifyBranch()
    expect(activityTexts()).toEqual([...rows.slice(0, 50), rows[100]].map(c => c.content))
    await userEvent.click(screen.getByRole("button", { name: "Load more messages" }))
    expect(activityTexts()).toEqual(rows.map(c => c.content))
    expect(api.fetchComments.mock.calls.map(call => call[1])).toEqual([1, 3, 2])
    expect(screen.queryByRole("button", { name: "Load more messages" })).toBeNull()
  })

  it("counts a posted message once when realtime delivers it before the post response", async () => {
    const user = userEvent.setup()
    const rows = activities(49)
    servePages(rows)
    const posted = message({ id: "posted", content: "Just sent", isOwn: true })
    let finish!: () => void
    api.addComment.mockImplementationOnce(() => {
      rows.push(posted)
      return new Promise(resolve => { finish = () => resolve(posted) })
    })
    renderFeed()
    await screen.findByText("Activity 48")
    await user.type(screen.getByPlaceholderText(/Write in branch/), posted.content)
    await user.click(screen.getByRole("button", { name: "Send message" }))
    await notifyBranch()
    await act(async () => finish())
    expect(screen.getAllByText(posted.content)).toHaveLength(1)
    expect(screen.queryByRole("button", { name: "Load more messages" })).toBeNull()
  })

  it.each(["POST first", "poll first"])("keeps API timestamp and ID order with out-of-order delivery (%s)", async (delivery) => {
    const user = userEvent.setup()
    // The earliest row has the largest ID. The other three tie, including one
    // spelling of the same instant with extra trailing zeroes.
    const rows = [
      message({ id: "00000000-0000-0000-0000-000000000004", createdAt: "2026-10-26T09:00:00.123399Z", content: "Ordered row 1" }),
      message({ id: "00000000-0000-0000-0000-000000000001", createdAt: "2026-10-26T09:00:00.1234Z", content: "Ordered row 2" }),
      message({ id: "00000000-0000-0000-0000-000000000002", createdAt: "2026-10-26T09:00:00.1234000Z", content: "Ordered row 3" }),
      message({ id: "00000000-0000-0000-0000-000000000003", createdAt: "2026-10-26T09:00:00.1234Z", content: "Ordered row 4" }),
    ]
    const posted = delivery === "POST first" ? rows[3] : rows[1]
    let finishPost!: () => void
    api.addComment.mockImplementationOnce(() => new Promise(resolve => { finishPost = () => resolve(posted) }))
    renderFeed()
    await user.type(await screen.findByPlaceholderText(/Write in branch/), posted.content)
    await user.click(screen.getByRole("button", { name: "Send message" }))

    if (delivery === "POST first") {
      await act(async () => finishPost())
      serve(rows)
      await notifyBranch()
    } else {
      serve(rows.filter(row => row.id !== posted.id))
      await notifyBranch()
      await act(async () => finishPost())
    }

    expect(screen.getAllByText(/^Ordered row \d$/).map(el => el.textContent)).toEqual(rows.map(row => row.content))
  })

  it("only calls a branch empty after a successful read, even after repeated failures", async () => {
    api.fetchComments.mockRejectedValueOnce(new Error("Offline")).mockRejectedValueOnce(new Error("Offline"))
    renderFeed()
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load messages")
    expect(screen.queryByText("No messages yet")).toBeNull()
    await userEvent.click(retry)
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load messages")
    expect(screen.queryByText("No messages yet")).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("No messages yet")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    expect(api.fetchComments.mock.calls.map(call => call[1])).toEqual([1, 1, 1])
  })

  it("keeps subtasks and the draft available while retrying the first read", async () => {
    const user = userEvent.setup()
    const retryPage = Promise.withResolvers<{ items: TodoComment[]; totalCount: number }>()
    serve([], [subtask()])
    api.fetchComments.mockRejectedValueOnce(new Error("Offline")).mockReturnValueOnce(retryPage.promise)
    renderFeed()
    expect(await screen.findByText("Book the venue")).toBeInTheDocument()
    const draft = screen.getByPlaceholderText(/Write in branch/)
    await user.type(draft, "Unsent")
    const retry = screen.getByRole("button", { name: "Try again" })
    await user.click(retry)
    expect(retry).toBeDisabled()
    await user.click(retry)
    expect(api.fetchComments).toHaveBeenCalledTimes(2)
    expect(api.fetchComments).toHaveBeenLastCalledWith(TODO_ID, 1, 50, { silent: true })
    expect(screen.queryByText("No messages yet")).toBeNull()
    await act(async () => retryPage.resolve({ items: [message()], totalCount: 1 }))
    expect(screen.getByText("The draft is ready")).toBeInTheDocument()
    expect(screen.getByText("Book the venue")).toBeInTheDocument()
    expect(draft).toHaveValue("Unsent")
    expect(screen.queryByRole("alert")).toBeNull()
    expect(api.fetchSubtasks).toHaveBeenCalledTimes(1)
  })

  it("keeps a successful room read when the original request fails later", async () => {
    const first = Promise.withResolvers<never>()
    serve([message()])
    api.fetchComments.mockReturnValueOnce(first.promise)
    renderFeed()
    await notifyBranch()
    expect(await screen.findByText("The draft is ready")).toBeInTheDocument()
    await act(async () => first.reject(new Error("Late failure")))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByText("Loading…")).toBeNull()
    expect(screen.getAllByText("The draft is ready")).toHaveLength(1)
  })

  it.each(["ready", "offline"])("recovers the first page on a room update and continues from page two (tail %s)", async tail => {
    const rows = activities(101)
    servePages(rows)
    api.fetchComments.mockRejectedValueOnce(new Error("Offline"))
    renderFeed()
    await screen.findByRole("alert")
    if (tail === "offline") {
      api.fetchComments.mockResolvedValueOnce({ items: rows.slice(0, 50), totalCount: rows.length })
        .mockRejectedValueOnce(new Error("Tail unavailable"))
    }
    await notifyBranch()
    expect(api.fetchComments.mock.calls.map(call => call[1])).toEqual([1, 1, 3])
    expect(screen.queryByRole("alert")).toBeNull()
    const visibleTail = tail === "ready" ? rows.slice(100) : []
    expect(activityTexts()).toEqual([...rows.slice(0, 50), ...visibleTail].map(row => row.content))
    await userEvent.click(screen.getByRole("button", { name: "Load more messages" }))
    expect(api.fetchComments).toHaveBeenLastCalledWith(TODO_ID, 2, 50, { silent: true })
    expect(activityTexts()).toEqual([...rows.slice(0, 100), ...visibleTail].map(row => row.content))
  })

  it("retains the loaded prefix after refresh and next-page failures and retries that page", async () => {
    const rows = activities(51)
    servePages(rows)
    const view = renderFeed()
    await screen.findByText("Activity 49")
    api.fetchComments.mockRejectedValueOnce(new Error("Page failed"))
    const more = screen.getByRole("button", { name: "Load more messages" })
    await userEvent.click(more)
    expect(more).toBeEnabled()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(activityTexts()).toEqual(rows.slice(0, 50).map(row => row.content))
    await userEvent.click(more)
    expect(activityTexts()).toEqual(rows.map(row => row.content))
    expect(api.fetchComments.mock.calls.map(call => call[1])).toEqual([1, 2, 2])
    api.fetchComments.mockRejectedValueOnce(new Error("Refresh failed"))
    // Separate the immediate prefix refresh from the scheduled 500 ms tail read.
    // Rendering 51 rows can take longer than that timer under coverage.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      await act(async () => view.rerender(<BranchFeed todoId={TODO_ID} isOwner refreshKey={1} />))
      expect(api.fetchComments).toHaveBeenLastCalledWith(TODO_ID, 1, 50, { silent: true })
      expect(screen.queryByRole("alert")).toBeNull()
      expect(activityTexts()).toEqual(rows.map(row => row.content))
      await act(async () => vi.advanceTimersByTimeAsync(500))
      expect(api.fetchComments).toHaveBeenLastCalledWith(TODO_ID, 2, 50, { silent: true })
      expect(activityTexts()).toEqual(rows.map(row => row.content))
    } finally { vi.useRealTimers() }
  })

  it("keeps the previous task's late page and room response out of a reused view", async () => {
    const rows = activities(51)
    servePages(rows)
    const { rerender } = renderFeed()
    const more = await screen.findByRole("button", { name: "Load more messages" })
    let finishPage!: () => void
    let finishPoll!: () => void
    const tail = { items: rows.slice(50), totalCount: rows.length }
    api.fetchComments
      .mockImplementationOnce(() => new Promise(resolve => { finishPage = () => resolve(tail) }))
      .mockImplementationOnce(() => new Promise(resolve => { finishPoll = () => resolve(tail) }))
    await userEvent.click(more)
    await notifyBranch()
    let fail!: () => void
    api.fetchComments.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = () => reject(new Error("Unavailable"))
    }))
    rerender(<BranchFeed todoId="other" isOwner />)
    expect(screen.queryAllByText(/^Activity \d+$/)).toHaveLength(0)
    await act(async () => finishPage())
    expect(screen.getByText("Loading…")).toBeInTheDocument()
    await act(async () => { fail(); finishPoll() })
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load messages")
    expect(screen.queryByText("No messages yet")).toBeNull()
    expect(screen.queryAllByText(/^Activity \d+$/)).toHaveLength(0)
    serve([message({ todoItemId: "other", content: "New conversation" })])
    await userEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(api.fetchComments).toHaveBeenLastCalledWith("other", 1, 50, { silent: true })
    expect(await screen.findByText("New conversation")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryAllByText(/^Activity \d+$/)).toHaveLength(0)
  })

  it("can still load the final message after deleting from a full first page", async () => {
    const user = hoverUser()
    const rows = [message({ id: "note", isGenesisComment: true, content: "Agenda" }), message(), ...activities(49)]
    servePages(rows)
    api.deleteComment.mockImplementationOnce(async () => { rows.splice(1, 1) })
    renderFeed()
    await user.hover(await screen.findByText("The draft is ready"))
    await user.click(screen.getByRole("button", { name: "Delete message" }))
    await waitFor(() => expect(screen.queryByText("The draft is ready")).toBeNull())
    expect(screen.getByRole("button", { name: "Add a subtask or attachment" })).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Load more messages" }))
    expect(activityTexts()).toEqual(rows.slice(1).map(c => c.content))
    expect(api.fetchComments.mock.calls.map(call => call[1])).toEqual([1, 1])
    expect(screen.queryByRole("button", { name: "Load more messages" })).toBeNull()
  })
})

function activities(count: number) {
  // Equal timestamps exercise the stable server order across page boundaries.
  return Array.from({ length: count }, (_, i) =>
    message({ id: String(i).padStart(3, "0"), content: `Activity ${i}`, isSystemComment: true, authorName: "" }))
}

function servePages(timeline: TodoComment[]) {
  api.fetchComments.mockImplementation(async (_id, page, size) => ({
    items: timeline.slice((page - 1) * size, page * size), totalCount: timeline.length,
  }))
}

function activityTexts() {
  return screen.getAllByText(/^Activity \d+$/).map(el => el.textContent)
}

async function notifyBranch(action = "comment.added", entityId = "new", actorId = "another-user") {
  const onChange = vi.mocked(useBranchRoom).mock.calls.at(-1)![1]
  await act(async () => onChange({
    action, taskId: TODO_ID, entityId, actorId, timestamp: "2026-10-26T09:00:00Z",
  }))
}
