import { expect, test, type BrowserContext } from '@playwright/test';
import { mockApi } from './_dialog-fixtures';

// A sparse archive catches blank space that a full-height detail list can mask.
async function mockInsights(context: BrowserContext, frontend: string) {
  await mockApi(context, frontend);
  const date = (offset: number) => new Date(Date.UTC(2026, 2, 11 + offset)).toISOString().slice(0, 10);
  const rows = Array.from({ length: 3 }, (_, i) => ({
    id: '00000000-0000-4000-8000-00000000000' + i,
    displayTitle: 'Draft ' + (i + 1), completedAt: date(-2) + 'T09:00:00Z', dueDay: null,
  }));
  const snapshot = 'insights-fixture';
  await context.route(/\/todos\/api\/v1\/todos\/statistics(?:\/items)?\?/, async route => {
    const url = new URL(route.request().url());
    const n = Number(url.searchParams.get('days'));
    const days = Array.from({ length: n }, (_, i) => ({
      date: date(i - n), closed: i === n - 2 ? rows.length : 0,
    }));
    const bucket = url.searchParams.get('bucket');
    const body = bucket ? {
      snapshot, bucket, date: url.searchParams.get('date'),
      weekIndex: url.searchParams.has('weekIndex') ? Number(url.searchParams.get('weekIndex')) : null,
      total: rows.length, items: rows, nextCursor: null,
    } : {
      snapshot, metricVersion: 'owner-stock.v2', scope: 'ownedVisibleRoots', basis: 'currentState', coverage: 'snapshot',
      from: date(-n), untilExclusive: date(0), asOfUtc: date(0) + 'T12:00:00Z', timeZone: 'UTC',
      days, closedInWindow: rows.length, closedToday: 0, closedWithoutTime: 0,
      open: { overdue: 4, today: 0, later: 2, undated: 8 },
      deadlines: {
        closedEarly: 0, closedOnDay: 0, closedLate: 0, closedUndated: 3,
        overdueRecent: 2, overdueOlder: 2, beyondWeek: 0,
        upcoming: Array.from({ length: 7 }, (_, i) => ({ date: date(i + 1), due: i === 1 ? 2 : 0 })),
      },
    };
    await route.fulfill({ json: body, headers: {
      'Access-Control-Allow-Origin': new URL(frontend).origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS',
    } });
  });
}

for (const width of [390, 1280]) {
  test(`Insights keeps a single archive view and opens the scrubbed day at ${width}px`, async ({ page, context, baseURL }) => {
    if (!baseURL) throw new Error('The UI project requires a frontend baseURL');
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
    await mockInsights(context, baseURL);
    await page.goto('/insights');
    const archive = page.getByRole('region', { name: 'Closed in my archive' });
    const selection = page.getByRole('link', { name: /Draft 1/ });
    await expect(selection).toBeVisible();
    await page.getByRole('button', { name: '28 days' }).click();
    await expect(archive.getByRole('group', { name: 'Select a week' })).toBeVisible();
    await expect(selection).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const height = await archive.evaluate((node: HTMLElement) => node.offsetHeight);
    await archive.getByRole('button', { name: 'Explore 28 days' }).click();
    await expect(archive.getByRole('group', { name: 'Daily map' }).getByRole('button')).toHaveCount(28);
    await expect(archive.getByRole('group', { name: 'Select a week' })).toHaveCount(0);
    expect(await archive.evaluate((node: HTMLElement) => node.offsetHeight)).toBe(height);
    const table = archive.getByRole('button', { name: /table/ });
    await table.click();
    await expect(archive.getByRole('row')).toHaveCount(30);
    await expect(archive.getByRole('group', { name: 'Daily map' })).toHaveCount(0);
    expect(await archive.evaluate((node: HTMLElement) => node.offsetHeight)).toBe(height);
    await archive.getByRole('button', { name: 'Monday, Mar 9' }).press('Escape');
    await expect(table).toBeFocused();
    await expect(archive.getByRole('group', { name: 'Select a week' })).toBeVisible();
    if (width >= 1024) {
      await expect.poll(() => page.evaluate(() => {
        const bottom = (id: string) => document.getElementById(id)!.closest('section')!.getBoundingClientRect().bottom;
        return Math.abs(bottom('archive-heading') - bottom('insights-rhythm'));
      })).toBeLessThan(1);
    }

    const slider = page.getByRole('slider', { name: 'Running total by day' });
    await slider.press('ArrowLeft');
    await expect(slider).toHaveAttribute('aria-valuetext', 'Monday, Mar 9 · 3 closed · 3 in total');
    await expect(page).toHaveURL(/\/insights\?days=28$/);
    await page.getByRole('button', { name: 'Open Monday, Mar 9' }).click();
    await expect(page.getByRole('heading', { name: 'Monday, Mar 9' })).toBeFocused();
    await expect(selection).toBeVisible();
    await expect(page).toHaveURL(/bucket=closedDay&date=2026-03-09$/);
    await page.getByRole('button', { name: 'Compare weekdays' }).click();
    await expect(page.getByRole('table', { name: /Closed by weekday/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
