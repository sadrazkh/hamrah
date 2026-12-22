import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Api, type Access } from '../src/sync/cloud'
import { checkGrant, drafts, edit, previewPrivate, sendDraft } from '../src/sync/writing'

const id=crypto.randomUUID(),epoch=crypto.randomUUID(),source=crypto.randomUUID(),workspaceId=crypto.randomUUID()
const access:Access={workspaceId,actor:{userId:crypto.randomUUID(),deviceId:crypto.randomUUID(),sessionId:crypto.randomUUID(),workspaceIds:[workspaceId]}}
const head={day:'2026-03-16',title:'Private journal',body:'Synthetic body',tags:['personal'],hidden:true}
const row={id,version:'3',state:'active' as const,heads:[head,{...head,body:'second'}],items:[],deletedAt:null}
const caps={writingVersion:1,supportedCommands:['create','edit','resolve','check','trash','restore','purge'].map(c=>'writing.'+c),
  guestImport:{kinds:['note','journal']}}

test('expired grants and foreign workspaces cannot authorize private access',()=>{
  assert.throws(()=>checkGrant(access,91,91))
  assert.throws(()=>checkGrant({...access,workspaceId:source},92,91))
  assert.throws(()=>checkGrant({...access,actor:{...access.actor,expiresAt:new Date(90).toISOString()}},92,91))
})

test('stale resolution keeps both offline drafts for explicit review',async()=>{
  const draft=edit(row,1,'Merged text')
  assert.equal(draft.type,'writing.resolve')
  assert.equal(draft.baseVersion,'3')
  const key=workspaceId+'/'+epoch
  await drafts(key,draft)
  await drafts(key,edit(row,0,'Second tab'))
  class Conflict extends Api {
    override async verify(){}
    override async call<T>(path:string,body?:unknown){
      if(path==='capabilities')return caps as T
      assert.equal(path,'sync/push')
      assert.deepEqual(body,{workspaceId,epoch,schemaVersion:1,writingVersion:1,commands:[draft]})
      return {results:[{status:'conflict'}]} as T
    }
  }
  await assert.rejects(sendDraft(new Conflict(),access,epoch,draft))
  assert.equal((await drafts(key)).length,2)
  assert.deepEqual(await drafts(workspaceId+'/new-epoch'),[])
  assert.equal((await drafts(key,undefined,draft.operationId)).length,1)
})

test('private copy preview excludes text and rejects changed source before approval',async()=>{
  const guest={...head,id,trashedAt:null,checklist:[{done:true,text:'local only'}]}
  class Preview extends Api {
    override async verify(){}
    override async call<T>(path:string,body?:unknown){
      if(path==='capabilities')return caps as T
      assert.equal(path,'guest/preview')
      const json=JSON.stringify(body)
      assert.doesNotMatch(json,/Synthetic body|Private journal|local only|personal/)
      assert.match(json,/"includePrivate":true/)
      assert.match(json,/"writingVersion":1/)
      return {items:[{sourceId:id,targetId:id,classification:'new',targetVersion:'0'}]} as T
    }
  }
  const plan=await previewPrivate(new Preview(),access,epoch,source,guest)
  await assert.rejects(plan.submit({...guest,body:'Changed'},source))
})
