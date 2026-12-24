import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

async function scan(t, cli, args = []) {
  const dir = await mkdtemp(path.join(tmpdir(), 'planora-contrast-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'report.json')
  const scanner = fileURLToPath(new URL(cli, import.meta.url))
  await promisify(execFile)(process.execPath, [scanner, '--json', file, '--shots', dir, ...args],
    { windowsHide: true, timeout: 60000 })
  return JSON.parse(await readFile(file, 'utf8'))
}

test('token report retains precision and the reverse text palette', async t => {
  const report = await scan(t, './contrast-scan.mjs')
  assert.ok(report.textContrast.some(p => p.ratio !== Number(p.ratio.toFixed(2))))
  const paper = report.textOnInk.find(p => p.fg === 'paper')
  assert.equal(paper.bgHex, report.textContrast.find(p => p.fg === 'ink').fgHex)
  assert.ok(paper.aaNormal)
})

test('rendered contrast composites layers, then compares the unrounded ratio', async t => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<!doctype html><body style="background:white">
      <p style="color:rgb(115,119,126)">Boundary</p>
      <p style="color:rgba(0,0,0,.4)">Faint</p>
      <button disabled style="background:white;color:rgba(0,0,0,.4);font-size:16px"><span>Disabled</span></button>
      <div style="background:rgba(0,0,0,.5)">
        <span style="background:rgba(0,0,0,.5);color:white">Layered</span>
      </div>
      <div style="opacity:.5"><span style="color:black">Group</span></div>
      <div style="background:black"><span style="color:white">Opaque</span></div>
    </body>`)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const args = ['--base', 'http://127.0.0.1:' + server.address().port, '--only', 'landing', '--width', '390']
  if (process.env.PLANORA_TEST_BROWSER_CHANNEL) args.push('--channel', process.env.PLANORA_TEST_BROWSER_CHANNEL)
  const report = await scan(t, './live-scan.mjs', args)
  const [cell] = Object.values(report.routes)
  assert.ok(cell.measured)
  const pair = sample => cell.contrast.all.find(p => p.sample === sample)
  assert.equal(pair('Boundary').passes, false)
  assert.equal(pair('Boundary').ratio.toFixed(5), '4.49778')
  assert.equal(pair('Faint').ratio.toFixed(3), '2.849')
  assert.equal(pair('Layered').bgRgb, 'rgb(64, 64, 64)')
  assert.equal(pair('Group').ratio.toFixed(3), '3.977')
  assert.equal(pair('Opaque').ratio, 21)
  assert.equal(pair('Faint').disabled, false)
  assert.equal(pair('Disabled').disabled, true)
  assert.ok(cell.contrastRecheck.failing.some(p => p.sample === 'Faint'))
})
