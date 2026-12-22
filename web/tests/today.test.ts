import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { type Access, type CloudData } from '../src/sync/cloud'
import { readToday, replicaSummary, todayDay } from '../src/sync/today'

const fixture=JSON.parse(readFileSync(new URL('../../tests/fixtures/today_summary.json',import.meta.url),'utf8'))
const {reads,workspace:workspaceId}=fixture
const {snapshot}=reads.page1.response.data.today
const day='2026-03-21'
const access:Access={workspaceId,actor:{userId:'owner',deviceId:'phone',sessionId:'session',workspaceIds:[workspaceId]}}
const cloud:CloudData={...snapshot,deviceId:'phone',cursor:'unchanged',rows:new Map()}
function add(kind:string,id:string,value:Record<string,unknown>){
  cloud.rows.set(kind+'/'+id,{kind,id,version:'1',action:'upsert',value})
}
for(const item of reads.draft.response.data.draft.items) add('draft_item',item.id,item)
for(const page of [reads.prior,reads.page1,reads.page2]){
  for(const task of page.response.data.today.tasks.nodes) add('occurrence',task.occurrenceId,task)
}
add('journal','private',{text:fixture.unrelatedPrivateData.journal})
add('due_slot','one',{dueDay:day,amount:'130001',state:'open',currency:'IRR'})

test('Tehran midnight and offline state use only committed projections',()=>{
  assert.equal(todayDay(new Date('2026-03-20T20:29:59Z')),fixture.priorDay)
  assert.equal(todayDay(new Date('2026-03-20T20:30:00Z')),day)
  const offline=replicaSummary(cloud,day)
  assert.equal(offline.partial,true)
  assert.equal(offline.todayNetIrr,null)
  assert.equal(offline.periodNetIrr,null)
  assert.equal(offline.due,2)
  assert.equal(offline.overdue,1)
  assert.equal(offline.slots,1)
  assert.equal(offline.incompleteDrafts,1)
  assert.equal(offline.readyDrafts,1)
  assert.doesNotMatch(JSON.stringify(offline),/Draft 51|JOURNAL|SettleDue/)
})

test('registered pages match the shared corrected totals without duplicate slots',async()=>{
  const queue=[reads.page1,reads.page2,reads.money]
  const summary=await readToday(access,cloud,day,async request=>{
    const ref=queue.shift()
    assert.deepEqual(request,{operationName:ref.operationName,variables:ref.variables})
    return ref.response
  })
  assert.equal(queue.length,0)
  assert.deepEqual(summary,fixture.steps.find((step:{ref:string})=>step.ref==='draft').expect)
  assert.equal(cloud.cursor,'unchanged')
})

test('incomplete or inconsistent pages cannot publish misleading totals',async()=>{
  for(const change of [{revision:'18'},{epoch:'old'},{workspaceId:'other'}]){
    const page=structuredClone(reads.page2.response)
    Object.assign(page.data.today.snapshot,change)
    await assert.rejects(readToday(access,cloud,day,async request=>request.variables.after?page:reads.page1.response))
  }
  await assert.rejects(readToday(access,cloud,day,async()=>reads.page1.response))
  await assert.rejects(readToday(access,{...cloud,deviceId:'other'},day,async()=>assert.fail()))
  const pages=[reads.page1.response,reads.page2.response]
  const result=await readToday(access,cloud,day,async()=>{
    if(!pages.length) throw Error('offline')
    return pages.shift()
  })
  assert.equal(result.partial,true)
  assert.equal(result.periodNetIrr,null)
  assert.equal(result.todayNetIrr,'0')
})
