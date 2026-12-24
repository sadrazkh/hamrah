import { CloudBlocks } from './CloudBlocks'
import { useRef, useState } from 'react'
import { uuid7 } from '../ids'
import { refresh, type Api, type Access, type CloudData, type Outcome } from '../sync/cloud'
import { taskCommand, intentKey, planRequest, series, extendSeries, type Schedule, type PlanCommand } from '../sync/planning'
import type { ProjectLink } from '../sync/projects'
import { CloudProjects } from './CloudProjects'
import { CloudSeriesScope } from './CloudSeriesScope'
import { CloudAssistant } from './CloudAssistant'
import type { IncomeRequest } from './CloudFinance'
import { CloudRoutines } from './CloudRoutines'
import { routineCommands } from '../sync/routines'

type Props = {
  api:Api;access:Access;cloud:CloudData;source:string;commands:readonly string[];busy:boolean
  /** Why nothing may be sent now. Forms stay open for typing and submitting shows this instead. */
  held:string;stage?:(link:ProjectLink)=>void
  run:(action:()=>Promise<void>)=>Promise<unknown>;setCloud:(next:CloudData)=>void
  setNotice:(s:string)=>void; setError:(s:string)=>void
  t:(fa:string,en:string)=>string;price:(amount:string)=>string
  record?:(income:IncomeRequest)=>void
}
export type SeriesScopeProps = Props & {disabled:boolean;send:Send}
export type Send = (command:PlanCommand,success:()=>void,warn?:(o:Outcome,data:CloudData)=>void)=>void

export function CloudPlanning(props:Props) {
  const {api,access,cloud,source,commands,busy,held,stage,setCloud,setNotice,setError,t}=props
  const key=intentKey(access)
  function status(){
    try { return localStorage.getItem(key) ? 'pending' : 'clear' } catch { return 'unavailable' }
  }
  const [pending,check]=useState(status)
  const [creating,create]=useState(false)
  const [generation,reset]=useState(0)
  const disabled=busy
  // The success step of a request whose answer was lost. Its receipt can still finish it.
  const lost=useRef<()=>void>(undefined)
  const run:Props['run']=async action=>held?setError(held):props.run(action)
  function request(cmd?:PlanCommand,success?:()=>void,warn?:(o:Outcome,data:CloudData)=>void){
    if (disabled || (cmd && !commands.includes(cmd.type))) return
    void run(async()=>{
      if (cmd) lost.current=success
      try {
        const {outcome,replica,confirmed}=await planRequest(api,access,cloud,source,cmd)
        const done=lost.current
        lost.current=undefined
        setCloud(replica)
        if (confirmed && cmd?.type==='ConfirmAssistantChanges' && outcome.entityVersion!=='1') {
          setError(t('نتیجه را در فهرست به‌روز بررسی کن.','Check the refreshed list for the result.'))
        } else if (confirmed) {
          if (done) done()
          else { create(false); reset(n=>n+1) }
          setNotice(t('تغییر در حساب ثبت شد.','Saved to your account.'))
        } else if (cmd?.type==='PreviewAssistantChanges' && warn && outcome.status==='preview') warn(outcome,replica)
        else if (cmd && warn && outcome.status==='needsConfirmation') warn(outcome,replica)
        else setError(outcome.code==='draft.rephrase'
          ? t('جمله را کوتاه‌تر و روشن‌تر بنویس.','Try a shorter, clearer sentence.')
          : t('ثبت نشد. اطلاعات، تاریخ‌ها و نسخهٔ فعلی را بررسی کن.','Not saved. Check dates, details and current versions.'))
      } finally { check(status()) }
    })
  }
  if (pending==='unavailable') return <small>{t('ذخیرهٔ رسید فعال نیست.','Receipt storage unavailable.')}</small>
  return <>
  {pending==='pending' && <section className="cloud-stack">
    <small>{t('نتیجهٔ درخواست قبلی نامشخص است. دوباره ارسال نکن.','Previous outcome unknown. Do not send it again.')}</small>
    <button disabled={disabled} data-testid="plan-receipt" onClick={()=>request()}>{t('بررسی رسید','Check receipt')}</button>
    <button disabled={disabled} onClick={()=>void run(async()=>{
      const record=localStorage.getItem(key)
      setCloud(await refresh(api,access))
      if (record && window.confirm(t('فقط نشانگر محلی پاک شود؟ قبل از ثبت دوباره، داده‌ها را بررسی کن.',
        'Clear only this local marker? Inspect current records before submitting anything again.')) &&
        localStorage.getItem(key)===record) {
        localStorage.removeItem(key);create(false);reset(n=>n+1);check(status())
      }
    })}>{t('تازه‌سازی و کنارگذاشتن نشانگر','Refresh and forget marker')}</button>
  </section>}
  <section key={generation} className="cloud-stack" style={{display:pending==='pending'?'none':undefined}}>
    {commands.some(c=>c==='CreateBlock'||c==='ApplyProposal') && <CloudBlocks {...props} disabled={disabled} send={request}/>}
    {commands.includes('CreateProject') && <CloudProjects key={cloud.workspaceId+'/'+cloud.epoch} cloud={cloud} t={t} commands={commands} disabled={disabled} send={request} stage={stage}/>}
    {commands.includes('CaptureText') && <CloudAssistant {...props} disabled={disabled} send={request}/>}
    {routineCommands.some(type => commands.includes(type)) &&
      <CloudRoutines cloud={cloud} t={t} commands={commands} disabled={disabled} send={request}/>}
    {commands.includes('CreateTask') && <button className="subtle" disabled={disabled} data-testid="plan-new"
      onClick={()=>create(!creating)}>{creating?t('بستن فرم','Close editor'):t('کار جدید','New task')}</button>}
    {creating && <TaskEditor {...{t,disabled,commands}} send={request} close={()=>create(false)}/>}
    {!creating && <CloudSeriesScope {...props} run={run} disabled={disabled} send={request}/>}
    {!creating && commands.includes('ExtendRecurrence') && <SeriesEditor {...{cloud,t,disabled}} send={request}/>}
    {!creating && commands.includes('SetReminder') && <ReminderEditor {...{cloud,t,disabled}} send={request}/>}
  </section>
  </>
}
type Editor = Pick<Props,'t'> & {send:Send; disabled:boolean}

function SeriesEditor({cloud,t,disabled,send}:Editor & Pick<Props,'cloud'>){
  const rules=series(cloud)
  const [target,pick]=useState('')
  const [until,setEnd]=useState('')
  const [review,show]=useState<PlanCommand>()
  const [invalid,flag]=useState(false)
  if(!rules.length)return null
  const selected=rules.find(r=>r.key===target)
  function choose(key:string){
    // Selecting again after the schedule changed keeps the date that was typed.
    if(!key||!target||selected)setEnd('')
    pick(key); show(undefined); flag(false)
  }
  return <details>
    <summary data-testid="plan-extend">{t('تمدید کار تکراری','Extend recurring task')}</summary>
    <form className="cloud-stack" onSubmit={event=>{
      event.preventDefault()
      if(disabled||review||!selected)return
      try{show(extendSeries(cloud,target,until));flag(false)}catch{flag(true)}
    }}>
      <label>{t('کار و تاریخ پایان فعلی','Task and current end')}
        <select required disabled={disabled||!!(review&&selected)} data-testid="plan-series"
          value={selected?target:''} onChange={e=>choose(e.target.value)}>
          <option value="" disabled>{t('انتخاب کار','Select task')}</option>
          {rules.map(r=><option key={r.key} value={r.key}>{r.title} · {r.end}</option>)}
        </select>
      </label>
      {target&&!selected&&<small role="alert">{t('برنامه تغییر کرده است. دوباره انتخاب کن.','Schedule changed. Select again.')}</small>}
      {target&&<>
        <label>{t('پایان جدید میلادی، با احتساب همان روز','New Gregorian end, inclusive')}
          <input required type="date" disabled={disabled||!!(review&&selected)} data-testid="plan-extend-end"
            min={selected?.end} max="2200-12-31" value={until} onChange={e=>setEnd(e.target.value)}/>
        </label>
        <small>{t('حداکثر ۳۶۶ نوبت جدید. نوبت‌های قبلی تغییر نمی‌کنند.',
          'Up to 366 new occurrences. Existing occurrences stay unchanged.')}</small>
        {invalid&&<small role="alert">{t('تاریخ دیرتری انتخاب کن.','Choose a later date.')}</small>}
        {!review||!selected?<button className="primary" data-testid="plan-extend-review" disabled={disabled||!selected}>
          {t('بررسی تمدید','Review extension')}</button>:<>
          <strong><bdi>{selected.title}</bdi> · <bdi>{selected.end} → {until}</bdi></strong>
          <button type="button" className="primary" data-testid="plan-extend-confirm" disabled={disabled}
            onClick={()=>send(review,()=>choose(''))}>{t('تأیید تمدید','Confirm extension')}</button>
          <button type="button" data-testid="plan-extend-edit" disabled={disabled}
            onClick={()=>show(undefined)}>{t('ویرایش','Edit')}</button>
        </>}
      </>}
    </form>
  </details>
}
const initial:Schedule={title:'',date:'',time:'',frequency:'once',interval:1,until:'',calendar:'persian',monthPolicy:'clamp',reminder:10}

function TaskEditor({t,disabled,commands,send,close}: Editor & Pick<Props,'commands'> & {close:()=>void}){
  const [s,set]=useState(initial)
  const recurring=s.frequency!=='once'
  const [review,show]=useState<PlanCommand>()
  const [invalid,flag]=useState(false)
  return <form className="cloud-stack cloud-target" onSubmit={e=>{
    e.preventDefault()
    if (review || disabled)return
    try {show(taskCommand(s));flag(false)}catch{flag(true)}
  }}>
    <fieldset disabled={disabled||!!review} className="cloud-stack" style={{minWidth:0,border:0,padding:0}}>
      <label>{t('عنوان','Title')}<input data-testid="plan-title" value={s.title} required maxLength={240}
        onChange={e=>set({...s,title:e.target.value})}/></label>
      <label>{t('تاریخ شروع میلادی','Gregorian start date')}<input type="date" data-testid="plan-date"
        required={recurring||!!s.time} value={s.date} onChange={e=>set({...s,date:e.target.value})}/></label>
      <label>{t('ساعت تهران','Tehran time')}<input type="time" data-testid="plan-time" value={s.time}
        onChange={e=>set({...s,time:e.target.value})}/></label>
      {s.time && <Minutes value={s.reminder} t={t} change={reminder=>set({...s,reminder})}/>}
      {commands.includes('CreateRecurringTask') && <label>{t('تکرار','Repeat')}
        <select data-testid="plan-frequency" value={s.frequency} onChange={e=>set({...s,frequency:e.target.value})}>
          {['once','daily','weekly','monthly','yearly'].map((f,i)=><option key={f} value={f}>
            {t(['یک بار','روزانه','هفتگی','ماهانه','سالانه'][i],['Once','Daily','Weekly','Monthly','Yearly'][i])}
          </option>)}
        </select></label>}
      {recurring && <>
        <label>{t('هر چند دوره','Interval')}<input type="number" min={1} max={365} required data-testid="plan-interval"
          value={s.interval||''} onChange={e=>set({...s,interval:Number(e.target.value)})}/></label>
        <label>{t('پایان میلادی، با احتساب همان روز','Gregorian end, inclusive')}
          <input type="date" data-testid="plan-end" value={s.until} min={s.date} required
            onChange={e=>set({...s,until:e.target.value})}/></label>
        <small>{t('حداکثر ۳۶۶ نوبت','Up to 366 occurrences')}</small>
        <label>{t('تقویم تکرار','Recurrence calendar')}<select data-testid="plan-calendar" value={s.calendar}
          onChange={e=>set({...s,calendar:e.target.value})}>
          <option value="persian">{t('شمسی','Persian')}</option><option value="gregorian">{t('میلادی','Gregorian')}</option>
        </select></label>
        <label>{t('روز ناموجود','Missing day')}<select data-testid="plan-policy" value={s.monthPolicy}
          onChange={e=>set({...s,monthPolicy:e.target.value})}>
          <option value="clamp">{t('آخرین روز ماه','Last day')}</option><option value="skip">{t('رد شود','Skip')}</option>
        </select></label>
      </>}
    </fieldset>
    {invalid && <small role="alert">{t('عنوان و زمان‌بندی را بررسی کن.','Check title and schedule.')}</small>}
    {!review ? <button className="primary" data-testid="plan-review" disabled={disabled}>{t('بررسی','Review')}</button>
      : <>
        <button type="button" className="primary" data-testid="plan-confirm" disabled={disabled}
          onClick={()=>send(review,close)}>{t('تأیید و ثبت کار','Confirm task')}</button>
        <button type="button" disabled={disabled} onClick={()=>show(undefined)}>{t('ویرایش','Edit')}</button>
      </>}
  </form>
}

function Minutes({value,t,change}:Pick<Props,'t'> & {value:number;change:(n:number)=>void}){
  return <label>{t('یادآوری داخل برنامه، دقیقهٔ قبل (۰ شروع، ۱- خاموش)','In-app reminder, minutes before (0 at start, -1 off)')}
    <input required type="number" min={-1} max={10080} data-testid="plan-reminder"
      value={Number.isNaN(value)?'':value} onChange={e=>change(e.target.valueAsNumber)}/>
  </label>
}

function ReminderEditor({cloud,t,disabled,send}:Editor & Pick<Props,'cloud'>){
  const [target,pick]=useState('')
  const [minutes,change]=useState(10)
  const slots=[...cloud.rows.values()].filter(r=>r.kind==='occurrence'&&r.value?.plannedTime&&r.value.state==='open')
  if (!slots.length) return null
  const selected=slots.find(r=>r.id+'/'+r.version===target)
  return <details>
    <summary data-testid="plan-reminders">{t('یادآوری یک نوبت','Reminder for one occurrence')}</summary>
    <form className="cloud-stack" onSubmit={e=>{
      e.preventDefault()
      if (selected && !disabled) send({type:'SetReminder',entityId:selected.id,operationId:uuid7(),
        baseVersion:selected.version,payload:{reminderMinutes:minutes}},()=>pick(''))
    }}>
      <select aria-label={t('نوبت','Occurrence')} data-testid="plan-slot" required value={selected?target:''}
        onChange={e=>{
          const slot=slots[e.target.selectedIndex-1]
          const task=cloud.rows.get('task/'+slot.value?.taskId)
          pick(e.target.value)
          // Selecting again after the occurrence changed keeps the minutes that were typed.
          if (!target||selected) change(Number(slot.value?.reminderMinutes??task?.value?.reminderMinutes??10))
        }}>
        <option value="" disabled>{t('انتخاب نوبت','Select occurrence')}</option>
        {slots.map(r=><option key={r.id} value={r.id+'/'+r.version}>
          {String(cloud.rows.get('task/'+r.value?.taskId)?.value?.title)} · {String(r.value?.plannedDate)} {String(r.value?.plannedTime)} {String(r.value?.timeZone)}
        </option>)}
      </select>
      {target&&!selected&&<small role="alert">{t('برنامه تغییر کرده است. دوباره انتخاب کن.','Schedule changed. Select again.')}</small>}
      {target && <Minutes value={minutes} change={change} t={t}/>}
      <button className="primary" data-testid="plan-set-reminder" disabled={disabled||!selected}>
        {t('تأیید یادآوری همین نوبت','Confirm this reminder')}
      </button>
    </form>
  </details>
}
