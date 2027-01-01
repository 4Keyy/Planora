import type { BrowserContext } from '@playwright/test';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const category = { id: '22222222-2222-4222-8222-222222222222', name: 'Work', icon: 'Briefcase' };
const task = {
  id: '33333333-3333-4333-8333-333333333333', userId: USER_ID, title: 'Dialog motion fixture',
  status: 'InProgress', priority: '3', isPublic: false, isCompleted: false, tags: [],
  createdAt: '2026-10-01T12:00:00Z', openSubtaskCount: 2,
};

/** Disposable browser-only identity; every API request is intercepted, with no real session. */
export async function mockApi(context: BrowserContext, frontend: string) {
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
