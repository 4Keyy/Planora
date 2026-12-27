#!/usr/bin/env node
// Exercise a headerless gateway 429 while the very first New Task picker is open.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { installMockApi } from './mock-api.mjs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:3200' },
  channel: { type: 'string' },
} })
const base = new URL(values.base)
assert.equal(base.protocol, 'http:')
assert.equal(base.hostname, '127.0.0.1')

async function check(browser, width, scenario) {
  const exhausted = scenario === 'categories-exhausted'
  const category = scenario === 'categories' || exhausted
  const manual = scenario === 'manual'
  const context = await browser.newContext({
    viewport: { width, height: 844 }, hasTouch: width < 768, serviceWorkers: 'block',
  })
  const errors = []
  const reads = []
  const pickerOpen = Promise.withResolvers()
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    await context.route(url => url.pathname === (category ? '/categories/api/v1/categories' : '/friendships'),
      async route => {
        if (route.request().method() !== 'GET') return route.fallback()
        reads.push(performance.now())
        if (reads.length > (exhausted ? 4 : 1)) return route.fallback()
        // Hold the first response so a slow machine cannot miss the loading state.
        if (!await pickerOpen.promise) return route.abort()
        reads[reads.length - 1] = performance.now()
        await route.fulfill(manual
          ? { status: 400, json: { error: 'fixture' } }
          : { status: 429, json: { retryAfter: 2 } })
      })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => errors.push(error.message))
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(base.origin + (manual ? '/dashboard' : '/tasks'), { waitUntil: 'domcontentloaded' })
    await button('Open create task panel').click()
    const title = page.getByPlaceholder('What needs to be done?')
    await title.fill('Keep this draft')
    await button(category ? 'Category' : 'Private task').click()
    await expect(page.getByText(category ? 'Loading categories…' : 'Loading friends…')).toBeVisible()
    pickerOpen.resolve(true)
    if (exhausted) {
      await expect(page.getByText('Couldn’t load categories', { exact: true })).toBeVisible({ timeout: 12000 })
      assert.equal(reads.length, 4)
      await button('Try again').click()
    }
    if (manual) {
      await expect(page.getByText('Couldn’t load friends.')).toBeVisible()
      await expect(page.getByText(/No friends to share/)).toHaveCount(0)
      await button('Retry friends').click()
    }
    const option = category
      ? page.getByRole('group', { name: 'Categories', exact: true }).getByText('Travel', { exact: true })
      : button('Share with Sam Rivera')
    await expect(option).toBeVisible({ timeout: 8000 })
    await expect(title).toHaveValue('Keep this draft')
    await expect(button('Private task')).toBeVisible()
    assert.equal(reads.length, exhausted ? 5 : 2)
    const gaps = reads.slice(1).map((at, i) => Math.round(at - reads[i]))
    if (!manual) gaps.forEach((gap, i) => assert.ok(gap >= 1990, 'Retry ' + (i + 1) + ' too early at ' + gap + ' ms'))
    assert.deepEqual(errors, [])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    console.log('PASS', width, scenario, gaps.join(', '), 'ms')
  } finally {
    pickerOpen.resolve(false)
    await context.close()
  }
}

// Confirmed writes must survive a 429 while the picker remains open.
async function checkWrite(browser, width, scenario) {
  const pending = scenario === 'created-pending'
  const deleting = scenario === 'deleted'
  const context = await browser.newContext({
    viewport: { width, height: 844 }, hasTouch: width < 768, serviceWorkers: 'block',
  })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    const button = name => page.getByRole('button', { name, exact: true })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    let writes = 0
    let reads = 0
    await page.route('**/categories/api/v1/categories**', route => {
      if (route.request().method() === 'DELETE') {
        assert.ok(deleting && route.request().url().endsWith('/20000000-0000-4000-8000-000000000003'))
        writes++
        return route.fulfill({ status: 204 })
      }
      if (route.request().method() === 'POST') {
        assert.ok(!deleting)
        writes++
        return route.fulfill({ status: 201, json: { value: {
          ...route.request().postDataJSON(), id: '55000000-0000-4000-8000-000000000001',
        } } })
      }
      reads++
      return pending || writes ? route.fulfill({ status: 429, json: { retryAfter: 30 } }) : route.fallback()
    })
    await page.goto(base.origin + (width === 1440 ? '/dashboard' : '/tasks'), { waitUntil: 'domcontentloaded' })
    await button('Open create task panel').click()
    const title = page.getByPlaceholder('What needs to be done?')
    await title.fill('Keep this draft')
    await button('Category').click()
    if (deleting) {
      await button('Work').click()
      await expect(button('Category')).toContainText('Work')
      await button('Category').click()
      if (width === 1440) await button('Work').hover()
      await button('Delete Work').click()
      await expect(button('Work')).toHaveCount(0)
      await expect(button('Travel')).toBeVisible()
      await expect(button('Category')).toContainText('None')
      await expect.poll(() => reads).toBe(2)
    } else {
      await createCategory(page, button, pending)
    }
    await expect(title).toHaveValue('Keep this draft')
    assert.deepEqual({ writes, reads }, { writes: 1, reads: deleting ? 2 : 1 })
    assert.deepEqual(errors, [])
    console.log('PASS', width, scenario, { writes, reads })
  } finally {
    await context.close()
  }
}

async function createCategory(page, button, pending) {
  if (pending) {
    await expect(page.getByText('Loading categories…')).toBeVisible()
    await button('Create new category').click()
    await page.getByRole('textbox', { name: 'Category name' }).fill('Groceries')
  } else {
    await page.getByRole('searchbox', { name: 'Find a category' }).fill('Groceries')
    await button('Create “Groceries”').click()
  }
  await button('Create').click()
  await expect(button('Category')).toContainText('Groceries')
  await button('Category').click()
  await expect(button('Groceries')).toHaveAttribute('aria-pressed', 'true')
}

// A confirmed autosave belongs to the session, even after the category page unmounts.
async function checkLateRename(browser, width, surface) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, hasTouch: width < 768, serviceWorkers: 'block',
  })
  const save = Promise.withResolvers()
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context, { dataset: surface === 'search' ? 'extreme' : 'rich' })
    const page = await context.newPage()
    const button = name => page.getByRole('button', { name, exact: true })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const id = '20000000-0000-4000-8000-000000000003'
    let reads = 0
    let writes = 0
    await page.route('**/categories/api/v1/categories', route => {
      reads++
      return route.fallback()
    })
    await page.route('**/categories/api/v1/categories/' + id, async route => {
      assert.equal(route.request().method(), 'PUT')
      const data = route.request().postDataJSON()
      assert.equal(data.name, 'Studio')
      writes++
      await save.promise
      await route.fulfill({ json: { value: { ...data, id } } })
    })
    await page.goto(base.origin + '/categories', { waitUntil: 'domcontentloaded' })
    await button('Edit category Work').click()
    await page.getByRole('textbox', { name: /Name/ }).fill('Studio')
    await button('Done').click()
    await expect.poll(() => writes).toBe(1)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    if (width < 768) await button('Open menu').click()
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks', exact: true }).click()
    await page.waitForURL(base.origin + '/tasks')
    if (surface === 'search') {
      await button('Search').click()
      const field = page.getByRole('combobox', { name: 'Search tasks and shortcuts' })
      await field.fill('#work')
      await expect(page.getByRole('option', { name: /Work/ })).toBeVisible()
      await field.press('Tab')
      const scoped = page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox')
      await expect(scoped).toHaveAccessibleName('Search in Work')
      await scoped.fill('description')
      const list = page.getByRole('listbox', { name: 'Results' })
      const match = list.getByRole('option', { name: /deliberately excessive task title/ }).first()
      await expect(match).toBeVisible()
      await expect(scoped).toBeFocused()
      const top = () => list.evaluate(node => node.parentElement.scrollTop)
      await list.evaluate(node => { node.parentElement.scrollTop = 100 })
      await expect.poll(top).toBe(100)
      save.resolve()
      await expect(scoped).toHaveAccessibleName('Search in Studio')
      await expect(button('Stop narrowing to Studio')).toBeVisible()
      await expect(scoped).toBeFocused()
      await expect(scoped).toHaveValue('description')
      await expect(match).toBeVisible()
      assert.equal(await top(), 100, 'A late rename moved the results back to the start')
    } else {
      await button('Open create task panel').click()
      const title = page.getByPlaceholder('What needs to be done?')
      await title.fill('Keep this draft')
      await button('Category').click()
      await expect(button('Work')).toBeVisible()
      save.resolve()
      await expect(button('Studio')).toBeVisible()
      await expect(button('Work')).toHaveCount(0)
      await button('Studio').click()
      await expect(button('Category')).toContainText('Studio')
      await expect(title).toHaveValue('Keep this draft')
    }
    assert.deepEqual({ reads, writes }, { reads: 1, writes: 1 })
    assert.deepEqual(errors, [])
    console.log('PASS', width, 'late rename', surface, { reads, writes })
  } finally {
    save.resolve()
    await context.close()
  }
}

const browser = await chromium.launch({ channel: values.channel })
try {
  for (const width of [390, 1440]) {
    await checkLateRename(browser, width, 'new task')
    await checkLateRename(browser, width, 'search')
    for (const scenario of ['deleted', 'created-pending', 'created']) await checkWrite(browser, width, scenario)
  }
  for (const width of [320, 390, 1440]) {
    for (const scenario of ['categories-exhausted', 'categories', 'friends', 'manual']) await check(browser, width, scenario)
  }
} finally {
  await browser.close()
}
