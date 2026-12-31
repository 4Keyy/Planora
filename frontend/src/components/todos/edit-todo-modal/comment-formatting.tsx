"use client"

import { lazy, Suspense, useState, type ComponentType, type RefObject } from "react"
import { Bold, Code, Eye, Italic, Link2 } from "lucide-react"
import { COMMENT_MAX } from "@/lib/limits"
import styles from "./comment-markdown.module.css"

const Markdown = lazy<ComponentType<{source: string}>>(() => import("./comment-markdown").catch(() => ({
  default: function PlainFallback({ source }: { source: string }) {
    return <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{source}</span>
  },
})))

export function FormattedMessage({ source }: { source: string }) {
  return (
    <Suspense fallback={<span className={styles.note}>Loading message…</span>}>
      <Markdown source={source} />
    </Suspense>
  )
}

const actions = [
  { title: "Bold", icon: Bold, marker: "**" },
  { title: "Italic", icon: Italic, marker: "*" },
  { title: "Code", icon: Code, marker: "code" },
  { title: "Insert link", icon: Link2, marker: "link" },
]

interface FormattingProps {
  source: string
  input: RefObject<HTMLTextAreaElement | null>
  disabled: boolean
  onChange: (value: string) => void
}

export function CommentFormatting({ source, input, disabled, onChange }: FormattingProps) {
  const [preview, setPreview] = useState(false)
  const [limit, setLimit] = useState(false)

  const insert = (marker: string) => {
    const el = input.current
    if (!el || disabled) return
    const { selectionStart: start, selectionEnd: end } = el
    const raw = source.slice(start, end)
    const selection = raw.trim() || "text"
    const left = raw.slice(0, raw.length - raw.trimStart().length)
    const right = raw.trim() ? raw.slice(raw.trimEnd().length) : ""
    let opening = marker
    let closing = marker
    if (marker === "code") {
      const runs = selection.match(/`+/g) ?? []
      const delimiter = "`".repeat(Math.max(0, ...runs.map(run => run.length)) + 1)
      const pad = selection.startsWith("`") || selection.endsWith("`") ? " " : ""
      opening = delimiter + pad
      closing = pad + delimiter
    }
    const url = "https://example.org"
    const link = marker === "link"
    const caption = selection.replace(/([\\[\]])/g, "\\$1")
    const replacement = left + (link ? "[" + caption + "](" + url + ")" : opening + selection + closing) + right
    if (source.length - (end - start) + replacement.length > COMMENT_MAX) {
      setLimit(true)
      return
    }
    setLimit(false)
    el.setRangeText(replacement, start, end, "end")
    const from = start + left.length + (link ? caption.length + 3 : opening.length)
    el.focus()
    el.setSelectionRange(from, from + (link ? url.length : selection.length))
    onChange(el.value)
  }

  return (
    <>
      <div role="group" aria-label="Markdown formatting" className={styles.tools}>
        {actions.map(({ title, marker, icon: Icon }) => (
          <button key={marker} type="button" aria-label={title} title={title} disabled={disabled}
            onMouseDown={event => event.preventDefault()} onClick={() => insert(marker)}>
            <Icon size={16} aria-hidden />
          </button>
        ))}
        <button type="button" disabled={disabled} aria-pressed={preview} onClick={() => setPreview(!preview)}>
          <Eye size={15} aria-hidden /> Preview
        </button>
      </div>
      {limit && <p className={styles.note} role="status">Formatting would exceed {COMMENT_MAX} characters.</p>}
      {preview && (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard users need to scroll this constrained preview
        <div className={styles.preview} role="region" aria-label="Message preview" tabIndex={0}>
          {source.trim() ? <FormattedMessage source={source} /> : <span className={styles.note}>Write a message to preview it.</span>}
        </div>
      )}
    </>
  )
}
