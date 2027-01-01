"use client"

import { lazy, Suspense, useCallback, useEffect, useId, useState, type ComponentType, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react"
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

function wrapsSelection(before: string, after: string, opening: string, closing: string) {
  // Both actions can remove their own layer from ***bold italic***.
  if (opening.startsWith("*") && before.endsWith("***") && after.startsWith("***")) {
    opening = closing = "***"
  }
  const delimiter = opening[0]
  return before.endsWith(opening) && after.startsWith(closing)
    && !before.endsWith("\\" + opening) && !before.endsWith(delimiter + opening)
    && !after.startsWith(closing + delimiter)
}

export function CommentFormatting({ source, input, disabled, onChange }: FormattingProps) {
  const [preview, setPreview] = useState(false)
  const [blockedDraft, setBlockedDraft] = useState<string | null>(null)
  const previewId = useId()
  if (blockedDraft !== null && blockedDraft !== source) setBlockedDraft(null)

  const closePreview = useCallback(() => {
    setPreview(false)
    input.current?.focus()
  }, [input])
  const onEscape = useCallback((event: KeyboardEvent | ReactKeyboardEvent) => {
    if (!preview || event.key !== "Escape" || event.defaultPrevented) return
    if (("nativeEvent" in event ? event.nativeEvent : event).isComposing) return
    event.preventDefault()
    event.stopPropagation()
    closePreview()
  }, [closePreview, preview])

  // Each host owns its textarea. Consume Escape there before the editor or
  // dialog can discard a draft, without capturing keys in a different composer.
  useEffect(() => {
    const field = input.current
    if (!preview || !field) return
    field.addEventListener("keydown", onEscape)
    return () => field.removeEventListener("keydown", onEscape)
  }, [input, onEscape, preview])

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
    const unwrap = !link && raw === selection && wrapsSelection(source.slice(0, start), source.slice(end), opening, closing)
    const rangeStart = unwrap ? start - opening.length : start
    const rangeEnd = unwrap ? end + closing.length : end
    const replacement = unwrap ? selection
      : left + (link ? "[" + caption + "](" + url + ")" : opening + selection + closing) + right
    if (source.length - (rangeEnd - rangeStart) + replacement.length > COMMENT_MAX) {
      setBlockedDraft(source)
      el.focus()
      return
    }
    setBlockedDraft(null)
    el.setRangeText(replacement, rangeStart, rangeEnd, "end")
    const from = unwrap ? rangeStart : start + left.length + (link ? caption.length + 3 : opening.length)
    el.focus()
    el.setSelectionRange(from, from + (link ? url.length : selection.length))
    onChange(el.value)
  }

  return (
    <>
      <div role="group" aria-label="Markdown formatting" className={styles.tools}>
        {actions.map(({ title, marker, icon: Icon }) => (
          <button key={marker} type="button" aria-label={title} title={title} disabled={disabled}
            onKeyDown={onEscape}
            onMouseDown={event => event.preventDefault()} onClick={() => insert(marker)}>
            <Icon size={16} aria-hidden />
          </button>
        ))}
        <button type="button" disabled={disabled} aria-label="Preview" title="Preview" aria-pressed={preview} aria-controls={preview ? previewId : undefined}
          onKeyDown={onEscape}
          onMouseDown={event => { if (document.activeElement === input.current) event.preventDefault() }}
          onClick={() => preview ? closePreview() : setPreview(true)}>
          <Eye size={15} aria-hidden /><span>Preview</span>
        </button>
      </div>
      {blockedDraft !== null && <p className={styles.warning} role="status">Formatting would exceed {COMMENT_MAX} characters.</p>}
      {preview && (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex, jsx-a11y/no-noninteractive-element-interactions -- this named region supports keyboard scrolling and Escape returns focus to the draft
        <div className={styles.preview} id={previewId} role="region" aria-label="Message preview" tabIndex={0}
          onKeyDown={onEscape}>
          {source.trim() ? <FormattedMessage source={source} /> : <span className={styles.note}>Write a message to preview it.</span>}
        </div>
      )}
    </>
  )
}
