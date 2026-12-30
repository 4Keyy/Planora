"use client"

import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { INCOMPLETE_SUBTASK_DIALOG, incompleteSubtaskDescription, incompleteSubtaskWord } from "@/lib/subtask-warning"
import { getBoolPreference, setBoolPreference, SUPPRESS_INCOMPLETE_SUBTASK_WARNING } from "@/lib/ui-preferences"
import { useToastStore } from "@/store/toast"
import { isCompletedTodoStatus, sameUserId, type Todo } from "@/types/todo"

// Reuse the same narrow update on overlapping reads. Never replace a newer mask,
// restore an absent card, or carry a count over to a different owner.
export function openSubtaskCountPatch({ id, userId }: Todo, openSubtaskCount: number) {
  return (row: Todo) => row.id === id && !row.hidden && sameUserId(row.userId, userId) &&
    row.openSubtaskCount !== openSubtaskCount ? { ...row, openSubtaskCount } : row
}

/** Reserve a card before its animation, or every selected row before the first write. */
export function useTaskActionLock() {
  const held = useRef(new Set<string>())
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const run = useCallback(async (ids: string[], action: () => Promise<void>) => {
    if (ids.some(id => held.current.has(id))) return
    for (const id of ids) held.current.add(id)
    setPending(new Set(held.current))
    try {
      await action()
    } finally {
      for (const id of ids) held.current.delete(id)
      setPending(new Set(held.current))
    }
  }, [])

  const cardProps = (id: string) => ({
    actionPending: pending.has(id),
    runAction: (action: () => Promise<void>) => { void run([id], action) },
  })

  return { pending, run, cardProps }
}

type Request = {
  rows: Todo[]
  viewerId?: string
  clearSelection?: () => void
}

function warning(rows: Todo[]) {
  // A masked DTO can report zero even when its task has open steps.
  const hidden = rows.some(row => row.hidden)
  const count = rows.reduce((total, row) => total + (row.hidden ? 0 : row.openSubtaskCount ?? 0), 0)
  if (hidden) {
    if (rows.length === 1) return "This task is hidden and may have unfinished subtasks. Complete it anyway?"
    const known = count ? `Visible tasks have ${count} unfinished ${incompleteSubtaskWord(count)}. ` : ""
    return `${known}Hidden tasks may have unfinished subtasks. Complete all ${rows.length} tasks?`
  }
  if (!count) return null
  return rows.length === 1
    ? incompleteSubtaskDescription(count)
    : `These ${rows.length} tasks have ${count} unfinished ${incompleteSubtaskWord(count)}. Complete all ${rows.length} tasks?`
}

/** Space finishes an active task even when the card's main button would take it into work. */
export function useListCompletion(
  rows: Todo[],
  viewerId: string | undefined,
  complete: (id: string) => Promise<void>,
  isFolding: (id: string) => boolean,
) {
  const lock = useTaskActionLock()
  const [prompt, setPrompt] = useState<Request | null>(null)
  const asking = useRef<Request | null>(null)
  const live = useRef({ rows, viewerId, complete, isFolding })
  useLayoutEffect(() => {
    live.current = { rows, viewerId, complete, isFolding }
  }, [rows, viewerId, complete, isFolding])
  useLayoutEffect(() => () => { live.current = { ...live.current, rows: [] } }, [])

  // Never look in the completed preview or stats for a row that left the active list.
  // A toggle there would reopen it. Consent also belongs to this viewer and these counts.
  const current = (row: Todo, viewer: string | undefined) => {
    const next = live.current.rows.find(t => t.id === row.id)
    return next && live.current.viewerId === viewer && next.userId === row.userId &&
      !next.isCompleted && !next.isCompletedByViewer && !isCompletedTodoStatus(next.status) &&
      !live.current.isFolding(row.id) && next.hidden === row.hidden &&
      (next.openSubtaskCount ?? 0) === (row.openSubtaskCount ?? 0)
  }

  const submit = (request: Request, suppress = false) => {
    const valid = (row: Todo) => current(row, request.viewerId)
    const changed = () => {
      if (live.current.rows.length) {
        useToastStore.getState().addToast({ type: "warning", title: "Tasks changed. Review your selection and try again." })
      }
    }
    void lock.run(request.rows.map(row => row.id), async () => {
      if (!request.rows.every(valid)) return changed()
      if (suppress) setBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING, true)
      request.clearSelection?.()
      // Each completion refreshes the list. Recheck the next row after that read.
      for (const row of request.rows) {
        if (!valid(row)) return changed()
        await live.current.complete(row.id)
      }
    })
  }

  const request = (ids: string[], clearSelection?: () => void) => {
    if (asking.current || !ids.length || ids.some(id => lock.pending.has(id))) return
    const selected = ids.map(id => rows.find(t => t.id === id)).filter((t): t is Todo => !!t)
    if (selected.length !== ids.length) return
    const next = { rows: selected, viewerId, clearSelection }
    if (!getBoolPreference(SUPPRESS_INCOMPLETE_SUBTASK_WARNING) && warning(selected)) {
      asking.current = next
      setPrompt(next)
    } else {
      submit(next)
    }
  }

  const dialog = (
    <ConfirmDialog
      {...INCOMPLETE_SUBTASK_DIALOG}
      variant="warning"
      isOpen={!!prompt}
      description={prompt ? warning(prompt.rows) ?? "" : ""}
      onClose={() => {
        asking.current = null
        setPrompt(null)
      }}
      onConfirm={(suppress) => {
        if (!prompt || asking.current !== prompt) return
        asking.current = null
        submit(prompt, suppress)
      }}
    />
  )

  return { ...lock, request, dialog, confirming: !!prompt }
}
