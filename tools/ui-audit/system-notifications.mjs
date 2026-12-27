#!/usr/bin/env node
// Exercise the real SignalR client and cross-tab logout without displaying OS messages.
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

async function check(browser, signOut) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    let loggedOut = false
    await context.route('**/auth/api/v1/auth/*', route => {
      const path = new URL(route.request().url()).pathname
      if (path.endsWith('/logout')) loggedOut = true
      if (loggedOut && path.endsWith('/refresh')) return route.fulfill({ status: 204 })
      return route.fallback()
    })
    const page = await context.newPage()
    const errors = []
    const visits = []
    const closed = []
    page.on('pageerror', e => errors.push(e.name))
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame()) visits.push(new URL(frame.url()).pathname)
    })
    await page.exposeFunction('recordDismissal', detached => closed.push(detached))
    await page.addInitScript(() => {
      document.hasFocus = () => false
      window.Notification = class {
        static permission = 'granted'
        constructor() { window.notice = this }
        close() { void window.recordDismissal(this.onclick === null) }
      }
    })
    let feed
    await page.routeWebSocket('**/realtime/hubs/notifications*', socket => {
      socket.onMessage(message => {
        if (typeof message !== 'string' || !message.includes('"protocol"')) return
        socket.send('{}\x1e')
        feed = socket
      })
    })
    const open = async tab => {
      tab.setDefaultTimeout(15000)
      await tab.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
      await expect(tab.getByRole('button', { name: 'Search', exact: true })).toBeEnabled({ timeout: 15000 })
    }
    await open(page)
    await expect.poll(() => !!feed).toBe(true)
    feed.send(JSON.stringify({ type: 1, target: 'ReceiveNotification', arguments: [{
      id: 'review', type: 'task.review', title: 'Review', message: 'Ready', isRead: false,
      userId: MOCK_USER.userId, taskId: MOCK_TASK_ID, actorId: '22222222-2222-4222-8222-222222222222',
    }] }) + '\x1e')
    await page.waitForFunction(() => !!window.notice?.onclick)
    if (signOut) {
      const other = await context.newPage()
      await open(other)
      await other.getByRole('button', { name: /^User menu for / }).click()
      await other.getByText('Sign out', { exact: true }).filter({ visible: true }).click()
      await Promise.all([page, other].map(tab => tab.waitForURL(url => url.pathname === '/auth/login')))
      assert.equal(loggedOut, true)
      assert.equal(visits.some(path => path.startsWith('/branch/')), false)
    } else {
      await page.evaluate(() => window.notice.onclick())
      await page.waitForURL(url => url.pathname === '/branch/' + MOCK_TASK_ID)
    }
    await expect.poll(() => closed).toEqual([true])
    assert.deepEqual(errors, [])
    console.log('PASS', signOut ? 'cross-tab dismissal' : 'active click opens the branch')
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  await check(browser, true)
  await check(browser, false)
} finally {
  await browser.close()
}
