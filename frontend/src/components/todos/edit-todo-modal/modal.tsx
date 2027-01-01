"use client"

import { lazy, Suspense, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import Link from "next/link"
import { useReducedMotion } from "framer-motion"
import { motion } from "@/components/ui/motion"
import { X, ExternalLink, ArrowLeft } from "lucide-react"
import { ModalPortal }      from "@/components/ui/modal-portal"
import { isDemoSession } from "@/lib/demo/flag"
import { validChatId } from "@/lib/chat-access"
import { useExitPresence } from "@/hooks/use-exit-presence"
import { useAutosave, type UseAutosaveResult }      from "@/hooks/use-autosave"
import { useFocusTrap }     from "@/hooks/use-focus-trap"
import { useAuthStore }     from "@/store/auth"
import { useCategories } from "@/hooks/use-categories"
import { useFriendList }       from "@/hooks/use-friends"
import { DURATION_FAST, DURATION_UI, EASE_STANDARD, TWEEN_FAST, TWEEN_UI } from "@/lib/animations"
import { editorDialogRect, originTransform, takeOrigin } from "@/lib/shared-origin"
import { EMPTY_GUID, Todo, type UpdateTodoPayload, isTodoOwner, knownPriorityLevel } from "@/types/todo"
import { Category }         from "@/types/category"
import { BranchFeed }       from "./branch-feed"
import { InlineTokenStrip } from "./inline-token-strip"
import { PageMetaPanel }    from "./page-meta-panel"
import { useScrollLock } from "@/hooks/use-scroll-lock"
import { PresenceRow } from "@/components/ui/presence-row"
import { TASK_TITLE_MAX } from "@/lib/limits"
import { sessionSignal } from "@/lib/session-epoch"
import {
  getPriorityString,
  todoToOwnerPayload,
} from "./utils"

const InviteFriendDialog = lazy(() => import("@/app/(app)/chats/invite-friend")
  .then(module => ({ default: module.InviteFriendDialog })))

type OpenPopover = "priority" | "date" | "category" | "visibility" | null

/**
 * Equality for the owner autosave channel that deliberately ignores `description`.
 * The description has a dedicated editor (the branch's "Author's Note") that persists
 * it directly, so changes to it must not trigger a second write from this channel.
 */
function samePayloadExceptDescription(a: UpdateTodoPayload, b: UpdateTodoPayload): boolean {
  return (
    a.title === b.title &&
    a.priority === b.priority &&
    a.dueDate === b.dueDate &&
    a.dueDateStart === b.dueDateStart &&
    a.clearDueDate === b.clearDueDate &&
    a.categoryId === b.categoryId &&
    a.isPublic === b.isPublic &&
    a.requiredWorkers === b.requiredWorkers &&
    a.clearRequiredWorkers === b.clearRequiredWorkers &&
    JSON.stringify(a.sharedWithUserIds ?? []) === JSON.stringify(b.sharedWithUserIds ?? [])
  )
}


export interface TodoEditorProps {
  /** "modal" wraps the editor in the centred dialog chrome; "page" renders it inline on its
      own route. The chrome (close/open-page vs. back-link) and Escape behaviour differ; the body
      — title, meta strip, popovers and branch — is identical. */
  variant?: "modal" | "page"
  todo: Todo
  categories: Category[]
  onClose?: () => void
  onSave: (payload: UpdateTodoPayload) => Promise<void>
  onSaveViewerPreference: (payload: { viewerCategoryId: string | null }) => Promise<void>
  onCreateCategory: (created: Category) => Promise<void>
  onDeleteCategory?: (categoryId: string) => Promise<void>
  onLeave?: () => Promise<void>
  /** Take the task into work (owner → In Progress, viewer → join). */
  onStartWork?: () => Promise<void>
  /** Complete (or, when already completed, reopen) the task. */
  onCompleteTask?: () => Promise<void>
  /** Duplicate the task into a fresh copy (owner-only; surfaced for completed tasks). */
  onDuplicate?: () => Promise<void>
  onDescriptionChange?: (newDescription: string) => void
  onOpenSubtaskCountChange?: (count: number) => void
  commentsRefreshKey?: number
  /**
   * Open with the title already in edit mode, caret placed.
   *
   * The task list binds this to `E`, whose printed description is "Edit it in
   * place". Ignored for a viewer who does not own the task: they cannot rename it,
   * and opening a field they are not allowed to save would be a worse lie than the
   * one this fixes.
   */
  openInTitleEdit?: boolean
}

/** Props for the modal wrapper — same as the editor but the close handler is required. */
export type EditTodoModalProps = Omit<TodoEditorProps, "variant"> & { onClose: () => void }

// A field flush and an immediate note save both replace the page's copy from
// the PUT response. A reopened editor can still be seeded from the old card.
// Keep only unfinished writes here, isolated even across logins by the same user.
const closing = new WeakMap<AbortSignal, Map<string, Promise<void>>>()

// Only the reopened editor needs a delta. Send a date range and an audience as
// units so their explicit clears cannot be separated from their other fields.
function reopenedFields(before: UpdateTodoPayload, next: UpdateTodoPayload, note: boolean) {
  const { title, priority, categoryId, description, dueDate, dueDateStart, clearDueDate, ...audience } = next
  const body: UpdateTodoPayload = note ? { description } : {}
  if (title !== before.title) body.title = title
  if (priority !== before.priority) body.priority = priority
  if (categoryId !== before.categoryId) body.categoryId = categoryId
  if (dueDate !== before.dueDate || dueDateStart !== before.dueDateStart || clearDueDate !== before.clearDueDate) {
    Object.assign(body, { dueDate, dueDateStart, clearDueDate })
  }
  if (next.isPublic !== before.isPublic || next.requiredWorkers !== before.requiredWorkers ||
      next.clearRequiredWorkers !== before.clearRequiredWorkers ||
      JSON.stringify(next.sharedWithUserIds) !== JSON.stringify(before.sharedWithUserIds)) {
    Object.assign(body, audience)
  }
  return body
}

function createDraft(todo: Todo) {
  const { id } = todo
  const session = sessionSignal()
  let tail = closing.get(session)?.get(id)
  let baseline: UpdateTodoPayload | undefined = tail ? todoToOwnerPayload(todo) : undefined
  let audience: UpdateTodoPayload = todoToOwnerPayload(todo)
  let noteEdited = false

  const enqueue = (save: () => Promise<void>) => {
    const send = async () => {
      session.throwIfAborted()
      await save()
    }
    const next = tail ? tail.then(send, send) : send()
    tail = next
    return next.finally(() => { if (tail === next) tail = undefined })
  }

  return {
    id,
    session,
    enqueue,
    autosave: undefined as Pick<UseAutosaveResult<UpdateTodoPayload>, "flush" | "reset"> | undefined,
    matches: (payload: UpdateTodoPayload) => samePayloadExceptDescription(audience, payload),
    acceptShare(friend: string) {
      // Preserve direct sharing even when the recipient is the owner's only friend.
      const direct = { isPublic: false, sharedWithUserIds: [friend], requiredWorkers: 2, clearRequiredWorkers: false }
      audience = { ...audience, ...direct }
      if (baseline) baseline = { ...baseline, ...direct }
      this.autosave?.reset(audience)
    },
    close(flush: () => Promise<void>) {
      if (!tail || session.aborted) return
      const pending = closing.get(session) ?? new Map<string, Promise<void>>()
      closing.set(session, pending)
      // The hook can still have a second edit behind its running write. Its
      // idempotent flush joins the entire drain, including that final edit.
      const done: Promise<void> = Promise.allSettled([tail, flush()]).then(() => {
        if (pending.get(id) === done) pending.delete(id)
      })
      pending.set(id, done)
    },
    write(save: TodoEditorProps["onSave"], payload: UpdateTodoPayload, note = false) {
      if (note) noteEdited = true
      return enqueue(async () => {
        const fields = baseline ? reopenedFields(baseline, payload, note)
          : !note && noteEdited ? { ...payload, description: undefined } : { ...payload }
        // Never replay yesterday's share list while changing an unrelated field.
        // Only a successful explicit edit advances the expected audience.
        const prior = new Set(audience.sharedWithUserIds)
        const next = new Set(payload.sharedWithUserIds)
        if (audience.isPublic === payload.isPublic && prior.size === next.size && [...prior].every(id => next.has(id))
          && audience.requiredWorkers === payload.requiredWorkers && audience.clearRequiredWorkers === payload.clearRequiredWorkers) {
          delete fields.sharedWithUserIds
          delete fields.isPublic
          delete fields.requiredWorkers
          delete fields.clearRequiredWorkers
        } else {
          // A frozen public circle has no direct-share baseline. The server
          // still needs confirmation when switching to newly added contacts.
          fields.expectedSharedWithUserIds = [...prior]
          fields.expectedIsPublic = Boolean(audience.isPublic)
        }
        if (Object.keys(fields).length) await save(fields)
        audience = payload
        if (baseline) baseline = payload
      })
    },
  }
}

// Only the save channels remount on task changes. Their cleanup flushes the old
// draft with its original callbacks, without replacing the focused controls.
function EditorAutosave({
  draft, todo, isOwner, ownerPayload, categoryId, canManageViewerCategory, onSave, onSaveViewerPreference,
}: Pick<TodoEditorProps, "todo" | "onSave" | "onSaveViewerPreference"> & {
  draft: ReturnType<typeof createDraft>
  isOwner: boolean
  ownerPayload: UpdateTodoPayload
  categoryId: string | null
  canManageViewerCategory: boolean
}) {
  const ownerAutosave = useAutosave<UpdateTodoPayload>({
    value: ownerPayload,
    enabled: isOwner,
    onSave: payload => draft.write(onSave, payload),
    // Title is the only required field; an empty title is never persisted (and the
    // inline editor already reverts blank titles, so this is a belt-and-braces guard).
    validate: (p) => (p.title ?? "").trim().length > 0,
    // The description is owned by the branch's "Author's Note" editor, which persists
    // it on its own. Excluding it here prevents a duplicate write when a note is saved.
    isEqual: samePayloadExceptDescription,
  })

  const viewerAutosave = useAutosave<string | null>({
    value: categoryId || null,
    enabled: !isOwner && canManageViewerCategory,
    onSave: viewerCategoryId => draft.enqueue(() => onSaveViewerPreference({ viewerCategoryId })),
  })

  const { flush: flushOwner, reset: resetOwner } = ownerAutosave
  useLayoutEffect(() => {
    if (!isOwner) return
    draft.autosave = { flush: flushOwner, reset: resetOwner }
    return () => { draft.autosave = undefined }
  }, [draft, isOwner, flushOwner, resetOwner])

  const flush = isOwner ? ownerAutosave.flush : viewerAutosave.flush
  useEffect(() => () => draft.close(flush), [draft, flush])

  // Match the server snapshot once, leaving subsequent same-task edits alone.
  useEffect(() => {
    ownerAutosave.reset(todoToOwnerPayload(todo))
    viewerAutosave.reset(todo.categoryId ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todo.id])

  return null
}

/**
 * The full task editor body — title, the inline meta strip (priority / due date / category /
 * visibility popovers) and the branch — shared by the in-place modal and the standalone
 * `/branch/{id}` page. Fills its container (height: 100%); the wrapper sizes it.
 */
export function TodoEditor({
  variant = "modal",
  todo,
  categories,
  onClose,
  onSave,
  onSaveViewerPreference,
  onCreateCategory,
  onLeave,
  onStartWork,
  onCompleteTask,
  onDuplicate,
  onDescriptionChange,
  onOpenSubtaskCountChange,
  commentsRefreshKey,
  openInTitleEdit = false,
}: TodoEditorProps) {
  const viewerId = useAuthStore((s) => s.user?.userId)

  const isOwner          = isTodoOwner(todo, viewerId)
  const isFriendVisible  = todo.isPublic || (todo.sharedWithUserIds?.length ?? 0) > 0
  const canManageViewerCategory = !isOwner && isFriendVisible
  const canEditCategory  = isOwner || canManageViewerCategory
  const friendList       = useFriendList(true)
  const { friends }      = friendList
  // The page starts the shared read. Subscribe to its status without starting another one.
  const { status: categoryStatus, reload: retryCategories } = useCategories(false)

  // ── State ──────────────────────────────────────────────────────────────────
  const [title,        setTitle]        = useState(todo.title)
  // The description is the single source of truth on the task itself (not a stored
  // comment). The branch's "Author's Note" edits it through onSaveDescription below.
  const [description,  setDescription]  = useState(todo.description ?? "")
  const [priority,     setPriority]     = useState(getPriorityString(todo.priority))
  const [dueDate,      setDueDate]      = useState(
    todo.dueDate ? new Date(todo.dueDate).toISOString().split("T")[0] : ""
  )
  // The optional START bound of the estimated-completion interval (empty for a single date).
  const [dueDateStart, setDueDateStart] = useState(
    todo.dueDateStart ? new Date(todo.dueDateStart).toISOString().split("T")[0] : ""
  )
  const [categoryId,   setCategoryId]   = useState<string | null>(todo.categoryId ?? null)
  const [openPopover,  setOpenPopover]  = useState<OpenPopover>(null)
  /*
   * Opened straight into title editing by the list's `E` key.
   *
   * The keyboard map promises "Edit it in place", and for a while `E` opened the
   * same dialog `Enter` did — the map said one thing and the key did another, which
   * is the exact defect that was fixed for `C`. The title IS editable in place here;
   * it just needed the door opened with the caret already in it.
   */
  const [editingTitle, setEditingTitle] = useState<"opening" | "inline" | null>(
    openInTitleEdit && isOwner ? "opening" : null,
  )

  const initialVis = (todo.isPublic || (todo.sharedWithUserIds?.length ?? 0) > 0)
    ? "friends" as const
    : "private" as const
  const [visMode,   setVisMode]   = useState<"private" | "friends">(initialVis)
  const [sharedIds, setSharedIds] = useState<string[]>(
    todo.isPublic ? [] : (todo.sharedWithUserIds ?? [])
  )
  /*
   * "All friends" — the server's `IsPublic` — is its own state, not "friends mode with nobody
   * picked". The editor used to have no such state and wrote `isPublic: false` on every save,
   * so opening an all-friends task and fixing a typo in its title quietly took it away from
   * every friend who could see it. It stays all-friends until the owner names people (a
   * direct share, as in the create panel) or makes it private.
   */
  const [allFriends, setAllFriends] = useState(!!todo.isPublic)
  /*
   * The circle an All friends task was frozen with (the owner's copy of its stored shares), so
   * the audience map seats exactly the people who can see it rather than every current friend.
   * Any change of audience in the editor drops it: from then on All friends means the friends
   * there are now, which is what the save will freeze.
   */
  const frozenCircleOf = (current: Todo) =>
    current.isPublic ? (current.sharedWithUserIds ?? []) : null
  const [allFriendsIds, setAllFriendsIds] = useState<string[] | null>(() => frozenCircleOf(todo))
  const changeVisMode = useCallback((mode: "private" | "friends") => {
    setVisMode(mode)
    setAllFriendsIds(null)
    if (mode === "private") setAllFriends(false)
  }, [])
  const changeSharedIds = useCallback((ids: string[]) => {
    // A click from All friends is an explicit direct share, even with a single friend.
    const coversCurrentFriends = !allFriends && friends.length > 0
      && friends.every(friend => ids.includes(friend.id))
    setAllFriends(coversCurrentFriends)
    setAllFriendsIds(null)
    setSharedIds(coversCurrentFriends ? [] : ids)
  }, [allFriends, friends])

  const inProgress = isOwner
    ? String(todo.status ?? "").toLowerCase().replace(/\s/g, "") === "inprogress"
    : (todo.isWorking ?? false)

  const statusKey = String(todo.status ?? "").toLowerCase().replace(/\s/g, "")
  const isCompleted = isOwner
    ? (statusKey === "done" || statusKey === "completed")
    : (todo.isCompletedByViewer ?? false)

  // A work callback can resolve after reporting a refusal. Only the task supplied by the
  // page confirms the result. Share one pending operation between the pill and the feed.
  const [pendingWork, setPendingWork] = useState<boolean | null>(null)
  const workRequest = useRef<symbol | null>(null)
  const noteRequest = useRef<symbol | null>(null)
  useLayoutEffect(() => {
    setPendingWork(null)
    return () => {
      workRequest.current = null
      // The write still belongs to the old task. Its page may already host a new editor.
      noteRequest.current = null
    }
  }, [todo.id])
  const effectiveInProgress = pendingWork ?? inProgress

  const changeWork = async (next: boolean, action: () => Promise<void>) => {
    if (workRequest.current) return
    const request = Symbol()
    workRequest.current = request
    setPendingWork(next)
    try {
      await action()
    } finally {
      if (workRequest.current === request) {
        workRequest.current = null
        setPendingWork(null)
      }
    }
  }


  /**
   * Who is actually in this task, with faces.
   *
   * The server resolves live worker identities only for SUBTASK reads — a
   * top-level task carries `workerUserIds` and a count, and nothing else. Asking
   * the list endpoint to enrich them would mean an identity lookup per task
   * across a 200-task page, which is the N+1 this codebase already avoids for
   * author names.
   *
   * So the names are resolved on this side, against the friend list the editor
   * has already loaded for the audience picker. It costs no request, and the only
   * people it CAN fail to name are people the viewer is not friends with — who,
   * by `INV-AZ-3`, cannot be in a task the viewer is looking at.
   */
  const presentMembers = useMemo(() => {
    const ids = todo.workerUserIds ?? []
    if (ids.length === 0) return []
    const byId = new Map(friends.map((f) => [f.id.toLowerCase(), f]))
    return ids.map((id) => {
      const friend = byId.get(id.toLowerCase())
      return {
        id,
        name: friend ? `${friend.firstName} ${friend.lastName}`.trim() : null,
        avatarUrl: friend?.profilePictureUrl ?? null,
      }
    })
  }, [todo.workerUserIds, friends])


  const titleTextareaRef = useRef<HTMLTextAreaElement>(null)
  const titleButtonRef   = useRef<HTMLButtonElement>(null)
  const returnToTitle    = useRef(false)
  const [titleDraft, setTitleDraft] = useState(title)

  // Seed the fields once per task, before the next task's autosave mounts.
  // Same-id refreshes must preserve local edits, including an empty friends picker.
  const [draft, setDraft] = useState(() => createDraft(todo))
  const [inviting, setInviting] = useState(false)
  const [inviteRun, setInviteRun] = useState(0)
  const { mounted: inviteMounted } = useExitPresence(inviting)
  if (draft.id !== todo.id) {
    setInviting(false)
    setInviteRun(0)
    setDraft(createDraft(todo))
    setDescription(todo.description ?? "")
    setTitle(todo.title)
    setTitleDraft(todo.title)
    setPriority(getPriorityString(todo.priority))
    setDueDate(todo.dueDate ? new Date(todo.dueDate).toISOString().split("T")[0] : "")
    setDueDateStart(todo.dueDateStart ? new Date(todo.dueDateStart).toISOString().split("T")[0] : "")
    setCategoryId(todo.categoryId ?? null)
    setVisMode((todo.isPublic || (todo.sharedWithUserIds?.length ?? 0) > 0) ? "friends" : "private")
    setSharedIds(todo.isPublic ? [] : (todo.sharedWithUserIds ?? []))
    setAllFriends(!!todo.isPublic)
    setAllFriendsIds(frozenCircleOf(todo))
  }

  // Escape belongs to the topmost dialog, including while its chunk is loading.
  useEffect(() => {
    if (inviting) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229) {
        if (openPopover) { setOpenPopover(null); return }
        if (editingTitle) { setEditingTitle(null); setTitleDraft(title); return }
        onClose?.()
      }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [onClose, openPopover, editingTitle, title, inviting])

  // Auto-height for the title textarea — sized BEFORE paint (useLayoutEffect) so entering edit mode
  // never shows a one-frame single-row textarea that then jumps to the full height. Focus after.
  useLayoutEffect(() => {
    if (!editingTitle && returnToTitle.current) {
      returnToTitle.current = false
      titleButtonRef.current?.focus({ preventScroll: true })
    }
    if (editingTitle && titleTextareaRef.current) {
      const el = titleTextareaRef.current
      el.style.height = "auto"
      // The field's 1px border sits outside scrollHeight; border-box height must carry it.
      el.style.height = el.scrollHeight + el.offsetHeight - el.clientHeight + "px"
    }
  }, [editingTitle])

  useEffect(() => {
    if (editingTitle && titleTextareaRef.current) {
      const el = titleTextareaRef.current
      // The modal trap must record the outside trigger before moving focus into the editor.
      if (variant === "page" || editingTitle === "inline") el.focus()
      // Place the caret at the END of the existing title (not the left edge, which is
      // where a bare focus() lands) so editing continues from where the text finishes.
      const end = el.value.length
      el.setSelectionRange(end, end)
    }
  }, [editingTitle, variant])

  const commitTitle = () => {
    const t = titleDraft.trim()
    if (t) setTitle(t)
    else setTitleDraft(title)
    setEditingTitle(null)
  }

  // ── Autosave ────────────────────────────────────────────────────────────────
  // No Save button: every committed field change is persisted automatically. The
  // owner channel persists the full task payload; a shared viewer persists only their
  // private category preference. Both are debounced and single-flight (see useAutosave).

  // Full owner payload. `descOverride` lets the branch persist a description edit
  // without disturbing the other fields (single source of truth = the task).
  const buildOwnerPayload = useCallback((descOverride?: string | null): UpdateTodoPayload => ({
    title: title.trim(),
    description: descOverride !== undefined ? descOverride : (description.trim() || null),
    priority: knownPriorityLevel(priority),
    dueDate: dueDate ? new Date(dueDate).toISOString() : null,
    dueDateStart: dueDateStart ? new Date(dueDateStart).toISOString() : null,
    // No end bound → no date at all: signal an explicit clear (a null dueDate alone reads as
    // "unchanged" server-side). When an end is present this is false and the interval is set.
    clearDueDate: !dueDate,
    // "No category" is sent as the empty GUID: on an update the server reads `null` as
    // "unchanged", so a cleared category used to come back on the next load.
    categoryId: categoryId || EMPTY_GUID,
    // All friends keeps its reach and its unlimited capacity, exactly as the create panel
    // writes it; a named share counts its people; private clears both.
    isPublic: visMode === "friends" && allFriends,
    sharedWithUserIds: visMode === "private" || allFriends ? [] : sharedIds,
    requiredWorkers: visMode === "private" || allFriends ? null : 1 + sharedIds.length,
    clearRequiredWorkers: visMode === "private" || allFriends,
  }), [title, description, priority, dueDate, dueDateStart, categoryId, visMode, sharedIds, allFriends])

  const ownerPayload = useMemo(() => buildOwnerPayload(), [buildOwnerPayload])

  const autosave = (
    <EditorAutosave
      key={todo.id}
      draft={draft}
      todo={todo}
      isOwner={isOwner}
      ownerPayload={ownerPayload}
      categoryId={categoryId}
      canManageViewerCategory={canManageViewerCategory}
      onSave={onSave}
      onSaveViewerPreference={onSaveViewerPreference}
    />
  )

  // Persist a description edit from the branch's "Author's Note" immediately to the
  // task (the single source of truth) — no modal close, other fields untouched.
  const handleSaveDescription = async (newDescription: string) => {
    const trimmed = newDescription.trim()
    // An empty note is sent as "" — the server reads `null` as "unchanged", so a note cleared
    // to nothing used to come back on the next load.
    const request = Symbol()
    noteRequest.current = request
    await draft.write(onSave, buildOwnerPayload(trimmed), true)
    if (draft.session.aborted || noteRequest.current !== request) return
    setDescription(trimmed)
    onDescriptionChange?.(trimmed)
  }



  const isPage = variant === "page"

  // ── Reusable nodes (shared by the modal and page layouts) ──

  // The editable title — same logic for both layouts; only the sizing/inset differs.
  const renderTitle = (fontSize: number, inset: number, vpad: number) => {
    const box: CSSProperties = {
      display: "block",
      width: `calc(100% + ${inset}px)`,
      marginLeft: -inset,
      minHeight: 44,
      padding: `${vpad}px ${inset}px`,
      boxSizing: "border-box",
      fontSize, fontWeight: 700, lineHeight: 1.22, letterSpacing: "-0.025em",
      color: "var(--pl-ink)", borderRadius: 10,
    }
    return editingTitle && isOwner ? (
      <textarea
        ref={titleTextareaRef}
        data-task-title=""
        aria-label="Task title"
        value={titleDraft}
        onChange={(e) => {
          setTitleDraft(e.target.value)
          e.target.style.height = "auto"
          e.target.style.height = e.target.scrollHeight + e.target.offsetHeight - e.target.clientHeight + "px"
        }}
        onKeyDown={(e) => {
          if (e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key !== "Escape" && (e.key !== "Enter" || e.shiftKey)) return
          e.preventDefault()
          // A normal Tab or pointer blur must leave focus at its new destination.
          returnToTitle.current = true
          if (e.key === "Enter") commitTitle()
          else { setEditingTitle(null); setTitleDraft(title) }
        }}
        onBlur={commitTitle}
        maxLength={TASK_TITLE_MAX}
        rows={1}
        // A boxed field while it is being edited: the hover tint it grew out of turns to
        // paper with an ink edge and a soft halo (globals.css "Field focus"), the same frame
        // every other field in the product draws — never the global outline rectangle.
        className="field-box border border-transparent bg-paper-sunken transition-[border-color,background-color,box-shadow] duration-base ease-emphasized"
        style={{ ...box, resize: "none", fontFamily: "inherit", overflow: "hidden" }}
      />
    ) : (
      <h1
        aria-label={isOwner ? title : undefined}
        style={isOwner ? { margin: 0 } : { ...box, wordBreak: "break-word", border: "1px solid transparent" }}
      >
        {isOwner ? (
          <button
            ref={titleButtonRef}
            type="button"
            aria-label="Edit task title"
            onClick={() => setEditingTitle("inline")}
            className="cursor-text border border-transparent text-left transition-colors duration-fast hover:bg-paper-sunken focus-visible:bg-paper-sunken active:bg-line"
            style={{ ...box, wordBreak: "break-word" }}
          >
            {title}
          </button>
        ) : title}
      </h1>
    )
  }

  // One fixed-width action keeps the header still. Touch exposes the exit icon at rest.
  const pillNode = effectiveInProgress && onLeave ? (
    <button
      type="button"
      aria-label="Leave"
      title="Leave this task"
      disabled={pendingWork !== null}
      onClick={event => {
        event.stopPropagation()
        void changeWork(false, onLeave).catch(() => undefined)
      }}
      className="group/work inline-flex min-h-11 items-center rounded-full disabled:cursor-wait disabled:opacity-60"
    >
      <span className="grid items-center justify-items-center rounded-full border border-accent/30 bg-accent-surface px-3 py-1.5 text-caption font-semibold text-accent transition-colors duration-fast group-hover/work:border-alert/30 group-hover/work:bg-alert-surface group-hover/work:text-alert group-focus-visible/work:bg-alert-surface group-focus-visible/work:text-alert">
        <span className="col-start-1 row-start-1 inline-flex items-center gap-1.5 transition-opacity duration-fast group-hover/work:opacity-0 group-focus-visible/work:opacity-0">
          <span aria-hidden className="size-1.5 rounded-full bg-current" />
          In progress
          <X aria-hidden size={13} className="[@media(hover:hover)_and_(pointer:fine)]:hidden" />
        </span>
        <span aria-hidden className="col-start-1 row-start-1 inline-flex items-center gap-1 opacity-0 transition-opacity duration-fast group-hover/work:opacity-100 group-focus-visible/work:opacity-100">
          <X size={13} /> Leave
        </span>
      </span>
    </button>
  ) : null

  const canInvite = isOwner && !isDemoSession() && validChatId(todo.userId) && validChatId(todo.id) &&
    !isCompleted && !todo.isCompleted && !todo.ownerCompleted &&
    !todo.hidden && !todo.parentTodoId && !todo.hasSharedAudience && !isFriendVisible && visMode === "private"

  const acceptShare = (friend: string) => {
    if (!draft.autosave || draft.session.aborted) return
    draft.acceptShare(friend)
    setSharedIds([friend])
    setAllFriends(false)
    changeVisMode("friends")
  }

  const grant = async (friend: string) => {
    if (!canInvite || !draft.autosave) throw new Error("Task unavailable")
    // Drain any edits queued before the dialog. Only the audience belongs in this PUT.
    await draft.autosave.flush()
    await draft.enqueue(async () => {
      // Flush also settles on failure. Never reveal a previous, unsaved version of the task.
      if (!draft.autosave || !draft.matches(ownerPayload)) throw new Error("Save changes before sharing")
      await onSave({
        isPublic: false, sharedWithUserIds: [friend], requiredWorkers: 2, clearRequiredWorkers: false,
        expectedIsPublic: false, expectedSharedWithUserIds: [],
      })
      acceptShare(friend)
    })
  }

  // The branch timeline (flex-fills its column).
  const branchNode = (
    <>
      {inviteMounted && inviteRun > 0 && isOwner && (
        <Suspense fallback={<p role="status" className="text-caption text-ink-muted">Loading invitation…</p>}>
          <InviteFriendDialog key={inviteRun} open={inviting} task={{ ...todo, title }} viewer={todo.userId} onClose={() => setInviting(false)}
            grant={grant} onGranted={acceptShare} />
        </Suspense>
      )}
      <BranchFeed
        onInvite={canInvite ? () => { setInviteRun(n => n + 1); setInviting(true) } : undefined}
        todoId={todo.id}
        isOwner={isOwner}
        refreshKey={commentsRefreshKey}
        onSaveDescription={isOwner ? handleSaveDescription : undefined}
        inProgress={effectiveInProgress}
        isCompleted={isCompleted}
        ownerCompleted={todo.ownerCompleted ?? false}
        openSubtaskCount={todo.openSubtaskCount}
        onOpenSubtaskCountChange={onOpenSubtaskCountChange}
        onStartWork={onStartWork ? () => changeWork(true, onStartWork) : undefined}
        onStopWork={onLeave ? () => changeWork(false, onLeave) : undefined}
        // The modal closes after complete/duplicate; the page stays (duplicate navigates itself).
        onCompleteTask={onCompleteTask ? async () => { await onCompleteTask(); onClose?.() } : undefined}
        onDuplicate={onDuplicate ? async () => { await onDuplicate(); onClose?.() } : undefined}
      />
    </>
  )

  // A missing catalog entry during restore does not mean the viewer cleared
  // their selection. Reuse only the saved label for that exact selection.
  const categoryKey = categoryId?.toLowerCase()
  const catalogCategory = categoryKey ? categories.find((c) => c.id.toLowerCase() === categoryKey) : undefined
  const savedCategory = categoryId && categoryStatus !== "ready" && todo.categoryName
    && todo.categoryId?.toLowerCase() === categoryKey
    ? { id: categoryId, name: todo.categoryName, color: todo.categoryColor, icon: todo.categoryIcon }
    : undefined
  const categoryPlaceholder = !categoryId ? "No category"
    : categoryStatus === "loading" ? "Loading category…" : "Category unavailable"

  const metaProps = {
    priority, onPriorityChange: setPriority,
    dueDate, dueDateStart,
    onDueRangeChange: (start: string | null, end: string | null) => {
      setDueDateStart(start ?? "")
      setDueDate(end ?? "")
    },
    categoryId: catalogCategory?.id ?? categoryId, onCategoryChange: setCategoryId,
    activeCat: catalogCategory ?? savedCategory, categoryPlaceholder,
    categories, categoryStatus, retryCategories, onCreateCategory, canEditCategory,
    authorCategoryName: todo.authorCategoryName,
    authorCategoryColor: todo.authorCategoryColor,
    authorCategoryIcon: todo.authorCategoryIcon,
    isOwner,
    visMode, onVisModeChange: changeVisMode,
    sharedIds, onSharedIdsChange: changeSharedIds,
    allFriends, allFriendsIds,
    friendList, openPopover, setOpenPopover,
  }

  // ── Page layout ── wide, two-column: a compact meta sidebar on the left, the branch on the
  // right, and a header row carrying the Task Branch label + the editable title + the pill.
  if (isPage) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-y-auto">
        {/* Header — mirrors the body's two columns so the editable title lines up with the BRANCH
            (right column), not its settings. The "Task Branch" back-link sits over the settings
            sidebar (left); the title + pill align with the branch content via the same lg:pl-6. */}
        <div className="flex shrink-0 flex-col gap-1 px-[var(--pl-editor-gutter)] pt-2 lg:flex-row lg:items-start lg:gap-0 lg:px-6 lg:pt-4">
          {/* Left — spans the settings sidebar (389px) + the 1px divider */}
          <div className="flex-shrink-0 lg:w-[390px]">
            <Link
              href="/tasks"
              className="group inline-flex min-h-11 items-center gap-2 rounded-sm pr-2 text-caption font-semibold uppercase tracking-wider text-ink-muted transition-colors duration-fast hover:text-ink focus-visible:text-ink"
            >
              <ArrowLeft size={15} strokeWidth={2.2} aria-hidden className="transition-transform duration-fast ease-emphasized motion-safe:group-hover:-translate-x-0.5" /> Task Branch
            </Link>
          </div>

          {/* Right — aligned with the branch content (same lg:pl-6 as the body's branch column) */}
          <div className="flex min-w-0 flex-col items-start gap-1 sm:flex-row sm:gap-3 lg:flex-1 lg:pl-6">
            <div className="w-full min-w-0 sm:flex-1">
              {renderTitle(20, 12, 6)}
            </div>
            {pillNode && <div style={{ marginTop: 6, flexShrink: 0 }}>{pillNode}</div>}
          </div>
        </div>

        {/* Body: meta sidebar | branch — stacks vertically on phones, two columns on lg+ so the
            fixed 389px sidebar never overflows a narrow screen. */}
        <div
          /* Side padding is `--pl-editor-gutter` on phones (26px of a 390px screen
             was 13% of it) and widens on lg. `.calendar-bleed` cancels exactly
             this value to run the month grid edge to edge, so the two must stay
             in step — hence the shared custom property rather than two numbers. */
          className="flex shrink-0 flex-col gap-5 px-[var(--pl-editor-gutter)] pb-4 pt-3 lg:min-h-[24rem] lg:flex-1 lg:flex-row lg:gap-0 lg:px-6 lg:pb-6"
        >
          <div className="branch-scroll w-full flex-shrink-0 lg:w-[389px] lg:overflow-y-auto lg:pr-6">
            <PageMetaPanel {...metaProps} />
          </div>
          <div className="h-px shrink-0 bg-line lg:h-auto lg:w-px" />
          <div className="flex min-w-0 flex-col max-lg:h-[clamp(420px,70dvh,760px)] lg:flex-1 lg:pl-6">
            {autosave}
            {branchNode}
          </div>
        </div>
      </div>
    )
  }

  // ── Modal layout ── single column: chrome bar, title, horizontal meta strip, branch.
  return (
    <div className="branch-scroll flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain">
      {/* ── (1) Top chrome bar ── (tighter side padding on phones for more content width) */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-1 px-4 pt-2 sm:gap-x-2 sm:px-6 sm:pt-3">
        <span className="mr-auto text-caption font-semibold uppercase tracking-wider text-ink-muted">
          Task Branch
        </span>

        <button
          type="button"
          onClick={() => window.open(`/branch/${todo.id}`, "_blank", "noopener,noreferrer")}
          title="Open this branch on its own page"
          className="group inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-caption font-bold text-ink-muted transition-colors duration-fast hover:bg-paper-sunken hover:text-ink focus-visible:bg-paper-sunken active:bg-line"
        >
          <ExternalLink size={14} aria-hidden className="transition-transform duration-fast ease-emphasized motion-safe:group-hover:-translate-y-0.5 motion-safe:group-hover:translate-x-0.5" />
          Open page
        </button>
        {pillNode && <div className="max-sm:order-last max-sm:basis-full">{pillNode}</div>}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close task"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-md bg-paper-sunken text-ink-muted transition-colors duration-fast hover:bg-line hover:text-ink active:bg-line-strong"
        >
          <X size={16} aria-hidden />
        </button>
      </div>

      {/* ── (2) Title heading ── */}
      <div className="shrink-0 px-4 pb-2 pt-1 sm:px-6 sm:py-3">
        {renderTitle(22, 12, 8)}
      </div>

      {/*
        ── (3) Who is in here ──
        Presence only. The audience lives on the visibility token in the strip
        below, which is the control that changes it; a second static copy up here
        said "Shared 0" beside a token reading "public · 0" — two marks for one
        fact, disagreeing with each other on screen at the same time.
      */}
      {presentMembers.length > 0 && (
        <div className="px-4 pb-3 sm:px-6">
          <PresenceRow members={presentMembers} required={todo.requiredWorkers} size="sm" />
        </div>
      )}

      {/* ── (4) Inline token meta strip ── */}
      <div className="shrink-0 px-4 pb-3 sm:px-6">
        <InlineTokenStrip {...metaProps} />
      </div>

      {/* Divider */}
      <div className="mx-4 h-px shrink-0 bg-line sm:mx-6" />

      {/* ── (4) Branch panel ── (flex-fills the container; scrolls internally) */}
      <div className="flex min-h-[20rem] flex-1 flex-col px-4 pb-4 pt-3 sm:px-6 sm:pb-5 sm:pt-4">
        {autosave}
        {branchNode}
      </div>
    </div>
  )
}

/**
 * The dialog's own geometry, named so `@/lib/shared-origin` can predict where the
 * surface will land without measuring it after mount. Measuring first would mean
 * one frame painted at the wrong place before the transition starts.
 */
export const EDITOR_DIALOG_GEOMETRY = {
  maxWidth: 660,
  maxHeight: 880,
  /** The wrapper's `p-4`. */
  gutter: 16,
  heightRatio: 0.9,
} as const

// Attaching the focus trap updates the wrapper before paint. Reuse the unchanged editor tree.
const ModalEditor = memo(TodoEditor)

/**
 * In-place dialog wrapper around {@link TodoEditor} — backdrop, centred card, and close-on-backdrop.
 * The standalone `/branch/{id}` page renders {@link TodoEditor} directly with `variant="page"`.
 *
 * The surface grows out of the card that was pressed — see `@/lib/shared-origin` for
 * why that matters and why it is not a framer-motion `layoutId`. When no origin was
 * recorded (the command palette, a notification, a deep link) it falls back to the
 * plain centred entrance, which is the honest thing to show: nothing on screen was
 * the source.
 */
export function EditTodoModal(props: EditTodoModalProps) {
  // The wrapper is mounted only while the modal is shown, so the trap is always active here.
  const dialogRef = useFocusTrap<HTMLDivElement>(true, undefined, "[data-task-title]")
  useScrollLock(true)
  const reduce = useReducedMotion() ?? false

  /*
   * Resolved once, in a state initialiser, for two reasons. The slot is consumed on
   * read, so a re-render must not find it empty and fall back mid-animation; and the
   * viewport is read here rather than during render of a Server Component tree —
   * this wrapper is client-only and mounted from an event, so `window` is present.
   */
  const [entrance] = useState(() => {
    if (reduce || typeof window === "undefined") return null
    const origin = takeOrigin()
    if (!origin) return null
    const target = editorDialogRect(window.innerWidth, window.innerHeight, EDITOR_DIALOG_GEOMETRY)
    return originTransform(origin, target)
  })

  /*
   * The surface moves on the compositor. framer-motion runs `x`, `y` and `scale` on the main
   * thread — the thread that is mounting the editor and its branch at that very moment — and
   * the open stuttered: frames of 83–100ms at the 95th percentile on a desktop (measured,
   * 2026-10-12). Written as one `transform`, the movement is handed to the browser as a Web
   * Animation with a short, non-overshooting tween while the editor mounts. The final
   * pose needs no measurement. Reduced motion keeps the fade alone.
   */
  const away = reduce
    ? { opacity: 0 }
    : entrance
      ? { opacity: 0, transform: `translate(${entrance.x}px, ${entrance.y}px) scale(${entrance.scale})` }
      : { opacity: 0, transform: "translate(0px, 20px) scale(0.95)" }
  const shown = reduce ? { opacity: 1 } : { opacity: 1, transform: "translate(0px, 0px) scale(1)" }

  return (
    <ModalPortal>
      <div
        role="presentation"
        className="fixed inset-0 z-modal flex items-center justify-center p-4"
        onClick={props.onClose}
      >
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={TWEEN_FAST}
          // The same scrim as every other dialog (`Overlay`).
          className="absolute inset-0 bg-ink/45"
        />

        {/* Modal card — fixed size; the branch in the middle flex-fills and scrolls internally. */}
        <motion.div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={props.todo?.title ? `Task: ${props.todo.title}` : "Task details"}
          tabIndex={-1}
          initial={away}
          animate={shown}
          /*
           * It leaves the way it came, so closing returns the reader's eye to the row
           * they opened. Faster than the entrance on purpose: an exit that takes as
           * long as an entrance reads as the app being slow to let go. On the symmetric
           * curve, not an ease-in: the eye follows this travel back to the card, and an
           * accelerating exit would end in a snap.
           */
          exit={{ ...away, transition: { duration: entrance ? DURATION_UI : DURATION_FAST, ease: EASE_STANDARD } }}
          transition={{ ...TWEEN_UI, opacity: TWEEN_FAST }}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "relative",
            // Responsive width: fills the padded viewport on phones (the parent's
            // p-4 reserves 16px gutters), capped at 660px on larger screens. A hard
            // 660px width overflowed the screen on mobile and cut off the card.
            width: "100%",
            maxWidth: 660,
            height: "90vh",
            maxHeight: 880,
            overflow: "hidden",
            borderRadius: 28,
            background: "var(--pl-paper)",
            boxShadow: "var(--pl-shadow-xl)",
            /* Local stacking, not a global tier: the card and its backdrop are
               siblings inside one z-modal container, so 1 is the whole claim being
               made. The previous value was a hand-computed 1301, which only stayed
               correct while nobody moved `modal` on the layer scale. */
            zIndex: 1,
          }}
        >
          <ModalEditor variant="modal" {...props} />
        </motion.div>
      </div>
    </ModalPortal>
  )
}
