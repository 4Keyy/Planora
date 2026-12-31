"use client"

import Link from "next/link"
import { useState } from "react"
import { useReducedMotion } from "framer-motion"
import { motion } from "@/components/ui/motion"
import { useEnter, useEnterEach } from "@/components/animated/entrance"
import { DURATION_SLOW, EASE_OUT_EXPO } from "@/lib/animations"
import type { WeekChart } from "@/utils/dashboard-week"
import { cn } from "@/lib/utils"

export interface WeekBarsProps {
  /** Exactly the week checked by the reader, even if midnight passes before paint. */
  chart: WeekChart
  interactive?: boolean
  className?: string
  /** On a page's timeline: when the first bar starts to grow. */
  entranceAt?: number
  /** False until the completions are known: the bars wait for them instead of growing twice. */
  ready?: boolean
}

export function WeekBars({ chart, className, entranceAt = 0, ready = true, interactive = false }: WeekBarsProps) {
  const labels = useEnterEach("text", { at: entranceAt })
  const { days } = chart
  const [tabStop, setTabStop] = useState(days.length - 1)
  const peak = Math.max(1, ...days.map((d) => d.closed))

  return (
    <div className={cn("relative flex flex-col gap-1.5", className)}>
      {/*
       * One accessible sentence for the whole chart. Seven separately-labelled bars
       * would make a screen-reader user tab through a week of numbers to learn
       * something a sighted user takes in at a glance.
       */}
      <span className="sr-only">{chart.description}</span>

      <div aria-hidden="true" className="flex items-end gap-1" style={{ height: 34 }}>
        {days.map((d, i) => {
          const isLast = i === days.length - 1
          // An empty day still draws a 2px seat, so the week reads as seven days
          // rather than as however many had activity.
          const height = d.closed === 0 ? 2 : Math.max(4, Math.round((d.closed / peak) * 34))
          return (
            <span key={d.date} title={interactive ? undefined : d.title} className="flex h-full min-w-0 flex-1 items-end justify-center">
              {/* Keyed by its height: a bar whose day changes grows again to its new height
                  rather than jumping to it. The week's numbers usually arrive after the bars
                  are drawn, and this way they arrive as growth. */}
              <Bar
                key={height}
                height={height}
                index={i}
                entranceAt={entranceAt}
                ready={ready}
                // A 10px bar centred in its day's column, not the column's full width: seven
                // full-width blocks read as a slab with one lump in it when a single day had
                // activity; seven slim bars read as a week.
                className={cn(
                  "w-2.5 origin-bottom rounded-full",
                  d.closed === 0 ? "bg-line" : isLast ? "bg-ink" : "bg-ink-subtle",
                  d.closed > 0 && "forced-colors:border forced-colors:border-current",
                )}
              />
            </span>
          )
        })}
      </div>

      <div aria-hidden="true" className={cn("flex gap-1", labels.className)} style={labels.style}>
        {days.map((d, i) => (
          <span
            key={d.date}
            className={cn(
              "flex-1 text-center text-caption font-semibold",
              i === days.length - 1 ? "text-ink" : "text-ink-muted",
            )}
          >
            {d.label}
          </span>
        ))}
      </div>
      {interactive && (
        <div className="absolute inset-0 grid grid-cols-7 gap-1" role="group" aria-label="Closed tasks by date">
          {days.map((d, index) => (
            <Link key={d.date} href={"/insights?bucket=closedDay&date=" + d.date} prefetch={false}
              title={d.title} aria-label={d.title + " closed"} tabIndex={index === tabStop ? 0 : -1}
              onFocus={() => setTabStop(index)}
              aria-keyshortcuts="ArrowLeft ArrowRight Home End"
              onKeyDown={event => {
                if (event.altKey || event.metaKey || event.ctrlKey) return
                const next = { ArrowRight: (index + 1) % 7, ArrowLeft: (index + 6) % 7, Home: 0, End: 6 }[event.key]
                if (next === undefined) return
                event.preventDefault()
                event.currentTarget.parentElement?.querySelectorAll("a")[next]?.focus()
              }}
              className="group relative rounded-md transition-colors duration-fast hover:bg-accent/10 focus-visible:bg-accent/10">
              <span aria-hidden data-value={d.closed}
                className="pointer-events-none absolute bottom-full left-1/2 z-10 -translate-x-1/2 rounded-md bg-ink px-2 py-1 text-caption font-semibold tabular-nums text-paper opacity-0 transition-opacity duration-fast before:content-[attr(data-value)] group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none" />
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

function Bar({ height, index, entranceAt, ready, className }: {
  height: number
  index: number
  entranceAt: number
  ready: boolean
  className: string
}) {
  const reduce = useReducedMotion() ?? false
  // On a page's timeline the bar grows with the page; anywhere else it animates itself.
  const entrance = useEnter("chip", { at: entranceAt, index, motion: "grow", ready })
  if (entrance.className) {
    return <span className={cn(className, "block", entrance.className)} style={{ ...entrance.style, height }} />
  }
  return (
    <motion.span
      className={className}
      style={{ height }}
      initial={reduce ? false : { scaleY: 0 }}
      animate={{ scaleY: 1 }}
      // Left to right, the direction the week ran.
      transition={{ duration: DURATION_SLOW, ease: EASE_OUT_EXPO, delay: reduce ? 0 : index * 0.04 }}
    />
  )
}
