"use client"

import { Children, useRef, type ReactNode } from "react"
import { useMotionTemplate, useReducedMotion, useScroll, useSpring, useTransform } from "framer-motion"
import { useIsPhone } from "@/components/layout/droplet"
import { motion } from "@/components/ui/motion"
import { DURATION_UI, EASE_OUT_EXPO, SPRING_LAYOUT } from "@/lib/animations"

/**
 * The scroll mechanics the landing page is built from.
 *
 * All of it is `transform` and `opacity`, which composite and therefore cannot produce a
 * layout shift — that is what makes this affordable against the route's 0.0000–0.0014 CLS
 * invariant, and it is worth restating because the repository's motion history is mostly
 * about transforms that DID cost something.
 *
 * What transforms cost is containing blocks. A transform on an ancestor silently
 * re-parents a `position: fixed` or `position: sticky` descendant — no error, no warning,
 * and on `/tasks` it once cost 16× the CLS. So nothing here may wrap the sticky nav, and
 * nothing here may wrap a non-portalled fixed control. `UndoBar` portals to
 * `document.body`, which is why the console is safe inside these.
 *
 * `MotionConfig reducedMotion="user"` does not reach a MotionValue we compute ourselves,
 * so we handle it explicitly in the components or their motion-reduce styles.
 */

/**
 * One element arriving on its own account.
 *
 * The difference between this and wrapping a whole block is the difference between a page
 * that appears and a page that assembles itself. Eight cards arriving together read as one
 * render; eight cards arriving 50ms apart read as a list being laid down.
 *
 * Capped at eight steps, per design-system § 9.9: past the eighth the delay outlasts the
 * reader's patience and the last item looks like it is loading rather than arriving.
 */
export function StaggerItem({
  children,
  index = 0,
  className,
}: {
  children: ReactNode
  index?: number
  className?: string
}) {
  const reduce = useReducedMotion() ?? false
  const delay = reduce ? 0 : Math.min(index, 8) * 0.05

  return (
    <motion.div
      className={`motion-reduce:!opacity-100 motion-reduce:!transform-none ${className ?? ""}`}
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: reduce ? 0 : DURATION_UI, ease: EASE_OUT_EXPO, delay }}
    >
      {children}
    </motion.div>
  )
}

/**
 * A band that travels sideways while the page scrolls down.
 *
 * This is the one moment on the page where the reading direction changes, and it is spent
 * on the list of things the product refuses to do — because that list is the page's most
 * unusual claim and deserves the page's most unusual movement.
 *
 * The track clips without capturing horizontal scroll. CSS switches the same markup
 * to a grid under reduced motion, including before hydration.
 */
export function HorizontalBand({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start end", "end start"],
  })

  // Hold both ends while the band is still in view. 100cqw is the track, 100% is
  // the padded row. Their difference follows resizes without measuring each frame.
  const travel = useTransform(scrollYProgress, [0.25, 0.75], [0, 1])
  // On a phone the unfaded area can be exactly one card wide. Give each card
  // a reading stop so the user doesn't have to scroll to one precise pixel.
  const phone = useIsPhone()
  const steps = Math.max(1, Children.count(children) - 1)
  const target = useTransform(travel, (v) => phone ? Math.round(v * steps) / steps : v)
  const progress = useSpring(target, {
    ...SPRING_LAYOUT,
    restDelta: 0.0001,
    restSpeed: 0.001,
  })
  const x = useMotionTemplate`calc(${progress} * min(0px, 100cqw - 100%))`

  return (
    <div ref={ref} className={`relative [container-type:inline-size] ${className ?? ""}`}>
      {/* Reserve the fade inside the row. Shrink it on phones before it can cover text. */}
      <div className="[overflow-x:clip] [--edge:clamp(0px,(100cqw-18rem)/2,3rem)] motion-safe:[mask-image:linear-gradient(to_right,transparent,black_var(--edge),black_calc(100%-var(--edge)),transparent)]">
        <motion.div
          style={{ x }}
          className="gap-6 motion-safe:flex motion-safe:w-max motion-safe:px-[var(--edge)] motion-reduce:grid motion-reduce:!transform-none sm:motion-reduce:grid-cols-2 lg:motion-reduce:grid-cols-4"
        >
          {children}
        </motion.div>
      </div>
    </div>
  )
}

/**
 * A pinned stage: the section holds still for one screen while its contents grow.
 *
 * `sticky` is on the inner stage and the transform is on the stage's CHILD wrapper —
 * never on an ancestor of the sticky node, which would re-parent it and break the pin
 * silently. That asymmetry is the whole trick, and the reason this is a component rather
 * than a pattern people re-type from memory.
 *
 * Under reduced motion the pin is dropped entirely rather than merely frozen: a
 * two-screen-tall track with a static child is a screen of blank scrolling, which is
 * worse than no effect at all.
 */
export function PinnedStage({
  children,
  /** Screens of scroll the pin lasts. Two gives one screen of travel. */
  screens = 2,
  /** How much the contents grow across the pin. Kept small; this is emphasis, not zoom. */
  to = 1.25,
  className,
}: {
  children: ReactNode
  screens?: number
  to?: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const reduce = useReducedMotion() ?? false

  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start start', 'end end'],
  })

  const rawScale = useTransform(scrollYProgress, [0, 1], [1, to])
  const scale = useSpring(rawScale, { stiffness: 110, damping: 30, mass: 0.4 })

  if (reduce) {
    return <div className={className}>{children}</div>
  }

  return (
    <div ref={ref} className={className} style={{ height: screens * 100 + "vh" }}>
      <div className="sticky top-0 flex h-screen items-center justify-center">
        <motion.div style={{ scale }}>{children}</motion.div>
      </div>
    </div>
  )
}
