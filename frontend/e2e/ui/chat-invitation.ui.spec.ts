import { expect, test } from '@playwright/test';
import { mockApi } from './_dialog-fixtures';

const owner = '11111111-1111-4111-8111-111111111111';
const friend = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const taskId = '33333333-3333-4333-8333-333333333333';
const taskPath = '/todos/api/v1/todos/' + taskId;
const chatPath = '/messaging/api/v1/chats/' + friend;
const createdAtUtc = '2026-10-01T12:00:00Z';

test('invite one friend from +, wait for direct sharing and deliver one live chat card', async ({ context, page, baseURL }) => {
  if (!baseURL) throw new Error('The UI project requires a frontend baseURL');
  await mockApi(context, baseURL);
  const task = {
    id: taskId, userId: owner, title: 'Review the draft', createdAt: createdAtUtc, tags: [],
    status: 'InProgress', priority: '3', isPublic: false, isCompleted: false, hidden: false,
    hasSharedAudience: false, sharedWithUserIds: [] as string[],
  };
  const item = {
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', senderId: owner, seq: 1, rootSeq: 1,
    createdAtUtc, replyToSeq: null, body: '', deleted: false, kind: 'task',
    task: { id: taskId, displayTitle: task.title },
  };
  const writes: Record<string, unknown>[] = [];
  const posts: Record<string, unknown>[] = [];
  const binding = 'chat-fixture';
  const hold = Promise.withResolvers<void>();
  let notify: (() => void) | undefined;
  let replied = false;
  await page.route(url => url.pathname === '/avatars/jo.svg' ||
    (url.pathname === '/_next/image' && !!url.searchParams.get('url')?.endsWith('/avatars/jo.svg')), route =>
    route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="24" fill="#171717"/></svg>' }));
  await page.routeWebSocket(url => url.pathname === '/realtime/hubs/notifications', socket => {
    socket.onMessage(message => {
      if (typeof message !== 'string' || !message.includes('"protocol"')) return;
      socket.send('{}\x1e');
      notify = () => socket.send(JSON.stringify({
        type: 1, target: 'ReceiveNotification', arguments: [{
          id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', type: 'MessageReceived', userId: owner,
          taskId: '00000000-0000-0000-0000-000000000000', actorId: '00000000-0000-0000-0000-000000000000',
          title: 'New message', message: 'You have a new message.', isRead: false, occurredOnUtc: createdAtUtc,
        }],
      }) + '\x1e');
    });
  });
  await page.route(/\/todos\/api\/|\/collaboration\/api\/|\/friendships|\/messaging\/api\//, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    let response: unknown = {};
    if (method === 'OPTIONS') return route.fallback();
    if (path.endsWith('/friendships')) {
      response = { items: [{ id: friend, firstName: 'Jo', lastName: 'Lin', friendsSince: createdAtUtc, profilePictureUrl: '/avatars/jo.svg' }],
        totalCount: 1, pageNumber: 1, pageSize: 100, hasNextPage: false };
    } else if (path === '/todos/api/v1/todos') {
      const items = url.searchParams.get('isCompleted') === 'true' ? [] : [task];
      response = { items, totalCount: items.length, pageNumber: 1, pageSize: 100, totalPages: 1, hasNextPage: false };
    } else if (path === taskPath && method === 'PUT') {
      writes.push(request.postDataJSON());
      await hold.promise;
      Object.assign(task, writes.at(-1), { hasSharedAudience: true });
      response = task;
    } else if (path === taskPath) response = task;
    else if (path === taskPath + '/subtasks') response = [];
    else if (path === '/collaboration/api/v1/comments/' + taskId) response = { items: [], totalCount: 0 };
    else if (path === chatPath + '/context') response = { context: binding };
    else if (path === chatPath && method === 'POST') {
      posts.push(request.postDataJSON());
      response = { id: item.id, seq: 1, replayed: false };
    } else if (path === chatPath) {
      const items = replied ? [item, {
        ...item, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', senderId: friend, seq: 2, rootSeq: 2,
        kind: 'text', task: null, body: 'I can take a look.',
      }] : [item];
      response = { context: binding, items, hasMore: false, lastSeq: items.length, readThroughSeq: 0 };
    } else return route.fallback();
    await route.fulfill({ json: response, headers: {
      'Access-Control-Allow-Origin': new URL(baseURL).origin, 'Access-Control-Allow-Credentials': 'true',
    } });
  });

  const card = page.locator('[data-task-card]').getByRole('heading', { name: task.title });
  const add = page.getByRole('button', { name: 'Add a subtask or attachment' });
  const invite = page.getByRole('button', { name: /Invite a friend/ });
  const dialog = page.getByRole('dialog', { name: 'Invite a friend', exact: true });
  await page.goto('/tasks');
  await card.click();
  await add.click();
  await invite.click();
  await expect(dialog).toContainText('past discussion');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
  await add.click();
  await invite.click();
  const share = dialog.getByRole('button', { name: 'Share and invite' });
  await expect(share).toBeDisabled();
  await dialog.getByRole('radio', { name: 'Jo Lin' }).check();
  expect(writes).toHaveLength(0);
  expect(posts).toHaveLength(0);
  await share.click();
  try {
    await expect.poll(() => writes.length).toBe(1);
    await expect(share).toBeDisabled();
    expect(posts).toHaveLength(0);
    expect(writes[0]).toEqual({
      expectedSharedWithUserIds: [], expectedIsPublic: false, isPublic: false,
      sharedWithUserIds: [friend], requiredWorkers: 2, clearRequiredWorkers: false,
    });
  } finally {
    hold.resolve();
  }
  await dialog.getByRole('link', { name: 'Open chat' }).click();
  await expect(page.getByRole('link', { name: /Review the draft/ })).toHaveAttribute('href', '/branch/' + taskId);
  const avatar = page.getByRole('region', { name: 'Conversation' }).locator('header img[alt="Jo"]');
  await expect(avatar).toBeVisible();
  await expect.poll(() => avatar.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
  expect(posts).toEqual([{ body: '', taskId, commandId: expect.any(String) }]);
  await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
  const field = page.getByRole('textbox', { name: 'Message', exact: true });
  await field.fill('Working draft');
  await expect.poll(() => typeof notify).toBe('function');
  if (!notify) throw new Error('Missing local SignalR handshake');
  await page.setViewportSize({ width: 390, height: 844 });
  replied = true;
  notify();
  await expect(page.getByText('I can take a look.')).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Working draft');
  const conversation = page.getByRole('region', { name: 'Conversation' });
  await expect(conversation).toBeVisible();
  const toast = page.locator('[data-toast-id]').filter({ hasText: 'New message' });
  await expect(toast).toBeVisible();
  const [notice, editor] = await Promise.all([toast.boundingBox(), field.boundingBox()]);
  expect(notice && editor && notice.y + notice.height <= editor.y).toBe(true);
  expect(await conversation.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

  // Reopen the persisted card and commit an unrelated edit. With just one
  // friend the ordinary map can switch to All friends, but a direct invite must not.
  await page.goto('/tasks');
  await card.click();
  await expect(page.getByRole('button', { name: /shared · 1/i })).toBeVisible();
  await add.click();
  await expect(page.getByRole('group', { name: 'Attachments and actions' })).toBeVisible();
  await expect(invite).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Edit task title' }).click();
  const title = page.getByRole('textbox', { name: 'Task title' });
  await title.fill('Updated draft');
  await title.press('Enter');
  await expect.poll(() => writes.at(-1)?.title).toBe('Updated draft');
  await page.getByRole('button', { name: 'Close task' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(writes[1]).not.toHaveProperty('isPublic');
  expect(writes[1]).not.toHaveProperty('sharedWithUserIds');
  expect(task.isPublic).toBe(false);
  expect(task.sharedWithUserIds).toEqual([friend]);
  expect(posts).toHaveLength(1);
});
