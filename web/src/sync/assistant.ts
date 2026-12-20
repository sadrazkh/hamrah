import { uuid7 } from '../ids'
import type { CloudData, Outcome } from './cloud'
import { type PlanCommand, zone } from './planning'

export function capture(text:string,fa:boolean,now=new Date()):PlanCommand {
  if (!text.trim() || text.length>4000) throw Error('capture.invalid')
  return {type:'CaptureText',entityId:uuid7(),operationId:uuid7(),baseVersion:null,
    payload:{text:text.trim(),locale:fa?'fa-IR':'en',capturedAt:now.toISOString(),timeZone:zone,allowExternalProcessing:false}}
}

export function proposals(cloud:CloudData) {
  return [...cloud.rows.values()].flatMap(({id,kind,version,value})=>{
    if (kind!=='draft_item'||!value||!['ready','incomplete'].includes(String(value.state))||
      !['CreateTask','RecordExpense'].includes(String(value.intent))) return []
    return [{id,version,ready:value.state==='ready',intent:String(value.intent),captureId:String(value.captureId),
      data:value.payload as Record<string,string>,missing:value.missing as string[]}]
  })
}
export type Proposal = ReturnType<typeof proposals>[number]
export function confirmProposal(cloud:CloudData,item:Proposal,task?:Proposal):PlanCommand {
  if (task && (task.id===item.id || task.intent!=='CreateTask' || item.intent!=='RecordExpense' ||
      !item.captureId || task.captureId!==item.captureId)) throw Error('draft.unrelated')
  const selected=task?[item,task]:[item]
  for (const item of selected) {
    const draft=cloud.rows.get('draft_item/'+item.id)
    if (!item.ready||draft?.version!==item.version||draft.value?.state!=='ready'||
        draft.value.intent!==item.intent||draft.value.captureId!==item.captureId) throw Error('draft.changed')
  }
  const targets:{kind:string;id:string;version:string}[]=[]
  function add(kind:string,id:string) {
    const row=cloud.rows.get(kind+'/'+id)
    if (!row?.value) throw Error('draft.target_changed')
    targets.push({kind,id,version:row.version})
    return row.value
  }
  if (item.intent==='CreateTask' || task) {
    const calendar=[...cloud.rows.values()].find(r=>r.kind==='calendar_state')
    if (calendar) add(calendar.kind,calendar.id)
  }
  if (item.intent==='RecordExpense') {
    add('ledger_account',item.data.accountId)
    const category=add('category',item.data.categoryId)
    add('ledger_account',String(category.accountId))
  }
  return {type:'ConfirmDraftItems',entityId:item.captureId,baseVersion:'1',operationId:uuid7(),
    payload:{items:selected.map(i=>({itemId:i.id,version:i.version})),targets}}
}
export function reviewed(item:Proposal,outcome:Outcome,cloud:CloudData,task?:Proposal) {
  const w=outcome.warning
  if (item.intent!=='RecordExpense'||outcome.status!=='needsConfirmation'||!w||
    !['balance.negative','balance.unknown'].includes(w.code)||w.accountId!==item.data.accountId||
    w.observedRevision!==cloud.revision||![...cloud.rows.values()].some(r=>
      r.kind==='balance_policy'&&r.value?.accountId===w.accountId&&r.version===w.policyVersion))
    throw Error('warning.stale')
  return {...confirmProposal(cloud,item,task),warnings:[w]}
}
