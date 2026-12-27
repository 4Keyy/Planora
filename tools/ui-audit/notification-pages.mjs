#!/usr/bin/env node
// Open the bell before refresh completes, then exercise both pagination directions.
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

const id = n => 'd0000000-0000-4000-8000-' + String(n).padStart(12, '0')
const occurredOnUtc = '2026-12-25T10:00:00.1234560Z'
const cursor = Buffer.from(JSON.stringify({ v: 1, occurredOnUtc, id: id(2) })).toString('base64url')
const row = i => ({
  id: id(i), userId: '11111111-1111-4111-8111-111111111111', taskId: id(21), actorId: id(6),
  type: 'comment.added', title: 'Record ' + i, message: 'Test message', occurredOnUtc, isRead: false,
})

async function check(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, hasTouch: width < 768, serviceWorkers: 'block',
  })
  const scripts = Promise.withResolvers()
  const restore = Promise.withResolvers()
  const requests = []
  const errors = []
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (route.request().resourceType() === 'script' && url.pathname.startsWith('/_next/static/')) {
        return await scripts.promise ? route.fallback() : route.abort()
      }
      if (url.pathname.endsWith('/auth/refresh') && !await restore.promise) return route.abort()
      if (url.pathname !== '/realtime/api/v1/notifications') return route.fallback()
      const key = url.searchParams.get('cursor')
      requests.push(key)
      if (requests.length === 2) return route.fulfill({ status: 503, json: { error: 'fixture' } })
      await route.fulfill({
        json: key ? [row(1)] : [row(3), row(2)],
        headers: key ? {} : { 'X-Next-Cursor': cursor },
      })
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'commit' })
    const bell = page.getByRole('button', { name: /^Notifications(,|$)/ }).filter({ visible: true }).first()
    await bell.waitFor()
    assert.ok(await bell.isDisabled(), 'The bell accepts clicks before its handler is installed')
    scripts.resolve(true)
    await expect(bell).toBeEnabled()
    await bell.click()
    const panel = page.getByRole('dialog', { name: 'Notifications' })
    const button = name => panel.getByRole('button', { name })
    await expect(panel).toBeVisible()
    assert.equal(requests.length, 0)
    restore.resolve(true)
    await button('Older notifications').click()
    await expect(button('Retry notifications')).toBeVisible()
    await expect(button(/Record 3/)).toBeVisible()
    await button('Retry notifications').press('Enter')
    await expect(button(/Record 1/)).toBeFocused()
    await expect(button('Older notifications')).toHaveCount(0)
    await expect(button(/Record 3/)).toHaveCount(0)
    await button('Newer notifications').press('Enter')
    await expect(button(/Record 3/)).toBeFocused()
    await expect(button(/Record 1/)).toHaveCount(0)
    await button('Mark all read').press('Enter')
    await expect(button('Mark all read')).toHaveCount(0)
    await expect(button(/Record 3/)).toBeFocused()
    assert.ok(await panel.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return el.scrollWidth <= el.clientWidth && rect.left >= 0 && rect.right <= innerWidth
    }))
    await page.keyboard.press('Escape')
    await expect(bell).toBeFocused()
    assert.deepEqual(requests, [null, cursor, cursor, null])
    assert.deepEqual(errors, [])
    console.log('PASS', width, 'delayed login, paged retry, mark all read, keyboard focus, bounds, Escape')
  } finally {
    scripts.resolve(false)
    restore.resolve(false)
    await context.close()
  }
}

// A returning tab can fire visibilitychange and focus together. Neither may
// bypass a gateway deadline or cause a second recovery read.
async function checkSummary(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, hasTouch: width < 768, serviceWorkers: 'block',
  })
  const requests = []
  const errors = []
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    const pages = []
    await page.route('**/realtime/api/v1/notifications', async route => {
      pages.push(performance.now())
      if (pages.length === 1) return route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} })
      await route.fulfill({ json: [row(3)] })
    })
    await page.route('**/realtime/api/v1/notifications/summary', async route => {
      requests.push(performance.now())
      if (requests.length === 1) return route.fulfill({ status: 429, json: { retryAfter: 2 } })
      await route.fulfill({ json: { totalUnread: 4, perTask: [] } })
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    await expect.poll(() => requests.length).toBeGreaterThan(0)
    await page.waitForTimeout(100)
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    })
    const bell = page.getByRole('button', { name: /^Notifications(,|$)/ }).filter({ visible: true }).first()
    await bell.click()
    const panel = page.getByRole('dialog', { name: 'Notifications' })
    await panel.getByRole('button', { name: 'Retry notifications' }).click()
    await expect(panel.getByRole('button', { name: /Record 3/ })).toBeVisible()
    const firstPage = pages[0] - requests[0]
    const retriedPage = pages[1] - pages[0]
    assert.ok(firstPage >= 2000, 'List bypassed summary deadline after ' + Math.round(firstPage) + ' ms')
    assert.ok(retriedPage >= 2000, 'List retried early after ' + Math.round(retriedPage) + ' ms')
    assert.equal(pages.length, 2)
    console.log('PASS', width, 'list after summary and manual retry', Math.round(firstPage), Math.round(retriedPage), 'ms')
    await expect(page.getByRole('button', { name: 'Notifications, 4 unread' }).filter({ visible: true }).first()).toBeVisible()
    const elapsed = requests[1] - requests[0]
    assert.ok(elapsed >= 2000, 'Summary retried early after ' + Math.round(elapsed) + ' ms')
    assert.equal(requests.length, 2)
    assert.deepEqual(errors, [])
    console.log('PASS', width, 'summary after focus and 429', Math.round(elapsed), 'ms')
  } finally {
    await context.close()
  }
}

// Closing the panel while Retry-After is active must drop the queued list
// request without affecting the unread counter or the next opening.
async function checkClosedBell(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, hasTouch: width < 768, serviceWorkers: 'block',
  })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    const pages = []
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/realtime/api/v1/notifications', async route => {
      pages.push(performance.now())
      if (pages.length === 1) return route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} })
      await route.fulfill({ json: [{ ...row(3), taskId: '00000000-0000-0000-0000-000000000000' }] })
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    const bell = page.getByRole('button', { name: /^Notifications(,|$)/ }).filter({ visible: true }).first()
    const panel = page.getByRole('dialog', { name: 'Notifications' })
    await bell.click()
    await panel.getByRole('button', { name: 'Retry notifications' }).click()
    await expect(panel.getByText('Loading notifications…')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await page.waitForTimeout(2100)
    assert.equal(pages.length, 1, 'Closed bell sent a delayed list read')
    await bell.click()
    const general = panel.getByRole('button', { name: /Record 3/ })
    await expect(general).toBeVisible()
    await general.press('Enter')
    await expect(bell).toBeFocused()
    await expect(bell).toHaveAttribute('aria-expanded', 'false')
    await expect(page).toHaveURL(base.origin + '/tasks')
    assert.equal(pages.length, 2)
    assert.deepEqual(errors, [])
    console.log('PASS', width, 'cancel queued retry on Escape, reload on reopen, general notification focus')
  } finally {
    await context.close()
  }
}

// The same return can produce visibility and focus events before the pending
// summary arrives. A summary that began while hidden still needs a fresh read.
async function checkReturn(browser, width, hidden) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
  const held = Promise.withResolvers()
  let reads = 0
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    await page.route('**/realtime/api/v1/notifications/summary', async route => {
      const index = ++reads
      if (index === 1 && hidden) return route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} })
      if (index === 2) await held.promise
      await route.fulfill({ json: { totalUnread: index, perTask: [] } })
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    const bell = page.getByRole('button', { name: /^Notifications(,|$)/ }).filter({ visible: true }).first()
    await expect(bell).toBeEnabled()
    await expect.poll(() => reads).toBe(1)
    if (!hidden) await expect(bell).toHaveAccessibleName('Notifications, 1 unread')
    await page.evaluate(hide => {
      if (hide) Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
    await expect.poll(() => reads).toBe(2)
    await page.evaluate(wasHidden => {
      if (wasHidden) {
        delete document.visibilityState
        document.dispatchEvent(new Event('visibilitychange'))
      }
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('focus'))
    }, hidden)
    held.resolve()
    const expected = hidden ? 3 : 2
    await expect(bell).toHaveAccessibleName('Notifications, ' + expected + ' unread')
    await page.waitForTimeout(300)
    assert.equal(reads, expected)
    console.log('PASS', width, hidden ? 'refresh a background snapshot on return' : 'share one foreground read')
  } finally {
    held.resolve()
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const width of [390, 1440]) {
    await checkReturn(browser, width, false)
    await checkReturn(browser, width, true)
  }
  for (const width of [390, 1440]) await checkClosedBell(browser, width)
  for (const width of [390, 1440]) await checkSummary(browser, width)
  for (const width of [320, 390, 1440]) await check(browser, width)
} finally {
  await browser.close()
}
