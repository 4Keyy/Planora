#!/usr/bin/env node
// Measure the card itself and the category editor together through the last frame.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { installFrameGate } from './frame-gate.mjs'
import { installMockApi } from './mock-api.mjs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:3200' },
  channel: { type: 'string' },
  stall: { type: 'boolean', default: false },
  grid: { type: 'boolean', default: false },
  search: { type: 'boolean', default: false },
  quota: { type: 'boolean', default: false },
  focus: { type: 'boolean', default: false },
} })
const base = new URL(values.base)
assert.ok([values.grid, values.search, values.quota, values.stall, values.focus].filter(Boolean).length <= 1, 'Run one category check at a time')
assert.equal(base.protocol, 'http:')
assert.equal(base.hostname, '127.0.0.1')

function watch(panel, trigger) {
  const rows = window.categoryExit = []
  const start = panel.getBoundingClientRect()
  const top = window.scrollY
  const measure = () => {
    if (!panel.isConnected) return
    const a = panel.getBoundingClientRect()
    const b = trigger.getBoundingClientRect()
    rows.push({
      at: performance.now(),
      opacity: Number(getComputedStyle(panel).opacity),
      center: Math.hypot(a.x - b.x + (a.width - b.width) / 2, a.y - b.y + (a.height - b.height) / 2),
      size: Math.max(Math.abs(a.width - b.width), Math.abs(a.height - b.height)),
      drift: Math.max(Math.abs(a.x - start.x), Math.abs(a.y - start.y),
        Math.abs(a.width - start.width), Math.abs(a.height - start.height)),
      scroll: Math.abs(window.scrollY - top),
    })
  }
  const observer = new MutationObserver(measure)
  observer.observe(panel, { attributes: true, attributeFilter: ['style'] })
  // The timer can unmount the portal without another animation frame.
  // Measure that blind interval independently of Playwright's polling.
  window.categoryDetachedAt = null
  const removal = new MutationObserver(() => {
    if (panel.isConnected) return
    window.categoryDetachedAt = performance.now()
    removal.disconnect()
    observer.disconnect()
  })
  removal.observe(document.body, { childList: true })
  function tick() {
    if (!panel.isConnected) return observer.disconnect()
    measure()
    requestAnimationFrame(tick)
  }
  tick()
}

async function exitTrace(page) {
  const { rows, detachedAt } = await page.evaluate(() => ({
    rows: window.categoryExit, detachedAt: window.categoryDetachedAt,
  }))
  const last = rows.at(-1)
  assert.ok(Number.isFinite(detachedAt) && detachedAt >= last.at, 'Missing portal removal timestamp')
  return { rows, last, detachedAt, tailGap: detachedAt - last.at }
}

async function checkStalledExit(page, trigger, card, dialog, width, reduce) {
  await trigger.click()
  await expect(dialog).toHaveCSS('opacity', '1')
  await expect(dialog).toHaveCSS('transform', 'none')
  await dialog.evaluate(watch, await card.elementHandle())
  await page.evaluate(() => { window.holdFrames = true })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.categoryDetachedAt !== null, null, { polling: 20 })
  const { last } = await exitTrace(page)
  await page.evaluate(() => window.resumeFrames())
  await expect(trigger).toBeFocused()
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('')
  assert.equal(last.opacity, 0, 'Removed the editor while it was still visible')
  if (reduce) assert.ok(last.drift < 1, 'Moved during a reduced-motion fade')
  else assert.ok(last.center < 1 && last.size < 1, 'Missed the source card')
  console.log('PASS', width, reduce ? 'fade' : 'fold', 'with animation callbacks held')
}

async function checkOffscreenCard(page, reduce) {
  const trigger = page.getByRole('button', { name: 'Edit category Group 16', exact: true })
  const card = page.locator('[data-category-card]').filter({ has: trigger })
  const dialog = page.getByRole('dialog')
  await trigger.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await trigger.click()
  await expect(dialog).toHaveCSS('transform', 'none')
  await expect(dialog).toHaveCSS('opacity', '1')
  await page.setViewportSize({ width: 640, height: 754 })
  await page.mouse.move(620, 12)
  await page.waitForTimeout(650)
  await expect(trigger).not.toBeInViewport()
  await dialog.evaluate(watch, await card.elementHandle())
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await expect(trigger).toBeFocused()
  await expect(trigger).toBeInViewport({ ratio: 1 })
  const { rows, last, tailGap } = await exitTrace(page)
  const positions = new Set(rows.filter(r => r.scroll > 0).map(r => r.scroll))
  console.log('OFFSCREEN', { reduce, positions: positions.size, center: last.center, scroll: last.scroll, tailGap })
  assert.equal(positions.size, 1, 'Focus moved the card during exit')
  assert.equal(last.opacity, 0)
  if (reduce) assert.ok(rows.every(r => r.drift < 1))
  else assert.ok(last.center < 1 && last.size < 1, 'Missed the revealed card')
}

async function checkQueuedRename(page) {
  const button = name => page.getByRole('button', { name, exact: true })
  const card = button('Edit category Group 5')
  const reply = Promise.withResolvers()
  const url = '**/categories/api/v1/categories/20000000-0000-4000-8000-000000000005'
  const writes = []
  await page.route(url, async route => {
    const method = route.request().method()
    writes.push(method)
    if (method === 'DELETE') return route.fulfill({ status: 204 })
    await reply.promise
    await route.fulfill({ status: 404, json: { error: 'gone' } })
  })
  try {
    for (const name of ['Draft', 'Latest']) {
      await card.click()
      const dialog = page.getByRole('dialog', { name: 'Category Group 5' })
      const input = dialog.getByRole('textbox', { name: 'Name', exact: true })
      await expect(input).toHaveValue(name === 'Draft' ? 'Group 5' : 'Draft')
      await input.fill(name)
      await input.press('Escape')
      await expect(dialog).toHaveCount(0)
    }
    await button('Delete category Group 5').click()
    await page.getByRole('dialog', { name: 'Delete Category?' }).getByRole('button', { name: 'Delete Category', exact: true }).click()
    await expect(card).toHaveCount(0)
    assert.deepEqual(writes, ['PUT', 'DELETE'])
    const rejected = page.waitForResponse(url)
    reply.resolve()
    assert.equal((await rejected).status(), 404)
    // Cover a full autosave debounce after the late response.
    await page.waitForTimeout(800)
    assert.deepEqual(writes, ['PUT', 'DELETE'])
    await expect(page.getByText("Couldn't save category")).toHaveCount(0)
    console.log('PASS queued edits discarded after successful delete')
  } finally {
    reply.resolve()
  }
}

async function checkSearchEdit(page, width, mode) {
  const button = name => page.getByRole('button', { name, exact: true })
  const id = '20000000-0000-4000-8000-000000000005'
  const reply = Promise.withResolvers()
  let reads = 0
  let writes = 0
  await page.route('**/categories/api/v1/categories/' + id, async route => {
    assert.equal(route.request().method(), mode === 'rename' ? 'PUT' : 'DELETE')
    writes++
    await reply.promise
    if (mode === 'delete') return route.fulfill({ status: 204 })
    await route.fulfill({ json: { value: { ...route.request().postDataJSON(), id } } })
  })
  await page.route('**/todos/api/v1/todos?**', route => {
    const params = new URL(route.request().url()).searchParams
    if (params.has('categoryId') || params.get('revealHidden') !== 'true') return route.fallback()
    reads++
    const items = params.get('isCompleted') === 'true' ? [] : [{
      id: '30000000-0000-4000-8000-000000000005', userId: '22222222-2222-4222-8222-222222222222',
      title: 'Boarding pass', status: 'Todo', priority: 'Medium', isCompleted: false, tags: [],
      categoryId: id, categoryName: 'Group 5', categoryColor: '#0ea5e9', categoryIcon: 'Home', authorCategoryName: 'Other',
    }]
    return route.fulfill({ json: { items, totalCount: items.length, hasNextPage: false } })
  })
  try {
    if (mode === 'rename') {
      await button('Edit category Group 5').click()
      const input = page.getByRole('textbox', { name: 'Name', exact: true })
      await input.fill('Journeys')
      await input.press('Escape')
    } else {
      await button('Delete category Group 5').click()
      await page.getByRole('dialog', { name: 'Delete Category?' }).getByRole('button', { name: 'Delete Category', exact: true }).click()
    }
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect.poll(() => writes).toBe(1)
    await page.keyboard.press('Control+k')
    const field = page.getByRole('combobox')
    await field.fill('boarding')
    const row = page.getByRole('option', { name: /Boarding pass/ })
    await expect(row).toContainText('Group 5')
    reply.resolve()
    await expect(row).not.toContainText(/Group 5|Other/)
    await expect(row).toBeVisible()
    if (mode === 'rename') {
      await expect(row).toContainText('Journeys')
      await field.fill('journeys')
      await expect(row).toBeVisible()
    }
    await field.fill('group 5')
    await expect(row).toHaveCount(0)
    assert.equal(reads, 2)
    assert.equal(writes, 1)
    console.log(JSON.stringify({ width, mode, reads, writes }))
  } finally {
    reply.resolve()
  }
}

async function checkCountLimit(page, width, trigger, dialog, counts, denied) {
  const pages = []
  let deniedAt = 0
  await page.route('**/todos/api/v1/todos?**', async route => {
    const params = new URL(route.request().url()).searchParams
    if (!params.has('categoryId')) return route.fallback()
    pages.push({ completed: params.get('isCompleted'), after: Date.now() - deniedAt })
    await route.fulfill({ json: { items: [], totalCount: 0 } })
  })
  counts.resolve()
  deniedAt = await denied
  await page.waitForTimeout(100)
  await trigger.click()
  await expect(dialog.getByRole('textbox', { name: 'Name', exact: true })).toBeVisible()
  const opened = Date.now() - deniedAt
  assert.ok(opened < 2000, 'Editor waited for the quota window')
  await expect.poll(() => pages.length).toBe(2)
  assert.deepEqual(pages.map(p => p.completed).sort(), ['false', 'true'])
  console.log(JSON.stringify({ width, opened, pages }))
  assert.ok(pages.every(p => p.after >= 2000), 'Editor bypassed Retry-After')
}

async function checkPendingDelete(page) {
  const button = name => page.getByRole('button', { name, exact: true })
  const prompt = page.getByRole('dialog', { name: 'Delete Category?' })
  const reply = Promise.withResolvers()
  let writes = 0
  await page.route('**/categories/api/v1/categories/20000000-0000-4000-8000-000000000002', async route => {
    assert.equal(route.request().method(), 'DELETE')
    writes++
    await reply.promise
    await route.fulfill({ status: 204 })
  })
  try {
    for (let i = 0; i < 2; i++) {
      await button('Delete category Group 2').click()
      await prompt.getByRole('button', { name: 'Delete Category', exact: true }).click()
      await expect(prompt).toHaveCount(0)
    }
    await button('Delete category Group 1').click()
    await expect(prompt).toHaveAccessibleDescription(/"Group 1"/)
    reply.resolve()
    await expect(page.locator('[aria-label="Edit category Group 2"]')).toHaveCount(0)
    await expect(prompt).toHaveAccessibleDescription(/"Group 1"/)
    await prompt.getByRole('button', { name: 'Cancel' }).click()
    await expect(prompt).toHaveCount(0)
    await expect(button('Edit category Group 1')).toBeVisible()
    assert.equal(writes, 1)
  } finally {
    reply.resolve()
  }
}

// Count reads of Motion's card wrappers separately from the editor's legitimate
// measurement of the source surface. This context closes after the probe.
async function checkGrid(page, trigger, dialog, width) {
  await trigger.evaluate(button => {
    const wrappers = new Set([...document.querySelectorAll('[data-category-card]')].map(el => el.parentElement))
    const read = Element.prototype.getBoundingClientRect
    const events = window.gridEvents = []
    let current
    Element.prototype.getBoundingClientRect = function (...args) {
      if (current && wrappers.has(this)) current.calls++
      return read.apply(this, args)
    }
    const start = state => {
      current = { time: performance.now(), calls: 0, state }
      events.push(current)
    }
    button.addEventListener('click', () => start('open'), true)
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') start('closed')
    }, true)
    const observer = new MutationObserver(() => {
      if (!current) return
      const panel = document.querySelector('[role=dialog]')
      if (panel?.dataset.state !== current.state) return
      current.duration = performance.now() - current.time
      current = null
    })
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-state'], childList: true, subtree: true })
  })
  for (let i = 0; i < 5; i++) {
    await trigger.click()
    await expect(dialog).toHaveCSS('opacity', '1')
    await expect(dialog).toHaveCSS('transform', 'none')
    await page.mouse.move(width - 10, 15)
    await page.waitForTimeout(300)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await expect(trigger).toBeFocused()
  }
  const events = await page.evaluate(() => window.gridEvents)
  console.log(JSON.stringify({ width, events }))
  assert.equal(events.length, 10)
  for (const [i, sample] of events.entries()) {
    assert.equal(sample.state, i % 2 ? 'closed' : 'open')
    assert.ok(Number.isFinite(sample.duration))
    assert.equal(sample.calls, 0, 'Unchanged category grid measured on ' + sample.state)
  }
}

async function checkEarlyFocus(page, trigger, dialog) {
  // Choose the field as soon as the portal mounts, before the deferred
  // initial focus. Playwright's normal click waits for a stable rectangle.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const field = document.querySelector('[role="dialog"] input[id$="-description"]')
      if (!field) return
      observer.disconnect()
      field.focus({ preventScroll: true })
    })
    observer.observe(document.body, { childList: true, subtree: true })
  })
  await trigger.click()
  await expect(dialog).toHaveCSS('transform', 'none')
  const field = dialog.getByRole('textbox', { name: 'Description' })
  await expect(field).toBeFocused({ timeout: 1000 })
  await page.keyboard.type('Early edit')
  await expect(field).toHaveValue('Early edit')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
}

async function check(browser, width, height, reduce, edit) {
  const context = await browser.newContext({
    viewport: { width, height }, serviceWorkers: 'block',
    reducedMotion: reduce ? 'reduce' : 'no-preference',
  })
  const counts = Promise.withResolvers()
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    if (values.stall) await page.addInitScript(installFrameGate)
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', e => errors.push(e.name))
    await page.route('**/categories/api/v1/categories', route => route.fulfill({ json: {
      value: Array.from({ length: 48 }, (_, i) => ({
        id: '20000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
        name: 'Group ' + (i + 1), color: '#0ea5e9', icon: 'Home', displayOrder: i + 1,
        description: i % 2 ? null : 'Description',
      })),
    } }))
    const denied = Promise.withResolvers()
    let requested = false
    await page.route('**/todos/api/v1/todos/category-counts', async route => {
      requested = true
      await counts.promise
      if (values.quota) {
        denied.resolve(Date.now())
        return route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} })
      }
      await route.fulfill({ json: [{ categoryId: '20000000-0000-4000-8000-000000000002', openCount: 3 }] })
    })
    await page.goto(base.origin + '/categories', { waitUntil: 'domcontentloaded' })
    if (edit) {
      counts.resolve()
      await checkSearchEdit(page, width, edit)
      assert.deepEqual(errors, [])
      return
    }
    const trigger = page.getByRole('button', { name: 'Edit category Group 2', exact: true })
    const card = page.locator('[data-category-card]').filter({ has: trigger })
    const dialog = page.getByRole('dialog')
    await expect.poll(() => requested).toBe(true)
    await expect(trigger).toBeVisible({ timeout: 2000 })
    await page.waitForTimeout(800)
    await expect(trigger).not.toHaveAttribute('aria-describedby', /./)
    if (values.focus) {
      counts.resolve()
      await checkEarlyFocus(page, trigger, dialog)
      assert.deepEqual(errors, [])
      console.log('PASS category focus', width, reduce)
      return
    }
    if (values.quota) {
      await checkCountLimit(page, width, trigger, dialog, counts, denied.promise)
      assert.deepEqual(errors, [])
      return
    }
    const grid = () => page.locator('[data-category-card]').evaluateAll(cards => cards.slice(0, 4).flatMap(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return [x, y, width, height]
    }))
    const before = await grid()
    assert.equal(before.length, 16)
    counts.resolve()
    await expect(trigger).toHaveAccessibleDescription('3 open tasks')
    await expect(page.getByRole('button', { name: 'Edit category Group 1', exact: true })).toHaveAccessibleDescription('0 open tasks')
    const after = await grid()
    assert.equal(after.length, before.length)
    const shift = Math.max(...after.map((value, i) => Math.abs(value - before[i])))
    assert.ok(shift < 1, 'Grid moved when optional counts arrived')
    if (values.stall) {
      await checkStalledExit(page, trigger, card, dialog, width, reduce)
      assert.deepEqual(errors, [])
      return
    }
    if (values.grid) {
      await checkGrid(page, trigger, dialog, width)
      assert.deepEqual(errors, [])
      return
    }
    const measurements = []
    for (const mode of ['still', 'resize', 'wheel']) {
      await trigger.click()
      await expect(dialog).toHaveCSS('opacity', '1')
      await expect(dialog).toHaveCSS('transform', 'none')
      const w = mode === 'resize' ? width === 1440 ? 980 : 640 : width
      if (mode === 'resize') await page.setViewportSize({ width: w, height: height - 90 })
      await page.mouse.move(w - 12, 12)
      await page.waitForTimeout(650)
      await dialog.evaluate(watch, await card.elementHandle())
      await page.keyboard.press('Escape')
      if (mode === 'wheel') await page.mouse.wheel(0, 420)
      await dialog.waitFor({ state: 'detached' })
      await expect(trigger).toBeFocused()
      await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('')
      const { rows, last, detachedAt, tailGap } = await exitTrace(page)
      const drift = Math.max(...rows.map(r => r.drift))
      const scrolled = Math.max(...rows.map(r => r.scroll))
      const gap = Math.max(...rows.slice(1).map((r, i) => r.at - rows[i].at))
      const fading = rows.filter(r => r.opacity > 0 && r.opacity < 1).length
      const slowFrames = await page.evaluate(([start, end]) =>
        performance.getEntriesByType('long-animation-frame')
          .filter(frame => frame.startTime <= end && frame.startTime + frame.duration >= start)
          .map(frame => ({
            duration: frame.duration, blocking: frame.blockingDuration,
            beforeRender: frame.renderStart > 0 ? frame.renderStart - frame.startTime : null,
            scripts: frame.scripts.map(script => [script.sourceFunctionName, script.duration]),
          })), [rows[0].at, detachedAt])
      console.log(JSON.stringify({ width, reduce, mode, shift, samples: rows.length, gap, tailGap, fading, last, drift, scrolled, slowFrames }))
      measurements.push({ mode, last, fading, scrolled, drift })
      if (mode === 'resize') {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(650)
      }
    }
    await page.mouse.wheel(0, 200)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    if (!reduce) {
      await checkPendingDelete(page)
      console.log('PASS', width, 'one pending delete, second confirmation preserved')
    }
    if (width === 1440 && !reduce) await checkQueuedRename(page)
    if (width === 390) await checkOffscreenCard(page, reduce)
    assert.deepEqual(errors, [])
    for (const { mode, last, fading, scrolled, drift } of measurements) {
      assert.equal(last.opacity, 0, mode + ': detached before the fade finished')
      assert.ok(fading > 0, mode + ': no intermediate opacity')
      assert.equal(scrolled, 0, 'Scrolled behind the closing editor')
      if (reduce) assert.ok(drift < 1, 'Moved during a reduced-motion fade')
      else assert.ok(last.center < 1 && last.size < 1, 'Missed the source card')
    }
  } finally {
    counts.resolve()
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
const failures = []
try {
  const sizes = [[1440, 900], [390, 844], [768, 1024]]
  for (const [width, height] of sizes) {
    const cases = values.search
      ? [{ reduce: false, edit: 'rename' }, { reduce: false, edit: 'delete' }]
      : (values.grid || values.quota ? [false] : [false, true]).map(reduce => ({ reduce }))
    for (const { reduce, edit } of cases) {
      try {
        await check(browser, width, height, reduce, edit)
      } catch (error) {
        failures.push(new Error(`width=${width}, reducedMotion=${reduce}, mode=${edit ?? 'editor'}`, { cause: error }))
      }
    }
  }
} finally {
  await browser.close()
}
if (failures.length) throw new AggregateError(failures, 'Category checks failed')
