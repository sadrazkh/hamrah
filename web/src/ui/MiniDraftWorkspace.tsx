import { useEffect, useRef, useState } from 'react'
import { draftRequest, type exchangeDrafts, type Card, type Current } from '../sync/miniDrafts'

type Props={
  session:Awaited<ReturnType<typeof exchangeDrafts>>
  signal:AbortSignal
  close:()=>void
  fail:()=>void
  pending:Map<string,string>
}
type Review={card:string;operationId:string;warning?:string}
type Translate=(fa:string,en:string)=>string

export function DraftWorkspace({session,signal,close,fail,pending}:Props){
  const [fa,language]=useState(true)
  const t:Translate=(a,b)=>fa?a:b
  const [data,show]=useState<Current>()
  const [text,change]=useState('')
  const [review,select]=useState<Review>()
  const [busy,working]=useState(false)
  const [notice,notify]=useState('')
  const lock=useRef(false)
  const ws=session.workspaceId
  async function load(recover=false){
    const current=await draftRequest(session,'current',{},signal)
    if(signal.aborted)return
    if(recover){
      const expected=pending.get(ws)
      const ids=current.operations.map(row=>row.operationId===expected?row.operationId:row.acknowledgeOperationId||row.operationId)
      if(expected&&!ids.includes(expected)) throw Error('mini.missing')
      for(const operationId of ids){
        try {
          const result=await draftRequest(session,'receipt',{operationId},signal)
          if(signal.aborted)return
          if(expected===operationId) pending.delete(ws)
          if(result.status==='accepted'&&(!expected||expected===operationId)) notify('accepted')
          else if(expected===operationId) notify('changed')
        } catch(e) {
          // A prepared review may have no receipt. A submitted operation must be resolved.
          if(!(e instanceof Error && e.message==='mini.missing' && expected!==operationId)) throw e
        }
      }
    }
    if(!signal.aborted) show(current)
  }
  useEffect(()=>{
    void load(true).catch(()=>{if(!signal.aborted)fail()})
  },[session,signal])
  useEffect(()=>{
    if(!data?.items.length)return
    const expires=Math.min(...data.items.map(item=>Date.parse(item.expires)))
    const id=window.setTimeout(fail,Math.max(0,expires-Date.now()))
    return ()=>window.clearTimeout(id)
  },[data,fail])
  async function run(action:()=>Promise<void>){
    if(signal.aborted||lock.current)return
    if(data?.items.some(item=>Date.parse(item.expires)<=Date.now()))return fail()
    lock.current=true
    working(true)
    notify('')
    try {await action()}
    catch(e){
      if(signal.aborted)return
      select(undefined)
      if(!pending.has(ws)&&e instanceof Error&&['mini.changed','mini.invalid'].includes(e.message)){
        notify('changed')
        show(undefined)
        try {await load()} catch {if(!signal.aborted)fail()}
      }else fail()
    }finally{lock.current=false;working(false)}
  }
  async function confirm(r:Review){
    pending.set(ws,r.operationId)
    const result=await draftRequest(session,'confirm',{operationId:r.operationId,confirm:true,acknowledge:!!r.warning},signal)
    if(signal.aborted)return
    pending.delete(ws)
    if(result.status==='needsConfirmation'&&!r.warning&&result.acknowledgeOperationId){
      select({...r,operationId:result.acknowledgeOperationId,warning:result.code||'balance'})
      return
    }
    select(undefined)
    show(undefined)
    notify(result.status==='accepted'?'accepted':'changed')
    await load()
  }
  return <main className="mini" dir={fa?'rtl':'ltr'} lang={fa?'fa-IR':'en'}>
    <header><strong>{t('پیش‌نویس‌ها','Drafts')}</strong>
      <button onClick={()=>language(!fa)}>{t('English','فارسی')}</button>
      <button onClick={close}>{t('بستن','Close')}</button>
    </header>
    {notice==='accepted'&&<p role="status" data-testid="mini-receipt">{t('ثبت با رسید تأیید شد.','Saved and verified by receipt.')}</p>}
    {notice==='changed'&&<p role="alert">{t('دوباره اطلاعات را بررسی کنید.','Check the latest details again.')}</p>}
    {!data?<p role="status">{t('در حال بررسی…','Checking…')}</p>:<>
      {data.items.map(item=>{
        const {card,version}=item
        const selected=review?.card===card?review:undefined
        return <article key={card+version}>
          <fieldset disabled={busy||!!review}>
            <legend>{item.intent==='CreateTask'?t('کار','Task'):t('هزینه','Expense')}</legend>
            <Fields key={selected?"review":"edit"} item={item} data={data} t={t} save={(field,value)=>void run(async()=>{
              await draftRequest(session,'revise',{card,version,field,value},signal)
              await load()
            })}/>
            <button disabled={!item.canConfirm||item.state!=='ready'} data-testid="mini-review" onClick={()=>void run(async()=>{
              const result=await draftRequest(session,'review',{card,version},signal)
              select({card,operationId:result.operationId})
            })}>{t('بررسی برای ثبت','Review')}</button>
            <button onClick={()=>void run(async()=>{
              await draftRequest(session,'dismiss',{card,version},signal)
              await load()
            })}>{t('رد این مورد','Dismiss this item')}</button>
          </fieldset>
          {selected&&<>
            <p>{t('فقط همین مورد ثبت شود؟','Save only this item?')}</p>
            {selected.warning&&<p role="alert">{selected.warning==='balance.negative'
              ?t('مانده منفی می‌شود.','This would make the balance negative.')
              :t('مانده نامشخص است یا نیاز به بررسی دارد.','Balance unknown or requires review.')}</p>}
            <button disabled={busy} data-testid="mini-confirm" onClick={()=>void run(()=>confirm(selected))}>
              {selected.warning?t('پذیرش هشدار و ثبت','Accept warning and save'):t('تأیید ثبت','Confirm')}
            </button>
            <button disabled={busy} onClick={()=>select(undefined)}>{t('بازگشت','Back')}</button>
          </>}
        </article>
      })}
      <form onSubmit={event=>{
        event.preventDefault()
        if(!text.trim()||review||data.items.length)return
        void run(async()=>{
          await draftRequest(session,'capture',{text},signal)
          change('')
          await load()
        })
      }}>
        {!data.items.length&&<fieldset disabled={busy}>
          <label>{t('کار یا هزینه','Task or expense')}<textarea value={text} maxLength={2000}
            onChange={e=>change(e.target.value)}/></label>
          <button disabled={!text.trim()}>{t('ساخت پیش‌نویس','Create draft')}</button>
        </fieldset>}
      </form>
    </>}
  </main>
}

function Fields({item,data,t,save}:{item:Card;data:Current;t:Translate;save:(field:string,value:string)=>void}){
  const p=item.payload
  const [values,set]=useState<Record<string,string>>({})
  const [unit,choose]=useState('rials')
  function edit(field:string,label:string,type='text'){
    const original=p[field]??''
    const value=values[field]??original
    const title=field==='title'
    const amount=field==='amount'
    return <div>
      <label>{label}<input type={type} value={value} data-testid={title?'mini-task-title':undefined}
        maxLength={title?240:30} onChange={e=>set({...values,[field]:e.target.value})}/></label>
      {amount&&<select value={unit} aria-label={t('واحد','Unit')} onChange={e=>choose(e.target.value)}>
        <option value="rials">{t('ریال','Rials')}</option><option value="tomans">{t('تومان','Tomans')}</option>
      </select>}
      <button data-testid={title?'mini-task-save':undefined} disabled={!value.trim()||value===original&&(!amount||unit==='rials')}
        onClick={()=>save(field,amount?value+' '+unit:value)}>{t('ذخیرهٔ تغییر','Save change')}</button>
    </div>
  }
  return item.intent==='CreateTask'?<>
    <p>{[p.title,p.dueDate,p.dueTime,p.timeZone].filter(Boolean).join(' · ')}</p>
    {edit('title',t('عنوان','Title'))}
    {edit('dueDate',t('تاریخ','Date'),'date')}
    {edit('dueTime',t('ساعت','Time'),'time')}
  </>:<>
    <p>{p.amount&&p.amount+' '+t('ریال','rials')} · {p.occurredAt}</p>
    {edit('amount',t('مبلغ','Amount'))}
    {(['accountId','categoryId'] as const).map(field=><label key={field}>
      {field==='accountId'?t('حساب','Account'):t('دسته','Category')}
      <select value={p[field]??''} data-testid={field==='accountId'?'mini-wallet':'mini-category'}
        onChange={e=>save(field,e.target.value)}>
        <option value="" disabled>{t('انتخاب کنید','Choose')}</option>
        {data.options.filter(o=>o.field===field).map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>)}
  </>
}
