import { expect, test, type APIResponse, type Page, type Request, type Route } from '@playwright/test';
import { API_BASE, registerVerifiedUser, submitLoginForm, UI_PASSWORD } from './_helpers';

const refreshPath = '/auth/api/v1/auth/refresh';
const isRefresh = (request: Request) =>
  request.method() === 'POST' && new URL(request.url()).pathname === refreshPath;
const editor = (page: Page) => page.getByRole('button', { name: /open create task panel/i });

function retryWindow(header: string | undefined) {
  expect(header, '429 supplies Retry-After seconds').toMatch(/^\d+$/);
  const seconds = Number(header);
  expect(seconds).toBeGreaterThanOrEqual(0);
  expect(seconds).toBeLessThanOrEqual(60);
  return Math.max(seconds, 1) * 1_000;
}

async function expectPending(page: Page) {
  await expect(page).toHaveURL(/\/tasks$/);
  expect(await editor(page).count(), 'the editor is absent while restoration is pending').toBe(0);
}

test('restores a cold session after the real gateway Retry-After window', async ({ page }) => {
  const user = await registerVerifiedUser('coldrestore');
  await submitLoginForm(page, user.email, UI_PASSWORD);
  await expect(page).toHaveURL(/dashboard/);

  // At most one 60/min window can roll over during this bounded burst.
  // Two windows plus one request exhaust the real bucket without prior-test traffic.
  const authPermitsPerMinute = 60;
  const requestBudget = 2 * authPermitsPerMinute + 1;
  const burstDeadline = Date.now() + 45_000;
  let limited: APIResponse | undefined;
  for (let sent = 0; sent < requestBudget && !limited && Date.now() < burstDeadline; sent += 16) {
    const responses = await Promise.all(Array.from({ length: Math.min(16, requestBudget - sent) }, () =>
      page.request.get(`${API_BASE}/auth/api/v1/auth/csrf-token`, { timeout: 5_000 })));
    limited = responses.find(response => response.status() === 429);
    for (const response of responses) {
      expect([200, 429], 'the burst receives only CSRF success or a real rate limit').toContain(response.status());
    }
  }
  expect(limited, 'the disposable gateway auth bucket is limited').toBeDefined();
  retryWindow(limited!.headers()['retry-after']);

  // Only requests from the new document count. The setup bucket can roll over during navigation.
  const refreshes: Request[] = [];
  let redirected = false;
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame() && new URL(frame.url()).pathname === '/auth/login') redirected = true;
  });
  page.on('request', request => {
    if (isRefresh(request) && new URL(page.url()).pathname === '/tasks') refreshes.push(request);
  });
  const [limitedRefresh] = await Promise.all([
    page.waitForResponse(r => isRefresh(r.request()) && refreshes.includes(r.request())),
    page.goto('/tasks', { waitUntil: 'commit' }),
  ]);
  expect(limitedRefresh.status(), 'retry unverified unless the page itself received 429').toBe(429);
  const windowMs = retryWindow(limitedRefresh.headers()['retry-after']);
  await expectPending(page);
  await expect(editor(page)).toBeVisible({ timeout: 70_000 });
  await expect(page).toHaveURL(/\/tasks$/);
  expect(redirected, 'no login redirect during the retry window').toBe(false);
  expect(refreshes.length).toBe(2);
  const [first, retry] = refreshes;
  expect(first === limitedRefresh.request()).toBe(true);
  expect((await retry.response())?.status(), 'the one retry refreshes the session').toBe(200);
  const { startTime, responseStart } = first.timing();
  expect(responseStart).toBeGreaterThanOrEqual(0);
  expect(retry.timing().startTime - (startTime + responseStart), 'retry respects the browser 429').toBeGreaterThanOrEqual(windowMs);
});

for (const status of [429, 503]) {
  test(`cold restore stays pending through Retry-After and until the one retry succeeds (${status})`, async ({ page, baseURL }) => {
    await checkColdRestore(page, baseURL, status);
  });
}

async function prepareColdRestore(page: Page, baseURL: string | undefined, seedCsrf = true) {
  if (!baseURL) throw new Error('The UI project requires a frontend baseURL');
  const headers = {
    'Access-Control-Allow-Origin': new URL(baseURL).origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Expose-Headers': 'Retry-After',
  };
  if (seedCsrf) await page.context().addCookies([{ name: 'XSRF-TOKEN', value: 'restore-fixture', url: baseURL }]);
  const attempts: Route[] = [];
  const user = {
    id: '11111111-1111-4111-8111-111111111111', email: 'restore@example.test', firstName: 'Restore', lastName: 'Fixture',
    profilePictureUrl: null, status: 'Active', isEmailVerified: true, emailVerifiedAt: null, lastLoginAt: null,
    twoFactorEnabled: false, createdAt: '2026-01-01T00:00:00Z',
  };
  await page.routeWebSocket(/\/realtime\//, socket => {
    socket.onMessage(message => {
      if (typeof message === 'string' && message.includes('"protocol"')) socket.send('{}\x1e');
    });
  });
  await page.route(/\/api\/|\/friendships|\/realtime\//, async route => {
    const request = route.request();
    if (isRefresh(request)) {
      attempts.push(route); // The test releases each response separately.
      return;
    }
    const path = new URL(request.url()).pathname;
    const emptyPage = { items: [], totalCount: 0, pageNumber: 1, pageSize: 20, totalPages: 0, hasNextPage: false, hasPreviousPage: false };
    const json = path === '/auth/api/v1/users/me' ? user
      : path === '/todos/api/v1/todos' || path.endsWith('/friendships') ? emptyPage
      : path.includes('/categories/') ? [] : {};
    await route.fulfill({ json, headers });
  });

  const claims = { sub: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, email_verified: true };
  const accessToken = 'fixture.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.fixture';
  return { headers, attempts, accessToken };
}

test('a cold tab without a CSRF cookie waits for the shared deadline before its first read', async ({ page, baseURL }) => {
  const { headers, attempts, accessToken } = await prepareColdRestore(page, baseURL, false);
  await page.addInitScript(() => {
    if (location.pathname !== '/tasks') return;
    const until = String(Date.now() + 2500);
    localStorage.setItem('planora:auth-refresh-until', until);
    sessionStorage.setItem('expected-deadline', until);
  });
  const reads: Request[] = [];
  await page.route('**/auth/api/v1/auth/csrf-token', async route => {
    reads.push(route.request());
    await route.fulfill({ json: {}, headers: { ...headers, 'Set-Cookie': 'XSRF-TOKEN=restore-fixture; Path=/; SameSite=Lax' } });
  });

  await page.goto('/tasks', { waitUntil: 'domcontentloaded' });
  const until = await page.evaluate(() => Number(sessionStorage.getItem('expected-deadline')));
  expect(until).toBeGreaterThan(0);
  await expect.poll(() => attempts.length).toBe(1);
  expect(attempts[0].request().headers()['x-csrf-token']).toBe('restore-fixture');
  await attempts[0].fulfill({ status: 200, headers, json: { accessToken } });
  await expect(editor(page)).toBeVisible();
  expect(reads).toHaveLength(1);
  expect(reads[0].timing().startTime).toBeGreaterThanOrEqual(until);
  expect(attempts).toHaveLength(1);
});

test('a queued tab respects the next Retry-After when the first tab exhausts its retry', async ({ page, context, baseURL }) => {
  const other = await context.newPage();
  const first = await prepareColdRestore(page, baseURL);
  const second = await prepareColdRestore(other, baseURL);
  await page.goto('/tasks', { waitUntil: 'commit' });
  await expect.poll(() => first.attempts.length).toBe(1);
  await other.goto('/tasks', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => other.evaluate(async () =>
    (await navigator.locks.query()).pending?.some(lock => lock.name === 'planora:auth-refresh'),
  )).toBe(true);

  const headers = { ...first.headers, 'Retry-After': '1' };
  await first.attempts[0].fulfill({ status: 429, headers, json: {} });
  await expect.poll(() => first.attempts.length).toBe(2);
  await first.attempts[1].fulfill({ status: 429, headers: { ...headers, 'Retry-After': '2' }, json: {} });
  await expect(page.getByText("We couldn't check your session")).toBeVisible();
  await expect.poll(() => second.attempts.length).toBe(1);
  await second.attempts[0].fulfill({ status: 200, headers: second.headers, json: { accessToken: second.accessToken } });
  await expect(editor(other)).toBeVisible();
  // Playwright fills request timing only after the response has arrived.
  const last = first.attempts[1].request().timing();
  expect(last.responseStart).toBeGreaterThanOrEqual(0);
  const started = second.attempts[0].request().timing().startTime;
  expect(started).toBeGreaterThan(0);
  const elapsed = started - (last.startTime + last.responseStart);
  await test.info().attach('queued-refresh-ms', { body: String(elapsed), contentType: 'text/plain' });
  expect(elapsed, 'queued refresh waits for the repeated limit').toBeGreaterThanOrEqual(2_000);
  await expectPending(page);
  expect(first.attempts).toHaveLength(2);
  expect(second.attempts).toHaveLength(1);
});

async function checkColdRestore(page: Page, baseURL: string | undefined, status: number) {
  await page.clock.install();
  const { headers, attempts, accessToken } = await prepareColdRestore(page, baseURL);
  await page.goto('/tasks', { waitUntil: 'commit' });
  await expect.poll(() => attempts.length).toBe(1);
  // Pause only after hydration. The first request is still in flight, so the retry clock has not started.
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1_000));
  // Playwright's emulated performance clock has no resource entries. Observe the actual
  // completed response before advancing time, so the client can arm its retry timer.
  const delivered = await page.evaluateHandle(path => {
    const state = { done: false };
    const observer = new PerformanceObserver(list => {
      if (list.getEntries().some(entry => new URL(entry.name).pathname === path)) {
        state.done = true;
        observer.disconnect();
      }
    });
    observer.observe({ type: 'resource' });
    return state;
  }, refreshPath);
  const json = status === 503 ? { code: 'REFRESH_UNAVAILABLE' } : {};
  await attempts[0].fulfill({ status, headers: { ...headers, 'Retry-After': '3' }, json });
  await expect.poll(() => delivered.evaluate(state => state.done)).toBe(true);
  await delivered.dispose();
  await expectPending(page);
  await page.clock.runFor(3_099); // auth-public waits header seconds plus 100 ms.
  await expectPending(page);
  expect(attempts.length).toBe(1);
  await page.clock.runFor(1);
  await expect.poll(() => attempts.length).toBe(2);
  await expectPending(page);
  await attempts[1].fulfill({ status: 200, headers, json: { accessToken } });
  await page.clock.resume();
  await expect(editor(page)).toBeVisible();
  await expect(page).toHaveURL(/\/tasks$/);
  expect(attempts.length).toBe(2);
}
