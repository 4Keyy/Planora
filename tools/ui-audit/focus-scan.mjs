#!/usr/bin/env node
/**
 * focus-scan.mjs — reached focus stops and the project's 3:1 indicator contrast floor.
 *
 * "Has a focus indicator" and "has a focus indicator you can see" are different
 * questions, and only the second one matters. Two idioms in this codebase produced
 * an indicator that measured as present and rendered as nothing:
 *
 *   - Tailwind's `outline-none` does NOT remove an outline. It sets
 *     `2px solid transparent`, which beats the deliberately zero-specificity
 *     `:where(...):focus-visible` rule in globals.css.
 *   - an inline `outline: "none"` beats the stylesheet outright.
 *
 * Both shipped. The auth inputs across all six auth routes, seven text controls in
 * the branch editor, and every Button variant's ring (1.12:1 to 2.10:1 against
 * white, below the project's 3:1 floor) were all invisible or near-invisible while the
 * live matrix reported them as passing, because it recorded the outline STRING.
 *
 * So this measures contrast: the indicator colour composited over paper, against
 * paper, by the WCAG relative-luminance formula. Anything under 3:1 is reported.
 *
 *   node tools/ui-audit/focus-scan.mjs
 *
 * Exits non-zero when any focus stop lacks a qualifying indicator.
 */
import { createRequire } from 'node:module'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium } = require('playwright')
const option = (flag, fallback) => {
  const index = process.argv.indexOf(flag)
  if (index < 0) return fallback
  const value = process.argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`)
  return value
}
const base = new URL(option('--base', process.env.E2E_FRONTEND_URL || 'http://127.0.0.1:3200'))
if (!['http:', 'https:'].includes(base.protocol)) throw new Error('The frontend base must use HTTP or HTTPS')
const { installMockApi, MOCK_TASK_ID } = await import(
  new URL('./mock-api.mjs', import.meta.url).href
)

// Runs in the page. Defined as a real function so no escaping is involved.
const probe = (visited) => {
  const el = document.activeElement
  if (!el || el === document.body) return null
  if (visited.has(el)) return { repeated: true }
  visited.add(el)
  const s = getComputedStyle(el)

  const alpha = (colour) => {
    const open = (colour || '').indexOf('(')
    if (open === -1) return colour && colour !== 'transparent' ? 1 : 0
    const parts = colour.slice(open + 1, colour.indexOf(')')).split(',').map((v) => parseFloat(v))
    return parts.length > 3 ? parts[3] : 1
  }

  // Measure the project's contrast floor; this is not a full WCAG conformance check.
  const rgb = (c) => {
    const open = (c || '').indexOf('(')
    if (open === -1) return [255, 255, 255]
    return c.slice(open + 1, c.indexOf(')')).split(',').slice(0, 3).map((v) => parseFloat(v))
  }
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  // Composited over white — the page ground everywhere an indicator is drawn here.
  const over = (c) => {
    const a = alpha(c), [r, g, b] = rgb(c)
    return [r * a + 255 * (1 - a), g * a + 255 * (1 - a), b * a + 255 * (1 - a)]
  }
  const ratioToPaper = (c) => {
    const l = lum(over(c)), w = lum([255, 255, 255])
    const [hi, lo] = l > w ? [l, w] : [w, l]
    return (hi + 0.05) / (lo + 0.05)
  }

  const outlineVisible =
    s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 && ratioToPaper(s.outlineColor) >= 3

  const shadowColours = (s.boxShadow || '').split('rgb').slice(1).map((c) => 'rgb' + c)
  const shadowVisible = s.boxShadow !== 'none' && shadowColours.some((c) => ratioToPaper(c) >= 3)

  // Text fields draw focus on their own shape (globals.css, "Field focus"): the create
  // panel's left rule, the quick-capture pill's edge, a boxed field's border. Read the
  // colour that shape has NOW, while the field holds focus, so a resting grey edge
  // (1.26:1) still fails. The rule is ink at rest too — it hides by scaleY(0) — so it
  // counts only once it is drawn.
  const rule = el.closest('.field-rule')
  const shell = el.closest('.field-shell')
  const ruleAfter = rule ? getComputedStyle(rule, '::after') : null
  const ruleDrawn = ruleAfter !== null && ruleAfter.transform !== 'none' && new DOMMatrixReadOnly(ruleAfter.transform).d > 0.95
  const shapeColour = rule
    ? (ruleDrawn ? ruleAfter.backgroundColor : null)
    : shell
      ? getComputedStyle(shell).borderTopColor
      : el.classList.contains('field-box')
        ? s.borderTopColor
        : null
  const shapeVisible = shapeColour !== null && ratioToPaper(shapeColour) >= 3

  // A stop nobody can see is a failure whatever its indicator: focus inside an inert or
  // aria-hidden subtree, an invisible element, or one clipped to nothing by an ancestor.
  const box = el.getBoundingClientRect()
  const hiddenStop =
    el.closest('[inert], [aria-hidden="true"]') !== null ||
    (typeof el.checkVisibility === 'function' && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) ||
    box.width < 1 || box.height < 1

  const label =
    el.getAttribute('aria-label') ||
    (el.labels && el.labels[0] && el.labels[0].textContent) ||
    el.textContent ||
    el.getAttribute('placeholder') ||
    el.tagName

  return {
    name: String(label).trim().slice(0, 34),
    tag: el.tagName.toLowerCase(),
    ok: !hiddenStop && (outlineVisible || shadowVisible || shapeVisible),
  }
}

const routes = [
  [`/branch/${MOCK_TASK_ID}`, 'Book the flights for the spring trip'],
  ['/dashboard', /open tasks?\./],
  ['/tasks', 'Book the flights for the spring trip'],
  ['/categories', 'Household'],
  ['/profile', 'Audit Reviewer'],
]

function assertRoute(page, target) {
  const actual = new URL(page.url())
  if (actual.origin !== target.origin || actual.pathname !== target.pathname)
    throw new Error('unexpected route ' + actual.pathname)
}

async function inspect(page, path, readyText) {
  const target = new URL(path, base)
  const response = await page.goto(target.href, { waitUntil: 'domcontentloaded' })
  assertRoute(page, target)
  if (!response?.ok()) throw new Error('navigation status ' + response?.status())
  await page.locator('#main').getByText(readyText).first().waitFor({ timeout: 10000 })
  await page.evaluate(async () => { await document.fonts.ready })
  assertRoute(page, target)

  const visited = await page.evaluateHandle(() => new WeakSet())
  const invisible = []
  let stops = 0
  try {
    // At the end Chromium normally hands Tab to the browser. A trapped loop or a
    // continually growing list is an incomplete scan, not a clean result.
    while (stops < 500) {
      await page.keyboard.press('Tab')
      // Field borders take up to 220 ms to reach their final colour.
      await page.waitForTimeout(350)
      assertRoute(page, target)
      const stop = await page.evaluate(probe, visited)
      if (!stop) {
        if (!stops) throw new Error('no focus stops')
        return { stops, invisible }
      }
      if (stop.repeated) throw new Error(`focus cycle after ${stops} stops`)
      stops++
      if (!stop.ok) invisible.push(`${stop.tag} "${stop.name}"`)
    }
    throw new Error('focus traversal reached the 500-stop safety limit')
  } finally {
    await visited.dispose()
  }
}

const browser = await chromium.launch({ channel: option('--channel', undefined) })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await installMockApi(context, { dataset: 'rich' })
  let grandTotal = 0
  let incomplete = 0
  for (const [path, readyText] of routes) {
    const page = await context.newPage()
    try {
      const { stops, invisible } = await inspect(page, path, readyText)
      grandTotal += invisible.length
      console.log(`${path.padEnd(18)} ${String(stops).padStart(3)} focus stops, ${invisible.length} with no visible indicator`)
      for (const label of [...new Set(invisible)].slice(0, 6)) console.log('    ' + label)
    } catch (error) {
      incomplete++
      console.error(path, 'incomplete:', error.message)
    } finally {
      await page.close()
    }
  }

  console.log(`\ntotal invisible focus indicators: ${grandTotal}, incomplete routes: ${incomplete}`)
  if (grandTotal || incomplete) process.exitCode = 1
} finally {
  await browser.close()
}
