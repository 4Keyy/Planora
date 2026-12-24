import { StrictMode } from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useListCompletion } from "@/app/(app)/tasks/use-list-completion"
import { useToastStore } from "@/store/toast"
import { getBoolPreference, setBoolPreference, SUPPRESS_INCOMPLETE_SUBTASK_WARNING } from "@/lib/ui-preferences"
import { TodoCard } from "@/components/todos/todo-card"
import { TodoPriority, TodoStatus, type Todo } from "@/types/todo"

const todo: Todo = {
  id: "a", userId: "owner", title: "First task", status: TodoStatus.Pending,
  priority: TodoPriority.Medium, isPublic: false, isCompleted: false, tags: [], createdAt: "2026-10-07T00:00:00Z",
}

afterEach(() => {
  vi.useRealTimers()
  useToastStore.setState({ toasts: [] })
  setBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING, false)
})

describe("group confirmation", () => {
  function Group({ rows, commit }: { rows: Todo[]; commit: (id: string) => Promise<void> }) {
    const completion = useListCompletion(rows, "owner", commit, () => false)
    return (
      <>
        <button onClick={() => completion.request(["a", "b"])}>Finish both</button>
        {completion.dialog}
      </>
    )
  }

  it("does not commit even the first task if another row changed under the prompt", async () => {
    const commit = vi.fn(async () => {})
    const second = { ...todo, id: "b", openSubtaskCount: 1 }
    const { rerender } = render(<Group rows={[todo, second]} commit={commit} />)
    fireEvent.click(screen.getByText("Finish both"))
    rerender(<Group rows={[todo, { ...second, openSubtaskCount: 2 }]} commit={commit} />)
    fireEvent.click(screen.getByRole("checkbox"))
    await act(async () => { fireEvent.click(screen.getByText("Complete anyway")) })
    expect(commit).not.toHaveBeenCalled()
    expect(getBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING)).toBe(false)
    expect(useToastStore.getState().toasts.at(-1)?.title).toMatch(/Tasks changed/)
  })

  it("never toggles a later task back open when it finishes during the first write", async () => {
    let finish!: () => void
    const commit = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
    const second = { ...todo, id: "b" }
    const { rerender } = render(<Group rows={[todo, second]} commit={commit} />)
    fireEvent.click(screen.getByText("Finish both"))
    expect(commit).toHaveBeenCalledWith("a")
    rerender(<Group rows={[{ ...second, isCompletedByViewer: true }]} commit={commit} />)
    await act(async () => finish())
    expect(commit).toHaveBeenCalledTimes(1)
  })
})

describe("TodoCard pending actions", () => {
  it.each(["complete", "reopen", "join"])("allows retry after a handled %s failure in StrictMode", async (action) => {
    vi.useFakeTimers()
    const submit = vi.fn(async () => {})
    render(
      <StrictMode>
        <TodoCard todo={todo} viewerId="owner" variant={action === "reopen" ? "completed" : "default"}
          onJoin={action === "join" ? submit : undefined} onComplete={submit} onEdit={vi.fn()} onDelete={vi.fn()} />
      </StrictMode>,
    )
    const button = screen.getByRole("button", { name: /Mark as|Take it/ })
    fireEvent.click(button)
    expect(button).toBeDisabled()
    await act(() => vi.advanceTimersByTimeAsync(800))
    expect(submit).toHaveBeenCalledTimes(1)
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await act(() => vi.advanceTimersByTimeAsync(800))
    expect(submit).toHaveBeenCalledTimes(2)
  })
})
