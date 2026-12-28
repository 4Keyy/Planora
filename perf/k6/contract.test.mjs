// Run real k6 against a loopback fixture. No Planora stack or user data required.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const k6 = process.env.K6_BIN || 'k6';

async function exercise(t, scenario, mode) {
  const calls = [];
  const attempts = [];
  const server = createServer(async (req, res) => {
    const route = req.url.split('?')[0].split('/').pop();
    calls.push(route);
    if (route === 'login') attempts.push(performance.now());
    const reply = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (route === 'csrf-token') {
      const value = mode === 'cookie' ? '%ZZ' : 'fixture%2Btest%3D';
      res.setHeader('Set-Cookie', 'XSRF-TOKEN=' + value + '; Path=/');
      return reply(200, {});
    }
    if (route === 'todos') {
      if (req.headers.authorization !== 'Bearer session') return reply(401, {});
    } else {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      if (req.headers['x-csrf-token'] !== 'fixture+test=' ||
          !req.headers.cookie?.includes('XSRF-TOKEN=') || !body.password) {
        return reply(403, {});
      }
      if (route === 'register') {
        return reply(body.confirmPassword === body.password ? 200 : 400, {});
      }
    }
    if (route === 'login' && mode === 'unavailable') return reply(503, { message: 'private-response' });
    if (route === mode) {
      res.setHeader('Retry-After', '17');
      return reply(429, { message: 'private-response' });
    }
    if (route === 'login') {
      return reply(200, { data: { accessToken: mode === 'malformed' ? ' ' : 'session' } });
    }
    return reply(200, { items: [] });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const script = fileURLToPath(new URL('./scenarios/' + scenario + '.js', import.meta.url));
  let output;
  let code = 0;
  try {
    const res = await run(k6, [
      'run', '--quiet', '--address=', '--no-usage-report', '--no-color',
      '--iterations', '2', '--vus', '1',
      '-e', 'API_BASE_URL=http://127.0.0.1:' + server.address().port, script,
    ], {
      timeout: 15000,
      env: Object.fromEntries(Object.entries(process.env)
        .filter(([name]) => !/^(?:K6_|HTTPS?_PROXY$|ALL_PROXY$)/i.test(name))),
    });
    output = res.stdout + res.stderr;
  } catch (error) {
    code = error.code;
    output = error.stdout + error.stderr;
  }
  assert.equal(output.includes('private-response'), false);
  assert.equal(output.includes('@planora.test'), false);
  return { calls, code, output, attempts };
}

test('CSRF, registration and the JSON setup handoff work with real k6', async t => {
  const { calls, code } = await exercise(t, 'todo-list');
  assert.equal(code, 0);
  assert.deepEqual(calls, ['csrf-token', 'register', 'csrf-token', 'login', 'todos', 'todos']);
});

for (const [scenario, route] of [['login', 'login'], ['todo-list', 'todos']]) {
  test(scenario + ' stops on 429 before the next iteration', async t => {
    const { calls, code, output } = await exercise(t, scenario, route);
    assert.equal(calls.filter(x => x === route).length, 1);
    assert.equal(code, 108);
    assert.ok(output.includes('429') && output.includes('Retry-After=17'));
  });
}

test('a malformed success response fails the run without another login', async t => {
  const { calls, code } = await exercise(t, 'login', 'malformed');
  assert.equal(calls.filter(x => x === 'login').length, 1);
  assert.equal(code, 108);
});

test('non-quota login failures keep the iteration delay and fail the HTTP budget', async t => {
  const { calls, code, attempts } = await exercise(t, 'login', 'unavailable');
  assert.equal(calls.filter(x => x === 'login').length, 2);
  assert.equal(code, 99);
  assert.ok(attempts[1] - attempts[0] >= 450);
});

test('a malformed CSRF value cannot trigger another request', async t => {
  const { calls, code } = await exercise(t, 'login', 'cookie');
  assert.deepEqual(calls, ['csrf-token']);
  assert.equal(code, 108);
});
