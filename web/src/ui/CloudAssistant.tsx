import { AssistantStyle, assistantReply, useAssistantStyle } from './AssistantStyle'
import { TextModel } from './TextModel'
import { OnlineVoice } from './OnlineVoice'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { uuid7 } from '../ids'
import { capture, confirmProposal, proposals, reviewed, type Proposal } from '../sync/assistant'
import { type Access, type CloudData } from '../sync/cloud'
import { ledger, rial } from '../sync/cloud-finance'
import { zone, type PlanCommand } from '../sync/planning'
import { incomeOffer } from '../assistant/income'
import type { IncomeRequest } from './CloudFinance'
import type { Send } from './CloudPlanning'
import { Changed, useSeen } from './editing'

const AssistantChanges=lazy(()=>import('./AssistantChanges'))

type Props={cloud:CloudData;access:Access;t:(fa:string,en:string)=>string;price:(s:string)=>string;send:Send
  disabled:boolean;commands:readonly string[];setError:(message:string)=>void
  completion?:() => void; clarification?:string
  /** Opens the ledger form for an income that was read here. The server does not draft income. */
  record?:(income:IncomeRequest)=>void}

export function CloudAssistant(props:Props){
  const scope = JSON.stringify([props.access.actor.userId, props.cloud.workspaceId])
  return <ScopedAssistant key={scope} {...props} scope={scope}/>
}

function ScopedAssistant(props:Props & {scope:string}){
  const {cloud,t,disabled,send}=props
  const [open,show]=useState(false)
  const [text,type]=useState('')
  const settings=useAssistantStyle(props.scope)
  const [notice,setNotice]=useState<'review'|'saved'|'income'|'queued'>()
  // The message that the person said is not an income, and why an income cannot be entered yet.
  const [declined,decline]=useState<string>()
  const [waiting,wait]=useState('')
  const home=useRef<HTMLElement>(null)
  // A preview belongs to the revision it was made on and is dropped when that changes. Unsent edits are kept.
  const [previewed,preview]=useState<string>()
  const [round,restart]=useState(0)
  if (previewed!==undefined && previewed!==cloud.revision) { preview(undefined); restart(round+1) }
  const sendChanges:Send=(command,success,warn)=>{
    preview(command.type==='PreviewAssistantChanges'?undefined:cloud.revision)
    send(command,success,warn && ((outcome,next)=>{ preview(next.revision); warn(outcome,next) }))
  }
  const items=useMemo(()=>proposals(cloud),[cloud])
  const groups=useMemo(()=>{
    const groups=new Map<string,Proposal[]>()
    for (const item of items) {
      if (!groups.has(item.captureId)) groups.set(item.captureId,[])
      groups.get(item.captureId)!.push(item)
    }
    return [...groups.values()]
  },[items])
  const accounts=useMemo(()=>ledger(cloud),[cloud])
  const en=t('fa','en')==='en'
  const income=props.commands.includes('RecordIncome')?props.record:undefined
  function ask(message:string){
    setNotice(undefined);wait('')
    send(capture(message,!en),()=>{type('');setNotice('review')})
  }
  // The ledger form answers later. It must reach the current data, or nothing after this account was left.
  const latest=useRef<typeof ask>(undefined)
  useEffect(()=>{
    latest.current=ask
    return ()=>{latest.current=undefined}
  })
  function submit(){
    const found=income&&declined!==text?incomeOffer(text.trim(),en,new Date(),zone):undefined
    if (!income||!found) return ask(text)
    setNotice(undefined);wait('')
    income({...found,wait,
      // The text stays until the income is in the ledger or in the queue. Then only the other parts are left.
      saved:queued=>{
        type(now=>now===text?found.rest.join(en?', ':'، '):now)
        setNotice(queued?'queued':'income')
      },
      decline:()=>{decline(text);latest.current?.(text)},
      back:()=>home.current?.focus(),
    })
  }
  return <>
    <button className="subtle" data-testid="assistant-open" aria-expanded={open} onClick={()=>show(!open)}>
      {t('دستیار متنی ابری','Cloud text assistant')} ({items.length})
    </button>
    {open && <section className="cloud-stack" ref={home} tabIndex={-1} aria-label={t('دستیار متنی ابری','Cloud text assistant')}>
      <AssistantStyle t={t} settings={settings} remaining={items.filter(i=>i.ready).length}
        overdue={items.filter(i=>!i.ready).length} cloud/>
      {notice && <small role="status" dir="auto" data-testid="assistant-notice">{notice==='queued'
        ? t('درآمد روی همین دستگاه ماند و هنوز ارسال نشده است. پس از اتصال، از دفتر مالی ارسالش کن.',
          'Income kept on this device, not sent yet. When you are online, send it from the ledger.')
        : assistantReply(settings.p,t,notice)}{(notice==='income'||notice==='queued')&&!!text.trim()&&
          ' '+t('بقیهٔ پیام هنوز در کادر است.','The rest of your message is still in the box.')}</small>}
      <small>{t('متن برای پیشنهاد کار یا هزینه به سرور همراه می‌رود. پیشنهادها را جداگانه یا با هم تأیید کن.',
        'Hamrah processes this text on its server. Review and confirm individually or together.')}{income &&
        ' '+t('پیامی که درآمد باشد ارسال نمی‌شود و فرم درآمد برایش باز می‌شود.',
          'A message about income is not sent. It opens the income form instead.')}</small>
      <textarea data-testid="assistant-text" dir="auto" aria-label={t('فرمان','Command')} disabled={disabled}
        maxLength={4000} value={text} onChange={e=>{type(e.target.value);wait('')}}/>
      {waiting && <small role="alert">{waiting}</small>}
      <button className="primary" data-testid="assistant-capture" disabled={disabled||!text.trim()}
        onClick={submit}>{t('دریافت پیشنهاد','Get suggestions')}</button>
      {!settings.p.hideTools && <>
        <TextModel t={t} disabled={disabled} text={text} accept={type}/>
        <OnlineVoice t={t} disabled={disabled} text={text} accept={type}/>
      </>}
      {props.commands.includes('PreviewAssistantChanges') && props.commands.includes('ConfirmAssistantChanges') &&
        <Suspense fallback={null}><AssistantChanges key={JSON.stringify([cloud.epoch,round,t('fa','en')])} {...props} send={sendChanges}/></Suspense>}
      {groups.map(group=><Group key={group[0].captureId} {...props} completion={()=>setNotice('saved')}
        clarification={assistantReply(settings.p,t,'clarify')} group={group} accounts={accounts}/>)}
    </section>}
  </>
}

function Group({group,...props}:Props & {group:Proposal[];accounts:ReturnType<typeof ledger>}) {
  const [editing,mark]=useState(false)
  const task=group.find(i=>i.intent==='CreateTask')
  const expense=group.find(i=>i.intent==='RecordExpense')
  const pair=group.length===2 && task?.ready && expense?.ready ? task : undefined
  return <section className="cloud-stack" data-testid="assistant-group">
    {[...group].sort((a,b)=>Number(a.intent==='RecordExpense')-Number(b.intent==='RecordExpense')).map(item=>
      <Item key={item.id} {...props} item={item} task={item===expense?pair:undefined}
        editing={editing} mark={mark}/>)}
  </section>
}

function Item({cloud,t,disabled,send,price,item,accounts,commands,setError,task,editing,mark,completion,clarification}:Props & {
  task?:Proposal;editing:boolean;mark:(dirty:boolean)=>void
  item:Proposal;accounts:ReturnType<typeof ledger>
}){
  const expense=item.intent==='RecordExpense'
  const {data}=item
  const [field,select]=useState(item.missing[0]??(expense?'amount':'title'))
  const [value,type]=useState('')
  const [unit,choose]=useState('')
  const [warning,warn]=useState<{command:PlanCommand;revision:string;code:string;both:boolean}>()
  const labels:Record<string,string>={
    title:t('عنوان','Title'),dueDate:t('تاریخ میلادی','Gregorian date'),dueTime:t('ساعت تهران','Tehran time'),
    amount:t('مبلغ','Amount'),accountId:t('حساب','Wallet'),categoryId:t('دسته','Category')}
  const fields=expense?['amount','accountId','categoryId']:['title','dueDate','dueTime']
  const choices=(key:string)=>key==='accountId'?accounts.wallets:
    key==='categoryId'?accounts.categories.filter(c=>c.kind==='expense'):undefined
  const display=(key:string)=>key==='amount'?price(data[key]):
    choices(key)?.find(c=>c.id===data[key])?.name??data[key]
  const update=field==='amount'?(unit?rial(value,unit==='toman'):undefined):value.trim()
  const dirty=!!value.trim()||!!unit
  const {changed,accept}=useSeen(item.version,dirty,()=>select(item.missing[0]??(expense?'amount':'title')))
  useEffect(()=>{
    if (expense) return
    mark(dirty)
    return ()=>mark(false)
  },[mark,dirty,expense])
  const active=warning?.revision===cloud.revision && (!warning.both || task && !editing)?warning:undefined
  const stale=()=>setError(t('داده تغییر کرده است. دوباره بررسی کن.','Data changed. Review again.'))
  function approve(both=false){
    if (both && (!task || editing)) return
    try {
      const command=confirmProposal(cloud,item,both?task:undefined)
      send(command,()=>{warn(undefined);completion?.()},(outcome,next)=>{
        try {
          if (next.epoch!==cloud.epoch || next.revision!==cloud.revision) return stale()
          warn({command:reviewed(item,outcome,next,both?task:undefined),both,revision:next.revision,code:outcome.warning!.code})
        } catch { stale() }
      })
    } catch { stale() }
  }
  return <section className="cloud-stack cloud-target" data-testid="assistant-item">
    <strong>{expense?t('پیشنهاد هزینه','Proposed expense'):t('پیشنهاد کار','Proposed task')}</strong>
    {!item.ready && <small dir="auto">{clarification}</small>}
    {expense && <small>{t('زمان ثبت','Captured')} · <bdi>{new Intl.DateTimeFormat(t('fa-IR','en'),{
      dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tehran'}).format(new Date(data.occurredAt))}</bdi> · {t('تهران','Tehran')}</small>}
    {fields.filter(k=>data[k]||item.missing.includes(k)).map(k=><span key={k}>
      {labels[k]} · <bdi>{data[k]?display(k):t('مشخص کن','Choose a value')}</bdi></span>)}
    {active ? <>
      <small role="alert">{active.code==='balance.unknown'?t('مانده نامشخص است. ثبت شود؟','Balance unknown. Post anyway?'):
        t('مانده منفی می‌شود. ثبت شود؟','Balance becomes negative. Post anyway?')}</small>
      <button disabled={disabled} data-testid="assistant-warning" onClick={()=>{
        warn(undefined);send(active.command,()=>completion?.())
      }}>{active.both?t('تأیید هشدار و ثبت کار و هزینه','Accept warning and save both'):t('تأیید هشدار و ثبت هزینه','Accept warning and post expense')}</button>
      <button disabled={disabled} onClick={()=>warn(undefined)}>{t('انصراف','Cancel')}</button>
    </>:<>
      {commands.includes('ReviseDraftItem') && <details open={!item.ready}>
        <summary>{t('اصلاح یا تکمیل','Edit or complete')}</summary>
        <form className="cloud-stack" onSubmit={e=>{
          e.preventDefault()
          if (update&&!disabled&&!changed) send({type:'ReviseDraftItem',operationId:uuid7(),entityId:item.id,
            baseVersion:item.version,payload:{field,mode:'choice',value:update}},()=>{type('');choose('')})
        }}>
          <select aria-label={t('فیلد','Field')} data-testid="assistant-field" disabled={disabled} value={field}
            onChange={e=>{select(e.target.value);type('');choose('')}}>
            {fields.map(k=><option value={k} key={k}>{labels[k]}</option>)}
          </select>
          {field==='amount' && <select aria-label={t('واحد','Unit')} data-testid="assistant-unit"
            value={unit} disabled={disabled} onChange={e=>choose(e.target.value)}>
            <option value="">{t('واحد را انتخاب کن','Choose unit')}</option>
            <option value="toman">{t('تومان','Toman')}</option><option value="rial">{t('ریال','IRR')}</option>
          </select>}
          {choices(field)? <select data-testid="assistant-value" value={value} aria-label={labels[field]}
            disabled={disabled} onChange={e=>type(e.target.value)}>
            <option value="">{t('انتخاب کن','Choose')}</option>
            {choices(field)!.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </select>:<input data-testid="assistant-value" aria-label={labels[field]} value={value}
            type={field==='dueTime'?'time':field==='dueDate'?'date':'text'} maxLength={240}
            disabled={disabled} onChange={e=>type(e.target.value)}/>}
          {choices(field)?.length===0&&<small>{t('ابتدا در دفتر مالی ایجاد کن.','Create one in the ledger first.')}</small>}
          {changed && <Changed t={t} accept={accept}/>}
          <button className="subtle" data-testid="assistant-revise" disabled={disabled||changed||!update}>
            {t('اعمال اصلاح','Update suggestion')}</button>
          {dirty && <button type="button" onClick={()=>{type('');choose('')}}>{t('پاک‌کردن تغییر','Reset edit')}</button>}
        </form>
      </details>}
      {item.ready && commands.includes('ConfirmDraftItems') &&
        <button className="primary" disabled={disabled||dirty} data-testid={'assistant-confirm-'+item.intent}
          onClick={()=>approve()}>{expense?t('تأیید و ثبت هزینه','Confirm expense'):t('تأیید و ثبت کار','Confirm task')}</button>}
      {task && commands.includes('ConfirmDraftItems') &&
        <button className="primary" data-testid="assistant-confirm-both" disabled={disabled||dirty||editing}
          onClick={()=>approve(true)}>{t('تأیید کار و هزینهٔ همین پیام','Confirm both from this message')} · <bdi>{task.data.title}</bdi> · {price(data.amount)}</button>}
      {commands.includes('DismissDraftItem') && <button className="subtle" disabled={disabled}
        data-testid="assistant-dismiss" onClick={()=>{
          if (window.confirm(t('این پیشنهاد کنار گذاشته شود؟','Dismiss this suggestion?')))
            send({type:'DismissDraftItem',entityId:item.id,baseVersion:item.version,operationId:uuid7(),payload:{}},()=>{})
        }}>{t('کنار گذاشتن','Dismiss')}</button>}
    </>}
  </section>
}
