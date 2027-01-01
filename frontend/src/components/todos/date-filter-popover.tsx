"use client"

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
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
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const hasFilter = !!(start || end)
  const dateLabel = hasFilter ? formatDueRange(start, end) : "By date"
  const { mounted, presenceProps } = useExitPresence(open)
  useDismissHiddenAnchor(open, wrapRef, () => setOpen(false))
  const contentRef = useRef<HTMLDivElement>(null)
  // Seven 44px columns plus the calendar's padding, gaps and frame need 346px.
  const pos = useFixedPopoverPosition(open, wrapRef, panelRef, 364, "right", 16, contentRef)
  const positioned = !!pos
  const dismiss = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }, [])

  // Enter only once, even if a month change or the first date pick resizes the sheet.
  useLayoutEffect(() => {
    if (open && positioned) closeRef.current?.focus({ preventScroll: true })
  }, [open, positioned])

  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      const target = e.target as Node
      if (!wrapRef.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return
      if (e.key === "Escape") {
        e.preventDefault()
        dismiss()
        return
      }
      if (e.key !== "Tab" || !panelRef.current?.contains(document.activeElement)) return
      const buttons = panelRef.current.querySelectorAll("button:not(:disabled)")
      if (e.shiftKey && document.activeElement === buttons[0]) {
        e.preventDefault()
        dismiss()
      } else if (!e.shiftKey && document.activeElement === buttons[buttons.length - 1]) {
        // The portal is at the end of body. Let native Tab continue from the trigger.
        dismiss()
      }
    }
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("focusin", outside)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("focusin", outside)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open, dismiss])

  return (
    <div ref={wrapRef} className="relative min-w-0 sm:w-52 md:w-56 lg:w-64">
      {/* Trigger — styled to match the plate's "F to filter" pill so the calendar reads as native to
          the filter bar. Inset the border so both targets retain the full control height. */}
      <div
        className={cn(
          "flex h-11 items-center gap-1 rounded-md bg-paper-sunken ring-1 ring-inset transition-colors duration-fast",
          open ? "ring-line-strong bg-paper" : "ring-line",
        )}
      >
        <button
          ref={triggerRef}
          type="button"
          onClick={() => open ? dismiss() : setOpen(true)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={open ? panelId : undefined}
          title={hasFilter ? dateLabel : undefined}
          className={cn(
            "flex h-11 min-w-0 flex-1 items-center gap-2 rounded-md text-body-sm font-semibold text-ink-muted transition-colors duration-fast hover:bg-accent-surface hover:text-ink active:bg-line",
            hasFilter ? "px-2" : "px-3",
          )}
        >
          {!hasFilter && <CalendarSearch className="h-4 w-4 flex-shrink-0 text-ink-subtle" strokeWidth={1.8} aria-hidden="true" />}
          <span className={cn("min-w-0", hasFilter ? "text-balance text-caption leading-4 text-ink" : "truncate text-ink-muted")}>
            {dateLabel}
          </span>
          <ChevronDown
            className={cn("ml-auto h-3.5 w-3.5 flex-shrink-0 text-ink-subtle transition-transform duration-base", open && "rotate-180")}
            aria-hidden="true"
          />
        </button>
        {hasFilter && (
          <button
            type="button"
            onClick={() => { dismiss(); onClear() }}
            aria-label="Clear completion-date filter"
            className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors duration-fast hover:bg-paper hover:text-ink active:bg-line"
          >
            <X className="size-4 motion-safe:animate-scale-in" strokeWidth={2.5} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Floating calendar — overlays the grid below; never affects page height. */}
      {mounted && pos && createPortal(
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          inert={!open}
          aria-label="Filter completed tasks by completion date"
          {...presenceProps}
          className={cn("dropdown-surface dropdown-frame z-popover rounded-xl border border-line bg-paper shadow-xl shadow-black/10", pos.above && "dropdown-above")}
          style={{ position: "fixed", left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxHeight, transformOrigin: pos.transformOrigin }}
        >
          <div className="dropdown-scroll">
            <div ref={contentRef}>
              <div className="flex items-center gap-2 border-b border-line py-1 pl-4 pr-2">
                <span className="text-caption font-semibold uppercase tracking-wider text-ink-muted">Completed on</span>
                <div className="ml-auto flex items-center gap-1">
                  {hasFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!open) return
                        closeRef.current?.focus({ preventScroll: true })
                        onClear()
                      }}
                      className="min-h-11 rounded-sm px-2 text-caption font-semibold text-ink-muted transition-colors duration-fast hover:bg-paper-sunken hover:text-ink active:bg-line"
                    >
                      Clear
                    </button>
                  )}
                  <button ref={closeRef} type="button" aria-label="Close calendar" onClick={dismiss}
                    className="grid size-11 place-items-center rounded-full text-ink-muted transition-colors duration-fast hover:bg-paper-sunken hover:text-ink active:bg-line">
                    <X size={16} aria-hidden />
                  </button>
                </div>
              </div>
              <DateCalendar
                start={start}
                end={end}
                onChange={(from, to) => { if (open) onChange(from, to) }}
                autoClose={open ? dismiss : undefined}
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
