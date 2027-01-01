"use client"

import { createElement, memo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import MarkdownIt, { type Token } from "markdown-it/browser"
import { Info } from "lucide-react"
import { COMMENT_MAX } from "@/lib/limits"
import { commentLink, type CommentLink } from "./comment-link"
import styles from "./comment-markdown.module.css"

const parser = new MarkdownIt({ html: false, linkify: true, typographer: false, maxNesting: 16 })
parser.linkify.set({ fuzzyEmail: false, fuzzyLink: true })

type Destination = CommentLink & { caption: boolean; suffix: string }
type Entry = {
  token: Token
  children: Entry[]
  link?: Destination
  taskChecked?: boolean
}

const textOf = (items: Entry[]): string => items.map(({ token, children }) =>
  children.length ? textOf(children) : token.content,
).join("")

/** Only parse tokens. Never pass parser-generated HTML or arbitrary attributes to React. */
function parseMessage(source: string): Entry[] | null {
  if (source.length > COMMENT_MAX) return null
  const root: Entry[] = []
  const stack = [root]
  const labels = new Map<string, Destination[]>()
  let count = 0

  function visit(tokens: Token[]) {
    for (const token of tokens) {
      // A small table with many empty cells can expand far beyond the source size.
      if (++count > 2048 || stack.length > 40) throw new RangeError()
      if (token.type === "inline") {
        visit(token.children ?? [])
        continue
      }
      if (token.nesting === -1) {
        stack.pop()
        const parent = stack[stack.length - 1]
        const item = parent[parent.length - 1]
        if (item.token.type === "link_open") {
          const label = textOf(item.children)
          const auto = item.token.markup === "linkify" || item.token.markup === "autolink"
          const dest = commentLink(String(item.token.attrGet("href") ?? ""), auto ? label : undefined)
          if (dest) {
            const caption = !auto && !!label.trim()
            const key = (caption ? label.trim() + " · " : "") + dest.label
            item.link = { ...dest, caption, suffix: "" }
            const group = labels.get(key) ?? []
            group.push(item.link)
            labels.set(key, group)
          }
        }
        if (item.token.type === "list_item_open") {
          const p = item.children[0]
          const first = p?.children[0]
          const marker = first?.token.type === "text" && /^\[([ xX])\]\s+/.exec(first.token.content)
          if (marker) {
            first.token.content = first.token.content.slice(marker[0].length)
            p.taskChecked = marker[1] !== " "
          }
        }
        continue
      }
      const node: Entry = { token, children: [] }
      stack[stack.length - 1].push(node)
      if (token.nesting === 1) stack.push(node.children)
    }
  }

  try {
    visit(parser.parse(source, {}))
    if (stack.length !== 1) return null
    for (const group of labels.values()) {
      if (new Set(group.map(link => link.href)).size > 1)
        group.forEach((link, index) => { link.suffix = " [" + (index + 1) + "]" })
    }
    return root
  } catch {
    return null
  }
}

function CopyAddress({ href, onKeyDown }: { href: string; onKeyDown: (event: KeyboardEvent<HTMLElement>) => void }) {
  const [status, setStatus] = useState<"idle" | "copying" | "copied" | "failed">("idle")
  const copy = async () => {
    if (status === "copying") return
    setStatus("copying")
    try {
      await navigator.clipboard.writeText(href)
      setStatus("copied")
    } catch { setStatus("failed") }
  }
  return <>
    <button type="button" onClick={copy} onKeyDown={onKeyDown} aria-disabled={status === "copying"} aria-live="polite">
      {status === "copied" ? "Copied" : status === "copying" ? "Copying…" : "Copy address"}
    </button>
    {status === "failed" && <span role="status" className={styles.warning}>Couldn’t copy. Select the address above.</span>}
  </>
}

function MessageLink({ link, children }: { link: Destination; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const label = <>{link.caption && <><bdi>{children}</bdi> · </>}<bdi dir="ltr">{link.label}</bdi>{link.suffix}</>
  const close = () => {
    toggle.current?.focus()
    setOpen(false)
  }
  const onToggle = () => {
    // WebKit can leave focus on the enclosing dialog after a pointer click.
    toggle.current?.focus({ preventScroll: true })
    setOpen(!open)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (open && event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }
  const anchor = { href: link.href, target: "_blank", rel: "noopener noreferrer nofollow ugc", onKeyDown }
  return (
    <span onBlur={event => {
      // Selecting the address by touch can blur the control without a new focus target.
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }}>
      {link.inspectFirst ? (
        <button ref={toggle} type="button" className={styles.inspect} aria-expanded={open} onClick={onToggle} onKeyDown={onKeyDown}>
          {label}
        </button>
      ) : (
        <span className={styles.destination}>
          <a {...anchor}>{label}</a>
          <button ref={toggle} type="button" className={styles.more} aria-expanded={open} onClick={onToggle} onKeyDown={onKeyDown}
            aria-label={"Inspect " + link.label + link.suffix} title="Inspect address">
            <Info size={13} aria-hidden />
          </button>
        </span>
      )}
      {open && (
        <span className={styles.address}>
          <span dir="ltr">{link.href}</span>
          <a {...anchor}>Open link</a>
          {typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function" && (
            <CopyAddress href={link.href} onKeyDown={onKeyDown} />
          )}
          <button type="button" onClick={close} onKeyDown={onKeyDown}>Close</button>
        </span>
      )}
    </span>
  )
}

const containers = new Set(["p", "strong", "em", "s", "ul", "li", "blockquote", "thead", "tbody", "tr"])

function renderEntry({ token, children, link, taskChecked }: Entry, index: number): ReactNode {
  switch (token.type) {
    case "text": return token.content
    case "softbreak":
    case "hardbreak": return <br key={index} />
    case "hr": return <hr key={index} />
    case "image": return token.content ? "[Image: " + token.content + "]" : "[External image]"
    case "code_inline": return <code key={index}>{token.content}</code>
    case "code_block":
    case "fence":
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- allow horizontal keyboard scrolling of code
      return <pre key={index} tabIndex={0}><code>{token.content}</code></pre>
  }
  const content = children.map(renderEntry)
  switch (token.type) {
    case "link_open":
      // An edited destination must not inherit inspection or clipboard state.
      return link ? <MessageLink key={index + ":" + link.href} link={link}>{content}</MessageLink> : content
    case "ordered_list_open":
      return <ol key={index} start={Number(token.attrGet("start") ?? 1)}>{content}</ol>
    case "table_open":
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- wide tables scroll independently of the timeline
      return <div key={index} role="region" aria-label="Message table" className={styles.table} tabIndex={0}>
        <table>{content}</table>
      </div>
    case "th_open":
    case "td_open": {
      const alignment = String(token.attrGet("style") ?? "").match(/^text-align:(left|center|right)$/)?.[1]
      return createElement(token.type === "th_open" ? "th" : "td", { key: index, style: { textAlign: alignment } }, content)
    }
    case "heading_open":
      return createElement(["h3", "h4", "h5"][Number(token.tag.slice(1)) - 1] ?? "h6", { key: index }, content)
  }
  if (taskChecked !== undefined) return <p key={index}>
    <input type="checkbox" disabled checked={taskChecked} aria-label={visibleText(children) || "List item"} /> {content}
  </p>
  return containers.has(token.tag) ? createElement(token.tag, { key: index }, content) : content
}

export default memo(function CommentMarkdown({ source }: { source: string }) {
  const entries = parseMessage(source)
  return <div className={styles.body}>
    {entries?.length ? entries.map(renderEntry) : <span style={{ whiteSpace: "pre-wrap" }}>{source}</span>}
  </div>
})

/** Search, replies and accessible names share the same abbreviated destinations. */
function visibleText(entries: Entry[]): string {
  function visible({ token, children, link }: Entry): string {
    if (link) {
      const caption = link.caption ? children.map(visible).join("") + " · " : ""
      return caption + link.label + link.suffix
    }
    if (token.type === "image") return token.content ? "[Image: " + token.content + "]" : "[External image]"
    if (token.type === "softbreak" || token.type === "hardbreak") return " "
    const text = children.length ? children.map(visible).join("") : token.content
    return token.block ? text + " " : text
  }
  return entries.map(visible).join("").replace(/\s+/g, " ").trim()
}

export function visibleMarkdown(source: string): string {
  const entries = parseMessage(source)
  return entries ? visibleText(entries) : ""
}
