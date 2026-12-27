#!/usr/bin/env node
// A failed cold session check in one tab must not discard a draft in another.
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

async function check(browser, status) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const active = await context.newPage()
    active.setDefaultTimeout(10000)
    await active.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    await active.getByRole('button', { name: /open create task panel/i }).click()
    const title = active.getByPlaceholder('What needs to be done?')
    await title.fill('Draft in the working tab')

    const second = await context.newPage()
    let attempts = 0
    await second.route('**/auth/api/v1/auth/refresh', route => {
      attempts++
      if (status === 'offline') return route.abort('failed')
      if (status === 204) return route.fulfill({ status })
      return route.fulfill({ status, json: {} })
    })
    await second.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    await expect(second).toHaveURL(/\/auth\/login(?:[/?]|$)/, { timeout: 15000 })
    await expect(second.getByPlaceholder('What needs to be done?')).toHaveCount(0)
    assert.equal(attempts, 1)
    if (status === 401 || status === 204) {
      await expect(active).toHaveURL(/\/auth\/login(?:[/?]|$)/)
      await expect(title).toHaveCount(0)
    } else {
      await active.bringToFront()
      await expect(title).toHaveValue('Draft in the working tab', { timeout: 2000 })
      await title.press('End')
      await title.press('!')
      await expect(title).toHaveValue('Draft in the working tab!')
      await expect(active).toHaveURL(/\/tasks$/)
    }
    console.log('PASS', status, 'one refresh, failed tab closed to protected content')
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  const failures = []
  for (const status of [401, 204, 503, 'offline']) {
    try { await check(browser, status) } catch (error) {
      failures.push(error)
      console.error('FAIL', status, error.name)
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Cross-tab restore failures')
} finally {
  await browser.close()
}
