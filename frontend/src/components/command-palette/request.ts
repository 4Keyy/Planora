import type { OriginRect } from "@/lib/shared-origin"

/** Opens the palette from a control — the search button in the app bar. */
export const OPEN_PALETTE_EVENT = "planora:open-palette"

export interface PaletteRequest {
  /** Where the control that asked sits: the palette grows out of it and folds back into it. */
  origin?: OriginRect
  /** The control itself, measured again on close: the bar may have condensed meanwhile. */
  from?: HTMLElement
}

/** Opens the palette, growing it out of `from` when one is given. */
export function requestPalette(from?: HTMLElement | null): void {
  const origin = rectOf(from)
  window.dispatchEvent(
    new CustomEvent<PaletteRequest>(OPEN_PALETTE_EVENT, { detail: { origin: origin ?? undefined, from: origin ? from ?? undefined : undefined } }),
  )
}

export function rectOf(element: Element | null | undefined): OriginRect | null {
  const rect = element?.getBoundingClientRect()
  return rect && rect.width > 0 && rect.height > 0
    ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height }
    : null
}

/**
 * K for the palette — also on a Cyrillic or Greek layout, where the same key
 * types "л" or "κ". A Latin layout that puts another letter there (Dvorak) keeps
 * that letter's meaning: `code` only decides when `key` is not a Latin letter.
 */
function isPaletteKey(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase()
  return key === "k" || (!/^[a-z]$/.test(key) && event.code === "KeyK")
}

const PREPARE_EVENT = "planora:prepare-palette"

export function requestPreparation() {
  window.dispatchEvent(new Event(PREPARE_EVENT))
}

export function listenForPalette(
  open: (request: PaletteRequest, toggle: boolean) => void,
  prepare?: () => void,
  pendingKey?: (event: KeyboardEvent) => void,
) {
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || !isPaletteKey(event)) {
      return pendingKey?.(event)
    }
    event.preventDefault()
    if (event.repeat) return
    // Opening search dismisses the bar's disclosure. Save its trigger for
    // focus restoration, since the current row will no longer be mounted.
    const popup = document.activeElement?.closest("header .dropdown-surface[id]")
    if (popup) document.querySelector<HTMLElement>(`[aria-controls="${popup.id}"]`)?.focus({ preventScroll: true })
    open({}, true)
  }
  const onRequest = (event: Event) => open((event as CustomEvent<PaletteRequest>).detail ?? {}, false)
  window.addEventListener("keydown", onKey, true)
  window.addEventListener(OPEN_PALETTE_EVENT, onRequest)
  if (prepare) window.addEventListener(PREPARE_EVENT, prepare)
  return () => {
    window.removeEventListener("keydown", onKey, true)
    window.removeEventListener(OPEN_PALETTE_EVENT, onRequest)
    if (prepare) window.removeEventListener(PREPARE_EVENT, prepare)
  }
}
