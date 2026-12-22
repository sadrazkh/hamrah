import { openDB, type DBSchema } from 'idb'
import { uuid7 } from '../ids'
import { startWritingPageReview, type Head, type WritingRecord } from '../writingPageReview'
import type { Writing } from '../storage/writing'
import { Problem, type Access, type Api, type Outcome } from './cloud'
import { digest, type Plan, type Status } from './guest-transfer'

export type Draft = {
  operationId:string; entityId:string; baseVersion:string
  type:'writing.edit'|'writing.resolve'; payload:{content:Head}
}
interface PrivateStore extends DBSchema { drafts:{key:string;value:Draft[]} }
const open = () => openDB<PrivateStore>('hamrah-private-writing',1,{upgrade(db){ db.createObjectStore('drafts') }})
let database:ReturnType<typeof open>|undefined
// Distinct local revisions remain independently recoverable, including between tabs.
export async function drafts(key:string, add?:Draft, remove?:string){
  const tx=(await (database??=open())).transaction('drafts','readwrite')
  const rows=(await tx.store.get(key)??[]).filter(row=>row.operationId!==remove)
  if(add) rows.push(add)
  if(add || remove) await tx.store.put(rows,key)
  await tx.done
  return rows
}

function check(ok:unknown):asserts ok { if(!ok) throw Error('writing.review') }
export function checkGrant(access:Access,until:number,now=Date.now()){
  check(access.actor.workspaceIds.includes(access.workspaceId) && until>now &&
    (!access.actor.expiresAt || Date.parse(access.actor.expiresAt)>now))
}
async function authorize(api:Api,access:Access,epoch:string){
  checkGrant(access,Infinity)
  await api.verify(access)
  const caps=await api.call<{guestImport?:{kinds:string[]}}>('capabilities')
  check(startWritingPageReview(caps,epoch).status==='pending')
  return caps
}
export async function privatePage(api:Api,access:Access,epoch:string){
  for(let retry=0;retry<2;retry++){
    let stage=startWritingPageReview(await authorize(api,access,epoch),epoch)
    while(stage.status==='pending'){
      const path='sync/writing?workspaceId='+access.workspaceId+'&epoch='+epoch+'&writingVersion=1'+
        (stage.after?'&after='+stage.after+'&revision='+stage.revision:'')
      try{ stage=stage.receive({status:200,body:await api.call(path)}) }
      catch(e){ if(e instanceof Problem && e.status===409) break; throw e }
    }
    if(stage.status==='ready'){
      await api.verify(access)
      return stage.items
    }
  }
  throw Error('writing.review')
}

export function edit(row:WritingRecord,index:number,body:string):Draft{
  check(row.state==='active' && row.heads[index] && body.length<=4000)
  return {operationId:uuid7(),entityId:row.id,baseVersion:row.version,
    type:row.heads.length>1?'writing.resolve':'writing.edit',payload:{content:{...row.heads[index],body}}}
}

export async function sendDraft(api:Api,access:Access,epoch:string,draft:Draft){
  await authorize(api,access,epoch)
  const {results}=await api.call<{results:Outcome[]}>('sync/push',{
    schemaVersion:1,writingVersion:1,workspaceId:access.workspaceId,epoch,commands:[draft]})
  const result=results[0]
  check(results.length===1 && result.status==='accepted' && result.epoch===epoch &&
    result.operationId===draft.operationId && result.entityId===draft.entityId)
}

export async function previewPrivate(api:Api,access:Access,epoch:string,sourceSpaceId:string,row:Writing){
  const caps=await authorize(api,access,epoch)
  check(row.trashedAt===null && ['note','journal'].every(k=>caps.guestImport?.kinds.includes(k)))
  const {title,body,tags,day,hidden,id}=row
  const payload={content:{title,body,tags,day,hidden},items:row.checklist.map(({text,done})=>({itemId:uuid7(),text,done}))}
  const create={type:'writing.create',baseVersion:null,payload}
  const source={sourceSpaceId,includePrivate:true,items:[{sourceId:id,kind:day?'journal':'note',version:'1',digest:await digest(create)}]}
  const sourceDigest=await digest(source)
  const plan=await api.call<Plan>('guest/preview',{...source,sourceDigest,workspaceId:access.workspaceId,epoch,writingVersion:1})
  const target=plan.items[0]
  check(plan.items.length===1 && target.classification==='new' && target.sourceId===id && target.targetId===id && target.targetVersion==='0')
  const {importId,reviewDigest}=plan
  const command={...create,operationId:uuid7(),entityId:id}
  return {row,async submit(fresh:Writing|undefined,space:string){
    check(space===sourceSpaceId && JSON.stringify(fresh)===JSON.stringify(row))
    await authorize(api,access,epoch)
    let status=await api.call<Status>('guest/'+importId)
    check(status.importId===importId)
    if(status.state==='completed') return
    check(Date.parse(plan.expiresAt)>Date.now())
    if(status.state==='preview') status=await api.call<Status>('guest/approve',{importId,reviewDigest,sourceDigest,
      mode:plan.revision==='0'?'transfer':'merge',decisions:[{sourceId:id,targetId:id,action:'create'}]})
    check(status.importId===importId && status.state==='approved' && status.nextPart==='0')
    const result=await api.call<Status>('guest/chunks',{importId,reviewDigest,part:'0',final:true,items:[{sourceId:id,command}]})
    check(result.importId===importId && result.state==='completed')
  }}
}
