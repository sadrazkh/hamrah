import { uuid7 } from '../ids'
import { proposals, type Proposal } from './assistant'
import type { CloudData, Outcome } from './cloud'
import { ledger, type Entry } from './cloud-finance'
import { calendarVersion } from './cloud-tasks'
import type { PlanCommand } from './planning'

export type Target = {id:string; version:string} & (
  | {kind:'draft'; draft:Proposal}
  | {kind:'task'; title:string; day:string; calendar:string}
  | {kind:'expense'; entry:Entry; wallet:string}
)
export type Edit = {
  target:Target
  type:'DismissDraftItem'|'ReviseDraftItem'|'TrashTask'|'CorrectEntry'|'CancelEntry'
  changes:Record<string,string>
  title:string; before:string; after:string
}

export function changeTargets(data:CloudData, book=ledger(data)):Target[] {
  const targets:Target[]=proposals(data).map(draft=>({kind:'draft',id:draft.id,version:draft.version,draft}))
  const days=new Map<string,string>()
  const wallets=new Map<string,string>()
  for(const {kind,value:v} of data.rows.values()){
    if(kind==='occurrence' && typeof v?.taskId==='string' && typeof v.plannedDate==='string'){
      const day=days.get(v.taskId)
      if(!day || day>v.plannedDate) days.set(v.taskId,v.plannedDate)
    }
    if(kind==='posting' && v?.side==='credit' && typeof v.accountId==='string')
      wallets.set(String(v.entryId),v.accountId)
  }
  let calendar:string|undefined
  try { calendar=calendarVersion(data) } catch { /* Do not offer trash without a trusted version. */ }
  for(const {kind,id,version,value} of data.rows.values()){
    if(kind==='task' && calendar && value?.state==='open' && typeof value.title==='string')
      targets.push({kind:'task',id,version,title:value.title,day:days.get(id)??'',calendar})
  }
  for(const entry of book.entries){
    const wallet=wallets.get(entry.id)
    if(entry.kind==='expense' && wallet && book.wallets.some(w=>w.id===wallet))
      targets.push({kind:'expense',id:entry.root,version:entry.version,entry,wallet})
  }
  return targets
}

export function previewEdits(edits:Edit[]) {
  if(!edits.length || edits.length>2 || new Set(edits.map(e=>e.target.id)).size!==edits.length ||
      ['task','expense'].some(kind=>edits.filter(e=>e.target.kind===kind).length>1)) throw Error('review.selection')
  const id=uuid7()
  const items=edits.map(({target,type,changes})=>({type,targetId:target.id,version:target.version,changes}))
  return {type:'PreviewAssistantChanges',operationId:id,entityId:id,baseVersion:null,payload:{source:'user',items}}
}
type Preview=ReturnType<typeof previewEdits>
function sameSnapshot(a:CloudData,b:CloudData){
  return a.workspaceId===b.workspaceId && a.deviceId===b.deviceId && a.epoch===b.epoch && a.revision===b.revision
}
export function matchesReview(cmd:Preview,o:Outcome,before:CloudData,next:CloudData) {
  return sameSnapshot(before,next) && o.status==='preview' && o.code==='assistant.review' &&
    o.operationId===cmd.operationId && o.entityId===cmd.entityId && o.entityVersion==='1' &&
    o.epoch===before.epoch && Array.isArray(o.resultIds) && o.resultIds.length===cmd.payload.items.length &&
    cmd.payload.items.every((item,i)=>o.resultIds![i]===item.targetId)
}
export function approveEdits(cmd:Preview,selected:string[]) {
  if(!selected.length || selected.length>2 || new Set(selected).size!==selected.length ||
      selected.some(id=>!cmd.payload.items.some(item=>item.targetId===id))) throw Error('review.selection')
  return {type:'ConfirmAssistantChanges',entityId:cmd.entityId,operationId:uuid7(),baseVersion:'1',
    payload:{proposal:cmd.payload,selected}}
}

export function warningRetry(cmd:ReturnType<typeof approveEdits>,o:Outcome,edits:Edit[],before:CloudData,next:CloudData) {
  const w=o.warning
  const target=edits.find(e=>e.target.kind==='expense' && cmd.payload.selected.includes(e.target.id))?.target
  if(!sameSnapshot(before,next) || o.status!=='needsConfirmation' || o.operationId!==cmd.operationId ||
    !w || target?.kind!=='expense' || target.wallet!==w.accountId || w.observedRevision!==next.revision ||
    !['balance.unknown','balance.negative'].includes(w.code) ||
    ![...next.rows.values()].some(r=>r.kind==='balance_policy' && r.value?.accountId===w.accountId &&
      r.version===w.policyVersion)) return
  return {...cmd,operationId:uuid7(),warnings:[w]} satisfies PlanCommand
}
