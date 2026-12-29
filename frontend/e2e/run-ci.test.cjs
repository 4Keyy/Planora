const { test } = require('node:test');
const assert = require('node:assert/strict');
const { run, completedRun } = require('./run-ci.cjs');

function sink() {
  const lines = [];
  return { lines, write: (text) => { lines.push({ text, at: Date.now() }); return true; } };
}

test('prints each redacted line while the child is still running', async () => {
  const stdout = sink();
  const stderr = sink();
  // The child prints, then keeps running; the line must arrive before it exits.
  const script = "console.log('Authorization: Bearer opaque-auth-value'); console.error('GET /reset?token=opaque-token&page=1'); setTimeout(() => {}, 600)";

  const status = await run(['-e', script], { stdout, stderr });
  const exitedAt = Date.now();

  assert.equal(status, 0);
  assert.deepEqual(stdout.lines.map((line) => line.text), ['Authorization: Bearer [REDACTED]\n']);
  assert.deepEqual(stderr.lines.map((line) => line.text), ['GET /reset?token=[REDACTED]&page=1\n']);
  assert(exitedAt - stdout.lines[0].at >= 300, 'the line was printed before the child exited');
});

test('keeps the last line without a newline and passes the exit status on', async () => {
  const stdout = sink();
  const status = await run(['-e', "process.stdout.write('3 failed'); process.exitCode = 3"], { stdout, stderr: sink() });

  assert.equal(status, 3);
  assert.deepEqual(stdout.lines.map((line) => line.text), ['3 failed\n']);
});

test('reports a child killed by a signal as a failure', async () => {
  const status = await run(['-e', "process.kill(process.pid, 'SIGTERM'); setTimeout(() => {}, 1000)"], { stdout: sink(), stderr: sink() });

  assert.notEqual(status, 0);
});

function report(...tests) {
  const stats = { expected: 0, skipped: 0, unexpected: 0, flaky: 0 };
  for (const test of tests) stats[test.status]++;
  return { stats, errors: [], suites: [{ specs: [], suites: [{ specs: [{ tests }] }] }] };
}

const passed = { status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed', retry: 0 }] };
const skipped = { status: 'skipped', expectedStatus: 'skipped', results: [{ status: 'skipped', retry: 0 }] };

test('requires a nonempty CI run with every selected test executed', () => {
  assert.equal(completedRun(report(passed)), true);
  assert.equal(completedRun(report()), false);
  assert.equal(completedRun(report(skipped)), false);
  assert.equal(completedRun(report(passed, skipped)), false);
  assert.equal(completedRun(report({ ...skipped, expectedStatus: 'passed', results: [] })), false);
  assert.equal(completedRun(report({ ...passed, results: [] })), false);
  assert.equal(completedRun(report({ ...passed, results: [{ retry: 0, status: 'interrupted' }] })), false);
});

test('preserves expected failures and completed retries, rejects global errors and missing evidence', () => {
  const failure = { retry: 0, status: 'failed' };
  const retry = { retry: 1, status: 'passed' };
  assert.equal(completedRun(report({ ...passed, expectedStatus: 'failed', results: [failure] })), true);
  assert.equal(completedRun(report({ ...passed, status: 'flaky', results: [failure, retry] })), true);
  assert.equal(completedRun(report({ ...passed, status: 'flaky', results: [retry] })), false);
  assert.equal(completedRun(report({ ...passed, results: [retry] })), false);
  assert.equal(completedRun(report({ ...passed, status: 'unexpected', results: [failure] })), false);
  assert.equal(completedRun({ ...report(passed), errors: [{ message: 'private' }] }), false);
  assert.equal(completedRun({ ...report(skipped), stats: report(passed).stats }), false);
  assert.equal(completedRun(null), false);
});

test('every attempt needs a valid outcome even when a later retry passed', () => {
  const withRetry = first => report({
    ...passed, status: 'flaky', results: [first, { retry: 1, status: 'passed' }],
  });
  assert.equal(completedRun(withRetry({ retry: 0 })), false);
  assert.equal(completedRun(withRetry({ retry: 0, status: 'unknown' })), false);
  assert.equal(completedRun(withRetry({ retry: 0, status: 'timedOut' })), true);
});
