import { expect, test, type Page, type Request, type Response } from '@playwright/test';
import { retryRateLimited } from '../_rate-limit';
import {
  API_BASE,
  registerVerifiedUser,
  requireFrontendReachable,
  submitLoginForm,
  UI_PASSWORD,
} from './_helpers';

const categoriesPath = '/categories/api/v1/categories';
const savedCategory = 'First visit';

async function seedCategory(page: Page, login: Response) {
  expect(login.ok(), 'fixture login: HTTP ' + login.status()).toBe(true);
  const auth = await login.json();
  const token = auth.accessToken ?? auth.AccessToken;
  const response = await retryRateLimited(() => page.request.get(API_BASE + '/auth/api/v1/auth/csrf-token'));
  expect(response.ok(), 'fixture CSRF: HTTP ' + response.status()).toBe(true);
  const csrf = await response.json();
  const csrfToken = csrf.token ?? csrf.Token;
  if (!token || !csrfToken) throw new Error('Missing fixture credentials');
  const created = await retryRateLimited(() => page.request.post(API_BASE + categoriesPath, {
    headers: { Authorization: 'Bearer ' + token, 'X-CSRF-Token': csrfToken },
    data: { name: savedCategory, icon: 'folder', color: '#4F46E5', displayOrder: 0 },
  }));
  expect(created.status(), 'saved category for the first visit').toBe(201);
}

/**
 * T2.6 — browser-rendered E2E for the tasks page surface.
 *
 * After a fresh login reaches /dashboard, navigate to /tasks and check
 * that the panel opens with a saved category and retains the draft. This
 * smoke test does not submit a task; motion-geometry.ui.spec.ts covers
 * task creation and the geometry of the rendered task controls.
 */
test.describe('tasks page (browser, post-login)', () => {
  test.beforeAll(async () => {
    await requireFrontendReachable();
  });

  test('a logged-in user lands on /tasks and can open the create-task panel', async ({ page }) => {
    const user = await registerVerifiedUser('tasks');
    const login = await submitLoginForm(page, user.email, UI_PASSWORD);
    await seedCategory(page, login);
    await expect(page).toHaveURL(/\/dashboard(\/|$|\?)/, { timeout: 20_000 });

    // A full navigation discards the dashboard's in-memory list. The picker
    // must populate on the first opening, even if the request is still in flight.
    const reads: Request[] = [];
    page.on('request', request => {
      if (request.method() === 'GET' && new URL(request.url()).pathname === categoriesPath &&
          new URL(page.url()).pathname === '/tasks') reads.push(request);
    });
    await page.goto('/tasks', { waitUntil: 'domcontentloaded' });

    // The persistent "+" affordance is exposed with an aria-label that swaps
    // between "Open create task panel" and "Close create task panel" — that
    // toggle is what we drive.
    const openPanel = page.getByRole('button', { name: /open create task panel/i });
    await expect(openPanel).toBeVisible({ timeout: 10_000 });
    await openPanel.click();

    // The open panel exposes an editable task title.
    const titleField = page.getByPlaceholder('What needs to be done?');
    await expect(titleField).toBeVisible();
    await titleField.fill('E2E smoke task');
    await expect(titleField).toHaveValue('E2E smoke task');

    // A keyboard user can open the picker before the form finishes expanding.
    // Wait for an actionable choice so a one-frame appearance cannot pass.
    const category = page.getByRole('button', { name: 'Category', exact: true });
    await category.press('Enter');
    await page.getByRole('button', { name: 'Create new category', exact: true }).click({ trial: true, timeout: 5_000 });
    await expect(category).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('button', { name: savedCategory, exact: true }).click({ timeout: 5_000 });
    await expect(category).toHaveAttribute('aria-expanded', 'false');
    await expect(category).toContainText(savedCategory);
    await expect(titleField).toHaveValue('E2E smoke task');
    await category.press('Enter');
    await expect(category).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(category).toHaveAttribute('aria-expanded', 'false');
    await expect(titleField).toHaveValue('E2E smoke task');
    await expect(category).toContainText(savedCategory);
    const responses = await Promise.all(reads.map(read => read.response()));
    expect(responses.filter(response => response?.ok()).length, 'successful category reads in the new document').toBe(1);

    // Closing the panel via the same affordance returns it to the collapsed
    // state — keeps the spec idempotent and proves the toggle round-trips.
    const closePanel = page.getByRole('button', { name: /close create task panel/i });
    await closePanel.click();
    await expect(openPanel).toBeVisible({ timeout: 5_000 });
  });
});
