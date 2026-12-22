import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Api, refresh, type Access } from '../src/sync/cloud'
import { planRequest } from '../src/sync/planning'
import { discard, drain, enqueue, grant, pending, repropose } from '../src/sync/outbox'
import { counter, linkFor, linkCommand, progressCommand } from '../src/sync/projects'

async function setup(){
  const id=()=>crypto.randomUUID()
  const workspaceId=id(),epoch=id(),task=id(),project=id(),goal=id(),source=id()
  const access:Access={workspaceId,actor:{userId:id(),sessionId:id(),deviceId:id(),workspaceIds:[workspaceId],
    expiresAt:new Date(Date.now()+900000).toISOString()}}
  const commands=['SetTaskProject']
  const base={workspaceId,epoch,schemaVersion:1}
  const taskRow={kind:'task',action:'upsert',id:task,version:'4',value:{title:'Read',state:'open'}}
  const projectRow={kind:'project',action:'upsert',id:project,version:'2',value:{title:'Books',state:'active'}}
  const goalRow={kind:'goal',action:'upsert',id:goal,version:'7',value:{projectId:project,source:'manual',manualTotal:'10'}}
  const sent:ReturnType<typeof linkCommand>[]=[]
  let receiptOffline=true
  class Fake extends Api {
    override async call<T>(path:string,body?:unknown):Promise<T>{
      if(path.startsWith('sync/snapshot?')) return {...base,asOfRevision:'10',finalCursor:'c',
        records:[taskRow,projectRow,goalRow]} as T
      if(path.startsWith('sync/changes?')) return {...base,nextCursor:'c',hasMore:false,batches:sent.length?
        [{revision:'11',changes:[{...taskRow,version:'5',value:{...taskRow.value,projectId:project}}]}]:[]} as T
      if(path==='sync/ack')return undefined as T
      if(path==='sync/push'){
        sent.push((body as {commands:typeof sent}).commands[0])
        throw TypeError('lost')
      }
      if(path.startsWith('sync/receipts/')){
        if(receiptOffline){receiptOffline=false;throw TypeError('offline')}
        return {operationId:sent[0].operationId,status:'accepted',entityId:task,entityVersion:'5',revision:'11',epoch} as T
      }
      assert.fail(path)
    }
  }
  const api=new Fake()
  const cloud=await refresh(api,access)
  await grant(access,source,commands)
  const edit=linkFor(cloud,task,project)!
  const save=()=>enqueue(access,cloud,source,edit)
  const send=()=>drain(api,access,source,cloud,commands)
  return {task,project,goal,cloud,access,sent,save,send}
}

test('link targets the parent task once, checking a lost receipt never resends',async()=>{
  const {task,project,access,sent,save,send}=await setup()
  const queued=await save()
  await assert.rejects(save)
  await assert.rejects(send,/offline/)
  assert.equal((await pending(access))[0].status,'checking')
  const result=await send()
  assert.equal(sent.length,1)
  assert.equal(sent[0].operationId,queued.operationId)
  assert.deepEqual(sent[0].payload,{projectId:project,projectVersion:'2'})
  assert.equal(sent[0].entityId,task)
  assert.equal(sent[0].baseVersion,'4')
  assert.deepEqual(await pending(access),[])
  assert.equal(linkFor(result,task,project),undefined)
  assert.deepEqual(linkCommand(linkFor(result,task,project,true)!).payload,{unlink:true})
})

for(const reason of ['archive','version','task','missing']) test('offline membership preserves the pending task on '+reason,async()=>{
  const {cloud,task,project,access,sent,save,send}=await setup()
  const initial=await save()
  const target=cloud.rows.get('project/'+project)!
  if(reason==='archive') target.value!.state='archived'
  if(reason==='version') target.version='3'
  if(reason==='task') cloud.rows.get('task/'+task)!.version='5'
  if(reason==='missing')cloud.rows.delete('project/'+project)
  await send()
  const [held]=await pending(access)
  assert.equal(held.operationId,initial.operationId)
  assert.equal(held.status,'review')
  assert.equal(repropose(cloud,held),undefined)
  assert.equal(sent.length,0)
  await discard(access,held)
  assert.equal(cloud.rows.get('task/'+task)?.value?.title,'Read')
})

test('positive exact manual progress binds reviewed version and civil day, never accepts finance or archive',async()=>{
  const {cloud,project,goal}=await setup()
  const create=()=>progressCommand(cloud,goal,'7','۱۲','2028-02-29')
  assert.deepEqual(create()?.payload,{delta:'12',milestoneDay:'2028-02-29'})
  assert.equal(progressCommand(cloud,goal,'7','1','2029-02-29'),undefined)
  assert.equal(counter('9223372036854775808'),undefined)
  assert.equal(progressCommand(cloud,goal,'7','9223372036854775807','2028-02-29'),undefined)
  const row=cloud.rows.get('goal/'+goal)!
  row.version='8'
  assert.equal(create(),undefined)
  row.version='7'
  row.value!.source='finance'
  assert.equal(create(),undefined)
  row.value!.source='manual'
  cloud.rows.get('project/'+project)!.value!.state='archived'
  assert.equal(create(),undefined)
})

test('a lost progress receipt reconciles the original operation and leaves one dated milestone',async()=>{
  const {cloud,goal,access}=await setup()
  const cmd=progressCommand(cloud,goal,'7','12','2028-02-29')!
  const storage=new Map<string,string>()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k:string,v:string)=>storage.set(k,v),getItem:(k:string)=>storage.get(k),removeItem:(k:string)=>storage.delete(k)
  }})
  let pushes=0,receipts=0
  class Fake extends Api {
    override async call<T>(path:string):Promise<T>{
      if(path==='sync/push'){ pushes++;throw TypeError('lost') }
      if(path.startsWith('sync/receipts/'+cmd.operationId+'?')){
        if(++receipts===1) throw TypeError('offline')
        return {operationId:cmd.operationId,status:'accepted',entityId:goal,entityVersion:'8',
          revision:'11',epoch:cloud.epoch} as T
      }
      if(path.startsWith('sync/changes?')){
        const old=cloud.rows.get('goal/'+goal)!
        return {schemaVersion:1,workspaceId:cloud.workspaceId,epoch:cloud.epoch,nextCursor:'new',hasMore:false,
          batches:[{revision:'11',changes:[
            {...old,version:'8',value:{...old.value,manualTotal:'22'}},
            {kind:'goal_progress',id:'history',version:'1',action:'upsert',
              value:{goalId:goal,goalVersion:'8',milestoneDay:'2028-02-29',delta:'12'}}
          ]}]} as T
      }
      if(path==='sync/ack')return undefined as T
      assert.fail(path)
    }
  }
  const api=new Fake()
  await assert.rejects(planRequest(api,access,cloud,'guest',cmd),/offline/)
  await assert.rejects(planRequest(api,access,cloud,'guest',cmd),/pending/)
  const result=await planRequest(api,access,cloud,'guest')
  assert.equal(result.confirmed,true)
  assert.equal(pushes,1)
  assert.equal(result.replica.rows.get('goal/'+goal)?.value?.manualTotal,'22')
  assert.equal(result.replica.rows.get('goal_progress/history')?.value?.milestoneDay,'2028-02-29')
  assert.equal(progressCommand(result.replica,goal,'7','12','2028-02-29'),undefined)
})
