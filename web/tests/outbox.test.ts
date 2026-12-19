import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Api, Problem, refresh, type Access } from '../src/sync/cloud'
import { discard, drain, enqueue, grant, offlineView, pending, permission, reapply, renew, repropose, revoke } from '../src/sync/outbox'

const uuid = () => crypto.randomUUID()
const commands = ['SetOccurrenceState','MoveOccurrence','TrashTask']
async function setup() {
  const workspaceId = uuid(), source = uuid(), epoch = uuid(), task = uuid(), id = uuid()
  const actor = { userId:uuid(), sessionId:uuid(), deviceId:uuid(), workspaceIds:[workspaceId],
    expiresAt: new Date(Date.now() + 60 * 60000).toISOString() }
  const access: Access = { actor, workspaceId }
  const base = { workspaceId, epoch, schemaVersion:1 }
  const taskRow = { kind:'task', id:task, action:'upsert', version:'1', value:{title:'Coffee'} }
  const slot = {kind:'occurrence', id, action:'upsert', version:'1', value:{
    taskId:task, plannedDate:'2030-07-12', timeZone:'Asia/Tehran', state:'open',
  }}
  type Cmd = { operationId:string; type:string; baseVersion:string }
  let batches: unknown[] = []
  const pushes: Cmd[] = []
  const fail = { lost:false, missing:false, offline:false }
  const receipt = () => ({ status:'accepted', operationId:pushes[0].operationId,
    entityId:id, entityVersion:'2', epoch, revision:'2' })
  class TestApi extends Api {
    override async call<T>(path:string, body?:unknown): Promise<T> {
      if (path.startsWith('sync/snapshot?')) return {...base, asOfRevision:'1',records:[taskRow,slot],finalCursor:'1'} as T
      if (path.startsWith('sync/changes?')) return {...base,batches:batches.splice(0),hasMore:false,nextCursor:'2'} as T
      if (path === 'sync/ack') return undefined as T
      if (path === 'sync/push') {
        pushes.push((body as {commands:Cmd[]}).commands[0])
        if (!fail.missing) batches = [{revision:'2', changes:[{ ...slot, version:'2', value:{...slot.value,state:'done'} }]}]
        if (fail.lost) throw TypeError('network')
        return {results:[receipt()]} as T
      }
      if (path === 'sync/receipts/' + pushes[0].operationId + '?workspaceId=' + workspaceId) {
        if (fail.offline) throw TypeError('network')
        if (fail.missing) throw new Problem(404,'receipt.missing')
        return receipt() as T
      }
      assert.fail(path)
    }
  }
  const api = new TestApi()
  const data = await refresh(api, access)
  await grant(access,source,commands)
  const send = () => drain(api,access,source,data,commands)
  const save = () => enqueue(access,data,source,id)
  return {api,access,send,save,task,source,id,data,fail,pushes}
}

test('cached view needs an unexpired matching opt-in and disappears at logout', async () => {
  const f = await setup()
  assert.equal((await offlineView(f.source))?.cloud.workspaceId, f.access.workspaceId)
  assert.equal(await offlineView(uuid()), undefined)
  assert.equal(await permission({...f.access, actor:{ ...f.access.actor,sessionId:uuid() }}), undefined)
  assert.equal(await permission(f.access,Date.now() + 30 * 60000),undefined)
  await revoke()
  assert.equal(await offlineView(f.source),undefined)
  await assert.rejects(f.save,/expired/)
})

test('foreground refresh cannot resurrect expired, replaced or revoked consent', async () => {
  const {access,source} = await setup()
  const now = Date.now()
  const end = await grant(access,source,commands,now)
  assert.equal(await renew(access,source,commands,end),undefined)
  assert.equal(await renew(access,uuid(),commands,now),undefined)
  assert.equal(await renew({...access,actor:{...access.actor,sessionId:uuid()}},source,commands,now),undefined)
  assert.equal((await permission(access,now))?.until,end)
  assert.equal((await renew(access,source,commands,now+1000))?.until,end+1000)
  await revoke()
  assert.equal(await renew(access,source,commands,now),undefined)
  assert.equal(await permission(),undefined)
})

test('offline toggle persists once and drains against the same source, actor and version', async () => {
  const f = await setup()
  const first = await f.save()
  await assert.rejects(f.save)
  assert.equal(f.pushes.length,0)
  assert.equal((await pending(f.access))[0].operationId,first.operationId)
  assert.deepEqual(await pending({...f.access, actor:{...f.access.actor,userId:uuid()}}),[])
  const data = await f.send()
  assert.equal(data.rows.get('occurrence/' + f.id)?.value?.state,'done')
  assert.deepEqual(await pending(f.access),[])
  assert.equal(f.pushes.length,1)
  assert.equal(f.pushes[0].operationId,first.operationId)
})

test('stale move requires fresh approval and new identity, stale panel cannot erase replacement', async () => {
  const f = await setup()
  const row = await enqueue(f.access,f.data,f.source,{type:'MoveOccurrence', baseVersion:'1', epoch:f.data.epoch,
    id:f.id,title:'Coffee',date:'2030-07-15',time:'10:00',zone:'Asia/Tehran'})
  f.data.rows.get('occurrence/' + f.id)!.version = '2'
  await f.send()
  const [review] = await pending(f.access)
  assert.equal(f.pushes.length,0)
  assert.equal(review.status,'review')
  assert.equal(repropose(f.data,review)?.baseVersion,'2')
  await reapply(f.access,f.data,f.source,review)
  const [retry] = await pending(f.access)
  assert.notEqual(retry.operationId,row.operationId)
  assert.equal(retry.desired.baseVersion,'2')
  await assert.rejects(discard(f.access,review))
  await discard(f.access,retry)
})

test('restored epoch, changed actor session and changed calendar prevent automatic trash', async () => {
  for (const change of ['epoch','session','calendar']) {
    const f = await setup()
    await enqueue(f.access,f.data,f.source,{type:'TrashTask',epoch:f.data.epoch,id:f.task,title:'Coffee',
      baseVersion:'1',calendarVersion:'0'})
    if (change === 'epoch') f.data.epoch = uuid()
    if (change === 'session') f.access.actor.sessionId = uuid()
    if (change === 'calendar') f.data.rows.set('calendar_state/1', {kind:'calendar_state',id:'1',action:'upsert',
      version:'2',value:{scheduleVersion:'2'}})
    await f.send()
    assert.equal(f.pushes.length,0)
    const [review] = await pending(f.access)
    assert.equal(review.status,'review')
    if (change === 'epoch') assert.equal(repropose(f.data,review),undefined)
  }
})

test('interruption after dispatch only checks receipts and a missing receipt forces review', async () => {
  for (const missing of [true,false]) {
    const f = await setup()
    await f.save()
    Object.assign(f.fail,{lost:true,offline:true,missing})
    await assert.rejects(f.send)
    const [checking] = await pending(f.access)
    assert.equal(checking.status,'checking')
    await assert.rejects(discard(f.access,checking))
    f.fail.offline = false
    await f.send()
    assert.equal((await pending(f.access))[0]?.status,missing ? 'review' : undefined)
    assert.equal(f.pushes.length,1)
  }
})
