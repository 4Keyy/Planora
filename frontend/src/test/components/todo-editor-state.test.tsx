import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TodoEditor } from "@/components/todos/edit-todo-modal/modal"
import { useTaskActions } from "@/hooks/use-task-actions"
import { api, joinTodo, leaveTodo } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import { restoreTimeZone, setTimeZone } from "@/test/time-zone"
import type { Category } from "@/types/category"
import { TodoPriority, TodoStatus, type Todo } from "@/types/todo"

const list = vi.hoisted(() => ({ status: "loading" as "loading" | "error" | "ready", reload: vi.fn() }))
vi.mock("@/hooks/use-categories", () => ({ useCategories: () => list }))
vi.mock("@/hooks/use-friends", () => ({ useFriendList: () => ({ friendStatus: "ready", retryFriends: vi.fn(), friends: [] }) }))
vi.mock("@/lib/api", () => ({
  api: { put: vi.fn() }, joinTodo: vi.fn(), leaveTodo: vi.fn(),
  parseApiResponse: (value: unknown) => value,
}))
vi.mock("@/components/todos/edit-todo-modal/branch-feed", () => ({
  BranchFeed: ({ inProgress, onStartWork, onStopWork }: {
    inProgress: boolean
    onStartWork: () => Promise<void>
    onStopWork: () => Promise<void>
  }) => (
    <button onClick={inProgress ? onStopWork : onStartWork}>{inProgress ? "Stop work" : "Start work"}</button>
  ),
}))

const task = (overrides: Partial<Todo> = {}): Todo => ({
  id: "task", userId: "owner", title: "Test", priority: TodoPriority.Medium,
  status: TodoStatus.Pending, isPublic: true, isCompleted: false, sharedWithUserIds: [],
  tags: [], createdAt: "2026-06-20T00:00:00Z", ...overrides,
})

function Editor({ todo, variant = "modal", categories = [], onStartWork, onLeave }: {
  todo: Todo
  categories?: Category[]
  variant?: "modal" | "page"
  onStartWork?: () => Promise<void>
  onLeave?: () => Promise<void>
}) {
  const actions = useTaskActions({ viewerId: "owner", work: { explainFull: true } })
  return <TodoEditor todo={todo} variant={variant} categories={categories} onSave={vi.fn()} onSaveViewerPreference={vi.fn()}
    onCreateCategory={vi.fn()} onStartWork={onStartWork ?? (() => actions.startWork(todo, vi.fn()))}
    onLeave={onLeave ?? (() => actions.stopWork(todo, vi.fn()))} />
}

const button = (name: string) => screen.getByRole("button", { name })

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ user: { userId: "owner", email: "owner@example.test", firstName: "Test", lastName: "Owner" } })
  list.status = "loading"
})

describe.each(["modal", "page"] as const)("%s viewer category", (variant) => {
  it("keeps a saved viewer label while the list loads and resolves the canonical id on arrival", () => {
    const current = task({
      userId: "friend", categoryId: "AC21", categoryName: "My plans",
      categoryColor: "#234567", authorCategoryName: "Other plans",
    })
    const view = render(<Editor todo={current} variant={variant} />)
    expect(button("My plans")).toBeInTheDocument()
    expect(screen.queryByText(/Other plans/)).toBeNull()

    list.status = "error"
    view.rerender(<Editor todo={current} variant={variant} />)
    expect(button("My plans")).toBeInTheDocument()

    list.status = "ready"
    view.rerender(<Editor todo={current} variant={variant} categories={[{ id: "ac21", name: "Renamed" }]} />)
    expect(button("Renamed")).toBeInTheDocument()
    expect(screen.queryByText(/Other plans/)).toBeNull()
  })

  it("does not substitute the author's hint when a viewer category has no label yet", () => {
    const current = task({ userId: "friend", categoryId: "mine", authorCategoryName: "Other plans" })
    const view = render(<Editor todo={current} variant={variant} />)
    expect(screen.queryByText(/Other plans/)).toBeNull()
    expect(button("Loading category…")).toBeInTheDocument()
    list.status = "error"
    view.rerender(<Editor todo={current} variant={variant} />)
    expect(button("Category unavailable")).toBeInTheDocument()
    expect(screen.queryByText(/Other plans/)).toBeNull()

    list.status = "ready"
    view.rerender(<Editor todo={current} variant={variant} categories={[{ id: "mine", name: "Personal" }]} />)
    expect(button("Personal")).toBeInTheDocument()
  })

  it("shows a labelled author hint when the viewer has no category", () => {
    const current = task({ userId: "friend", categoryId: null, authorCategoryName: "Other plans" })
    render(<Editor todo={current} variant={variant} />)
    expect(button("Author · Other plans")).toBeInTheDocument()
  })
})

describe("editor work state", () => {
  it.each(["owner", "friend"])("restores both controls on refused start and stop for %s", async (userId) => {
    const error = Object.assign(new Error("Conflict"), { response: { status: 409 } })
    vi.mocked(api.put).mockRejectedValue(error)
    vi.mocked(joinTodo).mockRejectedValue(error)
    vi.mocked(leaveTodo).mockRejectedValue(error)
    const view = render(<Editor todo={task({ userId })} />)
    await act(async () => { fireEvent.click(button("Start work")) })
    expect(userId === "owner" ? api.put : joinTodo).toHaveBeenCalledOnce()
    expect(button("Start work")).toBeInTheDocument()
    expect(screen.queryByText("In progress")).toBeNull()

    view.rerender(<Editor todo={task({ userId, status: TodoStatus.InProgress, isWorking: true })} />)
    for (const name of ["Leave", "Stop work"]) {
      await act(async () => { fireEvent.click(button(name)) })
      expect(button("Stop work")).toBeInTheDocument()
      expect(screen.getByText("In progress")).toBeInTheDocument()
    }
    expect(userId === "owner" ? api.put : leaveTodo).toHaveBeenCalledTimes(userId === "owner" ? 3 : 2)
  })

  it("restores the pill after a rejected leave callback", async () => {
    const onLeave = vi.fn().mockRejectedValue(new Error("offline"))
    render(<Editor todo={task({ status: TodoStatus.InProgress })} onLeave={onLeave} />)
    await act(async () => { fireEvent.click(button("Leave")) })
    expect(onLeave).toHaveBeenCalledOnce()
    expect(button("Leave")).toBeEnabled()
    expect(button("Stop work")).toBeInTheDocument()
  })

  it("uses the current task after success, even when the status changes again", async () => {
    const start = Promise.withResolvers<void>()
    const view = render(<Editor todo={task()} onStartWork={() => start.promise} />)
    fireEvent.click(button("Start work"))
    expect(screen.getByText("In progress")).toBeInTheDocument()
    expect(button("Leave")).toBeDisabled()
    view.rerender(<Editor todo={task({ status: TodoStatus.InProgress })} />)
    await act(async () => { start.resolve() })
    expect(button("Stop work")).toBeInTheDocument()
    view.rerender(<Editor todo={task()} />)
    expect(button("Start work")).toBeInTheDocument()
  })

  it("ignores an earlier task's settlement while the next one is pending", async () => {
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    const view = render(<Editor todo={task()} onStartWork={() => first.promise} />)
    fireEvent.click(button("Start work"))
    view.rerender(<Editor todo={task({ id: "next" })} onStartWork={() => second.promise} />)
    fireEvent.click(button("Start work"))
    await act(async () => { first.resolve() })
    expect(button("Stop work")).toBeInTheDocument()
    await act(async () => { second.resolve() })
    expect(button("Start work")).toBeInTheDocument()
  })
})

it.each(["modal", "page"] as const)("shows the selected date and local day together in the %s", (variant) => {
  setTimeZone("America/Los_Angeles")
  vi.useFakeTimers({ toFake: ["Date"] })
  try {
    vi.setSystemTime(new Date("2026-06-20T23:00:00Z"))
    render(<Editor todo={task({ dueDate: "2026-06-20T00:00:00Z" })} variant={variant} />)
    expect(screen.getByText("20 Jun")).toHaveTextContent("20 Jun· today")
  } finally {
    vi.useRealTimers()
    restoreTimeZone()
  }
})

it.each(["modal", "page"] as const)("distinguishes a category error from an empty list in the %s", async (variant) => {
  const current = task()
  const view = render(<Editor todo={current} variant={variant} />)
  fireEvent.click(button("No category"))
  expect(await screen.findByText("Loading categories…")).toBeInTheDocument()
  list.status = "error"
  view.rerender(<Editor todo={current} variant={variant} />)
  expect(screen.queryByText("No categories yet")).toBeNull()
  fireEvent.click(button("Try again"))
  expect(list.reload).toHaveBeenCalledOnce()
  list.status = "ready"
  view.rerender(<Editor todo={current} variant={variant} />)
  await waitFor(() => expect(screen.getByText("No categories yet")).toBeInTheDocument())
})
