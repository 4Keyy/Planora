import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const scanner = fileURLToPath(new URL('./focus-scan.mjs', import.meta.url))

// Run the actual CLI against local HTML. One route contains the defect, all others pass.
async function run(scenario) {
  const server = createServer((req, res) => {
    const target = req.url === '/tasks'
    if (target && scenario === 'redirect') {
      res.writeHead(302, { location: '/auth/login' }).end()
      return
    }
    const buttons = target && scenario === 'empty' ? '' :
      '<button>Visible</button>' + (target && scenario === 'missing' ? '<button class="bad">Invisible</button>' : '')
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<!doctype html><style>button:focus { outline: 3px solid black } .bad:focus { outline: none }</style>
      <main id="main"><h1>You have 10 open tasks.</h1><h1>Tasks</h1><h1>Categories</h1>
      <p>Book the flights for the spring trip</p><p>Household</p><p>Audit Reviewer</p>${buttons}</main>`)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const args = [scanner, '--base', 'http://127.0.0.1:' + server.address().port]
    if (process.env.PLANORA_TEST_BROWSER_CHANNEL) args.push('--channel', process.env.PLANORA_TEST_BROWSER_CHANNEL)
    const child = spawn(process.execPath, args, { windowsHide: true, timeout: 60000 })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    const [code] = await once(child, 'close')
    return { code, output }
  } finally {
    server.close()
  }
}

for (const [scenario, code, pattern] of [
  ['clean', 0, /total invisible focus indicators: 0/],
  ['missing', 1, /Invisible/],
  ['empty', 1, /no focus stops/i],
  ['redirect', 1, /unexpected route/i],
]) {
  test('keyboard focus exit status for ' + scenario, async () => {
    const result = await run(scenario)
    assert.equal(result.code, code, result.output)
    assert.match(result.output, pattern)
  })
}
