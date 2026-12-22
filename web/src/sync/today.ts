import { localDay, nextDay, validDay } from '../planning/calendar'
import { Problem, type Access, type CloudData } from './cloud'
import { zone } from './planning'
import type { TodaySummarySnapshot } from '../ui/preview/today-summary-preview'

export const todayDay = (now = new Date()) => localDay(now, zone)
type Read = (request: {
  operationName: 'Today' | 'ReviewMoney'
  variables: {ws:string;after:string|null;day?:string;zone?:string;money?:boolean;from?:string;until?:string}
}) => Promise<unknown>
type Snapshot = {workspaceId:string;epoch:string;revision:string;asOf:string}
type Page = {
  snapshot:Snapshot;expenses:string
  tasks:{nodes:{occurrenceId:string;plannedDate:string;state:string}[];pageInfo:{hasNextPage:boolean;endCursor?:string}}
  duePayments:{installmentId:string;dueOn:string;outstanding:string}[]
}

function check(value:unknown):asserts value {
  if(!value) throw Error('today.stale')
}

function irr(raw:unknown) {
  check(typeof raw==='string' && /^-?(0|[1-9]\d*)$/.test(raw))
  return BigInt(raw)
}

// The replica supplies historical occurrences and draft states. Never project draft bodies or private writing.
export function replicaSummary(cloud:CloudData,day:string):TodaySummarySnapshot {
  let due=0,overdue=0,slots=0,readyDrafts=0,incompleteDrafts=0,outstanding=0n
  for(const {kind,value:v,action} of cloud.rows.values()){
    if(!v || action!=='upsert') continue
    if(kind==='occurrence'&&v.state==='open'&&typeof v.plannedDate==='string'){
      if(v.plannedDate===day) due++
      else if(v.plannedDate<day&&validDay(v.plannedDate)) overdue++
    }
    if(kind==='due_slot'&&v.dueDay===day&&v.state==='open'&&v.currency==='IRR'){
      slots++
      outstanding+=irr(v.amount)
    }
    if(kind==='draft_item'){
      if(v.state==='ready') readyDrafts++
      if(v.state==='incomplete') incompleteDrafts++
    }
  }
  return {day,due,overdue,slots,readyDrafts,incompleteDrafts,outstandingIrr:String(outstanding),
    todayNetIrr:null,periodNetIrr:null,partial:true,offline:true}
}

export async function readToday(access:Access,cloud:CloudData,day:string,read:Read):Promise<TodaySummarySnapshot>{
  const ws=access.workspaceId
  check(validDay(day)&&ws===cloud.workspaceId&&access.actor.workspaceIds.includes(ws)&&access.actor.deviceId===cloud.deviceId)
  function verify(s:Snapshot) {
    check(s.workspaceId===ws&&s.epoch===cloud.epoch&&s.revision===cloud.revision&&todayDay(new Date(s.asOf))===day)
  }
  const occurrences=new Map<string,string>()
  const seen=new Set<string>()
  let after:string|null=null
  let money:string|undefined
  let totals:Pick<TodaySummarySnapshot,'todayNetIrr'|'slots'|'outstandingIrr'>
  do {
    const response=await read({operationName:'Today',variables:{ws,day,zone,money:true,after}}) as {data:{today:Page}}
    const page:Page=response.data.today
    verify(page.snapshot)
    const {nodes,pageInfo}=page.tasks
    check(Array.isArray(nodes)&&typeof pageInfo.hasNextPage==='boolean'&&Array.isArray(page.duePayments))
    const previousCount=occurrences.size
    for(const task of nodes){
      check(task.occurrenceId&&task.plannedDate===day&&['open','done'].includes(task.state))
      check(!occurrences.has(task.occurrenceId)||occurrences.get(task.occurrenceId)===task.state)
      occurrences.set(task.occurrenceId,task.state)
    }
    // The full due list and net expense repeat on each page. Verify and replace instead of adding.
    let outstanding=0n
    const slots=new Set<string>()
    for(const slot of page.duePayments){
      check(slot.dueOn===day&&slot.installmentId&&!slots.has(slot.installmentId))
      slots.add(slot.installmentId)
      outstanding+=irr(slot.outstanding)
    }
    const fingerprint=JSON.stringify([page.expenses,page.duePayments.map(s=>[s.installmentId,s.outstanding])])
    check(!money||money===fingerprint)
    money=fingerprint
    totals={todayNetIrr:String(irr(page.expenses)),slots:slots.size,outstandingIrr:String(outstanding)}
    if(!pageInfo.hasNextPage) break
    const cursor=pageInfo.endCursor
    check(typeof cursor==='string'&&cursor&&!seen.has(cursor)&&occurrences.size>previousCount)
    seen.add(cursor)
    after=cursor
  } while(after)
  const due=[...occurrences.values()].filter(state=>state==='open').length
  const result={...replicaSummary(cloud,day),...totals,due,offline:false}
  const prior=new Date(day+'T12:00:00Z')
  prior.setUTCDate(prior.getUTCDate()-1)
  let response:unknown
  try {
    response=await read({operationName:'ReviewMoney',variables:{ws,from:prior.toISOString().slice(0,10),until:nextDay(day),after:null}})
  } catch(error) {
    if(error instanceof Problem&&error.status<500) throw error
    return result
  }
  const report=(response as {data:{finances:{snapshot:Snapshot;netExpense:string}}}).data.finances
  verify(report.snapshot)
  return {...result,periodNetIrr:String(irr(report.netExpense)),partial:false}
}
