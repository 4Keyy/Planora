#!/usr/bin/env node
// Measure the actual surface and control together. Sampling forces layout, so keep these
// checks separate from the passive timing series in search-timing.mjs.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { installFrameGate } from './frame-gate.mjs'
import { installMockApi } from './mock-api.mjs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:3200' },
  channel: { type: 'string' },
  interrupt: { type: 'boolean', default: false },
  stall: { type: 'boolean', default: false },
  resize: { type: 'boolean', default: false },
} })
const base = new URL(values.base)
assert.equal(base.protocol, 'http:')
assert.equal(base.hostname, '127.0.0.1')
assert.ok([values.interrupt, values.stall, values.resize].filter(Boolean).length <= 1, 'Run motion modes separately')

function watchExit(panel, button) {
  const rows = window.exitSamples = []
  const start = panel.getBoundingClientRect()
  function measure() {
    if (!panel.isConnected) return
    const a = panel.getBoundingClientRect()
    const b = button.getBoundingClientRect()
    const dx = a.x - b.x + (a.width - b.width) / 2
    const dy = a.y - b.y + (a.height - b.height) / 2
    rows.push({
      opacity: Number(getComputedStyle(panel).opacity),
      scrollY: window.scrollY,
      viewport: window.innerWidth,
      locked: document.documentElement.style.overflow === 'hidden',
      center: Math.hypot(dx, dy),
      size: Math.max(Math.abs(a.width - b.width), Math.abs(a.height - b.height)),
      drift: Math.max(Math.abs(a.left - start.left), Math.abs(a.top - start.top),
        Math.abs(a.width - start.width), Math.abs(a.height - start.height)),
      dx, dy,
    })
  }
  const observer = new MutationObserver(measure)
  observer.observe(panel, { attributes: true, attributeFilter: ['style'] })
  function tick() {
    if (!panel.isConnected) return observer.disconnect()
    measure()
    requestAnimationFrame(tick)
  }
  tick()
}

// Send Ctrl+K on an actual intermediate pose, independent of the refresh rate.
// For a button morph the width tracks progress. For a keyboard drop use opacity.
function watchReopen(panel, fromButton) {
  const rows = window.reopenSamples = []
  const width = panel.getBoundingClientRect().width
  // A browser animation changes computed styles without touching the style
  // attribute. Keep watching through the first frames of the new spring.
  function sample() {
    if (!panel.isConnected) return
    const progress = fromButton ? panel.getBoundingClientRect().width / width : Number(getComputedStyle(panel).opacity)
    if (!rows.length) {
      if (progress < 0.8 && progress > 0) {
        rows.push(progress)
        window.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'k', code: 'KeyK', ctrlKey: true, cancelable: true, bubbles: true,
        }))
      }
    } else {
      rows.push(progress)
      if (progress === 1 && rows.at(-2) === 1 && rows.at(-3) === 1) return
    }
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
}

async function checkReopen(page, panel, button, width, reduce, fromButton) {
  if (fromButton) await button.click()
  else await page.keyboard.press('Control+k')
  const input = panel.getByRole('combobox')
  await expect(input).toBeFocused()
  await expect(panel).toHaveCSS('opacity', '1')
  await expect(panel).toHaveCSS('transform', 'none')
  const measureWidth = fromButton && !reduce
  await panel.evaluate(watchReopen, measureWidth)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.reopenSamples.length >= 3 && window.reopenSamples.slice(-3).every(p => p === 1))
  await expect(input).toBeFocused()
  await expect(panel).toHaveCSS('transform', 'none')
  const samples = await page.evaluate(() => window.reopenSamples)
  const reverse = samples[0] - Math.min(...samples)
  const retreat = Math.max(...samples.slice(1).map((p, i) => samples[i] - p))
  await panel.evaluate(watchExit, await button.elementHandle())
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  const last = await page.evaluate(() => window.exitSamples.at(-1))
  console.log(JSON.stringify({ width, reduce, fromButton, interrupt: samples[0], reverse, retreat, last }))
  assert.ok(reverse < 0.001, 'Continued closing after Ctrl+K')
  assert.ok(retreat < 0.001, 'Reopened at full size then jumped back')
  if (fromButton) await expect(button).toBeFocused()
  if (measureWidth) assert.ok(last.center < 1 && last.size < 1, 'Forgot the control on reopen')
  if (!fromButton) assert.ok(last.size > 1, 'A fresh keyboard drop inherited the previous button')
}

async function checkStalledExit(page, panel, button, width, reduce, fallback) {
  await button.click()
  await expect(panel.getByRole('combobox')).toBeFocused()
  await expect(panel).toHaveCSS('opacity', '1')
  await expect(panel).toHaveCSS('transform', 'none')
  if (fallback) await panel.evaluate(node => Object.defineProperty(node, 'animate', { value: undefined }))
  await panel.evaluate(watchExit, await button.elementHandle())
  await panel.evaluate(() => { window.holdFrames = true })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[data-command-palette]'), null, { polling: 20 })
  const last = await page.evaluate(() => window.exitSamples.at(-1))
  if (!fallback) {
    assert.equal(last.opacity, 0, 'Removed the palette while it was still visible')
    if (reduce) assert.ok(last.drift < 1, 'Moved during a reduced motion fade')
    else assert.ok(last.center < 1 && last.size < 1, 'Lost the button while animation callbacks were held')
  }
  // Read the first committed pose. Motion can advance on input even without
  // requestAnimationFrame, so waiting until focus settles misses the start.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const node = document.querySelector('[data-command-palette]')
      if (!node) return
      window.reopenedOpacity = Number(getComputedStyle(node).opacity)
      observer.disconnect()
    })
    observer.observe(document, { childList: true, subtree: true })
  })
  await page.keyboard.press('Control+k')
  await page.waitForFunction(() => document.activeElement?.matches('[data-command-palette] input'), null, { polling: 20 })
  const opacity = await page.evaluate(() => window.reopenedOpacity)
  await page.keyboard.press('Tab')
  const firstTab = panel.getByRole('group', { name: 'Show' }).getByRole('button').first()
  await expect(firstTab).toBeFocused()
  await page.evaluate(() => window.resumeFrames())
  await expect(panel).toHaveCSS('opacity', '1')
  await expect(panel).toHaveCSS('transform', 'none')
  const keptTab = await firstTab.evaluate(button => button === document.activeElement)
  if (keptTab) await page.keyboard.press('Shift+Tab')
  await page.keyboard.type('flights')
  await expect(panel.getByRole('combobox')).toHaveValue('flights')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await expect(button).toBeFocused()
  console.log(JSON.stringify({ width, reduce, fallback, last, opacity, keptTab }))
  assert.ok(keptTab, 'The first frame stole focus back from the selected tab')
  assert.equal(opacity, 0, 'Reopened at the last pose of a stalled exit')
}

async function check(browser, width, height, reduce) {
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block',
    reducedMotion: reduce ? 'reduce' : 'no-preference',
  })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context, { dataset: 'extreme' })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', e => errors.push(e.name))
    if (values.stall) await page.addInitScript(installFrameGate)
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    const button = page.getByRole('button', { name: 'Search', exact: true })
    const panel = page.locator('[data-command-palette]')
    await expect(button).toBeEnabled({ timeout: 10000 })
    const overflow = () => page.evaluate(() => document.documentElement.style.overflow)
    const initial = await overflow()
    if (values.resize) {
      // A paste collapses the results while the entrance is still growing.
      await page.evaluate(() => {
        const tops = []
        let frame
        const sample = () => {
          const panel = document.querySelector('[data-command-palette]')
          if (panel?.querySelector('[role=combobox]')?.value) {
            const style = getComputedStyle(panel)
            if (Number(style.opacity) > 0 && style.transform !== 'none') tops.push(panel.getBoundingClientRect().top)
          }
          frame = requestAnimationFrame(sample)
        }
        frame = requestAnimationFrame(sample)
        window.stopWatchingTops = () => {
          cancelAnimationFrame(frame)
          return tops
        }
      })
      await button.click()
      const input = panel.getByRole('combobox')
      await page.keyboard.insertText('qqqqzzzznonexistent')
      await expect(input).toHaveValue('qqqqzzzznonexistent')
      await expect(panel).toHaveCSS('opacity', '1')
      await expect(panel).toHaveCSS('transform', 'none')
      const tops = await page.evaluate(() => window.stopWatchingTops())
      console.log(JSON.stringify({ width, minTop: Math.min(...tops), samples: tops.length }))
      assert.ok(tops.length, 'Input missed the live entrance')
      assert.ok(Math.min(...tops) >= 0, 'Search moved above the viewport during input')
      await page.keyboard.press('Escape')
      await expect(input).toHaveValue('')
      await expect(input).toBeFocused()
      // Only a viewport change during the native animation exercises retargeting.
      const next = width === 390 ? { width: 520, height: 700 } : { width: 980, height: 740 }
      await panel.evaluate(watchExit, await button.elementHandle())
      await page.keyboard.press('Escape')
      await page.setViewportSize(next)
      await panel.waitFor({ state: 'detached' })
      const rows = await page.evaluate(() => window.exitSamples)
      const last = rows.at(-1)
      console.log(JSON.stringify({ width, resizedTo: next.width, last }))
      assert.ok(rows.some(r => r.viewport === next.width && r.opacity > 0), 'Resize missed the live fold')
      assert.equal(last.viewport, next.width)
      assert.ok(last.center < 1 && last.size < 1, 'Fold landed on stale search geometry')
      assert.ok(rows.every(r => !r.opacity || r.locked), 'Unlocked before landing')
      await expect(button).toBeFocused()
      await expect.poll(overflow).toBe(initial)
      assert.deepEqual(errors, [])
      return
    }
    if (values.stall) {
      for (const fallback of [false, true]) {
        await checkStalledExit(page, panel, button, width, reduce, fallback)
        await expect.poll(overflow).toBe(initial)
      }
      assert.deepEqual(errors, [])
      return
    }
    if (values.interrupt) {
      for (const fromButton of [true, false]) {
        await checkReopen(page, panel, button, width, reduce, fromButton)
        await expect.poll(overflow).toBe(initial)
      }
      assert.deepEqual(errors, [])
      return
    }
    // On desktop, returning focus with Escape can expand a condensed bar
    // while the panel is still travelling to its old position.
    if (width >= 768 && !reduce) {
      await page.waitForFunction(() => document.documentElement.scrollHeight > innerHeight + 370)
      await page.evaluate(() => window.scrollTo(0, 370))
      const shortcut = button.locator('kbd')
      await expect(shortcut).toHaveCount(0)
      await button.click()
      await expect(panel.getByRole('combobox')).toBeFocused()
      await expect(panel).toHaveCSS('transform', 'none')
      await expect(shortcut).toHaveCount(0)
      await panel.evaluate(watchExit, await button.elementHandle())
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'detached' })
      await expect(button).toBeFocused()
      const last = await page.evaluate(() => window.exitSamples.at(-1))
      console.log(JSON.stringify({ width, condensed: true, last }))
      assert.equal(last.scrollY, 370)
      assert.ok(last.center < 1 && last.size < 1, 'Missed condensed search control')
      await page.keyboard.press('Shift+Tab')
      await expect(shortcut).toHaveCount(1)
      await page.evaluate(() => window.scrollTo(0, 0))
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
    }
    for (const moved of [false, true]) {
      await button.click()
      await expect(panel.getByRole('combobox')).toBeFocused()
      await expect(panel).toHaveCSS('opacity', '1')
      await expect(panel.getByRole('status')).not.toHaveText(/loading/i)
      await expect.poll(() => panel.evaluate(el => {
        const transform = getComputedStyle(el).transform
        return transform === 'none' || new DOMMatrixReadOnly(transform).isIdentity
      })).toBe(true)
      if (moved) {
        const before = await button.boundingBox()
        await button.evaluate(el => { el.style.translate = '-28px 12px' })
        await expect.poll(async () => {
          const after = await button.boundingBox()
          return Math.hypot(after.x - before.x + 28, after.y - before.y - 12)
        }).toBeLessThan(1)
      }
      if (moved) await page.mouse.move(width / 2, height - 20)
      await panel.evaluate(watchExit, await button.elementHandle())
      await page.keyboard.press('Escape')
      if (moved) await page.mouse.wheel(0, 500)
      await panel.waitFor({ state: 'detached' })
      await expect(button).toBeFocused()
      await expect.poll(overflow).toBe(initial)
      const rows = await page.evaluate(() => window.exitSamples)
      const last = rows.at(-1)
      const visible = rows.filter(r => r.opacity > 0).at(-1)
      const scrolled = Math.max(...rows.map(r => Math.abs(r.scrollY - rows[0].scrollY)))
      const unlocked = rows.filter(r => r.opacity > 0 && !r.locked).length
      const maxDrift = Math.max(...rows.map(r => r.drift))
      const start = rows[0]
      assert.ok(start.center > 0)
      let closest = start.center
      let reverse = 0
      let overshoot = 0
      let sideways = 0
      for (const r of rows) {
        closest = Math.min(closest, r.center)
        reverse = Math.max(reverse, r.center - closest)
        overshoot = Math.max(overshoot, -(r.dx * start.dx + r.dy * start.dy) / start.center)
        sideways = Math.max(sideways, Math.abs(r.dx * start.dy - r.dy * start.dx) / start.center)
      }
      console.log(JSON.stringify({ width, height, reduce, moved, samples: rows.length,
        last, visible, maxDrift, reverse, overshoot, sideways, scrolled, unlocked }))
      assert.equal(scrolled, 0, 'Scrolled the page during the fold')
      assert.equal(unlocked, 0, 'Unlocked the page before the panel disappeared')
      assert.equal(rows[0].opacity, 1)
      assert.equal(last.opacity, 0)
      assert.ok(rows.some(r => r.opacity > 0 && r.opacity < 1), 'Missing exit fade')
      if (!reduce) {
        assert.ok(last.center < 1 && last.size < 1, 'Missed search control')
        assert.ok(reverse < 1 && overshoot < 1, 'Reversed direction or crossed behind the control')
        assert.ok(sideways < 1, 'Veered away from the search control')
      } else {
        assert.ok(maxDrift < 1, 'Unexpected movement in reduced motion')
      }
    }
    // Prove that the fixture could scroll and the release is effective.
    const before = await page.evaluate(() => window.scrollY)
    await page.mouse.wheel(0, 200)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
    if (values.resize && width === 768) continue
    for (const reduce of values.resize ? [false] : [false, true]) await check(browser, width, height, reduce)
  }
} finally {
  await browser.close()
}
