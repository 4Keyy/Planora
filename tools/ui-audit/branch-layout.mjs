#!/usr/bin/env node
// Check a full-length Auth name in the note, the thread and a reply to a reply.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { installMockApi, MOCK_TASK_ID as id, MOCK_USER } from './mock-api.mjs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:3200' },
  channel: { type: 'string' },
} })
const base = new URL(values.base)
assert.equal(base.protocol, 'http:')
assert.equal(base.hostname, '127.0.0.1')

const authorName = 'Я'.repeat(100) + ' ' + 'Z'.repeat(100)
const original = {
  id: 'a', todoItemId: id, authorId: '22222222-2222-4222-8222-222222222222',
  authorName, content: 'Please review the note', createdAt: '2026-10-05T12:00:00Z',
  isOwn: false, isEdited: false,
}
const reply = {
  ...original, id: 'b', content: 'Reviewed', createdAt: '2026-10-05T12:00:01Z',
  replyToType: 'comment', replyToId: original.id, replyToAuthorId: original.authorId,
  replyToAuthorName: authorName, replyToPreview: original.content,
}
const items = [
  { ...original, id: 'intro', content: 'Overview', isGenesisComment: true, createdAt: '2026-10-04T12:00:00Z' },
  original, reply,
  { ...reply, id: 'nested', authorId: MOCK_USER.userId, authorName: 'Owner', isOwn: true,
    content: 'Last reply', replyToId: reply.id, replyToPreview: reply.content, createdAt: '2026-10-05T12:00:03Z' },
]

async function check(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: 940 }, hasTouch: width < 768, serviceWorkers: 'block',
  })
  const errors = []
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(9000)
    page.on('pageerror', error => errors.push(error.name))
    let rows = items
    await page.route('**/comments/**', route => route.fulfill({ json: { items: rows, totalCount: rows.length } }))
    await page.goto(base.origin + '/branch/' + id, { waitUntil: 'domcontentloaded' })
    await page.getByText('Last reply', { exact: true }).waitFor()
    await page.evaluate(() => document.fonts.ready)
    const heading = page.getByRole('heading', { name: 'Book the flights for the spring trip' })
    await expect.poll(() => heading.evaluate(el => el.clientWidth)).toBeGreaterThan(200)
    const quote = page.getByRole('button', { name: 'Go to the quoted message' })
    const feed = page.locator('.branch-scroll').filter({ has: quote })
    await expect.poll(() => feed.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await expect(quote.getByText('Reviewed', { exact: true })).toBeVisible()
    assert.ok(await quote.getByText('Reviewed', { exact: true }).evaluate(el => el.clientWidth >= 30))
    const names = feed.getByText(authorName, { exact: true })
    await expect(names).toHaveCount(4)
    assert.ok(await names.evaluateAll(nodes => nodes.every(node =>
      node.getBoundingClientRect().right <= innerWidth && node.getBoundingClientRect().left >= 0)))

    // Use real wheel input outside the zoomable audience map. Do not let Playwright
    // scroll an otherwise unreachable composer into view before the hit test.
    const composer = page.locator('textarea[aria-label]').last()
    const canHit = element => {
      const r = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
    }
    await page.mouse.move(34, 310)
    await expect.poll(async () => {
      if (await composer.evaluate(canHit)) return true
      await page.mouse.wheel(0, 535)
      return false
    }, { timeout: 8500, intervals: [250] }).toBe(true)
    await composer.click()
    await page.keyboard.type('Keep this reply')
    await quote.scrollIntoViewIfNeeded()
    await expect.poll(() => quote.evaluate(canHit)).toBe(true)
    await quote.click()
    await expect(composer).toHaveValue('Keep this reply')

    // Let the regular 9s poll reconcile a changed quote without touching the reply's
    // content or edit timestamp. Then serve the reply as a standalone message.
    const updated = 'Review updated'
    rows = items.map(row => row.id === 'b' ? { ...row, content: updated }
      : row.id === 'nested' ? { ...row, replyToPreview: updated } : row)
    await expect(quote.getByText(updated, { exact: true })).toBeVisible({ timeout: 16000 })
    rows = rows.map(row => row.id === 'nested' ? {
      ...row, replyToId: null, replyToType: null, replyToAuthorId: null,
      replyToAuthorName: null, replyToPreview: null,
    } : row)
    await expect(quote).toHaveCount(0, { timeout: 16000 })
    await expect(page.getByText('Last reply', { exact: true })).toBeVisible()
    await expect(composer).toHaveValue('Keep this reply')
    assert.deepEqual(errors, [])
    console.log('PASS branch', width, 'title, names, nested quote, live edits, detachment and draft')
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const width of [320, 390, 1440]) await check(browser, width)
} finally {
  await browser.close()
}
