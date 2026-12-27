import { useEffectEvent, useLayoutEffect } from "react"
import { fetchTaskById } from "@/lib/api"
import { getResponseStatus } from "@/lib/errors"
import { realtime } from "@/lib/realtime/client"
import { sessionSignal } from "@/lib/session-epoch"
import { createAudienceRefresh, mayChangeAudience } from "@/lib/task-list-visibility"
import { isTodoOwner, type Todo } from "@/types/todo"

/**
 * A list can defer changes while editing, filter the row out or show only
 * one page. None of those tells us whether the open editor is still allowed.
 * Check only its task and never replace the editor's draft with a read.
 */
export function useTaskModalAccess(todo: Todo | null, viewerId: string | undefined, onLost: (id: string) => void) {
  const id = todo?.id
  const owner = Boolean(todo && isTodoOwner(todo, viewerId))
  const remove = useEffectEvent(onLost)

  useLayoutEffect(() => {
    if (!id || !viewerId) return
    const session = sessionSignal()
    const refresh = createAudienceRefresh()
    let current: AbortController | undefined
    let retired = false
    const retire = () => {
      retired = true
      refresh.cancel()
      current?.abort()
    }
    const revoke = () => {
      retire()
      remove(id)
    }
    const check = async () => {
      if (retired) return
      refresh.cancel()
      current?.abort()
      const request = new AbortController()
      current = request
      try {
        await fetchTaskById(id, request.signal)
      } catch (error) {
        // A temporary failure is not proof of revocation.
        const status = getResponseStatus(error)
        if (!request.signal.aborted && (status === 403 || status === 404)) revoke()
      } finally {
        if (current === request) current = undefined
      }
    }
    session.addEventListener("abort", retire, { once: true })
    const offFeed = realtime.on("TaskFeedChanged", ({ action, taskId }) => {
      if (retired || typeof taskId !== "string" || taskId.toLowerCase() !== id.toLowerCase()) return
      if (action === "task.deleted") revoke()
      else if (!owner && mayChangeAudience(action)) {
        current?.abort()
        refresh.schedule(check)
      }
    })
    const offResync = realtime.onResync(check)
    return () => {
      retire()
      session.removeEventListener("abort", retire)
      offFeed()
      offResync()
    }
  }, [id, owner, viewerId])
}
