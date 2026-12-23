import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { InternalAxiosRequestConfig } from "axios"
import {
  addComment, api, createSubtask, deleteComment, deleteSubtask, fetchComments, fetchSubtasks,
  fetchTaskById, updateComment, updateSubtask,
} from "@/lib/api"
import { demoAdapter } from "@/lib/demo/adapter"
import { disableDemo, enableDemo } from "@/lib/demo/enable"
import { demo } from "@/lib/demo/state"

/**
 * The demo adapter answers the product's own HTTP contract, so these tests assert the
 * shapes the CLIENT reads — not the shapes a server DTO happens to have.
 *
 * That distinction is the whole reason this file exists. `docs/ui-audit/tools/mock-api.mjs`
 * had four response shapes wrong for its entire existence, and one of them meant the
 * branch feed rendered empty under every audit run without anyone noticing, because
 * `(res.items ?? [])` turns a wrong shape into an empty list rather than an error.
 */

function req(
  url: string,
  method = "get",
  opts: { data?: unknown; params?: Record<string, unknown> } = {}
): InternalAxiosRequestConfig {
  return {
    url,
    method,
    headers: {} as InternalAxiosRequestConfig["headers"],
    data: opts.data === undefined ? undefined : JSON.stringify(opts.data),
    params: opts.params,
  } as InternalAxiosRequestConfig
}

const call = (...args: Parameters<typeof req>) => demoAdapter(req(...args))

beforeEach(() => demo.reset())

describe("landing client with the demo transport", () => {
  beforeEach(() => enableDemo("/"))
  afterEach(() => disableDemo())

  it.each(["comment", "subtask"] as const)("keeps a reply to a %s linked after refetch", async (type) => {
    const parent = "dt-1"
    const comment = (await fetchComments(parent)).items.find(c => c.id === "dcm-2")!
    const subtask = (await fetchSubtasks(parent)).find(t => t.id === "dst-2")!
    const quote = type === "comment"
      ? { replyToId: comment.id, replyToPreview: comment.content, replyToAuthorId: comment.authorId }
      : { replyToId: subtask.id, replyToPreview: subtask.title, replyToAuthorId: subtask.userId }

    const reply = await addComment(parent, "A linked reply", { type, id: quote.replyToId })
    expect(reply).toMatchObject({ replyToType: type, ...quote })
    const page = await fetchComments(parent)
    expect(page.items.find(c => c.id === reply.id)).toMatchObject({ replyToType: type, ...quote })
    expect(page.items.find(c => c.id === "dcm-3")).toMatchObject({ replyToId: "dcm-2" })
  })

  it("refreshes edited comment quotes and falls back to the capped snapshot on deletion", async () => {
    const target = await addComment("dt-1", "  One\r\n\n Two  \n" + "x".repeat(300))
    const reply = await addComment("dt-1", "Agreed", { type: "comment", id: target.id })
    const snapshot = "One Two " + "x".repeat(291) + "…"
    expect(reply.replyToPreview).toBe(snapshot)
    const read = async () => (await fetchComments("dt-1")).items.find(c => c.id === reply.id)
    await updateComment("dt-1", target.id, "Edited")
    expect(await read()).toMatchObject({ replyToPreview: "Edited", replyToDeleted: false })
    await deleteComment("dt-1", target.id)
    expect(await read()).toMatchObject({ replyToPreview: snapshot, replyToDeleted: true })
  })

  it("rejects an incomplete reply instead of silently creating a root message", async () => {
    const before = await fetchComments("dt-1")
    await expect(api.post("/collaboration/api/v1/comments/dt-1", {
      content: "Incomplete", replyTo: { type: "comment" },
    })).rejects.toMatchObject({ response: { status: 400 } })
    expect(await fetchComments("dt-1")).toEqual(before)
  })

  it("keeps same-title subtasks independent across deletion and recreation", async () => {
    const parent = "dt-1"
    const payload = { title: "Check the tickets" }
    const legacy = { ...demo.subtasks(parent)[0], id: "dst-1728880071", ...payload }
    demo.get().subtasks[parent].push(legacy)
    const seededIds = (await fetchSubtasks(parent)).map(t => t.id)
    const [first, second] = await Promise.all([createSubtask(parent, payload), createSubtask(parent, payload)])
    expect(first.id).not.toBe(second.id)
    const reply = await addComment(parent, "First only", { type: "subtask", id: first.id })
    const read = async () => (await fetchComments(parent)).items.find(c => c.id === reply.id)
    await updateSubtask(first.id, { title: "Changed only the first" })
    expect(await read()).toMatchObject({ replyToPreview: payload.title, replyToDeleted: false })
    expect(await fetchTaskById(second.id)).toMatchObject({ id: second.id, ...payload })
    await deleteSubtask(first.id)
    const third = await createSubtask(parent, payload)
    expect(third.id).not.toBe(first.id)
    expect(third.id).not.toBe(second.id)
    expect(await read()).toMatchObject({ replyToId: first.id, replyToDeleted: true })
    expect((await fetchSubtasks(parent)).map(t => t.id)).toEqual([...seededIds, second.id, third.id])
    expect(await fetchTaskById(legacy.id)).toMatchObject({ id: legacy.id, ...payload })
  })

  it("does not post a reply as a root message if its target disappeared", async () => {
    const parent = "dt-1"
    const target = await createSubtask(parent, { title: "Temporary target" })
    await deleteSubtask(target.id)
    const before = await fetchComments(parent)
    await expect(addComment(parent, "Late reply", { type: "subtask", id: target.id }))
      .rejects.toMatchObject({ response: { status: 404 } })
    expect(await fetchComments(parent)).toEqual(before)
  })

  it.each(["read", "update"] as const)("rejects a stale subtask %s with an Axios 404", async (action) => {
    const task = await createSubtask("dt-1", { title: "Temporary subtask" })
    await deleteSubtask(task.id)
    const stale = action === "read" ? fetchTaskById(task.id) : updateSubtask(task.id, { title: "Renamed" })
    await expect(stale).rejects.toMatchObject({
      isAxiosError: true, code: "ERR_BAD_REQUEST", response: { status: 404 },
    })
    const accepted = await api.get(`/todos/api/v1/todos/${task.id}`, { validateStatus: status => status === 404 })
    expect(accepted.status).toBe(404)
  })
})

describe("the two asymmetric shapes", () => {
  it("returns comments PAGED, because fetchComments reads .items", async () => {
    const res = await call("/collaboration/api/v1/comments/dt-1")
    const body = res.data as { items: unknown[]; totalCount: number }
    expect(Array.isArray(body.items)).toBe(true)
    expect(body.items.length).toBeGreaterThan(0)
    expect(body.totalCount).toBe(body.items.length)
  })

  it("returns subtasks BARE, because branch-feed spreads the response", async () => {
    const res = await call("/todos/api/v1/todos/dt-1/subtasks")
    // `[...subtasks]` throws "t is not iterable" on an object. The two endpoints are not
    // symmetric and getting either backwards fails silently.
    expect(Array.isArray(res.data)).toBe(true)
    expect(() => [...(res.data as unknown[])]).not.toThrow()
  })
})

describe("matcher ordering", () => {
  it("does not let /todos swallow its own sub-resources", async () => {
    // `/todos` as a substring matches `/todos/{id}/subtasks` and
    // `/todos/{id}/viewer-preferences` too, so those must be tested first.
    const subtasks = await call("/todos/api/v1/todos/dt-1/subtasks")
    expect(Array.isArray(subtasks.data)).toBe(true)

    const prefs = await call("/todos/api/v1/todos/dt-1/viewer-preferences", "patch", {
      data: { completedByViewer: true },
    })
    expect(prefs.data).toHaveProperty("completedByViewer", true)
    expect(prefs.data).not.toHaveProperty("items")
  })
})

describe("the Author's Note is synthesised, not stored", () => {
  it("derives the genesis comment from the task description", async () => {
    // The server builds it from the live Todo description — CheckTaskCommentAccessResponse
    // carries `description` precisely so Collaboration can. Storing it as a row would
    // model the wrong thing and diverge the moment a description changed.
    const res = await call("/collaboration/api/v1/comments/dt-1")
    const items = (res.data as { items: Array<{ isGenesisComment?: boolean; content: string }> }).items
    const genesis = items.filter((c) => c.isGenesisComment)
    expect(genesis).toHaveLength(1)
    expect(genesis[0].content).toContain("Outbound looks cheapest")
    expect(items[0].isGenesisComment).toBe(true)
  })

  it("omits it for a task with no description", async () => {
    const res = await call("/collaboration/api/v1/comments/dt-2")
    const items = (res.data as { items: Array<{ isGenesisComment?: boolean }> }).items
    expect(items.some((c) => c.isGenesisComment)).toBe(false)
  })

  it.each([1, 2, 3])("slices the note and oldest-first comments into pages of %i", async (pageSize) => {
    const ids = ["genesis-dt-1", "dcm-1", "dcm-2", "dcm-3"]
    for (let pageNumber = 1; pageNumber <= Math.ceil(ids.length / pageSize) + 1; pageNumber++) {
      const { data } = await call("/collaboration/api/v1/comments/dt-1", "get", { params: { pageNumber, pageSize } })
      expect(data.totalCount).toBe(ids.length)
      expect(data.items.map((row: { id: string }) => row.id)).toEqual(ids.slice((pageNumber - 1) * pageSize, pageNumber * pageSize))
    }
  })

  it("breaks timestamp ties by ID and normalizes page numbers and sizes", async () => {
    const url = "/collaboration/api/v1/comments/dt-2"
    const seed = demo.comments("dt-1")[1]
    const ids = Array.from({ length: 104 }, (_, i) => String(i + 1).padStart(3, "0"))
    const expected = [...ids, "000"]
    demo.todo("dt-2")!.description = "  "
    demo.get().comments["dt-2"] = [...expected].reverse().map(id => ({
      ...seed, todoItemId: "dt-2", id, createdAt: id === "000" ? "2026-03-10T00:00:00Z" : seed.createdAt,
    }))
    for (const [pageNumber, pageSize, start, end] of [[-1, 0, 0, 10], [2, 110, 100, 105], [1, 50, 0, 50]]) {
      const { data } = await call(url, "get", { params: { pageNumber, pageSize } })
      expect(data.items.map((row: { id: string }) => row.id)).toEqual(expected.slice(start, end))
      expect(data.totalCount).toBe(105)
    }
  })
})

describe("mutations really mutate", () => {
  it("filters completed rows by the viewer's categories before counting and paging", async () => {
    const first = demo.createTodo({ title: "One", categoryId: "dc-1", isCompleted: true })
    const second = demo.createTodo({ title: "Two", categoryId: "dc-2", isCompleted: true })
    demo.createTodo({ title: "Only the author filed it", userId: "another", isPublic: true, categoryId: "dc-1", isCompleted: true })
    demo.createTodo({ title: "Other", categoryId: "dc-3", isCompleted: true })
    const read = async (params: Record<string, unknown>) =>
      (await call("/todos/api/v1/todos", "get", { params: { isCompleted: true, pageSize: 1, ...params } })).data
    expect(await read({ categoryId: "dc-1" })).toMatchObject({ totalCount: 1, items: [{ id: first.id }] })
    const categoryIds = ["dc-1", "dc-2", "dc-1"]
    expect(await read({ categoryIds })).toMatchObject({ totalCount: 2, items: [{ id: second.id }] })
    expect(await read({ categoryIds, pageNumber: 2 })).toMatchObject({ totalCount: 2, items: [{ id: first.id }] })
  })

  it("a posted comment comes back on the next read", async () => {
    // An optimistic update that is never contradicted proves nothing; a refetch that
    // returns stale data is how a demo quietly diverges from the product.
    const before = (await call("/collaboration/api/v1/comments/dt-1")).data as { totalCount: number }

    await call("/collaboration/api/v1/comments/dt-1", "post", { data: { content: "On it." } })

    const after = (await call("/collaboration/api/v1/comments/dt-1")).data as {
      totalCount: number
      items: Array<{ content: string }>
    }
    expect(after.totalCount).toBe(before.totalCount + 1)
    expect(after.items.at(-1)?.content).toBe("On it.")
  })

  it("a reply carries the quoted author and preview", async () => {
    const res = await call("/collaboration/api/v1/comments/dt-1", "post", {
      data: { content: "Agreed.", replyToType: "comment", replyToId: "dcm-2" },
    })
    expect(res.data).toMatchObject({
      replyToType: "comment",
      replyToId: "dcm-2",
      replyToAuthorName: "Mira Sandoval",
    })
  })

  it("completing a task changes what the list returns", async () => {
    const activeBefore = (await call("/todos/api/v1/todos", "get", { params: { isCompleted: false } }))
      .data as { items: unknown[] }

    await call("/todos/api/v1/todos/dt-2", "put", { data: { status: "done" } })

    const activeAfter = (await call("/todos/api/v1/todos", "get", { params: { isCompleted: false } }))
      .data as { items: unknown[] }
    const done = (await call("/todos/api/v1/todos", "get", { params: { isCompleted: true } }))
      .data as { items: Array<{ id: string }> }

    expect(activeAfter.items.length).toBe(activeBefore.items.length - 1)
    expect(done.items.some((t) => t.id === "dt-2")).toBe(true)
  })

  it("a deleted task is gone, with its branch", async () => {
    await call("/todos/api/v1/todos/dt-1", "delete")
    const list = (await call("/todos/api/v1/todos")).data as { items: Array<{ id: string }> }
    expect(list.items.some((t) => t.id === "dt-1")).toBe(false)
    const comments = (await call("/collaboration/api/v1/comments/dt-1")).data as { items: unknown[] }
    expect(comments.items).toHaveLength(0)
  })

  it("reset() restores the seed, so each visitor starts clean", async () => {
    await call("/todos/api/v1/todos/dt-1", "delete")
    demo.reset()
    const list = (await call("/todos/api/v1/todos")).data as { items: Array<{ id: string }> }
    expect(list.items.some((t) => t.id === "dt-1")).toBe(true)
  })
})

describe("shapes the notification store reads", () => {
  it("summary carries totalUnread and perTask, not unreadCount", async () => {
    const res = await call("/realtime/api/v1/notifications/summary")
    expect(res.data).toHaveProperty("totalUnread")
    expect(res.data).toHaveProperty("perTask")
    expect(res.data).not.toHaveProperty("unreadCount")
  })

  it("the list is a bare array, because loadList maps over it", async () => {
    const res = await call("/realtime/api/v1/notifications")
    expect(Array.isArray(res.data)).toBe(true)
  })
})

describe("nothing hangs", () => {
  it("answers an unmatched path rather than leaving a pending promise", async () => {
    // A pending promise on a landing page is a spinner nobody can explain.
    const res = await call("/auth/api/v1/something/nobody/implemented")
    expect(res.status).toBe(200)
    expect(res.data).toEqual({ items: [], totalCount: 0 })
  })

  it("returns status 404 for a missing task when called without a status validator", async () => {
    const res = await call("/todos/api/v1/todos/nope")
    expect(res.status).toBe(404)
  })
})

describe("the friend list", () => {
  it("answers /friendships, which carries no service prefix", async () => {
    const res = await call("/friendships")
    expect(Array.isArray(res.data)).toBe(true)
    expect((res.data as Array<{ status: string }>)[0].status).toBe("Accepted")
  })
})

describe("the rest of the surface", () => {
  it("joins and leaves a task, moving the worker count", async () => {
    const joined = (await call("/todos/api/v1/todos/dt-2/join", "post")).data as {
      workerCount: number
      isWorking: boolean
    }
    expect(joined.isWorking).toBe(true)
    expect(joined.workerCount).toBe(1)

    await call("/todos/api/v1/todos/dt-2/leave", "post")
    const after = (await call("/todos/api/v1/todos/dt-2")).data as { workerCount: number }
    expect(after.workerCount).toBe(0)
  })

  it("duplicates a task into a new row rather than mutating the source", async () => {
    const before = (await call("/todos/api/v1/todos")).data as { items: unknown[] }
    const copy = (await call("/todos/api/v1/todos/dt-1/duplicate", "post")).data as {
      id: string
      title: string
    }
    const after = (await call("/todos/api/v1/todos")).data as { items: Array<{ id: string }> }

    expect(copy.id).not.toBe("dt-1")
    expect(copy.title).toBe("Book the flights for the spring trip")
    expect(after.items.length).toBe(before.items.length + 1)
    expect(after.items.some((t) => t.id === "dt-1")).toBe(true)
  })

  it("hides a task and reports the category back, as setTaskHidden reads it", async () => {
    const res = (await call("/todos/api/v1/todos/dt-1/hidden", "patch", {
      data: { hidden: true },
    })).data as { hidden: boolean; categoryName: string | null; categoryId: string | null }
    expect(res.hidden).toBe(true)
    expect(res.categoryName).toBe("Travel")
    expect(res.categoryId).toBe("dc-1")
  })

  it("edits and deletes a comment by its own id", async () => {
    const edited = (await call("/collaboration/api/v1/comments/dt-1/dcm-2", "put", {
      data: { content: "Changed my mind — Wednesday." },
    })).data as { content: string; isEdited: boolean }
    expect(edited.content).toBe("Changed my mind — Wednesday.")
    expect(edited.isEdited).toBe(true)

    await call("/collaboration/api/v1/comments/dt-1/dcm-2", "delete")
    const list = (await call("/collaboration/api/v1/comments/dt-1")).data as {
      items: Array<{ id: string }>
    }
    expect(list.items.some((c) => c.id === "dcm-2")).toBe(false)
  })

  it("creates a subtask under its parent", async () => {
    const created = (await call("/todos/api/v1/todos/dt-1/subtasks", "post", {
      data: { title: "Print the boarding passes" },
    })).data as { id: string; parentTodoId: string }
    expect(created.parentTodoId).toBe("dt-1")

    const list = (await call("/todos/api/v1/todos/dt-1/subtasks")).data as Array<{ id: string }>
    expect(list.some((s) => s.id === created.id)).toBe(true)
  })

  it("creates a task at the top of the list", async () => {
    const created = (await call("/todos/api/v1/todos", "post", {
      data: { title: "Pack the chargers" },
    })).data as { id: string; title: string }
    expect(created.title).toBe("Pack the chargers")

    const list = (await call("/todos/api/v1/todos")).data as { items: Array<{ id: string }> }
    expect(list.items[0].id).toBe(created.id)
  })

  it("answers the auth endpoints the interceptors depend on", async () => {
    expect((await call("/auth/api/v1/auth/csrf-token")).data).toHaveProperty("token")
    expect((await call("/auth/api/v1/auth/validate-token")).data).toMatchObject({ isValid: true })
    expect((await call("/auth/api/v1/auth/logout", "post")).data).toMatchObject({ success: true })
  })

  it("returns categories as a bare list on GET", async () => {
    const res = await call("/categories/api/v1/categories")
    expect(Array.isArray(res.data)).toBe(true)
    expect((res.data as Array<{ name: string }>).map((c) => c.name)).toContain("Travel")
  })

  it("strips the origin, so an absolute URL parses the same way", async () => {
    const res = await demoAdapter(
      req("http://localhost:5132/todos/api/v1/todos/dt-1", "get")
    )
    expect(res.data).toHaveProperty("id", "dt-1")
  })
})
