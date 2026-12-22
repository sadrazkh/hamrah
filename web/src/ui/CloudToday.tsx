import { useEffect, useState } from 'react'
import { type Access, type Api, type CloudData } from '../sync/cloud'
import { readToday, replicaSummary, todayDay } from '../sync/today'
import { TodaySummaryPreview, type TodaySummarySnapshot } from './preview/today-summary-preview'

type Props={
  api:Api;access:Access;cloud:CloudData;offline:boolean;expires:number
  t:(fa:string,en:string)=>string
}

export function CloudToday(props:Props){
  const {access,cloud}=props
  const {actor,workspaceId}=access
  if(workspaceId!==cloud.workspaceId||actor.deviceId!==cloud.deviceId||!actor.workspaceIds.includes(workspaceId)) return null
  return <ScopedToday key={JSON.stringify([actor.userId,actor.sessionId,actor.deviceId,workspaceId,cloud.epoch])} {...props}/>
}

function ScopedToday({api,access,cloud,offline,expires,t}:Props){
  const [open,toggle]=useState(false)
  const [tick,clock]=useState(Date.now)
  const [retry,again]=useState(0)
  const [result,set]=useState<{snapshot:TodaySummarySnapshot;revision:string}>()
  const [failed,fail]=useState(false)
  const day=todayDay(new Date(tick))
  const end=Math.min(access.actor.expiresAt?Date.parse(access.actor.expiresAt):Infinity,offline?expires:Infinity)
  const allowed=end>Math.max(tick,Date.now())
  const revision=cloud.revision

  useEffect(()=>{
    if(!open||!allowed) return
    const update=()=>clock(Date.now())
    const now=Date.now()
    const timer=setTimeout(update,Math.max(1,Math.min(end-now,60000-now%60000)))
    document.addEventListener('visibilitychange',update)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',update)}
  },[open,tick,allowed,end])

  useEffect(()=>{
    let active=true
    if(!open||!allowed||offline) return
    fail(false)
    set(undefined)
    async function load(){
      const summary=await readToday(access,cloud,day,request=>{
        if(!active||Date.now()>=end||todayDay()!==day) throw Error('today.expired')
        return api.call('graphql',request)
      })
      if(!active||Date.now()>=end||todayDay()!==day) return
      await api.verify(access)
      if(active&&Date.now()<end&&todayDay()===day) set({snapshot:summary,revision})
    }
    void load().catch(()=>{if(active) fail(true)})
    return ()=>{active=false}
    // Sync also replaces the replica on unchanged pulls. Only a different revision needs new reads.
  },[open,allowed,offline,api,day,revision,retry,end])

  if(!allowed) return null
  const current=result?.snapshot.day===day&&result.revision===revision?result.snapshot:undefined
  const summary=offline&&open ? {...(current??replicaSummary(cloud,day)),offline:true} : current
  return <section className="cloud-stack">
    <button type="button" aria-expanded={open} data-testid="connected-today" onClick={()=>{
      clock(Date.now())
      if(open){ set(undefined);fail(false) }
      toggle(!open)
    }}>{t('خلاصهٔ امروز حساب','Cloud Today')}</button>
    {open&&<>
      <small>{t('تهران · هزینهٔ دوره برای دیروز و امروز است. تغییرات در صف محاسبه نمی‌شوند.',
        'Tehran · The spending period covers yesterday and today. Pending edits are excluded.')}</small>
      {summary ? <TodaySummaryPreview summary={summary} locale={t('fa','en')==='fa'?'fa':'en'} unit="toman" visible/> :
        <p role="status">{failed?t('خلاصه در دسترس نیست. حساب را تازه‌سازی کنید.',
          'Summary unavailable. Refresh the account.'):t('در حال دریافت…','Loading…')}</p>}
      {!offline&&(failed||summary?.partial)&&<button type="button" onClick={()=>again(n=>n+1)}>
        {t('دریافت دوبارهٔ خلاصه','Retry summary')}
      </button>}
    </>}
  </section>
}
