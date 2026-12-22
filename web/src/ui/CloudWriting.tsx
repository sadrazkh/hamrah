import { useState, useEffect, useRef } from 'react'
import { openDB } from 'idb'
import { permission } from '../sync/outbox'
import type { Access, Api, CloudData, Guest } from '../sync/cloud'
import { checkGrant, drafts, edit, previewPrivate, privatePage, sendDraft, type Draft } from '../sync/writing'
import type { WritingRecord } from '../writingPageReview'

type Props={api:Api;access:Access;cloud:CloudData;guest:Guest;fresh:()=>Promise<Guest>;offline:boolean
  busy:boolean;expires:number;t:(fa:string,en:string)=>string;run:(action:()=>Promise<void>,network?:boolean)=>Promise<void>}

export function CloudWriting({api,access,cloud,guest,fresh,offline,busy,expires,t,run}:Props){
  const [open,toggle]=useState(false)
  const [rows,show]=useState<readonly WritingRecord[]>([])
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
      const data:readonly WritingRecord[]=offline?await db.get('page',scope)??[]:await privatePage(api,access,cloud.epoch)
      await allowed()
      if(!offline){
        if(await permission(access)) await db.put('page',data,scope)
        else await db.delete('page',scope)
      }
      list(await drafts(key))
      show(data)
    }finally{db.close()}
  }
  function perform(action:()=>Promise<void>){
    void run(async()=>{
      warn(false)
      try{await allowed();await action()}
      catch(e){warn(true);throw e}
    },!offline)
  }
  const lastRefresh=useRef('')
  useEffect(()=>{
    if(!open){lastRefresh.current='';return}
    const request=[offline,cloud.revision,!!expires].join('/')
    const refresh=()=>{
      lastRefresh.current=''
      if(!document.hidden && !busy){lastRefresh.current=request;perform(load)}
    }
    document.addEventListener('visibilitychange',refresh)
    if(lastRefresh.current!==request)refresh()
    return ()=>document.removeEventListener('visibilitychange',refresh)
  },[open,offline,cloud.revision,!!expires,busy])
  return <section className="cloud-stack" data-testid="private-writing">
    <button className="subtle" disabled={busy} onClick={()=>{toggle(!open);select(undefined);show([]);list([])}}>
      {open?t('بستن نوشته‌ها','Close private writing'):t('نوشته‌های خصوصی ابری','Cloud private writing')}</button>
    {open && <>
      <small>{t('متن را سرور می‌خواند. ارسال فقط با تأیید شماست. پیش‌نویس روی این مرورگر می‌ماند.',
        'The server can read synced text. Only confirmed changes are sent. Drafts stay on this browser.')}</small>
      <button disabled={busy} onClick={()=>perform(load)}>{t('تازه‌سازی','Refresh private writing')}</button>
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
        {rows.map(row=>row.state==='active' && <details key={row.id+'/'+row.version}>
          <summary>{row.heads[0].title} · {row.heads[0].day} · {t('نسخه‌ها','Versions')} {row.heads.length}</summary>
          {row.heads.map((head,i)=><section className="cloud-stack" key={i}>
            <strong>{head.title} · {head.day} · {head.tags.join(' · ')}</strong>
            <label>{t('متن','Body')} {i+1}<textarea maxLength={4000} dir="auto" defaultValue={head.body}/></label>
            <button onClick={e=>{
              const body=e.currentTarget.parentElement!.querySelector('textarea')!.value
              perform(async()=>list(await drafts(key,edit(row,i,body))))
            }}>{row.heads.length>1?t('انتخاب برای ادغام و بررسی','Choose for merge review'):t('ذخیرهٔ پیش‌نویس','Save draft')}</button>
          </section>)}
          {row.items.map(item=><p key={item.itemId}>{item.done?'✓':'○'} {item.text}</p>)}
        </details>)}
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
