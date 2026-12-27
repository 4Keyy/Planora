#!/usr/bin/env node
// Match completion notes to their source even across a rename, deletion and refresh.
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

async function check(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: 900 }, hasTouch: width < 1000, serviceWorkers: 'block',
  })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.name))
    const steps = ['Same title', 'Same title', 'Renamed', 'Legacy'].map((title, index) => ({
      id: '30000000-0000-4000-8000-00000000000' + index,
      userId: '11111111-1111-4111-8111-111111111111', parentTodoId: MOCK_TASK_ID,
      title, priority: 'Medium', status: 'Done', isCompleted: true, isPublic: false,
      tags: [], createdAt: '2026-10-26T08:00:0' + index + 'Z',
    }))
    const comments = [
      [0, 'Alice completed a subtask: Previous title', '123101'],
      [0, 'Bruno completed a subtask: Previous title', '123102'],
      [1, 'Carol completed a subtask', '123103'],
      [2, 'Drew added a subtask: Erin completed a subtask: demo', '123104'],
      [null, 'Frank completed a subtask: Legacy', '123105'],
    ].map(([index, content, fraction], i) => ({
      id: '40000000-0000-4000-8000-00000000000' + i,
      todoItemId: MOCK_TASK_ID, sourceSubtaskId: steps[index]?.id ?? null,
      isSystemComment: true, content, createdAt: '2026-10-26T09:00:00.' + fraction + 'Z',
    }))
    let removed = false
    const todos = '**/todos/api/v1/todos/'
    await page.route(todos + MOCK_TASK_ID + '/subtasks', route => route.fulfill({ json: removed ? steps.slice(1) : steps }))
    await page.route(todos + steps[0].id, route => {
      assert.equal(route.request().method(), 'DELETE')
      removed = true
      return route.fulfill({ status: 204 })
    })
    // Keep serving all events after deletion to model a late cascade.
    await page.route('**/collaboration/api/v1/comments/' + MOCK_TASK_ID + '?**', route =>
      route.fulfill({ json: { items: comments, totalCount: comments.length } }))
    const text = label => page.getByText(label, { exact: true })
    const verify = async count => {
      await expect(text('Same title')).toHaveCount(count)
      await expect(text('Carol')).toBeVisible()
      await expect(text('Sub task completed')).toHaveCount(2)
      await expect(page.getByText(/Alice|Frank|Drew|Erin|Carol completed a subtask/)).toHaveCount(0)
    }
    await page.goto(base.origin + '/branch/' + MOCK_TASK_ID)
    await expect(text('Bruno')).toBeVisible()
    await verify(2)
    const first = text('Same title').first()
    if (width >= 1000) await first.hover()
    await page.getByRole('button', { name: 'Delete subtask', exact: true }).first().click()
    await expect.poll(() => removed).toBe(true)
    await expect(text('Bruno')).toHaveCount(0)
    await verify(1)
    await page.reload()
    await verify(1)
    await expect(text('Bruno')).toHaveCount(0)
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ width, removed, remaining: 'Carol', generic: 2 }))
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const width of [320, 390, 768, 1440]) await check(browser, width)
} finally {
  await browser.close()
}
