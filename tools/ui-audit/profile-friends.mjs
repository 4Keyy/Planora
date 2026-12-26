#!/usr/bin/env node
// Exercise a rejected profile read and opening the same list from search.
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

async function check(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const reads = []
    let start
    await page.route('**/friendships?**', route => {
      const size = Number(new URL(route.request().url()).searchParams.get('pageSize'))
      if (size === 10 && start === undefined) {
        start = performance.now()
        return route.fulfill({ status: 429, headers: { 'Retry-After': '3' }, json: { error: 'fixture' } })
      }
      if (start !== undefined) reads.push({ size, after: performance.now() - start })
      return route.fallback()
    })
    await page.goto(base.origin + '/profile', { waitUntil: 'domcontentloaded' })
    const friends = page.getByRole('region', { name: 'Friends' })
    await friends.scrollIntoViewIfNeeded()
    await expect.poll(() => start).toBeDefined()
    await page.keyboard.press('Control+k')
    const panel = page.locator('[data-command-palette]')
    await expect(panel.getByRole('combobox')).toBeFocused()
    await panel.getByRole('combobox').fill('Rivera')
    assert.ok(performance.now() - start < 3000, 'Did not exercise the server wait')
    await expect.poll(() => reads.length, { timeout: 6000 }).toBeGreaterThan(0)
    assert.ok(reads[0].after >= 3000, `Profile/search sent early: ${reads[0].after}`)
    await expect(panel.getByRole('option', { name: /Sam Rivera/ }).first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel.getByRole('combobox')).toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(panel).not.toBeVisible()
    await expect(friends.getByText(/^No (friends yet|incoming requests|outgoing requests)$/)).toHaveCount(0)
    await friends.getByRole('button', { name: 'Retry friends' }).click()
    await expect(friends.getByRole('button', { name: 'Remove Sam Rivera' })).toBeVisible()
    await expect(friends.getByRole('button', { name: 'Retry friends' })).toHaveCount(0)
    assert.deepEqual(reads.map(row => row.size), [100, 10])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    console.log('PASS profile friends', width, reads)
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const width of [1440, 390]) await check(browser, width)
} finally {
  await browser.close()
}
