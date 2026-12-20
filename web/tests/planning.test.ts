import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Api, type Access, type CloudData } from '../src/sync/cloud'
import { intentKey, planRequest, taskCommand } from '../src/sync/planning'
import { capture, confirmProposal, proposals, reviewed } from '../src/sync/assistant'

const schedule={title:'Call',date:'2031-02-20',time:'09:00',reminder:10,frequency:'weekly',
  interval:1,until:'2031-02-27',calendar:'persian',monthPolicy:'clamp'}
const access:Access={workspaceId:'space',actor:{userId:'owner',deviceId:'dev',sessionId:'s',workspaceIds:['space']}}
function sample():CloudData {
  return {workspaceId:'space',deviceId:'dev',revision:'8',epoch:'e',rows:new Map(),cursor:'c'}
}
test('task review distinguishes recurring, date-only and unscheduled, omits date-only reminders',()=>{
  const weekly=taskCommand(schedule)
  assert.equal(weekly.type,'CreateRecurringTask')
  assert.deepEqual(weekly.payload,{title:'Call',dueDate:'2031-02-20',dueTime:'09:00',timeZone:'Asia/Tehran',
    reminderMinutes:10,frequency:'weekly',interval:1,endsOn:'2031-02-27',calendar:'persian',monthPolicy:'clamp'})
  const once={...schedule,frequency:'once',time:''}
  assert.deepEqual(taskCommand(once).payload,{title:'Call',dueDate:once.date})
  assert.deepEqual(taskCommand({...once,date:''}).payload,{title:'Call'})
  for(const patch of [{date:''},{until:'2031-02-19'},{time:'25:00'},{reminder:-2},{interval:366}])
    assert.throws(()=>taskCommand({...schedule,...patch}))
})

test('interrupted planning persists only the operation marker and reconciles without replay',async()=>{
  const data=sample()
  const cmd=taskCommand(schedule)
  let pushes=0,receipts=0
  const store=new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k:string,v:string)=>store.set(k,v),getItem:(k:string)=>store.get(k),removeItem:(k:string)=>store.delete(k)
  }})
  class Mock extends Api {
    override async call<T>(path:string):Promise<T>{
      if(path==='sync/push'){ pushes++;throw Error('lost') }
      if(path.startsWith('sync/receipts/')){
        if(++receipts===1)throw Error('offline')
        return {status:'accepted',operationId:cmd.operationId,entityId:cmd.entityId,epoch:'e',revision:'9'} as T
      }
      if(path.startsWith('sync/snapshot'))return {schemaVersion:1,workspaceId:'space',epoch:'e',asOfRevision:'9',
        finalCursor:'c',records:[{kind:'task',id:cmd.entityId,action:'upsert',version:'1',value:{title:schedule.title}}]} as T
      if(path.startsWith('sync/changes'))return {schemaVersion:1,workspaceId:'space',epoch:'e',batches:[],nextCursor:'c'} as T
      if(path==='sync/ack')return undefined as T
      throw Error(path)
    }
  }
  const api=new Mock()
  await assert.rejects(planRequest(api,access,data,'guest',cmd),/offline/)
  assert.equal(store.get(intentKey(access)).includes('Call'),false)
  await assert.rejects(planRequest(api,access,data,'guest',cmd),/pending/)
  const result=await planRequest(api,access,data,'guest')
  assert.ok(result.confirmed)
  assert.equal(store.size,0)
  assert.equal(pushes,1)
  assert.equal(receipts,2)
})

test('capture sends no external consent, one ready item binds targets, warnings require exact account policy',()=>{
  const data=sample()
  const text=capture(' Call Sara ',false,new Date('2031-02-20T01:00:00Z'))
  assert.deepEqual(text.payload,{text:'Call Sara',locale:'en',capturedAt:'2031-02-20T01:00:00.000Z',
    timeZone:'Asia/Tehran',allowExternalProcessing:false})
  function row(kind:string,id:string,value:Record<string,unknown>){
    data.rows.set(kind+'/'+id,{kind,id,version:'1',action:'upsert',value})
  }
  const proposal={captureId:'capture',state:'ready',missing:[]}
  row('draft_item','task',{...proposal,intent:'CreateTask',payload:{title:'Call'}})
  row('draft_item','expense',{...proposal,intent:'RecordExpense',payload:{amount:'1000',accountId:'cash',categoryId:'food'}})
  row('draft_item','ignored',{...proposal,state:'used',intent:'CreateTask'})
  row('calendar_state','calendar',{})
  row('ledger_account','cash',{})
  row('category','food',{accountId:'cost'})
  row('ledger_account','cost',{})
  row('balance_policy','p',{accountId:'cash'})
  const items=proposals(data)
  assert.equal(items.length,2)
  assert.deepEqual(confirmProposal(data,items[0]).payload,{items:[{itemId:'task',version:'1'}],
    targets:[{kind:'calendar_state',id:'calendar',version:'1'}]})
  const warning={code:'balance.unknown',accountId:'cash',policyVersion:'1',observedRevision:'8'}
  const result={operationId:'id',status:'needsConfirmation',warning}
  const reviewedExpense=reviewed(items[1],result,data)
  assert.deepEqual(reviewedExpense.warnings,[warning])
  assert.deepEqual(reviewedExpense.payload,{items:[{itemId:'expense',version:'1'}],targets:[
    {kind:'ledger_account',id:'cash',version:'1'},{kind:'category',id:'food',version:'1'},
    {kind:'ledger_account',id:'cost',version:'1'}]})
  assert.throws(()=>reviewed(items[1],result,{...data,revision:'9'}))
  assert.throws(()=>reviewed(items[1],{...result,warning:{...warning,accountId:'other'}},data))
  assert.throws(()=>confirmProposal(data,{...items[0],ready:false}))
  const pair=confirmProposal(data,items[1],items[0])
  assert.deepEqual(pair.payload,{items:[{itemId:'expense',version:'1'},{itemId:'task',version:'1'}],targets:[
    {kind:'calendar_state',id:'calendar',version:'1'},
    {kind:'ledger_account',id:'cash',version:'1'},{kind:'category',id:'food',version:'1'},
    {kind:'ledger_account',id:'cost',version:'1'}]})
  const acceptedPair=reviewed(items[1],result,data,items[0])
  assert.deepEqual(acceptedPair.payload,pair.payload)
  assert.notEqual(acceptedPair.operationId,pair.operationId)
  assert.deepEqual(acceptedPair.warnings,[warning])
  assert.throws(()=>confirmProposal(data,items[1],items[1]),/unrelated/)
  assert.throws(()=>confirmProposal(data,items[1],{...items[0],captureId:'other'}),/unrelated/)
  assert.throws(()=>confirmProposal(data,items[1],{...items[0],ready:false}),/changed/)
  assert.throws(()=>reviewed(items[1],result,data,{...items[0],version:'2'}),/changed/)
})
