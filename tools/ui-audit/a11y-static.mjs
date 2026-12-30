#!/usr/bin/env node
/**
 * a11y-static.mjs — the accessibility checks a browser sweep structurally cannot make.
 *
 * The live matrix (live-scan.mjs) measures what is on screen, which means it only ever
 * sees the states the fixture data produces. An icon button that appears only for the
 * owner of a comment, or a control inside a menu nobody opened, is invisible to it. This
 * reads the source instead, so coverage does not depend on reaching a state.
 *
 * Three checks, each of which has caught a real defect in this codebase:
 *
 *   1. icon-only controls with no accessible name — `title` does not count: it is
 *      unannounced by several screen readers and never appears on touch.
 *   2. `onClick` on a non-interactive element without the keyboard equivalent. A
 *      handler that only stops propagation is exempt: it is not an action.
 *   3. an interactive element pulled out of the tab order with `tabIndex={-1}`.
 *
 *   node tools/ui-audit/a11y-static.mjs
 *
 * Missing names and keyboard handling fail the build. Managed focus and
 * backdrop dismissal require review in a browser.
 */

import fs from 'node:fs'
import path from 'node:path'

import { fileURLToPath } from 'node:url'

const SRC = process.argv[2] && !process.argv[2].startsWith('--')
  ? path.resolve(process.argv[2], 'src')
  : fileURLToPath(new URL('../../frontend/src/', import.meta.url))

const files = []
;(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'test') continue
      walk(p)
    } else if (/\.tsx$/.test(e.name) && !/\.test\./.test(e.name)) {
      files.push(p)
    }
  }
})(SRC)

const rel = (f) => path.relative(process.cwd(), f).replace(/\\/g, '/')
const lineOf = (src, index) => src.slice(0, index).split('\n').length

/**
 * Return the attribute text of the tag whose attributes start at `start`.
 *
 * A regex cannot do this. `<div onClick={(e) => e.stopPropagation()}>` contains a `>`
 * inside an arrow function, so `[^>]*?` truncates the attributes at `onClick={(e) =` —
 * which made an earlier version of this tool report that a handler doing nothing but
 * stopping propagation was missing its keyboard equivalent. Brace and quote depth have
 * to be tracked properly.
 */
function readTagAttrs(src, start) {
  let depth = 0
  let quote = null
  for (let i = start; i < src.length; i++) {
    const ch = src[i]

    if (quote) {
      if (ch === '\\') { i++; continue }   // escaped char inside a string
      if (ch === quote) quote = null
      continue
    }

    // Comments must be skipped BEFORE quote handling. An attribute expression can
    // contain a JS comment, and a comment can contain an apostrophe:
    //   onDoubleClick={() => { /* matching the Edit button's gating */ ... }}
    // Treating that apostrophe as a string opener swallowed the tag's real `>` and
    // ran 10,891 characters into the rest of the file, which is how this tool came
    // to report an onClick handler on a paragraph that has none.
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i)
      if (nl === -1) return null
      i = nl
      continue
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      if (end === -1) return null
      i = end + 1
      continue
    }

    if (ch === '"' || ch === "'" || ch === '`') quote = ch
    else if (ch === '{') depth++
    else if (ch === '}') depth--
    else if (ch === '>' && depth === 0) return src.slice(start, i)
  }
  return null
}

/**
 * Look for text nodes or expressions between JSX tags. A ">" in a prop or an
 * arrow function is part of the tag, not the start of a visible label.
 */
function hasTextualChildren(body) {
  for (let i = 0; i < body.length;) {
    if (/\s/.test(body[i])) { i++; continue }
    if (body[i] === '<') {
      const tag = readTagAttrs(body, i + 1)
      if (tag === null) return false
      i += tag.length + 2
      continue
    }
    if (body[i] === '{') {
      const comment = /^\{\s*\/\*[\s\S]*?\*\/\s*\}/.exec(body.slice(i))
      if (comment) { i += comment[0].length; continue }
    }
    return true
  }
  return false
}

/** `onClick={(e) => e.stopPropagation()}` performs no action — nothing to activate. */
const ONLY_STOPS_PROPAGATION =
  /onClick=\{\s*\(?\s*(?:e|ev|event)\s*\)?\s*=>\s*(?:e|ev|event)\.stopPropagation\(\)\s*\}/

const unnamed = []
const clickable = []
const removedFromTabOrder = []
const managedOptions = []

// Static evidence for a composite widget. Keep candidates in the report so a
// browser check can verify the actual focus relationship and arrow-key logic.
function hasKeyboardListbox(src) {
  const owners = new Set()
  const lists = new Set()
  for (const tag of src.matchAll(/<(?:input|div|ul)\b/g)) {
    const attrs = readTagAttrs(src, tag.index + tag[0].length)
    if (!attrs) continue
    const id = /(?:^|\s)id=(\{\w+\}|["'][\w-]+["'])/.exec(attrs)?.[1]
    if (id && /\brole=["']listbox["']/.test(attrs)) lists.add(id)
    const target = /\baria-controls=(\{\w+\}|["'][\w-]+["'])/.exec(attrs)?.[1]
    if (target && /\brole=["']combobox["']/.test(attrs) &&
        /\baria-activedescendant=/.test(attrs) && /\bonKeyDown=/.test(attrs)) owners.add(target)
  }
  return [...owners].some(id => lists.has(id))
}

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8')
  const managed = src.includes('aria-activedescendant') && hasKeyboardListbox(src)

  // ── 1. icon-only controls with no accessible name ────────────────────────
  for (const m of src.matchAll(/<button\b/g)) {
    const attrs = readTagAttrs(src, m.index + m[0].length)
    if (attrs === null) continue
    if (/aria-label|aria-labelledby/.test(attrs)) continue
    const bodyStart = m.index + m[0].length + attrs.length + 1
    const close = src.indexOf('</button>', bodyStart)
    if (close === -1) continue
    const body = src.slice(bodyStart, close)
    if (hasTextualChildren(body)) continue
    if (!/<[A-Z]/.test(body)) continue                 // a capitalised child is an icon
    unnamed.push({
      file: rel(file),
      line: lineOf(src, m.index),
      titleOnly: /\btitle=/.test(attrs),
      snippet: body.replace(/\s+/g, ' ').trim().slice(0, 70),
    })
  }

  // ── 2. onClick on a non-interactive element ──────────────────────────────
  for (const m of src.matchAll(/<(div|span|li|p|section|article|td|tr)\b/g)) {
    const tag = m[1]
    const attrs = readTagAttrs(src, m.index + m[0].length)
    if (attrs === null) continue
    if (!/\bonClick=/.test(attrs)) continue
    if (ONLY_STOPS_PROPAGATION.test(attrs)) continue
    const hasRole = /\brole=/.test(attrs)
    const hasTab = /\btabIndex=/.test(attrs)
    const hasKey = /\bonKeyDown=|\bonKeyUp=|\bonKeyPress=/.test(attrs)
    if (hasRole && hasTab && hasKey) continue
    if (managed && /\brole=["']option["']/.test(attrs) && /\baria-selected=/.test(attrs) && /\sid=/.test(attrs)) {
      managedOptions.push({ file: rel(file), line: lineOf(src, m.index) })
      continue
    }
    clickable.push({
      file: rel(file),
      line: lineOf(src, m.index),
      tag,
      missing: [!hasRole && 'role', !hasTab && 'tabIndex', !hasKey && 'key handler'].filter(Boolean),
      // A full-screen overlay that closes on click is the one legitimate shape here:
      // Escape is the keyboard equivalent, and a focusable backdrop would be worse —
      // a screen reader would announce a viewport-sized button.
      looksLikeBackdrop: /fixed inset-0/.test(attrs) ||
        (/\baria-hidden=["']true["']/.test(attrs) && /\bbackdrop-surface absolute inset-0\b/.test(attrs)),
    })
  }

  // ── 3. interactive elements pulled out of the tab order ──────────────────
  for (const m of src.matchAll(/<(button|a)\b/g)) {
    const attrs = readTagAttrs(src, m.index + m[0].length)
    if (attrs === null) continue
    if (!/\btabIndex\s*=\s*(?:\{\s*-1\s*\}|["']-1["'])/.test(attrs)) continue
    removedFromTabOrder.push({ file: rel(file), line: lineOf(src, m.index), tag: m[1] })
  }
}

const realClickable = clickable.filter((c) => !c.looksLikeBackdrop)
const backdrops = clickable.filter((c) => c.looksLikeBackdrop)

console.log(`\nfiles scanned: ${files.length}\n`)

console.log(`icon-only controls with no accessible name: ${unnamed.length}`)
for (const u of unnamed) {
  console.log(`  ${u.file}:${u.line}${u.titleOnly ? '  (title= only — not an accessible name)' : ''}`)
  console.log(`    ${u.snippet}`)
}

console.log(`\nonClick on a non-interactive element: ${realClickable.length}`)
for (const c of realClickable) console.log(`  ${c.file}:${c.line}  <${c.tag}> missing ${c.missing.join(', ')}`)

console.log(`\nclick-to-dismiss backdrops (need Escape, not a role): ${backdrops.length}`)
for (const c of backdrops) console.log(`  ${c.file}:${c.line}`)

console.log(`\ntab order review (verify managed focus and keyboard alternatives): ${removedFromTabOrder.length}`)
for (const t of removedFromTabOrder) console.log(`  ${t.file}:${t.line}  <${t.tag}>`)

console.log(`\ncombobox keyboard review, managed options: ${managedOptions.length}`)
for (const option of managedOptions) console.log(`  ${option.file}:${option.line}`)

const failures = unnamed.length + realClickable.length
const advisory = backdrops.length + removedFromTabOrder.length + managedOptions.length
console.log('\n' + failures + ' blocking issue(s), ' + advisory + (advisory === 1 ? ' advisory.' : ' advisories.'))
process.exit(failures ? 1 : 0)
