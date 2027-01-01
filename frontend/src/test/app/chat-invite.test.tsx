import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { InviteFriendDialog } from "@/app/(app)/chats/invite-friend"
import { useFriendList } from "@/hooks/use-friends"
import { fetchTaskById } from "@/lib/api"
import { getChatContext, sendMessage } from "@/lib/chats"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import type { Todo } from "@/types/todo"

vi.mock("@/hooks/use-friends", () => ({ useFriendList: vi.fn() }))
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), fetchTaskById: vi.fn() }))
vi.mock("@/lib/chats", async original => ({
  ...await original<typeof import("@/lib/chats")>(), getChatContext: vi.fn(), sendMessage: vi.fn(),
}))

const owner = "10000000-0000-4000-8000-000000000001"
const friend = "10000000-0000-4000-8000-000000000002"
const task: Todo = {
  id: "10000000-0000-4000-8000-000000000003", title: "Keep it private", userId: owner,
  status: "Pending", priority: "High", tags: [], createdAt: "2026-03-08T11:00:00Z",
  isPublic: false, hidden: false, isCompleted: false, sharedWithUserIds: [],
}
const shared = { ...task, sharedWithUserIds: [friend], hasSharedAudience: true }
const read = vi.mocked(fetchTaskById)
const send = vi.mocked(sendMessage)
const grant = vi.fn<(id: string) => Promise<void>>()
const onGranted = vi.fn()
const open = () => render(<InviteFriendDialog open task={task} viewer={owner} grant={grant} onGranted={onGranted} onClose={vi.fn()} />)
const invite = () => screen.getByRole("button", { name: "Share and invite" })

beforeEach(() => {
  vi.mocked(useFriendList).mockReturnValue({
    friends: [{ id: friend, firstName: "Jo", lastName: "Lin", email: "jo@example.test", friendsSince: task.createdAt }],
    friendStatus: "ready", retryFriends: vi.fn(),
  })
  vi.mocked(getChatContext).mockResolvedValue("current-friendship")
  read.mockResolvedValue(task)
  send.mockResolvedValue({ id: task.id, seq: 1, replayed: false })
  grant.mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  advanceSessionEpoch()
  vi.resetAllMocks()
})

describe("private task invitations", () => {
  it("limits the contact list and disambiguates names before sharing", async () => {
    const friends = Array.from({ length: 32 }, (_, i) => ({
      id: "10000000-0000-4000-8000-" + (i + 2).toString().padStart(12, "0"),
      firstName: i < 30 ? "Friend " + i : "Jo", lastName: "Lin", email: i + "@example.test", friendsSince: task.createdAt,
    }))
    vi.mocked(useFriendList).mockReturnValue({ friends, friendStatus: "ready", retryFriends: vi.fn() })
    open()
    await screen.findByRole("searchbox")
    expect(screen.getAllByRole("radio")).toHaveLength(30)
    fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    expect(screen.getAllByRole("radio")).toHaveLength(32)
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Jo" } })
    const results = screen.getAllByRole("radio")
    expect(results).toHaveLength(2)
    expect(results[0]).toHaveAccessibleName(/Jo Lin.*0032/)
    expect(results[1]).toHaveAccessibleName(/Jo Lin.*0033/)
    expect(screen.queryByText(/@example.test/)).toBeNull()
    expect(invite()).toBeDisabled()
  })

  it("explains past discussion access and waits for explicit confirmation and a verified grant", async () => {
    const change = Promise.withResolvers<void>()
    grant.mockReturnValueOnce(change.promise)
    read.mockResolvedValueOnce(task).mockResolvedValue(shared)
    open()
    await screen.findByText(/past discussion/)
    expect(invite()).toBeDisabled()
    fireEvent.click(screen.getByRole("radio", { name: "Jo Lin" }))
    expect(grant).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(invite())
    await waitFor(() => expect(grant).toHaveBeenCalledWith(friend))
    expect(send).not.toHaveBeenCalled()
    await act(async () => change.resolve())
    await screen.findByRole("link", { name: "Open chat" })
    expect(send).toHaveBeenCalledExactlyOnceWith(friend,
      { body: "", commandId: expect.any(String), taskId: task.id }, expect.any(AbortSignal), "current-friendship")
    expect(read).toHaveBeenCalledTimes(2)
    expect(grant).toHaveBeenCalledTimes(1)
  })

  it.each([shared, { ...task, hidden: true }, { ...task, isCompleted: true }, { ...task, userId: friend }])(
    "stops when the task is no longer a private visible root", async changed => {
      read.mockResolvedValue(changed)
      open()
      fireEvent.click(await screen.findByRole("radio"))
      fireEvent.click(invite())
      await screen.findByText(/Check Visibility/)
      expect(grant).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalled()
    },
  )

  it("recovers a lost share receipt, then retries just the original chat command", async () => {
    grant.mockRejectedValueOnce(new Error("lost receipt"))
    read.mockResolvedValueOnce(task).mockResolvedValue(shared)
    send.mockRejectedValueOnce(new Error("lost response"))
    open()
    fireEvent.click(await screen.findByRole("radio"))
    fireEvent.click(invite())
    const retry = await screen.findByRole("button", { name: "Retry send" })
    expect(onGranted).toHaveBeenCalledWith(friend)
    fireEvent.click(retry)
    await screen.findByText(/invitation is in your chat/)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[0][1]).toEqual(send.mock.calls[1][1])
    expect(send.mock.calls[0][3]).toBe(send.mock.calls[1][3])
    expect(onGranted).toHaveBeenCalledTimes(1)
    expect(getChatContext).toHaveBeenCalledTimes(1)
    expect(grant).toHaveBeenCalledTimes(1)
  })

  it("does not grant again or send if a failed delivery is followed by revocation", async () => {
    read.mockResolvedValueOnce(task).mockResolvedValueOnce(shared)
    send.mockRejectedValueOnce(new Error("lost response"))
    open()
    fireEvent.click(await screen.findByRole("radio"))
    fireEvent.click(invite())
    fireEvent.click(await screen.findByRole("button", { name: "Retry send" }))
    await screen.findByText(/Check Visibility/)
    expect(grant).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("stops an in-flight check on session change", async () => {
    const check = Promise.withResolvers<Todo>()
    read.mockReturnValueOnce(check.promise)
    open()
    fireEvent.click(await screen.findByRole("radio"))
    fireEvent.click(invite())
    advanceSessionEpoch()
    await act(async () => check.resolve(task))
    expect(read.mock.calls[0][1]?.aborted).toBe(true)
    expect(grant).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })
})
