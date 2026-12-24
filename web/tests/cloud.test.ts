import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  Api, Problem, cancel, eligible, forget, guestPlans, preview, queued, refresh, retireTransfer, sources, toggleOccurrence, upload,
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

test('a purchase dated in the review moves on its own day', async () => {
  const { guest, cloud, access, id } = scenario()
  guest.entries[0].businessDate = '2026-12-15'
  const job = await preview(new Mock((_, body) => plan(body)), access, cloud, guest, [id])
  const expense = sources(guest, job.selection).find(row => row.command.type === 'RecordExpense')!.command
  assert.ok(expense.type === 'RecordExpense')
  assert.equal(expense.payload.occurredAt, '2026-12-15T08:30:00.000Z')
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
    if (path === 'auth/session') return access.actor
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

test('online toggle uses occurrence identity, verifies pull after lost reply and never writes guest data', async () => {
  const { guest, access, snapshot, changes } = scenario()
  const initial = structuredClone(guest)
  const id = uuid()
  const taskId = guest.tasks[0].id
  const operations = new Set<string>()
  const slot = (version: string, state: string) => ({
    id, kind: 'occurrence', version, action: 'upsert', value: { taskId, state },
  })
  let version = 1, applied = 1, receiptReads = 0, ackCount = 0
  const outcome = () => ({ status: 'accepted', operationId: [...operations].at(-1),
    epoch: snapshot.epoch, entityId: id, entityVersion: String(version), revision: String(version + 3) })
  const api = new Mock((path, body) => {
    if (path.startsWith('sync/snapshot?')) return { ...snapshot, records: [slot('1', 'open')] }
    if (path.startsWith('sync/changes?')) {
      if (applied === version) return changes
      applied = version
      return { ...changes, batches: [{ revision: String(version + 3), operationId: outcome().operationId,
        changes: [slot(String(version), version === 2 ? 'done' : 'open')] }] }
    }
    if (path === 'sync/ack') { ackCount++; return }
    if (path === 'sync/push') {
      const { commands } = body as { commands: [{ operationId: string; payload: { changedAt: string } }] }
      const { operationId, payload: { changedAt } } = commands[0]
      assert.match(operationId, /^[0-9a-f-]{14}7[0-9a-f-]{21}$/)
      assert.ok(!operations.has(operationId))
      assert.equal(new Date(changedAt).toISOString(), changedAt)
      assert.deepEqual(body, { schemaVersion: 1, epoch: snapshot.epoch, workspaceId: access.workspaceId,
        commands: [{ operationId, entityId: id, baseVersion: String(version), type: 'SetOccurrenceState',
          payload: { state: version === 1 ? 'done' : 'open', changedAt } }] })
      operations.add(operationId)
      version++
      if (version === 2) throw Error('reply lost')
      return { results: [outcome()] }
    }
    assert.equal(path, 'sync/receipts/' + outcome().operationId + '?workspaceId=' + access.workspaceId)
    receiptReads++
    return outcome()
  })
  const cloud = await refresh(api, access)
  const done = await toggleOccurrence(api, access, cloud, guest.space.id, id)
  assert.ok(done.confirmed)
  assert.equal(ackCount, 2)
  const reopened = await toggleOccurrence(api, access, done.replica, guest.space.id, id)
  assert.ok(reopened.confirmed)
  assert.equal(reopened.replica.rows.get('occurrence/' + id)?.value?.state, 'open')
  assert.equal(ackCount, 3)
  assert.equal(operations.size, 2)
  assert.equal(receiptReads, 1)
  assert.deepEqual(guest, initial)
})

test('stale cloud toggles refresh instead of replaying, uncertain writes never report success, reviews block edits', async () => {
  const { guest, access, snapshot, changes } = scenario()
  const id = uuid()
  const slot = { id, kind: 'occurrence', version: '1', action: 'upsert', value: { taskId: guest.tasks[0].id, state: 'open' } }
  let pushes = 0, polls = 0
  const api = new Mock((path, body) => {
    if (path.startsWith('sync/snapshot?')) return { ...snapshot, records: [slot] }
    if (path.startsWith('sync/changes?')) {
      if (++polls !== 2) return changes
      return { ...changes, batches: [{ revision: '5', changes: [{ ...slot, version: '2' }] }] }
    }
    if (path === 'sync/ack') return
    if (path === 'sync/push') {
      const { operationId } = (body as {commands: [{operationId: string}]}).commands[0]
      if (++pushes === 1) return { results: [{ operationId, status: 'conflict' }] }
      if (pushes === 2) return { results: [{ operationId, status: 'accepted', epoch: snapshot.epoch,
        entityId: id, entityVersion: '3', revision: '6' }] }
      throw Error('disconnected')
    }
    if (path.startsWith('sync/receipts/')) throw new Problem(404, 'receipt.missing')
    assert.fail(path)
  })
  const initial = await refresh(api, access)
  const conflict = await toggleOccurrence(api, access, initial, guest.space.id, id)
  assert.equal(conflict.confirmed, false)
  assert.equal(conflict.replica.rows.get('occurrence/' + id)?.version, '2')
  const attempt = () => toggleOccurrence(api, access, conflict.replica, guest.space.id, id)
  assert.equal((await attempt()).confirmed, false)
  await assert.rejects(attempt(), /receipt.missing/)
  await preview(new Mock((_, body) => plan(body)), access, conflict.replica, guest, [guest.tasks[0].id])
  await assert.rejects(attempt(), /task.review/)
  assert.equal(pushes, 3)
})

test('retiring a pre-restore transfer requires review and never uploads guest data',async () => {
  const {guest, cloud, access, id, snapshot, changes} = scenario()
  const original = structuredClone(guest)
  const job = await preview(new Mock((_, body) => plan(body)), access, cloud, guest, [id])
  const epoch = uuid()
  let switched = false
  const api = new Mock(path => {
    if (path === 'auth/session') return switched ? {...access.actor,sessionId:uuid()} : access.actor
    if (path.startsWith('sync/snapshot?')) return {...snapshot,epoch}
    if (path.startsWith('sync/changes?')) return {...changes,epoch}
    if (path === 'sync/ack') return
    assert.fail(path)
  })
  const restored = await refresh(api,access)
  await assert.rejects(upload(api,access,restored,job,async()=>guest), /review_required/)
  switched = true
  await assert.rejects(retireTransfer(api,access,guest.space.id,job,restored), /session.changed/)
  assert.ok(await queued(access,guest.space.id))
  switched = false
  await retireTransfer(api,access,guest.space.id,job,restored)
  assert.equal(await queued(access,guest.space.id),undefined)
  assert.deepEqual(guest,original)
})

function rentImport() {
  const local=scenario()
  const {guest,id}=local
  guest.entries[0].category='other'
  const planId=uuid(), slotIds=[uuid(),uuid(),uuid()]
  const common={type:'rent' as const,planId,title:'Coffee',count:3,irr:'2500000'}
  guest.space.dues=[{...common,id:slotIds[2],number:3,day:'2028-03-31'}]
  guest.space.closedDues=[
    {...common,id:slotIds[1],number:2,day:'2028-02-29',state:'cancelled'},
    {...common,id:slotIds[0],number:1,day:'2028-01-31',state:'paid',paymentId:id},
  ]
  return {...local,planId,slotIds}
}

test('guest dues require a complete ordered plan and its selected original purchase',async()=>{
  const {guest,id,planId,access,cloud}=rentImport()
  const api=new Mock(()=>assert.fail('invalid plan reached network'))
  await assert.rejects(preview(api,access,cloud,guest,[planId]),/review_required/)
  const invalid=structuredClone(guest)
  invalid.space.dues![0].day='2028-02-30'
  await assert.rejects(preview(api,access,cloud,invalid,[planId,id]),/review_required/)
  invalid.space.dues=[]
  await assert.rejects(preview(api,access,cloud,invalid,[planId,id]),/review_required/)
  const job=await preview(new Mock((_,body)=>plan(body)),access,cloud,guest,[planId,id])
  assert.deepEqual(job.prepared.preview.items.map(x=>x.kind),['ledger_account','category','entry','due_plan'])
  const decisions=new Map(job.plan.items.map(i=>[i.sourceId,i.sourceId===id?'skip' as const:'create' as const]))
  await assert.rejects(upload(api,access,cloud,job,async()=>guest,decisions),/review_required/)
  assert.ok(await queued(access,guest.space.id))
})

test('lost guest plan completion verifies each slot and paid link before clearing the durable job',async()=>{
  const {guest,id,planId,slotIds,access,cloud,snapshot,changes}=rentImport()
  const original=structuredClone(guest)
  const job=await preview(new Mock((_,body)=>plan(body)),access,cloud,guest,[planId,id])
  const decisions=new Map(job.plan.items.map(i=>[i.sourceId,'create' as const]))
  let state='preview', chunks=0, complete=false
  const status=()=>({importId:job.plan.importId,state,mappings:job.plan.items,nextPart:'0'})
  const api=new Mock((path,body)=>{
    if(path==='guest/'+job.plan.importId) return status()
    if(path==='guest/approve'){state='approved';return status()}
    if(path==='guest/chunks'){
      chunks++
      const rows=(body as {items:{command:{payload:{slots:string}}}[]}).items
      assert.equal(rows.at(-1)?.command.payload.slots,
        slotIds[0]+':2028-01-31:paid:'+id+','+slotIds[1]+':2028-02-29:cancelled,'+slotIds[2]+':2028-03-31:open')
      state='completed'
      throw Error('reply lost')
    }
    if(path.startsWith('sync/snapshot?')) return {...snapshot,records:[
      {kind:'entry',id,version:'1',action:'upsert',value:{kind:'expense'}},
      ...slotIds.map((key,i)=>({kind:'due_slot',id:key,version:'1',action:'upsert',
        value:{planId,number:i+1,total:3,state:['paid','cancelled','open'][i],...(i===0&&{paymentId:id})}}))
    ]}
    if(path.startsWith('sync/changes?'))return changes
    if(path==='sync/ack')return
    if(path.startsWith('sync/receipts/')){
      const operationId=path.split(/[/?]/)[2]
      const entityId=job.plan.items.find(i=>job.selection.operations[i.sourceId]===operationId)?.sourceId
      return {operationId,entityId,epoch:cloud.epoch,status:'accepted',revision:'4',entityVersion:'1',
        resultIds:complete?slotIds:slotIds.slice(1)}
    }
    assert.fail(path)
  })
  const fresh=async()=>guest
  await assert.rejects(upload(api,access,cloud,job,fresh,decisions,'transfer'),/reply lost/)
  await assert.rejects(upload(api,access,cloud,job,fresh),/review_required/)
  const pending=await queued(access,guest.space.id)
  assert.ok(pending)
  complete=true
  await upload(api,access,cloud,pending,fresh)
  assert.equal(await queued(access,guest.space.id),undefined)
  assert.equal(chunks,1)
  assert.deepEqual(guest,original)
})

test('a Persian guest plan is offered with its calendar, a released Gregorian plan keeps its command',()=>{
  const {guest,id,planId}=rentImport()
  const payload=(days:string[])=>{
    const local=structuredClone(guest)
    for(const row of [...local.space.dues!,...local.space.closedDues!]) row.day=days[row.number-1]
    if(!guestPlans(local).length) return undefined
    const keys={wallet:uuid(),bank:uuid(),food:uuid(),transport:uuid(),other:uuid()}
    return sources(local,{ids:[planId,id],keys,operations:{}}).at(-1)!.command.payload as Record<string,string>
  }
  assert.deepEqual(Object.keys(payload(['2028-01-31','2028-02-29','2028-03-31'])!).sort(),['amount','currency','kind','slots','title'])
  const persian=payload(['2026-12-26','2027-01-25','2027-02-24'])
  assert.equal(persian?.calendar,'persian')
  assert.match(persian!.slots,/:2027-01-25:cancelled,/)
  assert.equal(payload(['2027-08-22','2027-09-22','2028-04-19'])?.calendar,'persian')
  assert.equal(payload(['2026-12-26','2027-01-25','2027-02-26']),undefined)
})
