"use client"

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence, useReducedMotion } from "framer-motion"
import { ArrowRight, Folder, Inbox, ListTodo, Plus, RotateCw, Trash2, X } from "lucide-react"
import { motion } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { Overlay } from "@/components/ui/overlay"
import { AutosaveIndicator } from "@/components/ui/autosave-indicator"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { ColourField, DEFAULT_CATEGORY_COLOR, IconField, SwapIcon, isHexColor } from "@/components/categories/category-look"
import { RowContent } from "@/components/command-palette/rows"
import { byUrgency, toPaletteTask, type PaletteTask } from "@/components/command-palette/search"
import type { PaletteItem } from "@/components/command-palette/sections"
import { SkeletonRows } from "@/components/command-palette/skeleton-rows"
import { useAutosave } from "@/hooks/use-autosave"
import { useFriends } from "@/hooks/use-friends"
import { readTaskPage } from "@/lib/task-pages"
import { createAudienceRefresh, mayChangeAudience, mergeTaskPages, pendingHides } from "@/lib/task-list-visibility"
import { realtime } from "@/lib/realtime/client"
import { DURATION_FAST, DURATION_UI, EASE_OUT_EXPO, SPRING_STANDARD } from "@/lib/animations"
import { ICON_MAP } from "@/lib/icon-map"
import { isTextEntry } from "@/lib/text-entry"
import { useAuthStore } from "@/store/auth"
import type { Category } from "@/types/category"
import { isTodoOwner, type Todo } from "@/types/todo"
import { writeFilter } from "@/utils/category-filter"
import { cn } from "@/lib/utils"

/**
 * The two category dialogs on /categories — one for a new category, one for an existing one —
 * drawn as one sheet so they read as a pair, with their purpose said by every part of it.
 *
 * - **The hero takes the category's colour.** A wash of it behind the title, the icon in a
 *   tile of it, and the icon again as a large watermark, all changing on the slow curve as the
 *   colour or the icon is picked — the sheet is a preview of the category before it is one.
 * - **Name first, in the hero.** Naked fields behind the create panel's left rule
 *   (`.field-rule`): the title at title size, the description under it. Nothing is focused
 *   on opening; in the new-category sheet the first key typed goes to the name.
 * - **Look below.** Twelve swatches and a custom colour that folds the full wheel out, and
 *   the icon grid; each selection is one surface that springs to the new choice.
 * - **What sets them apart.** New: a "New category" eyebrow with a plus, a dashed icon tile,
 *   a live preview of the card it will become, and one explicit **Create category** (Enter
 *   in the name does it too). Existing: the category's open tasks, newest first, each opening
 *   its branch; edits save as they are made, with **Show in Tasks** and **Delete** at the foot.
 *
 * The sheet grows out of what opened it — the card, or the New category button — on the
 * task editor's spring (`Overlay animateFromOrigin`); `C` opens it from the centre.
 */

export type CategoryFormData = {
  name: string
  description: string
  /** A `#rrggbb` colour, or null for a category that has none (it then shows the accent). */
  color: string | null
  icon: string | null
}

export interface CategoryDialogProps {
  mode: "create" | "edit"
  open: boolean
  onClose: () => void
  /** Create: the one explicit save. Edit: every autosaved change; reject to show the failure. */
  onSave: (data: CategoryFormData) => Promise<void>
  /** Edit: the category being viewed. */
  category?: Category | null
  /** Edit: opens the page's delete confirmation for this category. */
  onDelete?: () => void
  /** Edit: the open-task count the list just read, so the card behind can match it. */
  onOpenCount?: (categoryId: string, openCount: number) => void
}

const NAME_MAX = 50
const DESCRIPTION_MAX = 500
const DEFAULT_COLOR = DEFAULT_CATEGORY_COLOR
const PRINTABLE_KEY = /^\S$/u

export function CategoryDialog({ mode, open, onClose, onSave, category: given, onDelete, onOpenCount }: CategoryDialogProps) {
  const creating = mode === "create"
  // The page lets go of the category as the sheet starts to close; the sheet keeps showing it
  // until it has folded away, rather than emptying mid-exit.
  const kept = useRef<Category | null>(null)
  if (given) kept.current = given
  const category = given ?? kept.current
  const reduce = useReducedMotion() ?? false
  const headingId = useId()
  const nameRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState("")
  const [nameEdited, setNameEdited] = useState(false)
  const [description, setDescription] = useState("")
  const [color, setColor] = useState<string | null>(DEFAULT_COLOR)
  const [icon, setIcon] = useState<string | null>(null)
  const [creatingNow, setCreatingNow] = useState(false)
  const submission = useRef<object | null>(null)
  /** Counts openings: the pickers remount with each one, so the colour wheel always starts folded. */
  const [opening, setOpening] = useState(0)
  const [error, setError] = useState("")

  const formData: CategoryFormData = useMemo(
    () => ({ name: name.trim(), description: description.trim(), color, icon }),
    [name, description, color, icon],
  )

  const { status: saveStatus, flush, reset } = useAutosave<CategoryFormData>({
    value: formData,
    enabled: !creating && open,
    onSave,
    // A category's only required field: an empty name is never saved.
    validate: (data) => data.name.length > 0,
  })

  /*
   * Seed the form on the opening edge only. The page re-renders while the sheet is open (the
   * edit sheet's autosave updates the grid behind it), and re-seeding on those renders would
   * throw away what is being typed. Switching ids also starts a fresh editor.
   */
  const previous = useRef<string | null>(null)
  // The grid updates only after confirmation. A fast reopen must use the closing
  // draft, not the old card, or the next colour change could undo a rename.
  const closingDrafts = useRef(new Map<string, CategoryFormData>())
  const seededEditor = useRef<string | null>(null)
  const editor = open ? (creating ? "create" : `edit:${category?.id}`) : null
  useLayoutEffect(() => {
    if (editor !== previous.current) {
      submission.current = null
      setCreatingNow(false)
    }
    if (editor && editor !== previous.current) {
      const pending = !creating && category ? closingDrafts.current.get(category.id) : undefined
      const next = pending ?? {
        name: creating ? "" : category?.name ?? "",
        description: creating ? "" : category?.description ?? "",
        color: creating ? DEFAULT_COLOR : isHexColor(category?.color) ? category.color : null,
        icon: creating ? null : category?.icon ?? null,
      }
      setName(next.name)
      setNameEdited(false)
      setDescription(next.description)
      setColor(next.color)
      setIcon(next.icon)
      setError("")
      setOpening((n) => n + 1)
      // Reopening the same outstanding write must not mark it as already saved.
      if (!pending || seededEditor.current !== editor) {
        reset({ ...next, name: next.name.trim(), description: next.description.trim() })
      }
      seededEditor.current = editor
    }
    previous.current = editor
  }, [editor, creating, category, reset])

  useLayoutEffect(() => () => { submission.current = null }, [])

  /** Flush the last edit before closing: closing inside the debounce must not lose it. */
  const close = useCallback(() => {
    submission.current = null
    if (!creating && category) {
      const { id } = category
      if (formData.name) closingDrafts.current.set(id, formData)
      void flush().finally(() => {
        if (closingDrafts.current.get(id) === formData) closingDrafts.current.delete(id)
      })
    }
    onClose()
  }, [creating, category, formData, flush, onClose])

  const create = useCallback(async () => {
    if (submission.current) return
    if (!formData.name) {
      setError("Give the category a name first.")
      nameRef.current?.focus()
      return
    }
    const request = {}
    submission.current = request
    setCreatingNow(true)
    setError("")
    try {
      await onSave(formData)
      if (submission.current === request) onClose()
    } catch {
      if (submission.current === request) setError("Couldn't create the category. Try again.")
    } finally {
      if (submission.current === request) {
        submission.current = null
        setCreatingNow(false)
      }
    }
  }, [formData, onClose, onSave])

  /*
   * Type-to-focus, as in the New task panel: while the new-category sheet is open and nothing
   * that takes text has focus, the first printable key moves focus into the name and the
   * browser types that very character there. Not in the edit sheet — there the name already
   * holds text, and a stray key would land at its end.
   */
  useEffect(() => {
    if (!open || !creating) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (submission.current || event.defaultPrevented || event.isComposing || !PRINTABLE_KEY.test(event.key)) return
      if ((event.ctrlKey || event.metaKey || event.altKey) && !event.getModifierState("AltGraph")) return
      if (isTextEntry(document.activeElement)) return
      nameRef.current?.focus({ preventScroll: true })
      event.stopPropagation()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [open, creating])

  const accent = color ?? "var(--pl-accent)"
  const tint = (percent: number) => `color-mix(in srgb, ${accent} ${percent}%, var(--pl-paper))`
  const Icon = (icon && ICON_MAP[icon]) || Folder
  // Don't announce an empty field while the opening layout effect seeds the draft.
  const hint = !creating && nameEdited && !formData.name ? "Enter a name to save your changes." : ""

  return (
    <Overlay
      open={open}
      onClose={close}
      hideHeader
      labelledBy={headingId}
      className="max-h-[90dvh] max-w-[54rem] scroll-pb-28 sm:scroll-pb-24"
      animateFromOrigin
    >
      {/* ── The category header ─────────────────────────────── */}
      <div
        className="relative isolate overflow-hidden border-b border-line bg-paper-sunken px-4 py-4 sm:px-8 sm:pb-6 sm:pt-5"
      >
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-10 -right-8 -z-10 opacity-[0.07]">
          <SwapIcon icon={Icon} id={icon ?? "Folder"} reduce={reduce} className="h-48 w-48" strokeWidth={1} style={{ color: accent }} />
        </div>

        <div className="flex items-center justify-between gap-4">
          {creating ? (
            <p className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-ink/25 bg-paper/70 px-2.5 py-1 text-caption font-semibold text-ink">
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New category
            </p>
          ) : (
            <p className="inline-flex items-center gap-1.5 rounded-full bg-paper/70 px-2.5 py-1 text-caption font-semibold text-ink-muted">
              <Folder className="h-3.5 w-3.5" aria-hidden="true" />
              Category
            </p>
          )}
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="group/close -mr-2 grid h-11 w-11 flex-shrink-0 place-items-center rounded-full text-ink-muted transition-colors duration-fast hover:bg-ink/5 hover:text-ink active:bg-ink/10"
          >
            <X className="h-5 w-5 transition-transform duration-fast ease-emphasized motion-safe:group-active/close:scale-90" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 flex items-start gap-3 sm:mt-4 sm:gap-5">
          <span
            aria-hidden="true"
            className={cn(
              "grid h-11 w-11 flex-shrink-0 place-items-center rounded-lg transition-[background-color,border-color] duration-slow ease-emphasized sm:h-16 sm:w-16",
              creating ? "border-2 border-dashed" : "border border-transparent shadow-sm",
            )}
            style={{
              backgroundColor: creating ? tint(14) : tint(20),
              borderColor: creating ? `color-mix(in srgb, ${accent} 45%, transparent)` : undefined,
            }}
          >
            <SwapIcon icon={Icon} id={icon ?? "Folder"} reduce={reduce} className="h-7 w-7" style={{ color: accent }} />
          </span>

          <div className="field-rule min-w-0 flex-1 pl-3 sm:pl-5">
            <h2 id={headingId} className="sr-only">
              {creating ? "New category" : `Category ${category?.name ?? ""}`}
            </h2>
            <label htmlFor={`${headingId}-name`} className="sr-only">
              Name
            </label>
            <input
              ref={nameRef}
              id={`${headingId}-name`}
              value={name}
              readOnly={creatingNow}
              maxLength={NAME_MAX}
              autoComplete="off"
              placeholder="Category name"
              onChange={(event) => {
                setNameEdited(true)
                setName(event.target.value)
                if (error) setError("")
              }}
              onKeyDown={(event) => {
                if (creating && event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void create()
                }
              }}
              aria-invalid={error || hint ? true : undefined}
              aria-describedby={error || hint ? `${headingId}-message` : undefined}
              className="field-naked block min-h-11 w-full border-none bg-transparent p-0 text-title font-bold tracking-tight text-ink placeholder:text-ink-subtle max-[359px]:text-title-sm sm:text-display-sm sm:leading-tight"
            />
            <label htmlFor={`${headingId}-description`} className="sr-only">
              Description
            </label>
            <span className="sr-only" id={`${headingId}-optional`}>Optional</span>
            <input
              id={`${headingId}-description`}
              value={description}
              readOnly={creatingNow}
              maxLength={DESCRIPTION_MAX}
              autoComplete="off"
              placeholder="Description"
              aria-describedby={`${headingId}-optional`}
              onChange={(event) => setDescription(event.target.value)}
              className="field-naked block min-h-11 w-full border-none bg-transparent p-0 text-body text-ink-muted placeholder:text-ink-subtle"
            />
          </div>
        </div>

        <div className="mt-2 min-h-6 pl-14 sm:pl-[5.25rem]">
          <AnimatePresence key={opening} initial={false} mode="wait">
            {error || hint ? (
              <motion.p
                key={error || hint}
                id={`${headingId}-message`}
                role="alert"
                initial={{ opacity: 0, y: reduce ? 0 : 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: reduce ? 0 : DURATION_FAST } }}
                transition={{ duration: reduce ? 0 : DURATION_UI, ease: EASE_OUT_EXPO }}
                className="text-body-sm font-semibold text-alert"
              >
                {error || hint}
              </motion.p>
            ) : (
              <motion.p key="tip" initial={false} className="text-caption text-ink-muted">
                {creating
                  ? "Pick a colour and an icon — the preview follows along."
                  : "Click the name or the description to change them."}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* ── Look, and what the category holds ──────────────────────────────── */}
      <div className="grid grid-cols-1 gap-6 px-4 py-5 sm:gap-8 sm:px-8 sm:py-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-10">
        {/* The custom colour canvas handles pointer events outside native form controls. */}
        <fieldset disabled={creatingNow} inert={creatingNow}
          className="min-w-0 space-y-6 motion-safe:transition-opacity duration-fast disabled:opacity-60 sm:space-y-7">
          <ColourField key={opening} value={color} onChange={hex => { if (!submission.current) setColor(hex) }} reduce={reduce} />
          <IconField value={icon} onChange={setIcon} accent={accent} reduce={reduce} />
        </fieldset>

        {/* What the existing category holds comes first on a phone, above the pickers. */}
        <div className={cn("min-w-0", !creating && "order-first lg:order-none")}>
          {creating ? (
            <CardPreview name={formData.name} description={formData.description} accent={accent} Icon={Icon} />
          ) : category ? (
            <CategoryTasks
              key={category.id}
              category={category}
              look={{ color, icon }}
              open={open}
              onClose={close}
              onOpenCount={onOpenCount}
              reduce={reduce}
            />
          ) : null}
        </div>
      </div>

      {/* ── The foot ───────────────────────────────────────────────────────── */}
      {/* Pinned to the bottom of the sheet while it scrolls: the actions never go below the fold. */}
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line bg-paper/95 px-4 py-3 backdrop-blur-sm sm:px-8 sm:py-4">
        {creating ? (
          <>
            <p role="status" className="sr-only text-caption text-ink-muted sm:not-sr-only sm:flex sm:min-h-6 sm:items-center sm:gap-2">
              {creatingNow ? "Creating category…" : <><Kbd>Enter</Kbd> in the name creates it</>}
            </p>
            <div className="hidden flex-1 sm:block" />
            <Button size="lg" className="w-full sm:w-auto" onClick={() => void create()} loading={creatingNow} disabled={!formData.name}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create category
            </Button>
          </>
        ) : (
          <>
            {onDelete && (
              <Button variant="ghost" size="sm" onClick={onDelete} className="-ml-2 h-11 text-ink-muted hover:bg-alert-surface hover:text-alert">
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Delete
              </Button>
            )}
            <div className="flex-1" />
            <AutosaveIndicator className="order-first w-full justify-center sm:order-none sm:w-auto" status={saveStatus} idleLabel={hint ? "Not saved" : undefined} />
            <Button variant="outline" onClick={close}>
              Done
            </Button>
          </>
        )}
      </div>
    </Overlay>
  )
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-sm border border-line bg-paper-sunken px-1.5 font-sans text-caption font-semibold text-ink-muted">
      {children}
    </kbd>
  )
}

/* ───────────────────────────── New: the card it becomes ──────────────────── */

function CardPreview({
  name,
  description,
  accent,
  Icon,
}: {
  name: string
  description: string
  accent: string
  Icon: typeof Folder
}) {
  return (
    <div>
      <p className={FIELD_LABEL_CLASS}>On your categories page</p>
      {/* The category card's own surface and layout, drawn still: a picture, not a control. */}
      <div
        aria-hidden="true"
        className="relative mt-3 overflow-hidden rounded-lg border border-line bg-paper shadow-sm transition-shadow duration-slow"
      >
        <div className="pointer-events-none absolute -bottom-6 -right-6 opacity-10">
          <Icon className="h-28 w-28 text-ink" strokeWidth={1} />
        </div>
        <div className="relative flex items-start gap-3 px-4 py-5 sm:gap-4 sm:px-5">
          <span
            className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md transition-[background-color] duration-slow"
            style={{ backgroundColor: `color-mix(in srgb, ${accent} 12%, transparent)` }}
          >
            <Icon className="h-5 w-5 transition-colors duration-slow" style={{ color: accent }} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className={cn("block truncate text-body font-semibold tracking-tight", name ? "text-ink" : "text-ink-subtle")}>
              {name || "Name your category"}
            </span>
            {description && <span className="mt-0.5 line-clamp-1 text-body-sm text-ink-muted">{description}</span>}
            <span className="mt-3 flex">
              <span className="inline-flex h-6 items-center gap-1 rounded-sm border border-line bg-paper-sunken px-2 text-caption font-semibold text-ink-muted">
                <ListTodo className="h-3 w-3" />
                No tasks
              </span>
            </span>
          </span>
        </div>
      </div>
      <p className="mt-4 text-caption text-ink-muted">
        Tasks join a category from the task editor or the New task panel, and its card counts the open ones.
      </p>
    </div>
  )
}

/* ─────────────────────────── Existing: what it holds ─────────────────────── */

/** The palette's own reads for a scope: every open task, and the latest finished ones. */
const OPEN_LIMIT = 50
const DONE_LIMIT = 30

type TasksState =
  | { phase: "loading" }
  | { phase: "error" }
  | { phase: "ready"; open: Todo[]; done: Todo[]; openTotal: number; doneTotal: number; visibleOnly: boolean; failed: "open" | "done" | null }

const byCompletion = (a: PaletteTask, b: PaletteTask) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "")

const personName = (friend: { firstName?: string | null; lastName?: string | null; email?: string | null }) =>
  [friend.firstName, friend.lastName].filter(Boolean).join(" ").trim() || friend.email || ""

/**
 * The category's tasks, drawn exactly as the search draws a category's scope (Ctrl K, Tab on a
 * category): "Open" by deadline, then "Done" newest first, in the palette's own rows —
 * `RowContent` with its category squircle, title, second line, deadline chip and the
 * one-drop highlight that glides between rows. The reads
 * are the palette's too (`revealHidden=true`): a hidden task arrives whole and is blurred by
 * the palette's veil until it is reached for — pointed at, or moved to with Tab or the arrows.
 */
function CategoryTasks({
  category,
  look,
  open,
  onClose,
  onOpenCount,
  reduce,
}: {
  category: Category
  /** The colour and icon as they stand in the sheet now, so the rows follow every pick live. */
  look: { color: string | null; icon: string | null }
  open: boolean
  onClose: () => void
  onOpenCount?: (categoryId: string, openCount: number) => void
  reduce: boolean
}) {
  const router = useRouter()
  const viewerId = useAuthStore((s) => s.user?.userId) ?? null
  const friends = useFriends(open)
  const listId = useId()
  const [state, setState] = useState<TasksState>({ phase: "loading" })
  const [attempt, setAttempt] = useState(0)
  const [active, setActive] = useState<string | null>(null)
  const [reached, setReached] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [audienceRefresh] = useState(createAudienceRefresh)
  const reportCount = useRef(onOpenCount)
  reportCount.current = onOpenCount

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    // Both pages are published together. An event can arrive before we know
    // whether the changed task belongs to this category.
    const changes = new Map<string, "deleted" | "updated">()
    let rows: Todo[] | undefined
    const affected = (task: Todo) => {
      const change = changes.get(task.id.toLowerCase())
      return change === "deleted" || (change === "updated" && !isTodoOwner(task, viewerId))
    }
    const reload = () => setAttempt(n => n + 1)
    const retire = () => {
      controller.abort()
      if (listRef.current?.contains(document.activeElement)) headingRef.current?.focus({ preventScroll: true })
      setState({ phase: "loading" })
    }
    const offFeed = realtime.on("TaskFeedChanged", ({ action, taskId }) => {
      if (controller.signal.aborted || typeof taskId !== "string" || !taskId) return
      if (action !== "task.deleted" && !mayChangeAudience(action)) return
      const id = taskId.toLowerCase()
      if (changes.get(id) !== "deleted") changes.set(id, action === "task.deleted" ? "deleted" : "updated")
      if (!rows) return
      if (rows.some(affected)) {
        retire()
        audienceRefresh.schedule(reload)
      }
      changes.clear()
    })
    const offResync = realtime.onResync(() => {
      audienceRefresh.cancel()
      retire()
      reload()
    })
    setState({ phase: "loading" })
    setActive(null)
    setReached(null)
    const hiding = pendingHides()
    const read = (isCompleted: boolean, pageSize: number) =>
      readTaskPage({
        params: { categoryId: category.id, pageNumber: 1, pageSize, isCompleted, revealHidden: true },
        signal: controller.signal,
      })
    Promise.all([
      read(false, OPEN_LIMIT).catch(() => null),
      read(true, DONE_LIMIT).catch(() => null),
    ])
      .then(([openRes, doneRes]) => {
        if (controller.signal.aborted) return
        rows = []
        if (!openRes && !doneRes) {
          setState({ phase: "error" })
          return
        }
        const openPage = openRes?.data.items ?? []
        const donePage = doneRes?.data.items ?? []
        const { open: openItems, done: doneItems } = mergeTaskPages(openPage, donePage, hiding)
        rows = [...openItems, ...doneItems]
        if (changes.size && rows.some(affected)) {
          retire()
          audienceRefresh.schedule(reload)
          return
        }
        changes.clear()
        const openTotal = typeof openRes?.data.totalCount === "number" ? openRes.data.totalCount : openItems.length
        const reportedDone = typeof doneRes?.data.totalCount === "number" ? doneRes.data.totalCount : donePage.length
        const overlap = donePage.length !== doneItems.length
        // Unseen pages can overlap too. Only the displayed counts are known in that case.
        const visibleOnly = overlap && (openTotal > openItems.length || reportedDone > donePage.length)
        const doneTotal = overlap ? doneItems.length : reportedDone
        const failed = !openRes ? "open" : !doneRes ? "done" : null
        setState({ phase: "ready", open: openItems, done: doneItems, openTotal, doneTotal, visibleOnly, failed })
        if (openRes) reportCount.current?.(category.id, openTotal)
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ phase: "error" })
      })
    return () => {
      offFeed()
      offResync()
      audienceRefresh.cancel()
      controller.abort()
    }
  }, [category.id, open, attempt, viewerId, audienceRefresh])

  /** Display names by user id: friends, plus the API's own author names — the palette's map. */
  const names = useMemo(() => {
    const map = new Map<string, string>()
    for (const friend of friends) {
      const name = personName(friend)
      if (name) map.set(friend.id, name)
    }
    if (state.phase === "ready") {
      for (const todo of [...state.open, ...state.done]) {
        if (todo.authorName && !map.has(todo.userId)) map.set(todo.userId, todo.authorName)
      }
    }
    return map
  }, [friends, state])

  const sections = useMemo(() => {
    if (state.phase !== "ready") return []
    // Every row is in this category, so every squircle shows the category as the sheet shows it
    // — the colour and icon being picked, not the ones the list was read with.
    const fill = (todo: Todo) =>
      toPaletteTask(
        {
          ...todo,
          categoryName: category.name,
          categoryColor: look.color ?? "var(--pl-accent)",
          categoryIcon: look.icon ?? "Folder",
        },
        viewerId,
        names,
      )
    const openTasks = state.open.map(fill).filter((t) => !t.completed).sort(byUrgency)
    const doneTasks = state.done.map(fill).sort(byCompletion)
    return [
      ...(openTasks.length ? [{ id: "open", title: "Open", tasks: openTasks }] : []),
      ...(doneTasks.length ? [{ id: "done", title: "Done", tasks: doneTasks }] : []),
    ]
  }, [state, category.name, look.color, look.icon, viewerId, names])

  // One clock per read, so every deadline chip in the list says the same "today".
  const readAt = state.phase === "ready" ? state : null
  const now = useMemo(() => (readAt ? new Date() : new Date(0)), [readAt])

  const point = useCallback((key: string) => {
    setActive(key)
    setReached(key)
  }, [])

  const openTask = useCallback(
    (taskId: string) => {
      onClose()
      router.push(`/branch/${taskId}`)
    },
    [onClose, router],
  )

  /** Up and down move between rows, as they do in the search. */
  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])
    if (rows.length === 0) return
    event.preventDefault()
    const at = rows.indexOf(document.activeElement as HTMLElement)
    const next = event.key === "ArrowDown" ? Math.min(rows.length - 1, at + 1) : Math.max(0, at - 1)
    rows[at === -1 ? 0 : next]?.focus()
  }

  const showInTasks = () => {
    writeFilter(viewerId, [category.id])
    onClose()
    router.push("/tasks")
  }

  return (
    <section aria-labelledby={`${listId}-title`} className="flex h-full flex-col">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 ref={headingRef} tabIndex={-1} id={`${listId}-title`} className={FIELD_LABEL_CLASS}>
          Tasks
        </h3>
        {state.phase === "ready" && (
          <p className="text-caption font-semibold tabular-nums text-ink-muted">
            {state.visibleOnly ? `Showing ${state.open.length} open`
              : state.failed === "open" ? `${state.doneTotal} done` : `${state.openTotal} open`}
            {!state.failed && state.doneTotal > 0 ? ` · ${state.doneTotal} done` : ""}
          </p>
        )}
      </div>

      {state.phase === "ready" && state.failed && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-paper-sunken p-3">
          <p role="status" className="text-body-sm text-ink-muted">
            Couldn’t load {state.failed === "done" ? "completed" : "open"} tasks.
          </p>
          <Button variant="outline" size="sm" className="h-11" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        </div>
      )}
      <div aria-busy={state.phase === "loading"} className="mt-3 flex min-h-[15rem] flex-1 flex-col overflow-hidden rounded-xl border border-line bg-paper shadow-sm">
        {state.phase === "loading" ? (
          <SkeletonRows />
        ) : state.phase === "error" ? (
          <ListNote icon={RotateCw} title="Couldn’t load the tasks." hint="The category is fine; only its list did not arrive.">
            <Button variant="outline" size="sm" className="mt-3 h-11" onClick={() => setAttempt((n) => n + 1)}>
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Try again
            </Button>
          </ListNote>
        ) : sections.length === 0 && state.failed ? (
          <ListNote icon={Inbox} title={state.failed === "done" ? "No open tasks" : "No completed tasks"} hint="Try again to check the rest." />
        ) : sections.length === 0 ? (
          <ListNote
            icon={Inbox}
            title="Nothing in this category yet"
            hint="Put a task in it from the task's editor or the New task panel, and it shows up here."
          />
        ) : (
          // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- keys bubble up from the focusable rows inside, which the arrows move between; the list itself never takes focus
          <div
            ref={listRef}
            role="list"
            aria-label={`Tasks in ${category.name}`}
            onKeyDown={onListKeyDown}
            onPointerLeave={() => setActive(null)}
            className="max-h-[19rem] flex-1 scroll-pt-10 overflow-y-auto overscroll-contain px-1.5 pb-1.5"
          >
            {sections.map((section) => (
              <div key={section.id} role="presentation">
                <div
                  aria-hidden="true"
                  className={cn(FIELD_LABEL_CLASS, "sticky top-0 z-[1] flex items-center justify-between bg-paper px-3 pb-1.5 pt-3 text-ink-subtle")}
                >
                  <span>{section.title}</span>
                  {section.id === "done" && state.phase === "ready" && state.doneTotal > section.tasks.length ? (
                    <span className="normal-case tracking-normal text-ink-muted">Latest {section.tasks.length}</span>
                  ) : null}
                </div>
                {section.tasks.map((task) => {
                  const key = `task:${task.id}`
                  return (
                    <TaskOption
                      key={key}
                      itemKey={key}
                      task={task}
                      layoutId={`${listId}-active`}
                      active={active === key}
                      revealed={active === key && reached === key}
                      now={now}
                      names={names}
                      reduce={reduce}
                      onPoint={point}
                      onOpen={openTask}
                    />
                  )
                })}
              </div>
            ))}
            {state.phase === "ready" && state.openTotal > state.open.length && (
              <p className="px-3 pb-1 pt-2 text-caption text-ink-muted">And {state.openTotal - state.open.length} more open in Tasks.</p>
            )}
          </div>
        )}
      </div>

      <div className="mt-2 flex justify-end">
        <Button variant="ghost" size="sm" onClick={showInTasks} className="-mr-2 h-11">
          Show in Tasks
          <ArrowRight className="h-4 w-4 transition-transform duration-fast motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
        </Button>
      </div>
    </section>
  )
}

/** The list's empty and error states, in the palette's own empty-state shape. */
function ListNote({ icon: Icon, title, hint, children }: { icon: typeof Inbox; title: string; hint: string; children?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-6 text-center motion-safe:animate-fade-in sm:px-6 sm:py-8">
      <span aria-hidden="true" className="flex h-12 w-12 items-center justify-center rounded-full bg-paper-sunken text-ink-subtle">
        <Icon className="h-5 w-5" />
      </span>
      <p className="mt-3 text-body-sm font-semibold text-ink">{title}</p>
      <p className="mt-1 max-w-xs text-caption font-medium text-ink-muted">{hint}</p>
      {children}
    </div>
  )
}

/**
 * One task row: the palette's `Option`, as a button. The highlight is one drop shared between
 * rows (`layoutId`) that slides to the row under the pointer or keyboard focus. Rows follow the pointer on `pointermove`, so a list scrolling under a resting pointer
 * does not steal the highlight.
 */
const TaskOption = memo(function TaskOption({
  itemKey,
  task,
  layoutId,
  active,
  revealed,
  now,
  names,
  reduce,
  onPoint,
  onOpen,
}: {
  itemKey: string
  task: PaletteTask
  layoutId: string
  active: boolean
  revealed: boolean
  now: Date
  names: Map<string, string>
  reduce: boolean
  onPoint: (key: string) => void
  onOpen: (taskId: string) => void
}) {
  const labelId = useId()
  const item: PaletteItem = useMemo(
    () => ({ key: itemKey, kind: "task", label: task.title, task, action: { type: "open-task", taskId: task.id } }),
    [itemKey, task],
  )
  const veiled = task.hidden

  return (
    <div role="listitem">
      <button
        type="button"
        aria-labelledby={labelId}
        data-row=""
        onPointerMove={() => {
          if (!active || (veiled && !revealed)) onPoint(itemKey)
        }}
        onFocus={() => onPoint(itemKey)}
        onClick={() => onOpen(task.id)}
        className="relative flex min-h-12 w-full cursor-pointer select-none items-center gap-2 rounded-md px-2 py-2.5 text-left transition-colors duration-fast active:bg-ink/5 focus-visible:-outline-offset-2 sm:gap-3 sm:px-3"
      >
        {/* RowContent owns the hidden-task hint and the accessible metadata. */}
        <span id={labelId} className="contents">
          <RowContent
            item={item}
            active={active}
            revealed={revealed}
            now={now}
            names={names}
            hideCategory
            highlight={
              active ? (
                <motion.span
                  layoutId={layoutId}
                  aria-hidden="true"
                  transition={reduce ? { duration: 0 } : SPRING_STANDARD}
                  className="absolute inset-0 rounded-md bg-ink/5 shadow-sm"
                />
              ) : null
            }
          />
        </span>
      </button>
    </div>
  )
})
