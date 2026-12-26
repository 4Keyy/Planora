#!/usr/bin/env node
// Start typing before the signed-in search chunk arrives, then before the API answers.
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

async function check(browser, width, method) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
  const code = Promise.withResolvers()
  const data = Promise.withResolvers()
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    const requests = []
    let held = false
    page.on('pageerror', e => errors.push(e.name))
    await page.route('**/_next/static/chunks/*.js*', async route => {
      if (new URL(route.request().url()).origin !== base.origin) return route.abort()
      const response = await route.fetch({ maxRedirects: 0 })
      const script = await response.text()
      if (script.includes('Search tasks and shortcuts') && script.includes('Command palette')) {
        held = true
        await code.promise
      }
      return route.fulfill({ response })
    })
    await page.route('**/todos?**', async route => {
      const params = new URL(route.request().url()).searchParams
      if (params.get('revealHidden') === 'true') {
        requests.push(params.get('isCompleted'))
        await data.promise
      }
      return route.fallback()
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    const button = page.getByRole('button', { name: 'Search', exact: true })
    await expect(button).toBeEnabled()
    await expect.poll(() => held).toBe(true)
    if (method === 'pointer') await button.click()
    else await page.keyboard.press('Control+k')
    await page.keyboard.type('flit')
    await page.keyboard.press('Backspace')
    const draft = page.getByRole('searchbox')
    await expect(draft).toBeFocused()
    await expect(draft).toHaveValue('fli')
    await draft.press('Tab')
    await expect(draft).toBeFocused()
    await draft.evaluate(field => {
      const position = node => {
        const { top, height } = node.getBoundingClientRect()
        return top + height / 2
      }
      const center = position(field)
      const positions = window.inputFrames = []
      const frame = () => {
        const search = document.querySelector('[data-command-palette] input')
        if (search) {
          const backdrop = search.closest('[data-command-palette]').previousElementSibling
          positions.push({ shift: Math.abs(position(search) - center), opacity: Number(getComputedStyle(backdrop).opacity) })
        }
        if (positions.length < 10) requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
    code.resolve()
    const panel = page.locator('[data-command-palette]')
    const input = panel.getByRole('combobox')
    await expect(input).toBeFocused()
    assert.equal(await input.inputValue(), 'fli', 'lost input before JS arrived')
    await page.keyboard.type('ghts')
    await expect(input).toHaveValue('flights')
    await expect.poll(() => requests.length).toBe(2)
    data.resolve()
    await expect(panel.getByRole('option', { name: /Book the flights/ }).first()).toBeVisible()
    await expect(input).toHaveValue('flights')
    await page.waitForFunction(() => window.inputFrames.length === 10)
    const frames = await page.evaluate(() => window.inputFrames)
    const drift = Math.max(...frames.map(frame => frame.shift))
    assert.ok(drift <= 1, `Search field moved by ${drift}px during handoff`)
    assert.ok(frames.every(frame => frame.opacity === 1), 'Backdrop flashed during handoff')
    await input.press('Escape')
    await input.press('Escape')
    await expect(panel).toHaveCount(0)
    if (method === 'pointer') await expect(button).toBeFocused()
    assert.deepEqual(requests.sort(), ['false', 'true'])
    assert.deepEqual(errors, [])
    console.log('PASS cold input', width, method, drift)
  } finally {
    code.resolve()
    data.resolve()
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const width of [1440, 390]) {
    for (const method of ['pointer', 'keyboard']) await check(browser, width, method)
  }
} finally {
  await browser.close()
}
