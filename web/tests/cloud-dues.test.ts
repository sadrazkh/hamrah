import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Api, refresh, type Access, type CloudData } from '../src/sync/cloud'
import { pendingFinance, postFinance, recoverFinance } from '../src/sync/cloud-finance'
import { dueAction, dueRevision, dueSaved, openDues, scheduleDues } from '../src/sync/cloud-dues'

const uuid=()=>crypto.randomUUID()
const plan={type:'rent',title:'Home',first:'2028-01-31',count:3,missing:'last',irr:'250'} as const
const command=scheduleDues(plan)
const id=command.entityId
const ids=[id,uuid(),uuid()]
const slots=ids.map((key,i)=>({kind:'due_slot',action:'upsert' as const,id:key,version:'1',
  value:{kind:'rent',planId:id,number:i+1,total:3,title:'Home',currency:'IRR',state:'open',amount:'250',
    dueDay:['2028-01-31','2028-02-29','2028-03-31'][i]}}))
const workspaceId=uuid(),epoch=uuid(),deviceId=uuid()
const replica:CloudData={epoch,workspaceId,deviceId,revision:'4',cursor:'4',
  rows:new Map(slots.map(r=>['due_slot/'+r.id,r]))}
const receipt={operationId:command.operationId,status:'accepted',entityVersion:'1',resultIds:ids}
test('schedule validates and checks the whole plan, cancellation affects one open slot',()=>{
  assert.equal(command.payload.count,'3')
  assert.equal(command.baseVersion,null)
  assert.throws(()=>scheduleDues({...plan,type:'check'}))
  assert.equal(dueSaved(command.type,id,receipt,replica),true)
  assert.equal(dueSaved(command.type,id,{...receipt,resultIds:[id]},replica),false)
  const cancel=dueAction(replica,id)
  assert.deepEqual(cancel.payload,{})
  assert.equal(cancel.baseVersion,'1')
  const rows=new Map(replica.rows)
  rows.set('due_slot/'+id,{...slots[0],version:'2',value:{state:'cancelled'}})
  const next={...replica,rows}
  assert.equal(dueSaved(cancel.type,id,{...receipt,entityVersion:'2',resultIds:[id]},next),true)
  assert.throws(()=>dueAction(next,id))
  assert.equal(openDues(next).length,2)
})

test('lost settlement response needs the receipt plus the linked expense, without replay',async()=>{
  const access:Access={workspaceId,actor:{userId:uuid(),workspaceIds:[workspaceId],deviceId,sessionId:uuid()}}
  const paymentId=uuid()
  const draft=dueAction(replica,id,{accountId:uuid(),categoryId:uuid()},new Date('2027-01-01T04:30:00Z'))
  assert.equal(draft.payload.amount,'250')
  assert.equal(draft.payload.occurredAt,'2027-01-01T04:30:00.000Z')
  const base={workspaceId,epoch,schemaVersion:1}
  let pushes=0,online=false
  class Mock extends Api {
    override async call<T>(path:string){
      if(path.startsWith('sync/snapshot?')) return {...base,records:slots,asOfRevision:'4',finalCursor:'4'} as T
      if(path.startsWith('sync/changes?')) return {...base,nextCursor:online?'5':'4',hasMore:false,
        batches:online && path.endsWith('cursor=4')?[{revision:'5',changes:[
          {...slots[0],version:'2',value:{state:'paid',paymentId}},
          {kind:'entry',id:paymentId,version:'1',action:'upsert',value:{kind:'expense'}}
        ]}]:[]} as T
      if(path==='sync/ack')return undefined as T
      if(path==='sync/push') pushes++
      if(online && path.startsWith('sync/receipts/')) return {...receipt,epoch,revision:'5',entityId:id,
        operationId:draft.operationId,entityVersion:'2',resultIds:[id,paymentId]} as T
      throw Error('offline')
    }
  }
  const api=new Mock()
  await assert.rejects(postFinance(api,access,await refresh(api,access),uuid(),draft))
  assert.equal((await pendingFinance(access))?.kind,'due_slot')
  online=true
  const result=await recoverFinance(api,access)
  assert.equal(result.result,'saved')
  assert.equal(pushes,1)
  assert.equal(dueSaved('SettleDue',id,{...receipt,entityVersion:'2',resultIds:[id]},result.replica),false)
})

test('defer and cancel follow original plan numbers and check each reviewed version',()=>{
  const rows=new Map(replica.rows)
  const data={...replica,rows}
  const defer=dueRevision(data,id,'defer','2028-05-01')
  assert.throws(()=>dueRevision(data,id,'defer','2028-02-30'))
  assert.throws(()=>dueRevision(data,id,'defer','2028-01-31'))
  const moved={...slots[0],version:'2',value:{...slots[0].value,originalDay:plan.first,dueDay:defer.payload.dueDay}}
  rows.set('due_slot/'+id,moved)
  rows.set('due_slot/'+ids[1],{...slots[1],version:'2',value:{...slots[1].value,state:'paid'}})
  assert.ok(dueSaved(defer.type,id,{...receipt,entityVersion:'2',resultIds:[id]},data,'2'))
  assert.equal(dueAction(data,id).baseVersion,'2')
  const future=dueRevision(data,id,'future')
  assert.deepEqual(future.payload,{scope:'future',reviewed:'1:2,3:1'})
  const saved=()=>dueSaved(future.type,id,{...receipt,entityVersion:'3',resultIds:[id,ids[2]]},data,'3',future.payload.reviewed)
  rows.set('due_slot/'+id,{...moved,version:'3',value:{...moved.value,state:'cancelled'}})
  assert.equal(saved(),false)
  rows.set('due_slot/'+ids[2],{...slots[2],version:'2',value:{...slots[2].value,state:'cancelled'}})
  assert.equal(saved(),true)
})

test('superseded deferral recovers without replay or blocking the next review',async()=>{
  const workspaceId=uuid()
  const access:Access={workspaceId,actor:{userId:uuid(),workspaceIds:[workspaceId],deviceId,sessionId:uuid()}}
  const draft=dueRevision(replica,id,'defer','2028-05-01')
  const base={workspaceId,epoch,schemaVersion:1}
  let pushes=0,online=false
  class Mock extends Api {
    override async call<T>(path:string){
      if(path.startsWith('sync/snapshot?')) return {...base,records:slots,asOfRevision:'4',finalCursor:'4'} as T
      if(path.startsWith('sync/changes?')) return {...base,nextCursor:online?'6':'4',hasMore:false,
        batches:online && path.endsWith('cursor=4')?[5,6].map(n=>({revision:String(n),changes:[
          {...slots[0],version:String(n-3),value:{...slots[0].value,originalDay:plan.first,dueDay:'2028-05-0'+(n-4)}}
        ]})):[]} as T
      if(path==='sync/ack')return undefined as T
      if(path==='sync/push') pushes++
      if(online && path.startsWith('sync/receipts/')) return {...receipt,epoch,revision:'5',entityId:id,
        operationId:draft.operationId,entityVersion:'2',resultIds:[id]} as T
      throw Error('offline')
    }
  }
  const api=new Mock()
  await assert.rejects(postFinance(api,access,await refresh(api,access),uuid(),draft))
  assert.equal((await pendingFinance(access))?.kind,'due_slot')
  online=true
  const result=await recoverFinance(api,access)
  assert.equal(result.result,'conflict')
  assert.ok(!await pendingFinance(access))
  assert.equal(pushes,1)
})
