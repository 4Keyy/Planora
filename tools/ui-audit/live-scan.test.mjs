import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const { chromium } = createRequire(new URL('../../frontend/package.json', import.meta.url))('playwright')

test('each mode retains its own navigation and screenshot outcome', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planora-scan-'))
  const json = path.join(dir, 'report.json')
  const argv = process.argv
  const exitCode = process.exitCode
  let opened = 0, closed = 0, browserClosed = false
  t.after(() => {
    process.argv = argv
    process.exitCode = exitCode
    fs.rmSync(dir, { recursive: true, force: true })
  })
  t.mock.method(chromium, 'launch', async () => ({
    close: async () => { browserClosed = true },
    newContext: async ({ viewport, colorScheme, reducedMotion }) => {
      opened++
      const phone = viewport.width === 390
      return {
        addCookies: async () => {},
        routeWebSocket: async () => {},
        route: async () => {},
        close: async () => { closed++ },
        newPage: async () => ({
          addInitScript: async () => {},
          on: () => {},
          goto: async () => {
            if (phone && reducedMotion === 'reduce') throw new Error('test navigation failed')
            return { status: () => 200 }
          },
          url: () => 'http://127.0.0.1:3000/profile',
          waitForFunction: async () => {},
          waitForTimeout: async () => {},
          evaluate: async fn => fn.name === "PROBE" ? { landmarks: [] } : null,
          keyboard: { press: async () => {} },
          screenshot: async ({ path: file }) => {
            if (phone && colorScheme === 'dark') throw new Error('test screenshot failed')
            fs.writeFileSync(file, 'fixture')
          },
        }),
      }
    },
  }))
  process.argv = [...argv.slice(0, 2), '--set', 'private', '--mock', '--only', 'profile',
    '--modes', '--dataset', 'extreme', '--json', json, '--shots', path.join(dir, 'shots')]
  await import('./live-scan.mjs')
  const { routes } = JSON.parse(fs.readFileSync(json, 'utf8'))
  assert.equal(opened, 27)
  assert.equal(closed, opened)
  assert.equal(browserClosed, true)
  assert.equal(Object.keys(routes).length, opened)
  const success = routes['profile@390-extreme']
  const failed = routes['profile@390-reduced-motion-extreme']
  const partial = routes['profile@390-dark-os-extreme']
  assert.equal(success.measured, true)
  assert.ok(fs.existsSync(path.resolve(dir, success.screenshot)))
  assert.equal(failed.measured, false)
  assert.equal(failed.mode, 'reduced-motion')
  assert.equal(failed.dataset, 'extreme')
  assert.match(failed.error, /test navigation failed/)
  assert.equal(failed.screenshot, null)
  assert.equal(partial.measured, true)
  assert.equal(partial.httpStatus, 200)
  assert.match(partial.screenshotError, /test screenshot failed/)
  assert.equal(partial.screenshot, null)
  assert.equal(process.exitCode, 1)
})
