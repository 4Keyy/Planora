#!/usr/bin/env node
// Exercise real touch hit testing in the branch. A page-level overflow check cannot
// see controls clipped by a card inside the scrolling timeline.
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
    viewport: { width, height: 900 }, hasTouch: true, serviceWorkers: 'block',
  })
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
    await installMockApi(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(base.origin + '/branch/' + MOCK_TASK_ID)
    await expect(button('Edit message')).toHaveCount(1)
    // The feed initially pins to the last message while cards settle for 600ms.
    await page.waitForTimeout(650)
    let tested = 0
    for (const [label, count] of Object.entries({
      'Take subtask into work': 4, 'Reopen subtask': 1, 'Reply to subtask': 3, 'Edit subtask': 3, 'Delete subtask': 3,
      Reply: 2, 'Edit message': 1, 'Delete message': 2,
    })) {
      const buttons = button(label)
      await expect(buttons).toHaveCount(count)
      for (const item of await buttons.all()) {
        // Trial checks the actual hit target without executing destructive actions.
        await item.tap({ trial: true })
        const issues = await item.evaluate(async el => {
          // A trial tap can align the 32px marker with the scrollport edge,
          // leaving its expanded hit area outside the viewport.
          el.scrollIntoView({ block: 'center', behavior: 'instant' })
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const box = el.getBoundingClientRect()
          const failures = []
          const cx = box.x + box.width / 2
          const cy = box.y + box.height / 2
          // The circular rail markers use a 44px ::after target around a 32px button.
          for (const [dx, dy] of [[-21, 0], [21, 0], [0, -21], [0, 21]]) {
            const hit = document.elementFromPoint(cx + dx, cy + dy)
            if (!el.contains(hit)) failures.push('miss at ' + [dx, dy, cx, cy, box.width, box.height, hit?.tagName])
          }
          for (let p = el; p; p = p.parentElement) {
            const style = getComputedStyle(p)
            if (Number(style.opacity) === 0) failures.push('transparent')
            if (style.overflowX === 'visible') continue
            const parent = p.getBoundingClientRect()
            if (box.left < parent.left - 0.5 || box.right > parent.right + 0.5) failures.push('clipped')
          }
          return failures
        })
        assert.deepEqual(issues, [], width + ' ' + label + ' ' + issues.join(', '))
        tested++
      }
    }

    const composer = page.getByRole('textbox', { name: 'Branch message' })
    assert.ok(await composer.evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'placeholder wraps')
    await button('Edit message').tap()
    await expect(page.locator('textarea:focus')).toHaveValue(/book the outbound/)
    await button('Cancel').tap()
    await button('Reply').last().tap()
    await expect(composer).toBeFocused()
    await button('Cancel reply').tap()
    await button('Edit subtask').last().tap()
    await expect(page.locator('textarea:focus')).toHaveValue('Reserve the airport transfer')
    await page.keyboard.press('Escape')
    await button('Reply to subtask').last().tap()
    await expect(composer).toBeFocused()
    await button('Cancel reply').tap()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
    console.log(width + 'px: ' + tested + ' targets, edit and reply passed')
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
