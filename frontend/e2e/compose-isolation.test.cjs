const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { copyFileSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');

// Only render configuration. Never load a checkout's .env, print resolved secrets,
// or require the Docker daemon for this check.
function render(t, id, firstPort, omit) {
  const dir = mkdtempSync(join(tmpdir(), 'planora-e2e-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = ['docker-compose.yml', 'docker-compose.http.yml', 'docker-compose.isolated.yml'];
  for (const file of files) {
    const source = file === files[0] ? join(__dirname, '../..', file) : join(__dirname, file);
    copyFileSync(source, join(dir, file));
  }
  const env = {};
  for (const key of ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'ProgramFiles', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  for (const key of ['POSTGRES_PASSWORD', 'REDIS_PASSWORD', 'RABBITMQ_PASSWORD', 'JWT_SECRET', 'GRPC_SERVICE_KEY', 'E2E_SMTP_PASSWORD']) {
    env[key] = randomBytes(32).toString('hex');
  }
  Object.assign(env, {
    RABBITMQ_USER: 'planora_fixture',
    E2E_RUN_ID: id,
    E2E_FRONTEND_PORT: String(firstPort),
    E2E_GATEWAY_PORT: String(firstPort + 2),
    E2E_MAILPIT_PORT: String(firstPort + 4),
  });
  if (omit) delete env[omit];
  const result = spawnSync('docker', [
    'compose', ...files.flatMap(file => ['-f', file]), 'config', '--format', 'json',
  ], { cwd: dir, env, encoding: 'utf8', timeout: 20000, windowsHide: true });
  assert.ifError(result.error);
  if (omit) {
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes(omit), 'expected a missing ' + omit + ' diagnostic');
    return;
  }
  assert.equal(result.status, 0, 'docker compose config failed; check Compose support for !reset and !override');
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error('Invalid Compose JSON');
  }
}

test('disposable stacks keep their own names, storage and loopback ports', t => {
  const names = new Set();
  for (const [id, port] of [['first', 42130], ['second', 42230]]) {
    const config = render(t, id, port);
    const project = 'planora-e2e-' + id;
    assert.equal(config.name, project);
    const ports = [];
    for (const [name, service] of Object.entries(config.services)) {
      assert.equal(service.container_name, undefined, name);
      assert.equal(service.restart ?? 'no', 'no', name);
      assert.equal(service.network_mode, undefined, name);
      for (const mount of service.volumes ?? []) {
        assert.equal(mount.type, 'volume');
        assert.ok(Object.hasOwn(config.volumes, mount.source));
      }
      for (const p of service.ports ?? []) {
        ports.push([name, p.host_ip, p.published, p.target, p.protocol]);
      }
    }
    assert.deepEqual(ports.sort(), [
      ['api-gateway', '127.0.0.1', String(port + 2), 80, 'tcp'],
      ['mailpit', '127.0.0.1', String(port + 4), 8025, 'tcp'],
    ]);
    for (const resource of [...Object.values(config.networks), ...Object.values(config.volumes)]) {
      assert.ok(!resource.external && resource.name.startsWith(project + '_'));
      assert.ok(!names.has(resource.name));
      names.add(resource.name);
    }
    const auth = config.services['auth-api'].environment;
    const gateway = config.services['api-gateway'].environment;
    assert.equal(auth.Frontend__BaseUrl, 'http://127.0.0.1:' + port);
    assert.equal(gateway.Cors__AllowedOrigins__0, auth.Frontend__BaseUrl);
    assert.equal(gateway.Cors__AllowedOrigins__1, 'http://localhost:' + port);
    assert.equal(auth.Email__SmtpHost, 'mailpit');
    for (const api of ['auth', 'category', 'collaboration', 'messaging', 'realtime', 'todo']) {
      const settings = config.services[api + '-api'].environment;
      assert.equal(settings.Retention__Enabled, 'false');
      assert.equal(settings.Retention__RunOnStartup, 'false');
    }
  }
});

test('a cold broker checks the AMQP listener as its own user', t => {
  const { rabbitmq } = render(t, 'broker', 42430).services;
  assert.deepEqual(rabbitmq.healthcheck.test, [
    'CMD', 'su-exec', 'rabbitmq', 'rabbitmq-diagnostics', '-q', 'check_port_listener', '5672',
  ]);
  assert.equal(rabbitmq.healthcheck.timeout, '12s');
  assert.equal(rabbitmq.healthcheck.start_period, '1m0s');
});

test('missing local settings never fall back to the development ports or project', t => {
  for (const key of ['E2E_RUN_ID', 'E2E_FRONTEND_PORT', 'E2E_GATEWAY_PORT', 'E2E_MAILPIT_PORT']) {
    render(t, 'incomplete', 42330, key);
  }
});
