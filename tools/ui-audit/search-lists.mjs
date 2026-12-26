#!/usr/bin/env node
// Hold the archive response indefinitely while searching open tasks, then fail and retry it.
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

async function check(browser, width, method) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
  const archive = Promise.withResolvers()
  const pendingOpen = Promise.withResolvers()
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context, { dataset: 'extreme' })
    const page = await context.newPage()
    // Keep the handshake and feed entirely local. Deliver the deletion through
    // the same SignalR handler used by the running application.
    let feed
    await page.routeWebSocket('**/realtime/hubs/notifications*', socket => {
      socket.onMessage(message => {
        if (typeof message !== 'string' || !message.includes('"protocol"')) return
        socket.send('{}\x1e')
        feed = socket
      })
    })
    page.setDefaultTimeout(10000)
    const errors = []
    const requests = { open: 0, done: 0 }
    let limitedAt
    let retryMs
    page.on('pageerror', error => errors.push(error.name))
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('/todos') && url.searchParams.get('revealHidden') === 'true') {
        const kind = url.searchParams.get('isCompleted') === 'true' ? 'done' : 'open'
        requests[kind]++
        if (kind === 'done' && requests.done === 1) {
          await archive.promise
          if (method === 'keyboard') return route.fulfill({ status: 503, json: { error: 'fixture' } })
          limitedAt = performance.now()
          return route.fulfill(width === 390
            ? { status: 429, json: { retryAfter: 2 } }
            : { status: 429, headers: { 'Retry-After': '2' }, json: { error: 'fixture' } })
        }
        if (kind === 'done' && limitedAt !== undefined) retryMs = performance.now() - limitedAt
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
    if (method === 'pointer') assert.ok(retryMs >= 2000, `Archive retried after ${retryMs} ms`)
    await expect(retry).toHaveCount(0)
    await expect(panel.getByRole('status')).not.toHaveText(/loading|incomplete/i)
    await expect(match).toBeVisible()
    await expect(input).toHaveValue('flights')
    assert.deepEqual(requests, { open: 1, done: 2 })
    await input.press('Escape')
    await input.press('Escape')
    await expect(panel).toHaveCount(0)

    // Reverse the response order. A task inserted ahead of the chosen row must
    // not redirect Enter to a different branch.
    const task = (id, title, done) => ({
      id, title, userId: MOCK_USER.userId, status: done ? 'Done' : 'Todo',
      isCompleted: done, priority: 'Medium', createdAt: '2026-03-01T10:00:00Z', tags: [],
    })
    const target = MOCK_TASK_ID.slice(0, -1) + '3'
    const duplicate = MOCK_TASK_ID.slice(0, -1) + '5'
    await page.route('**/todos?**', async route => {
      const params = new URL(route.request().url()).searchParams
      if (params.get('revealHidden') !== 'true') return route.fallback()
      const done = params.get('isCompleted') === 'true'
      const items = done
        ? [task(MOCK_TASK_ID.slice(0, -1) + '7', 'Buy milk', true), task(target, 'Buy eggs', true)]
        : [task(MOCK_TASK_ID, 'Buy tea', false)]
      items.push({ ...task(duplicate, 'Buy gift', done), hidden: done === (method === 'pointer') })
      if (!done) await pendingOpen.promise
      return route.fulfill({ json: { items, totalCount: items.length } })
    })
    if (method === 'pointer') await button.click()
    else await page.keyboard.press('Control+k')
    await expect(input).toBeFocused()
    await input.fill('buy')
    const chosen = panel.getByRole('option', { name: /Buy eggs/ })
    await expect(chosen).toBeVisible()
    if (method === 'pointer') await chosen.hover()
    else await input.press('ArrowDown')
    await expect(chosen).toHaveAttribute('aria-selected', 'true')
    pendingOpen.resolve()
    await expect(panel.getByRole('option').first()).toHaveText(/Buy tea/)
    await expect(chosen).toHaveAttribute('aria-selected', 'true')
    await expect(panel.getByRole('option', { name: /Buy gift/ })).toHaveCount(0)
    await expect(panel.getByRole('option', { name: /Hidden task/ })).toHaveCount(1)
    await expect.poll(() => Boolean(feed)).toBe(true)
    feed.send(JSON.stringify({
      type: 1, target: 'TaskFeedChanged', arguments: [{
        action: 'task.deleted', taskId: duplicate,
        actorId: '22222222-2222-4222-8222-222222222222', timestamp: new Date().toISOString(),
      }],
    }) + '\x1e')
    await expect(panel.getByRole('option', { name: /Hidden task/ })).toHaveCount(0)
    await expect(chosen).toHaveAttribute('aria-selected', 'true')
    await input.press('Enter')
    await expect(page).toHaveURL(base.origin + '/branch/' + target)
    assert.deepEqual(errors, [])
    console.log('PASS search', width, method, requests, { retryMs })
  } finally {
    archive.resolve()
    pendingOpen.resolve()
    await context.close()
  }
}

// Search may have read the full title before the user collapsed the card.
// Check both a completed write and a search which gets ahead of a slow write.
async function checkHide(browser, pending) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  const save = Promise.withResolvers()
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const task = {
      id: MOCK_TASK_ID, userId: MOCK_USER.userId, title: 'Surprise for Ada', status: 'Todo',
      isCompleted: false, priority: 'High', createdAt: '2026-03-01T10:00:00Z', tags: [], hidden: false,
    }
    let reads = 0
    let saving = false
    await page.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.pathname.endsWith('/' + task.id + '/hidden') && request.method() === 'PATCH') {
        saving = request.postDataJSON().hidden === true
        if (pending) await save.promise
        task.hidden = true
        return route.fulfill({ json: { value: { hidden: true, categoryId: null, categoryName: null } } })
      }
      if (!url.pathname.endsWith('/todos')) return route.fallback()
      const done = url.searchParams.get('isCompleted') === 'true'
      if (!done && url.searchParams.get('revealHidden') === 'true') reads++
      return route.fulfill({ json: { items: done ? [] : [task], totalCount: done ? 0 : 1, hasNextPage: false } })
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    const collapse = page.getByRole('button', { name: 'Collapse task card' })
    await expect(collapse).toBeVisible()
    await page.getByRole('button', { name: 'Search', exact: true }).hover()
    await expect.poll(() => reads).toBe(1)
    await collapse.click()
    await expect.poll(() => saving && (pending || task.hidden)).toBe(true)
    await page.keyboard.press('Control+k')
    const panel = page.locator('[data-command-palette]')
    await expect(panel.getByRole('combobox')).toBeFocused()
    await panel.getByRole('combobox').fill('surprise')
    await expect(panel.getByRole('option', { name: /Hidden task/ })).toHaveCount(1, { timeout: 2500 })
    await expect(panel.getByRole('option', { name: /Surprise for Ada/ })).toHaveCount(0)
    assert.equal(reads, 2)
    save.resolve()
    await expect.poll(() => task.hidden).toBe(true)
    console.log('PASS search hide', { pending, reads })
  } finally {
    save.resolve()
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const pending of [false, true]) await checkHide(browser, pending)
  for (const width of [390, 1440]) {
    for (const method of ['pointer', 'keyboard']) await check(browser, width, method)
  }
} finally {
  await browser.close()
}
