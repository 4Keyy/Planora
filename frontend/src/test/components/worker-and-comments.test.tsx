import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { WorkerJoinButton } from "@/components/todos/worker-join-button"
import { TaskComments } from "@/components/todos/task-comments"
import { useCommentPages } from "@/hooks/use-comment-pages"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import type { TodoComment } from "@/types/todo"

// ── API mocks ──────────────────────────────────────────────────────────────────

vi.mock("@/lib/api", () => ({
  api: {
    post: vi.fn(),
    get: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() },
    },
  },
  fetchComments: vi.fn(),
  addComment: vi.fn(),
  updateComment: vi.fn(),
  deleteComment: vi.fn(),
  getApiErrorMessage: (e: unknown) =>
    e instanceof Error ? e.message : "Something went wrong",
  parseApiResponse: (r: unknown) => r,
}))

// ── Helpers ────────────────────────────────────────────────────────────────────

const baseComment = (overrides: Partial<TodoComment> = {}): TodoComment => ({
  id: "c1",
  todoItemId: "todo-1",
  authorId: "user-1",
  authorName: "Alice",
  content: "First comment",
  createdAt: new Date().toISOString(),
  updatedAt: null,
  isOwn: true,
  isEdited: false,
  ...overrides,
})

// ── WorkerJoinButton ───────────────────────────────────────────────────────────

describe("WorkerJoinButton", () => {
  const onJoin = vi.fn()
  const onLeave = vi.fn()
  const onControlHoverChange = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    onJoin.mockResolvedValue(undefined)
    onLeave.mockResolvedValue(undefined)
  })

  it("returns null when isOwner=true", () => {
    const { container } = render(
      <WorkerJoinButton
        isOwner={true}
        isWorking={false}
        isFull={false}
        onJoin={onJoin}
        onLeave={onLeave}
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it("shows In-work strip and leave button when isWorking=true", () => {
    render(
      <WorkerJoinButton
        isOwner={false}
        isWorking={true}
        isFull={false}
        onJoin={onJoin}
        onLeave={onLeave}
        onControlHoverChange={onControlHoverChange}
      />,
    )
    expect(screen.getByText("In work")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "leave" })).toBeInTheDocument()
  })

  it("calls onLeave when leave button is clicked", async () => {
    render(
      <WorkerJoinButton
        isOwner={false}
        isWorking={true}
        isFull={false}
        onJoin={onJoin}
        onLeave={onLeave}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "leave" }))
    await waitFor(() => expect(onLeave).toHaveBeenCalledOnce())
  })

  it("shows pending state while leaving (leave button disabled)", async () => {
    let resolve!: () => void
    onLeave.mockReturnValueOnce(new Promise<void>((r) => { resolve = r }))

    render(
      <WorkerJoinButton
        isOwner={false}
        isWorking={true}
        isFull={false}
        onJoin={onJoin}
        onLeave={onLeave}
      />,
    )
    const leaveBtn = screen.getByRole("button", { name: "leave" })
    fireEvent.click(leaveBtn)
    await waitFor(() => expect(screen.getByRole("button", { name: "···" })).toBeDisabled())
    resolve()
    await waitFor(() => expect(screen.getByRole("button", { name: "leave" })).not.toBeDisabled())
  })

  it("ignores a second click while pending", async () => {
    let resolve!: () => void
    onLeave.mockReturnValueOnce(new Promise<void>((r) => { resolve = r }))

    render(
      <WorkerJoinButton
        isOwner={false}
        isWorking={true}
        isFull={false}
        onJoin={onJoin}
        onLeave={onLeave}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "leave" }))
    // Second click while pending — should be no-op
    await waitFor(() => expect(screen.getByRole("button", { name: "···" })).toBeInTheDocument())
    fireEvent.click(screen.getByRole("button", { name: "···" }))
    resolve()
    await waitFor(() => expect(onLeave).toHaveBeenCalledTimes(1))
  })

  it("shows lock icon and Full text when isFull=true", () => {
    const { container } = render(
      <WorkerJoinButton
        isOwner={false}
        isWorking={false}
        isFull={true}
        onJoin={onJoin}
        onLeave={onLeave}
      />,
    )
    expect(screen.getByText("Full")).toBeInTheDocument()
    expect(container.querySelector(".lucide-lock")).toBeInTheDocument()
  })

  it("shows Take-it button when not owner/working/full", () => {
    render(
      <WorkerJoinButton
        isOwner={false}
        isWorking={false}
        isFull={false}
        onJoin={onJoin}
        onLeave={onLeave}
        onControlHoverChange={onControlHoverChange}
      />,
    )
    expect(screen.getByText("Take it")).toBeInTheDocument()
    expect(screen.getByText("→")).toBeInTheDocument()
  })

  it("calls onJoin when Take-it button is clicked", async () => {
    render(
      <WorkerJoinButton
        isOwner={false}
        isWorking={false}
        isFull={false}
        onJoin={onJoin}
        onLeave={onLeave}
      />,
    )
    fireEvent.click(screen.getByText("Take it").closest("button")!)
    await waitFor(() => expect(onJoin).toHaveBeenCalledOnce())
  })

  it("shows Joining··· and hides arrow while join is pending", async () => {
    let resolve!: () => void
    onJoin.mockReturnValueOnce(new Promise<void>((r) => { resolve = r }))

    render(
      <WorkerJoinButton
        isOwner={false}
        isWorking={false}
        isFull={false}
        onJoin={onJoin}
        onLeave={onLeave}
      />,
    )
    fireEvent.click(screen.getByText("Take it").closest("button")!)
    await waitFor(() => expect(screen.getByText("Joining···")).toBeInTheDocument())
    expect(screen.queryByText("→")).toBeNull()
    resolve()
    await waitFor(() => expect(screen.getByText("Take it")).toBeInTheDocument())
    expect(screen.getByText("→")).toBeInTheDocument()
  })

  it("fires onControlHoverChange on mouse enter/leave (isWorking branch)", () => {
    render(
      <WorkerJoinButton
        isOwner={false}
        isWorking={true}
        isFull={false}
        onJoin={onJoin}
        onLeave={onLeave}
        onControlHoverChange={onControlHoverChange}
      />,
    )
    const strip = screen.getByText("In work").closest("div")!
    fireEvent.mouseEnter(strip)
    expect(onControlHoverChange).toHaveBeenCalledWith(true)
    fireEvent.mouseLeave(strip)
    expect(onControlHoverChange).toHaveBeenCalledWith(false)
  })

  it("fires onControlHoverChange on mouse enter/leave (take-it branch)", () => {
    render(
      <WorkerJoinButton
        isOwner={false}
        isWorking={false}
        isFull={false}
        onJoin={onJoin}
        onLeave={onLeave}
        onControlHoverChange={onControlHoverChange}
      />,
    )
    const btn = screen.getByText("Take it").closest("button")!
    fireEvent.mouseEnter(btn)
    expect(onControlHoverChange).toHaveBeenCalledWith(true)
    fireEvent.mouseLeave(btn)
    expect(onControlHoverChange).toHaveBeenCalledWith(false)
  })
})

// ── TaskComments ───────────────────────────────────────────────────────────────

import { fetchComments, addComment, updateComment, deleteComment } from "@/lib/api"
import { formatDate } from "@/lib/datetime"

const mockFetch = fetchComments as ReturnType<typeof vi.fn>
const mockAdd = addComment as ReturnType<typeof vi.fn>
const mockUpdate = updateComment as ReturnType<typeof vi.fn>
const mockDelete = deleteComment as ReturnType<typeof vi.fn>

describe("useCommentPages after a pending note save", () => {
  it("retires in-flight requests and skips follow-up pages on logout", async () => {
    const gate = Promise.withResolvers<{ items: TodoComment[]; totalCount: number }>()
    mockFetch.mockReset().mockReturnValue(gate.promise)
    const { result } = renderHook(() => useCommentPages("todo-1", true))
    const loaded = vi.fn()
    let pending!: Promise<unknown[]>
    act(() => { pending = Promise.all([result.current.reload(loaded), result.current.readLatest()]) })
    expect(mockFetch).toHaveBeenCalledTimes(2)
    advanceSessionEpoch()
    await act(async () => {
      gate.resolve({ items: [], totalCount: 51 })
      await pending
    })
    expect(loaded).not.toHaveBeenCalled()
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it.each(["close", "session"])("does not start a retired reload after %s", async reason => {
    mockFetch.mockReset().mockResolvedValue({ items: [], totalCount: 0 })
    const { result, unmount } = renderHook(() => useCommentPages("todo-1", true))
    const { reload, loadMore, readLatest } = result.current
    await act(async () => { await reload() })
    expect(mockFetch).toHaveBeenCalledTimes(1)
    if (reason === "close") unmount()
    else advanceSessionEpoch()
    await act(async () => {
      await reload()
      await loadMore()
      await readLatest()
    })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})

describe("TaskComments", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetch.mockResolvedValue({ items: [], totalCount: 0 })
  })

  it("shows loading state then empty message", async () => {
    mockFetch.mockReturnValueOnce(new Promise(() => {})) // never resolves initially
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    expect(screen.getByText("Loading…")).toBeInTheDocument()
  })

  it("shows 'No comments yet' when list is empty", async () => {
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByText("No messages yet.")).toBeInTheDocument())
  })

  it("retries the first read without pretending the discussion is empty or losing the draft", async () => {
    mockFetch.mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ items: [baseComment()], totalCount: 1 })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    const retry = await screen.findByRole("button", { name: "Retry" })
    expect(screen.queryByText("No messages yet.")).toBeNull()
    const draft = screen.getByPlaceholderText(/Add a message/)
    fireEvent.change(draft, { target: { value: "Not sent yet" } })
    fireEvent.click(retry)
    expect(await screen.findByText("First comment")).toBeInTheDocument()
    expect(draft).toHaveValue("Not sent yet")
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(mockFetch.mock.calls[0]).toEqual(mockFetch.mock.calls[1])
  })

  it("renders comments from the API", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment()],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByText("First comment")).toBeInTheDocument())
    expect(screen.getByText("Alice")).toBeInTheDocument()
  })

  it("shows 'edited' label when comment isEdited=true", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ isEdited: true })],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByText(/· edited/)).toBeInTheDocument())
  })

  it("shows comment count in header when > 0", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment()],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByText(/Task · 1/)).toBeInTheDocument())
  })

  it("hides input area when canComment=false", async () => {
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={false} />)
    await waitFor(() => expect(screen.queryByPlaceholderText(/Add a message/)).toBeNull())
  })

  it("adds a comment on button click", async () => {
    const newComment = baseComment({ id: "c2", content: "Hello world", isOwn: true })
    mockAdd.mockResolvedValueOnce(newComment)

    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByPlaceholderText(/Add a message/)).toBeInTheDocument())

    const textarea = screen.getByPlaceholderText(/Add a message/)
    await userEvent.type(textarea, "Hello world")
    fireEvent.click(screen.getByRole("button", { name: /Send/ }))

    await waitFor(() => expect(mockAdd).toHaveBeenCalledWith("todo-1", "Hello world"))
    await waitFor(() => expect(screen.getByText("Hello world")).toBeInTheDocument())
  })

  it("adds a comment via Ctrl+Enter keyboard shortcut", async () => {
    const newComment = baseComment({ id: "c3", content: "Keyboard", isOwn: true })
    mockAdd.mockResolvedValueOnce(newComment)

    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByPlaceholderText(/Add a message/)).toBeInTheDocument())

    const textarea = screen.getByPlaceholderText(/Add a message/)
    await userEvent.type(textarea, "Keyboard")
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true })

    await waitFor(() => expect(mockAdd).toHaveBeenCalledWith("todo-1", "Keyboard"))
  })

  it("does not submit empty content", async () => {
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByRole("button", { name: /Send/ })).toBeDisabled())
    expect(mockAdd).not.toHaveBeenCalled()
  })

  it("shows error message when addComment fails", async () => {
    mockAdd.mockRejectedValueOnce(new Error("Network error"))

    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByPlaceholderText(/Add a message/)).toBeInTheDocument())

    await userEvent.type(screen.getByPlaceholderText(/Add a message/), "test")
    fireEvent.click(screen.getByRole("button", { name: /Send/ }))

    await waitFor(() => expect(screen.getByText("Network error")).toBeInTheDocument())
  })

  it("shows edit/delete controls for own comments (isOwn=true)", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ isOwn: true })],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByText("First comment")).toBeInTheDocument())
    expect(screen.getByRole("button", { name: /Edit/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Delete/ })).toBeInTheDocument()
  })

  it("shows only delete control for non-own comment when user isOwner", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ isOwn: false })],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={true} canComment={false} />)
    await waitFor(() => expect(screen.getByText("First comment")).toBeInTheDocument())
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull()
    expect(screen.getByRole("button", { name: /Delete/ })).toBeInTheDocument()
  })

  it("enters edit mode and saves updated comment", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ isOwn: true })],
      totalCount: 1,
    })
    const updated = baseComment({ content: "Updated content", isEdited: true })
    mockUpdate.mockResolvedValueOnce(updated)

    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByRole("button", { name: /Edit/ })).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /Edit/ }))
    const editArea = screen.getAllByRole("textbox")[0]
    await userEvent.clear(editArea)
    await userEvent.type(editArea, "Updated content")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("todo-1", "c1", "Updated content"))
    await waitFor(() => expect(screen.getByText("Updated content")).toBeInTheDocument())
  })

  it.each(["another row", "the same row"])("keeps a newer draft on %s after an earlier save", async target => {
    const first = baseComment({ isOwn: true })
    const second = baseComment({ id: "c2", isOwn: true, content: "Second comment" })
    mockFetch.mockResolvedValueOnce({ items: [first, second], totalCount: 2 })
    let finish!: (comment: TodoComment) => void
    mockUpdate.mockReturnValueOnce(new Promise<TodoComment>(resolve => { finish = resolve }))
    render(<TaskComments todoId="todo-1" isOwner={false} canComment />)
    const buttons = await screen.findAllByRole("button", { name: "Edit" })
    fireEvent.click(buttons[0])
    const editor = screen.getAllByRole("textbox")[0]
    fireEvent.change(editor, { target: { value: "First update" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(mockUpdate).toHaveBeenCalledWith("todo-1", first.id, "First update")
    if (target === "another row") fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Still writing" } })
    await act(async () => finish({ ...first, content: "First update" }))
    expect(screen.getByDisplayValue("Still writing")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled()
  })

  it("cancels edit on Cancel button click", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ isOwn: true })],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByRole("button", { name: /Edit/ })).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /Edit/ }))
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.getByText("First comment")).toBeInTheDocument())
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
  })

  it("cancels edit on Escape key", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ isOwn: true })],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByRole("button", { name: /Edit/ })).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /Edit/ }))
    const editArea = screen.getAllByRole("textbox")[0]
    fireEvent.keyDown(editArea, { key: "Escape" })

    await waitFor(() => expect(screen.getByText("First comment")).toBeInTheDocument())
  })

  it("saves edit via Ctrl+Enter keyboard shortcut", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ isOwn: true })],
      totalCount: 1,
    })
    const updated = baseComment({ content: "KB save", isEdited: true })
    mockUpdate.mockResolvedValueOnce(updated)

    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByRole("button", { name: /Edit/ })).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /Edit/ }))
    const editArea = screen.getAllByRole("textbox")[0]
    await userEvent.clear(editArea)
    await userEvent.type(editArea, "KB save")
    fireEvent.keyDown(editArea, { key: "Enter", ctrlKey: true })

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("todo-1", "c1", "KB save"))
  })

  it("shows error when updateComment fails", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ isOwn: true })],
      totalCount: 1,
    })
    mockUpdate.mockRejectedValueOnce(new Error("Update failed"))

    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByRole("button", { name: /Edit/ })).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /Edit/ }))
    const editArea = screen.getAllByRole("textbox")[0]
    await userEvent.clear(editArea)
    await userEvent.type(editArea, "something")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(screen.getByText("Update failed")).toBeInTheDocument())
  })

  it("deletes a comment and removes it from the list", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment()],
      totalCount: 1,
    })
    mockDelete.mockResolvedValueOnce(undefined)

    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByText("First comment")).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith("todo-1", "c1"))
    await waitFor(() => expect(screen.queryByText("First comment")).toBeNull())
  })

  it("shows error when deleteComment fails", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [baseComment()],
      totalCount: 1,
    })
    mockDelete.mockRejectedValueOnce(new Error("Delete failed"))

    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByRole("button", { name: /Delete/ })).toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
    await waitFor(() => expect(screen.getByText("Delete failed")).toBeInTheDocument())
    expect(screen.getByText("First comment")).toBeInTheDocument()
  })

  it("appends the last page in server order, including after a refresh", async () => {
    const note = baseComment({ id: "note", isGenesisComment: true, content: "Pinned" })
    const rows = Array.from({ length: 50 }, (_, i) =>
      baseComment({ id: String(i), content: `Message ${i}`, isOwn: false }))
    const timeline = [note, ...rows]
    mockFetch.mockImplementation(async (_id, page, size) => ({
      items: timeline.slice((page - 1) * size, page * size), totalCount: timeline.length,
    }))
    const view = (refreshKey: number) => <TaskComments todoId="todo-1" isOwner={false} canComment={false} refreshKey={refreshKey} />
    const { rerender } = render(view(0))
    for (const refreshKey of [0, 1]) {
      if (refreshKey) rerender(view(refreshKey))
      const more = await screen.findByRole("button", { name: "Load more messages" })
      expect(screen.queryByText("Message 49")).toBeNull()
      await userEvent.click(more)
      expect(mockFetch.mock.calls.at(-1)).toEqual(["todo-1", 2, 50])
      expect(screen.getAllByText(/^Message \d+$/).map(el => el.textContent)).toEqual(rows.map(c => c.content))
      expect(screen.getAllByText("Pinned")).toHaveLength(1)
      expect(screen.getByText("Task · 50")).toBeInTheDocument()
      expect(screen.queryByRole("button", { name: /Load .*messages/ })).toBeNull()
    }
  })

  it("retries the same page after a failed click", async () => {
    const rows = Array.from({ length: 50 }, (_, i) => baseComment({ id: String(i), isOwn: false }))
    mockFetch.mockResolvedValueOnce({ items: rows, totalCount: 51 })
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce({ items: [baseComment({ id: "last", content: "Final message" })], totalCount: 51 })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={false} />)
    const more = await screen.findByRole("button", { name: "Load more messages" })
    await userEvent.click(more)
    await userEvent.click(more)
    expect(await screen.findByText("Final message")).toBeInTheDocument()
    expect(mockFetch.mock.calls.map(call => call[1])).toEqual([1, 2, 2])
    expect(more).not.toBeInTheDocument()
  })

  it("recovers the shifted boundary after deleting while the old next page is in flight", async () => {
    const rows = Array.from({ length: 101 }, (_, i) =>
      baseComment({ id: String(i), content: `Row ${i}`, isOwn: i === 0 }))
    mockFetch.mockImplementation(async (_id, page, size) => ({
      items: rows.slice((page - 1) * size, page * size), totalCount: rows.length,
    }))
    mockDelete.mockImplementationOnce(async () => { rows.shift() })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={false} />)
    const more = await screen.findByRole("button", { name: "Load more messages" })
    let finish!: () => void
    const oldPage = rows.slice(50, 100)
    mockFetch.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ items: oldPage, totalCount: 101 })
    }))
    await userEvent.click(more)
    await userEvent.click(screen.getByRole("button", { name: "Delete" }))
    await act(async () => finish())
    await userEvent.click(more)
    await userEvent.click(more)
    expect(screen.getAllByText(/^Row \d+$/).map(el => el.textContent)).toEqual(rows.map(c => c.content))
    expect(mockFetch.mock.calls.map(call => call[1])).toEqual([1, 2, 1, 2])
    expect(more).not.toBeInTheDocument()
  })

  it("clears the previous task while the new task loads and after its read fails", async () => {
    const first = Array.from({ length: 50 }, (_, i) =>
      baseComment({ id: String(i), content: `Old task row ${i}`, isOwn: false }))
    mockFetch.mockResolvedValueOnce({ items: first, totalCount: 51 })
    const view = (todoId: string) => <TaskComments todoId={todoId} isOwner={false} canComment={false} />
    const { rerender } = render(view("todo-1"))
    let finish!: () => void
    mockFetch.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ items: [baseComment({ content: "Late row" })], totalCount: 51 })
    }))
    await userEvent.click(await screen.findByRole("button", { name: "Load more messages" }))
    let fail!: () => void
    mockFetch.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = () => reject(new Error("Unavailable"))
    }))
    rerender(view("todo-2"))
    expect(screen.queryByText(/Old task row/)).toBeNull()
    expect(screen.getByText("Loading…")).toBeInTheDocument()
    await act(async () => fail())
    await act(async () => finish())
    expect(screen.queryByText("No messages yet.")).toBeNull()
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled()
    expect(screen.queryByText(/Old task row|Late row/)).toBeNull()
  })

  it("recovers the last row when a remote deletion shifts it into page one", async () => {
    const rows = Array.from({ length: 51 }, (_, i) =>
      baseComment({ id: String(i), content: `Row ${i}`, isOwn: false }))
    mockFetch.mockImplementation(async (_id, page, size) => ({
      items: rows.slice((page - 1) * size, page * size), totalCount: rows.length,
    }))
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={false} />)
    const more = await screen.findByRole("button", { name: "Load more messages" })
    rows.shift()
    await userEvent.click(more)
    expect(screen.getAllByText(/^Row \d+$/).map(el => el.textContent)).toEqual(rows.map(c => c.content))
    expect(more).not.toBeInTheDocument()
  })

  it("labels only server-attributed Dot comments and retains the requester", async () => {
    const agent = { id: "planora.dot", name: "Dot", verified: true, requestedById: "u", requestedByName: "Ada" }
    mockFetch.mockResolvedValueOnce({
      items: [
        baseComment({ id: "dot", authorId: "u", authorName: "Ada", agent, isOwn: true }),
        baseComment({ id: "other", authorId: "v", authorName: "Dot", agent, isOwn: false }),
      ],
      totalCount: 2,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    expect(await screen.findByText("Ada")).toBeInTheDocument()
    expect(screen.getAllByRole("img", { name: "Verified Planora agent" })).toHaveLength(1)
    expect(screen.queryByTitle("Edit")).toBeNull()
  })

  it("displays 'X m ago' for comments a few minutes old", async () => {
    const minutesAgo = new Date(Date.now() - 5 * 60_000).toISOString()
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ createdAt: minutesAgo })],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByText("5m ago")).toBeInTheDocument())
  })

  it("displays 'X h ago' for comments a few hours old", async () => {
    const hoursAgo = new Date(Date.now() - 3 * 60 * 60_000).toISOString()
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ createdAt: hoursAgo })],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByText("3h ago")).toBeInTheDocument())
  })

  it("displays an absolute date for comments older than 24 hours", async () => {
    const daysAgo = new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString()
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ createdAt: daysAgo })],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    // Asserted through the shared helper, not `toLocaleDateString()`: the point of that helper
    // is that the string does NOT depend on the host locale, so a test that re-derives it from
    // the host would pass just as happily if the pinning were removed again.
    await waitFor(() => expect(screen.getByText(formatDate(daysAgo))).toBeInTheDocument())
  })

  it("displays 'just now' for very recent comments", async () => {
    const justNow = new Date().toISOString()
    mockFetch.mockResolvedValueOnce({
      items: [baseComment({ createdAt: justNow })],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByText("just now")).toBeInTheDocument())
  })

  it("shows char-count warning colour above 80% of limit", async () => {
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={true} />)
    await waitFor(() => expect(screen.getByPlaceholderText(/Add a message/)).toBeInTheDocument())

    const textarea = screen.getByPlaceholderText(/Add a message/)
    // Use fireEvent.change to avoid the slow character-by-character simulation
    fireEvent.change(textarea, { target: { value: "a".repeat(1601) } })
    const counter = screen.getByText(/\/2000/)
    expect(counter.className).toMatch(/warn/)
  })

  it("refetches comments when refreshKey changes", async () => {
    mockFetch.mockResolvedValue({ items: [], totalCount: 0 })
    const { rerender } = render(
      <TaskComments todoId="todo-1" isOwner={false} canComment={true} refreshKey={0} />
    )
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1))

    mockFetch.mockResolvedValue({
      items: [baseComment({ content: "started working on the task", isSystemComment: true })],
      totalCount: 1,
    })
    rerender(<TaskComments todoId="todo-1" isOwner={false} canComment={true} refreshKey={1} />)

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
    expect(screen.getByText("started working on the task")).toBeInTheDocument()
  })
})

// ── Genesis card (pinned description) ─────────────────────────────────────────

describe("TaskComments genesis card", () => {
  const genesisComment = (overrides: Partial<TodoComment> = {}): TodoComment => ({
    id: "g1",
    todoItemId: "todo-1",
    authorId: "",
    authorName: "Alice",
    content: "This is the task description.",
    createdAt: new Date().toISOString(),
    updatedAt: null,
    isOwn: false,
    isEdited: false,
    isSystemComment: true,
    isGenesisComment: true,
    ...overrides,
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockFetch.mockResolvedValue({ items: [], totalCount: 0 })
  })

  it("renders the description card with label, author name, and content", async () => {
    mockFetch.mockResolvedValueOnce({ items: [genesisComment()], totalCount: 1 })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={false} />)
    await waitFor(() => expect(screen.getByText("Description")).toBeInTheDocument())
    expect(screen.getByText(/by Alice/)).toBeInTheDocument()
    expect(screen.getByText("This is the task description.")).toBeInTheDocument()
  })

  it("still renders description card when authorAvatarUrl is null", async () => {
    mockFetch.mockResolvedValueOnce({
      items: [genesisComment({ authorAvatarUrl: null })],
      totalCount: 1,
    })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={false} />)
    // Card must render regardless of whether the avatar image is available
    await waitFor(() => expect(screen.getByText("Description")).toBeInTheDocument())
    expect(screen.getByText("This is the task description.")).toBeInTheDocument()
  })

  it("shows the 'edited' badge when isEdited is true", async () => {
    mockFetch.mockResolvedValueOnce({ items: [genesisComment({ isEdited: true })], totalCount: 1 })
    render(<TaskComments todoId="todo-1" isOwner={true} canComment={true} />)
    await waitFor(() => expect(screen.getByText("edited")).toBeInTheDocument())
  })

  it("shows Edit and Delete buttons for the owner", async () => {
    mockFetch.mockResolvedValueOnce({ items: [genesisComment()], totalCount: 1 })
    render(<TaskComments todoId="todo-1" isOwner={true} canComment={true} />)
    await waitFor(() => expect(screen.getByTitle("Edit description")).toBeInTheDocument())
    expect(screen.getByTitle("Delete description")).toBeInTheDocument()
  })

  it("does NOT show Edit/Delete buttons for non-owners", async () => {
    mockFetch.mockResolvedValueOnce({ items: [genesisComment()], totalCount: 1 })
    render(<TaskComments todoId="todo-1" isOwner={false} canComment={false} />)
    await waitFor(() => expect(screen.getByText("Description")).toBeInTheDocument())
    expect(screen.queryByTitle("Edit description")).toBeNull()
    expect(screen.queryByTitle("Delete description")).toBeNull()
  })

  it("enters edit mode showing textarea pre-filled with existing content", async () => {
    // Use canComment=false so there's only one textbox (no comment input competing)
    mockFetch.mockResolvedValueOnce({ items: [genesisComment()], totalCount: 1 })
    render(<TaskComments todoId="todo-1" isOwner={true} canComment={false} />)
    await waitFor(() => expect(screen.getByTitle("Edit description")).toBeInTheDocument())

    fireEvent.click(screen.getByTitle("Edit description"))
    const textarea = screen.getByRole("textbox")
    expect((textarea as HTMLTextAreaElement).value).toBe("This is the task description.")
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument()
  })

  it("cancels genesis edit on Cancel click", async () => {
    mockFetch.mockResolvedValueOnce({ items: [genesisComment()], totalCount: 1 })
    render(<TaskComments todoId="todo-1" isOwner={true} canComment={false} />)
    await waitFor(() => expect(screen.getByTitle("Edit description")).toBeInTheDocument())

    fireEvent.click(screen.getByTitle("Edit description"))
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    await waitFor(() =>
      expect(screen.getByText("This is the task description.")).toBeInTheDocument(),
    )
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
  })

  it("cancels genesis edit on Escape key", async () => {
    mockFetch.mockResolvedValueOnce({ items: [genesisComment()], totalCount: 1 })
    render(<TaskComments todoId="todo-1" isOwner={true} canComment={false} />)
    await waitFor(() => expect(screen.getByTitle("Edit description")).toBeInTheDocument())

    fireEvent.click(screen.getByTitle("Edit description"))
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" })

    await waitFor(() =>
      expect(screen.getByText("This is the task description.")).toBeInTheDocument(),
    )
  })

  it("saves genesis edit via Save button", async () => {
    mockFetch.mockResolvedValueOnce({ items: [genesisComment()], totalCount: 1 })
    const updated = genesisComment({ content: "Updated description", isEdited: true })
    mockUpdate.mockResolvedValueOnce(updated)

    render(<TaskComments todoId="todo-1" isOwner={true} canComment={false} />)
    await waitFor(() => expect(screen.getByTitle("Edit description")).toBeInTheDocument())

    fireEvent.click(screen.getByTitle("Edit description"))
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Updated description" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith("todo-1", "g1", "Updated description"),
    )
    await waitFor(() => expect(screen.getByText("Updated description")).toBeInTheDocument())
  })

  it("saves genesis edit via Ctrl+Enter shortcut", async () => {
    mockFetch.mockResolvedValueOnce({ items: [genesisComment()], totalCount: 1 })
    mockUpdate.mockResolvedValueOnce(genesisComment({ content: "KB saved" }))

    render(<TaskComments todoId="todo-1" isOwner={true} canComment={false} />)
    await waitFor(() => expect(screen.getByTitle("Edit description")).toBeInTheDocument())

    fireEvent.click(screen.getByTitle("Edit description"))
    const textarea = screen.getByRole("textbox")
    fireEvent.change(textarea, { target: { value: "KB saved" } })
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true })

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith("todo-1", "g1", "KB saved"))
  })

  it("deletes the genesis card when Delete is clicked", async () => {
    mockFetch.mockResolvedValueOnce({ items: [genesisComment()], totalCount: 1 })
    mockDelete.mockResolvedValueOnce(undefined)

    render(<TaskComments todoId="todo-1" isOwner={true} canComment={true} />)
    await waitFor(() => expect(screen.getByTitle("Delete description")).toBeInTheDocument())

    fireEvent.click(screen.getByTitle("Delete description"))
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith("todo-1", "g1"))
    await waitFor(() => expect(screen.queryByText("This is the task description.")).toBeNull())
  })
})
