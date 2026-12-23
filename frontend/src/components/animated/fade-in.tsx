"use client"

import { useContext, useMemo, useSyncExternalStore } from "react"
import {
  isMotionValue,
  isValidMotionProp,
  MotionConfig,
  MotionConfigContext,
  useReducedMotion,
  type HTMLMotionProps,
} from "framer-motion"
import { motion } from "@/components/ui/motion"
import {
  SPRING_RESPONSIVE,
  EASE_OUT_EXPO,
  TWEEN_UI,
  VARIANTS_FADE_UP,
  VARIANTS_STAGGER_ITEM,
  DURATION_UI,
  staggerContainer,
} from "@/lib/animations"

/**
 * 40ms between siblings — the list rhythm the design system specifies (§ 9.9).
 * `staggerContainer`'s own default is 80ms, which by the sixth child is already a wait.
 */
const LIST_STAGGER_S = 0.04

// The server cannot see the motion preference. Match its first frame, then let
// React remove the hidden styles without remounting children or playing an entrance.
const subscribeToHydration = () => () => {}
function ReducedDiv({ children, ...props }: HTMLMotionProps<"div">) {
  const hydrating = useSyncExternalStore(subscribeToHydration, () => false, () => true)
  const parent = useContext(MotionConfigContext)
  const domProps = Object.fromEntries(Object.entries(props).filter(([key]) => !isValidMotionProp(key)))
  // Motion resolves style (including transforms and MotionValues) even when static.
  // Only this wrapper is static. Its children keep their existing motion policy.
  return (
    <MotionConfig isStatic>
      <motion.div {...(hydrating ? props : { ...domProps, style: props.style, inherit: false })}>
        <MotionConfigContext.Provider value={parent}>
          {isMotionValue(children) ? children.get() : children}
        </MotionConfigContext.Provider>
      </motion.div>
    </MotionConfig>
  )
}

interface FadeInProps extends Omit<HTMLMotionProps<"div">, "children"> {
  children: React.ReactNode
  delay?: number
  duration?: number
  className?: string
}

/**
 * The general-purpose entrance: `VARIANTS_FADE_UP`, arriving from below. It used to take
 * a `blur` flag that animated `filter` — a property that repaints every frame and that the
 * motion laws exclude outright; nothing passed it.
 */
export function FadeIn({
  children,
  delay = 0,
  duration = DURATION_UI,
  className,
  ...props
}: FadeInProps) {
  const Wrapper = useReducedMotion() ? ReducedDiv : motion.div

  return (
    <Wrapper
      initial={VARIANTS_FADE_UP.hidden}
      animate={VARIANTS_FADE_UP.visible}
      transition={{ duration, delay, ease: EASE_OUT_EXPO }}
      className={className}
      {...props}
    >
      {children}
    </Wrapper>
  )
}

interface StaggerContainerProps {
  children: React.ReactNode
  className?: string
  staggerDelay?: number
}

export function StaggerContainer({
  children,
  className,
  staggerDelay = LIST_STAGGER_S,
}: StaggerContainerProps) {
  const containerVariants = useMemo(() => staggerContainer(staggerDelay), [staggerDelay])
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={containerVariants}
      className={className}
    >
      {children}
    </motion.div>
  )
}

export function StaggerItem({
  children,
  className,
  ...props
}: HTMLMotionProps<"div">) {
  const Wrapper = useReducedMotion() ? ReducedDiv : motion.div

  return (
    <Wrapper
      variants={VARIANTS_STAGGER_ITEM}
      transition={TWEEN_UI}
      className={className}
      {...props}
    >
      {children}
    </Wrapper>
  )
}

// Premium scale animation with spring physics
interface ScaleInProps extends Omit<HTMLMotionProps<"div">, "children"> {
  children: React.ReactNode
  delay?: number
  className?: string
}

export function ScaleIn({
  children,
  delay = 0,
  className,
  ...props
}: ScaleInProps) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{
        ...SPRING_RESPONSIVE,
        delay,
      }}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  )
}

// Slide in animation, on the default UI tween
interface SlideInProps extends Omit<HTMLMotionProps<"div">, "children"> {
  children: React.ReactNode
  direction?: "up" | "down" | "left" | "right"
  delay?: number
  className?: string
}

export function SlideIn({
  children,
  direction = "up",
  delay = 0,
  className,
  ...props
}: SlideInProps) {
  const Wrapper = useReducedMotion() ? ReducedDiv : motion.div

  const directionOffset = {
    up: { y: 20 },
    down: { y: -20 },
    left: { x: 20 },
    right: { x: -20 },
  }

  return (
    <Wrapper
      initial={{ opacity: 0, ...directionOffset[direction] }}
      animate={{ opacity: 1, x: 0, y: 0 }}
      transition={{ ...TWEEN_UI, delay }}
      className={className}
      {...props}
    >
      {children}
    </Wrapper>
  )
}
