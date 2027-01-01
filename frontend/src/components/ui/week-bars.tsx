"use client"

import Link from "next/link"
import { useState } from "react"
import { Enter, useEnterEach } from "@/components/animated/entrance"
import { UI_LOCALE } from "@/lib/datetime"
import type { WeekChart } from "@/utils/dashboard-week"
import { cn } from "@/lib/utils"

const weekday = new Intl.DateTimeFormat(UI_LOCALE, { weekday: "short", timeZone: "UTC" })
const compact = new Intl.NumberFormat(UI_LOCALE, { notation: "compact", maximumFractionDigits: 0 })

export interface WeekBarsProps {
  /** Exactly the week checked by the reader, even if midnight passes before paint. */
  chart: WeekChart
  interactive?: boolean
  inverse?: boolean
  className?: string
  /** On a page's timeline: when the first bar starts to grow. */
  entranceAt?: number
  /** False until the completions are known: the bars wait for them instead of growing twice. */
  ready?: boolean
}

export function WeekBars({ chart, className, entranceAt = 0, ready = true, interactive = false, inverse = false }: WeekBarsProps) {
  const labels = useEnterEach("text", { at: entranceAt })
  const { days } = chart
  const [tabStop, setTabStop] = useState(days.length - 1)
  const peak = Math.max(1, ...days.map((d) => d.closed))

  return (
    <div className={cn("relative flex flex-col gap-1.5", className)}>
      {/* The whole week is readable without moving through each link. */}
      <span className="sr-only">{chart.description}</span>

      <div aria-hidden="true" className="flex items-end sm:gap-1" style={{ height: inverse ? 52 : 34 }}>
        {days.map((d, i) => {
          const isLast = i === days.length - 1
          // An empty day still draws a 2px seat, so the week reads as seven days
          // rather than as however many had activity.
          const height = d.closed === 0 ? 2 : Math.max(4, Math.round((d.closed / peak) * 34))
          return (
            <Enter key={d.date} as="span" tier="chip" motion="grow" at={entranceAt} index={i} ready={ready}
              title={interactive ? undefined : d.title} className="flex h-full min-w-0 flex-1 justify-center">
              {/* Only the column enters. Its fill can reverse mid-transition on a live update,
                  including when the peak changes and the whole scale has to move. */}
              <span
                style={{ transform: `scaleY(${height / 34})` }}
                className={cn(
                  "origin-bottom transition-[transform,background-color] duration-slow ease-emphasized motion-reduce:transition-none",
                  inverse ? "w-3/5 max-w-7 rounded-sm" : "w-2.5 rounded-full",
                  inverse
                    ? d.closed === 0 ? "bg-paper/25" : d.closed === peak ? "bg-paper" : "bg-paper-subtle"
                    : d.closed === 0 ? "bg-line" : isLast ? "bg-ink" : "bg-ink-subtle",
                  d.closed > 0 && "forced-colors:border forced-colors:border-current",
                )}
              />
            </Enter>
          )
        })}
      </div>

      <div aria-hidden="true" className={cn("flex sm:gap-1", labels.className)} style={labels.style}>
        {days.map((d, i) => (
          <span
            key={d.date}
            className={cn(
              "min-w-0 flex-1 text-center text-caption font-semibold",
              inverse ? "text-paper-muted" : i === days.length - 1 ? "text-ink" : "text-ink-muted",
            )}
          >
            {weekday.format(new Date(d.date))}
          </span>
        ))}
      </div>
      {interactive && (
        <div className="absolute inset-0 grid grid-cols-7 sm:gap-1" role="group" aria-label="Closed tasks by date">
          {days.map((d, index) => (
            <Link key={d.date} href={"/insights?bucket=closedDay&date=" + d.date} prefetch={false}
              title={d.title} aria-label={d.title + " closed"} tabIndex={index === tabStop ? 0 : -1}
              onFocus={() => setTabStop(index)}
              aria-keyshortcuts="ArrowLeft ArrowRight Home End"
              onKeyDown={event => {
                if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
                const next = { ArrowRight: (index + 1) % 7, ArrowLeft: (index + 6) % 7, Home: 0, End: 6 }[event.key]
                if (next === undefined) return
                event.preventDefault()
                event.currentTarget.parentElement?.querySelectorAll("a")[next]?.focus()
              }}
              className={cn("group relative rounded-md transition-colors duration-fast motion-reduce:transition-none",
                inverse ? "hover:bg-paper/10 focus-visible:bg-paper/10 active:bg-paper/20" : "hover:bg-accent/10 focus-visible:bg-accent/10 active:bg-accent/20")}>
              {/* Reveal the count inside its column, clear of the total above and the date below. */}
              <span aria-hidden data-value={d.closed > 999 ? compact.format(d.closed) : d.closed}
                className={cn("pointer-events-none absolute inset-x-0 top-0 mx-auto grid h-[34px] w-fit min-w-7 place-items-center rounded-md px-0.5 text-caption font-semibold tabular-nums opacity-0 transition-[transform,opacity] duration-fast before:content-[attr(data-value)] group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100 motion-safe:scale-95 motion-safe:group-hover:scale-100 motion-safe:group-focus-visible:scale-100 motion-reduce:transition-none", inverse ? "-top-1 bg-paper text-ink shadow-sm" : "bg-ink text-paper")} />
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
