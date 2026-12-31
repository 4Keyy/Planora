"use client"

import { forwardRef, useId, useRef, useState } from "react"
import { AnimatePresence, useReducedMotion } from "framer-motion"
import { motion } from "@/components/ui/motion"
import { Folder, ListTodo, Trash2 } from "lucide-react"
import { useEnter } from "@/components/animated/entrance"
import { Card } from "@/components/ui/card-frame"
import {
  HOVER_LIFT, SPRING_LAYOUT, SPRING_RESPONSIVE, TAP_CARD,
  TWEEN_EXIT, TWEEN_UI, VARIANTS_CARD,
} from "@/lib/animations"
import { ICON_MAP } from "@/lib/icon-map"
import { rememberOrigin } from "@/lib/shared-origin"
import type { Category } from "@/types/category"
import { cn } from "@/lib/utils"

// popLayout needs the leaving card's DOM ref to pin its position in the grid.
export const CategoryCard = forwardRef<HTMLDivElement, {
  category: Category
  /** Open top-level tasks in this category; omit while the count is unknown. */
  taskCount?: number
  onEdit: () => void
  onDelete: () => void
  /**
   * The card's place in the grid's arrival: when the grid arrives (`at`) and the card's
   * place in reading order (`index`, 0 for a card added later). On a page's timeline it
   * rises in as a card, on the compositor; off one it springs in on its own.
   */
  entrance?: { at: number; index: number }
}>(function CategoryCard({ category, taskCount, onEdit, onDelete, entrance: arrival }, ref) {
  const reduce = useReducedMotion() ?? false
  const CategoryIcon = category.icon ? (ICON_MAP[category.icon] ?? Folder) : Folder
  const accentColor = category.color?.trim() || "var(--pl-accent)"
  const description = category.description?.trim()
  const taskCountId = useId()
  const [isDeleteZoneHovered, setIsDeleteZoneHovered] = useState(false)
  const [isDeleteZoneFocused, setIsDeleteZoneFocused] = useState(false)
  // Consume the stagger once. Completing the entrance changes no visible card content.
  const entrancePending = useRef(true)
  const timeline = useEnter("card", { at: arrival?.at ?? 0, index: arrival?.index ?? 0 })
  const arrives = arrival !== undefined && timeline.className !== undefined
  const springDelay = arrives ? 0 : Math.min(arrival?.index ?? 0, 8) * 0.04

  return (
    <motion.div
      ref={ref}
      // whileTap makes motion elements tabbable; focus belongs to the action buttons.
      tabIndex={-1}
      // Size layout would scale the rounded surface as neighbours leave the grid.
      layout="position"
      initial={arrives || reduce ? false : VARIANTS_CARD.hidden}
      animate="entered"
      variants={{
        entered: () => ({
          ...VARIANTS_CARD.visible,
          transition: reduce ? { duration: 0 } : { ...SPRING_RESPONSIVE, delay: entrancePending.current ? springDelay : 0 },
        }),
      }}
      exit={reduce ? { opacity: 0, transition: { duration: 0 } } : VARIANTS_CARD.exit}
      whileHover={isDeleteZoneHovered || reduce ? undefined : HOVER_LIFT}
      whileTap={reduce ? undefined : TAP_CARD}
      transition={{
        layout: reduce ? { duration: 0 } : SPRING_LAYOUT,
        default: reduce ? { duration: 0 } : SPRING_RESPONSIVE,
      }}
      onAnimationComplete={() => { entrancePending.current = false }}
      onHoverStart={() => { entrancePending.current = false }}
      onClick={(e) => {
        rememberOrigin(e.currentTarget.querySelector<HTMLElement>("[data-category-card]") ?? e.currentTarget)
        onEdit()
      }}
      // The moving layer carries the arrival too: `translate` and `scale` compose with the
      // hover lift and the layout glide instead of replacing them.
      style={arrives ? timeline.style : undefined}
      className={cn("group/card relative flex min-w-0 cursor-pointer", arrives && timeline.className)}
    >
      {/* Keep the moving layer free of clipping and shadows, as on task cards:
          repainting a rounded shadow on that layer can leave hover artefacts.
          The static surface clips its contents; CSS owns the neutral hover shadow. */}
      <Card
        data-category-card=""
        className="relative flex w-full overflow-hidden border-line bg-paper shadow-sm transition-[box-shadow,border-color,opacity] duration-base ease-emphasized focus-within:border-line-strong group-hover/card:border-line-strong group-hover/card:shadow-lg"
      >
        {/* The control stays focusable while its panel is parked outside the surface.
            A real button provides Enter/Space activation without a second handler. */}
        <button
          type="button"
          aria-label={`Delete category ${category.name}`}
          className="absolute inset-y-0 right-0 z-30 hidden w-16 overflow-hidden focus-visible:-outline-offset-2 md:flex [@media(hover:none)]:!hidden [@media(pointer:coarse)]:!hidden"
          onMouseEnter={() => setIsDeleteZoneHovered(true)}
          onMouseLeave={() => setIsDeleteZoneHovered(false)}
          onFocus={() => setIsDeleteZoneFocused(true)}
          onBlur={() => setIsDeleteZoneFocused(false)}
          onPointerDownCapture={event => event.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onDelete() }}
        >
          <AnimatePresence>
            {(isDeleteZoneHovered || isDeleteZoneFocused) && (
              <motion.span
                key="delete-panel"
                // Translate the panel rather than repainting an animated clip-path.
                variants={{
                  hidden: { x: "100%", transition: TWEEN_EXIT },
                  visible: { x: 0, transition: TWEEN_UI },
                }}
                initial={reduce ? false : "hidden"}
                animate="visible"
                exit={reduce ? { opacity: 0, transition: { duration: 0 } } : "hidden"}
                className="flex h-full w-full items-center justify-center bg-gradient-to-r from-alert/0 via-alert/85 via-35% to-alert text-paper"
                whileHover={{ opacity: 0.92 }}
              >
                <motion.span
                  variants={{
                    hidden: { scale: 0.5, opacity: 0, y: 6 },
                    visible: { scale: 1, opacity: 1, y: 0, transition: { ...SPRING_RESPONSIVE, delay: 0.06 } },
                  }}
                >
                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                </motion.span>
              </motion.span>
            )}
          </AnimatePresence>
        </button>

        {/* Neutral until pressed: the confirmation carries the destructive colour. */}
        <button
          type="button"
          onPointerDownCapture={event => event.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onDelete() }}
          className="group/delete absolute right-2 top-2 z-30 flex h-11 w-11 items-center justify-center rounded-full text-ink-muted transition-colors duration-fast hover:bg-paper-sunken hover:text-ink active:bg-alert-surface active:text-alert md:hidden [@media(hover:none)]:!flex [@media(pointer:coarse)]:!flex"
          aria-label={`Delete category ${category.name}`}
        >
          <Trash2 className="h-4 w-4 transition-transform duration-fast ease-emphasized motion-safe:group-active/delete:scale-90" aria-hidden="true" />
        </button>

        <div aria-hidden="true" className="pointer-events-none absolute -bottom-6 -right-6 opacity-5 transition-opacity duration-slow group-hover/card:opacity-10">
          <CategoryIcon className="h-28 w-28 text-ink" strokeWidth={1} />
        </div>

        <button
          type="button"
          aria-label={`Edit category ${category.name}`}
          aria-describedby={taskCount !== undefined ? taskCountId : undefined}
          // Reserve the delete control's column outside the edit hit area.
          className="relative z-10 mr-14 flex min-w-0 flex-1 items-start gap-3 rounded-lg py-5 pl-4 pr-2 text-left focus-visible:-outline-offset-2 sm:gap-4 sm:pl-5 md:mr-16 md:pr-4"
        >
          <span
            aria-hidden="true"
            className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md"
            style={{ backgroundColor: `color-mix(in srgb, ${accentColor} 12%, transparent)` }}
          >
            <CategoryIcon className="h-5 w-5" style={{ color: accentColor }} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col self-stretch">
            <span className="block truncate text-body font-semibold tracking-tight text-ink">{category.name}</span>
            {description && (
              <span className="mt-0.5 line-clamp-1 text-body-sm text-ink-muted">{description}</span>
            )}
            {taskCount !== undefined ? (
              <span className="mt-auto flex pt-3">
                <span
                  role="img"
                  aria-label={`${taskCount} open ${taskCount === 1 ? "task" : "tasks"}`}
                  className="inline-flex h-6 max-w-full items-center gap-1 whitespace-nowrap rounded-sm border border-line bg-paper-sunken px-2 text-caption font-semibold text-ink-muted transition-colors duration-fast group-hover/card:text-ink"
                >
                  <ListTodo className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
                  <span className="truncate tabular-nums">{taskCount === 0 ? "No tasks" : `${taskCount} ${taskCount === 1 ? "task" : "tasks"}`}</span>
                </span>
                <span id={taskCountId} className="sr-only">{taskCount} open {taskCount === 1 ? "task" : "tasks"}</span>
              </span>
            ) : (
              // Reserve the chip and its padding without announcing an unknown count as zero.
              <span aria-hidden="true" className="mt-auto h-9 shrink-0" />
            )}
          </span>
        </button>
      </Card>
    </motion.div>
  )
})
