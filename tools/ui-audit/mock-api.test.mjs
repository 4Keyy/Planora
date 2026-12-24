import assert from 'node:assert/strict'
import test from 'node:test'
import { CategoryListSchema, PagedFriendsSchema, PagedTodosSchema, TodoSchema, UserSchema } from '../../frontend/src/lib/api-contract.ts'
import { installMockApi, MOCK_USER } from './mock-api.mjs'

async function fixture(dataset) {
  const handlers = new Map()
  await installMockApi({
    addCookies: async () => {},
    routeWebSocket: async (match) => assert.equal(match, '**/realtime/hubs/**'),
    route: async (match, handler) => handlers.set(match, handler),
  }, { dataset })
  return async (path, status = 200) => {
    const handler = handlers.get(path.startsWith('/friendships') ? '**/friendships**' : '**/*/api/v1/**')
    const result = await handler({
      request: () => ({ url: () => 'http://127.0.0.1' + path, method: () => 'GET' }),
      fulfill: async response => response,
    })
    assert.equal(result.status, status, path)
    return JSON.parse(result.body)
  }
}

for (const dataset of ['empty', 'rich', 'extreme']) {
  test(`${dataset} profile reads use the account ID and distinct response shapes`, async () => {
    const get = await fixture(dataset)
    const account = UserSchema.parse(await get('/auth/api/v1/users/me'))
    assert.equal(account.id, MOCK_USER.userId)
    const sessions = await get('/auth/api/v1/users/me/sessions')
    const affinity = await get('/todos/api/v1/todos/friend-affinity')
    assert.deepEqual(affinity.map(row => row.friendId), (await get('/friendships')).items.map(friend => friend.id))
    const security = await get('/auth/api/v1/users/me/security')
    assert.equal(security.activeSessionsCount, sessions.length)
    assert.equal(sessions.filter(s => s.isCurrent).length, dataset === 'empty' ? 0 : 1)
    assert.ok(sessions.every(s => s.deviceName && s.lastActivityAt && s.expiresAt))
    const history = await get('/auth/api/v1/users/me/login-history?pageNumber=1&pageSize=1')
    assert.equal(history.items.length, dataset === 'empty' ? 0 : 1)
    assert.equal(history.totalPages, history.totalCount)
    assert.ok(history.items.every(event => event.loginAt && typeof event.isSuccessful === 'boolean'))
    for (const prefix of ['', '/auth/api/v1']) {
      const first = PagedFriendsSchema.parse(await get(prefix + '/friendships?pageSize=1'))
      const second = PagedFriendsSchema.parse(await get(prefix + '/friendships?pageNumber=2&pageSize=1'))
      assert.equal(first.hasNextPage, dataset !== 'empty')
      assert.equal(second.pageNumber, 2)
      if (first.hasNextPage) assert.notEqual(first.items[0].id, second.items[0].id)
      const incoming = await get(prefix + '/friendships/requests?incoming=true')
      const outgoing = await get(prefix + '/friendships/requests?incoming=false')
      assert.ok(Array.isArray(incoming) && Array.isArray(outgoing))
      if (dataset === 'empty') assert.equal(incoming.length + outgoing.length, 0)
      else {
        assert.ok(incoming[0].friendshipId && outgoing[0].friendshipId)
        assert.notEqual(incoming[0].userId, outgoing[0].userId)
      }
    }
  })

  test(`${dataset} task and category fixtures match the frontend contracts`, async () => {
    const get = await fixture(dataset)
    const catalog = CategoryListSchema.parse(await get('/categories/api/v1/categories'))
    const tasks = PagedTodosSchema.parse(await get('/todos/api/v1/todos?pageSize=10'))
    assert.equal(tasks.totalCount, dataset === 'empty' ? 0 : dataset === 'extreme' ? 200 : 14)
    assert.equal(tasks.items.length, Math.min(10, tasks.totalCount))
    for (const task of tasks.items) {
      assert.ok(catalog.some(category => category.id === task.categoryId && category.name === task.categoryName))
      const detail = TodoSchema.parse(await get('/todos/api/v1/todos/' + task.id))
      assert.equal(detail.id, task.id)
    }
  })
}

test('extreme open tasks span two pages and missing detail never falls back to another task', async () => {
  const get = await fixture('extreme')
  const path = '/todos/api/v1/todos'
  const pages = await Promise.all([1, 2, 3].map(page =>
    get(`${path}?isCompleted=false&pageSize=100&pageNumber=${page}`)))
  assert.deepEqual(pages.map(page => page.items.length), [100, 50, 0])
  assert.deepEqual(pages.map(page => page.hasNextPage), [true, false, false])
  assert.ok(pages.every(page => page.totalCount === 150 && page.totalPages === 2))
  const rows = pages.flatMap(page => page.items)
  assert.ok(rows.every(row => !row.isCompleted))
  assert.equal(new Set(rows.map(row => row.id)).size, 150)
  await get(path + '/90000000-0000-4000-8000-000000000000', 404)
})
