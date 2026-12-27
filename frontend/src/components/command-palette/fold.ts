import { morphAt, type Morph } from "@/hooks/use-origin-morph"
import { EASE_STANDARD } from "@/lib/animations"

/** The document timeline can finish a fold while JS frames are suspended.
 * Cancelling returns the visible progress for the next opening spring. */
export function foldPalette(panel: HTMLElement, morph: Morph, start: number, duration: number, done: () => void) {
  const child = panel.firstElementChild
  if (!child || !panel.animate || !child.animate) return

  // Translation and scale vary linearly. Sample the reciprocal scale and
  // elliptical radius every 2% of the fold. A drop needs just two poses.
  const surface: Keyframe[] = []
  const content: Keyframe[] = []
  const steps = morph.grow ? 50 : 1
  for (let i = steps; i >= 0; i--) {
    const pose = morphAt(start * i / steps, morph)
    surface.push({
      transform: `translate(${pose.x}px, ${pose.y}px) scale(${pose.sx}, ${pose.sy})`,
      borderRadius: pose.radius,
      opacity: pose.opacity,
    })
    if (morph.grow) content.push({
      transform: `scale(${pose.contentScaleX}, ${pose.contentScaleY})`,
      opacity: pose.contentOpacity,
    })
  }
  const options = { duration, easing: `cubic-bezier(${EASE_STANDARD})`, fill: "both" as const }
  const fold = panel.animate(surface, options)
  const inner = morph.grow ? child.animate(content, options) : null
  // A busy tab can report the timestamp of a much older frame. Anchor
  // both animations to the actual start of the exit, before the next paint.
  const startTime = performance.now()
  fold.startTime = startTime
  if (inner) inner.startTime = startTime
  // The document clock itself can freeze while timers keep running. Land
  // both layers before the presence fallback removes a half-visible panel.
  const deadline = window.setTimeout(() => {
    inner?.finish()
    fold.finish()
    finish()
  }, duration)
  function finish() {
    window.clearTimeout(deadline)
    fold.onfinish = null
    // Keep the endpoint until React detaches the panel.
    if (panel.isConnected) fold.commitStyles?.()
    done()
  }
  fold.onfinish = finish
  return () => {
    window.clearTimeout(deadline)
    const remaining = 1 - (fold.effect?.getComputedTiming().progress ?? 0)
    fold.onfinish = null
    fold.cancel()
    inner?.cancel()
    return start * remaining
  }
}
