"use client"

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { AnimatePresence, useReducedMotion } from "framer-motion"
import { motion } from "@/components/ui/motion"
import {
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  Folder,
  UsersRound,
  Lock,
  Plus,
  Sparkles,
  Users,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Category } from "@/types/category"
import type { CreateTodoPayload } from "@/types/todo"
import { ICON_MAP } from "@/lib/icon-map"
import { TASK_DESCRIPTION_MAX, TASK_TITLE_MAX } from "@/lib/limits"
import { PriorityPopover } from "@/components/todos/edit-todo-modal/popovers/priority"
import { CategoryPopover } from "@/components/todos/edit-todo-modal/popovers/category"
import { DatePopover } from "@/components/todos/edit-todo-modal/popovers/date"
import { VisibilityPopover } from "@/components/todos/edit-todo-modal/popovers/visibility"
import { formatDueRange, getPriorityLabel, getPriorityNumber } from "@/components/todos/edit-todo-modal/utils"
import { useFriendList } from "@/hooks/use-friends"
import { ensureCategories, type CategoryListStatus } from "@/hooks/use-categories"
import { isTextEntry } from "@/hooks/use-list-navigation"
import { cn } from "@/lib/utils"
import { DURATION_FAST, DURATION_INSTANT, DURATION_SLOW, DURATION_UI, TWEEN_FAST, TWEEN_UI, SPRING_RESPONSIVE, EASE_OUT_EXPO } from "@/lib/animations"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { PLATE_ICON, PLATE_ROW, PLATE_SURFACE } from "@/components/todos/plate"

interface CreateTodoPanelProps {
  isOpen: boolean
  onToggle: () => void
  categories: Category[]
  categoryStatus?: CategoryListStatus
  onSubmit: (payload: CreateTodoPayload) => Promise<void>
  onCreateCategory: (created: Category) => Promise<void>
  onDeleteCategory: (id: string) => Promise<void>
  /**
   * A deliberate request to start typing a task: the `C` key, or the palette's "Create task".
   * Each new `nonce` focuses the title (and prefills an empty title, if requested) once the
   * panel is open. Opening the panel any other way still focuses nothing.
   */
  titleRequest?: TitleRequest | null
}

export interface TitleRequest {
  nonce: number
  title?: string
}

const TITLE_MAX_LENGTH = TASK_TITLE_MAX
const DESCRIPTION_MAX_LENGTH = TASK_DESCRIPTION_MAX
const LIMIT_WARNING_RATIO = 0.8

type OpenPopover = "priority" | "date" | "category" | "share" | null

function LimitCounter({ value, max }: { value: number; max: number }) {
  const isNearLimit = value >= max * LIMIT_WARNING_RATIO

  return (
    <span
      className={cn(
        "text-caption font-bold tabular-nums transition-colors duration-slow",
        isNearLimit ? "text-alert" : "text-ink-subtle"
      )}
    >
      {value}/{max}
    </span>
  )
}

/**
 * One visible character in any layout ("a", "Ж", "7", "?"). Space is deliberately not one:
 * with focus on the header or a selector plate, Space presses that button.
 */
const PRINTABLE_KEY = /^\S$/u

// Window capture runs before a dialog can stop propagation, even when focus is still moving.
function hasActiveDialog() {
  return Array.from(document.querySelectorAll("[role='dialog'], [role='alertdialog'], [aria-modal='true']")).some(
    modal => !modal.closest("[hidden], [inert], [aria-hidden='true'], [data-state='closed']"),
  )
}

/**
 * One of the four selector plates under the title area (Priority / Due date /
 * Category / Share). A compact card trigger whose current value crossfades in
 * place; the actual picker opens as an anchored popover rendered via
 * {@link Popover} inside the same relative wrapper (`containerRef`).
 */
function SelectorCard({
  containerRef,
  label,
  ariaLabel,
  value,
  valueKey,
  muted,
  icon,
  iconClass,
  iconStyle,
  open,
  onToggle,
  onClear,
  clearLabel,
  children,
}: {
  containerRef: RefObject<HTMLDivElement | null>
  label: string
  /** Accessible name of the trigger; defaults to the visible label. */
  ariaLabel?: string
  value: string
  /** Key driving the value crossfade — change it to animate the swap. */
  valueKey: string
  /** Placeholder-ish values ("No date", "None") render in a lighter tone. */
  muted?: boolean
  icon: React.ReactNode
  iconClass: string
  /** Inline squircle background (e.g. a category color tint). */
  iconStyle?: React.CSSProperties
  open: boolean
  onToggle: () => void
  onClear?: () => void
  clearLabel?: string
  children?: React.ReactNode
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const reduce = useReducedMotion()
  return (
    <div ref={containerRef} className={cn(
      "relative flex min-w-0 items-center rounded-lg border bg-paper shadow-sm transition-[border-color,box-shadow,background-color] duration-base",
      open ? "border-line-strong shadow-md" : "border-line hover:border-line-strong hover:shadow-md focus-within:border-line-strong",
    )}>
      <motion.button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        aria-label={ariaLabel ?? label}
        aria-description={ariaLabel ? undefined : value}
        aria-expanded={open}
        aria-haspopup="dialog"
        whileTap={reduce ? undefined : { scale: 0.98 }}
        transition={SPRING_RESPONSIVE}
        className={cn(
          "group flex min-w-0 flex-1 items-center gap-3 rounded-lg p-3 text-left focus-visible:-outline-offset-2",
          onClear && "pr-1",
        )}
      >
        <span
          className={cn(
            "flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md transition-colors duration-base",
            iconClass
          )}
          style={iconStyle}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className={FIELD_LABEL_CLASS}>
            {label}
          </span>
          {/* Fixed-height value row so the crossfade never resizes the card. */}
          <span className="relative block h-5 overflow-hidden" title={value}>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={valueKey}
                aria-hidden="true"
                initial={reduce ? false : { y: 8, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: reduce ? 0 : -8, opacity: 0 }}
                transition={reduce ? { duration: 0 } : TWEEN_FAST}
                className={cn(
                  "block truncate text-body-sm font-bold leading-5 tracking-tight",
                  muted ? "text-ink-subtle" : "text-ink"
                )}
              >
                {value}
              </motion.span>
            </AnimatePresence>
          </span>
        </span>
        {!onClear && <motion.span
          aria-hidden="true"
          animate={{ rotate: open ? 180 : 0 }}
          transition={reduce ? { duration: 0 } : TWEEN_UI}
          className="flex h-4 w-4 flex-shrink-0 items-center justify-center text-ink-muted transition-colors duration-fast group-hover:text-ink"
        >
          <ChevronDown data-selector-chevron="" className="h-4 w-4" strokeWidth={2.2} />
        </motion.span>}
      </motion.button>

      {/*
       * The clear control is a SIBLING of the trigger, not a child of it.
       *
       * It used to be a `role="button"` span inside the `<button>`, and nesting one
       * control in another is invalid: the accessibility tree has nowhere to put the
       * inner one, so a screen reader announces a single button whose name is the
       * card's — and the clear action simply does not exist for anyone not using a
       * pointer. The `stopPropagation` it carried was the tell: a control that has to
       * stop its own parent from also firing is a control in the wrong place.
       *
       * Its own 44px column never covers the trigger or its value. Put focus back on
       * the stable trigger before the clear button disappears.
       */}
      {onClear && (
        <button
          type="button"
          aria-label={clearLabel}
          onClick={() => {
            triggerRef.current?.focus({ preventScroll: true })
            if (open) onToggle()
            onClear()
          }}
          className="group/clear mr-1 grid size-11 shrink-0 place-items-center rounded-md text-ink-muted transition-colors duration-fast hover:bg-paper-sunken hover:text-ink active:bg-accent-surface"
        >
          <X className="size-4 motion-safe:transition-transform motion-safe:duration-fast motion-safe:group-active/clear:scale-90" strokeWidth={2.5} aria-hidden />
        </button>
      )}
      {children}
    </div>
  )
}

export function CreateTodoPanel({
  isOpen,
  onToggle,
  categories,
  categoryStatus,
  onSubmit,
  onCreateCategory,
  onDeleteCategory,
  titleRequest = null,
}: CreateTodoPanelProps) {
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [priority, setPriority] = useState("Medium")
  const [dueDate, setDueDate] = useState("")
  const [dueDateStart, setDueDateStart] = useState("")
  const [categoryId, setCategoryId] = useState<string | undefined>(undefined)
  const [creating, setCreating] = useState(false)
  const creatingRef = useRef(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [isPublic, setIsPublic] = useState(false)
  const [selectedFriendIds, setSelectedFriendIds] = useState<string[]>([])
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null)

  const prefersReducedMotion = useReducedMotion()
  const friendList = useFriendList(isOpen)
  const { friends } = friendList
  // The categories are read when the session starts; opening asks again if that read failed
  // or is old, so the picker never stays empty until a reload.
  useEffect(() => {
    if (isOpen) ensureCategories()
  }, [isOpen])
  const titleRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  /** What held focus when the panel opened: its header, an empty state's button, or nothing. */
  const openerRef = useRef<Element | null>(null)

  const priorityCardRef = useRef<HTMLDivElement>(null)
  const dateCardRef = useRef<HTMLDivElement>(null)
  const categoryCardRef = useRef<HTMLDivElement>(null)
  const shareCardRef = useRef<HTMLDivElement>(null)

  const titleNearLimit = title.length >= TITLE_MAX_LENGTH * LIMIT_WARNING_RATIO

  /*
   * Who will see the new task, held the way the task editor holds it: the map's "private"
   * clears everyone, and naming every current friend one by one becomes All friends (the
   * server's `IsPublic`), as the old Share list did. A press from All friends is a direct share
   * with whoever is left — the map refuses it while that would be more than twelve.
   */
  const changeShareMode = (mode: "private" | "friends") => {
    if (mode !== "private") return
    setIsPublic(false)
    setSelectedFriendIds([])
  }
  const changeSharedIds = (ids: string[]) => {
    const coversCurrentFriends = !isPublic && friends.length > 0 && friends.every(friend => ids.includes(friend.id))
    setIsPublic(coversCurrentFriends)
    setSelectedFriendIds(coversCurrentFriends ? [] : ids)
  }

  const togglePopover = (key: Exclude<OpenPopover, null>) =>
    setOpenPopover(prev => (prev === key ? null : key))

  const resetForm = () => {
    setTitle("")
    setDescription("")
    setPriority("Medium")
    setDueDate("")
    setDueDateStart("")
    setCategoryId(undefined)
    setFormError(null)
    setIsPublic(false)
    setSelectedFriendIds([])
    setOpenPopover(null)
  }

  /*
   * Opening the panel focuses NOTHING (owner's ruling, 2026-10-05).
   *
   * It used to focus the title 220ms after opening. A text field matches :focus-visible on
   * every focus, script included, so the field lit up by itself the moment "New task" was
   * pressed — and on the dashboard's first-run auto-open with no press at all — and on Android
   * the programmatic focus raised the keyboard over the selector plates. Focus now stays
   * where the press left it (the header keeps it, as a disclosure button should), and the
   * field lights up only when the user clicks it or starts typing; the effect below catches
   * the typing.
   */
  useEffect(() => {
    if (isOpen) {
      const active = document.activeElement
      openerRef.current = active && !isTextEntry(active) ? active : null
      return
    }
    openerRef.current = null
    setOpenPopover(null)
  }, [isOpen])

  /*
   * The one exception to "opening focuses nothing": the user asked to type. Pressing `C` is
   * the request itself, so the title takes focus (and the caret lands at the end of any text
   * the palette passed in). Waits two frames so the body is no longer `inert` and its grid row
   * has started growing; `preventScroll` for the same clipped-container reason as below.
   */
  const handledTitleRequest = useRef<number | null>(null)
  useEffect(() => {
    if (!isOpen || !titleRequest || handledTitleRequest.current === titleRequest.nonce) return
    const { nonce, title: text } = titleRequest
    if (creatingRef.current) {
      // Do not replay a request made while locked over a failed draft on the next opening.
      handledTitleRequest.current = nonce
      return
    }
    // The form owns the current draft. A delayed request can only prefill an empty field.
    if (text) setTitle(current => current || text.slice(0, TITLE_MAX_LENGTH))
    setOpenPopover(null)
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        const field = titleRef.current
        if (!field) return
        handledTitleRequest.current = nonce
        field.focus({ preventScroll: true })
        const end = field.value.length
        field.setSelectionRange(end, end)
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [isOpen, titleRequest])

  /*
   * Closing with focus inside the form (Escape in the title, Cancel) hands focus back to the
   * header. The collapsed body is `inert`, and a focused element that turns inert drops
   * focus to <body> — the next Tab would restart from the top of the page. A layout effect
   * runs before the browser's focus fixup, while the element still holds focus.
   */
  useLayoutEffect(() => {
    if (isOpen) return
    if (bodyRef.current?.contains(document.activeElement)) toggleRef.current?.focus({ preventScroll: true })
  }, [isOpen])

  /*
   * Type-to-focus. While the panel is open and nothing editable has focus, the first printable
   * key moves focus into the title, and the browser then inserts that very character there:
   * text input goes to whatever is focused once keydown returns.
   *
   * - Window, capture phase, then stopPropagation: no later shortcut may also act on a key
   *   that is now the first letter of a title. The tasks page's `F` is an earlier capture
   *   listener, so it stands down by itself while the panel is open.
   * - Only from "nowhere": <body>, the panel's own non-text controls, or the button that
   *   opened it. Focus in any other field, dialog or menu keeps its keys.
   * - Never with a modifier (Ctrl/Cmd+K is the palette), except AltGr, which types.
   * - Not while a selector popover is open: its keys are its own.
   * - Not while the panel is scrolled out of view: nobody types into a title they cannot see.
   * - `preventScroll`: the content may still be growing out of a 0px grid row, and a
   *   scrolling focus would scroll that clipped container and leave the form shifted up.
   */
  useEffect(() => {
    if (!isOpen || openPopover || creating) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !PRINTABLE_KEY.test(e.key)) return
      if ((e.ctrlKey || e.metaKey || e.altKey) && !e.getModifierState("AltGraph")) return
      const title = titleRef.current
      const panel = panelRef.current
      if (!title || !panel) return
      const active = document.activeElement
      const idle =
        active === null ||
        active === document.body ||
        active === openerRef.current ||
        (panel.contains(active) && !isTextEntry(active))
      if (!idle || hasActiveDialog()) return
      const box = panel.getBoundingClientRect()
      if (box.height > 0 && (box.bottom <= 0 || box.top >= window.innerHeight)) return
      title.focus({ preventScroll: true })
      e.stopPropagation()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [isOpen, openPopover, creating])

  const handleSubmit = async () => {
    // A ref, set before the first await: the `creating` state reaches the keyboard handler
    // only after a re-render, so a second Ctrl+Enter in between would create the task twice.
    if (creatingRef.current) return
    if (!title.trim()) {
      setFormError("Title is required")
      titleRef.current?.focus()
      return
    }
    creatingRef.current = true
    // Both parents collapse on success. Freeze the submitted draft, including portaled pickers,
    // until we know whether to clear it or let the user retry it.
    setOpenPopover(null)
    setFormError(null)
    setCreating(true)

    try {
      await onSubmit({
        userId: null,
        title: title.trim(),
        description: description.trim() || null,
        categoryId: categoryId || null,
        dueDate: dueDate ? new Date(dueDate).toISOString() : null,
        dueDateStart: dueDateStart ? new Date(dueDateStart).toISOString() : null,
        priority: getPriorityNumber(priority),
        isPublic,
        sharedWithUserIds: selectedFriendIds,
        // Auto-set capacity = author + selected friends; unlimited for public-only tasks
        requiredWorkers: selectedFriendIds.length > 0 ? 1 + selectedFriendIds.length : null,
      })

      resetForm()
    } catch {
      setFormError("Failed to create task. Please try again.")
    } finally {
      creatingRef.current = false
      setCreating(false)
    }
  }

  useEffect(() => {
    if (!isOpen) return
    // Capture phase: this must observe an open selector popover BEFORE the
    // popover's own (document-level) Escape handler closes it, so one Escape
    // closes the popover and only the next one closes the panel.
    const handler = (e: KeyboardEvent) => {
      const submit = (e.metaKey || e.ctrlKey) && e.key === "Enter"
      if (!submit && e.key !== "Escape") return
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || openPopover || hasActiveDialog()) return
      if (e.target instanceof Node && isTextEntry(e.target) && !panelRef.current?.contains(e.target)) return
      if (submit) {
        e.preventDefault()
        // Holding the keys repeats the event; one press is one task.
        if (e.repeat) return
        handleSubmit()
      } else if (!creating) {
        e.preventDefault()
        onToggle()
      }
    }
    window.addEventListener("keydown", handler, true)
    return () => window.removeEventListener("keydown", handler, true)
    // handleSubmit and onToggle are new on every render; the listed values are the state they
    // read, so the listener is bound again whenever that state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, title, description, priority, dueDate, dueDateStart, categoryId, isPublic, selectedFriendIds, creating, openPopover])

  const fieldMotion = (delay = 0) => ({
    initial: { opacity: 0, y: prefersReducedMotion ? 0 : 8 },
    animate: { opacity: 1, y: 0 },
    transition: {
      duration: prefersReducedMotion ? 0 : DURATION_UI,
      delay: prefersReducedMotion ? 0 : delay,
      ease: EASE_OUT_EXPO,
    },
  })

  /*
   * The panel opens by growing its grid row, the one height animation on the page. It
   * answers a press and pushes the list down, so it is kept on the scale's `slow` (320ms,
   * the ceiling for a response) with the product's emphasized curve rather than its own
   * 380ms; the contents fade in behind the opening and out before the closing.
   */
  const rowTransition = prefersReducedMotion
    ? "grid-template-rows 0.01s linear"
    : `grid-template-rows ${DURATION_SLOW}s var(--pl-ease-emphasized)`
  const contentOpacityTransition = prefersReducedMotion
    ? "opacity 0.01s linear"
    : `opacity ${isOpen ? `${DURATION_FAST}s ${DURATION_FAST}s` : `${DURATION_INSTANT}s 0s`} var(--pl-ease-emphasized)`

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)

  const selectedCategory = categoryId ? categories.find(c => c.id === categoryId) : undefined
  const SelectedCatIcon = selectedCategory?.icon ? (ICON_MAP[selectedCategory.icon] ?? Folder) : Folder

  // "All friends", never "Public": every accepted friend is still a circle the owner
  // chose, and there is no public link.
  const shareValue = isPublic
    ? "All friends"
    : selectedFriendIds.length > 0
      ? `${selectedFriendIds.length} ${selectedFriendIds.length === 1 ? "friend" : "friends"}`
      : "Private"
  const shareAria = isPublic
    ? "Shared with all friends"
    : selectedFriendIds.length > 0
      ? `Shared with ${selectedFriendIds.length} ${selectedFriendIds.length === 1 ? "friend" : "friends"}`
      : "Private task"

  const handleDeleteCategory = async (id: string) => {
    setFormError(null)
    try {
      await onDeleteCategory(id)
      setCategoryId(current => current === id ? undefined : current)
    } catch {
      setFormError("Couldn't delete category. Please try again.")
    }
  }

  return (
    <div ref={panelRef} className={PLATE_SURFACE}>
      {/*
        Always-visible header — clicking opens/closes the panel.
        The + button is ONE persistent element that rotates 0° ↔ 45°,
        so the animation plays correctly in both directions.
      */}
      <button
        ref={toggleRef}
        type="button"
        onClick={onToggle}
        // The same 80px row as the quick filter below it (`plate.ts`), at every width. The
        // ring is drawn inside the edge: the plate clips its overflow.
        className={cn(
          PLATE_ROW,
          "group h-20 items-center text-left transition-colors duration-fast hover:bg-paper-sunken focus-visible:-outline-offset-2",
        )}
        aria-label={isOpen ? "Close create task panel" : "Open create task panel"}
        aria-expanded={isOpen}
      >
        <div className="flex min-w-0 items-center gap-4">
          {/* The single + icon that rotates between open/closed — never unmounts */}
          {/* Decorative: framer-motion makes an element with whileTap focusable,
              which put an unnamed 44x44 target inside an already-labelled button. */}
          <span aria-hidden="true" className={PLATE_ICON}>
            <motion.span
              animate={{ rotate: isOpen ? 45 : 0 }}
              transition={SPRING_RESPONSIVE}
              className="flex"
            >
              <Plus className="h-5 w-5" strokeWidth={2.5} />
            </motion.span>
          </span>

          {/* Title area swaps between two states */}
          <div className="min-w-0">
            <AnimatePresence mode="wait" initial={false}>
              {!isOpen ? (
                <motion.div
                  key="closed-title"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={TWEEN_FAST}
                >
                  <h2 className="text-body-sm font-bold tracking-tight text-ink">New task</h2>
                  {/*
                    This used to read "press C to open", which stopped being true when
                    `C` was given to quick capture — the one key, one meaning rule. A
                    printed key that does something else is worse than no key at all:
                    the user learns the wrong binding and finds out later, from a
                    surface that disagrees with this one.
                  */}
                  <p className="mt-0.5 truncate text-caption font-semibold text-ink-muted">
                    Date, category, audience
                  </p>
                </motion.div>
              ) : (
                <motion.div
                  key="open-title"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={TWEEN_FAST}
                >
                  <p className="text-body-sm font-bold tracking-tight text-ink">New task</p>
                  <p className="mt-0.5 truncate text-caption font-semibold text-ink-muted">Title is all you need</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Chevron — fades out when open */}
        <motion.div
          aria-hidden="true"
          animate={{ opacity: isOpen ? 0 : 1, x: isOpen ? 4 : 0 }}
          transition={TWEEN_FAST}
          className="flex flex-shrink-0 items-center"
        >
          <ChevronRight className="h-4 w-4 text-ink-muted transition-colors duration-fast group-hover:text-ink" />
        </motion.div>
      </button>

      {/*
        Content area — CSS grid-template-rows trick for smooth height animation.
        aria-hidden when collapsed prevents screen-reader traversal of the
        visually-hidden form, and makes queryByPlaceholderText return null when closed.
      */}
      <div
        ref={bodyRef}
        data-popover-reveal
        aria-hidden={!isOpen}
        // Not only hidden from assistive tech but out of the tab order: collapsed, the form
        // is a 0px row, and Tab used to walk eight invisible stops through it.
        inert={!isOpen}
        style={{
          display: "grid",
          gridTemplateRows: isOpen ? "1fr" : "0fr",
          transition: rowTransition,
        }}
      >
        {/* The selector popovers render in a body portal (see Popover `portal`), so the panel
            can stay clipped through the whole height animation without trapping them. */}
        <div className="min-h-0 overflow-clip">
          <div
            style={{ opacity: isOpen ? 1 : 0, transition: contentOpacityTransition }}
          >
            {/* Separator between header and form */}
            <div className="h-px bg-gray-100 mx-4" />

            <div className="space-y-4 p-4 sm:space-y-6 sm:p-6">
              {/* Title + details behind a single left rule, exactly like the
                  mock: naked oversized inputs, no boxed fields. The rule IS the
                  focus indicator: while either field has focus an ink rule draws
                  itself over it top-down (globals.css `.field-rule`), and
                  `field-naked` keeps the global ring from boxing the fields. */}
              <motion.div
                {...fieldMotion(0.04)}
                className="field-rule pl-4 sm:pl-6"
              >
                <div className="flex items-start gap-3">
                  <input
                    ref={titleRef}
                    value={title}
                    aria-label="Task title"
                    readOnly={creating}
                    onChange={e => setTitle(e.target.value)}
                    placeholder="What needs to be done?"
                    maxLength={TITLE_MAX_LENGTH}
                    className={cn(
                      "field-naked min-h-control min-w-0 flex-1 border-none bg-transparent p-0 text-title font-bold tracking-tight sm:text-display-sm sm:leading-tight",
                      "placeholder:text-ink-subtle",
                      titleNearLimit ? "text-alert" : "text-ink"
                    )}
                  />
                  <span className="mt-2 flex-shrink-0">
                    <LimitCounter value={title.length} max={TITLE_MAX_LENGTH} />
                  </span>
                </div>
                <div className="mt-2 flex items-start gap-3">
                  <textarea
                    value={description}
                    aria-label="Task details"
                    readOnly={creating}
                    onChange={e => setDescription(e.target.value)}
                    placeholder="Add details — optional."
                    rows={2}
                    maxLength={DESCRIPTION_MAX_LENGTH}
                    className="field-naked min-h-control min-w-0 max-h-40 flex-1 resize-none border-none bg-transparent p-0 text-body-sm font-medium text-ink-muted placeholder:text-ink-subtle"
                  />
                  <span className="flex-shrink-0">
                    <LimitCounter value={description.length} max={DESCRIPTION_MAX_LENGTH} />
                  </span>
                </div>
              </motion.div>

              {/* Selector plates — auto-fit so the row is 4-up on the wide
                  tasks page and stacks gracefully in the dashboard sidebar. */}
              <fieldset disabled={creating} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] gap-3">
                <motion.div {...fieldMotion(0.08)}>
                  <SelectorCard
                    containerRef={priorityCardRef}
                    label="Priority"
                    value={getPriorityLabel(priority)}
                    valueKey={priority}
                    icon={<Sparkles className="h-4 w-4" strokeWidth={2.2} />}
                    iconClass="bg-ink text-paper shadow-md shadow-black/15"
                    open={openPopover === "priority"}
                    onToggle={() => togglePopover("priority")}
                  >
                    <PriorityPopover
                      readOnly={creating}
                      open={openPopover === "priority"}
                      onClose={() => setOpenPopover(null)}
                      value={priority}
                      onChange={setPriority}
                      containerRef={priorityCardRef as RefObject<HTMLElement | null>}
                      align="center"
                      portal
                    />
                  </SelectorCard>
                </motion.div>

                <motion.div {...fieldMotion(0.12)}>
                  <SelectorCard
                    containerRef={dateCardRef}
                    label="Due date"
                    value={dueDate ? formatDueRange(dueDateStart, dueDate) : "No date"}
                    valueKey={`${dueDateStart}|${dueDate}`}
                    muted={!dueDate}
                    icon={<Calendar className="h-4 w-4" strokeWidth={2.2} />}
                    iconClass={dueDate ? "bg-ink text-paper shadow-md shadow-black/15" : "bg-gray-100 text-ink-subtle"}
                    open={openPopover === "date"}
                    onToggle={() => togglePopover("date")}
                    onClear={dueDate ? () => { setDueDate(""); setDueDateStart("") } : undefined}
                    clearLabel="Clear due date"
                  >
                    <DatePopover
                      readOnly={creating}
                      open={openPopover === "date"}
                      onClose={() => setOpenPopover(null)}
                      start={dueDateStart}
                      end={dueDate}
                      onChange={(s, e) => {
                        setDueDateStart(s ?? "")
                        setDueDate(e ?? "")
                      }}
                      containerRef={dateCardRef as RefObject<HTMLElement | null>}
                      align="center"
                      portal
                    />
                  </SelectorCard>
                </motion.div>

                <motion.div {...fieldMotion(0.16)}>
                  <SelectorCard
                    containerRef={categoryCardRef}
                    label="Category"
                    value={selectedCategory?.name ?? "None"}
                    valueKey={categoryId ?? "__none"}
                    muted={!selectedCategory}
                    icon={
                      selectedCategory
                        ? <SelectedCatIcon className="h-4 w-4" style={{ color: selectedCategory.color ?? "var(--pl-ink-muted)" }} />
                        : <Folder className="h-4 w-4" strokeWidth={2.2} />
                    }
                    iconClass={selectedCategory ? "" : "bg-gray-100 text-ink-subtle"}
                    iconStyle={selectedCategory ? { background: `${selectedCategory.color ?? "var(--pl-ink-muted)"}1A` } : undefined}
                    open={openPopover === "category"}
                    onToggle={() => togglePopover("category")}
                    onClear={selectedCategory ? () => setCategoryId(undefined) : undefined}
                    clearLabel="Clear category"
                  >
                    <CategoryPopover
                      open={openPopover === "category"}
                      onClose={() => setOpenPopover(null)}
                      value={categoryId ?? null}
                      onChange={id => setCategoryId(id ?? undefined)}
                      categories={categories}
                      status={categoryStatus}
                      onRetry={ensureCategories}
                      onCreateCategory={onCreateCategory}
                      onDeleteCategory={handleDeleteCategory}
                      containerRef={categoryCardRef as RefObject<HTMLElement | null>}
                      canEdit={!creating}
                      align="center"
                      portal
                    />
                  </SelectorCard>
                </motion.div>

                <motion.div {...fieldMotion(0.2)}>
                  <SelectorCard
                    containerRef={shareCardRef}
                    label="Share"
                    ariaLabel={shareAria}
                    value={shareValue}
                    valueKey={shareValue}
                    muted={!isPublic && selectedFriendIds.length === 0}
                    icon={
                      isPublic
                        ? <UsersRound className="h-4 w-4" strokeWidth={2.2} />
                        : selectedFriendIds.length > 0
                          ? <Users className="h-4 w-4" strokeWidth={2.2} />
                          : <Lock className="h-4 w-4" strokeWidth={2.2} />
                    }
                    iconClass={
                      isPublic || selectedFriendIds.length > 0
                        ? "bg-ink text-paper shadow-md shadow-black/15"
                        : "bg-gray-100 text-ink-subtle"
                    }
                    open={openPopover === "share"}
                    onToggle={() => togglePopover("share")}
                  >
                    <VisibilityPopover
                      readOnly={creating}
                      open={openPopover === "share"}
                      onClose={() => setOpenPopover(null)}
                      containerRef={shareCardRef as RefObject<HTMLElement | null>}
                      friendList={friendList}
                      mode={isPublic || selectedFriendIds.length > 0 ? "friends" : "private"}
                      onModeChange={changeShareMode}
                      sharedIds={selectedFriendIds}
                      onSharedIdsChange={changeSharedIds}
                      allFriends={isPublic}
                      align="center"
                      portal
                      chips={false}
                    />
                  </SelectorCard>
                </motion.div>
              </fieldset>

              <AnimatePresence>
                {formError && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={TWEEN_FAST}
                    role="alert"
                    className="rounded-lg border border-alert-surface bg-alert-surface px-3 py-2.5 text-center text-caption font-bold text-alert"
                  >
                    {formError}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <motion.div
              {...fieldMotion(0.24)}
              className="flex flex-col gap-3 rounded-b-md border-t border-line bg-paper-sunken/80 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
            >
              <div className="hidden items-center gap-1.5 sm:flex">
                <kbd className="rounded-md border border-line bg-paper px-1.5 py-0.5 font-mono text-caption font-bold text-ink-muted shadow-sm">
                  {isMac ? "⌘" : "Ctrl"}
                </kbd>
                <kbd className="rounded-md border border-line bg-paper px-1.5 py-0.5 font-mono text-caption font-bold text-ink-muted shadow-sm">
                  ↵
                </kbd>
                <span className="ml-1 text-caption font-bold text-ink-muted">to create</span>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  onClick={onToggle}
                  disabled={creating}
                  className="min-h-11 flex-1 rounded-lg border border-line bg-paper px-3 font-bold text-ink-muted shadow-sm hover:bg-paper-sunken motion-reduce:active:scale-100 sm:flex-none sm:px-5"
                >
                  Cancel
                </Button>
                <Button
                  className={cn(
                    "group min-h-11 flex-1 rounded-lg bg-ink px-3 font-bold text-paper shadow-lg shadow-black/15 hover:bg-ink motion-reduce:active:scale-100 motion-reduce:hover:translate-y-0 sm:flex-none sm:px-6",
                    "disabled:bg-gray-200 disabled:text-ink-muted disabled:shadow-none"
                  )}
                  onClick={handleSubmit}
                  disabled={!title.trim()}
                  loading={creating}
                  aria-keyshortcuts="Control+Enter Meta+Enter"
                >
                  <ArrowRight className="size-4 duration-fast motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" strokeWidth={2.5} aria-hidden />
                  Create task
                </Button>
              </div>
            </motion.div>
          </div>
        </div>
      </div>
    </div>
  )
}
