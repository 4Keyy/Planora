"use client"

import { useCallback, useId, useRef } from "react"
import { X, Check, SlidersHorizontal, Tag } from "lucide-react"
import type { Category } from "@/types/category"
import { ICON_MAP } from "@/lib/icon-map"
import { Overlay } from "@/components/ui/overlay"

interface Props {
  isOpen: boolean
  onClose: () => void
  categories: Category[]
  selected: string[]
  onChange: (ids: string[]) => void
}

/**
 * "Choose categories" — the category filter for /tasks and /tasks/completed.
 *
 * It is an {@link Overlay}: the scrim, focus trap, Escape, scroll lock and the motion all
 * come from there. It used to carry its own copy of each, animated with a framer-motion
 * spring, and that copy flickered: framer's hand-off from the Web Animations API left the
 * dialog at its starting opacity for a frame once it had opened — the dark "Show All Tasks"
 * row blinked — and brought it back at full opacity for a frame after it had faded out on
 * close. Its own scroll lock also set `overflow` on `<body>`, which never stopped the page
 * behind it from scrolling (see `useScrollLock`).
 */
export function CategoryFilterModal({ isOpen, onClose, categories, selected, onChange }: Props) {
  const headingId = useId()
  const closeRef = useRef<HTMLButtonElement>(null)
  const allRef = useRef<HTMLButtonElement>(null)

  const toggle = useCallback((id: string) => {
    onChange(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id])
  }, [selected, onChange])

  return (
    <Overlay
      open={isOpen}
      onClose={onClose}
      labelledBy={headingId}
      hideHeader
      className="flex max-h-[90dvh] max-w-sm flex-col overflow-hidden border border-line shadow-xl"
    >
      {/* Header */}
      <div inert={!isOpen} className="flex shrink-0 items-center justify-between gap-2 border-b border-line py-2 pl-4 pr-3 sm:py-3 sm:pl-5">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-gray-900 text-paper flex items-center justify-center shadow-lg">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <h2 id={headingId} className="text-caption font-semibold text-ink uppercase tracking-wider">
            Filter Views{" "}<span className="sr-only">by category</span>
          </h2>
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors duration-fast hover:bg-paper-sunken hover:text-ink active:bg-line"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* List */}
      <div inert={!isOpen} className="custom-scrollbar min-h-0 max-h-[60dvh] overflow-y-auto overscroll-contain scroll-py-3 p-3">
        {categories.length === 0 ? (
          <div className="text-center py-10 space-y-2">
            <div className="h-10 w-10 bg-paper-sunken rounded-xl flex items-center justify-center mx-auto">
              <Tag className="h-5 w-5 text-ink-subtle" />
            </div>
            <p className="text-caption font-semibold text-ink-muted uppercase tracking-wider">No categories found</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-1">
            <button
              ref={allRef}
              type="button"
              aria-pressed={selected.length === 0}
              onClick={() => onChange([])}
              className={`flex min-h-11 min-w-0 items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-fast ${
                selected.length === 0
                  ? "bg-gray-900 text-paper shadow-lg shadow-black/10"
                  : "hover:bg-paper-sunken text-ink-muted"
              }`}
            >
              <div className={`h-2.5 w-2.5 rounded-full ring-4 ${selected.length === 0 ? "bg-paper ring-white/20" : "bg-gray-200 ring-transparent"}`} />
              <span className="text-body-sm font-bold flex-1">Show All Tasks</span>
              <Check aria-hidden className={selected.length === 0 ? "size-4 shrink-0 motion-safe:animate-scale-in" : "invisible size-4 shrink-0"} />
            </button>

            <div className="h-px bg-gray-100 my-2 mx-4" />

            {categories.map(cat => {
              const active = selected.includes(cat.id)
              const IconComponent = ICON_MAP[cat.icon ?? ""]
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggle(cat.id)}
                  className={`group/choice flex min-h-11 min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors duration-fast active:bg-accent-surface ${
                    active ? "bg-paper-sunken ring-1 ring-line" : "hover:bg-paper-sunken text-ink-muted"
                  }`}
                >
                  <div
                    className="flex size-10 shrink-0 items-center justify-center rounded-md shadow-sm motion-safe:transition-transform motion-safe:duration-fast motion-safe:group-active/choice:scale-[0.96]"
                    style={{ backgroundColor: `color-mix(in srgb, ${cat.color ?? "var(--pl-ink-subtle)"} 9%, transparent)` }}
                  >
                    {IconComponent ? (
                      <IconComponent
                        className="h-5 w-5"
                        style={{ color: cat.color ?? "var(--pl-ink-subtle)" }}
                      />
                    ) : (
                      <Tag className="h-5 w-5" style={{ color: cat.color ?? "var(--pl-ink-subtle)" }} />
                    )}
                  </div>
                  <span className={`min-w-0 flex-1 text-body-sm font-bold [overflow-wrap:anywhere] ${active ? "text-ink" : ""}`}>
                    {cat.name}
                  </span>
                  <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-paper duration-fast motion-safe:transition-[opacity,transform] ${active ? "opacity-100" : "opacity-0 motion-safe:scale-90"}`}>
                    <Check className="h-3.5 w-3.5 stroke-[3]" />
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      {selected.length > 0 && (
        <div inert={!isOpen} className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 border-t border-line bg-paper-sunken px-4 py-2">
          <span className="text-caption font-semibold text-ink-muted uppercase tracking-wider">
            {selected.length} Selected
          </span>
          <button
            type="button"
            onClick={() => {
              const next = allRef.current ?? closeRef.current
              next?.focus()
              onChange([])
            }}
            className="min-h-11 rounded-md px-2 text-caption font-semibold uppercase tracking-wider text-alert transition-colors duration-fast hover:bg-paper active:bg-line"
          >
            Reset All
          </button>
        </div>
      )}
    </Overlay>
  )
}
