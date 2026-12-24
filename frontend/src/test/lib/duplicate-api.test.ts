import { afterEach, describe, expect, it, vi } from "vitest"
import { api, duplicateTodo } from "@/lib/api"

describe("duplicateTodo API helper", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("POSTs the duplicate endpoint and unwraps the new task", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({
      data: { value: { id: "copy-1", title: "Quarterly report", parentTodoId: null } },
    } as never)

    const copy = await duplicateTodo("src-1")

    expect(post).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/src-1/duplicate")
    expect(copy.id).toBe("copy-1")
    expect(copy.title).toBe("Quarterly report")
  })

  it("sends no request body (the server authors the copy)", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({
      data: { success: true, data: { id: "copy-2" } },
    } as never)

    const copy = await duplicateTodo("src-2")

    expect(post).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/src-2/duplicate")
    expect(copy.id).toBe("copy-2")
  })
})
