import { dueScopePreview } from '../dueScopePreview'
import { schedule, type Plan } from '../finance/dues'
import { uuid7 } from '../ids'
import type { CloudData, Outcome } from './cloud'
import type { MoneyCommand } from './cloud-finance'

export function scheduleDues(plan:Plan):MoneyCommand {
  schedule(plan)
  return {operationId:uuid7(),entityId:uuid7(),type:'ScheduleDues',baseVersion:null,
    payload:{kind:plan.type,title:plan.title.trim(),first:plan.first,missing:plan.missing,
      count:String(plan.count),amount:plan.irr,currency:'IRR',
      // Omit the default so Gregorian plans keep the released command.
      ...(plan.calendar==='persian' && plan.type!=='check' && {calendar:'persian'})}}
}
export function openDues(data:CloudData){
  return [...data.rows.values()].flatMap(({id,kind,version,value:v})=>
    kind==='due_slot' && /^[1-9]\d*$/.test(version) && v?.state==='open' && v.currency==='IRR'
      ? [{id,version,planId:String(v.planId),number:Number(v.number),state:'open' as const,
        dueDay:String(v.dueDay),originalDay:typeof v.originalDay==='string'?v.originalDay:undefined,title:String(v.title),day:String(v.dueDay),amount:String(v.amount),
        kind:String(v.kind),index:String(v.number)+'/'+String(v.total)}] : [])
    .sort((a,b)=>a.day.localeCompare(b.day)||a.id.localeCompare(b.id))
}

export function dueAction(data:CloudData,id:string,payment?:{accountId:string;categoryId:string},now=new Date()):MoneyCommand {
  const slot=openDues(data).find(x=>x.id===id)
  if(!slot || (payment && (!payment.accountId || !payment.categoryId))) throw Error('due.invalid')
  return {operationId:uuid7(),entityId:id,baseVersion:slot.version,type:payment?'SettleDue':'CancelDue',
    payload:payment ? {accountId:payment.accountId,categoryId:payment.categoryId,amount:slot.amount,
      currency:'IRR',occurredAt:now.toISOString(),timeZone:'Asia/Tehran'} : {}}
}

type Slot=ReturnType<typeof openDues>[number]

export function futureSlots(rows:Slot[],slot:Slot){
  return rows.filter(x=>x.planId===slot.planId && x.number>=slot.number).sort((a,b)=>a.number-b.number)
}

export function dueRevision(data:CloudData,id:string,action:'future'|'defer',day?:string):MoneyCommand {
  const rows=openDues(data)
  const slot=rows.find(x=>x.id===id)
  if(!slot) throw Error('due.invalid')
  const affected=action==='future'?futureSlots(rows,slot):[slot]
  const preview=dueScopePreview(affected,affected,action==='future'?
    {action:'cancel',scope:{kind:'future',ids:affected.map(x=>x.id)}}:
    {action:'defer',scope:{kind:'selected',id},proposedDay:day},'en')
  if(!preview.canConfirm || affected[0]!==slot) throw Error('due.invalid')
  const base={operationId:uuid7(),entityId:id,baseVersion:slot.version}
  if(action==='defer') return {...base,type:'DeferDue',payload:{dueDay:day!}}
  if(affected.length<2) throw Error('due.invalid')
  return {...base,type:'CancelFutureDues',payload:{scope:'future',
    reviewed:affected.map(x=>x.number+':'+x.version).join(',')}}
}

// Receipt recovery cannot rely on the command body, which is deliberately not retained.
export function dueSaved(action:string,id:string,outcome:Outcome,data:CloudData,expected?:string,reviewed?:string){
  const row=data.rows.get('due_slot/'+id)
  const ids=outcome.resultIds
  if(!ids?.includes(id) || !row?.value) return false
  if(action==='ScheduleDues') return outcome.entityVersion==='1' && row.value.planId===id &&
    ids.length===row.value.total && new Set(ids).size===ids.length &&
    ids.every(key=>data.rows.get('due_slot/'+key)?.value?.planId===id)
  if(row.version!==(expected??'2') || outcome.entityVersion!==row.version) return false
  if(action==='DeferDue') return ids.length===1 && row.value.state==='open' && !row.value.paymentId &&
    typeof row.value.originalDay==='string' && String(row.value.dueDay)>row.value.originalDay
  if(action==='CancelFutureDues'){
    if(!reviewed || new Set(ids).size!==ids.length) return false
    const matched=ids.map(key=>{
      const item=data.rows.get('due_slot/'+key)
      if(!item?.value || item.value.planId!==row.value?.planId || item.value.state!=='cancelled' ||
          item.value.paymentId || !/^[1-9]\d*$/.test(item.version)) return null
      return {number:Number(item.value.number),previous:BigInt(item.version)-1n}
    })
    return matched.every(x=>x!==null) && matched.sort((a,b)=>a.number-b.number)
      .map(x=>x.number+':'+x.previous).join(',')===reviewed
  }
  if(action==='CancelDue') return row.value.state==='cancelled' && !row.value.paymentId
  const payment=row.value.paymentId
  return action==='SettleDue' && row.value.state==='paid' && typeof payment==='string' && payment!==id &&
    ids.includes(payment) && data.rows.get('entry/'+payment)?.value?.kind==='expense'
}
