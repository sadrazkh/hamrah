import test from 'node:test'
import assert from 'node:assert/strict'
import { approveEdits, changeTargets, matchesReview, previewEdits, warningRetry, type Edit } from '../src/sync/assistant-changes'
import type { CloudData, Outcome } from '../src/sync/cloud'

function setup(){
  const data:CloudData={epoch:'e',workspaceId:'w',deviceId:'dev',revision:'7',cursor:'c',rows:new Map()}
  function row(kind:string,id:string,value:Record<string,unknown>){
    data.rows.set(kind+'/'+id,{kind,id,version:'3',value,action:'upsert'})
  }
  row('task','one',{title:'Call',state:'open'})
  row('occurrence','day',{taskId:'one',plannedDate:'2028-07-14'})
  row('calendar_state','calendar',{scheduleVersion:'3'})
  row('balance_policy','policy',{accountId:'cash'})
  row('ledger_account','cash',{kind:'bank',name:'Card'})
  for(const id of ['purchase','next','income','reverse']){
    row('entry',id,{rootEntryId:'purchase',chainVersion:'2',kind:id==='income'?'income':'expense',
      businessDate:'2028-01-21',reversesId:id==='reverse'?'purchase':undefined})
    row('posting',id+'-1',{entryId:id,lineNo:1,accountId:'food',amount:'1200',side:'debit'})
    row('posting',id+'-2',{entryId:id,lineNo:2,accountId:'cash',amount:'1200',side:'credit'})
  }
  const targets=changeTargets(data)
  assert.equal(targets.length,2)
  const [task,expense]=targets
  assert.ok(task.kind==='task' && expense.kind==='expense')
  assert.equal(task.day,'2028-07-14')
  assert.equal(expense.entry.date,'2028-01-21')
  assert.equal(expense.entry.id,'next')
  assert.equal(expense.version,'2')
  const labels={title:'Synthetic',before:'a',after:'b'}
  const edits:Edit[]=[{...labels,target:task,type:'TrashTask',changes:{calendarVersion:task.calendar}},
    {...labels,target:expense,type:'CorrectEntry',changes:{effectiveEntryId:expense.entry.id,amount:'2700',currency:'IRR'}}]
  return {data,edits,cmd:previewEdits(edits)}
}

test('connected review binds current expense, calendar, exact proposal order and explicit selection',()=>{
  const {cmd,data,edits}=setup()
  assert.equal(cmd.entityId,cmd.operationId)
  assert.equal(cmd.payload.items[0].changes.calendarVersion,'3')
  assert.equal(cmd.payload.items[1].targetId,'purchase')
  const receipt={operationId:cmd.operationId,status:'preview',code:'assistant.review',entityId:cmd.entityId,
    epoch:data.epoch,entityVersion:'1',resultIds:['one','purchase']}
  assert.ok(matchesReview(cmd,receipt,data,data))
  for(const patch of [{workspaceId:'other'},{deviceId:'other'},{epoch:'old'},{revision:'8'}])
    assert.equal(matchesReview(cmd,receipt,data,{...data,...patch}),false)
  for(const patch of [{status:'accepted'},{resultIds:['purchase','one']},{operationId:'other'},{entityId:'other'}])
    assert.equal(matchesReview(cmd,{...receipt,...patch},data,data),false)
  assert.throws(()=>previewEdits([...edits,edits[0]]))
  assert.throws(()=>previewEdits([edits[0],edits[0]]))
  for(const selected of [[],['foreign'],['one','one']]) assert.throws(()=>approveEdits(cmd,selected))
  const confirm=approveEdits(cmd,['one'])
  assert.deepEqual(confirm.payload.selected,['one'])
  assert.equal(confirm.payload.proposal,cmd.payload)
  assert.notEqual(confirm.operationId,cmd.operationId)
})

test('balance warnings are explicit and bound to the selected wallet, revision and policy',()=>{
  const {cmd,data,edits}=setup()
  const confirm=approveEdits(cmd,['one','purchase'])
  const warning={accountId:'cash',policyVersion:'3',observedRevision:'7',code:'balance.negative'}
  const receipt:Outcome={status:'needsConfirmation',operationId:confirm.operationId,warning}
  const retry=warningRetry(confirm,receipt,edits,data,data)!
  assert.notEqual(retry.operationId,confirm.operationId)
  assert.equal(retry.payload,confirm.payload)
  assert.deepEqual(retry.warnings,[warning])
  for(const patch of [{code:'unknown'},{policyVersion:'4'},{accountId:'other'},{observedRevision:'8'}])
    assert.equal(warningRetry(confirm,{...receipt,warning:{...warning,...patch}},edits,data,data),undefined)
  const taskOnly=approveEdits(cmd,['one'])
  assert.equal(warningRetry(taskOnly,{...receipt,operationId:taskOnly.operationId},edits,data,data),undefined)
  assert.equal(warningRetry(confirm,receipt,edits,data,{...data,revision:'8'}),undefined)
})
