import assert from 'node:assert/strict'
import test from 'node:test'
import { compareSearch } from './search-compare.mjs'

function series() {
  const rows = []
  for (const width of [390, 1440]) {
    for (const method of ['keyboard', 'pointer']) {
      for (const scenario of ['empty', 'full', 'categories', 'friends', 'unavailable']) {
        for (let i = 0; i < 4; i++) {
          rows.push({
            width, method, scenario, iteration: i, chrome: '159', freshBrowser: true, settleMs: 750,
            requests: { categories: 1, friends: 1, open: i + 1, done: i + 1 },
            frames: [10, 500, 1000], rows: [300], long: [],
            visible: 10, focus: 6, input: 50, typed: 200, lastChange: 300, maxGap: 500,
          })
        }
      }
    }
  }
  return rows
}

test('uses nearest ranks separately for first and repeat with strict absolute and relative tolerances', () => {
  const after = series()
  after[0].input += 16
  after[0].typed += 21
  after[1].input += 17
  after[1].typed += 20
  const { comparisons } = compareSearch(series(), after.reverse())
  assert.equal(comparisons.length, 48)
  assert.deepEqual(comparisons.filter(c => c.over), [
    { group: '390/keyboard/first', metric: 'typed', from: 200, to: 221, over: true },
    { group: '390/keyboard/repeat', metric: 'input', from: 50, to: 67, over: true },
  ])
})

test('rejects incomparable, incomplete or duplicated samples and extra network reads', () => {
  const before = series()
  assert.throws(() => compareSearch(before, before.slice(1)), /Expected both/)
  assert.throws(() => compareSearch(before, [...before, before[0]]), /Duplicate/)
  for (const change of [{ settleMs: 0 }, { freshBrowser: false }, { chrome: '160' }, { keystrokes: [] }]) {
    assert.throws(() => compareSearch(before, [{ ...before[0], ...change }, ...before.slice(1)]), /differ/)
  }
  const after = series()
  after[0].requests.done++
  assert.throws(() => compareSearch(before, after), /390\/empty\/keyboard\/0/)
})
