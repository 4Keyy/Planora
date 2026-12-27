import { expect, test, type Locator } from '@playwright/test';
import { API_BASE, FRONTEND_BASE, requireFrontendReachable } from './_helpers';
import { persistJsonEvidence, createGeometryFixtures, geometryCard, hideRevealFixture, GeometryRateBudget, type GeometryFixtures } from './_card-geometry';
import { retryRateLimited } from '../_rate-limit';
import { watchRequests } from './_motion-frames';

type Frame = { time: number; height: number; nextTop: number | null; pagerTop: number | null; tallestBottom: number; controlsPager: boolean; animations: number; pending: boolean; samePlacement: boolean };
type PagerFrame = Pick<Frame, 'height' | 'pagerTop' | 'samePlacement' | 'controlsPager' | 'tallestBottom'>;

function assertPager(frames: PagerFrame[]) {
  let movingPairs = 0;
  for (let i = 1; i < frames.length; i++) {
    const previous = frames[i - 1], current = frames[i];
    if (previous.pagerTop === null || current.pagerTop === null) throw new Error('Missing pagination during the height recording');
    // A re-deal after settling animates the wrappers to new positions independently.
    // Only the stable placement describes a height change of this column.
    if (!previous.samePlacement || !current.samePlacement) continue;
    const shift = current.pagerTop - previous.pagerTop;
    // At a handoff only part of the card's travel moves the pager. Measure the
    // envelope of the columns independently of the grid's own declared height.
    const expected = current.tallestBottom - previous.tallestBottom;
    const handoff = previous.controlsPager !== current.controlsPager;
    expect(Math.abs(shift - expected), handoff ? 'pager follows the column handoff' : 'pager tracks the tallest bottom').toBeLessThanOrEqual(1);
    if (previous.controlsPager && current.controlsPager) {
      const delta = current.height - previous.height;
      expect(Math.abs(shift - delta), 'pager tracks highest column').toBeLessThanOrEqual(1);
      if (Math.abs(delta) > 1) movingPairs++;
    }
  }
  expect(movingPairs, 'pager needs adjacent samples while the controlling card moves').toBeGreaterThan(0);
}

test('motion probe: pager needs moving pairs and follows the maximum across columns', () => {
  const sample = (height: number, pagerTop: number): PagerFrame => ({
    height, pagerTop, samePlacement: true, controlsPager: height >= 80, tallestBottom: 300 + Math.max(80, height),
  });
  const reveal = [sample(60, 400), sample(88, 408), sample(96, 416)];
  assertPager(reveal);
  assertPager([...reveal].reverse());
  expect(() => assertPager([...reveal.slice(0, 2), reveal[1]])).toThrow(/adjacent samples/);
  expect(() => assertPager([...reveal.slice(0, 2), { ...reveal[2], samePlacement: false }])).toThrow(/adjacent samples/);
  expect(() => assertPager([reveal[0], reveal[1], { ...reveal[2], pagerTop: 430 }])).toThrow(/tallest bottom/);
  expect(() => assertPager([sample(60, 390), ...reveal.slice(1)])).toThrow(/handoff/);
  expect(() => assertPager([...reveal, { ...reveal[2], pagerTop: null }])).toThrow(/Missing pagination/);
});

// A failed attachment or storage read must never prevent the final close.
async function finishRecording(failures: unknown[], ...steps: Array<() => Promise<void>>) {
  for (const step of steps) {
    try { await step(); }
    catch (error) { failures.push(error); }
  }
  if (failures.length) throw failures[0];
}

test('motion probe: failed evidence and storage still close the context and retain the first error', async () => {
  const calls: string[] = [];
  const fail = (step: string) => async () => { calls.push(step); throw new Error(step); };
  const primary = new Error('motion');
  await expect(finishRecording([primary], fail('write'), fail('storage'), fail('close'))).rejects.toBe(primary);
  expect(calls).toEqual(['write', 'storage', 'close']);
  await expect(finishRecording([], fail('write'), fail('close'))).rejects.toThrow('write');
});

let fixtures: GeometryFixtures;
test.describe('real-service card height and layout motion', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    await requireFrontendReachable();
    fixtures = await createGeometryFixtures(browser);
  });
  test.afterAll(async () => {
    await fixtures?.owner.context.close();
    await fixtures?.friend.context.close();
  });

  async function collect(card: Locator, toggle: 'Collapse task card' | 'Expand task card') {
    return card.evaluate((element, label) => new Promise<Frame[]>(resolve => {
      // Cards sharing a left edge form a column. During a horizontal spring a moving
      // card can temporarily be the only card at its x, well below the grid's top.
      const placed = element.closest('[data-masonry-card]');
      if (!placed?.parentElement) throw new Error('A real masonry card is required');
      const grid = placed.parentElement;
      const columns = () => {
        const byLeft = new Map<number, Element[]>();
        for (const child of Array.from(grid.children).filter(child => child.hasAttribute('data-masonry-card'))) {
          const left = Math.round(child.getBoundingClientRect().left);
          byLeft.set(left, [...(byLeft.get(left) ?? []), child]);
        }
        return Array.from(byLeft.values()).map(column => column.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top));
      };
      const columnBottom = (column: Element[]) => Math.max(...column.map(child => child.getBoundingClientRect().bottom));
      const own = columns().find(column => column.includes(placed))!;
      const following = own.map(child => child.querySelector('[data-task-card]'));
      const next = following[following.indexOf(element) + 1];
      const ownPosition = placed.getBoundingClientRect().top + window.scrollY;
      const pager = document.querySelector('nav[aria-label="Pagination"]');
      const frames: Frame[] = [];
      const start = performance.now();
      const read = (time: number, replace = false) => {
        const all = columns();
        const currentColumn = all.find(column => column.includes(placed)) ?? [placed];
        // Compare in one coordinate system. Subtracting each column's first top
        // would disqualify the moving bottom card even while it alone drives the pager.
        const ownBottom = columnBottom(currentColumn);
        const tallestBottom = Math.max(...all.map(columnBottom));
        const nextPlaced = currentColumn[currentColumn.indexOf(placed) + 1];
        const frame = {
          time: time - start, height: element.getBoundingClientRect().height,
          nextTop: next ? next.getBoundingClientRect().top + window.scrollY : null,
          pagerTop: pager?.isConnected ? pager.getBoundingClientRect().top + window.scrollY : null,
          tallestBottom: tallestBottom + window.scrollY,
          controlsPager: tallestBottom <= ownBottom + 1,
          animations: element.getAnimations().length,
          pending: element.querySelector('button[aria-busy="true"]') !== null,
          samePlacement: element.isConnected && Math.abs(placed.getBoundingClientRect().top + window.scrollY - ownPosition) <= 1
            && (nextPlaced?.querySelector('[data-task-card]') ?? null) === (next ?? null),
        };
        if (replace && frames.length > 1) frames[frames.length - 1] = frame;
        else if (!replace) frames.push(frame);
      };
      read(start);
      const toggle = element.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]');
      if (!toggle) throw new Error('Expected ' + label + '; real controls: ' + Array.from(element.querySelectorAll('button')).map(button => button.getAttribute('aria-label')).join(', '));
      // The application registers its ResizeObserver before this probe. Its
      // same-frame restack follows RAF and precedes this observation.
      const observer = new ResizeObserver(() => read(start + frames.at(-1)!.time, true));
      observer.observe(placed);
      observer.observe(grid);
      const sample = (time: number) => {
        read(time);
        const tail = frames.slice(-12);
        const landed = Math.abs(frames.at(-1)!.height - frames[0].height) > 20
          && tail.length === 12 && tail.every(frame => !frame.pending && frame.animations === 0
            && Math.abs(frame.height - tail[0].height) <= 0.02);
        // Masked reveals wait for both real responses; the height clock counts drawn frames.
        // Retain the original geometric guards and bound recording of a stuck request/glide.
        if ((time - start < 1800 || !landed) && time - start < 8000) requestAnimationFrame(sample);
        else {
          observer.disconnect();
          resolve(frames);
        }
      };
      requestAnimationFrame(sample);
      toggle.click();
    }), toggle);
  }
  function assertFrames(frames: Frame[], requireFollowing = false) {
    const path = frames.at(-1)!.height - frames[0].height;
    expect(Math.abs(path)).toBeGreaterThan(20);
    expect(frames.some(frame => Math.abs(frame.height - frames[0].height) > 1 && Math.abs(frame.height - frames.at(-1)!.height) > 1), 'at least one measured intermediate height excludes an instantaneous snap').toBe(true);
    let followingSteps = 0;
    for (let i = 1; i < frames.length; i++) {
      const previous = frames[i - 1], frame = frames[i], delta = frame.height - previous.height;
      expect(Math.sign(path) * delta, 'height remains monotone').toBeGreaterThanOrEqual(-1);
      if (frame.time - previous.time <= 20) expect(Math.abs(delta), '60Hz per-frame displacement').toBeLessThanOrEqual(Math.abs(path) * 0.25 + 1);
      if (previous.samePlacement && frame.samePlacement && frame.nextTop !== null && previous.nextTop !== null) {
        if (Math.abs(delta) > 1) followingSteps++;
        expect(Math.abs(frame.nextTop - previous.nextTop - delta), 'following card tracks actual height').toBeLessThanOrEqual(1);
      }
      if (previous.samePlacement && frame.samePlacement && frame.controlsPager && previous.controlsPager && frame.pagerTop !== null && previous.pagerTop !== null) expect(Math.abs(frame.pagerTop - previous.pagerTop - delta), 'pager tracks highest column').toBeLessThanOrEqual(1);
    }
    if (requireFollowing && frames[0].nextTop !== null) {
      expect(followingSteps, 'Measure the following card while height actually changes').toBeGreaterThan(0);
    }
    expect(frames.at(-1)!.animations).toBe(0);
    const tail = frames.slice(-12);
    expect(tail, 'Recording reaches twelve settled frames before its 8s cap').toHaveLength(12);
    expect(tail.every(frame => !frame.pending && frame.animations === 0 && Math.abs(frame.height - tail[0].height) <= 0.02), 'A pending response or unfinished glide cannot pass at the recording cap').toBe(true);
  }

  for (const surface of ['/tasks', '/dashboard']) {
    for (const key of ['own-tall-three-lines', 'friend-working']) {
      test(surface + ' own/shared height follows the column on hide and show: ' + key, async ({ browser }, info) => {
        await hideRevealFixture(fixtures);
        const context = await browser.newContext({ baseURL: FRONTEND_BASE, storageState: fixtures.storage, viewport: { width: 390, height: 1000 } });
        const page = await context.newPage();
        const requests = watchRequests(page);
        const failures: unknown[] = [];
        try {
          const item = fixtures.cases.find(value => value.key === key)!;
          await page.goto(surface);
          const originalCard = geometryCard(page, item);
          await new GeometryRateBudget(page).loaded(async () => await originalCard.isVisible());
          // Collapsing removes the heading; retain a stable locator on this real card.
          await originalCard.evaluate(element => element.setAttribute('data-motion-fixture', 'current'));
          const card = page.locator('[data-motion-fixture="current"]');
          await card.scrollIntoViewIfNeeded();
          await page.mouse.move(0, 0);
          await page.waitForTimeout(900);
          const natural = (await card.boundingBox())!.height;
          await expect(card.getByRole('button', { name: 'Collapse task card', exact: true })).toBeVisible();
          const hide = await collect(card, 'Collapse task card');
          await persistJsonEvidence(info, 'real-hide-frames', { body: JSON.stringify({ surface, key, hide }), contentType: 'application/json' });
          expect(Math.abs(hide.at(-1)!.height - 46), 'Collapse ends at the natural 46px shape').toBeLessThanOrEqual(0.02);
          await expect(card.getByRole('button', { name: 'Expand task card', exact: true })).toBeVisible();
          const show = await collect(card, 'Expand task card');
          await persistJsonEvidence(info, 'real-height-frames', { body: JSON.stringify({ surface, key, hide, show }), contentType: 'application/json' });
          expect(hide.every(frame => frame.nextTop !== null), 'one column provides a real following card').toBe(true);
          assertFrames(hide);
          assertFrames(show, true);
          expect(Math.abs(show.at(-1)!.height - natural)).toBeLessThanOrEqual(1);
          expect(await card.evaluate(element => (element as HTMLElement).style.height)).toBe('');
        } catch (error) {
          failures.push(error);
        } finally {
          await finishRecording(failures, async () => {
            requests.stop();
            await persistJsonEvidence(info, 'real-height-requests', { body: JSON.stringify(requests.events), contentType: 'application/json' });
          }, async () => {
            if (!page.isClosed()) fixtures.storage = await context.storageState();
          }, () => context.close());
        }
      });
    }
  }

  test('dashboard bottom card of its tallest column opens without a pager snap', async ({ browser }, info) => {
    await hideRevealFixture(fixtures);
    // A seventh active item makes the real dashboard render its pagination.
    const result = await retryRateLimited(() => fixtures.owner.context.request.post(API_BASE + '/todos/api/v1/todos', {
      headers: { Authorization: 'Bearer ' + fixtures.owner.token, 'X-CSRF-Token': fixtures.owner.csrf },
      data: { title: 'Motion pagination overflow fixture', priority: 1, isPublic: false, sharedWithUserIds: [] },
    }));
    expect(result.ok()).toBe(true);
    const created: { id?: unknown; value?: { id?: unknown }; data?: { id?: unknown } } = await result.json();
    const overflowId = created.value?.id ?? created.data?.id ?? created.id;
    if (typeof overflowId !== 'string' || !overflowId) throw new Error('Expected the overflow fixture task id');
    // Hidden VeryLow overflow stays behind all six Medium fixtures, even when the
    // measured card folds and Dashboard refreshes its real six-item first page.
    const hiddenOverflow = await retryRateLimited(() => fixtures.owner.context.request.patch(API_BASE + '/todos/api/v1/todos/' + overflowId + '/hidden', {
      headers: { Authorization: 'Bearer ' + fixtures.owner.token, 'X-CSRF-Token': fixtures.owner.csrf },
      data: { hidden: true },
    }));
    expect(hiddenOverflow.ok(), 'the overflow fixture is hidden before the dashboard loads').toBe(true);
    const context = await browser.newContext({ baseURL: FRONTEND_BASE, storageState: fixtures.storage, viewport: { width: 768, height: 1000 } });
    const page = await context.newPage();
    const requests = watchRequests(page);
    const failures: unknown[] = [];
    const progress: Array<{ step: string; epoch: number }> = [];
    const mark = (step: string) => progress.push({ step, epoch: Date.now() });
    try {
      mark('navigate');
      await page.goto('/dashboard');
      await expect(page.locator('[data-task-card]')).toHaveCount(6);
      await expect(page.locator('[data-task-card]').first()).toBeVisible();
      await expect(page.locator('nav[aria-label="Pagination"]')).toBeVisible();
      mark('expand fixture cards');
      const expanders = page.getByRole('button', { name: 'Expand task card', exact: true });
      // Expanding removes this button; indexed locators would then skip cards and stall.
      for (let remaining = await expanders.count(); remaining > 0; remaining--) {
        mark('expand remaining ' + remaining);
        await expanders.first().click();
        await expect(expanders).toHaveCount(remaining - 1);
      }
      await page.mouse.move(0, 0);
      await page.waitForTimeout(1000);
      mark('select tallest column');
      const selector = await page.evaluate(() => {
        // A column is the placed cards that share a left edge (7532703); take the tallest one's last card.
        const byLeft = new Map<number, Element[]>();
        for (const placed of Array.from(document.querySelectorAll('[data-masonry-card]'))) {
          const left = Math.round(placed.getBoundingClientRect().left);
          byLeft.set(left, [...(byLeft.get(left) ?? []), placed]);
        }
        const bottom = (column: Element[]) => Math.max(...column.map(placed => placed.getBoundingClientRect().bottom));
        const tallest = Array.from(byLeft.values()).sort((a, b) => bottom(b) - bottom(a))[0];
        const last = tallest.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).at(-1)!;
        const card = last.querySelector('[data-task-card]')!;
        card.setAttribute('data-motion-bottom', '');
        return '[data-motion-bottom]';
      });
      const card = page.locator(selector);
      await card.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);
      await page.waitForTimeout(650);
      mark('record collapse');
      const hide = await collect(card, 'Collapse task card');
      await persistJsonEvidence(info, 'bottom-card-hide', { body: JSON.stringify(hide), contentType: 'application/json' });
      mark('record reveal');
      const frames = await collect(card, 'Expand task card');
      await persistJsonEvidence(info, 'bottom-card-pager', { body: JSON.stringify(frames), contentType: 'application/json' });
      assertPager(hide);
      assertPager(frames);
      assertFrames(frames);
    } catch (error) {
      failures.push(error);
    } finally {
      await finishRecording(failures, async () => {
        requests.stop();
        await persistJsonEvidence(info, 'bottom-card-requests', { body: JSON.stringify({ progress, requests: requests.events }), contentType: 'application/json' });
      }, async () => {
        if (!page.isClosed()) fixtures.storage = await context.storageState();
      }, () => context.close());
    }
  });

  test('60 real tasks record animation FPS and long tasks', async ({ browser }, info) => {
    test.setTimeout(300_000);
    await hideRevealFixture(fixtures);
    for (let i = 0; i < 60; i++) {
      const result = await retryRateLimited(() => fixtures.owner.context.request.post(API_BASE + '/todos/api/v1/todos', {
        headers: { Authorization: 'Bearer ' + fixtures.owner.token, 'X-CSRF-Token': fixtures.owner.csrf },
        data: { title: 'Motion performance fixture ' + i, priority: 3, isPublic: false, sharedWithUserIds: [] },
      }));
      expect(result.ok(), 'real task fixture creation').toBe(true);
    }
    const context = await browser.newContext({ baseURL: FRONTEND_BASE, storageState: fixtures.storage, viewport: { width: 1280, height: 1000 } });
    const failures: unknown[] = [];
    try {
      const page = await context.newPage();
      await page.goto('/tasks');
      await expect(page.locator('[data-task-card]').first()).toBeVisible();
      for (let i = 0; i < 12 && await page.locator('[data-task-card]').count() < 60; i++) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForTimeout(600);
      }
      expect(await page.locator('[data-task-card]').count()).toBeGreaterThanOrEqual(60);
      const card = page.locator('[data-task-card]').filter({ has: page.getByRole('button', { name: 'Collapse task card' }) }).last();
      await card.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);
      await page.waitForTimeout(900);
      const metrics = await card.evaluate(element => new Promise<{
        fps: number; windowFps: number; frames: Array<{ time: number; height: number }>;
        motionFrames: Array<{ time: number; height: number }>; motionRafFrames: Array<{ time: number; height: number }>; longTasks: number[]; longTasksSupported: boolean;
      }>(resolve => {
        const frames: Array<{ time: number; height: number }> = [];
        const entries: Array<{ startTime: number; duration: number }> = [];
        const supported = PerformanceObserver.supportedEntryTypes.includes('longtask');
        const collect = (records: PerformanceEntry[]) => { for (const entry of records) entries.push({ startTime: entry.startTime, duration: entry.duration }); };
        const observer = supported ? new PerformanceObserver(list => collect(list.getEntries())) : null;
        observer?.observe({ type: 'longtask' });
        const start = performance.now();
        frames.push({ time: start, height: element.getBoundingClientRect().height });
        (element.querySelector('button[aria-label="Collapse task card"]') as HTMLButtonElement).click();
        const sample = (time: number) => {
          frames.push({ time, height: element.getBoundingClientRect().height });
          if (time - start < 800) requestAnimationFrame(sample);
          else {
            if (observer) collect(observer.takeRecords());
            observer?.disconnect();
            const firstChange = frames.findIndex(frame => Math.abs(frame.height - frames[0].height) > 0.1);
            const finalHeight = frames.at(-1)!.height;
            const lastMoving = frames.findLastIndex(frame => Math.abs(frame.height - finalHeight) > 0.1);
            const motionFrames = firstChange < 0 ? [] : frames.slice(Math.max(0, firstChange - 1), Math.min(frames.length, lastMoving + 2));
            // The synthetic pre-click height is not an RAF frame and cannot count toward FPS.
            const motionRafFrames = motionFrames.filter(frame => frame !== frames[0]);
            const rafFrames = frames.slice(1);
            const rate = (samples: Array<{ time: number }>) => samples.length > 1 ? (samples.length - 1) * 1000 / (samples.at(-1)!.time - samples[0].time) : 0;
            const motionStart = motionFrames[0]?.time ?? start;
            const motionEnd = motionFrames.at(-1)?.time ?? start;
            const longTasks = entries.filter(entry => entry.startTime < motionEnd && entry.startTime + entry.duration > motionStart).map(entry => entry.duration);
            resolve({ fps: rate(motionRafFrames), windowFps: rate(rafFrames),
              frames, motionFrames, motionRafFrames, longTasks, longTasksSupported: supported });
          }
        };
        requestAnimationFrame(sample);
      }));
      await persistJsonEvidence(info, 'animation-performance', { body: JSON.stringify(metrics), contentType: 'application/json' });
      expect(metrics.motionRafFrames.length, 'FPS counts only actual RAF frames on height movement, excluding settled idle and synthetic baseline frames').toBeGreaterThanOrEqual(3);
      expect(metrics.motionFrames.some(frame => Math.abs(frame.height - metrics.frames[0].height) > 1 && Math.abs(frame.height - metrics.frames.at(-1)!.height) > 1), 'Performance sampling observes an intermediate height').toBe(true);
      expect(Math.abs(metrics.frames.at(-1)!.height - 46)).toBeLessThanOrEqual(0.02);
      expect(metrics.fps).toBeGreaterThanOrEqual(55);
      if (metrics.longTasksSupported) expect(metrics.longTasks.filter(duration => duration > 50)).toEqual([]);
      else info.annotations.push({ type: 'unsupported metric', description: 'This engine does not expose longtask; no zero-long-task claim.' });
    } catch (error) {
      failures.push(error);
    } finally {
      await finishRecording(failures, async () => {
        fixtures.storage = await context.storageState();
      }, () => context.close());
    }
  });

  test('a stable neighbour follows the entire fold and reveal on both lists', async ({ browser }, info) => {
    test.setTimeout(300_000);
    await hideRevealFixture(fixtures);
    // The only urgent card stays above the other bands even when hidden. The
    // ordinary cases above intentionally exercise a reorder that swaps neighbours.
    const title = 'Urgent motion fixture with enough text to span multiple lines on mobile';
    const response = await retryRateLimited(() => fixtures.owner.context.request.post(API_BASE + '/todos/api/v1/todos', {
      headers: { Authorization: 'Bearer ' + fixtures.owner.token, 'X-CSRF-Token': fixtures.owner.csrf },
      data: { title, priority: 5, isPublic: false, sharedWithUserIds: [] },
    }));
    expect(response.ok(), 'create the urgent fixture').toBe(true);
    const context = await browser.newContext({ baseURL: FRONTEND_BASE, storageState: fixtures.storage, viewport: { width: 390, height: 1000 } });
    try {
      const page = await context.newPage();
      const budget = new GeometryRateBudget(page);
      for (const surface of ['tasks', 'dashboard']) {
        await page.goto('/' + surface);
        const row = page.locator('[data-task-card]').filter({ has: page.getByRole('heading', { name: title }) });
        await budget.loaded(async () => await row.isVisible());
        await row.evaluate(element => element.setAttribute('data-stable-fixture', ''));
        const card = page.locator('[data-stable-fixture]');
        await card.scrollIntoViewIfNeeded();
        await page.mouse.move(0, 0);
        await page.waitForTimeout(900);
        for (const label of ['Collapse task card', 'Expand task card'] as const) {
          const frames = await collect(card, label);
          await persistJsonEvidence(info, surface + '-' + label.split(' ')[0], { body: JSON.stringify(frames), contentType: 'application/json' });
          expect(frames.every(frame => frame.samePlacement && frame.nextTop !== null), 'same following row throughout').toBe(true);
          assertFrames(frames, true);
        }
      }
    } finally {
      await context.close();
    }
  });
});
