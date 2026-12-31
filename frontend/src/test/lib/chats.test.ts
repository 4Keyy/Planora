import { afterEach, describe, expect, it, vi } from "vitest"
import { api } from "@/lib/api"
import { getChats, getMessages, markChatRead, removeMessage, sendMessage, type ChatMessage } from "@/lib/chats"

const self = "00000000-0000-4000-8000-000000000001"
const other = "00000000-0000-4000-8000-000000000002"
const id = "00000000-0000-4000-8000-000000000003"
const base = "/messaging/api/v1/chats"
const signal = new AbortController().signal
const createdAtUtc = "2026-03-08T11:00:00.123456Z"
const message = (): ChatMessage => ({
  id, seq: 5, senderId: self, body: "A draft", createdAtUtc, replyToSeq: 2, rootSeq: 1,
  kind: "text", task: null, deleted: false,
})
const context = "private-chat-context"
const result = (row: ChatMessage) => ({ context, items: [row], hasMore: false, lastSeq: 5, readThroughSeq: 3 })
afterEach(() => vi.restoreAllMocks())

describe("chat transport", () => {
  it("uses a bounded page and never sends the viewer id", async () => {
    const data = { items: [{ friendId: other, lastAtUtc: createdAtUtc, lastSeq: 5, unread: 2 }], nextCursor: null }
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: { value: data } })
    await expect(getChats(signal, "page-two")).resolves.toEqual(data)
    expect(get).toHaveBeenCalledWith(base, { signal, params: { limit: 30, cursor: "page-two" } })
  })

  it("reads only one thread and direction at a time", async () => {
    const data = result(message())
    const get = vi.spyOn(api, "get").mockResolvedValue({ data })
    await expect(getMessages(self, other, { threadSeq: 1, beforeSeq: 6 }, signal, context)).resolves.toEqual(data)
    expect(get).toHaveBeenCalledWith(base + "/" + other, {
      signal, params: { limit: 30, threadSeq: 1, beforeSeq: 6 }, headers: { "X-Chat-Context": context },
    })
  })

  it.each(["../tasks", "", "00000000-0000-0000-0000-000000000000", self])("rejects an invalid friend before sending %s", async key => {
    const get = vi.spyOn(api, "get")
    await expect(getMessages(self, key, {}, signal)).rejects.toThrow()
    expect(get).not.toHaveBeenCalled()
  })

  it.each<[string, Partial<ChatMessage>]>([
    ["wrong sender", { senderId: id }], ["wrong thread", { rootSeq: 2 }], ["invalid reply", { replyToSeq: 5 }],
    ["future root", { rootSeq: 6 }], ["deleted text", { deleted: true }], ["traversal", { task: { id: "../me", displayTitle: "Draft" }, kind: "task" }],
    ["oversize body", { body: "x".repeat(2001) }], ["local time", { createdAtUtc: "2026-03-01T10:00:00" }],
  ])("rejects %s", async (_, patch) => {
    vi.spyOn(api, "get").mockResolvedValue({ data: result({ ...message(), ...patch }) })
    await expect(getMessages(self, other, { threadSeq: 1 }, signal, context)).rejects.toThrow()
  })

  it("distinguishes a revoked task from a deleted message", async () => {
    const row = { ...message(), kind: "task" as const, body: "", task: null }
    vi.spyOn(api, "get").mockResolvedValue({ data: result(row) })
    await expect(getMessages(self, other, {}, signal)).resolves.toEqual(result(row))
  })

  it("sends a task by id without a title, then marks a sequence and can delete the message", async () => {
    const payload = { commandId: id, body: "", taskId: self, replyToSeq: 1 }
    const post = vi.spyOn(api, "post").mockResolvedValueOnce({ data: { id, seq: 2, replayed: false } })
      .mockResolvedValueOnce({ data: { readThroughSeq: 2 } })
    const remove = vi.spyOn(api, "delete").mockResolvedValue({ status: 204 })
    await sendMessage(other, payload, signal, context)
    await markChatRead(other, 2, signal, context)
    await removeMessage(other, 2, signal, context)
    const config = { signal, headers: { "X-Chat-Context": context } }
    expect(post).toHaveBeenCalledWith(base + "/" + other, payload, config)
    expect(post).toHaveBeenCalledWith(base + "/" + other + "/read", { throughSeq: 2 }, config)
    expect(remove).toHaveBeenCalledWith(base + "/" + other + "/2", config)
  })

  it("rejects absent or mismatched context on continuation and sends no mutation with a malformed header", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: result(message()) })
    const post = vi.spyOn(api, "post")
    await expect(getMessages(self, other, { afterSeq: 2 }, signal)).rejects.toThrow()
    expect(get).not.toHaveBeenCalled()
    await expect(getMessages(self, other, {}, signal, "another-context")).rejects.toThrow()
    await expect(markChatRead(other, 2, signal, "bad\nheader")).rejects.toThrow()
    expect(post).not.toHaveBeenCalled()
  })
})
