"use client"

import { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { AnimatePresence, useReducedMotion } from "framer-motion"
import { motion } from "@/components/ui/motion"
import { TWEEN_FAST } from "@/lib/animations"
import { CalendarSearch, ChevronDown, X } from "lucide-react"
import { useExitPresence } from "@/hooks/use-exit-presence"
import { useDismissHiddenAnchor } from "@/hooks/use-dismiss-hidden-anchor"
import { useFixedPopoverPosition } from "@/hooks/use-fixed-popover-position"
import { cn } from "@/lib/utils"
import { DateCalendar } from "./edit-todo-modal/popovers/date"
import { formatDueRange } from "./edit-todo-modal/utils"

interface DateFilterPopoverProps {
  /** START of the completion window (YYYY-MM-DD or ""). Empty for a single-day filter. */
  start: string
  /** END / single day of the completion window (YYYY-MM-DD or ""). */
  end: string
  /** Commit a new window. Mirrors DateCalendar's contract. */
  onChange: (start: string | null, end: string | null) => void
  /** Wipe the window entirely. */
  onClear: () => void
}

/**
 * Completion-date filter rendered as a compact trigger that lives *inside* the QuickFilter plate
 * and opens its calendar as a floating popover.
 *
 * Why a popover and not an inline collapse: the calendar must never push the page down or grow the
 * filter plate. The trigger is the same height as the plate's other controls, and the calendar is
 * fixed in a portal so it stays within the viewport without reflowing the grid. It unfolds
 * out of the trigger's edge with the product's shared dropdown motion (`.dropdown-surface`),
 * closes on outside-click / Escape, and honours prefers-reduced-motion.
 */
export function DateFilterPopover({ start, end, onChange, onClear }: DateFilterPopoverProps) {
  const reduce = useReducedMotion()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const hasFilter = !!(start || end)
  const { mounted, presenceProps } = useExitPresence(open)
  useDismissHiddenAnchor(open, wrapRef, () => setOpen(false))
  const contentRef = useRef<HTMLDivElement>(null)
  const pos = useFixedPopoverPosition(open, wrapRef, panelRef, 320, "right", 16, contentRef)

  // Dismiss on outside pointer-down and Escape. Capture phase so a click that also lands on another
  // interactive element still closes the popover first. Only wired while open to stay cheap.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!wrapRef.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    document.addEventListener("keydown", onKeyDown, true)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true)
      document.removeEventListener("keydown", onKeyDown, true)
    }
  }, [open])

  return (
    <div ref={wrapRef} className="relative">
      {/* Trigger — styled to match the plate's "F to filter" pill so the calendar reads as native to
          the filter bar. Inset the border so both targets retain the full control height. */}
      <div
        className={cn(
          "flex h-11 items-center gap-1 rounded-md bg-paper-sunken ring-1 ring-inset transition-colors duration-fast",
          open ? "ring-line-strong bg-paper" : "ring-line",
        )}
      >
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={panelId}
          className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-3 text-body-sm font-semibold text-ink-muted transition-colors duration-fast hover:text-ink active:bg-line sm:max-w-44 md:max-w-[220px]"
        >
          <CalendarSearch className="h-4 w-4 flex-shrink-0 text-ink-subtle" strokeWidth={1.8} aria-hidden="true" />
          <span className={cn("truncate", hasFilter ? "text-ink" : "text-ink-muted")}>
            {hasFilter ? formatDueRange(start, end) : "By date"}
          </span>
          <ChevronDown
            className={cn("ml-auto h-3.5 w-3.5 flex-shrink-0 text-ink-subtle transition-transform duration-base", open && "rotate-180")}
            aria-hidden="true"
          />
        </button>
        <AnimatePresence initial={false}>
          {hasFilter && (
            <motion.button
              type="button"
              onClick={onClear}
              aria-label="Clear completion-date filter"
              initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
              transition={TWEEN_FAST}
              className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors duration-fast hover:bg-paper hover:text-ink active:bg-line"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* Floating calendar — overlays the grid below; never affects page height. */}
      {mounted && pos && createPortal(
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="Filter completed tasks by completion date"
          {...presenceProps}
          className={cn("dropdown-surface dropdown-frame z-popover rounded-xl border border-line bg-paper shadow-xl shadow-black/10", pos.above && "dropdown-above")}
          style={{ position: "fixed", left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxHeight, transformOrigin: pos.transformOrigin }}
        >
          <div className="dropdown-scroll">
            <div ref={contentRef}>
              <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
                <span className="text-caption font-semibold uppercase tracking-wider text-ink-muted">Completed on</span>
                {hasFilter && (
                  <button
                    type="button"
                    onClick={onClear}
                    className="touch-target rounded text-caption font-semibold uppercase tracking-wider text-ink-muted transition-colors duration-fast hover:text-ink"
                  >
                    Clear
                  </button>
                )}
              </div>
              <DateCalendar
                start={start}
                end={end}
                onChange={onChange}
                autoClose={() => setOpen(false)}
                headless
                hideQuickPicks
              />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
