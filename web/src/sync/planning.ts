import { moved, moveReceipt, type MoveReceipt } from './moves'
import { uuid7 } from '../ids'
import { pushOne, refresh, Problem, type Api, type Access, type CloudData, type Outcome } from './cloud'
import { validDay } from './finance-report'

export type PlanCommand = Parameters<typeof pushOne>[4]
export type Schedule = { title:string; date:string; time:string; reminder:number; frequency:string;
  interval:number; until:string; calendar:string; monthPolicy:string }
export const zone='Asia/Tehran'
export function taskCommand(s:Schedule):PlanCommand {
  const title=s.title.trim()
  const recurring=s.frequency!=='once'
  if (!title || title.length>240 || (s.date && !validDay(s.date)) ||
    (s.time && (!s.date || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time) ||
      !Number.isInteger(s.reminder) || s.reminder < -1 || s.reminder>10080)) ||
    (recurring && (!s.date || !validDay(s.until) || s.until<s.date ||
      !['daily','weekly','monthly','yearly'].includes(s.frequency) ||
      !['persian','gregorian'].includes(s.calendar) || !['clamp','skip'].includes(s.monthPolicy) ||
      !Number.isInteger(s.interval) || s.interval<1 || s.interval>365))) throw Error('schedule.invalid')
  return {operationId:uuid7(),entityId:uuid7(),baseVersion:null,type:recurring?'CreateRecurringTask':'CreateTask',
    payload:{title,...(s.date && {dueDate:s.date}),...(s.time && {dueTime:s.time,timeZone:zone,reminderMinutes:s.reminder}),
      ...(recurring && {frequency:s.frequency,interval:s.interval,calendar:s.calendar,endsOn:s.until,monthPolicy:s.monthPolicy})}}
}

export function series(cloud:CloudData) {
  return [...cloud.rows.values()].flatMap(task=>{
    if(task.kind!=='task'||task.value?.state!=='open'||typeof task.value.ruleId!=='string'||
      typeof task.value.title!=='string') return []
    const rule=cloud.rows.get('recurrence/'+task.value.ruleId)
    if(!rule || typeof rule.value?.endsOn!=='string'||!validDay(rule.value.endsOn)) return []
    const {id,version}=rule, end=rule.value.endsOn
    const key=[cloud.epoch,task.id,task.version,id,version,end].join('/')
    return [{key,id,version,end,title:task.value.title}]
  })
}

export function extendSeries(cloud:CloudData,key:string,until:string):PlanCommand {
  const rule=series(cloud).find(r=>r.key===key)
  if(!rule||!validDay(until)||until<=rule.end) throw Error('series.invalid')
  return {operationId:uuid7(),entityId:rule.id,type:'ExtendRecurrence',
    baseVersion:rule.version,payload:{endsOn:until}}
}

type Intent = {move?:MoveReceipt;epoch:string;revision:string;operationId:string;entityId:string}
export function intentKey(a:Access){
  return 'hamrah-plan-v1:'+JSON.stringify([a.actor.userId,a.workspaceId])
}
export function accepted(o:Outcome,i:Intent,r:CloudData) {
  return o.status==='accepted' && o.operationId===i.operationId && o.entityId===i.entityId &&
    o.epoch===i.epoch && r.epoch===i.epoch && typeof o.revision==='string' &&
    BigInt(o.revision)>BigInt(i.revision) && BigInt(o.revision)<=BigInt(r.revision)
}

// The caller holds the account Web Lock. Keep only opaque IDs and counters if the page closes during a push.
export async function planRequest(api:Api,access:Access,cloud:CloudData,source:string,cmd?:PlanCommand) {
  const key=intentKey(access)
  const pending=localStorage.getItem(key)
  if (cmd && pending) throw Error('plan.pending')
  if (!cmd && !pending) throw Error('plan.missing')
  const intent:Intent=cmd ? {epoch:cloud.epoch,revision:cloud.revision,
    operationId:cmd.operationId,entityId:cmd.entityId,move:moveReceipt(cmd)} : JSON.parse(pending!)
  if (intent.epoch!==cloud.epoch || !/^[a-f0-9-]{36}$/.test(intent.operationId)) throw Error('plan.epoch')
  // The assistant preview saves only a receipt. A lost preview can be requested again without a write marker.
  if (cmd?.type==='PreviewAssistantChanges') {
    const {outcome,replica}=await pushOne(api,access,cloud,source,cmd)
    return {outcome,replica,confirmed:false}
  }
  if (cmd) localStorage.setItem(key,JSON.stringify(intent))
  let outcome:Outcome, replica:CloudData
  if (cmd) {
    try {
      const result=await pushOne(api,access,cloud,source,cmd)
      outcome=result.outcome; replica=result.replica
    } catch (e) {
      // Only a definitive rejection can clear the pending marker without a receipt.
      if (e instanceof Problem && e.status===400) localStorage.removeItem(key)
      throw e
    }
  } else {
    outcome=await api.call<Outcome>('sync/receipts/'+intent.operationId+'?workspaceId='+access.workspaceId)
    replica=await refresh(api,access)
  }
  if (outcome.operationId!==intent.operationId || replica.workspaceId!==access.workspaceId ||
      replica.deviceId!==access.actor.deviceId) throw Error('plan.uncertain')
  const confirmed=accepted(outcome,intent,replica)
  if (confirmed && intent.move && !moved(outcome,replica,intent.move)) throw Error('plan.uncertain')
  if (!confirmed && !['alreadyApplied','needsConfirmation','conflict','rejected','invalid','blocked'].includes(outcome.status))
    throw Error('plan.uncertain')
  if (localStorage.getItem(key)===JSON.stringify(intent)) localStorage.removeItem(key)
  return {outcome,replica,confirmed}
}
