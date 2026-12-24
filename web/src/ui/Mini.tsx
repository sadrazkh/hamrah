import { useEffect, useReducer, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Root } from 'react-dom/client'
import { exchangeMini, readMini, tehranDay } from '../sync/mini'
import { validDay } from '../planning/calendar'
import { MiniShell, initialMiniShell, reduceMiniShell } from './preview/mini-shell'
import { exchangeDrafts } from '../sync/miniDrafts'
import { DraftWorkspace } from './MiniDraftWorkspace'
import './mini.css'

type EventName='activated'|'deactivated'|'viewportChanged'|'backButtonClicked'
type Host={
  initData:string
  ready():void
  close():void
  onEvent(event:EventName,handler:()=>void):void
  offEvent(event:EventName,handler:()=>void):void
  BackButton?:{show():void;hide():void}
}
type Session=Awaited<ReturnType<typeof exchangeMini>>
type Page=Awaited<ReturnType<typeof readMini>>

const telegram=()=>(window as Window & {Telegram?:{WebApp?:Host}}).Telegram?.WebApp
const sdk='https://telegram.org/js/telegram-web-app.js'

// The policy of this one page allows this one foreign script. Unreachable or slow, it ends in the safe exit.
function loadHost(){
  return new Promise<void>(resolve=>{
    const script=document.createElement('script')
    script.src=sdk
    script.onload=script.onerror=()=>resolve()
    window.setTimeout(resolve,10000)
    document.head.append(script)
  })
}

export async function openMini(root:Root){
  if(location.pathname==='/mini'&&!telegram()){
    root.render(<main className="mini"><p role="status">در حال اتصال · Connecting</p></main>)
    await loadHost()
  }
  mountMini(root)
}

// The host supplies only opaque launch data and lifecycle signals. Only the server can authorize a workspace.
function mountMini(root:Root){
  const candidate=telegram()
  const host=candidate&&typeof candidate.ready==='function'&&typeof candidate.close==='function'&&
    typeof candidate.onEvent==='function'&&typeof candidate.offEvent==='function'?candidate:undefined
  let controller:AbortController|undefined
  let timeout:number|undefined
  let active=true
  let closed=false
  let generation=0
  const pending=new Map<string,string>()
  function clear(){
    controller?.abort()
    controller=undefined
    window.clearTimeout(timeout)
    generation++
  }
  function stop(message='برای ادامه، همراه را دوباره از تلگرام باز کنید. · Reopen Hamrah from Telegram.'){
    clear()
    flushSync(()=>root.render(<main className="mini"><p role="status">{message}</p>
      <button onClick={close}>بستن · Close</button></main>))
  }
  function close(){
    clear()
    closed=true
    flushSync(()=>root.render(<p role="status">بسته شد · Closed</p>))
    if(host) host.close()
    else window.close()
  }
  async function launch(){
    if(closed||!active||document.hidden) return
    if(!host?.initData||location.pathname!=='/mini') return stop()
    stop('در حال اتصال · Connecting')
    const attempt=generation
    controller=new AbortController()
    try {
      const drafts=new URLSearchParams(host.initData).get('start_param')==='hamrah_drafts'
      const session=await (drafts?exchangeDrafts:exchangeMini)(host.initData,controller.signal)
      if(attempt!==generation) return
      const expire=()=>{if(attempt===generation) stop('نشست منقضی شد · Session expired')}
      timeout=window.setTimeout(expire,Math.max(0,session.until-Date.now()))
      const fail=()=>{
        if(attempt!==generation) return
        if(Date.now()>=session.until) expire()
        else stop()
      }
      if(drafts) {
        const signal=controller.signal
        host.onEvent('backButtonClicked',close)
        host.BackButton?.show()
        signal.addEventListener('abort',()=>{
          host.offEvent('backButtonClicked',close)
          host.BackButton?.hide()
        },{once:true})
        root.render(<DraftWorkspace key={attempt} session={session} signal={signal} close={close} fail={fail} pending={pending}/>)
        return
      }
      root.render(<Workspace key={attempt} session={session} host={host} close={close} fail={fail}/>)
    } catch { if(attempt===generation) stop() }
  }
  function hide(){if(!closed) stop()}
  if(host){
    host.onEvent('deactivated',()=>{active=false;hide()})
    host.onEvent('activated',()=>{active=true;void launch()})
    host.ready()
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden) hide();else if(!controller) void launch()})
  window.addEventListener('offline',hide)
  window.addEventListener('online',()=>{if(!controller) void launch()})
  window.addEventListener('pagehide',hide)
  window.addEventListener('pageshow',event=>{if(event.persisted&&!controller) void launch()})
  void launch()
}

function Workspace({session,host,close,fail}:{session:Session;host:Host;close:()=>void;fail:()=>void}){
  const [fa,language]=useState(true)
  const [state,dispatch]=useReducer(reduceMiniShell,session.workspaceId,initialMiniShell)
  const [date,setDate]=useState(tehranDay)
  const [after,setAfter]=useState<string>()
  const day=state.section==='today'||state.section==='account'?tehranDay():date
  const key=JSON.stringify([state.section,day,after,fa])
  const [page,show]=useState<Page & {key:string}>()
  const t=(persian:string,en:string)=>fa?persian:en
  useEffect(()=>{
    function back(){
      if(state.section==='today') close()
      else {setAfter(undefined);dispatch({type:'back'})}
    }
    function resize(){dispatch({type:'resize',width:window.innerWidth})}
    resize()
    window.addEventListener('resize',resize)
    host.onEvent('viewportChanged',resize)
    host.onEvent('backButtonClicked',back)
    host.BackButton?.show()
    return ()=>{
      window.removeEventListener('resize',resize)
      host.offEvent('viewportChanged',resize)
      host.offEvent('backButtonClicked',back)
      host.BackButton?.hide()
    }
  },[host,state.section,close])
  useEffect(()=>{
    if(!validDay(day)) return
    const controller=new AbortController()
    readMini(session,state.section,day,fa,controller.signal,after).then(result=>{
      if(!controller.signal.aborted) show({...result,key})
    }).catch(()=>{if(!controller.signal.aborted) fail()})
    return ()=>controller.abort()
  },[session,state.section,day,fa,after,key,fail])
  const current=page?.key===key?page:undefined
  return <main className="mini" dir={fa?'rtl':'ltr'} lang={fa?'fa-IR':'en'}>
    <header>
      <strong>{t('همراه','Hamrah')}</strong>
      <button onClick={()=>language(!fa)}>{t('English','فارسی')}</button>
      <button onClick={close}>{t('بستن','Close')}</button>
    </header>
    {state.section!=='today'&&state.section!=='account'&&<label>{t('روز','Day')}
      <input type="date" min="1900-01-01" max="2200-12-31" value={date}
        onChange={event=>{setAfter(undefined);setDate(event.target.value)}}/>
    </label>}
    {state.section!=='account'&&validDay(day)&&<p>{new Date(day+'T12:00:00Z').toLocaleDateString(fa?'fa-IR':'en',
      {timeZone:'Asia/Tehran',dateStyle:'long'})} · {t('تهران','Tehran')}</p>}
    <MiniShell locale={fa?'fa-IR':'en'} state={state} dataSubject={session.workspaceId}
      data={{[state.section]:current?.items}} loading={!current&&validDay(day)}
      onEvent={event=>{if(event.type==='open') setAfter(undefined);dispatch(event)}}/>
    {current?.after&&<button onClick={()=>setAfter(current.after)}>{t('صفحهٔ بعد','Next page')}</button>}
    {after&&<button onClick={()=>setAfter(undefined)}>{t('صفحهٔ اول','First page')}</button>}
  </main>
}
