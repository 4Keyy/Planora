// Shared k6 helpers: CSRF bootstrap, register, login. Mirrors the contract
// exercised by frontend/e2e/auth-todos-sharing-hidden.api.spec.ts so the perf
// signal and the e2e signal stay comparable.

import http from 'k6/http';
import { check, fail } from 'k6';
import execution from 'k6/execution';

// A quota breach invalidates the latency sample. Stop all virtual users
// sharing the same budget as soon as the first rejection arrives.
export function stopIfThrottled(res) {
  if (res.status !== 429) return;
  const seconds = res.headers['Retry-After'];
  const delay = /^[0-9]{1,9}$/.test(seconds) ? ' Retry-After=' + seconds : '';
  execution.test.abort('HTTP 429' + delay);
}

const DEFAULT_API_BASE = 'http://127.0.0.1:5132';

export const PASSWORD = 'Perf!Passw0rd123';

export function apiBaseUrl() {
  return __ENV.API_BASE_URL || DEFAULT_API_BASE;
}

export function fetchCsrf(jar) {
  const res = http.get(`${apiBaseUrl()}/auth/api/v1/auth/csrf-token`, { jar, redirects: 0, tags: { name: 'csrf' } });
  stopIfThrottled(res);
  check(res, { 'csrf 200': (r) => r.status === 200 }) || fail(`CSRF fetch failed: ${res.status}`);
  // ASP.NET decodes the cookie before comparing it with the original token.
  const cookie = jar.cookiesForURL(apiBaseUrl())['XSRF-TOKEN']?.[0];
  if (!cookie) execution.test.abort('CSRF cookie missing from response jar');
  try {
    return decodeURIComponent(cookie);
  } catch {
    execution.test.abort('Invalid CSRF cookie encoding');
  }
}

export function registerUser(role) {
  const jar = http.cookieJar();
  const csrf = fetchCsrf(jar);
  const email = `perf-${role}-${crypto.randomUUID()}@planora.test`;
  const res = http.post(
    `${apiBaseUrl()}/auth/api/v1/auth/register`,
    JSON.stringify({
      email,
      password: PASSWORD,
      confirmPassword: PASSWORD,
      firstName: role,
      lastName: 'Perf',
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
      },
      jar,
      redirects: 0,
      tags: { name: 'register' },
    },
  );
  stopIfThrottled(res);
  check(res, { 'register 2xx': (r) => r.status >= 200 && r.status < 300 })
    || fail(`Register failed: ${res.status}`);
  return { jar, csrf, email };
}

export function login(email) {
  const jar = http.cookieJar();
  const csrf = fetchCsrf(jar);
  const res = http.post(
    `${apiBaseUrl()}/auth/api/v1/auth/login`,
    JSON.stringify({ email, password: PASSWORD }),
    {
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
      },
      jar,
      redirects: 0,
      tags: { name: 'login' },
    },
  );
  stopIfThrottled(res);
  check(res, { 'login 2xx': (r) => r.status >= 200 && r.status < 300 })
    || fail(`Login failed: ${res.status}`);
  // The access token lives in the response body; the refresh token is set
  // as an httpOnly cookie by the backend, which k6's cookieJar already holds.
  let body;
  try {
    body = JSON.parse(res.body);
  } catch {
    execution.test.abort('Login response is not JSON');
  }
  const accessToken =
    body?.accessToken ?? body?.value?.accessToken ?? body?.data?.accessToken;
  if (typeof accessToken !== 'string' || !accessToken.trim()) {
    execution.test.abort('Login response missing accessToken');
  }
  return { jar, csrf, accessToken, email };
}

export function authHeaders(session) {
  return {
    'Authorization': `Bearer ${session.accessToken}`,
    'X-CSRF-Token': session.csrf,
  };
}
