import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Api, Problem, cachedReplica, refresh } from '../src/sync/cloud'
import { command, postFinance, pendingFinance, recoverFinance, resolveFinance } from '../src/sync/cloud-finance'
import { grant, enqueue, drain, pending, discard } from '../src/sync/outbox'

const uuid = () => crypto.randomUUID()
const commands = ['SetOccurrenceState']
async function setup() {
  const workspaceId = uuid(), old = uuid(), next = uuid(), source = uuid()
  const actor = { userId:uuid(), sessionId:uuid(), deviceId:uuid(), workspaceIds:[workspaceId],
    expiresAt: new Date(Date.now() + 600000).toISOString() }
  const access = {actor,workspaceId}
  const task = {kind:'task', id:uuid(), action:'upsert', version:'1',value:{title:'Read'}}
  const slot = {kind:'occurrence', id:uuid(), action:'upsert', version:'1',value:{state:'open',taskId:task.id}}
  const draft = command('RecordExpense',{amount:'2500000',accountId:uuid(),categoryId:uuid()})
  const control = {failure:'', pushes:0, acks:0, records:[] as unknown[], receipt:undefined as unknown}
  class Mock extends Api {
    override async call<T>(path:string):Promise<T> {
      const base = {workspaceId, schemaVersion:1, epoch:control.failure ? next : old}
      if (path === 'auth/session') return (control.failure === 'switch' ? {...actor,userId:uuid()} : actor) as T
      if (path.startsWith('sync/snapshot?')) {
        if (!control.failure) return {...base,asOfRevision:'40',records:[task,slot],finalCursor:'old'} as T
        if (!path.includes('pageToken')) return {...base,asOfRevision:'0',records:[task],nextPageToken:'two'} as T
        if (control.failure === 'page') throw Error('interrupted')
        return {...base,asOfRevision:'0',records:[slot,...control.records],finalCursor:'new'} as T
      }
      if (path.startsWith('sync/changes?')) {
        if (!control.failure) return {...base,batches:[],hasMore:false,nextCursor:'old'} as T
        if (path.endsWith('cursor=old')) throw new Problem(409,'sync.epoch_changed')
        if (path.endsWith('cursor=new')) return {...base,batches:[{revision:'1',changes:[{...task,version:'2'}]}],
          hasMore:true,nextCursor:'partial'} as T
        if (control.failure === 'delta') throw Error('interrupted')
        return {...base,batches:[],hasMore:false,nextCursor:'complete'} as T
      }
      if (path === 'sync/ack') { control.acks++; return undefined as T }
      if (path === 'sync/push') { control.pushes++; throw Error('lost') }
      if (path.startsWith('sync/receipts/')) {
        if (!control.failure) throw Error('offline')
        if (!control.receipt) throw new Problem(404,'receipt.missing')
        return control.receipt as T
      }
      assert.fail(path)
    }
  }
  const api = new Mock()
  const data = await refresh(api,access)
  return {api,access,data,control,source,slot,draft,old,next}
}

test('interrupted pages, catch-up and changed session retain the prior generation and unsent task',async()=>{
  const {api,access,data,control,source,slot,next} = await setup()
  await grant(access,source,commands)
  const edit = await enqueue(access,data,source,slot.id)
  for (const reason of ['page','delta','switch']) {
    control.failure = reason
    await assert.rejects(refresh(api,access),/interrupted|session.changed/)
    assert.deepEqual(await cachedReplica(access),data)
    assert.deepEqual(await pending(access),[edit])
    assert.equal(control.acks,1)
  }
  control.failure = 'restore'
  const recovered = await refresh(api,access)
  assert.equal(recovered.epoch,next)
  assert.equal(recovered.cursor,'complete')
  assert.equal(recovered.revision,'1')
  await drain(api,access,source,recovered,commands)
  const [review] = await pending(access)
  assert.equal(review.recovery,'unresolved')
  assert.equal(review.operationId,edit.operationId)
  assert.equal(control.pushes,0)
  await discard(access,review)
})

for (const state of ['confirmed','unresolved','conflict','foreign','stale']) {
  test('old payment stays locked until explicit review: '+state, async()=>{
    const {api,access,data,control,source,draft,old} = await setup()
    await assert.rejects(postFinance(api,access,data,source,draft),/offline/)
    const {operationId,entityId} = draft
    control.failure = 'restore'
    if (state !== 'unresolved') {
      control.receipt = {operationId:state === 'foreign' ? uuid() : operationId,entityId,status:'accepted',
        epoch:old,revision:state === 'stale' ? '40' : '41'}
      control.records.push({kind:'entry',id:entityId,version:'1',action:'upsert',
        value:{kind:'expense',operationId:state === 'conflict' ? uuid() : operationId}})
    }
    const result = await recoverFinance(api,access)
    assert.equal(result.replica.revision,'1')
    const shown = (await pendingFinance(access))!.recovery!
    assert.equal(shown.state,['foreign','stale'].includes(state) ? 'conflict' : state)
    await assert.rejects(postFinance(api,access,result.replica,source,draft))
    await assert.rejects(resolveFinance(api,access,{...shown,operationId:uuid()}))
    control.failure = 'switch'
    await assert.rejects(resolveFinance(api,access,shown),/session.changed/)
    assert.equal((await pendingFinance(access))?.operationId,operationId)
    control.failure = 'restore'
    await resolveFinance(api,access,shown)
    assert.equal(await pendingFinance(access),undefined)
    assert.equal(control.pushes,1)
  })
}
