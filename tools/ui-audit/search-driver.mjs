import assert from 'node:assert/strict'

export const driverModes = ['checked', 'immediate']

// Node and the tab have different time origins. The browser read happened
// between the two Node reads. Use the shortest round trip after sampling,
// allowing for Chromium's 0.1 ms timer resolution at both browser reads.
export function driverTiming(mode, start, checking, send, done, probes) {
  assert.ok(driverModes.includes(mode) && probes.length)
  let span = Infinity
  let sendLow, sendHigh
  for (const [before, browser, after] of probes) {
    assert.ok([before, browser, after].every(Number.isFinite) && before <= after)
    if (after - before >= span) continue
    span = after - before
    const elapsed = browser - start
    sendLow = (Math.floor((elapsed - (after - send)) * 10) - 1) / 10
    sendHigh = (Math.ceil((elapsed - (before - send)) * 10) + 1) / 10
  }
  const ms = value => Math.round(value * 10) / 10
  return { mode, checkMs: ms(send - checking), typeMs: ms(done - send), sendLow, sendHigh }
}
