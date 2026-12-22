import { useMemo, useState } from 'react'
import { approveEdits, changeTargets, matchesReview, previewEdits, warningRetry, type Edit, type Target } from '../sync/assistant-changes'
import type { CloudData } from '../sync/cloud'
import { ledger, rial } from '../sync/cloud-finance'
import type { Send } from './CloudPlanning'

type Props={cloud:CloudData; t:(fa:string,en:string)=>string; price:(amount:string)=>string
  send:Send; disabled:boolean; setError:(message:string)=>void}
type Book=ReturnType<typeof ledger>

export default function AssistantChanges(props:Props){
  const {cloud,t,disabled,send,setError,price}=props
  const book=useMemo(()=>ledger(cloud),[cloud])
  const targets=useMemo(()=>changeTargets(cloud,book),[cloud,book])
  const [open,show]=useState(false)
  const [target,pick]=useState<Target>()
  const [edits,set]=useState<Edit[]>([])
  const [preview,review]=useState<ReturnType<typeof previewEdits>>()
  const [selected,select]=useState<string[]>([])
  const [warning,warn]=useState<ReturnType<typeof warningRetry>>()
  function reset(){
    pick(undefined); set([]); review(undefined); select([]); warn(undefined)
  }
  function stale(){
    reset()
    setError(t('اطلاعات تغییر کرد. دوباره بررسی کن.','Details changed. Review again.'))
  }
  function label(item:Target){
    if(item.kind==='expense'){
      const e=item.entry
      return [t('خرید','Expense'),e.date,e.title,e.accounts,price(e.amount)].filter(Boolean).join(' · ')
    }
    if(item.kind==='task') return [t('کار','Task'),item.title,item.day].filter(Boolean).join(' · ')
    const {intent,data}=item.draft
    return [intent==='CreateTask'?t('پیشنهاد کار','Task draft'):t('پیشنهاد هزینه','Expense draft'),
      data.title || data.description,data.dueDate,data.dueTime,data.occurredAt,data.amount && price(data.amount)]
      .filter(Boolean).join(' · ')
  }
  if(!targets.length) return null
  const choices=targets.filter(c=>!edits.some(e=>e.target.id===c.id || (c.kind!=='draft' && e.target.kind===c.kind)))
  return <section className="cloud-stack" data-testid="changes">
    <button className="subtle" disabled={disabled} aria-expanded={open}
      onClick={()=>{reset();show(!open)}}>{open?t('بستن و لغو تغییرات','Close and cancel changes'):t('اصلاح یا حذف موارد','Edit or remove items')}</button>
    {open && <>
      {!preview && edits.length<2 && choices.length>0 && <>
        <label>{t('حداکثر دو مورد برای بررسی','Choose up to two items')}
          <select disabled={disabled} value={target?.id??''} data-testid="changes-target"
            onChange={event=>pick(choices.find(c=>c.id===event.target.value))}>
            <option value="">{t('انتخاب مورد','Choose item')}</option>
            {choices.map(c=><option key={c.id} value={c.id}>{label(c)}</option>)}
          </select>
        </label>
        {target && <Editor {...props} key={target.id} target={target} book={book} title={label(target)}
          stage={edit=>{set([...edits,edit]);pick(undefined)}}/>}
      </>}
      {edits.map(({target:item,before,after,title})=><section className="cloud-stack cloud-target" key={item.id}>
        <strong dir="auto">{title}</strong>
        <small>{t('نسخه','Version')} {item.version}</small>
        <span>{t('قبل','Before')} · <bdi>{before}</bdi></span>
        <span>{t('بعد','After')} · <bdi>{after}</bdi></span>
        {preview?<label><input type="checkbox" disabled={disabled||!!warning} checked={selected.includes(item.id)}
          onChange={e=>select(e.target.checked?[...selected,item.id]:selected.filter(id=>id!==item.id))}/>
          {t('انتخاب این تغییر','Select this change')}</label>:
          <button disabled={disabled} onClick={()=>set(edits.filter(e=>e.target.id!==item.id))}>
            {t('حذف از بررسی','Remove from review')}</button>}
      </section>)}
      {!preview && edits.length>0 && <button data-testid="changes-preview" disabled={disabled||!!target} onClick={()=>{
        const cmd=previewEdits(edits)
        send(cmd,stale,(o,next)=>matchesReview(cmd,o,cloud,next)?review(cmd):stale())
      }}>{t('پیش‌نمایش بدون ثبت','Preview without saving')}</button>}
      {preview && <small role="status">{t('انتخاب‌شده','Selected')} {selected.length} / {edits.length}</small>}
      {preview && !warning && <button className="primary" data-testid="changes-confirm" disabled={disabled||!selected.length}
        onClick={()=>{
          const cmd=approveEdits(preview,selected)
          review(undefined); select([])
          send(cmd,reset,(o,next)=>{
            const retry=warningRetry(cmd,o,edits,cloud,next)
            if(!retry) return stale()
            review(preview); select(selected); warn(retry)
          })
        }}>{t('تأیید تغییرات انتخاب‌شده','Confirm selected changes')}</button>}
      {warning && <>
        <small role="alert">{warning.warnings[0].code==='balance.unknown'?
          t('مانده نامشخص است.','Balance unknown.'):t('مانده منفی می‌شود.','Balance becomes negative.')}</small>
        <button data-testid="changes-warning" disabled={disabled} onClick={()=>{
          warn(undefined); review(undefined); select([]); send(warning,reset)
        }}>{t('پذیرش هشدار و ثبت انتخاب‌ها','Accept warning and apply selection')}</button>
      </>}
      {(target || edits.length>0) && <button disabled={disabled} data-testid="changes-cancel"
        onClick={reset}>{t('انصراف','Cancel')}</button>}
    </>}
  </section>
}

function Editor({target,t,price,disabled,title,book,stage}:Props & {
  target:Target; title:string; book:Book; stage:(edit:Edit)=>void
}){
  const draft=target.kind==='draft'?target.draft:undefined
  const task=draft?.intent==='CreateTask'
  const fields=task?['title','dueDate','dueTime']:['amount','accountId','categoryId']
  const labels:Record<string,string>={title:t('عنوان','Title'),dueDate:t('تاریخ میلادی','Gregorian date'),
    dueTime:t('ساعت تهران','Tehran time'),amount:t('مبلغ','Amount'),accountId:t('حساب','Wallet'),categoryId:t('دسته','Category')}
  const [field,choose]=useState(draft?.missing.find(key=>fields.includes(key))??fields[0])
  const [value,type]=useState('')
  const [unit,change]=useState('')
  const [remove,toggle]=useState(false)
  const options=field==='accountId'?book.wallets:field==='categoryId'?book.categories.filter(c=>c.kind==='expense'):undefined
  const formatted=(raw?:string)=>!raw?t('نامشخص','Missing'):field==='amount'?price(raw):options?.find(o=>o.id===raw)?.name??raw
  const next=field==='amount'?(unit?rial(value,unit==='toman'):undefined):value.trim()
  const old=target.kind==='expense'?target.entry.amount:draft?.data[field]
  const trash=target.kind==='task'
  const reversal=t('ثبت معکوس در روز اصلی خرید','Reverse on the original purchase day')
  const after=trash?t('انتقال کار و همهٔ نوبت‌ها به سطل زباله','Trash task and all occurrences'):
    remove?(draft?t('کنار گذاشتن همین پیشنهاد','Dismiss this draft only'):reversal):
    labels[field]+' · '+formatted(next)
  function add(){
    const base={target,title,before:trash||remove?title:labels[field]+' · '+formatted(old),after}
    if(target.kind==='task') stage({...base,type:'TrashTask',changes:{calendarVersion:target.calendar}})
    else if(target.kind==='expense'){
      const effectiveEntryId=target.entry.id
      if(remove) stage({...base,type:'CancelEntry',changes:{effectiveEntryId}})
      else if(next) stage({...base,type:'CorrectEntry',changes:{effectiveEntryId,amount:next,currency:'IRR'}})
    } else if(remove) stage({...base,type:'DismissDraftItem',changes:{}})
    else if(next) stage({...base,type:'ReviseDraftItem',changes:{field,mode:'choice',value:next}})
  }
  return <div className="cloud-stack">
    <strong dir="auto">{title}</strong>
    {!trash && <label><input type="checkbox" disabled={disabled} checked={remove} onChange={e=>toggle(e.target.checked)}/>
      {draft?t('کنار گذاشتن پیشنهاد','Dismiss draft'):reversal}</label>}
    {!trash && !remove && <>
      {draft?<select disabled={disabled} aria-label={t('فیلد','Field')} value={field}
        onChange={e=>{choose(e.target.value);type('');change('')}}>
        {fields.map(key=><option key={key} value={key}>{labels[key]}</option>)}
      </select>:<small>{t('اصلاح مبلغ در روز اصلی خرید','Correct the amount on the original purchase day')}</small>}
      {field==='amount' && <select aria-label={t('واحد','Unit')} disabled={disabled} value={unit}
        onChange={e=>change(e.target.value)}><option value="">{t('انتخاب واحد','Choose unit')}</option>
        <option value="rial">{t('ریال','IRR')}</option><option value="toman">{t('تومان','Toman')}</option>
      </select>}
      {options?<select aria-label={labels[field]} disabled={disabled} value={value} onChange={e=>type(e.target.value)}>
        <option value="">{t('انتخاب کن','Choose')}</option>
        {options.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
      </select>:<input aria-label={labels[field]} disabled={disabled} value={value} maxLength={240}
        type={field==='dueTime'?'time':field==='dueDate'?'date':'text'} onChange={e=>type(e.target.value)}/>}
    </>}
    {trash && <small>{after}</small>}
    <button data-testid="changes-add" disabled={disabled||(!trash&&!remove&&(!next||next===old))}
      onClick={add}>{t('افزودن به بررسی','Add to review')}</button>
  </div>
}
