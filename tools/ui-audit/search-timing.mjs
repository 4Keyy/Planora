#!/usr/bin/env node
// Print one JSON record per open. The clock starts on the actual click or keydown,
// after sign-in. Pointer hover may already have started the two task reads.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { installMockApi } from './mock-api.mjs'
import { checkDependency } from './search-compare.mjs'
import { driverModes, driverTiming } from './search-driver.mjs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test')
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:3200' },
  channel: { type: 'string' },
  'fresh-browser': { type: 'boolean', default: false },
  'trace-input': { type: 'boolean', default: false },
  'trace-driver': { type: 'string' },
  'settle-ms': { type: 'string', default: '0' },
  width: { type: 'string', default: '1440' },
} })
const base = new URL(values.base)
assert.equal(base.protocol, 'http:')
assert.equal(base.hostname, '127.0.0.1')
const width = Number(values.width)
assert.ok(Number.isSafeInteger(width) && width >= 320 && width <= 3840)
const freshBrowser = values['fresh-browser']
const mode = values['trace-driver']
assert.ok(mode === undefined || driverModes.includes(mode), 'Expected --trace-driver checked or immediate')
const traceInput = values['trace-input'] || mode !== undefined
const settleMs = Number(values['settle-ms'])
assert.ok(Number.isSafeInteger(settleMs) && settleMs >= 0 && settleMs <= 10000)
const delayAfterOpenMs = 600
const launch = () => chromium.launch({ channel: values.channel })

function instrument(traceInput) {
  let sample
  const observe = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      if (sample && entry.startTime >= sample.start && entry.startTime < sample.start + 1000) {
        sample.long.push([Math.round(entry.startTime - sample.start), Math.round(entry.duration)])
      }
    }
  })
  observe.observe({ type: 'longtask' })
  if (traceInput) {
    // Capture and bubble bound the synchronous work for each input. A frame gap
    // and an event waiting for dispatch are different from a slow handler.
    const ms = time => Math.round(time * 10) / 10
    const inField = e => sample && e.target.matches('[data-command-palette] input')
    window.addEventListener('keydown', e => {
      if (!inField(e) || e.ctrlKey || e.key.length !== 1) return
      const now = performance.now()
      sample.keystrokes.push({ down: ms(now - sample.start), wait: ms(now - e.timeStamp) })
    }, true)
    const mark = phase => e => {
      if (!inField(e) || (phase === 'up' && e.key.length !== 1)) return
      const stroke = sample.keystrokes.at(-1)
      if (stroke) stroke[phase] ??= ms(performance.now() - sample.start)
    }
    window.addEventListener('input', mark('capture'), true)
    window.addEventListener('input', mark('bubble'))
    window.addEventListener('keyup', mark('up'), true)
  }
  const start = () => {
    const data = sample = window.paletteTiming = { start: performance.now(), frames: [], long: [], rows: [] }
    if (traceInput) data.keystrokes = []
    let previous
    const frame = () => {
      const now = Math.round(performance.now() - data.start)
      data.frames.push(now)
      const panel = document.querySelector('[data-command-palette]')
      if (panel) {
        if (data.visible == null && Number(getComputedStyle(panel).opacity) > 0 && panel.getClientRects().length) {
          data.visible = now
        }
        const list = panel.querySelector('[role=listbox]')
        const status = panel.querySelector('[role=status]')?.textContent
        if (status !== 'Loading tasks' && list) {
          const text = list.textContent
          if (previous !== text) {
            previous = text
            data.rows.push(now)
          }
          if (data.typed != null && data.match == null && text.includes('Book the flights')) data.match = now
        }
      }
      if (now < 1000) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }
  window.addEventListener('keydown', e => {
    if (e.ctrlKey && e.code === 'KeyK') start()
  }, true)
  window.addEventListener('click', e => {
    if (e.target.closest('button[aria-label="Search"]')) start()
  }, true)
  window.addEventListener('input', e => {
    if (sample && e.target.matches('[data-command-palette] input')) {
      const elapsed = Math.round(performance.now() - sample.start)
      sample.input ??= elapsed
      if (e.target.value === 'flights') sample.typed = elapsed
    }
  }, true)
  window.addEventListener('focusin', e => {
    if (sample && e.target.matches('[data-command-palette] input')) {
      sample.focus ??= Math.round(performance.now() - sample.start)
    }
  }, true)
}

async function measure(browser, scenario, method) {
  const context = await browser.newContext({
    viewport: { width, height: width < 768 ? 844 : 900 }, serviceWorkers: 'block',
  })
  const opened = Promise.withResolvers()
  const delayedPath = scenario === 'categories' ? '/categories/api/v1/categories'
    : scenario === 'friends' ? '/friendships' : undefined
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context, { dataset: scenario === 'empty' ? 'empty' : 'extreme' })
    const requests = { categories: 0, friends: 0, open: 0, done: 0 }
    const errors = []
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(instrument, traceInput)
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      const params = url.searchParams
      if (url.pathname === '/categories/api/v1/categories' || url.pathname === '/friendships') {
        const name = url.pathname === '/friendships' ? 'friends' : 'categories'
        requests[name]++
        if (scenario === name) {
          // A category preload can start long before the search button is pressed.
          await opened.promise
          await new Promise(resolve => setTimeout(resolve, delayAfterOpenMs))
        }
      } else if (url.pathname.endsWith('/todos') && params.get('revealHidden') === 'true') {
        requests[params.get('isCompleted') === 'true' ? 'done' : 'open']++
        if (scenario === 'unavailable') return route.fulfill({ status: 503, json: { error: 'fixture' } })
      }
      return route.fallback()
    })
    await page.goto(base.origin + '/tasks', { waitUntil: 'domcontentloaded' })
    const button = page.getByRole('button', { name: 'Search', exact: true })
    await expect(button).toBeEnabled({ timeout: 10000 })
    if (settleMs) await page.waitForTimeout(settleMs)
    const panel = page.locator('[data-command-palette]')
    for (let iteration = 0; iteration < 4; iteration++) {
      if (method === 'pointer') await button.click()
      else await page.keyboard.press('Control+k')
      if (iteration === 0) opened.resolve()
      const input = panel.getByRole('combobox')
      const checking = mode && performance.now()
      if (mode !== 'immediate') await expect(input).toBeFocused()
      const send = mode && performance.now()
      await page.keyboard.type('flights')
      const done = mode && performance.now()
      if (mode === 'immediate') await expect(input).toBeFocused()
      await expect(input).toHaveValue('flights')
      await page.waitForFunction(() => window.paletteTiming?.frames.at(-1) >= 1000)
      const sample = await page.evaluate(() => window.paletteTiming)
      assert.ok([sample.focus, sample.visible, sample.input, sample.typed].every(Number.isFinite))
      assert.ok(sample.rows.length)
      if (iteration === 0 && delayedPath) {
        // Read the browser's own clock after frame sampling, including preloads
        // whose start precedes the click. No URLs or request headers are saved.
        await page.waitForFunction(path => performance.getEntriesByType('resource')
          .some(e => new URL(e.name).pathname === path), delayedPath)
        sample.dependency = await page.evaluate(path => {
          const entry = performance.getEntriesByType('resource').find(e => new URL(e.name).pathname === path)
          const origin = window.paletteTiming.start
          return { start: Math.round(entry.startTime - origin), end: Math.round(entry.responseEnd - origin) }
        }, delayedPath)
      }
      checkDependency({ scenario, iteration, delayAfterOpenMs, dependency: sample.dependency })
      if (mode) {
        const probes = []
        for (let i = 0; i < 3; i++) {
          const before = performance.now()
          const browserNow = await page.evaluate(() => performance.now())
          probes.push([before, browserNow, performance.now()])
        }
        sample.driver = driverTiming(mode, sample.start, checking, send, done, probes)
      }
      if (traceInput) {
        assert.equal(sample.keystrokes.length, 'flights'.length)
        for (const { down, wait, capture, bubble, up } of sample.keystrokes) {
          assert.ok(Number.isFinite(wait) && 0 <= down && down <= capture && capture <= bubble && bubble <= up)
        }
      }
      assert.equal(requests.open, iteration + 1)
      assert.equal(requests.done, iteration + 1)
      if (scenario === 'unavailable') await expect(panel.getByRole('button', { name: 'Try again' })).toBeVisible()
      else if (scenario !== 'empty') await expect(panel.getByRole('option', { name: /Book the flights/ }).first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(input).toHaveValue('')
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'detached' })
      if (method === 'pointer') await expect(button).toBeFocused()
      assert.equal(requests.open, iteration + 1, 'Closing triggered an open-task prefetch')
      assert.equal(requests.done, iteration + 1, 'Closing triggered a completed-task prefetch')
      const gaps = sample.frames.map((ms, i, frames) => ms - (frames[i - 1] ?? 0))
      console.log(JSON.stringify({ chrome: browser.version(), width, scenario, method, iteration, freshBrowser, settleMs, delayAfterOpenMs,
        ...sample, maxGap: Math.max(...gaps), lastChange: sample.rows.at(-1), requests }))
    }
    assert.equal(requests.categories, 1)
    assert.equal(requests.friends, 1)
    assert.deepEqual(errors, [])
  } finally {
    opened.resolve()
    await context.close()
  }
}

// A new context clears page state, but it can reuse the previous case's GPU work.
const shared = freshBrowser ? null : await launch()
try {
  for (const scenario of ['empty', 'full', 'categories', 'friends', 'unavailable']) {
    for (const method of ['pointer', 'keyboard']) {
      const browser = shared ?? await launch()
      try {
        await measure(browser, scenario, method)
      } finally {
        if (!shared) await browser.close()
      }
    }
  }
} finally {
  await shared?.close()
}
