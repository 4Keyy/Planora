"use client"

import { useLayoutEffect, useRef } from "react"
import { useReducedMotion } from "framer-motion"
import { DURATION_UI, EASE_OUT_EXPO } from "@/lib/animations"

/** Keep a single sentence in the live region, even while the slider is moving. */
export function LiveCaption({ text, className, sequence }: {
  text: string
  className: string
  sequence?: number
}) {
  const reduce = useReducedMotion()
  const line = useRef<HTMLSpanElement>(null)
  const entrance = useRef<Animation | null>(null)
  const change = sequence ?? text
  const last = useRef(change)
  useLayoutEffect(() => {
    const node = line.current
    const changed = last.current !== change
    last.current = change
    if (!node?.animate) return
    if (reduce) {
      entrance.current?.cancel()
      return
    }
    // Let the current entrance finish on rapid updates. Restarting at zero
    // opacity for each change would hide the sentence throughout a drag.
    if (!changed || entrance.current?.playState === "running") return
    entrance.current = node.animate(
      [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "translateY(0)" }],
      { duration: DURATION_UI * 1000, easing: `cubic-bezier(${EASE_OUT_EXPO.join(",")})` },
    )
  }, [change, reduce])

  return (
    <p aria-live="polite" aria-atomic="true" className={className}>
      <span className="block" ref={line}>{text}</span>
    </p>
  )
}
