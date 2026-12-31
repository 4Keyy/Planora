"use client"

import { useEffect, useId, useState, type CSSProperties, type KeyboardEvent } from "react"
import { AnimatePresence } from "framer-motion"
import { Check, Folder, Pipette } from "lucide-react"
import { motion } from "@/components/ui/motion"
import { FIELD_LABEL_CLASS } from "@/components/ui/field-label"
import { ICON_PICKER_ITEMS } from "@/components/ui/icon-picker"
import type { ColorPicker } from "@/components/todos/edit-todo-modal/color-picker"
import { CATEGORY_COLOR_SWATCHES, INITIAL_CATEGORY_COLOR } from "@/components/todos/edit-todo-modal/utils"
import { DURATION_SLOW, DURATION_UI, SPRING_RESPONSIVE, SPRING_STANDARD } from "@/lib/animations"
import { cn } from "@/lib/utils"

/**
 * How a category looks — its colour and its icon — picked the same way wherever a category is
 * made or changed: the category sheets on /categories and the compact form inside the category
 * popover (task editor, branch page, New task panel). One set of controls, so the two can never
 * drift apart; `compact` only tightens the spacing.
 */

/** The API stores a concrete colour. Keep the existing user swatches and their order. */
export const DEFAULT_CATEGORY_COLOR = INITIAL_CATEGORY_COLOR
const swatches = [DEFAULT_CATEGORY_COLOR, ...CATEGORY_COLOR_SWATCHES]

export const isHexColor = (value: string | null | undefined): value is string => !!value && /^#[0-9a-f]{6}$/i.test(value)

// Keep one tab stop per radio group. Scope navigation to the radios themselves:
// the custom picker and the name field own their own arrows.
function moveChoice(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const { currentTarget, key } = event
  const step = key === "ArrowRight" || key === "ArrowDown" ? 1 : key === "ArrowLeft" || key === "ArrowUp" ? -1 : 0
  if (!step && key !== "Home" && key !== "End") return
  const group = currentTarget.closest('[role="radiogroup"]')
  if (!group) return
  const choices = Array.from(group.querySelectorAll<HTMLButtonElement>('button[role="radio"]'))
  const index = choices.indexOf(currentTarget)
  const next = key === "Home" ? 0 : key === "End" ? choices.length - 1 : (index + step + choices.length) % choices.length
  event.preventDefault()
  event.stopPropagation()
  if (next === index) return
  choices[next].focus()
  choices[next].click()
}

const SWATCH_BUTTON = "group/swatch relative grid h-11 w-11 place-items-center rounded-full focus-visible:z-[1]"
const SWATCH_FACE = "h-[78%] w-[78%] rounded-full shadow-sm transition-transform duration-fast ease-emphasized motion-safe:group-hover/swatch:scale-105 motion-safe:group-active/swatch:scale-95"

/** An icon that swaps with a small spring when the choice changes, instead of blinking. */
export function SwapIcon({
  icon: Glyph,
  id,
  reduce,
  className,
  strokeWidth,
  style,
}: {
  icon: typeof Folder
  id: string
  reduce: boolean
  className: string
  strokeWidth?: number
  style?: CSSProperties
}) {
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span
        key={id}
        className="grid place-items-center"
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6, rotate: -12 }}
        animate={{ opacity: 1, scale: 1, rotate: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6, rotate: 12 }}
        transition={reduce ? { duration: 0 } : SPRING_RESPONSIVE}
      >
        <Glyph className={cn("transition-colors duration-slow", className)} strokeWidth={strokeWidth} style={style} />
      </motion.span>
    </AnimatePresence>
  )
}

/**
 * Graphite, twelve swatches and a custom colour. The full wheel stays folded until the custom swatch is
 * pressed — also for a category whose colour is already custom: its swatch is the one ringed,
 * and the wheel opens only when asked for. Each mount starts folded, so a sheet or form that is
 * opened again does not remember an open wheel from last time.
 */
export function ColourField({
  value,
  onChange,
  reduce,
  compact = false,
}: {
  value: string | null
  onChange: (hex: string) => void
  reduce: boolean
  compact?: boolean
}) {
  const groupId = useId()
  const preset = swatches.find((c) => c.toLowerCase() === value?.toLowerCase())
  const custom = !!value && !preset
  const [wheelOpen, setWheelOpen] = useState(false)
  const [Picker, setPicker] = useState<typeof ColorPicker | null>(null)
  const [native, setNative] = useState(false)

  // Warm the wheel when a form mounts, without loading it for every category
  // grid. A late chunk must never replace a colour input already in use.
  useEffect(() => {
    let active = true
    void import("@/components/todos/edit-todo-modal/color-picker").then(
      ({ ColorPicker }) => { if (active) setPicker(() => ColorPicker) },
      () => { /* The browser picker stays available offline. */ },
    )
    return () => { active = false }
  }, [])

  const ring = (
    <motion.span
      layoutId={`${groupId}-ring`}
      aria-hidden="true"
      className="absolute inset-0 rounded-full border-2 border-ink"
      transition={reduce ? { duration: 0 } : SPRING_STANDARD}
    />
  )

  return (
    <fieldset className="min-w-0">
      <legend className={FIELD_LABEL_CLASS}>Colour</legend>
      <div role="radiogroup" aria-label="Colour" className={cn("grid grid-cols-[repeat(auto-fit,minmax(44px,1fr))] justify-items-center gap-y-1", compact ? "mt-2" : "mt-3")}>
        {swatches.map((swatch, index) => {
          const selected = swatch === preset
          return (
            <button
              key={swatch}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`Colour ${swatch}`}
              tabIndex={!wheelOpen && (selected || (!value && index === 0)) ? 0 : -1}
              onKeyDown={moveChoice}
              onClick={() => {
                onChange(swatch)
                setWheelOpen(false)
              }}
              className={cn(SWATCH_BUTTON, compact && "scroll-mb-20")}
            >
              {selected && ring}
              <span aria-hidden="true" className={SWATCH_FACE} style={{ backgroundColor: swatch }} />
              {selected && <Check className="absolute h-4 w-4 rounded-full bg-paper p-0.5 text-ink" strokeWidth={3} aria-hidden="true" />}
            </button>
          )
        })}
        {/* eslint-disable-next-line jsx-a11y/role-supports-aria-props -- this swatch is one of the colour radios and also opens the wheel, and ARIA has no role that is both; giving it another role is a design decision, not a lint fix */}
        <button
          type="button"
          role="radio"
          aria-checked={custom}
          aria-expanded={wheelOpen}
          aria-label="Custom colour"
          tabIndex={wheelOpen || custom ? 0 : -1}
          onKeyDown={moveChoice}
          onClick={() => {
            if (!wheelOpen) setNative(!Picker)
            setWheelOpen((open) => !open)
          }}
          className={cn(SWATCH_BUTTON, compact && "scroll-mb-20")}
        >
          {custom && ring}
          <span
            aria-hidden="true"
            className={cn(SWATCH_FACE, "grid place-items-center")}
            // The wheel of the swatches themselves, closed on the first one — or the custom colour
            // itself once there is one, so the ringed swatch shows what was chosen.
            style={{
              background: custom ? value : `conic-gradient(${[...CATEGORY_COLOR_SWATCHES, CATEGORY_COLOR_SWATCHES[0]].join(", ")})`,
            }}
          >
            <span className={cn("grid place-items-center rounded-full bg-paper", custom ? "h-[46%] w-[46%]" : "h-[58%] w-[58%]")}>
              <Pipette className={cn("text-ink-muted", compact ? "h-2.5 w-2.5" : "h-3 w-3")} />
            </span>
          </span>
        </button>
      </div>

      {/* The full wheel folds out under the swatches, the New task plate's way: a grid row
          growing from 0fr on the slow curve while its content fades in behind it. */}
      <div
        className="grid"
        style={{
          gridTemplateRows: wheelOpen ? "1fr" : "0fr",
          transition: reduce ? "none" : `grid-template-rows ${DURATION_SLOW}s var(--pl-ease-emphasized)`,
        }}
      >
        <div className="min-h-0 overflow-hidden" inert={!wheelOpen} aria-hidden={!wheelOpen}>
          <fieldset
            disabled={!wheelOpen}
            className={cn("m-0 min-w-0 border-0 px-0 pb-0", compact ? "pt-3" : "pt-4")}
            style={{ opacity: wheelOpen ? 1 : 0, transition: reduce ? "none" : `opacity ${DURATION_UI}s var(--pl-ease-emphasized)` }}
          >
            <div className={cn("rounded-lg border border-line bg-paper-sunken", compact ? "p-3" : "p-4")}>
              {Picker && !native ? (
                <Picker value={value ?? DEFAULT_CATEGORY_COLOR} onChange={onChange} />
              ) : (
                <input
                  aria-label="Choose colour"
                  type="color"
                  className="h-11 w-full cursor-pointer"
                  value={isHexColor(value) ? value : DEFAULT_CATEGORY_COLOR}
                  onChange={(event) => onChange(event.target.value)}
                />
              )}
            </div>
          </fieldset>
        </div>
      </div>
    </fieldset>
  )
}

/**
 * The grid wraps at real 44px cells. Keep the chosen colour as a tint so the
 * selected glyph stays legible even when the custom colour is nearly white.
 */
export function IconField({
  value,
  onChange,
  accent,
  reduce,
  compact = false,
}: {
  value: string | null
  onChange: (name: string) => void
  accent: string
  reduce: boolean
  compact?: boolean
}) {
  const groupId = useId()
  const current = ICON_PICKER_ITEMS.some(item => item.name === value) ? value : "Folder"
  return (
    <fieldset className="min-w-0">
      <legend className={FIELD_LABEL_CLASS}>Icon</legend>
      <div
        role="radiogroup"
        aria-label="Icon"
        className={cn("grid grid-cols-[repeat(auto-fit,minmax(44px,1fr))] justify-items-center gap-y-1", compact ? "mt-2" : "mt-3")}
      >
        {ICON_PICKER_ITEMS.map((item) => {
          const Glyph = item.icon
          const selected = current === item.name
          return (
            <button
              key={item.name}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`${item.name} icon`}
              tabIndex={selected ? 0 : -1}
              onKeyDown={moveChoice}
              onClick={() => onChange(item.name)}
              className={cn(
                "group/icon relative grid h-11 w-11 place-items-center rounded-md transition-colors duration-fast focus-visible:z-[1]",
                compact && "scroll-mb-20",
                selected ? "text-ink" : "text-ink-muted hover:bg-paper-sunken hover:text-ink active:bg-accent-surface",
              )}
            >
              {selected && (
                <motion.span
                  layoutId={`${groupId}-fill`}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-md border-2 border-ink shadow-sm"
                  style={{ backgroundColor: `color-mix(in srgb, ${accent} 18%, var(--pl-paper))` }}
                  transition={reduce ? { duration: 0 } : SPRING_STANDARD}
                />
              )}
              <Glyph className={cn("relative transition-transform duration-fast ease-emphasized motion-safe:group-hover/icon:scale-110 motion-safe:group-active/icon:scale-95", compact ? "h-4 w-4" : "h-[1.125rem] w-[1.125rem]")} aria-hidden="true" />
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
