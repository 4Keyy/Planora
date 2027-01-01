import { useCallback, useEffect, useEffectEvent, useState } from "react"

// Activation order survives re-renders and excludes dialogs still animating out.
const activeTraps: { container: HTMLElement; returnTo: HTMLElement | null }[] = []

// A native button can also opt out of Tab (e.g. the palette's scope chip).
// Apply the exclusions to every branch so wrapping uses the actual end stops.
const FOCUSABLE_SELECTOR =
  ':is(a[href], button, textarea, input, select, [tabindex]):not(:disabled, [type="hidden"], [tabindex^="-"])'

// An exiting view can still have layout and a responsive control can be
// display:none without a hidden attribute. Opacity is deliberate during entry.
function available(element: HTMLElement) {
  return !element.closest("[hidden], [inert]") && !element.matches(":disabled") &&
    element.checkVisibility?.({ visibilityProperty: true }) !== false
}

function tabStops(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(available)
}

/**
 * Focus management for a custom modal dialog. When `active` becomes true it remembers the element
 * that had focus, moves focus into the dialog (preferred field, first focusable, or container), and traps
 * Tab / Shift+Tab inside it; when `active` becomes false it restores focus to where it was. Pair the
 * returned ref with `role="dialog"`, `aria-modal="true"` and `tabIndex={-1}` on the same node so the
 * dialog is announced and can hold focus when it has no focusable child.
 *
 * Keeps a custom (non-Radix) modal accessible: focus can't wander to the page behind it, and a
 * keyboard / screen-reader user lands inside the dialog and returns to their trigger on close.
 * Only the top active trap owns Tab and, when supplied, the unclaimed Escape callback.
 */
export function useFocusTrap<T extends HTMLElement = HTMLElement>(
  active: boolean,
  onEscape?: () => void,
  initialFocusSelector?: string,
) {
  /**
   * A CALLBACK ref backed by state, not a `useRef`. Every modal in this product
   * mounts through `ModalPortal`, which renders null on its first pass and only
   * creates the portal after its first commit. With a `useRef` the trap's effect ran
   * one tick too early, found `ref.current === null`, and returned — and because
   * `active` never changed afterwards, it never ran again. The result was that
   * every dialog in the product had a focus trap that did nothing: focus stayed
   * on the page behind, Tab walked straight out, and focus was never returned to
   * the trigger on close.
   *
   * The hook's own tests passed throughout, because they mounted it without a
   * portal — a configuration no caller actually uses.
   *
   * Storing the node in state re-runs the effect at the moment the element
   * attaches, whenever that happens to be.
   */
  const [container, setContainer] = useState<T | null>(null)
  const ref = useCallback((node: T | null) => setContainer(node), [])
  const dismiss = useEffectEvent((event: KeyboardEvent) => {
    if (!onEscape) return
    event.preventDefault()
    event.stopPropagation()
    onEscape()
  })

  useEffect(() => {
    if (!active) return
    if (!container) return

    const focused = document.activeElement
    const trap = { container, returnTo: focused instanceof HTMLElement ? focused : null }
    activeTraps.push(trap)
    const isTop = () => activeTraps.at(-1) === trap

    // NB: do NOT filter by `offsetParent` — it is null for position:fixed nodes (modals live in
    // fixed/portal containers) in real browsers and for everything in jsdom, which would wrongly
    // empty the list. The selector already drops disabled and tabindex="-1" elements.
    const focusable = () => tabStops(container)

    // Move focus into the dialog (deferred a frame so the entrance animation has mounted children).
    const raf = requestAnimationFrame(() => {
      if (!isTop()) return
      // A click or a shortcut can reach a control before the opening frame.
      // Initial focus is only a fallback while focus is still outside.
      if (container.contains(document.activeElement)) return
      const preferred = initialFocusSelector ? container.querySelector<HTMLElement>(initialFocusSelector) : null
      const target = preferred && available(preferred) ? preferred : focusable()[0] ?? container
      target.focus()
    })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !isTop()) return
      const items = focusable()
      if (items.length === 0) {
        e.preventDefault()
        container.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const activeEl = document.activeElement
      if (e.shiftKey) {
        if (activeEl === first || activeEl === container || !container.contains(activeEl)) {
          e.preventDefault()
          last.focus()
        }
      } else if (activeEl === last || !container.contains(activeEl)) {
        e.preventDefault()
        first.focus()
      }
    }

    // A nested control can claim Escape before it reaches the dialog.
    const onBubble = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && isTop()) dismiss(event)
    }
    document.addEventListener("keydown", onKeyDown, true)
    document.addEventListener("keydown", onBubble)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener("keydown", onKeyDown, true)
      document.removeEventListener("keydown", onBubble)
      const index = activeTraps.indexOf(trap)
      const next = activeTraps[index + 1]
      activeTraps.splice(index, 1)
      if (next) {
        // The covered dialog closed first. Return past it when the next dialog closes.
        if (container.contains(next.returnTo)) next.returnTo = trap.returnTo
        return
      }

      const below = activeTraps.at(-1)?.container
      if (below && (!trap.returnTo || !below.contains(trap.returnTo) || !available(trap.returnTo))) {
        // Help can open before the lower dialog's first frame or outlive its trigger.
        const first = tabStops(below)[0]
        ;(first ?? below).focus()
      } else if (trap.returnTo?.isConnected) {
        trap.returnTo.focus()
      }
    }
  }, [active, container, initialFocusSelector])

  return ref
}
