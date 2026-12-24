#!/usr/bin/env node
// Exercise first reads and recovery against a local build. Never submit a form.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { installMockApi, MOCK_TASK_ID } from './mock-api.mjs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:3200' },
  channel: { type: 'string' },
} })
const base = new URL(values.base)
assert.equal(base.protocol, 'http:')
assert.equal(base.hostname, '127.0.0.1')

const guests = [
  ['/', 'Every task carries the list of people who can see it.'],
  ['/auth/login', 'Welcome back'],
  ['/auth/register', 'Create your account'],
  ['/auth/forgot-password', 'Reset your password'],
  ['/auth/forgot-password/sent', 'Check your inbox'],
  ['/auth/reset-password', 'Open the link from your email'],
  ['/auth/verify-email', 'Open the link from your email'],
]
const pages = [
  { path: '/dashboard', ready: /^Active tasks\s*11$/, empty: 'Nothing open right now',
    error: "Couldn't load your tasks", retry: 'Try again' },
  { path: '/tasks', ready: 'Renew the household insurance policy', empty: 'No tasks yet',
    error: "Couldn't load active tasks", retry: 'Retry active tasks' },
  { path: '/tasks/completed', ready: 'Fix the leaking tap in the kitchen', empty: 'No completed tasks yet',
    error: "Couldn't load your completed tasks", retry: 'Try again' },
  { path: '/categories', ready: 'Travel', empty: 'No categories yet',
    error: "Couldn't load categories", retry: 'Retry' },
  { path: '/profile', ready: 'Verified email', empty: 'No active sessions',
    error: 'Email status unknown' },
  { path: '/branch/' + MOCK_TASK_ID, ready: 'Book the flights for the spring trip',
    empty: "This task isn't here.", error: "Couldn't load this task", retry: 'Retry' },
]
const sizes = [[390, 844], [768, 1024], [1440, 900]]
const scenarios = ['rich', 'empty', 'offline', '503', 'loading']
const api = url => url.pathname.includes('/api/v1/') || url.pathname.startsWith('/friendships')

async function visit(browser, route, scenario, index) {
  const { path, ready, empty, error, retry, guest } = route
  const [width, height] = sizes[(index + scenarios.indexOf(scenario)) % sizes.length]
  const reducedMotion = index % 2 ? 'reduce' : 'no-preference'
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion })
  const errors = []
  const release = Promise.withResolvers()
  let reads = 0
  let injected = 0
  let restored = false
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context, { anon: guest, dataset: scenario === 'empty' ? 'empty' : 'rich' })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', e => errors.push(e.message))
    await page.route(api, async r => {
      const session = new URL(r.request().url()).pathname.endsWith('/auth/refresh')
      // For private screens, let the synthetic sign-in succeed before failing data reads.
      if (!guest && session) return r.fallback()
      reads++
      if (scenario === 'loading' && !await release.promise) return r.abort()
      if (!restored && scenario === 'offline') {
        injected++
        return r.abort('internetdisconnected')
      }
      if (!restored && scenario === '503') {
        injected++
        return r.fulfill({ status: 503, json: { error: { code: 'SERVICE_UNAVAILABLE' } } })
      }
      return r.fallback()
    })
    const response = await page.goto(base.origin + path, { waitUntil: 'domcontentloaded' })
    assert.equal(response.status(), 200)
    const body = page.locator('body')
    const visible = text => expect(page.getByText(text, { exact: true }).first()).toBeVisible({ timeout: 12000 })
    const geometry = async () => {
      assert.equal(new URL(page.url()).pathname, path)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow')
    }
    const loaded = async () => {
      if (path === '/dashboard') await expect(page.getByRole('heading', { name: ready })).toBeVisible()
      else await visible(ready)
      if (path === '/tasks/completed') {
        const count = page.getByText('completed', { exact: true }).locator('..')
        await expect(count).toHaveText(/^3\s*completed$/)
      }
      if (path === '/profile') await visible('2FA off')
    }
    await expect.poll(() => reads, { timeout: 12000 }).toBeGreaterThan(0)
    if (scenario === 'loading') {
      if (path.startsWith('/branch/')) await visible('Loading branch…')
      else await expect(page.locator('.skeleton-defer').first()).toBeVisible()
      await expect(body).not.toContainText(empty)
      if (path === '/dashboard') await expect(body).not.toContainText('You have 0')
      if (path === '/profile') await expect(body).not.toContainText('Email pending')
      await geometry()
      release.resolve(true)
    }
    if (guest) {
      await visible(ready)
      if (scenario === 'offline') assert(injected > 0)
    } else if (scenario === 'empty') {
      if (path === '/profile') {
        // The sessions list is read only as its section approaches the viewport.
        await page.getByRole('region', { name: 'Sessions', exact: true }).scrollIntoViewIfNeeded()
      }
      await visible(empty)
      if (path === '/dashboard') await expect(page.getByRole('heading', { name: /^Active tasks\s*0$/ })).toBeVisible()
    } else if (scenario === 'offline' || scenario === '503') {
      assert(injected > 0)
      await visible(error)
      await expect(body).not.toContainText(empty)
      await geometry()
      if (path === '/dashboard') {
        await visible('Open task count unavailable')
        await expect(body).not.toContainText('You have 0')
      }
      if (path === '/profile') {
        await visible('Verification status unavailable')
        await expect(page.getByText('Send link again', { exact: true })).toHaveCount(0)
        await expect(page.getByText('66', { exact: true })).toHaveCount(0)
      }
      const before = reads
      restored = true
      if (retry) await page.getByRole('button', { name: retry, exact: true }).click()
      else {
        for (const name of ['Profile', 'Security']) {
          await page.getByRole('region', { name, exact: true }).getByRole('button', { name: 'Refresh' }).click()
        }
      }
      await loaded()
      assert(reads > before)
    } else await loaded()
    await geometry()
    assert.deepEqual(errors, [])
    return { path, scenario, width, height, reducedMotion, reads, injected, restored }
  } finally {
    release.resolve(false)
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
let failures = 0
try {
  const routes = [...guests.map(([path, ready]) => ({ path, ready, guest: true })), ...pages]
  for (const [index, route] of routes.entries()) {
    for (const scenario of route.guest ? ['rich', 'offline'] : scenarios) {
      try {
        const result = await visit(browser, route, scenario, index)
        console.log(JSON.stringify({ ...result, passed: true }))
      } catch (error) {
        failures++
        console.log(JSON.stringify({ path: route.path, scenario, passed: false }))
        console.error(error.message)
      }
    }
  }
} finally {
  await browser.close()
}
if (failures) process.exitCode = 1
