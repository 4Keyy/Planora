import { expect, test } from '@playwright/test';
import { registerUserAndCaptureVerificationToken, requireFrontendReachable } from './_helpers';

test.describe('auth verify-email (browser)', () => {
  test.beforeAll(async () => { await requireFrontendReachable(); });

  test('the delivered email link verifies the account and offers sign-in', async ({ page }) => {
    const { verificationToken } = await registerUserAndCaptureVerificationToken('verify');
    await page.goto('/auth/verify-email?token=' + encodeURIComponent(verificationToken));
    await expect(page.getByRole('heading', { name: 'Email verified', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
  });

  test('an invalid link shows the failure state and sign-in recovery', async ({ page }) => {
    await page.goto('/auth/verify-email?token=not-a-real-token');
    await expect(page.getByRole('heading', { name: "This link didn't work", exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Email verified', exact: true })).toHaveCount(0);
  });
});

for (const [width, status] of [[320, 500], [390, 429], [1440, 502]] as const) {
  test(`temporary verification failure allows a manual retry of the original link (${status}, ${width}px)`, async ({ page, context, baseURL }) => {
    if (!baseURL) throw new Error('The UI project requires a frontend baseURL');
    await page.setViewportSize({ width, height: 800 });
    await context.addCookies([{ name: 'XSRF-TOKEN', value: 'verification-fixture', url: baseURL }]);
    const checks: string[] = [];
    const headers = {
      'Access-Control-Allow-Origin': new URL(baseURL).origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Content-Type, X-XSRF-TOKEN, Authorization',
    };
    await page.route('**/auth/api/v1/**', async route => {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const url = new URL(request.url());
      if (url.pathname === '/auth/api/v1/users/verify-email' && request.method() === 'GET') {
        checks.push(url.searchParams.get('token') ?? '');
        if (checks.length === 1) {
          return route.fulfill({ status, headers, json: status === 500 ? { code: 'VERIFY_EMAIL_ERROR' } : {} });
        }
        return route.fulfill({ status: 200, headers, json: { message: 'Email verified successfully' } });
      }
      return route.fulfill({ status: 401, headers, json: {} });
    });
    await page.goto('/auth/verify-email?token=sample%2Blink');
    await expect(page.getByRole('heading', { name: "We couldn't check your link" })).toBeVisible();
    await expect(page.getByText(status === 429 ? /too many requests/i : /our side/i)).toBeVisible();
    expect(checks).toEqual(['sample+link']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Email verified', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
    expect(checks).toEqual(['sample+link', 'sample+link']);
  });
}
