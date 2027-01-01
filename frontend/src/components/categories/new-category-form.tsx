"use client"

import { useEffect, useId, useRef, useState } from "react"
import { AnimatePresence, useIsPresent, useReducedMotion } from "framer-motion"
import { ArrowLeft, Folder, Plus } from "lucide-react"
import { motion } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { ColourField, DEFAULT_CATEGORY_COLOR, IconField, SwapIcon } from "@/components/categories/category-look"
import { DURATION_FAST, DURATION_UI, EASE_OUT_EXPO } from "@/lib/animations"
import { ICON_MAP } from "@/lib/icon-map"
import { isTextEntry } from "@/lib/text-entry"

/**
 * The compact way to make a category, inside the category popover — wherever a task picks its
 * category: the task editor, a task's own page and the New task panel.
 *
 * It is the new-category sheet on /categories folded into a popover: the same hero washed in
 * the category's colour, the same dashed tile and naked name field behind the left rule, the
 * same swatches, custom wheel and icon grid (`category-look.tsx`), the same Enter to create and
 * type-to-focus. What it leaves out is what a popover has no room for: the description, the
 * preview card and the tip line.
 */

const NAME_MAX = 50
const PRINTABLE_KEY = /^\S$/u

export type NewCategoryDraft = { name: string; color: string; icon: string | null }

export function NewCategoryForm({
  onCreate,
  onBack,
  initialName = "",
  active = true,
}: {
  /** Makes the category; reject to keep the draft and say it failed. */
  onCreate: (draft: NewCategoryDraft) => Promise<void>
  /** Back to the category list, dropping the draft. */
  onBack: () => void
  /** The name it starts with — what was searched for and not found ("Create “Groceries”"). */
  initialName?: string
  /** The containing popover can stay mounted while closing. */
  active?: boolean
}) {
  const interactive = useIsPresent() && active
  const reduce = useReducedMotion() ?? false
  const titleId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(initialName.slice(0, NAME_MAX))
  const [color, setColor] = useState(DEFAULT_CATEGORY_COLOR)
  const [icon, setIcon] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const submitting = useRef(false)
  const [error, setError] = useState("")

  const trimmed = name.trim()
  const Icon = (icon && ICON_MAP[icon]) || Folder
  const tint = (percent: number) => `color-mix(in srgb, ${color} ${percent}%, var(--pl-paper))`

  /*
   * Opening the form focuses the form, not the field: nothing lights up by itself. Focus has
   * to land somewhere — the "Create new category" row that was pressed is gone — and from the
   * form Tab reaches every control while the first key typed goes to the name.
   */
  useEffect(() => {
    if (interactive) rootRef.current?.focus({ preventScroll: true })
  }, [interactive])

  /* Type-to-focus, as in the sheet and the New task panel. */
  useEffect(() => {
    if (!interactive) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (submitting.current || event.defaultPrevented || event.isComposing || !PRINTABLE_KEY.test(event.key)) return
      if ((event.ctrlKey || event.metaKey || event.altKey) && !event.getModifierState("AltGraph")) return
      if (isTextEntry(document.activeElement)) return
      nameRef.current?.focus({ preventScroll: true })
      event.stopPropagation()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [interactive])

  const create = async () => {
    if (!interactive || submitting.current) return
    if (!trimmed) {
      setError("Give the category a name first.")
      nameRef.current?.focus()
      return
    }
    submitting.current = true
    setSaving(true)
    setError("")
    try {
      await onCreate({ name: trimmed, color, icon })
    } catch {
      submitting.current = false
      setError("Couldn't create the category. Try again.")
      setSaving(false)
    }
  }

  return (
    <div ref={rootRef} inert={!interactive} tabIndex={-1} role="group" aria-labelledby={titleId} className="outline-none">
      {/* ── The hero, in the category's colour ── */}
      <div
        className="relative isolate overflow-hidden border-b border-line bg-paper-sunken px-3.5 pb-4 pt-3"
      >
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-6 -right-5 -z-10 opacity-[0.07]">
          <SwapIcon icon={Icon} id={icon ?? "Folder"} reduce={reduce} className="h-24 w-24" strokeWidth={1} style={{ color }} />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to categories"
            className="group/back -ml-1.5 grid h-11 w-11 flex-shrink-0 place-items-center rounded-full text-ink-muted transition-colors duration-fast hover:bg-ink/5 hover:text-ink active:bg-ink/10"
          >
            <ArrowLeft className="h-4 w-4 transition-transform duration-fast ease-emphasized motion-safe:group-hover/back:-translate-x-0.5 motion-safe:group-active/back:scale-90" aria-hidden="true" />
          </button>
          <p
            id={titleId}
            className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-ink/25 bg-paper/70 px-2.5 py-0.5 text-caption font-semibold text-ink"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            New category
          </p>
        </div>

        <div className="mt-2 flex items-center gap-3">
          <span
            aria-hidden="true"
            className="grid h-11 w-11 flex-shrink-0 place-items-center rounded-lg border-2 border-dashed transition-[background-color,border-color] duration-slow ease-emphasized"
            style={{ backgroundColor: tint(14), borderColor: `color-mix(in srgb, ${color} 45%, transparent)` }}
          >
            <SwapIcon icon={Icon} id={icon ?? "Folder"} reduce={reduce} className="h-5 w-5" style={{ color }} />
          </span>
          <div className="field-rule min-w-0 flex-1 pl-3">
            <input
              ref={nameRef}
              value={name}
              readOnly={saving}
              maxLength={NAME_MAX}
              autoComplete="off"
              placeholder="Category name"
              aria-label="Category name"
              aria-invalid={error ? true : undefined}
              aria-describedby={interactive && error ? `${titleId}-error` : undefined}
              onChange={(event) => {
                setName(event.target.value)
                if (error) setError("")
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return
                event.preventDefault()
                void create()
              }}
              className="field-naked block min-h-11 w-full border-none bg-transparent p-0 text-title-sm font-bold tracking-tight text-ink placeholder:text-ink-subtle max-[359px]:placeholder:text-body"
            />
          </div>
        </div>

        <AnimatePresence initial={false}>
          {interactive && error && (
            <motion.p
              key={error}
              id={`${titleId}-error`}
              role="alert"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0, transition: { duration: reduce ? 0 : DURATION_FAST } }}
              transition={reduce ? { duration: 0 } : { duration: DURATION_UI, ease: EASE_OUT_EXPO }}
              className="overflow-hidden pl-14 text-caption font-semibold text-alert"
            >
              <span className="block pt-2">{error}</span>
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      {/* ── Look ── */}
      <fieldset disabled={saving} inert={saving}
        className="min-w-0 space-y-4 px-3.5 py-3.5 motion-safe:transition-opacity duration-fast disabled:opacity-60">
        <ColourField value={color} onChange={hex => { if (!submitting.current) setColor(hex) }} reduce={reduce} compact />
        <IconField value={icon} onChange={setIcon} accent={color} reduce={reduce} compact />
      </fieldset>

      {/* ── The foot ── pinned to the bottom of the popover while the pickers scroll under it:
          on a short screen the popover is capped to the room it has, and Create stays in reach. */}
      <div className="sticky bottom-0 z-10 flex items-center justify-between gap-2 border-t border-line bg-paper/95 px-3.5 py-2 backdrop-blur-sm">
        <p role="status" className="flex min-h-6 flex-wrap items-center gap-1.5 text-caption text-ink-muted">
          {saving ? "Creating category…" : <>
            <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-sm border border-line bg-paper-sunken px-1.5 font-sans text-caption font-semibold text-ink-muted">
              Enter
            </kbd>
            creates it
          </>}
        </p>
        <Button size="sm" onClick={() => void create()} loading={saving} disabled={!trimmed} className="h-11 shrink-0 rounded-full px-4">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Create
        </Button>
      </div>
    </div>
  )
}
