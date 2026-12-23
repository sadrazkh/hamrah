import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Api, refresh, type CloudData } from '../src/sync/cloud'
import { savings, savingDraft, savingProof, savingSaved } from '../src/sync/savings'
import { postFinance, pendingFinance, recoverFinance } from '../src/sync/cloud-finance'

const row=(kind:string,id:string,value:Record<string,unknown>,version='1')=>({kind,id,value,version,action:'upsert' as const})
const records=[
  row('goal','g',{title:'Trip',source:'finance',unit:'IRR',target:'10001',projectId:'project'},'7'),
  row('goal','manual',{title:'Manual',source:'manual',unit:'IRR',target:'10001'}),
  row('project','project',{state:'active'}),
  row('ledger_account','bank',{kind:'bank',name:'Card'}),
  row('entry','income',{kind:'income',businessDate:'2026-03-20'}),
  row('posting','in',{entryId:'income',accountId:'bank',amount:'1000',side:'debit'}),
  row('entry','expense',{kind:'expense',businessDate:'2026-03-20'}),
  row('posting','out',{entryId:'expense',accountId:'bank',amount:'500',side:'credit'}),
  row('saving_allocation','other',{savingId:'other',postingId:'in',amount:'400'}),
]
const bound=row('saving_goal','g',{goalId:'g',target:'10001',accountId:'bank',progress:'0'},'2')
const image=(rows=records):CloudData=>({workspaceId:'ws',deviceId:'dev',epoch:'epoch',revision:'3',cursor:'c',
  rows:new Map(rows.map(r=>[r.kind+'/'+r.id,r]))})

test('only active finance goals can bind and sign allocations within shared capacity',async()=>{
  const data=image()
  assert.equal(savings(data).length,1)
  const bind=savingDraft(data,'g','bank')
  assert.equal(bind.baseVersion,null)
  assert.deepEqual(bind.payload,{accountId:'bank',goalVersion:'7'})
  assert.throws(()=>savingDraft(data,'manual','bank'))
  const cloud=image([...records,bound])
  assert.equal(savingDraft(cloud,'g','in','600').baseVersion,'2')
  assert.throws(()=>savingDraft(cloud,'g','in','601'))
  assert.throws(()=>savingDraft(cloud,'g','in','0'))
  assert.equal(savingDraft(cloud,'g','out','300').payload.amount,'-300')
  cloud.rows.set('entry/reversal',row('entry','reversal',{kind:'reversal',reversesId:'income'}))
  assert.throws(()=>savingDraft(cloud,'g','in','1'))
  cloud.rows.set('project/project',row('project','project',{state:'archived'}))
  assert.throws(()=>savingDraft(cloud,'g','out','1'))
  const receipt={operationId:bind.operationId,status:'accepted',entityVersion:'1',resultIds:['g']}
  const proof=await savingProof(bind)
  assert.equal(await savingSaved(cloud,'g','1',receipt,proof),true)
  assert.equal(await savingSaved(cloud,'g','1',receipt,await savingProof({...bind,payload:{accountId:'other'}})),false)
})

test('lost allocation reply requires durable proof and never repeats a command',async()=>{
  const access={workspaceId:'ws',actor:{deviceId:'dev',sessionId:'session',userId:'owner',workspaceIds:['ws']}}
  const base={workspaceId:'ws',epoch:'epoch',schemaVersion:1}
  const draft=savingDraft(image([...records,bound]),'g','out','200')
  const receipt={operationId:draft.operationId,entityId:'g',entityVersion:'3',epoch:'epoch',revision:'4',
    resultIds:['g','line'],status:'accepted'}
  let pushes=0,online=false
  const changes=[row('saving_goal','g',{...bound.value,progress:'-200'},'3'),
    row('saving_allocation','line',{savingId:'g',postingId:'out',amount:'-200'})]
  class Mock extends Api {
    override async call<T>(path:string):Promise<T>{
      if(path.startsWith('sync/snapshot?'))return {...base,records:[...records,bound],asOfRevision:'3',finalCursor:'c'} as T
      if(path==='sync/push'){ pushes++;throw Error('offline') }
      if(path.startsWith('sync/receipts/')){
        if(!online)throw Error('offline')
        return receipt as T
      }
      if(path.startsWith('sync/changes?'))return {...base,nextCursor:'c',hasMore:false,batches:online?
        [{operationId:draft.operationId,changes,revision:'4'}]:[]} as T
      if(path==='sync/ack')return undefined as T
      assert.fail(path)
    }
  }
  const api=new Mock()
  await assert.rejects(postFinance(api,access,await refresh(api,access),'source',draft))
  assert.equal((await pendingFinance(access))?.operationId,draft.operationId)
  online=true
  const result=await recoverFinance(api,access)
  assert.equal(result.result,'saved')
  assert.equal(pushes,1)
  assert.equal(await pendingFinance(access),undefined)
  assert.throws(()=>savingDraft(result.replica,'g','out','1'))
  assert.equal(await savingSaved(result.replica,'g','3',receipt,
    await savingProof({...draft,payload:{postingId:'out',amount:'-201'}})),false)
})
test('a reversal compensates progress and only the replacement becomes eligible',()=>{
  const changed=image([...records,bound,
    row('saving_allocation','original',{savingId:'g',postingId:'in',amount:'500'}),
    row('entry','undo',{kind:'reversal',reversesId:'income'}),
    row('posting','reverse',{entryId:'undo',accountId:'bank',amount:'1000',side:'credit'}),
    row('saving_allocation','offset',{savingId:'g',postingId:'reverse',amount:'-500'}),
    row('entry','new',{kind:'income',replacesId:'income'}),
    row('posting','replacement',{entryId:'new',accountId:'bank',amount:'9223372036854775808',side:'debit'}),
    row('entry','opening',{kind:'opening'}),
    row('posting','start',{entryId:'opening',accountId:'bank',amount:'100',side:'debit'})])
  assert.equal(savings(changed)[0].progress,'0')
  for(const id of ['in','reverse','start']) assert.throws(()=>savingDraft(changed,'g',id,'1'))
  assert.throws(()=>savingDraft(changed,'g','replacement','9223372036854775808'))
  assert.equal(savingDraft(changed,'g','replacement','1').type,'AllocateSaving')
  changed.rows.delete('saving_allocation/offset')
  assert.equal(savings(changed)[0].consistent,false)
  assert.throws(()=>savingDraft(changed,'g','replacement','1'))
})
