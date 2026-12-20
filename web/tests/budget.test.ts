import test from 'node:test'
import assert from 'node:assert/strict'
import { budgetProgress, budgetScope, expenseCategories, saveBudget } from '../src/sync/budget'
import { rial } from '../src/sync/cloud-finance'
import type { CloudData } from '../src/sync/cloud'

test('budget warnings use exact 80/100 boundaries including amounts above safe integers',()=>{
  const n = 9007199254740993n
  assert.equal(budgetProgress(n*4n-1n,n*5n).state,'ok')
  assert.equal(budgetProgress(n*4n,n*5n).state,'near')
  assert.equal(budgetProgress(n,n).state,'reached')
  assert.deepEqual(budgetProgress(n+1n,n),{state:'over',percent:100n,remaining:-1n})
  assert.equal(budgetProgress(-2n,10n).percent,0n)
  assert.throws(()=>budgetProgress(1n,0n))
})
test('caps are opt-in, scoped, editable and removable, invalid writes preserve the old amount',()=>{
  const map = new Map<string,string>()
  const storage = {
    setItem:(k:string,v:string)=>map.set(k,v),removeItem:(k:string)=>map.delete(k)
  } as unknown as Storage
  const a = budgetScope('owner','one')
  saveBudget(storage,a,'food',rial('۱۲۳',true))
  assert.equal(map.get(a+'food'),'1230')
  assert.equal(map.get(budgetScope('owner','two')+'food'),undefined)
  assert.equal(map.get(budgetScope('other','one')+'food'),undefined)
  saveBudget(storage,a,'food','1231')
  for (const bad of ['0','123.2','-1','9223372036854775808'])
    assert.throws(()=>saveBudget(storage,a,'food',bad))
  assert.equal(map.get(a+'food'),'1231')
  saveBudget(storage,a,'food')
  assert.equal(map.size,0)
  assert.throws(()=>saveBudget({setItem:()=>{throw Error('quota')}} as unknown as Storage,a,'food','9'))
})
test('category caps use the backing expense account and retain zero-spend categories',()=>{
  const cloud:CloudData = {epoch:'e',workspaceId:'w',deviceId:'d',revision:'1',cursor:'c',rows:new Map()}
  for (const [id,kind] of [['food','expense'],['salary','income'],['rent','expense']]) {
    const accountId = id+'-account'
    cloud.rows.set('ledger_account/'+accountId,{kind:'ledger_account',id:accountId,
      version:'1',action:'upsert',value:{accountClass:kind}})
    cloud.rows.set('category/'+id,{kind:'category',id,version:'1',action:'upsert',value:{title:id,accountId}})
  }
  assert.deepEqual(expenseCategories(cloud,[['food-account',{kind:'expense',amount:42n,name:'Food'}]]),
    [{id:'food',name:'food',spent:42n},{id:'rent',name:'rent',spent:0n}])
})
