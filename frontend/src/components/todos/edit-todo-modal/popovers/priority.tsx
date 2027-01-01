"use client"

import { useCallback, type RefObject } from "react"
import { focusPopoverTrigger, Popover, PopoverHeader } from "../popover"
import { PRIORITY_LEVELS } from "../utils"

interface PriorityPopoverProps {
  open: boolean
  onClose: () => void
  value: string
  onChange: (key: string) => void
  containerRef: RefObject<HTMLElement | null>
  /** When true the options are shown muted and non-interactive (viewer who is not the owner). */
  readOnly?: boolean
  /** Popover alignment under the trigger. Default "left"; the page sidebar uses "center". */
  align?: "left" | "right" | "center"
  /** Render in a viewport-fixed body portal (create panel / dashboard) so it can't stretch the page. */
  portal?: boolean
}

export function PriorityPopover({ open, onClose, value, onChange, containerRef, readOnly, align = "left", portal }: PriorityPopoverProps) {
  // Portalled rows mount after positioning. A stable ref focuses the choice
  // on opening, without pulling focus back on unrelated editor updates.
  const focusChoice = useCallback((button: HTMLButtonElement | null) => {
    if (open && !readOnly) button?.focus({ preventScroll: true })
  }, [open, readOnly])
  const first = Math.max(0, PRIORITY_LEVELS.findIndex(option => option.key === value))
  const handleSelect = (key: string) => {
    if (!open || readOnly) return
    focusPopoverTrigger(containerRef)
    onChange(key)
    onClose()
  }

  return (
    <Popover open={open} onClose={onClose} label="Priority" width={300} align={align} containerRef={containerRef} portal={portal}>
      <PopoverHeader label="Priority" />
      <div data-cascade className="space-y-0.5 p-1.5">
        {PRIORITY_LEVELS.map((p, i) => {
          const isActive = value === p.key
          return (
            <button
              key={p.key}
              ref={i === first ? focusChoice : undefined}
              type="button"
              disabled={readOnly || !open}
              aria-pressed={isActive}
              aria-keyshortcuts={readOnly ? undefined : String(i + 1)}
              onClick={() => handleSelect(p.key)}
              onKeyDown={(e) => {
                if (e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat ||
                  e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !/^[1-5]$/.test(e.key)) return
                e.preventDefault()
                e.stopPropagation()
                handleSelect(PRIORITY_LEVELS[Number(e.key) - 1].key)
              }}
              aria-label={`Priority ${p.label}`}
              className="flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors duration-fast enabled:hover:bg-paper-sunken enabled:active:bg-line disabled:cursor-default aria-pressed:bg-ink aria-pressed:enabled:hover:bg-ink aria-pressed:enabled:active:bg-ink"
            >
              {/* Intensity bars */}
              <div style={{ display: "flex", alignItems: "flex-end", gap: 2, flexShrink: 0 }}>
                {Array.from({ length: 5 }).map((_, barIdx) => {
                  const filled = barIdx <= i
                  return (
                    <div
                      key={barIdx}
                      style={{
                        width: 3,
                        height: 14,
                        borderRadius: 2,
                        background: isActive
                          ? (filled ? "var(--pl-paper)" : "color-mix(in srgb, var(--pl-paper) 22%, transparent)")
                          : (filled ? "var(--pl-ink-subtle)" : "var(--pl-line)"),
                        transition: "background 120ms",
                      }}
                    />
                  )
                })}
              </div>

              {/* Label + desc */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{
                  fontSize: 14,
                  fontWeight: 700,
                  letterSpacing: "-0.01em",
                  color: isActive ? "var(--pl-paper)" : "var(--pl-ink)",
                  lineHeight: 1.2,
                }}>
                  {p.label}
                </div>
                <div style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: isActive ? "color-mix(in srgb, var(--pl-paper) 80%, transparent)" : "var(--pl-ink-muted)",
                  marginTop: 2,
                }}>
                  {p.desc}
                </div>
              </div>

              {/* Check mark */}
              {isActive && (
                <span style={{ fontSize: 12, color: "var(--pl-paper)", flexShrink: 0 }}>✓</span>
              )}
            </button>
          )
        })}
      </div>
    </Popover>
  )
}
