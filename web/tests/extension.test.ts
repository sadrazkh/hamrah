import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {Api,type Access,type CloudData} from '../src/sync/cloud'
import {series,extendSeries,planRequest} from '../src/sync/planning'

function fixture():CloudData {
  const {series}=JSON.parse(readFileSync(new URL('../../tests/fixtures/cloud/planner.json',import.meta.url),'utf8'))
  const data:CloudData={epoch:'epoch',workspaceId:'space',deviceId:'phone',cursor:'c',revision:'8',rows:new Map()}
  for(const row of series.changes)data.rows.set(row.kind+'/'+row.id,row)
  return data
}

test('series extension uses the reviewed rule version and rejects stale or non-advancing horizons',()=>{
  const cloud=fixture(), [rule]=series(cloud)
  for(const date of ['2026-12-24','2026-12-23','2027-02-29','2201-01-01',''])
    assert.throws(()=>extendSeries(cloud,rule.key,date))
  const cmd=extendSeries(cloud,rule.key,'2026-12-31')
  assert.equal(cmd.type,'ExtendRecurrence')
  assert.equal(cmd.entityId,rule.id)
  assert.equal(cmd.baseVersion,rule.version)
  assert.deepEqual(cmd.payload,{endsOn:'2026-12-31'})
  cloud.rows.get('recurrence/'+rule.id)!.version='2'
  assert.throws(()=>extendSeries(cloud,rule.key,'2026-12-31'))
  cloud.rows.delete('recurrence/'+rule.id)
  assert.deepEqual(series(cloud),[])
})

test('lost extension response recovers the committed horizon by receipt without another push',async()=>{
  const cloud=fixture(), [rule]=series(cloud)
  const cmd=extendSeries(cloud,rule.key,'2026-12-31')
  const access:Access={workspaceId:'space',actor:{userId:'owner',deviceId:'phone',sessionId:'s',workspaceIds:['space']}}
  const store=new Map<string,string>()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k:string,v:string)=>store.set(k,v),getItem:(k:string)=>store.get(k),removeItem:(k:string)=>store.delete(k),
  }})
  let pushes=0,receipts=0
  const api=new class extends Api{
    override async call<T>(path:string):Promise<T>{
      if(path==='sync/push'){ pushes++;throw Error('lost') }
      if(path.startsWith('sync/receipts/')){
        if(++receipts===1)throw Error('offline')
        return {status:'accepted',operationId:cmd.operationId,entityId:rule.id,epoch:'epoch',revision:'9'} as T
      }
      if(path.startsWith('sync/snapshot')){
        const row=cloud.rows.get('recurrence/'+rule.id)!
        row.version='2'
        row.value!.endsOn='2026-12-31'
        return {epoch:'epoch',workspaceId:'space',schemaVersion:1,asOfRevision:'9',finalCursor:'c',
          records:[...cloud.rows.values()]} as T
      }
      if(path.startsWith('sync/changes'))return {schemaVersion:1,workspaceId:'space',epoch:'epoch',batches:[],nextCursor:'c'} as T
      if(path==='sync/ack')return undefined as T
      throw Error(path)
    }
  }()
  await assert.rejects(planRequest(api,access,cloud,'guest',cmd),/offline/)
  await assert.rejects(planRequest(api,access,cloud,'guest',cmd),/pending/)
  const result=await planRequest(api,access,cloud,'guest')
  assert.ok(result.confirmed)
  assert.equal(series(result.replica)[0].end,'2026-12-31')
  assert.equal(pushes,1)
  assert.equal(receipts,2)
  assert.equal(store.size,0)
})
