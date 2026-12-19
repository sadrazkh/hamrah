import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Api, type Access, type CloudData } from '../src/sync/cloud'
import { command, discardPayment, pendingFinance, postFinance, savePayment, sendPayment } from '../src/sync/cloud-finance'
import { policyCommand, policiesFor, rangeFor, report } from '../src/sync/finance-report'

const id = () => crypto.randomUUID()
const now = new Date('2024-03-19T21:15:00Z')
const workspaceId = id(), deviceId = id()
const access: Access = {workspaceId, actor:{workspaceIds:[workspaceId], userId:id(), deviceId, sessionId:id()}}
function sample() {
  const data: CloudData = {epoch:id(), revision:'8', workspaceId, deviceId, cursor:'cursor', rows:new Map()}
  function row(kind:string, id:string, value:Record<string,unknown>) {
    data.rows.set(kind+'/'+id,{kind, id, action:'upsert', version:'3', value})
  }
  row('ledger_account','cash',{name:'Wallet',kind:'cash',accountClass:'asset'})
  row('balance_policy','policy',{accountId:'cash',openingState:'posted',openingDate:'2024-03-19',
    unknownPolicy:'warn',negativePolicy:'block'})
  for (const [name, accountClass] of [['Food','expense'],['Fees','expense'],['Salary','income']])
    row('ledger_account',name,{name,accountClass,kind:'category'})
  function pair(businessDate:string, debit:string, credit:string, amount:string) {
    const entryId = id()
    row('entry',entryId,{businessDate})
    row('posting',id(),{entryId,accountId:debit,side:'debit',amount})
    row('posting',id(),{entryId,accountId:credit,side:'credit',amount})
  }
  pair('2024-03-19','cash','equity','10')
  pair('2024-03-20','Food','cash','999')
  pair('2024-03-20','cash','Food','999')
  pair('2024-03-20','Food','cash','20')
  pair('2024-03-20','Fees','cash','1')
  pair('2024-03-21','cash','Salary','9007199254740993')
  pair('2024-03-22','Food','cash','1')
  return data
}

test('Nowruz at Tehran midnight and the preceding Persian month', () => {
  assert.deepEqual(rangeFor('year',true,now),{start:'2024-03-20',end:'2024-03-20'})
  assert.deepEqual(rangeFor('previous',true,now),{start:'2024-02-20',end:'2024-03-19'})
  assert.equal(rangeFor('month',false,now).start,'2024-03-01')
})
test('signed corrections, fees and daily closing low stay exact across the period boundary', () => {
  const data = sample(), period = {start:'2024-03-20',end:'2024-03-21'}
  const result = report(data,period)
  assert.equal(result.net,9007199254740972n)
  assert.equal(result.expense,21n)
  assert.equal(result.income,9007199254740993n)
  assert.deepEqual(result.groups.map(([k])=>k),['Salary','Food','Fees'])
  assert.deepEqual(result.movement,[{id:'cash',name:'Wallet',amount:result.net,day:'2024-03-20',low:-11n}])
  data.rows.delete('balance_policy/policy')
  assert.equal(report(data,period).movement[0].low,undefined)
  assert.throws(()=>report(data,{...period,end:'2024-02-30'}))
})
test('policy writes target policy identity and version and cannot replace an opening', () => {
  const policy = policiesFor(sample()).get('cash')!
  const edit = policyCommand(policy,'allow','warn')
  assert.equal(edit.entityId,'policy')
  assert.equal(edit.baseVersion,'3')
  assert.deepEqual(edit.payload,{unknownPolicy:'allow',negativePolicy:'warn'})
  assert.throws(()=>policyCommand(policy,'allow','warn','0','2024-03-20'))
  const unknown = {...policy,known:false}
  assert.equal(policyCommand(unknown,'warn','block','0','2024-03-20').payload.openingAmount,'0')
  assert.throws(()=>policyCommand(unknown,'allow','warn','0'))
  assert.throws(()=>policyCommand(unknown,'allow','warn','0','2024-02-30'))
})
test('one offline payment per workspace, explicit stale review and scoped discard', async () => {
  const data = sample(), draft = command('RecordExpense',{amount:'12'},undefined,now)
  await assert.rejects(savePayment(access,data,{...draft,warnings:[]},'Spend'))
  await savePayment(access,data,draft,'Spend')
  await assert.rejects(savePayment(access,data,draft,'Spend'))
  await assert.rejects(sendPayment(new Api(),access,{...data,revision:'9'},id(),draft.operationId),/finance.stale/)
  await discardPayment(access,id())
  assert.deepEqual((await pendingFinance(access))?.local?.draft,draft)
  await discardPayment(access,draft.operationId)
  assert.equal(await pendingFinance(access),undefined)
})
test('simultaneous sends claim the offline operation once and preserve uncertain receipt metadata', async () => {
  const data = sample(), draft = command('RecordIncome',{amount:'12'},undefined,now)
  const user = {...access, actor:{...access.actor,userId:id()}}
  let attempts = 0
  class Lost extends Api {
    override async call<T>(path:string): Promise<T> {
      if (path === 'sync/push') attempts++
      throw Error('offline')
    }
  }
  await savePayment(user,data,draft,'Receive')
  const send = () => sendPayment(new Lost(),user,data,'guest',draft.operationId)
  await Promise.all([assert.rejects(send()),assert.rejects(send())])
  assert.equal(attempts,1)
  await discardPayment(user,draft.operationId)
  const pending = await pendingFinance(user)
  assert.equal(pending?.operationId,draft.operationId)
  assert.equal(pending?.local,undefined)
})

test('an accepted policy requires the exact next version in both receipt and installed projection', async () => {
  for (const projection of ['4','5']) {
    const data = sample(), user = {...access, actor:{...access.actor,userId:id()}}
    const command = policyCommand(policiesFor(data).get('cash')!, 'warn', 'allow')
    const base = {epoch:data.epoch, schemaVersion:1, workspaceId}
    const row = data.rows.get('balance_policy/policy')!
    class PolicyApi extends Api {
      override async call<T>(path:string): Promise<T> {
        if (path === 'sync/push') return {results:[{epoch:data.epoch,operationId:command.operationId,
          entityId:'policy',status:'accepted',entityVersion:'4',revision:'9'}]} as T
        if (path.startsWith('sync/snapshot?')) return {...base,asOfRevision:'10',finalCursor:'sync',
          records:[{...row,version:projection,value:{...row.value,negativePolicy:'allow'}}]} as T
        if (path.startsWith('sync/changes?')) return {...base,batches:[],nextCursor:'sync',hasMore:false} as T
        if (path === 'sync/ack') return undefined as T
        assert.fail(path)
      }
    }
    const response = await postFinance(new PolicyApi(),user,data,'guest',command)
    assert.equal(response.result,projection === '4' ? 'saved' : 'conflict')
  }
})
