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

async function interceptFeed(page) {
  const feeds = []
  await page.routeWebSocket('**/realtime/hubs/notifications*', socket => {
    socket.onMessage(message => {
      if (typeof message !== 'string' || !message.includes('"protocol"')) return
      socket.send('{}\x1e')
      feeds.push(socket)
    })
  })
  return feeds
}

async function checkReconnect(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
  const fresh = Promise.withResolvers()
  const reads = { open: 0, done: 0 }
  const errors = []
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => errors.push(error.name))
    const feeds = await interceptFeed(page)
    const otherId = MOCK_TASK_ID.slice(0, -1) + '3'
    const owner = '22222222-2222-4222-8222-222222222222'
    let revoked = false
    await page.route('**/todos?**', async route => {
      const params = new URL(route.request().url()).searchParams
      if (params.get('revealHidden') !== 'true') return route.fallback()
      const done = params.get('isCompleted') === 'true'
      reads[done ? 'done' : 'open']++
      const initial = feeds.length < 2
      if (!initial && !done && !await fresh.promise) return route.abort()
      const items = done || revoked ? [] : [{
        id: initial ? MOCK_TASK_ID : otherId,
        title: initial ? 'Shared flights' : 'Other flights',
        userId: owner,
        status: 'Todo', isCompleted: false, priority: 'Medium', createdAt: '2026-03-01T10:00:00Z', tags: [],
      }]
      return route.fulfill({ json: { items, totalCount: items.length } })
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    await expect.poll(() => feeds.length).toBe(1)
    await page.keyboard.press('Control+k')
    const panel = page.locator('[data-command-palette]')
    const input = panel.getByRole('combobox')
    await expect(input).toBeFocused()
    await input.fill('flights')
    const selected = panel.getByRole('option', { name: /Shared flights/ })
    await expect(selected).toBeVisible()
    await input.press('PageUp')
    await expect(selected).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => reads).toEqual({ open: 1, done: 1 })
    await feeds[0].close({ code: 1001, reason: 'fixture' })
    await expect.poll(() => feeds.length).toBe(2)
    await expect(selected).toHaveCount(0)
    await expect(panel).not.toContainText('Shared flights')
    await expect.poll(() => reads).toEqual({ open: 2, done: 2 })
    fresh.resolve(true)
    await expect(panel.getByRole('option', { name: /Other flights/ })).toBeVisible()
    await expect(input).toHaveValue('flights')
    await expect(input).toBeFocused()
    await input.press('Enter')
    await expect(input).toBeFocused()
    // The old audience receives a generic update even when the socket stays up.
    revoked = true
    const push = JSON.stringify({ type: 1, target: 'TaskFeedChanged', arguments: [{
      action: 'task.updated', taskId: otherId, actorId: owner, timestamp: new Date().toISOString(),
    }] }) + '\x1e'
    feeds[1].send(push)
    feeds[1].send(push)
    await expect(panel.getByRole('option', { name: /Other flights/ })).toHaveCount(0)
    await expect.poll(() => reads).toEqual({ open: 3, done: 3 })
    await expect(panel.getByRole('status')).not.toHaveText(/loading|incomplete/i)
    await expect(panel).not.toContainText('Other flights')
    await expect(input).toHaveValue('flights')
    await expect(input).toBeFocused()
    await input.press('Escape')
    await input.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(page).toHaveURL(base.origin + '/tasks')
    assert.deepEqual({ reads, errors }, { reads: { open: 3, done: 3 }, errors: [] })
    console.log('PASS reconnect', width, reads)
  } finally {
    fresh.resolve(false)
    await context.close()
  }
}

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
    const feeds = await interceptFeed(page)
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
    await expect.poll(() => feeds.length).toBeGreaterThan(0)
    feeds.at(-1).send(JSON.stringify({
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

async function checkPreview(browser, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const workers = Array.from({ length: 8 }, (_, i) => ({
      userId: '22222222-2222-4222-8222-22222222222' + i, name: 'W'.repeat(65) + i,
    }))
    const task = {
      id: MOCK_TASK_ID, userId: MOCK_USER.userId, status: 'Todo', isCompleted: false, priority: 'High',
      createdAt: '2026-03-01T10:00:00Z', tags: [], title: 'Release ' + 'T'.repeat(120),
      description: 'https://example.test/' + 'a'.repeat(220), workers, openSubtaskCount: 3,
    }
    const other = {
      ...task, id: task.id.slice(0, -1) + '8', title: 'Second choice',
      description: null, workers: [], openSubtaskCount: 0,
    }
    await page.route('**/todos?**', route => {
      const params = new URL(route.request().url()).searchParams
      if (params.get('revealHidden') !== 'true') return route.fallback()
      const items = params.get('isCompleted') === 'true' ? [] : [task, other]
      return route.fulfill({ json: { items, totalCount: items.length } })
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeEnabled()
    await page.keyboard.press('Control+k')
    const panel = page.locator('[data-command-palette]')
    const input = panel.getByRole('combobox')
    const preview = panel.getByRole('complementary', { name: 'Details' })
    await input.fill('release')
    await expect(preview.getByRole('heading', { name: /Release/ })).toBeVisible()
    await expect(preview.getByText('Steps')).toBeVisible()
    const before = await preview.evaluate(node => ({
      // The decorative glow deliberately bleeds past the right edge.
      horizontal: Math.max(...Array.from(node.querySelectorAll('dd'), cell => cell.scrollWidth - cell.clientWidth)),
      vertical: node.scrollHeight - node.clientHeight,
      title: node.querySelector('h3').offsetHeight,
      description: node.querySelector('p').offsetHeight,
      overflow: getComputedStyle(node).overflowY,
    }))
    console.log('PREVIEW', JSON.stringify({ width, height, ...before }))
    assert.ok(before.horizontal <= 1, 'Preview clips a long name')
    assert.ok(before.title > 0 && before.description > 0, 'Facts collapsed the task summary')
    assert.ok(before.vertical > 0 && before.overflow === 'auto', 'All workers must be reachable')
    await preview.hover()
    await page.mouse.wheel(0, 1800)
    await expect(preview.getByText('Steps')).toBeInViewport({ ratio: 0.95 })
    await input.fill('release t')
    await expect(preview.getByText('Steps')).toBeInViewport({ ratio: 0.95 })
    await input.fill('second')
    await expect(preview.getByRole('heading', { name: 'Second choice' })).toBeInViewport({ ratio: 0.95 })
    await expect.poll(() => preview.evaluate(node => node.scrollTop)).toBe(0)
    await expect(preview).not.toHaveAttribute('tabindex', '0')
    await expect(input).toBeFocused()
    // The trap must allow a keyboard user to read the same facts.
    await input.fill('release')
    await expect(preview.getByRole('heading', { name: /Release/ })).toBeVisible()
    for (let i = 0; i < 16; i++) {
      await page.keyboard.press('Shift+Tab')
      if (await preview.evaluate(node => node === document.activeElement)) break
      if (await input.evaluate(node => node === document.activeElement)) break
    }
    await expect(preview).toBeFocused({ timeout: 1000 })
    await page.keyboard.press('End')
    await expect(preview.getByText('Steps')).toBeInViewport({ ratio: 0.95 })
    // When CSS hides the focused preview, subsequent keys still belong to Search.
    await page.setViewportSize({ width: 767, height })
    await expect(input).toBeFocused({ timeout: 1000 })
    await expect(panel.locator('aside')).toHaveCount(0)
    await page.keyboard.type(' t')
    await expect(input).toHaveValue('release t')
    await page.setViewportSize({ width: 768, height })
    await expect(preview.getByRole('heading', { name: /Release/ })).toBeVisible()
    await expect(input).toBeFocused()
    await expect(preview).toHaveAttribute('tabindex', '0')
    await expect.poll(() => preview.evaluate(node => node.scrollTop)).toBe(0)
    console.log('PASS search preview', width, height)
  } finally {
    await context.close()
  }
}

// A 429 on the Tasks archive preview also applies to the same endpoint
// when opened from Ctrl+K. Keep both pending until the server permits them.
async function checkSharedLimit(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    let start
    const sent = []
    await page.route('**/todos?**', route => {
      const params = new URL(route.request().url()).searchParams
      const search = params.get('revealHidden') === 'true'
      const archive = params.get('isCompleted') === 'true'
      if (!search && archive && start === undefined) {
        start = performance.now()
        return route.fulfill({ status: 429, headers: { 'Retry-After': '3' }, json: { error: 'fixture' } })
      }
      if (start !== undefined && (search || archive)) {
        sent.push({ search, archive, after: performance.now() - start })
      }
      return route.fallback()
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Retry completed tasks' }).click()
    await page.keyboard.press('Control+k')
    const panel = page.locator('[data-command-palette]')
    await expect(panel.getByRole('combobox')).toBeFocused()
    await panel.getByRole('combobox').fill('flights')
    assert.ok(performance.now() - start < 3000, 'Did not exercise the server wait')
    await expect.poll(() => sent.length, { timeout: 6000 }).toBe(3)
    assert.deepEqual(sent.map(row => Number(row.search) * 2 + Number(row.archive)).sort(), [1, 2, 3])
    const delays = sent.map(row => row.after)
    assert.ok(delays.every(ms => ms >= 3000), `Tasks/search sent early: ${delays}`)
    await expect(panel.getByRole('option', { name: /Book the flights/ }).first()).toBeVisible()
    await expect(panel.getByRole('combobox')).toHaveValue('flights')
    console.log('PASS search shared limit', delays.map(Math.round))
  } finally {
    await context.close()
  }
}

// Ctrl+K can reverse the closing animation before the old list is detached.
// A fresh highlight then needs a fresh scroll position even for an empty query.
async function checkListScroll(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: 794 }, serviceWorkers: 'block', reducedMotion: 'no-preference',
  })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context, { dataset: 'extreme' })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const panel = page.locator('[data-command-palette]')
    const input = panel.getByRole('combobox')
    const list = panel.getByRole('listbox')
    const top = () => list.evaluate(node => node.parentElement.scrollTop)
    async function atStart() {
      await expect(input).toBeFocused()
      await expect.poll(top).toBe(0)
      const first = list.getByRole('option').first()
      await expect(first).toHaveAttribute('aria-selected', 'true')
      await expect(first).toBeInViewport({ ratio: 0.99 })
    }
    await expect(panel).toHaveCSS('transform', 'none')
    await atStart()
    const original = await list.elementHandle()
    await list.hover({ position: { x: 4, y: 25 } })
    await page.mouse.wheel(0, 510)
    await expect.poll(top).toBeGreaterThan(100)
    await page.mouse.move(1, 1)
    const before = await top()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+k')
    await expect(input).toBeFocused()
    await expect(panel).toHaveCSS('transform', 'none')
    assert.ok(await list.evaluate((node, old) => node === old, original), 'Missed the interrupted fold')
    await atStart()
    await input.press('PageDown')
    await input.press('PageDown')
    await expect.poll(top).toBeGreaterThan(100)
    await input.fill('e')
    await atStart()
    console.log('PASS search scroll', { width, before, after: await top() })
  } finally {
    await context.close()
  }
}

// Operators change the selected tab without moving focus out of the input.
// Counts can then change the width of earlier buttons even with the same operator.
async function checkTabs(browser, width, reduce) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, serviceWorkers: 'block',
    reducedMotion: reduce ? 'reduce' : 'no-preference',
  })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context, { dataset: 'extreme' })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const panel = page.locator('[data-command-palette]')
    const input = panel.getByRole('combobox')
    const strip = panel.getByRole('group', { name: 'Show', exact: true })
    await expect(input).toBeFocused()
    await expect(panel).toHaveCSS('transform', 'none')
    const top = await page.evaluate(() => window.scrollY)
    async function visible(label) {
      const current = strip.getByRole('button', { pressed: true })
      await expect(current).toHaveText(new RegExp('^' + label))
      await expect.poll(() => current.evaluate(button => {
        const tab = button.getBoundingClientRect()
        const bar = button.parentElement.getBoundingClientRect()
        return Math.max(bar.left - tab.left, tab.right - bar.right)
      }), { message: label + ' clipped at ' + width }).toBeLessThan(1)
      await expect(input).toBeFocused()
      assert.equal(await page.evaluate(() => window.scrollY), top)
    }
    await input.fill('>')
    await visible('Shortcuts')
    await input.fill('>new')
    await visible('Shortcuts')
    if (width === 1440) {
      await page.setViewportSize({ width: 320, height: 844 })
      await visible('Shortcuts')
    }
    await input.fill('@friend')
    await visible('People')
    await input.fill('#work')
    await visible('Categories')
    await input.fill('>add')
    await visible('Shortcuts')
    await input.fill('flights')
    await visible('All')
    console.log(JSON.stringify({ width, reduce, tabs: 'pass' }))
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const width of [390, 1440]) await checkReconnect(browser, width)
  for (const width of [320, 390, 1440]) {
    for (const reduce of [false, true]) await checkTabs(browser, width, reduce)
  }
  for (const width of [390, 1440]) await checkListScroll(browser, width)
  await checkSharedLimit(browser)
  for (const [width, height] of [[1440, 900], [800, 540]]) await checkPreview(browser, width, height)
  for (const pending of [false, true]) await checkHide(browser, pending)
  for (const width of [390, 1440]) {
    for (const method of ['pointer', 'keyboard']) await check(browser, width, method)
  }
} finally {
  await browser.close()
}
