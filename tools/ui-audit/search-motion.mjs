#!/usr/bin/env node
// Measure the actual surface and control together. Sampling forces layout, so keep these
// checks separate from the passive timing series in search-timing.mjs.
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
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    const button = page.getByRole('button', { name: 'Search', exact: true })
    const panel = page.locator('[data-command-palette]')
    await expect(button).toBeEnabled({ timeout: 10000 })
    const overflow = () => page.evaluate(() => document.documentElement.style.overflow)
    const initial = await overflow()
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
      await panel.evaluate(watchExit, await button.elementHandle())
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'detached' })
      await expect(button).toBeFocused()
      await expect.poll(overflow).toBe(initial)
      const rows = await page.evaluate(() => window.exitSamples)
      const last = rows.at(-1)
      const visible = rows.filter(r => r.opacity > 0).at(-1)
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
        last, visible, maxDrift, reverse, overshoot, sideways }))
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
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
    for (const reduce of [false, true]) await check(browser, width, height, reduce)
  }
} finally {
  await browser.close()
}
