#!/usr/bin/env node
// A rejected hide restores the card and the keyboard's place on it.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { installMockApi, MOCK_TASK_ID, MOCK_USER } from './mock-api.mjs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:3200' },
  channel: { type: 'string' },
} })
const base = new URL(values.base)
assert.equal(base.protocol, 'http:')
assert.equal(base.hostname, '127.0.0.1')

async function check(browser, surface, width, reducedMotion, moved) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion, serviceWorkers: 'block' })
  const save = Promise.withResolvers()
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    const task = {
      id: MOCK_TASK_ID, userId: MOCK_USER.userId, title: 'Book the trip', status: 'Todo',
      isCompleted: false, priority: 'High', createdAt: '2026-03-01T10:00:00Z', tags: [], hidden: false,
    }
    let writes = 0
    const errors = []
    page.on('pageerror', e => errors.push(e.name))
    await page.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.pathname.endsWith('/' + task.id + '/hidden') && request.method() === 'PATCH') {
        assert.equal(request.postDataJSON().hidden, true)
        writes++
        await save.promise
        return route.fulfill({ status: 503, json: { error: 'fixture' } })
      }
      if (!url.pathname.endsWith('/todos')) return route.fallback()
      const done = url.searchParams.get('isCompleted') === 'true'
      return route.fulfill({ json: { items: done ? [] : [task], totalCount: done ? 0 : 1, hasNextPage: false } })
    })
    await page.goto(base.origin + surface, { waitUntil: 'domcontentloaded' })
    const collapse = page.getByRole('button', { name: 'Collapse task card' })
    const expand = page.getByRole('button', { name: 'Expand task card' })
    const search = page.getByRole('button', { name: 'Search', exact: true })
    await collapse.press('Enter')
    await expect.poll(() => writes).toBe(1)
    await expect(expand).toBeFocused()
    await expect(expand).toHaveAttribute('aria-busy', 'true')
    await expect(collapse).toHaveCount(0)
    if (moved) await search.focus()
    save.resolve()
    await expect(collapse).toHaveAttribute('aria-busy', 'false')
    await expect(expand).toHaveCount(0)
    await expect(moved ? search : collapse).toBeFocused()
    assert.equal(writes, 1)
    assert.deepEqual(errors, [])
    console.log('PASS', surface, width, reducedMotion, moved ? 'other focus' : 'focus restored')
  } finally {
    save.resolve()
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const surface of ['/dashboard', '/tasks']) {
    for (const width of [1440, 390]) {
      for (const motion of ['no-preference', 'reduce']) {
        for (const moved of [false, true]) await check(browser, surface, width, motion, moved)
      }
    }
  }
} finally {
  await browser.close()
}
