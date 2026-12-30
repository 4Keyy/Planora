import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { finishDialogFrames, installMotionFrames, markAction, saveEvidence, startDialogFrames, type FrameEvidence } from './_motion-frames';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const category = { id: '22222222-2222-4222-8222-222222222222', name: 'Work', icon: 'Briefcase' };
const task = {
  id: '33333333-3333-4333-8333-333333333333', userId: USER_ID, title: 'Dialog motion fixture',
  status: 'InProgress', priority: '3', isPublic: false, isCompleted: false, tags: [],
  createdAt: '2026-10-01T12:00:00Z', openSubtaskCount: 2,
};

/** Disposable browser-only identity; every API request is intercepted, with no real session. */
async function mockApi(context: BrowserContext, frontend: string) {
  const claims = { sub: USER_ID, email: 'motion@example.test', firstName: 'Motion', lastName: 'Fixture',
    email_verified: true, exp: Math.floor(Date.now() / 1000) + 3600 };
  const token = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.fixture`;
  await context.addCookies([{ name: 'XSRF-TOKEN', value: 'dialog-motion-fixture', url: frontend }]);
  // SignalR skips HTTP negotiation. Acknowledge its JSON handshake locally.
  await context.routeWebSocket(url => url.pathname === '/realtime/hubs/notifications', socket => {
    socket.onMessage(message => {
      if (typeof message === 'string' && message.includes('"protocol"')) socket.send('{}\x1e');
    });
  });
  await context.route(/\/(?:auth|todos|categories|collaboration|messaging)\/api\/|\/friendships|\/realtime\//, async route => {
    const request = route.request();
    const url = new URL(request.url());
    let body: unknown = {};
    if (url.pathname.endsWith('/refresh')) body = { accessToken: token };
    else if (url.pathname.endsWith('/validate-token')) body = { isValid: true };
    else if (url.pathname.includes('/categories/api/')) body = [category];
    else if (url.pathname === '/todos/api/v1/todos') {
      const items = url.searchParams.get('isCompleted') === 'true' ? [] : [task];
      body = { items, totalCount: items.length, pageNumber: 1, pageSize: 200, totalPages: 1, hasNextPage: false, hasPreviousPage: false };
    } else if (url.pathname.includes('/friendships')) body = [];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body), headers: {
      'Access-Control-Allow-Origin': new URL(frontend).origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    } });
  });
}

test('Escape closes shortcut help before the category draft underneath', async ({ context, page, baseURL }) => {
  if (!baseURL) throw new Error('The UI project requires a frontend baseURL');
  await mockApi(context, baseURL);
  await page.goto('/categories');
  const trigger = page.getByRole('button', { name: 'New category', exact: true });
  await trigger.click();
  const categoryDialog = page.getByRole('dialog', { name: 'New category', exact: true });
  const categoryClose = categoryDialog.getByRole('button', { name: 'Close', exact: true });
  await expect(categoryClose).toBeFocused();
  const name = categoryDialog.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('Weekend');
  await name.press('?');
  await expect(name).toHaveValue('Weekend?');
  await name.press('Shift+Tab');
  await expect(categoryClose).toBeFocused();

  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts', exact: true });
  const helpClose = help.getByRole('button', { name: 'Close keyboard shortcuts' });
  await page.keyboard.down('?');
  await expect(helpClose).toBeFocused();
  await page.keyboard.down('?'); // A second keydown before keyup is native autorepeat.
  await page.keyboard.up('?');
  await expect(help).toHaveAttribute('data-state', 'open');
  await expect(helpClose).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(helpClose).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);
  await expect(categoryDialog).toHaveAttribute('data-state', 'open');
  await expect(name).toHaveValue('Weekend?');
  await expect(categoryClose).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(categoryDialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

type FadeRecording = { actionTime: number | null; frames: Pick<FrameEvidence['frames'][number], 'time' | 'dialog'>[] };

function assertFade(evidence: FadeRecording, opening: boolean, reduce: boolean) {
  const { actionTime } = evidence;
  if (actionTime === null) throw new Error('Missing dialog action marker');
  const frames = evidence.frames.filter(frame => frame.time >= actionTime);
  const mounted = frames.filter(frame => frame.dialog !== null);
  const samples = frames.slice(0, 4).map(frame =>
    `${Math.round(frame.time - actionTime)}ms=${frame.dialog?.opacity ?? 'absent'}`).join(', ');
  expect(mounted.length, `The recorder observes the moving dialog (${opening ? 'open' : 'close'}: ${samples})`).toBeGreaterThan(2);
  const opacity = mounted.map(frame => frame.dialog!.opacity);
  for (let i = 1; i < opacity.length; i++) {
    expect(opening ? opacity[i] - opacity[i - 1] : opacity[i - 1] - opacity[i], 'Opacity never flashes backwards').toBeGreaterThanOrEqual(-0.00001);
  }
  // A mounted element can have positive opacity while hidden or collapsed.
  const fading = mounted.some(({ dialog }) => dialog!.visible && dialog!.opacity > 0 && dialog!.opacity < 1);
  if (opening) {
    expect(opacity.at(-1)).toBe(1);
    expect(fading, 'Entrance paints intermediate opacity').toBe(true);
    const firstVisible = frames.findIndex(frame => frame.dialog?.visible);
    expect(frames.slice(firstVisible).every(frame => frame.dialog?.visible), 'An opening dialog stays visible once shown').toBe(true);
  } else {
    // Overlay keeps its opacity tween under reduced motion, only scale is removed.
    expect(fading, 'Exit paints intermediate opacity before unmount').toBe(true);
    expect(opacity.at(-1)!, 'Exit opacity decreases after the action').toBeLessThan(opacity[0]);
    expect(frames.at(-1)?.dialog).toBeNull();
    const firstAbsent = frames.findIndex(frame => frame.dialog === null);
    expect(frames.slice(firstAbsent).every(frame => frame.dialog === null), 'A closed dialog never flashes back into the DOM').toBe(true);
    const firstHidden = frames.findIndex(frame => !frame.dialog?.visible);
    expect(frames.slice(firstHidden).every(frame => !frame.dialog?.visible), 'A closing dialog never becomes visible again').toBe(true);
  }
  if (reduce) expect(mounted.every(frame => Math.abs(frame.dialog!.scale - 1) < 0.00001)).toBe(true);
}

test('motion probe: exit needs visible fade evidence in both motion modes', () => {
  const trace = (values: Array<number | null>, hiddenAt = -1): FadeRecording => ({
    actionTime: 1,
    frames: values.map((opacity, time) => ({ time, dialog: opacity === null ? null :
      { opacity, visible: opacity > 0 && time !== hiddenAt, scale: 1, transformAnimations: 0 } })),
  });
  for (const reduce of [false, true]) {
    assertFade(trace([1, 1, 0.6, 0.1, null]), false, reduce);
    expect(() => assertFade(trace([0.6, 1, 1, 1, null]), false, reduce)).toThrow(/intermediate opacity/);
    expect(() => assertFade(trace([1, 1, 0.2, null]), false, reduce)).toThrow(/recorder observes/);
    expect(() => assertFade(trace([1, 1, 0.6, 0.1, null, 0.05, null]), false, reduce)).toThrow(/flashes back/);
    assertFade(trace([null, null, 0, 0.4, 1]), true, reduce);
    assertFade(trace([1, 1, 0.6, 0, 0, null]), false, reduce);
    expect(() => assertFade(trace([null, 0, 0.5, 1], 2), true, reduce)).toThrow(/intermediate opacity/);
    expect(() => assertFade(trace([null, 0.2, null, 0.6, 1]), true, reduce)).toThrow(/stays visible/);
    expect(() => assertFade(trace([null, 0.2, 0.4, 0.6, 1], 2), true, reduce)).toThrow(/stays visible/);
    expect(() => assertFade(trace([null, 0, 0.6, 1, null]), true, reduce)).toThrow(/stays visible/);
    expect(() => assertFade(trace([1, 1, 0.6, 0.2, null], 2), false, reduce)).toThrow(/becomes visible again/);
    expect(() => assertFade(trace([1, 1, 0.6, 0.2, null], 1), false, reduce)).toThrow(/becomes visible again/);
  }
});

async function record(page: Page, info: TestInfo, name: string, action: () => Promise<unknown>, opening: boolean, reduce: boolean) {
  await startDialogFrames(page);
  await markAction(page);
  await action();
  const evidence = await finishDialogFrames(page);
  await saveEvidence(info, name, evidence);
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
  assertFade(evidence, opening, reduce);
}

for (const reduce of [false, true]) {
  test.describe(`controlled dialogs (reduced motion: ${reduce})`, () => {
    test.beforeEach(async ({ context, page, baseURL }) => {
      if (!baseURL) throw new Error('The UI project requires a frontend baseURL');
      await page.emulateMedia({ reducedMotion: reduce ? 'reduce' : 'no-preference' });
      await page.setViewportSize({ width: 1280, height: 900 });
      await mockApi(context, baseURL);
      await installMotionFrames(context);
    });

    for (const path of ['/tasks', '/tasks/completed']) {
      test(`category filter opens and closes on ${path}`, async ({ page }, info) => {
        await page.goto(path);
        const trigger = page.getByRole('button', { name: 'Choose categories' });
        await expect(trigger).toBeVisible();
        await record(page, info, 'filter-open', () => trigger.click(), true, reduce);
        await record(page, info, 'filter-close', () => page.keyboard.press('Escape'), false, reduce);
        await expect(trigger).toBeFocused();
      });
    }

    test('ConfirmDialog opens and closes without a flash', async ({ page }, info) => {
      await page.goto('/tasks');
      const trigger = page.getByRole('button', { name: 'Mark as complete', exact: true });
      await expect(trigger).toBeVisible();
      await record(page, info, 'confirm-open', () => trigger.click(), true, reduce);
      await expect(page.getByRole('dialog')).toHaveAccessibleName('Some subtasks are still open');
      await record(page, info, 'confirm-close', () => page.getByRole('button', { name: 'Keep working' }).click(), false, reduce);
      await expect(trigger).toBeFocused();
    });
  });
}
