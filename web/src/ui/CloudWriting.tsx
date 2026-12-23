import { useState, useEffect, useRef } from 'react'
import { openDB } from 'idb'
import { permission } from '../sync/outbox'
import type { Access, Api, CloudData, Guest } from '../sync/cloud'
import { checkGrant, drafts, edit, previewPrivate, privatePage, sendDraft, type Draft } from '../sync/writing'
import type { WritingRecord } from '../writingPageReview'
import { Changed } from './editing'

type Props={api:Api;access:Access;cloud:CloudData;guest:Guest;fresh:()=>Promise<Guest>;offline:boolean
  disconnected:boolean;busy:boolean;idle:boolean;expires:number;t:(fa:string,en:string)=>string
  run:(action:()=>Promise<void>,network?:boolean,mode?:'sync')=>Promise<boolean>}
type Active=Extract<WritingRecord,{state:'active'}>
/** Unsaved text by version position, with the record it was typed over. Kept in memory only. */
type Typed={base:Active;texts:Record<number,string>}

/** Text that is already in the current record is no longer unsaved. */
function unsaved(all:Record<string,Typed>,rows:readonly WritingRecord[]){
  const left:Record<string,Typed>={}
  for(const [id,{base,texts}] of Object.entries(all)){
    const heads=rows.find(row=>row.id===id)?.heads??[]
    const rest=Object.entries(texts).filter(([,text])=>!heads.some(head=>head.body===text))
    if(rest.length) left[id]={base,texts:Object.fromEntries(rest)}
  }
  return left
}

export function CloudWriting({api,access,cloud,guest,fresh,offline,disconnected,busy,idle,expires,t,run}:Props){
  const [open,toggle]=useState(false)
  const [rows,show]=useState<readonly WritingRecord[]>()
  const [typed,type]=useState<Record<string,Typed>>({})
  const [pending,list]=useState<Draft[]>([])
  const [review,select]=useState<Awaited<ReturnType<typeof previewPrivate>>>()
  const [problem,warn]=useState(false)
  const key=[access.actor.userId,access.workspaceId,cloud.epoch].join('/')
  const scope=key+'/'+access.actor.sessionId
  const allowed=async()=>{
    checkGrant(access,offline?(await permission(access))?.until??0:Infinity)
    // CloudAccount.run verifies the session under its account lock before each online action.
  }
  async function load(){
    await allowed()
    const db=await openDB('hamrah-private-view',1,{upgrade(db){db.createObjectStore('page')}})
    try{
      const saved:readonly WritingRecord[]|undefined=offline?await db.get('page',scope):await privatePage(api,access,cloud.epoch)
      // Going offline without a saved page keeps what is already on screen.
      const data=saved??rows??[]
      await allowed()
      if(!offline){
        if(await permission(access)) await db.put('page',data,scope)
        else await db.delete('page',scope)
      }
      list(await drafts(key))
      show(data)
      type(all=>unsaved(all,data))
    }finally{db.close()}
  }
  function perform(action:()=>Promise<void>,mode?:'sync'){
    return run(async()=>{
      warn(false)
      try{await allowed();await action()}
      catch(e){warn(true);throw e}
    },!offline,mode)
  }
  const lastRefresh=useRef('')
  useEffect(()=>{
    if(!open){lastRefresh.current='';return}
    const request=[offline,disconnected,cloud.revision,!!expires].join('/')
    const refresh=()=>{
      lastRefresh.current=''
      if(document.hidden || !idle || disconnected&&!offline)return
      lastRefresh.current=request
      // This can start by itself while the user is typing here or in another form.
      void perform(load,'sync').then(started=>{if(!started)lastRefresh.current=''})
    }
    document.addEventListener('visibilitychange',refresh)
    if(lastRefresh.current!==request)refresh()
    return ()=>document.removeEventListener('visibilitychange',refresh)
  },[open,offline,disconnected,cloud.revision,!!expires,idle])
  const listed=(rows??[]).flatMap(row=>row.state==='active'?[row]:typed[row.id]?[typed[row.id].base]:[])
  const missing=Object.values(typed).filter(({base})=>!listed.some(row=>row.id===base.id)).map(({base})=>base)
  return <section className="cloud-stack" data-testid="private-writing">
    <button className="subtle" disabled={busy} onClick={()=>{toggle(!open);select(undefined);show(undefined);type({});list([])}}>
      {open?t('بستن نوشته‌ها','Close private writing'):t('نوشته‌های خصوصی ابری','Cloud private writing')}</button>
    {open && <>
      <small>{t('متن را سرور می‌خواند. ارسال فقط با تأیید شماست. پیش‌نویس روی این مرورگر می‌ماند.',
        'The server can read synced text. Only confirmed changes are sent. Drafts stay on this browser.')}</small>
      <button disabled={busy} onClick={()=>perform(load)}>{t('تازه‌سازی','Refresh private writing')}</button>
      {!rows && !problem && <p role="status">{t('در حال بررسی…','Working…')}</p>}
      {problem && <p role="alert">{t('دسترسی یا نسخه را دوباره بررسی کنید.','Check access and refresh before retrying.')}</p>}
      <fieldset className="cloud-stack" disabled={busy}>
        {pending.map(d=><section key={d.operationId}>
          <strong>{d.payload.content.title}</strong><p dir="auto">{d.payload.content.body}</p>
          <small>{t('نسخهٔ پایه','Based on version')} {d.baseVersion}</small>
          <button disabled={offline} onClick={()=>perform(async()=>{
            await sendDraft(api,access,cloud.epoch,d)
            await load()
            list(await drafts(key,undefined,d.operationId))
          })}>{d.type==='writing.resolve'?t('تأیید جایگزینی همهٔ نسخه‌ها','Confirm replacing all versions'):t('تأیید ارسال','Confirm upload')}</button>
          <button onClick={()=>perform(async()=>list(await drafts(key,undefined,d.operationId)))}>{t('حذف پیش‌نویس','Discard draft')}</button>
        </section>)}
        {[...listed,...missing].map(({id})=>{
          const texts=typed[id]?.texts
          const live=rows?.find(row=>row.id===id)
          const now=live?.state==='active'?live:undefined
          // Text stays with the version it was typed over until the user has seen the current one.
          const row=typed[id]?.base??now!
          const changed=row.version!==now?.version
          return <details key={id}>
            <summary>{row.heads[0].title} · {row.heads[0].day} · {t('نسخه‌ها','Versions')} {row.heads.length}</summary>
            {changed && <Changed t={t} accept={now&&(()=>type(all=>{
              // Every typed text keeps a place, even when the current record has fewer versions.
              const kept:Record<number,string>={}
              for(const [i,text] of Object.entries(texts)){
                const at=Math.min(Number(i),now.heads.length-1)
                kept[at]=at in kept?kept[at]+'\n\n'+text:text
              }
              return {...all,[id]:{base:now,texts:kept}}
            }))}>
              {now?now.heads.map((head,i)=><p dir="auto" key={i}>{t('متن فعلی','Current text')} {i+1} · {head.body}</p>):
                <p>{t('این نوشته دیگر فعال نیست.','This entry is no longer active.')}</p>}
            </Changed>}
            {row.heads.map((head,i)=><section className="cloud-stack" key={i}>
              <strong>{head.title} · {head.day} · {head.tags.join(' · ')}</strong>
              <label>{t('متن','Body')} {i+1}<textarea maxLength={4000} dir="auto" value={texts?.[i]??head.body} onChange={e=>{
                const text=e.target.value
                type(({[id]:mine,...others})=>{
                  const {[i]:_,...rest}=mine?.texts??{}
                  const next=text===head.body?rest:{...rest,[i]:text}
                  return Object.keys(next).length?{...others,[id]:{base:row,texts:next}}:others
                })
              }}/></label>
              <button disabled={changed} onClick={()=>perform(async()=>list(await drafts(key,edit(row,i,texts?.[i]??head.body))))}>
                {row.heads.length>1?t('انتخاب برای ادغام و بررسی','Choose for merge review'):t('ذخیرهٔ پیش‌نویس','Save draft')}</button>
            </section>)}
            {row.items.map(item=><p key={item.itemId}>{item.done?'✓':'○'} {item.text}</p>)}
          </details>
        })}
        {!offline && <details>
          <summary>{t('انتقال انتخابی نوشتهٔ مهمان','Copy a selected guest entry')}</summary>
          {(guest.space.writings??[]).filter(r=>!r.trashedAt).map(row=><button key={row.id} onClick={()=>perform(async()=>{
            select(undefined)
            select(await previewPrivate(api,access,cloud.epoch,guest.space.id,row))
          })}>{t('پیش‌نمایش','Preview')} · {row.title}</button>)}
          {review && <section>
            <strong>{review.row.title} · {review.row.day}</strong><p dir="auto">{review.row.body}</p>
            <p>{review.row.tags.join(' · ')}</p>
            {review.row.checklist.map((line,i)=><p key={i}>{line.done?'✓':'○'} {line.text}</p>)}
            <button onClick={()=>perform(async()=>{
              const live=(await fresh()).space
              await review.submit(live.writings?.find(r=>r.id===review.row.id),live.id)
              select(undefined);await load()
            })}>{t('تأیید کپی به فضای ابری','Confirm private cloud copy')}</button>
            <button onClick={()=>select(undefined)}>{t('لغو','Cancel')}</button>
          </section>}
        </details>}
      </fieldset>
    </>}
  </section>
}
