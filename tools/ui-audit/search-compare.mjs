import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const metrics = ['visible', 'focus', 'input', 'typed', 'lastChange', 'maxGap']
const scenarios = ['empty', 'full', 'categories', 'friends', 'unavailable']
const methods = ['pointer', 'keyboard']

function collect(rows) {
  const groups = new Map()
  const seen = new Set()
  let longTasks = 0
  for (const row of rows) {
    const { width, scenario, method, iteration, requests, frames } = row
    assert.ok(typeof row.chrome === 'string' && row.chrome && typeof row.freshBrowser === 'boolean' && Number.isInteger(row.settleMs))
    assert.ok([390, 1440].includes(width) && scenarios.includes(scenario) && methods.includes(method))
    assert.ok(Number.isInteger(iteration) && iteration >= 0 && iteration <= 3)
    const key = [width, scenario, method, iteration].join('/')
    assert.ok(!seen.has(key), 'Duplicate opening ' + key)
    seen.add(key)
    assert.deepEqual(requests, { categories: 1, friends: 1, open: iteration + 1, done: iteration + 1 }, key)
    assert.ok(metrics.every(name => Number.isFinite(row[name]) && row[name] >= 0), key)
    assert.equal(row.lastChange, row.rows.at(-1), key)
    assert.ok(frames.at(-1) >= 1000, 'Truncated frame sample ' + key)
    assert.equal(row.maxGap, Math.max(...frames.map((t, i) => t - (frames[i - 1] ?? 0))), key)
    longTasks += row.long.length
    const group = [width, method, iteration === 0 ? 'first' : 'repeat'].join('/')
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(row)
  }
  assert.equal(seen.size, 80, 'Expected both viewport widths, all five scenarios, both methods and four iterations')
  return { groups, longTasks }
}

function p95(rows, metric) {
  const values = rows.map(r => r[metric]).sort((a, b) => a - b)
  return values[Math.ceil(values.length * 0.95) - 1]
}

export function compareSearch(before, after) {
  const settings = new Set([...before, ...after].map(r =>
    JSON.stringify([r.chrome, r.freshBrowser, r.settleMs, 'keystrokes' in r])))
  assert.equal(settings.size, 1, 'Browser, launch options or input tracing differ')
  const baseline = collect(before)
  const candidate = collect(after)
  const comparisons = []
  for (const [group, rows] of baseline.groups) {
    for (const metric of metrics) {
      const from = p95(rows, metric)
      const to = p95(candidate.groups.get(group), metric)
      comparisons.push({ group, metric, from, to, over: to - from > Math.max(16, 0.1 * from) })
    }
  }
  return { comparisons, longTasks: [baseline.longTasks, candidate.longTasks] }
}

function read(file, label) {
  return readFileSync(file, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line))
    .filter(r => (r.build ?? '-') === label)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [base, from, file, to] = process.argv.slice(2)
  assert.ok(base && from && file && to, 'Usage: node search-compare.mjs base.jsonl A candidate.jsonl K')
  const { comparisons, longTasks } = compareSearch(read(base, from), read(file, to))
  const misses = comparisons.filter(c => c.over)
  console.log(JSON.stringify({ total: comparisons.length, longTasks, misses }, null, 2))
  if (misses.length) process.exitCode = 1
}
