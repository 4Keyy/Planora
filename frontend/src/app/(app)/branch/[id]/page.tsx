"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { fetchTaskById } from "@/lib/api"
import { realtime } from "@/lib/realtime/client"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { createAudienceRefresh, mayChangeAudience } from "@/lib/task-list-visibility"
import { useTaskActions } from "@/hooks/use-task-actions"
import { useAuthStore } from "@/store/auth"
import { isTodoOwner, type Todo, type UpdateTodoPayload } from "@/types/todo"
import { useCategories } from "@/hooks/use-categories"
import { TodoEditor } from "@/components/todos/edit-todo-modal"
import { Enter, SkeletonSwap } from "@/components/animated/entrance"
import { MissingTaskScene } from "@/components/errors/scenes"
import { StatusPanel } from "@/components/ui/status-panel"
import { ShareTask } from "../../chats/share-task"

/**
 * Standalone branch page — the same full task editor the modal shows (title, the inline meta strip
 * with priority / due date / category / visibility, and the branch timeline), on its own URL so it
 * can be opened in a new tab (Ctrl/⌘-click a card, or the modal's "Open page" button). It owns the
 * task + category data and wires every editor action through `useTaskActions`, as the lists do.
 */
export default function BranchPage() {
  const params = useParams<{ id: string }>()
  const todoId = params?.id
  const epoch = useAuthStore(() => sessionEpoch())
  const viewerId = useAuthStore((s) => s.user?.userId)
  // Route changes can reuse the page. A late read or work response belongs to its original editor.
  return <BranchSession key={JSON.stringify([epoch, viewerId, todoId])} todoId={todoId} viewerId={viewerId} />
}

function BranchSession({ todoId, viewerId }: { todoId?: string; viewerId?: string }) {
  const router = useRouter()

  const [todo, setTodo] = useState<Todo | null>(null)
  // Shared with every screen and read as soon as the session is restored (`use-categories.ts`).
  const { categories, onCategoryCreated } = useCategories(Boolean(viewerId))
  const [readState, setReadState] = useState<"loading" | "ready" | "missing" | "failed" | "retrying">(
    todoId ? "loading" : "missing",
  )
  const latestRead = useRef<AbortController | null>(null)
  const mounted = useRef(false)
  const missing = useRef(false)
  const [audienceRefresh] = useState(createAudienceRefresh)

  // A write may finish after navigation. Let it finish, but retire this editor's
  // read and prevent its callbacks from fetching the task into another session.
  useLayoutEffect(() => {
    const session = sessionSignal()
    mounted.current = true
    const retire = () => {
      mounted.current = false
      audienceRefresh.cancel()
      latestRead.current?.abort()
    }
    session.addEventListener("abort", retire, { once: true })
    return () => {
      session.removeEventListener("abort", retire)
      retire()
    }
  }, [audienceRefresh])
  // Bumped after an action whose system event is materialised asynchronously, so the branch
  // catches it up without a manual refresh.
  const [refreshKey, setRefreshKey] = useState(0)

  const markMissing = useCallback(() => {
    missing.current = true
    audienceRefresh.cancel()
    latestRead.current?.abort()
    setTodo(null)
    setReadState("missing")
  }, [audienceRefresh])

  const load = useCallback(async () => {
    if (!todoId || !mounted.current || missing.current) return
    audienceRefresh.cancel()
    latestRead.current?.abort()
    const request = new AbortController()
    latestRead.current = request
    try {
      const t = await fetchTaskById(todoId, request.signal)
      if (request.signal.aborted) return
      setTodo(t)
      setReadState("ready")
    } catch (error) {
      if (request.signal.aborted) return
      const status = (error as { response?: { status?: number } } | null)?.response?.status
      if (status === 403 || status === 404) {
        markMissing()
      } else {
        setReadState("failed")
      }
    } finally {
      if (latestRead.current === request) latestRead.current = null
    }
  }, [todoId, audienceRefresh, markMissing])

  useEffect(() => { void load() }, [load])

  // The branch room updates messages. The feed also reaches viewers who
  // have just lost room access, so use it to recheck the parent task.
  const owner = Boolean(todo && isTodoOwner(todo, viewerId))
  useEffect(() => {
    if (!todoId || missing.current) return
    const id = todoId.toLowerCase()
    const offFeed = realtime.on("TaskFeedChanged", ({ action, taskId }) => {
      if (!mounted.current || missing.current || typeof taskId !== "string" || taskId.toLowerCase() !== id) return
      if (action === "task.deleted") markMissing()
      else if (!owner && mayChangeAudience(action)) {
        latestRead.current?.abort()
        audienceRefresh.schedule(load)
      }
    })
    const offResync = realtime.onResync(load)
    return () => {
      offFeed()
      offResync()
    }
  }, [todoId, owner, audienceRefresh, load, markMissing])

  // A non-owner's "done" is always their own mark here, and the server's message rides on every
  // failure notice: the editor is the whole page, with no list behind it to explain anything.
  const actions = useTaskActions({ viewerId, completion: { reading: "for-viewer" }, describe: true })
  /** A change to the task on the page; there is nothing to change while there is none. */
  const patchTodo = useCallback((change: (todo: Todo) => Todo) => setTodo((p) => (p ? change(p) : p)), [])

  // ── Editor actions (owner autosave + the branch's task actions) ──
  // Owner autosave: persist the full payload, preserving the current status (the editor payload
  // never carries status — that is driven by the work/complete actions below).
  // A failure reaches the editor's autosave error state.
  const handleSave = useCallback((payload: UpdateTodoPayload) => actions.save(todo, payload, (saved) => {
    setTodo((p) => (p ? { ...p, ...saved, authorName: p.authorName ?? saved.authorName } : saved))
  }), [todo, actions])

  // The page reads its task again its own way once the category is stored.
  const handleSaveViewerPreference = useCallback(async ({ viewerCategoryId }: { viewerCategoryId: string | null }) => {
    await actions.saveViewerCategory(todo, viewerCategoryId)
    await load()
  }, [todo, actions, load])

  // The owner's status change puts the server's task on the page; a worker's join merges into it
  // and a leave reads it again. Either way the branch is caught up on the new system entry.
  const handleStartWork = useCallback(() => actions.startWork(todo, (work) => {
    if (work.via === "status") setTodo(work.updated)
    else setTodo((p) => (p ? work.patch(p) : work.updated))
    setRefreshKey((k) => k + 1)
  }), [todo, actions])

  const handleStopWork = useCallback(() => actions.stopWork(todo, async (work) => {
    if (work.via === "status") setTodo(work.updated)
    else await load()
    setRefreshKey((k) => k + 1)
  }), [todo, actions, load])

  // A viewer may reopen THEIR OWN completion — unless the author has completed the whole task
  // globally, in which case it is closed for everyone and they must duplicate it instead
  // (`useTaskActions`, `for-viewer` reading).
  const handleComplete = useCallback(() => actions.complete(todo, (done) => {
    if (done.via === "viewer") {
      patchTodo(done.patch)
    } else {
      setTodo(done.updated)
      setRefreshKey((k) => k + 1)
    }
  }), [todo, actions, patchTodo])

  // The copy opens on its own page. The notice is the only word on a failure: the editor shows no
  // error line for it here.
  const handleDuplicate = useCallback(() => actions.duplicate(
    todo?.id,
    (copy) => router.push(`/branch/${copy.id}`),
    "Opening the new copy.",
  ).catch(() => undefined), [todo, router, actions])

  // The line that says it is loading is only shown if the wait is long enough to notice,
  // and steps aside under the card rather than vanishing (`SkeletonSwap`); the card — the
  // whole page — then arrives as the page's one large surface.
  return (
    <SkeletonSwap
      loading={readState === "loading"}
      skeleton={<p style={{ fontSize: 14, color: "var(--pl-ink-subtle)", padding: "8px 2px" }}>Loading branch…</p>}
    >
      {readState === "missing" && (
        <Enter tier="panel">
          <MissingTaskScene />
        </Enter>
      )}
      {(readState === "failed" || readState === "retrying") && (
        <StatusPanel
          title={todo ? "Couldn't refresh this task" : "Couldn't load this task"}
          tone="alert"
          size={todo ? "compact" : "panel"}
          action={{
            label: "Retry",
            loading: readState === "retrying",
            onClick: () => { setReadState("retrying"); void load() },
          }}
        />
      )}
      {readState !== "missing" && todo && (
        <BranchCard>
          {owner && viewerId && readState === "ready" && <ShareTask task={todo} viewer={viewerId} />}
          <TodoEditor
            variant="page"
            todo={todo}
            categories={categories}
            onSave={handleSave}
            onSaveViewerPreference={handleSaveViewerPreference}
            onCreateCategory={onCategoryCreated}
            commentsRefreshKey={refreshKey}
            onLeave={handleStopWork}
            onStartWork={handleStartWork}
            onCompleteTask={handleComplete}
            onDuplicate={handleDuplicate}
            onDescriptionChange={(desc: string) => patchTodo((t) => ({ ...t, description: desc }))}
          />
        </BranchCard>
      )}
    </SkeletonSwap>
  )
}

function BranchCard({ children }: { children: React.ReactNode }) {
  return (
    <Enter
      tier="hero"
      style={{
        // Full-width card matching the page's left/right gutters; the branch flex-fills and
        // scrolls internally so the title/meta stay put.
        display: "flex", flexDirection: "column",
        // The viewport less the droplet bar's room and the column's own air.
        height: "calc(100vh - var(--bar-clearance) - 4rem)", minHeight: 560,
        background: "var(--pl-paper)",
        border: "1px solid var(--pl-line)",
        borderRadius: 24,
        boxShadow: "0 20px 60px -24px rgba(0,0,0,0.18), 0 4px 14px -6px rgba(0,0,0,0.05)",
        overflow: "hidden",
      }}
    >
      {children}
    </Enter>
  )
}
