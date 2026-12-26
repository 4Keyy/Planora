#!/usr/bin/env node
// Hold the archive response indefinitely while searching open tasks, then fail and retry it.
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
  const archive = Promise.withResolvers()
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context, { dataset: 'extreme' })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    const requests = { open: 0, done: 0 }
    page.on('pageerror', error => errors.push(error.name))
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('/todos') && url.searchParams.get('revealHidden') === 'true') {
        const kind = url.searchParams.get('isCompleted') === 'true' ? 'done' : 'open'
        requests[kind]++
        if (kind === 'done' && requests.done === 1) {
          await archive.promise
          return route.fulfill({ status: 503, json: { error: 'fixture' } })
        }
      }
      return route.fallback()
    })

    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    const button = page.getByRole('button', { name: 'Search', exact: true })
    await expect(button).toBeEnabled({ timeout: 10000 })
    if (method === 'pointer') await button.click()
    else await page.keyboard.press('Control+k')
    const panel = page.locator('[data-command-palette]')
    const input = panel.getByRole('combobox')
    const match = panel.getByRole('option', { name: /Book the flights/ }).first()
    await expect(input).toBeFocused()
    await input.fill('flights')
    await expect(match).toBeVisible({ timeout: 3000 })
    await expect.poll(() => requests).toEqual({ open: 1, done: 1 })
    await input.fill('unmatched-text-526')
    await page.keyboard.press('Enter')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('unmatched-text-526')
    assert.equal(new URL(page.url()).pathname, '/tasks')

    await input.fill('flights')
    archive.resolve()
    const retry = panel.getByRole('button', { name: 'Try again' })
    await expect(retry).toBeVisible({ timeout: 8000 })
    await retry.click()
    await expect.poll(() => requests).toEqual({ open: 1, done: 2 })
    await expect(retry).toHaveCount(0)
    await expect(panel.getByRole('status')).not.toHaveText(/loading|incomplete/i)
    await expect(match).toBeVisible()
    await expect(input).toHaveValue('flights')
    assert.deepEqual(requests, { open: 1, done: 2 })
    assert.deepEqual(errors, [])
    console.log('PASS search', width, method, requests)
  } finally {
    archive.resolve()
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const width of [390, 1440]) {
    for (const method of ['pointer', 'keyboard']) await check(browser, width, method)
  }
} finally {
  await browser.close()
}
