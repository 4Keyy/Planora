import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { driverModes } from './search-driver.mjs'

const metrics = ['visible', 'focus', 'input', 'typed', 'lastChange', 'maxGap']
const scenarios = ['empty', 'full', 'categories', 'friends', 'unavailable']
const methods = ['pointer', 'keyboard']

export function checkDependency({ scenario, iteration, delayAfterOpenMs, dependency }) {
  // Legacy runs started the delay at request time, possibly before sign-in settled.
  if (delayAfterOpenMs === undefined) {
    assert.equal(dependency, undefined, 'Unexpected dependency timing in legacy sample')
    return
  }
  assert.equal(delayAfterOpenMs, 600, 'Unknown dependency delay')
  if (iteration !== 0 || !['categories', 'friends'].includes(scenario)) {
    assert.equal(dependency, undefined, 'Unexpected dependency timing')
    return
  }
  const { start, end } = dependency ?? {}
  // Resource Timing and timer quantization can differ by a millisecond.
  assert.ok(Number.isFinite(start) && Number.isFinite(end) &&
    end - Math.max(start, 0) >= delayAfterOpenMs - 2, 'Missing or early dependency response: ' + scenario)
}

function collect(rows) {
  const groups = new Map()
  const seen = new Set()
  let longTasks = 0
  let dependencyMisses = 0
  for (const row of rows) {
    checkDependency(row)
    const { width, scenario, method, iteration, requests, frames } = row
    assert.ok(typeof row.chrome === 'string' && row.chrome && typeof row.freshBrowser === 'boolean' && Number.isInteger(row.settleMs))
    assert.ok([390, 1440].includes(width) && scenarios.includes(scenario) && methods.includes(method))
    assert.ok(Number.isInteger(iteration) && iteration >= 0 && iteration <= 3)
    const key = [width, scenario, method, iteration].join('/')
    if ('driver' in row) {
      const { mode, checkMs, typeMs, sendLow, sendHigh } = row.driver ?? {}
      assert.ok(driverModes.includes(mode) && row.keystrokes?.length === 7 &&
        [checkMs, typeMs, sendLow, sendHigh].every(Number.isFinite) &&
        checkMs >= 0 && typeMs >= 0 && sendLow <= sendHigh, 'Invalid driver trace ' + key)
    }
    assert.ok(!seen.has(key), 'Duplicate opening ' + key)
    seen.add(key)
    assert.deepEqual(requests, { categories: 1, friends: 1, open: iteration + 1, done: iteration + 1 }, key)
    assert.ok(metrics.every(name => Number.isFinite(row[name]) && row[name] >= 0), key)
    if (row.dependency) {
      if (row.match !== undefined) {
        assert.ok(Number.isFinite(row.match) && row.match >= row.typed && frames.includes(row.match),
          'Invalid match frame ' + key)
      }
      if (row.match === undefined || row.match >= row.dependency.end) dependencyMisses++
    }
    assert.equal(row.lastChange, row.rows.at(-1), key)
    assert.ok(frames.at(-1) >= 1000, 'Truncated frame sample ' + key)
    assert.equal(row.maxGap, Math.max(...frames.map((t, i) => t - (frames[i - 1] ?? 0))), key)
    longTasks += row.long.length
    const group = [width, method, iteration === 0 ? 'first' : 'repeat'].join('/')
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(row)
  }
  assert.equal(seen.size, 80, 'Expected both viewport widths, all five scenarios, both methods and four iterations')
  return { groups, longTasks, dependencyMisses }
}

function stats(rows, metric) {
  const values = rows.map(r => r[metric]).sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  const median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
  return { median, p95: values[Math.ceil(values.length * 0.95) - 1] }
}

function pool(series) {
  const groups = new Map()
  const signatures = new Set()
  let longTasks = 0
  let dependencyMisses = 0
  for (const rows of series) {
    const run = collect(rows)
    // Relabelling or reordering the same measurements must not double the sample size.
    const signature = JSON.stringify(rows.map(r => [r.width, r.method, r.scenario, r.iteration,
      r.start, ...metrics.map(name => r[name]), r.frames]).sort())
    assert.ok(!signatures.has(signature), 'Repeated series')
    signatures.add(signature)
    longTasks += run.longTasks
    dependencyMisses += run.dependencyMisses
    for (const [group, samples] of run.groups) {
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group).push(...samples)
    }
  }
  return { groups, longTasks, dependencyMisses }
}

export function compareSearch(before, after) {
  return compareRuns([[before, after]])
}

export function compareRuns(pairs) {
  assert.ok(pairs.length && pairs.every(pair => pair.length === 2), 'Expected pairs of complete runs')
  const settings = new Set(pairs.flat(2).map(r =>
    JSON.stringify([r.chrome, r.freshBrowser, r.settleMs, r.delayAfterOpenMs, 'keystrokes' in r, r.driver?.mode])))
  assert.equal(settings.size, 1, 'Browser, launch options, delayed reads or input tracing differ')
  const baseline = pool(pairs.map(([rows]) => rows))
  const candidate = pool(pairs.map(([, rows]) => rows))
  const comparisons = []
  for (const [group, rows] of baseline.groups) {
    for (const metric of metrics) {
      const { median: medianFrom, p95: from } = stats(rows, metric)
      const { median: medianTo, p95: to } = stats(candidate.groups.get(group), metric)
      comparisons.push({ group, metric, samples: rows.length, medianFrom, medianTo, from, to,
        over: to - from > Math.max(16, 0.1 * from) })
    }
  }
  return { comparisons, longTasks: [baseline.longTasks, candidate.longTasks],
    dependencyMisses: [baseline.dependencyMisses, candidate.dependencyMisses] }
}

function read(file, label) {
  return readFileSync(file, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line))
    .filter(r => (r.build ?? '-') === label)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2)
  assert.ok(args.length && args.length % 4 === 0, 'Usage: node search-compare.mjs base.jsonl A candidate.jsonl K [base2.jsonl A candidate2.jsonl K2 ...]')
  const pairs = []
  for (let i = 0; i < args.length; i += 4) {
    pairs.push([read(args[i], args[i + 1]), read(args[i + 2], args[i + 3])])
  }
  const { comparisons, longTasks, dependencyMisses } = compareRuns(pairs)
  const misses = comparisons.filter(c => c.over)
  const delayed = pairs[0][0][0].delayAfterOpenMs !== undefined
  console.log(JSON.stringify({ runs: pairs.length, total: comparisons.length, longTasks,
    dependencyMisses: delayed ? dependencyMisses : undefined, misses }, null, 2))
  if (misses.length || dependencyMisses[1]) process.exitCode = 1
}
