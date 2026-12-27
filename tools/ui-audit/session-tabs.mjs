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
    // Poll the resolved count. A promise returned from the page predicate
    // can otherwise satisfy the wait before either tab has queued its refresh.
    await expect.poll(() => control.evaluate(async name =>
      (await navigator.locks.query()).pending.filter(entry => entry.name === name).length, lock),
    { timeout: 15000 }).toBe(2)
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

// Both lists leave with the first token. Deliver the second 401 only after
// the picker has rendered the response to the first list's successful replay.
async function checkStaggeredUnauthorized(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
  const paths = ['/categories/api/v1/categories', '/friendships']
  const reads = paths.map(() => [])
  const pending = paths.map(() => Promise.withResolvers())
  const sessions = []
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    await context.route(url => url.pathname === sessionPath + 'refresh', route => {
      const session = mockSession({ lifetimeSeconds: 3600 + sessions.length * 60 })
      sessions.push('Bearer ' + session.accessToken)
      return route.fulfill({ json: session })
    })
    await context.route(url => paths.includes(url.pathname), async route => {
      const request = route.request()
      const index = paths.indexOf(new URL(request.url()).pathname)
      reads[index].push(sessions.indexOf(await request.headerValue('authorization')))
      if (reads[index].length > 1) return route.fallback()
      if (await pending[index].promise) return route.fulfill({ status: 401, json: {} })
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    await button('Open create task panel').click()
    const title = page.getByPlaceholder('What needs to be done?')
    await title.fill('Keep this draft')
    await button('Category').click()
    await expect.poll(() => reads.map(list => list.length)).toEqual([1, 1])
    pending[0].resolve(true)
    await expect(page.getByRole('group', { name: 'Categories', exact: true })
      .getByText('Travel', { exact: true })).toBeVisible()
    await title.click()
    await button('Private task').click()
    pending[1].resolve(true)
    await expect(button('Share with Sam Rivera')).toBeVisible()
    await expect(title).toHaveValue('Keep this draft')
    console.log('Staggered 401', width, 'refresh requests', sessions.length, 'list token generations', reads)
    assert.equal(sessions.length, 2)
    assert.deepEqual(reads, [[0, 1], [0, 1]])
  } finally {
    pending.forEach(item => item.resolve(false))
    await context.close()
  }
}

// A second login in another tab can replace the cookie while Dashboard is still open.
async function checkAccountSwitch(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
  const release = Promise.withResolvers()
  const next = {
    userId: '33333333-3333-4333-8333-333333333333', email: 'next@example.invalid',
    firstName: 'Second', lastName: 'Reader',
  }
  let restores = 0
  let reads = 0
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    await context.route(url => url.pathname === sessionPath + 'refresh', route =>
      route.fulfill({ json: mockSession({ user: restores++ === 0 ? MOCK_USER : next }) }))
    await context.route(url => url.pathname === '/categories/api/v1/categories', async route => {
      if (++reads !== 1) return route.fallback()
      if (await release.promise) return route.fulfill({ status: 401, json: {} })
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const open = page.getByRole('button', { name: 'Open create task panel' })
    const title = page.getByPlaceholder('What needs to be done?')
    await page.goto(base.origin + '/dashboard', { waitUntil: 'domcontentloaded' })
    await open.click()
    await title.fill('First account private draft')
    await expect.poll(() => reads).toBe(1)
    release.resolve(true)
    await expect(page.locator('[aria-label="User menu for Second Reader"]')).toHaveCount(1)
    await expect(title).not.toHaveValue('First account private draft', { timeout: 2000 })
    await open.click()
    await expect(title).toHaveValue('')
    assert.equal(restores, 2)
    console.log('Dashboard account switch', width, 'fresh draft, refresh requests', restores)
  } finally {
    release.resolve(false)
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const width of [1440, 390]) await checkAccountSwitch(browser, width)
  for (const width of [1440, 390]) await checkStaggeredUnauthorized(browser, width)
  await checkShortSession(browser)
  for (const limited of [false, true]) await check(browser, limited)
} finally {
  await browser.close()
}
