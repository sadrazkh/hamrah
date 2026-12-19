import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  Api, Problem, cancel, eligible, forget, preview, queued, refresh, sources, upload,
  type Access, type CloudData, type Guest, type Job,
} from '../src/sync/cloud'
import type { Plan, Status } from '../src/sync/guest-transfer'

const uuid = () => crypto.randomUUID()
function scenario() {
  const workspaceId = uuid(), deviceId = uuid(), id = uuid()
  const access: Access = { workspaceId, actor: {
    userId: uuid(), sessionId: uuid(), deviceId, workspaceIds: [workspaceId],
  } }
  const cloud: CloudData = { workspaceId, deviceId, epoch: uuid(), revision: '0', cursor: '', rows: new Map() }
  const guest: Guest = {
    space: { id: uuid(), version: 1, accounts: {
      wallet: { opening: null, unknown: 'warn', negative: 'warn' },
      bank: { opening: null, unknown: 'warn', negative: 'warn' },
    } },
    entries: [{ id, root: id, title: 'Coffee', irr: '2500000', wallet: 'wallet', category: 'food',
      kind: 'purchase', version: 1, suggestion: null, businessDate: '2026-12-17',
      createdAt: '2026-12-18T01:00:00Z', capturedAt: '2026-12-16T21:15:00Z' }],
    tasks: [{ id: uuid(), title: 'Call Bob', dueDate: '2026-12-17', dueTime: '', done: false }],
  }
  const snapshot = { workspaceId, epoch: cloud.epoch, schemaVersion: 1, asOfRevision: '4', records: [], finalCursor: 'first' }
  const changes = { workspaceId, epoch: cloud.epoch, schemaVersion: 1, batches: [], nextCursor: 'second', hasMore: false }
  return { access, cloud, guest, id, snapshot, changes }
}

class Mock extends Api {
  constructor(private respond: (path: string, body: unknown) => unknown) { super() }
  override async call<T>(path: string, body?: unknown) { return this.respond(path, body) as T }
}
function plan(body: unknown): Plan {
  const manifest = body as Job['prepared']['preview']
  assert.equal(manifest.includePrivate, false)
  assert.doesNotMatch(JSON.stringify(body), /Coffee|Call Bob|2500000|operationId/)
  return { importId: uuid(), reviewDigest: 'a'.repeat(64), expiresAt: '2099-12-17T00:00:00Z', revision: '0',
    items: manifest.items.map(({ sourceId }) => ({ sourceId, targetId: sourceId, targetVersion: '0', classification: 'new' })) }
}

test('web writes fetch a CSRF token, keep it in memory and reject a changed session', async t => {
  const calls: string[] = []
  const { access } = scenario()
  t.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    calls.push(path)
    assert.equal(options.cache, 'no-store')
    assert.equal(options.credentials, 'same-origin')
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.redirect, 'error')
    if (path === '/v1/auth/csrf') return Response.json({ token: 'test-token' })
    if (path === '/v1/auth/session') return Response.json({ ...access.actor, sessionId: uuid() })
    assert.equal(options.method, 'POST')
    assert.equal(new Headers(options.headers).get('X-CSRF-Token'), 'test-token')
    return new Response(null, { status: calls.length === 2 ? 403 : 204 })
  })
  const api = new Api()
  await assert.rejects(api.call('auth/logout', {}), { status: 403 })
  await api.call('auth/logout', {})
  assert.deepEqual(calls, ['/v1/auth/csrf', '/v1/auth/logout', '/v1/auth/csrf', '/v1/auth/logout'])
  await assert.rejects(api.verify(access), { status: 401 })
})

test('selection excludes corrections, unknown purchase times and completed tasks and retains capture date', async () => {
  const { guest, cloud, access, id } = scenario()
  guest.space.accounts.wallet.opening = '5000000'
  guest.tasks[0].done = true
  const api = new Mock((_, body) => plan(body))
  const job = await preview(api, access, cloud, guest, [id])
  const rows = sources(guest, job.selection)
  assert.equal(rows.length, 3)
  assert.equal(job.selection.keys.openings?.wallet, '2026-12-17')
  assert.ok(rows[2].command.type === 'RecordExpense')
  assert.equal(rows[2].command.payload.occurredAt, guest.entries[0].capturedAt)
  guest.entries.push({ ...guest.entries[0], kind: 'replacement', version: 2, id: uuid() })
  assert.deepEqual(eligible(guest), { tasks: [], expenses: [] })
  guest.entries.pop()
  delete guest.entries[0].capturedAt
  assert.equal(eligible(guest).expenses.length, 0)
  await assert.rejects(cancel(new Mock(() => ({ importId: job.plan.importId, state: 'completed' })),
    access, guest.space.id, job), /review_required/)
  assert.ok(await queued(access, guest.space.id))
  await cancel(new Mock(() => ({ importId: job.plan.importId, state: 'expired' })), access, guest.space.id, job)
  assert.equal(await queued(access, guest.space.id), undefined)
})

test('balance warning needs explicit consent. Lost final reply resumes by status and verifies each receipt', async () => {
  const { guest, cloud, access, id, snapshot, changes } = scenario()
  let state: Status['state'] = 'preview'
  let request: unknown
  let attempts = 0, receipts = 0
  const original = structuredClone(guest)
  const job = await preview(new Mock((_, body) => plan(body)), access, cloud, guest, [id, guest.tasks[0].id])
  const status = () => ({ importId: job.plan.importId, state, mappings: job.plan.items, nextPart: '0' })
  const api = new Mock((path, body) => {
    if (path === 'guest/' + job.plan.importId) return status()
    if (path === 'guest/approve') { state = 'approved'; return status() }
    if (path === 'guest/chunks') {
      attempts++
      if (attempts === 1) {
        request = structuredClone(body)
        assert.ok(!Object.hasOwn(body as object, 'balanceReview'))
        throw new Problem(409, 'guest.balance_review', { sourceId: id, reviewToken: 'proof',
          warning: { accountId: job.selection.keys.wallet, code: 'balance.unknown' } })
      }
      assert.deepEqual(body, { ...(request as object), balanceReview: 'proof' })
      state = 'completed'
      throw Error('reply lost')
    }
    if (path.startsWith('sync/snapshot?')) return snapshot
    if (path.startsWith('sync/changes?')) return changes
    if (path === 'sync/ack') return
    if (path.startsWith('sync/receipts/')) {
      const operationId = path.split(/[/?]/)[2]
      const entityId = job.plan.items.find(i => job.selection.operations[i.sourceId] === operationId)?.sourceId
      receipts++
      return { operationId, entityId, status: 'accepted', revision: '4', epoch: cloud.epoch }
    }
    assert.fail(path)
  })
  const decisions = new Map(job.plan.items.map(i => [i.sourceId, 'create' as const]))
  const fresh = async () => guest
  await assert.rejects(upload(api, access, cloud, job, fresh, decisions, 'transfer'), /guest.balance_review/)
  const pending = await queued(access, guest.space.id)
  assert.ok(pending?.approved)
  assert.equal(pending.balanceReview, undefined)
  assert.equal(await queued({ ...access, actor: { ...access.actor, userId: uuid() } }, guest.space.id), undefined)
  await assert.rejects(upload(api, access, cloud, pending, fresh, undefined, 'transfer', 'proof'), /reply lost/)
  const retry = await queued(access, guest.space.id)
  assert.ok(retry)
  await upload(api, access, cloud, retry, fresh)
  assert.equal(attempts, 2)
  assert.equal(receipts, 4)
  assert.equal(await queued(access, guest.space.id), undefined)
  assert.deepEqual(guest, original)
})

test('replica rejects a revision gap, persists before ACK, resets on stale cursor and forgets on logout', async () => {
  const { access, snapshot, changes } = scenario()
  let snapshots = 0, acks = 0, polls = 0
  const api = new Mock(path => {
    if (path.startsWith('sync/snapshot?')) { snapshots++; return snapshot }
    if (path.startsWith('sync/changes?')) {
      polls++
      if (polls === 1) return { ...changes, batches: [{ revision: '6', changes: [{}] }] }
      if (polls === 2) return { ...changes, batches: [{ revision: '5', changes: [
        { id: 'a', kind: 'task', action: 'upsert', version: '1', value: { title: 'Test' } }] }] }
      if (polls === 3) {
        assert.match(path, /cursor=second/)
        throw new Problem(409, 'sync.snapshot_required')
      }
      return changes
    }
    assert.equal(path, 'sync/ack')
    if (++acks === 1) throw Error('interrupted')
  })
  await assert.rejects(refresh(api, access), /review_required/)
  assert.equal(acks, 0)
  await assert.rejects(refresh(api, access), /interrupted/)
  const data = await refresh(api, access)
  assert.equal(data.revision, '4')
  assert.equal(data.rows.size, 0)
  assert.equal(snapshots, 3)
  await forget(access.actor)
  await refresh(api, access)
  assert.equal(snapshots, 4)
})
