import { randomUUID } from 'node:crypto';
import { expect, request, test, type APIRequestContext, type Browser } from '@playwright/test';
import jsQR from 'jsqr';

import { retryRateLimited } from './_rate-limit';
import { API_BASE, FRONTEND_BASE, registerVerifiedUser, UI_PASSWORD } from './ui/_helpers';

const FRIENDS = '/auth/api/v1/friendships';
const CODES = FRIENDS + '/codes';
const INCOMING = FRIENDS + '/requests?incoming=true';
const CHATS = '/messaging/api/v1/chats';
const TODOS = '/todos/api/v1/todos';
const STATS = TODOS + '/statistics';

type Session = { id: string; name: string; api: APIRequestContext; headers: Record<string, string> };
type Method = 'get' | 'post' | 'put' | 'delete';
type Options = { data?: Record<string, unknown>; status?: number; context?: string; immediate?: boolean };
type Preview = { displayName: string; proof: string };
type Pending = { userId: string; friendshipId: string };
type Sent = { id: string; seq: number; replayed: boolean };
type History = {
  context: string; lastSeq: number; readThroughSeq: number; hasMore: boolean;
  items: Array<{
    seq: number; senderId: string; kind: string; body: string; deleted: boolean;
    rootSeq: number; replyToSeq?: number; task?: { id: string; displayTitle: string } | null;
  }>;
};

// Never record the QR, the proof of consent or either actor's chat context.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('QR consent, threaded Markdown and shared cards respect friendship changes and blocks', async ({ browser }) => {
  test.setTimeout(300_000);
  const owner = await signIn('chat-owner');
  let peer: Session | undefined;
  let task: string | undefined;
  try {
    peer = await signIn('chat-peer');
    const toPeer = CHATS + '/' + peer.id;
    const toOwner = CHATS + '/' + owner.id;
    const invite = await issue(owner, browser);
    const preview = await json<Preview>(peer, 'post', CODES + '/preview', { data: { code: invite.code } });
    expect(preview.displayName === owner.name, 'the preview identifies the issuer').toBe(true);
    expect((await json<Pending[]>(owner, 'get', INCOMING)).length, 'preview alone creates no request').toBe(0);
    const consent = { code: invite.code, proof: required(preview.proof) };
    await call(peer, 'post', CODES + '/send', { data: consent, status: 204 });
    await call(peer, 'post', CODES + '/send', { data: consent, status: 404 });
    await call(peer, 'get', toOwner, { status: 404 }); // pending is not accepted
    await accept(owner, peer);

    const writer = await emptyChat(owner, toPeer);
    const reader = await emptyChat(peer, toOwner);
    const message = { commandId: randomUUID(), body: '**План** и *детали* [обсуждения](https://example.test/plan)' };
    const first = await json<Sent>(owner, 'post', toPeer, { data: message, context: writer });
    expect(first.seq === 1 && first.replayed === false).toBe(true);
    const retry = await json<Sent>(owner, 'post', toPeer, { data: message, context: writer });
    expect(retry.replayed && retry.seq === 1 && retry.id === required(first.id), 'retry deduplicates').toBe(true);
    await call(owner, 'post', toPeer, { data: { ...message, body: 'Edited retry' }, context: writer, status: 409 });

    const reply = { commandId: randomUUID(), body: 'Согласовано', replyToSeq: 1 };
    await call(peer, 'post', toOwner, { data: reply, context: reader });
    const title = 'E2E card ' + randomUUID();
    const { id } = await json<{ id: string }>(owner, 'post', TODOS, {
      status: 201, data: { title, priority: 2, isPublic: false, sharedWithUserIds: [] },
    });
    task = TODOS + '/' + guid(id);
    const card = { commandId: randomUUID(), taskId: id };
    await call(owner, 'post', toPeer, { data: card, context: writer, status: 404 });
    await call(peer, 'get', task, { status: 403 }); // sending cannot grant access
    const share = { isPublic: true, sharedWithUserIds: [] }; // freeze the current circle
    await call(owner, 'put', task, { data: share });
    const detail = await json<{ title: string; sharedWithUserIds: string[] }>(peer, 'get', task);
    expect(detail.title === title && detail.sharedWithUserIds.length === 0, 'peer sees no audience IDs').toBe(true);
    // The card is visible to both users. Only the owner should count it on Dashboard or Insights.
    for (const days of [7, 28]) {
      await checkPersonalTasks(owner, days, id);
      await checkPersonalTasks(peer, days);
    }
    await call(owner, 'post', toPeer, { data: card, context: writer });
    await call(peer, 'post', toOwner, { data: { ...card, commandId: randomUUID() }, context: reader, status: 404 });

    const thread = await json<History>(peer, 'get', toOwner + '?threadSeq=2', { context: reader });
    expect(thread.items.length, 'the reply opens its thread without the unrelated card').toBe(2);
    const [root, child] = thread.items;
    expect(root.seq === 1 && root.kind === 'text' && root.senderId === owner.id && root.body === message.body,
      'Markdown survives the API round trip unchanged').toBe(true);
    expect(child.seq === 2 && child.rootSeq === 1 && child.replyToSeq === 1 && child.senderId === peer.id &&
      child.body === reply.body, 'the reply points at the original message').toBe(true);
    const history = await json<History>(peer, 'get', toOwner, { context: reader });
    const sent = history.items[2];
    expect(sent.kind === 'task' && sent.task?.id === id && sent.task.displayTitle === title,
      'authorized recipient resolves the live card').toBe(true);
    await call(peer, 'post', toOwner + '/read', { data: { throughSeq: 3 }, context: reader });
    await call(owner, 'put', task, { data: { isPublic: false, sharedWithUserIds: [] } });
    const hidden = await json<History>(peer, 'get', toOwner, { context: reader, immediate: true });
    expect(hidden.readThroughSeq).toBe(3);
    expect(hidden.items[2].kind === 'task' && !hidden.items[2].task &&
      !JSON.stringify(hidden).includes(id) && !JSON.stringify(hidden).includes(title),
      'an existing card loses both title and task ID after withdrawal').toBe(true);
    await call(owner, 'put', task, { data: share });
    await call(peer, 'get', task);

    // Reconnect without waiting for asynchronous audience cleanup.
    await call(owner, 'delete', FRIENDS + '/' + peer.id, { status: 204 });
    await call(peer, 'get', toOwner, { context: reader, status: 404, immediate: true });
    await call(peer, 'get', task, { status: 403, immediate: true });
    await call(peer, 'post', FRIENDS + '/requests', { data: { friendId: owner.id }, status: 201, immediate: true });
    await accept(owner, peer);
    await call(peer, 'get', task, { status: 403, immediate: true });
    await call(owner, 'get', task);
    const nextWriter = await emptyChat(owner, toPeer);
    const nextReader = await emptyChat(peer, toOwner);
    const index = await json<{ items: unknown[] }>(peer, 'get', CHATS);
    expect(index.items.length, 'old history stays out of the inbox').toBe(0);
    await call(owner, 'post', toPeer, {
      data: { ...card, commandId: randomUUID() }, context: nextWriter, status: 404,
    });
    await call(peer, 'get', toOwner + '?threadSeq=1', { context: reader, status: 409 });
    const fresh = { commandId: randomUUID(), body: 'New conversation' };
    await call(owner, 'post', toPeer, { data: fresh, context: writer, status: 409 });
    await call(owner, 'post', toPeer, { data: fresh, context: nextWriter });
    await call(owner, 'delete', toPeer + '/1', { context: writer, status: 409 });
    const current = await json<History>(peer, 'get', toOwner, { context: nextReader });
    expect(current.items.length === 1 && current.items[0].seq === 1 && !current.items[0].deleted &&
      current.items[0].body === fresh.body, 'a stale tab cannot delete a new message with the same sequence').toBe(true);

    const block = FRIENDS + '/blocks/' + peer.id;
    await call(owner, 'put', block, { status: 204 });
    await call(peer, 'get', toOwner, { status: 404, immediate: true });
    const blocked = await json<{ userId: string }[]>(owner, 'get', FRIENDS + '/blocks');
    expect(blocked.length === 1 && blocked[0].userId === peer.id).toBe(true);
    await call(peer, 'post', FRIENDS + '/requests', { data: { friendId: owner.id }, status: 400 });
    const second = await issue(owner, browser);
    const scan = { code: second.code };
    await call(peer, 'post', CODES + '/preview', { data: scan, status: 404 });
    await call(owner, 'delete', block, { status: 204 });
    await call(peer, 'get', toOwner, { status: 404 }); // unblocking restores no friendship
    const allowed = await json<Preview>(peer, 'post', CODES + '/preview', { data: scan });
    await call(owner, 'post', CODES + '/revoke', { data: { version: second.version }, status: 204 });
    await call(peer, 'post', CODES + '/send', { data: { ...scan, proof: required(allowed.proof) }, status: 404 });
    expect((await json<Pending[]>(owner, 'get', INCOMING)).length).toBe(0);
  } finally {
    if (task) await owner.api.delete(task, { headers: owner.headers, maxRedirects: 0 }).catch(() => undefined);
    await Promise.all([peer?.api.dispose(), owner.api.dispose()]);
  }
});

async function checkPersonalTasks(user: Session, days: number, taskId?: string) {
  const expected = taskId ? 1 : 0;
  const report = await json<{ scope: string; snapshot: string; open: { undated: number }; days: unknown[] }>(
    user, 'get', STATS + '?days=' + days,
  );
  expect(report.scope).toBe('ownedVisibleRoots');
  expect(report.days.length).toBe(days);
  expect(report.open.undated, 'personal totals exclude tasks owned by a friend').toBe(expected);
  const bound = { ...user, headers: { ...user.headers, 'X-Statistics-Snapshot': required(report.snapshot) } };
  const list = await json<{ total: number; items: { id: string }[] }>(
    bound, 'get', STATS + '/items?days=' + days + '&bucket=undated',
  );
  expect(list.total === expected && list.items.length === expected && list.items[0]?.id === taskId,
    'the drill-down contains exactly the same owned tasks').toBe(true);
}

async function signIn(label: string): Promise<Session> {
  const api = await request.newContext({ baseURL: API_BASE, extraHTTPHeaders: { Accept: 'application/json' } });
  try {
    const user = await registerVerifiedUser(label);
    const csrf = await retryRateLimited(() => api.get('/auth/api/v1/auth/csrf-token'));
    if (csrf.status() !== 200) throw new Error();
    const token = required((await csrf.json()).token);
    const login = await retryRateLimited(() => api.post('/auth/api/v1/auth/login', {
      headers: { 'X-CSRF-Token': token }, data: { email: user.email, password: UI_PASSWORD }, maxRedirects: 0,
    }));
    if (login.status() !== 200) throw new Error();
    const bearer = required((await login.json()).accessToken);
    return {
      id: guid(user.userId), name: user.firstName + ' ' + user.lastName, api,
      headers: { Authorization: 'Bearer ' + bearer, 'X-CSRF-Token': token },
    };
  } catch {
    await api.dispose();
    throw new Error('Registration, email verification or login failed for ' + label);
  }
}

async function accept(owner: Session, peer: Session) {
  const pending = await json<Pending[]>(owner, 'get', INCOMING, { immediate: true });
  expect(pending.length === 1 && pending[0].userId === peer.id, 'exactly one pending request from peer').toBe(true);
  await call(owner, 'post', FRIENDS + '/requests/' + guid(pending[0].friendshipId) + '/accept', { immediate: true });
}

async function emptyChat(user: Session, path: string) {
  const page = await json<History>(user, 'get', path, { immediate: true });
  expect(page.items.length === 0 && page.lastSeq === 0 && page.readThroughSeq === 0 && page.hasMore === false,
    'new friendship starts with no messages or read receipts').toBe(true);
  return required(page.context);
}

async function issue(owner: Session, browser: Browser) {
  const qr = await json<{ image: string; version: string }>(owner, 'post', CODES);
  const version = guid(qr.version);
  const page = await browser.newPage({ serviceWorkers: 'block' });
  try {
    // Decode an inline PNG on about:blank. Never navigate to, log or persist the action URL.
    const { width, height, rgba } = await page.evaluate(async (source) => {
      if (!source.startsWith('data:image/png;base64,') || source.length > 200_000) throw new Error();
      const image = new Image();
      image.src = source;
      await image.decode();
      if (image.width !== image.height || image.width > 1024) throw new Error();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error();
      ctx.drawImage(image, 0, 0);
      const { width, height, data } = ctx.getImageData(0, 0, image.width, image.height);
      return { width, height, rgba: Array.from(data) };
    }, required(qr.image));
    const decoded = jsQR(new Uint8ClampedArray(rgba), width, height, { inversionAttempts: 'dontInvert' });
    const prefix = new URL(FRONTEND_BASE).origin + '/connect#';
    const code = decoded?.data.slice(prefix.length);
    if (!decoded?.data.startsWith(prefix) || !code || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error();
    return { version, code };
  } catch {
    throw new Error('Expected a QR PNG for the test frontend with a fragment-only connect code');
  } finally {
    await page.close();
  }
}

async function call(user: Session, method: Method, path: string, options: Options = {}) {
  const { data, context, immediate, status = 200 } = options;
  const action = method.toUpperCase() + ' ' + path.replace(/\/[0-9a-f-]{36}\b/gi, '/:id');
  const send = () => user.api[method](path, {
    headers: context ? { ...user.headers, 'X-Chat-Context': context } : user.headers,
    data, maxRedirects: 0,
  });
  // An immediate revocation check must not silently wait for a stale grant to disappear.
  const response = await (immediate ? send() : retryRateLimited(send)).catch(() => {
    throw new Error(action + ' could not complete');
  });
  expect(response.status(), action).toBe(status);
  if (status === 200 && (path.startsWith(CODES) || path.startsWith(CHATS) || path.startsWith(STATS))) {
    expect(response.headers()['cache-control']?.includes('no-store'), action + ' prevents storage').toBe(true);
  }
  return response;
}

async function json<T>(user: Session, method: Method, path: string, options?: Options): Promise<T> {
  const response = await call(user, method, path, options);
  return response.json().catch(() => { throw new Error('Expected JSON from gateway'); });
}

function required(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error('Required response field is missing');
  return value;
}

function guid(value: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) throw new Error('Expected a fixture ID');
  return value.toLowerCase();
}
