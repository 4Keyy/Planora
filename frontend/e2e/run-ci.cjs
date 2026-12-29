
const { spawn } = require('node:child_process');
const { readFileSync, rmSync } = require('node:fs');
const { createInterface } = require('node:readline');
const { redact } = require('./_report-redaction.cjs');
const { aggregate, reportFile } = require('./_report-summary.cjs');

/**
 * Run `node <args>` and print its output while it runs, one redacted line at a time: browser/API
 * errors can include secret-bearing URLs, and every redaction pattern lies within one line. The
 * output used to be printed only when the child exited, so a job cut off by its timeout showed
 * nothing about which test was running or why the earlier ones failed.
 */
function run(args, { env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const printed = [[child.stdout, stdout], [child.stderr, stderr]].map(([from, to]) => new Promise((done) => {
      createInterface({ input: from, crlfDelay: Infinity })
        .on('line', (line) => to.write(redact(line) + '\n'))
        .on('close', done);
    }));
    child.on('error', (error) => { stderr.write(redact(error.message) + '\n'); resolve(1); });
    child.on('close', (status) => { Promise.all(printed).then(() => resolve(status ?? 1)); });
  });
}

// A successful Playwright exit also covers discovery and skipped-only selections.
// Check the actual attempts while the private report is still available.
const attemptStatuses = new Set(['passed', 'failed', 'timedOut', 'skipped', 'interrupted']);
function completedRun(report) {
  let expected = 0;
  let flaky = 0;
  try {
    const summary = aggregate(report, test => {
      const last = test.results.at(-1);
      if (!test.results.every((attempt, index) =>
        attempt.retry === index && attemptStatuses.has(attempt.status))) return;
      if (!last || !['passed', 'failed'].includes(last.status) || last.status !== test.expectedStatus) return;
      if (test.status === 'expected') expected++;
      if (test.status === 'flaky' && last.retry > 0) flaky++;
    });
    return summary.total > 0 && summary.errors === 0 && summary.total === expected + flaky &&
      summary.expected === expected && summary.flaky === flaky;
  } catch {
    return false;
  }
}

async function main() {
  // JSON includes action parameters and stays outside published artifacts. Discard a stale run.
  const jsonReport = reportFile();
  rmSync(jsonReport, { force: true });
  const env = { ...process.env, CI: 'true', PLAYWRIGHT_JSON_OUTPUT_FILE: jsonReport };

  // Further arguments go to Playwright, including the CI shard (e.g. --shard=2/6).
  for (const args of [
    ['--test', 'e2e/report-redaction.test.cjs', 'e2e/report-summary.test.cjs', 'e2e/run-ci.test.cjs'],
    ['node_modules/@playwright/test/cli.js', 'test', '--reporter=list,json', ...process.argv.slice(2)],
  ]) {
    const status = await run(args, { env });
    if (status !== 0) process.exit(status);
  }

  let report;
  try {
    report = JSON.parse(readFileSync(jsonReport, 'utf8'));
  } catch {
    // Parse errors may include private report data. The summary step still owns cleanup.
  }
  if (!completedRun(report)) {
    process.stderr.write('E2E run incomplete. Check the report for missing, skipped or unfinished tests.\n');
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { run, completedRun };
