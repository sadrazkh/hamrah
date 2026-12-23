import { uuid7 } from '../ids'
import { validDay, localDay } from '../planning/calendar'
import { suggestFreeTime } from '../planning/free-time'
import { reviewMove } from '../moveReviewPreview'
import type { CloudData, Outcome } from './cloud'
import { calendarVersion } from './cloud-tasks'
import type { PlanCommand } from './planning'

const zone='Asia/Tehran'

const minute = 60_000
const validVersion = (n:string) => /^[1-9]\d*$/.test(n)
function minutes(clock:string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) return NaN
  return Number(clock.slice(0,2))*60 + Number(clock.slice(-2))
}
function clock(value:number) {
  return new Date(value*minute).toISOString().slice(11,16)
}
function instant(value:unknown) {
  return typeof value==='string' && /(Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN
}

// Resolve the civil day once. Never infer the browser's zone or fold ambiguous wall times.
function midnight(day:string, timeZone:string) {
  if (!validDay(day)) return NaN
  try {
    const utc = Date.parse(day+'T00:00:00Z')
    const fmt = new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
    const wall = (at:number) => Date.parse(fmt.format(at).replace(' ','T')+'Z')
    const start = utc - (wall(utc) - utc)
    return [start-minute,start,start+12*60*minute,start+1440*minute].every(at=>wall(at)-at===utc-start)
      ? start : NaN
  } catch { return NaN }
}

export function createBlock(title:string,day:string,start:string,end:string):PlanCommand {
  const base=midnight(day,zone)
  const from=minutes(start), to=minutes(end)
  if (!title.trim() || title.trim().length>240 || !Number.isFinite(base) || !(from<to)) throw Error('block.invalid')
  return {type:'CreateBlock',entityId:uuid7(),operationId:uuid7(),baseVersion:null,payload:{
    title:title.trim(),timeZone:zone,startAt:new Date(base+from*minute).toISOString(),endAt:new Date(base+to*minute).toISOString()}}
}

function intervals(cloud:CloudData) {
  return [...cloud.rows.values()].flatMap(r=>r.kind==='block' && r.value?.status==='active' ?
    [{id:r.id,version:r.version,value:r.value,start:instant(r.value.startAt),end:instant(r.value.endAt)}] : [])
}

function deadline(cloud:CloudData, occurrenceId:unknown) {
  if (occurrenceId==null) return Infinity
  const slot=cloud.rows.get('occurrence/'+occurrenceId)?.value
  if(slot?.state!=='open'||typeof slot.plannedDate!=='string') return NaN
  const at=midnight(slot.plannedDate,String(slot.timeZone??zone))
  return at+minute*(slot.plannedTime==null ? 1440 : minutes(String(slot.plannedTime)))
}

export function movable(cloud:CloudData) {
  const calendar=calendarVersion(cloud)
  if(!validVersion(calendar)) return []
  return intervals(cloud).flatMap(({id,version,value,start,end})=>{
    if(value.locked!==false || !validVersion(version) || typeof value.title!=='string' ||
      typeof value.timeZone!=='string' || !(end>start) || start%minute || end%minute) return []
    const timeZone=value.timeZone
    let day:string
    try {day=localDay(new Date(start),timeZone)} catch {return []}
    const base=midnight(day,timeZone)
    const limit=deadline(cloud,value.occurrenceId)
    if(!(start>=base && end<base+1440*minute && end<=limit)) return []
    const key=[cloud.workspaceId,cloud.epoch,calendar,id,version].join('/')
    return [{id,key,calendar,version,title:value.title,timeZone,day,base,start,end,limit,
      previous:{start:clock((start-base)/minute),end:clock((end-base)/minute)}}]
  })
}

export function candidates(cloud:CloudData,key:string,from:string,to:string) {
  const block=movable(cloud).find(r=>r.key===key)
  if(!block) return null
  const {base,start,end,limit}=block
  const busy=intervals(cloud).flatMap(b=>{
    if(!(b.start<b.end))return [null]
    if(b.end<=base||b.start>=base+1440*minute)return []
    return [{start:Math.max(0,Math.floor((b.start-base)/minute)),end:Math.min(1440,Math.ceil((b.end-base)/minute))}]
  })
  // Keep the original reservation occupied so a suggestion cannot be the current slot.
  return suggestFreeTime({start:minutes(from),end:minutes(to)},(end-start)/minute,busy)
    ?.filter(r=>base+r.end*minute<=limit)
    .map(r=>({startAt:new Date(base+r.start*minute).toISOString(),endAt:new Date(base+r.end*minute).toISOString(),
      label:clock(r.start)+'–'+clock(r.end)}))??null
}

export function proposeMove(cloud:CloudData,key:string,from:string,to:string,startAt:string):PlanCommand {
  const block=movable(cloud).find(r=>r.key===key)
  const candidate=candidates(cloud,key,from,to)?.find(r=>r.startAt===startAt)
  if(!block || !candidate) throw Error('move.stale')
  return {type:'ProposeMoves',entityId:uuid7(),operationId:uuid7(),baseVersion:null,payload:{
    calendarVersion:block.calendar,moves:[{blockId:block.id,version:block.version,startAt,endAt:candidate.endAt}]}}
}

export function moveCards(cloud:CloudData,locale:'fa-IR'|'en') {
  const rows=[...cloud.rows.values()]
  const blocks=movable(cloud)
  const active=intervals(cloud)
  const moves=rows.filter(r=>r.kind==='proposed_move')
  return rows.flatMap(p=>{
    if(p.kind!=='proposal'||!validVersion(p.version)||!p.value||p.value.confirmedAt!=null) return []
    const group=moves.filter(r=>r.value?.proposalId===p.id)
    // Never partially approve a swap or a multi-block proposal.
    if(group.length!==1) return []
    const move=group[0].value!
    const block=blocks.find(b=>b.id===move.blockId && b.version===move.expectedVersion)
    if(!block || p.value.calendarVersion!==block.calendar) return []
    const start=instant(move.proposedStart), end=instant(move.proposedEnd)
    if(!(start>=block.base && end<block.base+1440*minute && end<=block.limit) ||
      start%minute || end%minute || end-start!==block.end-block.start || start===block.start) return []
    const proposed={start:clock((start-block.base)/minute),end:clock((end-block.base)/minute)}
    const conflicting=active.some(b=>!(b.start<b.end) || (b.id!==block.id && b.start<end && b.end>start))
    const result=reviewMove({moves:[{id:p.id,previous:block.previous,proposed,reminderMinutes:null,conflicting}],
      selectedId:p.id,proposalVersion:p.value.calendarVersion,currentVersion:block.calendar,locale})
    if(!result.canConfirm) return []
    return [{key:[block.key,p.id,p.version,start,end].join('/'),id:p.id,version:p.version,block,impact:result.impact}]
  })
}

export function applyMove(cloud:CloudData,key:string):PlanCommand {
  const card=moveCards(cloud,'en').find(c=>c.key===key)
  if(!card) throw Error('move.stale')
  const {block,id,version}=card
  return {type:'ApplyProposal',entityId:id,baseVersion:version,operationId:uuid7(),payload:{
    calendarVersion:block.calendar,targets:[{kind:'block',id:block.id,version:block.version}]}}
}

export type MoveReceipt={proposalVersion:string;calendarVersion:string;blockId:string;blockVersion:string}
export function moveReceipt(cmd:PlanCommand):MoveReceipt|undefined {
  if(cmd.type!=='ApplyProposal') return
  const {calendarVersion,targets} = cmd.payload as {calendarVersion:string;targets:{id:string;version:string}[]}
  if(!cmd.baseVersion || targets.length!==1) throw Error('move.invalid')
  return {proposalVersion:cmd.baseVersion,calendarVersion,blockId:targets[0].id,blockVersion:targets[0].version}
}
export function moved(o:Outcome,cloud:CloudData,m:MoveReceipt) {
  const proposal=cloud.rows.get('proposal/'+o.entityId)
  const block=cloud.rows.get('block/'+m.blockId)
  const version=String(BigInt(m.proposalVersion)+1n)
  const group=[...cloud.rows.values()].filter(r=>r.kind==='proposed_move' && r.value?.proposalId===o.entityId)
  const move=group.length===1 ? group[0].value : undefined
  if(!block || !move || move.blockId!==m.blockId || move.expectedVersion!==m.blockVersion ||
    !proposal || proposal.value?.calendarVersion!==m.calendarVersion || proposal.version!==version ||
    o.entityVersion!==version || !Number.isFinite(instant(proposal.value?.confirmedAt)) ||
    !o.resultIds?.includes(m.blockId) || BigInt(calendarVersion(cloud))<=BigInt(m.calendarVersion)) return false
  // A later valid edit may already supersede the accepted move in this snapshot.
  const advance=BigInt(block.version)-BigInt(m.blockVersion)
  return advance>1n || (advance===1n && instant(block.value?.startAt)===instant(move.proposedStart) &&
    instant(block.value?.endAt)===instant(move.proposedEnd))
}
