#!/usr/bin/env node
// Measure the card itself and the category editor together through the last frame.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { installMockApi } from './mock-api.mjs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:3200' },
  channel: { type: 'string' },
} })
const base = new URL(values.base)
assert.equal(base.protocol, 'http:')
assert.equal(base.hostname, '127.0.0.1')

function watch(panel, trigger) {
  const rows = window.categoryExit = []
  const start = panel.getBoundingClientRect()
  const top = window.scrollY
  const measure = () => {
    if (!panel.isConnected) return
    const a = panel.getBoundingClientRect()
    const b = trigger.getBoundingClientRect()
    rows.push({
      opacity: Number(getComputedStyle(panel).opacity),
      center: Math.hypot(a.x - b.x + (a.width - b.width) / 2, a.y - b.y + (a.height - b.height) / 2),
      size: Math.max(Math.abs(a.width - b.width), Math.abs(a.height - b.height)),
      drift: Math.max(Math.abs(a.x - start.x), Math.abs(a.y - start.y),
        Math.abs(a.width - start.width), Math.abs(a.height - start.height)),
      scroll: Math.abs(window.scrollY - top),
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

async function check(browser, width, height, reduce) {
  const context = await browser.newContext({
    viewport: { width, height }, serviceWorkers: 'block',
    reducedMotion: reduce ? 'reduce' : 'no-preference',
  })
  const counts = Promise.withResolvers()
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', e => errors.push(e.name))
    await page.route('**/categories/api/v1/categories', route => route.fulfill({ json: {
      value: Array.from({ length: 48 }, (_, i) => ({
        id: '20000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
        name: 'Group ' + (i + 1), color: '#0ea5e9', icon: 'Home', displayOrder: i + 1,
        description: i % 2 ? null : 'Description',
      })),
    } }))
    let requested = false
    await page.route('**/todos/api/v1/todos/category-counts', async route => {
      requested = true
      await counts.promise
      await route.fulfill({ json: [{ categoryId: '20000000-0000-4000-8000-000000000002', openCount: 3 }] })
    })
    await page.goto(base.origin + '/categories', { waitUntil: 'domcontentloaded' })
    const trigger = page.getByRole('button', { name: 'Edit category Group 2', exact: true })
    const card = page.locator('[data-category-card]').filter({ has: trigger })
    const dialog = page.getByRole('dialog')
    await expect.poll(() => requested).toBe(true)
    await expect(trigger).toBeVisible({ timeout: 2000 })
    await page.waitForTimeout(800)
    await expect(trigger).not.toHaveAttribute('aria-describedby', /./)
    const grid = () => page.locator('[data-category-card]').evaluateAll(cards => cards.slice(0, 4).flatMap(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return [x, y, width, height]
    }))
    const before = await grid()
    assert.equal(before.length, 16)
    counts.resolve()
    await expect(trigger).toHaveAccessibleDescription('3 open tasks')
    await expect(page.getByRole('button', { name: 'Edit category Group 1', exact: true })).toHaveAccessibleDescription('0 open tasks')
    const after = await grid()
    assert.equal(after.length, before.length)
    const shift = Math.max(...after.map((value, i) => Math.abs(value - before[i])))
    assert.ok(shift < 1, 'Grid moved when optional counts arrived')
    for (const mode of ['still', 'resize', 'wheel']) {
      await trigger.click()
      await expect(dialog).toHaveCSS('opacity', '1')
      await expect(dialog).toHaveCSS('transform', 'none')
      const w = mode === 'resize' ? width === 1440 ? 980 : 640 : width
      if (mode === 'resize') await page.setViewportSize({ width: w, height: height - 90 })
      await page.mouse.move(w - 12, 12)
      await page.waitForTimeout(650)
      await dialog.evaluate(watch, await card.elementHandle())
      await page.keyboard.press('Escape')
      if (mode === 'wheel') await page.mouse.wheel(0, 420)
      await dialog.waitFor({ state: 'detached' })
      await expect(trigger).toBeFocused()
      await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('')
      const rows = await page.evaluate(() => window.categoryExit)
      const last = rows.at(-1)
      const drift = Math.max(...rows.map(r => r.drift))
      const scrolled = Math.max(...rows.map(r => r.scroll))
      console.log(JSON.stringify({ width, reduce, mode, shift, samples: rows.length, last, drift, scrolled }))
      assert.equal(last.opacity, 0)
      assert.ok(rows.some(r => r.opacity > 0 && r.opacity < 1))
      assert.equal(scrolled, 0, 'Scrolled behind the closing editor')
      if (reduce) assert.ok(drift < 1, 'Moved during a reduced-motion fade')
      else assert.ok(last.center < 1 && last.size < 1, 'Missed the source card')
      if (mode === 'resize') {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(650)
      }
    }
    await page.mouse.wheel(0, 200)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    assert.deepEqual(errors, [])
  } finally {
    counts.resolve()
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const [width, height] of [[1440, 900], [390, 844], [768, 1024]]) {
    for (const reduce of [false, true]) await check(browser, width, height, reduce)
  }
} finally {
  await browser.close()
}
