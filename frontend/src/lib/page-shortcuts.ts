import { isTextEntry } from "@/lib/text-entry"

/** Unmodified page shortcuts yield to editors and visible overlays. */
function canHandlePageKey(event: KeyboardEvent, closingOwnDialog = false): boolean {
  if (event.defaultPrevented || event.repeat || event.isComposing) return false
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || isTextEntry(event.target)) return false
  return closingOwnDialog || !Array.from(document.querySelectorAll(
    "[role='dialog'], [role='alertdialog'], [aria-modal='true'], [role='menu'], [role='listbox']",
  )).some(element => !element.closest("[hidden], [inert], [aria-hidden='true'], [data-state='closed']"))
}

export function canHandleCreateShortcut(event: KeyboardEvent): boolean {
  return event.code === "KeyC" && canHandlePageKey(event)
}

export function canToggleCategoryFilter(event: KeyboardEvent, open: boolean): boolean {
  return event.key.toLowerCase() === "f" && canHandlePageKey(event, open)
}
