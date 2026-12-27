#!/usr/bin/env node
// Reconnect with the bell open. A delayed push races the new head page.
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

const row = (n, type, fraction) => ({
  id: 'd0000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  userId: MOCK_USER.userId, taskId: MOCK_TASK_ID, actorId: '22222222-2222-4222-8222-222222222222',
  title: 'Record ' + n, type, message: 'Test message', isRead: false,
  occurredOnUtc: '2026-12-25T10:00:00.' + fraction + 'Z',
})
const latest = row(3, 'comment.added', '123456')
const middle = row(2, 'task.review', '123400')
const late = row(1, 'comment.added', '123001')
const concurrent = row(4, 'comment.added', '123999')

function summary(rows) {
  const groups = rows.map(r => ({ type: r.type, count: 1, latestOccurredOnUtc: r.occurredOnUtc }))
  return { totalUnread: rows.length, perTask: [{
    taskId: MOCK_TASK_ID, count: rows.length, latestType: rows[0].type, groups,
  }] }
}

async function check(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, hasTouch: width < 768, serviceWorkers: 'block',
  })
  const head = Promise.withResolvers()
  const feeds = []
  const errors = []
  const reads = { summary: 0, list: 0 }
  const writes = []
  let confirmed = false
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => errors.push(error.message))
    await page.routeWebSocket('**/realtime/hubs/notifications*', socket => {
      socket.onMessage(message => {
        if (typeof message !== 'string' || !message.includes('"protocol"')) return
        socket.send('{}\x1e')
        feeds.push(socket)
      })
    })
    await page.route('**/realtime/api/v1/notifications**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (request.method() === 'POST' && path.endsWith('/notifications/read')) {
        writes.push(request.postDataJSON())
        return route.fulfill({ json: summary([concurrent]) })
      }
      if (request.method() !== 'GET' || !/\/notifications(\/summary)?$/.test(path)) {
        errors.push('Unexpected notification request')
        return route.abort()
      }
      const rows = feeds.length < 2 ? [middle] : [latest, middle]
      if (path.endsWith('/summary')) {
        reads.summary++
        if (confirmed) return route.fulfill({ json: { totalUnread: 0, perTask: [] } })
        return route.fulfill({ json: summary(writes.length ? [concurrent] : rows) })
      }
      reads.list++
      if (reads.list === 2 && !await head.promise) return route.abort()
      return route.fulfill({ json: reads.list > 2 ? [...rows, late] : rows })
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    const bell = page.getByRole('button', { name: /^Notifications(?:,|$)/ }).filter({ visible: true }).first()
    await expect(bell).toHaveAccessibleName('Notifications, 1 unread')
    await expect.poll(() => feeds.length).toBe(1)
    await bell.click()
    const panel = page.getByRole('dialog', { name: 'Notifications' })
    const records = panel.getByRole('button', { name: /Record / })
    await expect(records).toHaveCount(1)
    await feeds[0].close({ code: 1001, reason: 'fixture' })
    await expect.poll(() => feeds.length).toBe(2)
    await expect.poll(() => reads.list).toBe(2)
    await expect(bell).toHaveAccessibleName('Notifications, 2 unread')
    const push = JSON.stringify({ type: 1, target: 'ReceiveNotification', arguments: [late] }) + '\x1e'
    feeds[1].send(push)
    feeds[1].send(push)
    await expect(bell).toHaveAccessibleName('Notifications, 3 unread')
    head.resolve(true)
    await expect(records).toHaveCount(3)
    const order = (await records.allTextContents()).map(text => text.match(/Record \d/)[0])
    await page.keyboard.press('Escape')
    const cluster = page.locator('[aria-label^="3 unread across"]').filter({ visible: true }).first()
    await expect(cluster).toBeVisible()
    const label = await cluster.getAttribute('aria-label')
    assert.deepEqual({ order, label, reads, errors }, {
      order: ['Record 3', 'Record 2', 'Record 1'],
      label: '3 unread across 2 types: New message, Ready for review',
      reads: { summary: 2, list: 2 }, errors: [],
    })
    console.log('PASS', width, 'one reconnect, duplicate delayed push, bell and badge order')

    await bell.click()
    await expect.poll(() => reads.list).toBe(3)
    await expect(records).toHaveCount(3)
    await panel.getByRole('button', { name: 'Mark all read' }).press('Enter')
    await expect(bell).toHaveAccessibleName('Notifications, 1 unread')
    assert.deepEqual(writes, [{ all: true }])
    assert.equal(reads.summary, 2)
    const delivery = JSON.stringify({ type: 1, target: 'ReceiveNotification', arguments: [concurrent] }) + '\x1e'
    feeds[1].send(delivery)
    feeds[1].send(delivery)
    await expect(records).toHaveCount(4)
    await expect(records.first()).toContainText('Record 4')
    await expect.poll(() => reads.summary).toBe(3)
    await expect(bell).toHaveAccessibleName('Notifications, 1 unread')
    assert.deepEqual({ reads, errors }, { reads: { summary: 3, list: 3 }, errors: [] })
    console.log('PASS', width, 'delivery between clear and response, repeated push counted once')

    // Another device read this notification before the broker retried the same delivery.
    await expect(records.first()).toHaveAccessibleDescription('Unread')
    confirmed = true
    const replay = JSON.stringify({
      type: 1, target: 'ReceiveNotification', arguments: [{ ...concurrent, isRead: true, isReplay: true }],
    }) + '\x1e'
    feeds[1].send(replay)
    feeds[1].send(replay)
    await expect(bell).toHaveAccessibleName('Notifications')
    await expect(records).toHaveCount(4)
    await expect(records.first()).toContainText('Record 4')
    await expect(records.first()).toHaveAccessibleDescription('')
    await page.keyboard.press('Escape')
    await expect(bell).toBeFocused()
    assert.deepEqual({ reads, writes, errors }, { reads: { summary: 4, list: 3 }, writes: [{ all: true }], errors: [] })
    console.log('PASS', width, 'confirmed read on redelivery, one summary, no extra write')
  } finally {
    head.resolve(false)
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const width of [390, 1440]) await check(browser, width)
} finally {
  await browser.close()
}
