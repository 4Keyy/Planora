import type { KeyboardEvent, ReactNode } from "react"
import { cn } from "@/lib/utils"

// Keep a closing chart out of keyboard navigation from the first frame.
export function Disclosure({ id, open, children }: { id: string; open?: boolean; children: ReactNode }) {
  return (
    <div id={id} inert={!open} aria-hidden={!open}
      className={cn("grid transition-[grid-template-rows,opacity] duration-base motion-reduce:transition-none",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
      <div className="min-h-0 min-w-0 overflow-hidden">{children}</div>
    </div>
  )
}

export function chartKey(event: KeyboardEvent<HTMLButtonElement>, current: number, length: number, columns?: number) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
  let next: number
  switch (event.key) {
    case "ArrowRight": next = current + 1; break
    case "ArrowLeft": next = current - 1; break
    case "ArrowUp": if (!columns) return; next = current - columns; break
    case "ArrowDown": if (!columns) return; next = current + columns; break
    case "Home": next = 0; break
    case "End": next = length - 1; break
    default: return
  }
  event.preventDefault()
  const index = (next + length) % length
  event.currentTarget.parentElement?.querySelectorAll("button")[index]?.focus()
  return index
}

// The indicator travels underneath equal-width controls. Focus and hit areas never move.
export function SegmentMarker({ index, count }: { index: number; count: 2 | 3 }) {
  return (
    <span aria-hidden className="pointer-events-none absolute inset-1">
      <span className="block h-full rounded-full bg-paper shadow-sm transition-transform duration-base motion-reduce:transition-none"
        style={{ width: 100 / count + "%", transform: "translateX(" + index * 100 + "%)" }} />
    </span>
  )
}
