import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DemoSandbox } from "@/app/_landing/demo-sandbox"
import { KeyboardConsole } from "@/app/_landing/keyboard-console"
import { UNDO_WINDOW_MS } from "@/components/ui/undo-bar"
import { api } from "@/lib/api"
import { disableDemo, isDemoInstalled } from "@/lib/demo/enable"
import { demo } from "@/lib/demo/state"
import { setBoolPreference, SUPPRESS_INCOMPLETE_SUBTASK_WARNING } from "@/lib/ui-preferences"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"

const route = vi.hoisted(() => ({ pathname: "/" }))
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }))
vi.mock("@/lib/auth-public", () => ({ refreshAccessToken: vi.fn(), validateAccessToken: vi.fn() }))
vi.mock("@/components/todos/edit-todo-modal/lazy", () => ({ LazyEditTodoModal: () => null }))

const original = api.defaults.adapter
const outside = vi.fn(async () => { throw new Error("Unexpected request outside the demo") })

beforeEach(() => {
  route.pathname = "/"
  outside.mockClear()
  api.defaults.adapter = outside
  useAuthStore.setState({ hasHydrated: true, hasRestoredSession: true, isAuthenticated: false })
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

afterEach(() => {
  vi.useRealTimers()
  disableDemo()
  api.defaults.adapter = original
  useToastStore.setState({ toasts: [] })
  setBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING, false)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  expect(outside).not.toHaveBeenCalled()
})

async function openConsole() {
  const view = render(<DemoSandbox placeholder={null}><KeyboardConsole /></DemoSandbox>)
  await screen.findByText("Book the flights for the spring trip")
  expect(isDemoInstalled()).toBe(true)
  return view
}

describe("Landing console with its real cards and in-memory adapter", () => {
  it.each(["Delete", "5"])("discards a pending %s when the sandbox unmounts", async (key) => {
    const view = await openConsole()
    const remove = vi.spyOn(api, "delete")
    const save = vi.spyOn(api, "put")
    fireEvent.keyDown(document, { key: "j" })
    fireEvent.keyDown(document, { key })
    if (key === "Delete") {
      expect(useToastStore.getState().toasts.some((t) => t.title === "Task deleted")).toBe(true)
    } else {
      // The entrance animation may still be running when we leave.
      expect(screen.getByRole("img", { name: "Priority 5 of 5 — Urgent" })).toBeInTheDocument()
    }
    await act(async () => view.unmount())
    expect(api.defaults.adapter).toBe(outside)
    expect(remove).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it("retires the console when the route changes with the sandbox still mounted", async () => {
    const view = await openConsole()
    const remove = vi.spyOn(api, "delete")
    fireEvent.keyDown(document, { key: "j" })
    fireEvent.keyDown(document, { key: "Delete" })
    expect(screen.queryByText("Book the flights for the spring trip")).toBeNull()
    route.pathname = "/auth/login"
    view.rerender(<DemoSandbox placeholder={null}><KeyboardConsole /></DemoSandbox>)
    expect(view.container).toBeEmptyDOMElement()
    expect(api.defaults.adapter).toBe(outside)
    expect(remove).not.toHaveBeenCalled()
  })

  it("commits once inside the demo when the whole Undo window elapses", async () => {
    await openConsole()
    vi.useFakeTimers()
    const remove = vi.spyOn(api, "delete")
    fireEvent.keyDown(document, { key: "j" })
    fireEvent.keyDown(document, { key: "Delete" })
    expect(demo.todo("dt-1")).toBeDefined()
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))
    expect(remove).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/dt-1")
    expect(demo.todo("dt-1")).toBeFalsy()
  })

  it("uses the card warning on Space, honours cancellation and confirms once", async () => {
    const user = userEvent.setup()
    await openConsole()
    const save = vi.spyOn(api, "put")
    await user.keyboard("j ")
    expect(await screen.findByText("Some subtasks are still open")).toBeVisible()
    expect(screen.getByText(/2 unfinished subtasks/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep working" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(save).not.toHaveBeenCalled()
    // The pointer press hid the cursor. Return it to the first row before Space.
    await user.keyboard("gg ")
    await user.click(await screen.findByRole("button", { name: "Complete anyway" }))
    await waitFor(() => expect(demo.todo("dt-1")?.isCompleted).toBe(true))
    expect(save).toHaveBeenCalledExactlyOnceWith("/todos/api/v1/todos/dt-1", { status: "done" })
  })

  it.each([true, false])("allows Space without a warning when opted out or no steps remain (opt-out %s)", async (optOut) => {
    const user = userEvent.setup()
    setBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING, optOut)
    await openConsole()
    await user.keyboard(optOut ? "j " : "jj ")
    await waitFor(() => expect(demo.todo(optOut ? "dt-1" : "dt-2")?.isCompleted).toBe(true))
    expect(screen.queryByText("Some subtasks are still open")).not.toBeInTheDocument()
  })
})
