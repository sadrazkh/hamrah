import { useState } from 'react'
import { dueLabel, schedule, type Plan } from '../finance/dues'
import { digits } from '../finance/money'
import { localDay, validDay } from '../planning/calendar'
import { dueAction, dueRevision, futureSlots, openDues, scheduleDues } from '../sync/cloud-dues'
import { rial, type MoneyCommand } from '../sync/cloud-finance'
import type { CloudData } from '../sync/cloud'
import { DateField } from './DateField'
import { DueDates } from './DueDates'

type Account={id:string;name:string}
type Props={commands:readonly string[];cloud:CloudData;t:(fa:string,en:string)=>string;price:(s:string)=>string;disabled:boolean
  wallets:Account[];categories:Account[];review:(d:MoneyCommand,s:string)=>void}

export function CloudDues({commands,cloud,t,price,disabled,wallets,categories,review}:Props){
  const today=localDay(new Date(),'Asia/Tehran')
  const [kind,choose]=useState<Plan['type']>('installment')
  const [first,date]=useState(today)
  const [title,name]=useState('')
  const [count,size]=useState('12')
  const [amount,enter]=useState('')
  const [toman,unit]=useState(true)
  const [skip,omit]=useState(false)
  const [chosen,repeat]=useState<Plan['calendar']>()
  const [accountId,account]=useState('')
  const [categoryId,category]=useState('')
  const [limit,more]=useState(8)
  const [later,setLater]=useState({id:'',day:''})
  const source=wallets.find(w=>w.id===accountId)
  const target=categories.find(c=>c.id===categoryId)
  const rows=openDues(cloud)
  const fa=t('fa','en')==='fa'
  const shown=(day:string)=>dueLabel(day,fa?'persian':'gregorian',fa)
  const calendar=chosen??(fa?'persian':'gregorian')
  const plan:Plan={title:title.trim(),type:kind,irr:rial(amount,toman)??'',first,
    count:kind==='check'?1:/^\d{1,3}$/.test(digits(count))?Number(digits(count)):0,missing:skip?'skip':'last',calendar}
  const labels:Record<string,string>={rent:t('اجاره','Rent'),check:t('چک پرداختی','Outgoing check'),installment:t('قسط','Installment')}
  let days:string[]=[]
  try{ days=schedule(plan) }catch{ /* still editing */ }
  const recurring=kind!=='check'
  const policy=skip?t('رد کردن ماه کوتاه','Skip short month'):t('آخرین روز ماه','Last day')
  const repeats=calendar==='persian'?t('ماه شمسی','Persian months'):t('ماه میلادی','Gregorian months')
  return <details data-testid="cloud-dues">
    <summary>{t('سررسیدهای ابری','Cloud payment dates')} · {rows.filter(x=>x.day<=today).length} {t('سررسید شده','due')}</summary>
    <fieldset className="cloud-stack" disabled={disabled}>
      <small>{t('برنامهٔ محلی جداست. از ثبت دوبارهٔ یک پرداخت خودداری کن.','Local schedules are separate. Avoid recording a payment twice.')}</small>
      <details>
        <summary>{t('برنامهٔ پرداخت جدید','New cloud schedule')}</summary>
        <div className="cloud-stack">
          <label>{t('نوع تعهد','Obligation')}<select value={kind} onChange={e=>choose(e.target.value as Plan['type'])}>
            {Object.entries(labels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
          <label>{t('عنوان','Title')}<input maxLength={100} value={title} onChange={e=>name(e.target.value)}/></label>
          <label>{t('مبلغ هر پرداخت','Amount each')}<input inputMode="numeric" value={amount} onChange={e=>enter(e.target.value)}/></label>
          <label>{t('واحد','Unit')}<select value={toman?'t':'r'} onChange={e=>unit(e.target.value==='t')}>
            <option value="t">{t('تومان','Toman')}</option><option value="r">{t('ریال','IRR')}</option></select></label>
          <DateField t={t} label={t('اولین سررسید','First date (Gregorian)')} value={first} onChange={date}/>
          {recurring && <>
            <label>{t('تعداد ماهانه (۱ تا ۱۲۰)','Monthly payments (1–120)')}<input inputMode="numeric" value={count} onChange={e=>size(e.target.value)}/></label>
            <label>{t('تقویم تکرار','Recurrence calendar')}<select value={calendar} onChange={e=>repeat(e.target.value as Plan['calendar'])}>
              <option value="persian">{t('شمسی','Persian')}</option><option value="gregorian">{t('میلادی','Gregorian')}</option></select></label>
            <label><input type="checkbox" checked={skip} onChange={e=>omit(e.target.checked)}/>{t('ماه بدون این روز را رد کن','Skip months missing this day')}</label>
          </>}
          {!!days.length && <DueDates days={days} calendar={calendar} t={t}/>}
          <button type="button" className="subtle" disabled={!days.length} onClick={()=>review(scheduleDues(plan),
            [t('برنامه بدون ثبت هزینه','Schedule only'),labels[kind],plan.title,plan.count+' × '+price(plan.irr),
              dueLabel(first,calendar,fa),...(recurring?[repeats,policy,dueLabel(days.at(-1)!,calendar,fa)]:[])].join(' · '))}>
            {t('بررسی برنامه','Review schedule')}</button>
        </div>
      </details>
      {!!rows.length && <>
        <label>{t('حساب پرداخت','Pay from')}<select value={accountId} onChange={e=>account(e.target.value)}>
          <option value="">—</option>{wallets.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        <label>{t('دستهٔ هزینه','Expense category')}<select value={categoryId} onChange={e=>category(e.target.value)}>
          <option value="">—</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        {(!categories.length||!wallets.length) && <small>{t('ابتدا حساب و دستهٔ هزینه بساز.','Create a wallet and expense category first.')}</small>}
        {rows.slice(0,limit).map(slot=>{
          const description=[labels[slot.kind],slot.title,slot.index,shown(slot.day),price(slot.amount)].join(' · ')
          const affected=futureSlots(rows,slot)
          const day=later.id===slot.id?later.day:''
          return <section className="cloud-stack" key={slot.id}>
            <strong dir="auto">{description}</strong>
            {slot.originalDay && <small>{t('تاریخ اولیه','Original date')} · {shown(slot.originalDay)}</small>}
            {commands.includes('DeferDue') && <>
              <DateField t={t} label={t('تاریخ جدید پس از سررسید','Later date')} value={day}
                onChange={day=>setLater({id:slot.id,day})}/>
              <button type="button" className="subtle" disabled={!validDay(day)||day<=slot.day}
                onClick={()=>review(dueRevision(cloud,slot.id,'defer',day),
                  t('تعویق','Defer')+' · '+description+' → '+shown(day))}>{t('بررسی تعویق','Review deferral')}</button>
            </>}
            {commands.includes('CancelFutureDues') && affected.length>1 &&
              <button type="button" className="subtle" onClick={()=>review(dueRevision(cloud,slot.id,'future'),
                [t('لغو این نوبت و نوبت‌های باز بعدی','Cancel this and later open occurrences'),description,
                  affected.length,...affected.map(x=>'#'+x.number+' '+shown(x.day))].join(' · '))}>
                {t('بررسی لغو این نوبت و نوبت‌های باز بعدی','Review cancellation of this and later open occurrences')}</button>}
            <button type="button" className="subtle" disabled={!source||!target} onClick={()=>{
              const now=new Date()
              review(dueAction(cloud,slot.id,{accountId,categoryId},now),
                [t('پرداخت انجام‌شده','Actual payment'),description,source?.name,target?.name,shown(localDay(now,'Asia/Tehran'))].join(' · '))
            }}>{t('بررسی پرداخت','Review payment')}</button>
            <button type="button" className="subtle" onClick={()=>review(dueAction(cloud,slot.id),
              t('لغو فقط این نوبت','Cancel this date only')+' · '+description)}>{t('بررسی لغو','Review cancellation')}</button>
          </section>
        })}
        {rows.length>limit && <button type="button" onClick={()=>more(limit+8)}>{t('بیشتر','More')}</button>}
      </>}
    </fieldset>
  </details>
}
