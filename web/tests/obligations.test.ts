import test from 'node:test'
import assert from 'node:assert/strict'
import { obligationDraft, obligationSaved, obligations, obligationWarning } from '../src/sync/obligations'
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
test('Opening locked until settlement reversed and receipt matched to actual posting',()=>{
  assert.throws(()=>obligationDraft({entryId:'first'},row))
  assert.deepEqual(obligationDraft({entryId:'second'},row).payload,{entryId:'second'})
  const result={operationId:'op',entityVersion:'2',status:'accepted',resultIds:[id,'second','line']}
  assert.equal(obligationSaved(data,id,'op','2',result),false)
  data.rows.set('entry/second',{kind:'entry',id:'second',version:'1',action:'upsert',value:{operationId:'op',kind:'repay'}})
  assert.equal(obligationSaved(data,id,'op','2',result),true)
  assert.equal(obligationSaved(data,id,'other','2',result),false)
  assert.equal(obligationSaved(data,id,'op','1',result),false)
})
