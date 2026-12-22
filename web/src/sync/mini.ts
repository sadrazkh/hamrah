import { localDay, nextDay, validDay } from '../planning/calendar'
import type { MiniShellState } from '../ui/preview/mini-shell'

type Section=MiniShellState['section']
type Launch={workspaceId:string;accessToken:string;expiresAt:string}
type Page<T>={nodes:T[];pageInfo:{hasNextPage:boolean;endCursor?:string}}
type Snapshot={snapshot:{workspaceId:string}}
type Data={
  today?:Snapshot & {tasks:Page<{occurrenceId:string;title:string;plannedTime?:string;state:string}>}
  finances?:Snapshot & {
    accounts:{id:string;name:string;balanceKnown:boolean;balance:string|null}[]
    netExpense?:string
    entries?:Page<{effectiveEntryId:string;kind:string;amount:string;description?:string}>
  }
}
export const tehranDay=()=>localDay(new Date(),'Asia/Tehran')

export function miniSession(value:Launch,now=Date.now()){
  const until=Math.min(Date.parse(value.expiresAt),now+300000)
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[47][a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value.workspaceId)
    ||typeof value.accessToken!=='string'||!/^\S+$/.test(value.accessToken)||!(until>now)) throw Error('mini.invalid')
  return {until,workspaceId:value.workspaceId,token:value.accessToken}
}

export function miniRequest(ws:string,section:Section,date:string,after?:string){
  if(!validDay(date)) throw Error('mini.day')
  const page=after?{after}:{}
  return section==='today'||section==='calendar'
    ? {operationName:'Today',variables:{ws,day:date,zone:'Asia/Tehran',money:false,...page}}
    : {operationName:'ReviewMoney',variables:{ws,from:date,until:nextDay(date),...page}}
}

export function miniItems(data:Data,workspace:string,section:Section,fa:boolean){
  const t=(persian:string,en:string)=>fa?persian:en
  function amount(raw:string|null|undefined){
    if(typeof raw!=='string'||!/^-?\d+$/.test(raw)) throw Error('mini.amount')
    const irr=BigInt(raw), toman=irr%10n===0n
    return (toman?irr/10n:irr).toLocaleString(fa?'fa-IR':'en')+' '+(toman?t('تومان','tomans'):t('ریال','rials'))
  }
  function cursor(page:Page<unknown>){
    if(!page.pageInfo.hasNextPage) return undefined
    if(!page.pageInfo.endCursor) throw Error('mini.cursor')
    return page.pageInfo.endCursor
  }
  if(section==='today'||section==='calendar'){
    if(data.today?.snapshot.workspaceId!==workspace) throw Error('mini.scope')
    const page=data.today.tasks
    return {after:cursor(page),items:page.nodes.map(task=>({
      id:task.occurrenceId,title:[task.state==='done'?'✓':'',task.plannedTime?.slice(0,5),task.title].filter(Boolean).join(' ')
    }))}
  }
  const report=data.finances
  if(report?.snapshot.workspaceId!==workspace) throw Error('mini.scope')
  if(section==='account') return {after:undefined,items:report.accounts.map(a=>({
    id:a.id,title:a.name+' · '+(a.balanceKnown?amount(a.balance):t('نامشخص','Unknown'))
  }))}
  const page=report.entries
  if(!page) throw Error('mini.entries')
  const labels:Record<string,string>={income:'درآمد',expense:'هزینه',transfer:'انتقال',lend:'قرض داده‌شده',
    borrow:'قرض دریافتی',collect:'دریافت طلب',repay:'بازپرداخت'}
  return {after:cursor(page),items:[{id:'total',title:t('خالص هزینه','Net expenses')+' · '+amount(report.netExpense)},
    ...page.nodes.map(e=>({id:e.effectiveEntryId,title:[fa?labels[e.kind]??e.kind:e.kind,e.description,amount(e.amount)].filter(Boolean).join(' · ')}))]}
}

async function post(path:string,body:unknown,signal:AbortSignal,token?:string){
  const response=await fetch(path,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
    referrerPolicy:'no-referrer',signal,headers:{'Content-Type':'application/json',...(token?{Authorization:'Mini '+token}:{})},
    body:JSON.stringify(body)})
  if(!response.ok) throw Error('mini.unavailable')
  return response.json()
}
export async function exchangeMini(initData:string,signal:AbortSignal){
  if(location.protocol!=='https:'||typeof initData!=='string'||!initData.trim()||initData.length>8192)
    throw Error('mini.launch')
  return miniSession(await post('/v1/telegram/mini/exchange',{initData},signal))
}
export async function readMini(session:ReturnType<typeof miniSession>,section:Section,day:string,fa:boolean,
    signal:AbortSignal,after?:string){
  if(session.until<=Date.now()) throw Error('mini.expired')
  const request=miniRequest(session.workspaceId,section,day,after)
  const {data}=await post('/v1/graphql',request,signal,session.token)
  if(signal.aborted||session.until<=Date.now()) throw Error('mini.expired')
  return miniItems(data,session.workspaceId,section,fa)
}
