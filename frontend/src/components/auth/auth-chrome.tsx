"use client"

import type { ReactNode } from "react"
import { useReducedMotion } from "framer-motion"
import { motion } from "@/components/ui/motion"
import type { LucideIcon } from "lucide-react"
import { InkCheck } from "@/components/ui/ink-check"
import { DURATION_UI, EASE_OUT_EXPO } from "@/lib/animations"
import { cn } from "@/lib/utils"

const CARD = "rounded-xl border border-line bg-paper px-5 py-6 shadow-lg sm:p-10"
const MARK = "flex h-12 w-12 animate-scale-in items-center justify-center rounded-full border border-line bg-paper-sunken text-ink sm:h-14 sm:w-14"

/**
 * The furniture every auth screen is built from: one card, one mark, one banner.
 *
 * Five screens used to carry their own copies — two of them a split screen with a dark
 * marketing panel, three of them a glass card with a colour-literal shadow and grey
 * buttons — differing by a token here and there for no reason anybody chose. Living in
 * `components/` also pulls them under the 85% coverage gate, which `src/app/**` is
 * excluded from.
 */

/**
 * The card a screen's one task happens in.
 *
 * The header (mark, title, lead) is centred and the form below it is left-aligned:
 * a centred heading tells you which room you are in, and left-aligned labels are what
 * an eye scanning down a form can follow. The title is the page's `h1` — every auth
 * screen has exactly one.
 */
export function AuthCard({
  mark,
  title,
  lead,
  children,
  footer,
  className,
}: {
  mark?: ReactNode
  title: string
  lead?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  className?: string
}) {
  return (
    <section className={cn(CARD, className)}>
      <div className="flex flex-col items-center text-center">
        {mark}
        {/* Balanced wrapping: a centred two-line heading that ends on one word ("email",
            "its way.") reads as a mistake, and these strings are short enough for the
            browser to even out. */}
        <h1
          className={cn(
            "text-balance text-title font-bold tracking-tight text-ink sm:text-display-sm",
            mark ? "mt-4 sm:mt-5" : null,
          )}
        >
          {title}
        </h1>
        {lead ? <p className="mt-2 w-full max-w-sm text-balance text-body text-ink-muted [overflow-wrap:anywhere]">{lead}</p> : null}
      </div>
      {children ? <div className="mt-6 sm:mt-8">{children}</div> : null}
      {footer ? (
        <div className="mt-6 border-t border-line pt-3 text-center text-body-sm text-ink-muted sm:mt-8 sm:pt-4">{footer}</div>
      ) : null}
    </section>
  )
}

/** Keep the same top edge while the email link's search parameters become available. */
export function AuthLinkPending() {
  return (
    <div role="status" aria-busy="true" className={cn(CARD, "skeleton-defer")}>
      <span className="sr-only">Loading link</span>
      <div className="skeleton mx-auto h-12 w-12 rounded-full sm:h-14 sm:w-14" />
      <div className="skeleton mx-auto mt-4 h-7 w-3/4 rounded-md sm:mt-5 sm:h-9" />
      <div className="skeleton mx-auto mt-3 h-4 w-5/6 rounded-sm" />
      <div className="skeleton mx-auto mt-2 h-4 w-2/3 rounded-sm" />
      <div className="skeleton mt-6 h-control-lg rounded-md sm:mt-8" />
    </div>
  )
}

/**
 * The symbol at the top of a card: a lucide icon in a quiet disc, or — for a finished
 * task — the product's drawn check, which is the one "you did this" gesture it has.
 *
 * Arrives by CSS rather than by framer-motion: a CSS animation runs from the first
 * paint, where a motion component would sit invisible in the server HTML until the
 * page hydrated and then pop in late.
 */
export function AuthMark({ icon }: { icon: LucideIcon | "check" }) {
  if (icon === "check") {
    return (
      <span aria-hidden="true" className={MARK}>
        <InkCheck size={24} />
      </span>
    )
  }
  const Icon = icon
  return (
    <span aria-hidden="true" className={MARK}>
      <Icon className="h-6 w-6" strokeWidth={1.75} />
    </span>
  )
}

/**
 * A form-level message.
 *
 * `tone="alert"` — the submit was refused and the reason belongs to no single field. It
 * carries `role="alert"` so it is actually announced: before this the refusal reached a
 * screen reader only through a toast that then disappeared, leaving nothing beside the
 * form to come back to.
 *
 * `tone="info"` — something the person asked for happened ("Sent again."), announced
 * politely.
 *
 * It arrives from BELOW, the vocabulary's "new thing arriving" vector.
 */
export function AuthBanner({ message, tone = "alert" }: { message: string | null; tone?: "alert" | "info" }) {
  const reduce = useReducedMotion() ?? false
  if (!message) return null

  return (
    <motion.p
      role={tone === "alert" ? "alert" : "status"}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DURATION_UI, ease: EASE_OUT_EXPO }}
      className={cn(
        "rounded-md border px-4 py-3 text-body-sm [overflow-wrap:anywhere]",
        tone === "alert" ? "border-alert/25 bg-alert-surface text-alert" : "border-line bg-paper-sunken text-ink-muted",
      )}
    >
      {message}
    </motion.p>
  )
}

/** Keep the link together if a narrow footer wraps onto a second line. */
export const AUTH_LINK_CLASS =
  "inline-flex min-h-control min-w-touch items-center justify-center rounded-sm font-semibold text-ink underline decoration-line-strong underline-offset-4 transition-colors duration-fast hover:decoration-ink active:text-ink-muted"
