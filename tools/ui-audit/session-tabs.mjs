#!/usr/bin/env node
// Start two app tabs behind a real Web Lock. Only the local fixture can rotate this cookie.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { installMockApi, mockSession, MOCK_USER } from './mock-api.mjs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:3200' },
  channel: { type: 'string' },
} })
const base = new URL(values.base)
assert.equal(base.protocol, 'http:')
assert.equal(base.hostname, '127.0.0.1')
const cookie = 'planora-test-rotation'
const lock = 'planora:auth-refresh'
const sessionPath = '/auth/api/v1/auth/'

async function check(browser, limited) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  const errors = []
  const attempts = []
  let generation = 0
  let signedOut = false
  let logoutCount = 0
  try {
    context.setDefaultTimeout(15000)
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    await context.addCookies([{ name: cookie, value: '0', domain: base.hostname, path: '/', httpOnly: true }])
    await context.route(url => url.origin === base.origin && url.pathname.startsWith(sessionPath), async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const headers = await request.allHeaders()
      const matches = headers.cookie?.split(/;\s*/).includes(cookie + '=' + generation)
      const setCookie = value => ({ 'set-cookie': cookie + '=' + value + '; Path=/; HttpOnly; SameSite=Lax' })
      if (path === sessionPath + 'logout') {
        logoutCount++
        if (!matches) return route.fulfill({ status: 401 })
        signedOut = true
        return route.fulfill({ json: { success: true }, headers: setCookie('; Max-Age=0') })
      }
      if (path !== sessionPath + 'refresh') return route.fallback()
      if (signedOut) return route.fulfill({ status: 204 })
      attempts.push({ generation, matches, time: performance.now() })
      if (!matches) return route.fulfill({ status: 401 })
      if (limited && attempts.length === 1) {
        return route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, json: { retryAfter: 1 } })
      }
      generation++
      return route.fulfill({ json: mockSession(), headers: setCookie(generation) })
    })

    const control = await context.newPage()
    await control.route('**/lock-test', route => route.fulfill({ contentType: 'text/html', body: '<title>Local test</title>' }))
    await control.goto(base.origin + '/lock-test')
    await control.evaluate(name => new Promise(resolve => {
      void navigator.locks.request(name, () => new Promise(release => {
        window.releaseTestLock = release
        resolve()
      }))
    }), lock)
    const tabs = await Promise.all([context.newPage(), context.newPage()])
    await tabs[1].setViewportSize({ width: 390, height: 844 })
    for (const page of tabs) await page.addInitScript(() => {
      if (location.pathname !== '/tasks') return
      const user = { userId: 'old', firstName: 'Previous', lastName: 'Viewer', email: 'previous@example.invalid' }
      sessionStorage.setItem('planora-auth', JSON.stringify({ state: { user }, version: 0 }))
    })
    for (const page of tabs) page.on('pageerror', error => errors.push(error.name))
    await Promise.all(tabs.map(page => page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })))
    await control.waitForFunction(async name =>
      (await navigator.locks.query()).pending.filter(entry => entry.name === name).length === 2, lock)
    assert.equal(attempts.length, 0)
    const menu = page => page.getByRole('button', { name: /^User menu for / })
    await expect(menu(tabs[0])).toBeDisabled()
    await tabs[1].getByRole('button', { name: 'Open menu' }).click()
    const sheet = tabs[1].getByTestId('navbar-mobile')
    const mobileLogout = sheet.getByRole('button', { name: 'Sign out' })
    await expect(mobileLogout).toBeDisabled()
    await expect(sheet).not.toContainText('Previous')
    await expect(sheet).not.toContainText('previous@example.invalid')
    await expect(menu(tabs[0])).not.toHaveAccessibleName(/Previous/)
    await control.evaluate(() => window.releaseTestLock())
    for (const tab of tabs) {
      // The app bar is mounted before the protected page has restored its session.
      await expect(tab.getByRole('button', { name: 'Search', exact: true })).toBeEnabled({ timeout: 15000 })
      assert.equal(await tab.evaluate(name => document.cookie.includes(name), cookie), false)
    }
    await expect(menu(tabs[0])).toBeEnabled()
    await expect(menu(tabs[0])).toHaveAccessibleName('User menu for ' + MOCK_USER.firstName + ' ' + MOCK_USER.lastName)
    await expect(mobileLogout).toBeEnabled()
    await expect(sheet).toContainText(MOCK_USER.email)
    assert.deepEqual(attempts.map(a => a.generation), limited ? [0, 0, 1] : [0, 1])
    assert.ok(attempts.every(a => a.matches))
    const wait = Math.round(attempts[1].time - attempts[0].time)
    if (limited) assert.ok(wait >= 1000)
    assert.equal(generation, 2)
    await menu(tabs[0]).click()
    await tabs[0].getByText('Sign out', { exact: true }).filter({ visible: true }).click()
    for (const page of tabs) {
      await page.waitForURL(url => url.pathname === '/auth/login')
      await expect(menu(page)).toHaveCount(0)
      await expect(page.getByTestId('navbar-mobile')).toHaveCount(0)
    }
    assert.equal(logoutCount, 1)
    assert.ok(signedOut)
    assert.equal((await context.cookies()).some(item => item.name === cookie), false)
    assert.deepEqual(errors, [])
    console.log('PASS', limited ? '429 retry after ' + wait + ' ms' : 'normal', 'two rotations, cross-tab logout')
  } finally {
    await context.close()
  }
}

async function checkShortSession(browser) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const attempts = []
    await context.route(url => url.pathname === sessionPath + 'refresh', route => {
      attempts.push(performance.now())
      // Bound the old failure mode even when the browser is running unattended.
      if (attempts.length >= 4) return route.fulfill({ status: 429, headers: { 'Retry-After': '60' } })
      return route.fulfill({ json: mockSession({ lifetimeSeconds: 300 }) })
    })
    const page = await context.newPage()
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeEnabled({ timeout: 15000 })
    // Detect a scheduled request immediately following a successful restore.
    await page.waitForTimeout(1500)
    console.log('Short session refresh offsets in ms', attempts.map(time => Math.round(time - attempts[0])))
    assert.equal(attempts.length, 1)
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  await checkShortSession(browser)
  for (const limited of [false, true]) await check(browser, limited)
} finally {
  await browser.close()
}
