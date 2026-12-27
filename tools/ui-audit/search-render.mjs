#!/usr/bin/env node
// Compare settled search text against the same browser without the growing transform.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { installMockApi } from './mock-api.mjs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:3200' },
  channel: { type: 'string' },
  keyboard: { type: 'boolean', default: false },
} })
const base = new URL(values.base)
assert.equal(base.protocol, 'http:')
assert.equal(base.hostname, '127.0.0.1')

async function capture(browser, width, scenario, reducedMotion) {
  const context = await browser.newContext({
    viewport: { width, height: width < 768 ? 844 : 900 },
    reducedMotion, serviceWorkers: 'block',
  })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context, { dataset: scenario === 'empty' ? 'empty' : 'extreme' })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', e => errors.push(e.name))
    if (scenario === 'unavailable') {
      await page.route('**/todos?**', route =>
        new URL(route.request().url()).searchParams.get('revealHidden') === 'true'
          ? route.fulfill({ status: 503, json: { error: 'fixture' } })
          : route.fallback())
    }
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    const button = page.getByRole('button', { name: 'Search', exact: true })
    await expect(button).toBeEnabled()
    await page.waitForTimeout(750)
    if (values.keyboard) await page.keyboard.press('Control+k')
    else await button.click()
    const panel = page.locator('[data-command-palette]')
    await expect(panel.getByRole('combobox')).toBeFocused()
    await page.keyboard.type('flights')
    if (scenario === 'unavailable') await expect(panel.getByRole('button', { name: 'Try again' })).toBeVisible()
    else if (scenario === 'empty') await expect(panel.getByText(/Nothing matches/)).toBeVisible()
    else await expect(panel.getByRole('option', { name: /Book the flights/ }).first()).toBeVisible()
    await expect(panel).toHaveCSS('opacity', '1')
    await expect(panel).toHaveCSS('transform', 'none')
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const image = await panel.screenshot({ caret: 'hide' })
    const corners = await panel.evaluate(el => {
      const reference = document.createElement('div')
      reference.className = 'rounded-xl'
      document.body.append(reference)
      try {
        return [getComputedStyle(el).borderRadius, getComputedStyle(reference).borderRadius]
      } finally {
        reference.remove()
      }
    })
    assert.equal(corners[0], corners[1], 'Settled search corners differ from rounded-xl')
    assert.deepEqual(errors, [])
    return image.toString('base64')
  } finally {
    await context.close()
  }
}

// Decode in a blank tab. The two screenshots only exist in memory.
async function compare(images) {
  const pixels = await Promise.all(images.map(async data => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    return ctx.getImageData(0, 0, image.width, image.height)
  }))
  const [a, b] = pixels
  if (a.width !== b.width || a.height !== b.height) throw new Error('Search panel dimensions changed')
  let changed = 0
  for (let i = 0; i < a.data.length; i += 4) {
    for (let j = i; j < i + 3; j++) {
      if (Math.abs(a.data[j] - b.data[j]) > 32) {
        changed++
        break
      }
    }
  }
  return { changed, total: a.width * a.height }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  const blank = await browser.newPage()
  for (const width of [1440, 390]) {
    for (const scenario of ['empty', 'full', 'unavailable']) {
      const normal = await capture(browser, width, scenario, 'no-preference')
      const reduced = await capture(browser, width, scenario, 'reduce')
      const { changed, total } = await blank.evaluate(compare, [normal, reduced])
      console.log('RENDER', width, scenario, { changed, total })
      assert.ok(changed / total < 0.001, 'Search remains visually different after the entrance')
    }
  }
} finally {
  await browser.close()
}
