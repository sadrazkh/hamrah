import { schedule, type Plan } from '../finance/dues'
import { uuid7 } from '../ids'
import type { CloudData, Outcome } from './cloud'
import type { MoneyCommand } from './cloud-finance'

export function scheduleDues(plan:Plan):MoneyCommand {
  schedule(plan)
  return {operationId:uuid7(),entityId:uuid7(),type:'ScheduleDues',baseVersion:null,
    payload:{kind:plan.type,title:plan.title.trim(),first:plan.first,missing:plan.missing,
      count:String(plan.count),amount:plan.irr,currency:'IRR'}}
}
export function openDues(data:CloudData){
  return [...data.rows.values()].flatMap(({id,kind,version,value:v})=>
    kind==='due_slot' && version==='1' && v?.state==='open' && v.currency==='IRR'
      ? [{id,title:String(v.title),day:String(v.dueDay),amount:String(v.amount),
        kind:String(v.kind),index:String(v.number)+'/'+String(v.total)}] : [])
    .sort((a,b)=>a.day.localeCompare(b.day)||a.id.localeCompare(b.id))
}

export function dueAction(data:CloudData,id:string,payment?:{accountId:string;categoryId:string},now=new Date()):MoneyCommand {
  const slot=openDues(data).find(x=>x.id===id)
  if(!slot || (payment && (!payment.accountId || !payment.categoryId))) throw Error('due.invalid')
  return {operationId:uuid7(),entityId:id,baseVersion:'1',type:payment?'SettleDue':'CancelDue',
    payload:payment ? {accountId:payment.accountId,categoryId:payment.categoryId,amount:slot.amount,
      currency:'IRR',occurredAt:now.toISOString(),timeZone:'Asia/Tehran'} : {}}
}

// Receipt recovery cannot rely on the command body, which is deliberately not retained.
export function dueSaved(action:string,id:string,outcome:Outcome,data:CloudData){
  const row=data.rows.get('due_slot/'+id)
  const ids=outcome.resultIds
  if(!ids?.includes(id) || !row?.value) return false
  if(action==='ScheduleDues') return outcome.entityVersion==='1' && row.value.planId===id &&
    ids.length===row.value.total && new Set(ids).size===ids.length &&
    ids.every(key=>data.rows.get('due_slot/'+key)?.value?.planId===id)
  if(outcome.entityVersion!=='2'||row.version!=='2') return false
  if(action==='CancelDue') return row.value.state==='cancelled' && !row.value.paymentId
  const payment=row.value.paymentId
  return action==='SettleDue' && row.value.state==='paid' && typeof payment==='string' && payment!==id &&
    ids.includes(payment) && data.rows.get('entry/'+payment)?.value?.kind==='expense'
}
