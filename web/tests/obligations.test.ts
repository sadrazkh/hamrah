import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { Api, refresh } from '../src/sync/cloud'
import { postFinance, recoverFinance, pendingFinance } from '../src/sync/cloud-finance'
import test from 'node:test'
import assert from 'node:assert/strict'
import { obligationDraft, obligationProof, obligationSaved, obligations, obligationWarning } from '../src/sync/obligations'
import type { CloudData } from '../src/sync/cloud'

const data={rows:new Map()} as CloudData
const loan={kind:'borrowing',title:'Loan',accountId:'bank',amount:'1000'}
const open=obligationDraft(loan)
const id=open.entityId
data.rows.set('obligation/'+id,{kind:'obligation',id,version:'2',action:'upsert',
  value:{...loan,outstanding:'600',state:'open',currency:'IRR'}})
for(const [entryId,action] of [['first','borrow'],['second','repay']])
  data.rows.set('obligation_allocation/'+entryId,{kind:'obligation_allocation',id:entryId==='second'?'line':entryId,version:'1',action:'upsert',
    value:{obligationId:id,entryId,action,obligationVersion:action==='borrow'?'1':'2'}})
const row=obligations(data)[0]
test('Review only cleared or cash settlement, with separate whole-rial expenses',()=>{
  assert.equal(open.baseVersion,null)
  const fields={accountId:'bank',method:'clearedCheck',amount:'600',fee:'5',feeCategoryId:'a',interest:'4',interestCategoryId:'b'}
  const draft=obligationDraft(fields,row)
  assert.equal(obligationWarning(data,draft,'bank'),true)
  assert.equal(obligationWarning(data,draft,'wrong'),false)
  assert.equal(obligationWarning(data,open,'bank'),false)
  assert.equal(draft.baseVersion,'2')
  assert.equal(draft.payload.method,'clearedCheck')
  assert.equal(draft.payload.amount,'600')
  assert.equal(draft.payload.interest,'4')
  for(const bad of [{amount:'601'},{amount:'1.2'},{method:'pending'},{feeCategoryId:'b'},{interest:''}])
    assert.throws(()=>obligationDraft({...fields,...bad},row))
  assert.throws(()=>obligationDraft(fields,{...row,borrowing:false}))
  assert.throws(()=>obligationDraft({...loan,amount:'9223372036854775808'}))
})
test('Opening locked until settlement reversed',()=>{
  assert.throws(()=>obligationDraft({entryId:'first'},row))
  assert.deepEqual(obligationDraft({entryId:'second'},row).payload,{entryId:'second'})
})

for (const mode of ['mismatch','matching','legacy']) test('Lost response recovery verifies reviewed principal, '+mode, async () => {
  const workspaceId=crypto.randomUUID(), epoch=crypto.randomUUID(), source=crypto.randomUUID()
  const access={workspaceId,actor:{workspaceIds:[workspaceId],userId:crypto.randomUUID(),
    deviceId:crypto.randomUUID(),sessionId:crypto.randomUUID()}}
  const base={workspaceId,epoch,schemaVersion:1}
  const draft=obligationDraft({...loan,title:'private test loan'})
  const {entityId,operationId}=draft
  const receipt={entityId,operationId,entityVersion:'1',revision:'6',epoch,status:'accepted',
    resultIds:[entityId,'principal','entry','allocation']}
  const records=[
    {kind:'obligation',id:entityId,value:{kind:loan.kind,title:draft.payload.title,amount:'1000',currency:'IRR',principalAccountId:'principal'}},
    {kind:'entry',id:'entry',value:{kind:'borrow',operationId}},
    {kind:'obligation_allocation',id:'allocation',value:{obligationId:entityId,obligationVersion:'1',entryId:'entry',
      action:'borrow',amount:mode==='mismatch'?'999':'1000',accountId:'bank',fee:'0',interest:'0',method:'cash'}}
  ].map(r=>({...r,version:'1',action:'upsert'}))
  let pushes=0, online=false, pending=true
  class Mock extends Api {
    override async call<T>(path:string):Promise<T> {
      if(path.startsWith('sync/snapshot?')) return {...base,records:[],asOfRevision:'5',finalCursor:'first'} as T
      if(path==='sync/ack') return undefined as T
      if(path==='sync/push'){ pushes++; throw Error('offline') }
      if(path.startsWith('sync/receipts/')){
        if(!online) throw Error('offline')
        return receipt as T
      }
      if(path.startsWith('sync/changes?')){
        const batches=online&&pending?[{operationId,revision:'6',changes:records}]:[]
        if(online) pending=false
        return {...base,batches,nextCursor:'next',hasMore:false} as T
      }
      assert.fail(path)
    }
  }
  const api=new Mock()
  await assert.rejects(postFinance(api,access,await refresh(api,access),source,draft),/offline/)
  const stored=JSON.stringify(await pendingFinance(access))
  assert.doesNotMatch(stored,/private test loan|"1000"|bank|payload/)
  online=true
  if(mode==='legacy'){
    const db=await openDB('hamrah-ledger-operations')
    const key=access.actor.userId+'/'+workspaceId
    const old=await db.get('writes',key)
    delete old.obligationProof
    await db.put('writes',old,key)
    db.close()
    assert.equal((await recoverFinance(api,access)).result,'review')
    assert.equal((await pendingFinance(access))?.recovery?.state,'conflict')
  } else if(mode==='mismatch'){
    await assert.rejects(recoverFinance(api,access),/finance.pending/)
    assert.equal((await pendingFinance(access))?.operationId,operationId)
  } else {
    assert.equal((await recoverFinance(api,access)).result,'saved')
    assert.equal(await pendingFinance(access),undefined)
  }
  assert.equal(pushes,1)
})

test('Receipt binds the reviewed allocation and charge account despite later changes to the debt',async()=>{
  const snapshot={...data,rows:new Map(data.rows)}
  function add(kind:string,key:string,value:Record<string,unknown>){
    snapshot.rows.set(kind+'/'+key,{kind,id:key,version:'1',action:'upsert',value})
  }
  add('category','fee',{accountId:'expense'})
  const draft=obligationDraft({method:'clearedCheck',amount:'400',accountId:'bank',fee:'10',feeCategoryId:'fee'},row)
  const proof=await obligationProof(snapshot,draft)
  const operationId=draft.operationId
  const receipt={operationId,status:'accepted',entityVersion:'3',resultIds:[id,'allocation','third','charge']}
  const allocation={action:'repay',amount:'400',accountId:'bank',method:'clearedCheck',fee:'10',interest:'0',
    obligationId:id,obligationVersion:'3',entryId:'third'}
  const charge={accountId:'expense',entryId:'third',amount:'10',side:'debit',lineNo:2}
  add('entry','third',{operationId,kind:'repay'})
  add('posting','charge',charge)
  add('obligation_allocation','allocation',allocation)
  const obligation=snapshot.rows.get('obligation/'+id)!
  snapshot.rows.set('obligation/'+id,{...obligation,version:'4'})
  const check=()=>obligationSaved(snapshot,id,operationId,'3',receipt,proof)
  assert.equal(await check(),true)
  assert.equal(await obligationSaved(snapshot,id,operationId,'3',receipt),false)
  assert.equal(await obligationSaved(snapshot,id,'wrong','3',receipt,proof),false)
  assert.equal(await obligationSaved(snapshot,id,operationId,'2',receipt,proof),false)
  for(const changed of [{accountId:'wrong'},{method:'cash'},{fee:'9'},{amount:'401'},{interest:'1'},{action:'collect'}]){
    add('obligation_allocation','allocation',{...allocation,...changed})
    assert.equal(await check(),false)
  }
  add('obligation_allocation','allocation',allocation)
  add('posting','charge',{...charge,accountId:'other'})
  assert.equal(await check(),false)
  const reverse=obligationDraft({entryId:'third'},obligations(snapshot)[0])
  const recovery=await obligationProof(snapshot,reverse)
  add('entry','undo',{operationId:reverse.operationId,kind:'reversal',reversesId:'third'})
  const offset={...allocation,action:'reversal',entryId:'undo',obligationVersion:'5',reversesId:'third'}
  add('obligation_allocation','offset',offset)
  snapshot.rows.set('obligation/'+id,{...obligation,version:'5'})
  const verify=()=>obligationSaved(snapshot,id,reverse.operationId,'5',{operationId:reverse.operationId,
    status:'accepted',entityVersion:'5',resultIds:[id,'undo','offset']},recovery)
  assert.equal(await verify(),true)
  add('entry','undo',{operationId:reverse.operationId,kind:'reversal',reversesId:'second'})
  assert.equal(await verify(),false)
  add('obligation_allocation','offset',{...offset,reversesId:'second'})
  assert.equal(await verify(),false)
})
