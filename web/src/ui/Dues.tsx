import { useMemo, useState } from 'react'
import { digits, money, assess, paid, type Entry, type Wallet, type Unit } from '../finance/money'
import { dueLabel, schedule, type Plan } from '../finance/dues'
import type { Space } from '../confirmation/decision'
import type { Command } from '../storage/local'
import { uuid7 } from '../ids'
import { guestDueScope } from '../finance/due-alerts'
import { DueAlerts } from './DueAlerts'
import { DateField } from './DateField'
import { validDay } from '../planning/calendar'
import { DueDates } from './DueDates'
import { Cancel } from './editing'

type Props = {
  t: (fa:string, en:string) => string
  price: (irr:string|bigint) => string
  today: string
  space: Space
  entries: Entry[]
  disabled: boolean
  run: (cmd: Command, message: string) => Promise<boolean|undefined>
}

export function Dues({t,price,today,space,entries,disabled,run}: Props) {
  const [adding,setAdding] = useState(false)
  const [type,setType] = useState<Plan['type']>('installment')
  const [title,setTitle] = useState('')
  const [amount,setAmount] = useState('')
  const [unit,setUnit] = useState<Unit>('toman')
  const [first,setFirst] = useState(today)
  const [count,setCount] = useState('12')
  const [missing,setMissing] = useState<Plan['missing']>('last')
  const [chosen,setChosen] = useState<Plan['calendar']>()
  const [wallet,setWallet] = useState<Wallet>('bank')
  const [review,setReview] = useState<{id:string; day:string; cancel:boolean}>()
  const [limit,setLimit] = useState(5)
  const fa = t('fa','en') === 'fa'
  const calendar = chosen ?? (fa ? 'persian' : 'gregorian')
  const labels = {
    installment:t('قسط','Installment'), check:t('چک پرداختی','Outgoing check'), rent:t('اجاره','Rent'),
  }
  const shown = (day: string) => dueLabel(day, fa ? 'persian' : 'gregorian', fa)
  const dues = space.dues ?? []
  const name = (d: (typeof dues)[number]) => `${d.title} ${d.number}/${d.count}`
  const alertSlots = useMemo(() => (space.dues ?? []).map(due =>
    ({id: due.id, day: due.day, version: '1'})), [space.dues])
  const urgent = dues.filter(d => d.day <= today).length
  // The form stays open while other records change. The warning below always uses the current balance.
  const due = review && dues.find(d => d.id === review.id)
  const warning = due && assess(space.accounts[wallet], paid(entries,wallet), due.irr)
  const parsed = money(amount,unit)
  const plan: Plan = {type,title:title.trim(),irr:'irr' in parsed ? parsed.irr : '',first,
    count:type === 'check' ? 1 : /^\d{1,3}$/.test(digits(count)) ? Number(digits(count)) : 0, missing, calendar}
  let dates:string[] = []
  if (adding) {
    try { dates = schedule(plan) } catch { /* incomplete input */ }
  }
  const back = <button type="button" onClick={()=>setReview(undefined)}>{t('برگشت','Back')}</button>
  return <details className="fields" data-testid="dues">
    <summary style={{cursor:'pointer',paddingBlock:8}}>
      {t('اقساط، چک و اجاره','Installments, checks & rent')}
      {urgent > 0 && <strong> · {urgent} {t('سررسید شده','due')}</strong>}
    </summary>
    <small>{t('برنامه‌ها محلی‌اند و در پشتیبان ذخیره می‌شوند. فقط پرداخت‌های ثبت‌شده به سوابق می‌روند.',
      'Local schedules are included in backups. Only recorded payments enter your history.')}</small>
    <DueAlerts key={space.id} scope={guestDueScope(space.id)} slots={alertSlots} t={t} canEdit={!disabled}/>
    <fieldset style={{border:0,padding:0,marginBlock:10,minWidth:0}} disabled={disabled}>
      {adding ? <>
        <label>{t('نوع تعهد','Obligation')}
          <select value={type} onChange={e=>setType(e.target.value as Plan['type'])}>
            {Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>{t('عنوان پرداخت','Payment title')}
          <input value={title} maxLength={100} onChange={e=>setTitle(e.target.value)}/>
        </label>
        <div className="row">
          <label>{t('مبلغ هر نوبت','Amount each')}
            <input inputMode="numeric" value={amount} onChange={e=>setAmount(e.target.value)}/>
          </label>
          <label>{t('واحد','Unit')}
            <select value={unit} onChange={e=>setUnit(e.target.value as Unit)}>
              <option value="toman">{t('تومان','Toman')}</option><option value="rial">{t('ریال','Rial')}</option>
            </select>
          </label>
        </div>
        <DateField t={t} label={t('اولین سررسید','First due date (Gregorian)')} value={first} onChange={setFirst}/>
        {type !== 'check' && <>
          <label>{t('تعداد پرداخت ماهانه (۱ تا ۱۲۰)','Monthly payments (1–120)')}
            <input inputMode="numeric" value={count} onChange={e=>setCount(e.target.value)}/>
          </label>
          <label>{t('تقویم تکرار','Recurrence calendar')}
            <select value={calendar} onChange={e=>setChosen(e.target.value as Plan['calendar'])}>
              <option value="persian">{t('شمسی','Persian')}</option>
              <option value="gregorian">{t('میلادی','Gregorian')}</option>
            </select>
          </label>
          <label>{t('اگر روز در ماه نبود','Missing day')}
            <select value={missing} onChange={e=>setMissing(e.target.value as Plan['missing'])}>
              <option value="last">{t('آخرین روز ماه','Last day')}</option>
              <option value="skip">{t('رد کردن ماه','Skip month')}</option>
            </select>
          </label>
        </>}
        {dates.length ? <>
          <p>{dates.length} × {price(plan.irr)}
            <br/>{t('جمع','Total')} {price(BigInt(plan.irr)*BigInt(plan.count))}</p>
          <DueDates days={dates} calendar={calendar} t={t}/></>
          : <p>{t('عنوان، مبلغ مثبت، تاریخ و تعداد را بررسی کن.','Check title, positive amount, date and count.')}</p>}
        <button className="primary full" disabled={!dates.length} onClick={async ()=>{
          if (await run({kind:'schedule',plan},t('سررسیدها ذخیره شدند.','Schedule saved.'))) setAdding(false)
        }}>{t('ذخیره بدون ثبت هزینه','Schedule without spending')}</button>
        <Cancel t={t} dirty={!!title.trim() || !!amount.trim()} close={()=>setAdding(false)}/>
      </> : due && warning ? <>
        <h4 dir="auto" style={{overflowWrap:'anywhere'}}>{due.title} · {labels[due.type]} {due.number}/{due.count}</h4>
        <p><bdi>{shown(due.day)}</bdi> · {price(due.irr)}</p>
        {review?.cancel ? <>
          <p>{t('کدام سررسید حذف شود؟ هزینه‌های قبلی باقی می‌مانند.',
            'Which dates should be removed? Past expenses stay in history.')}</p>
          <button className="secondary full" onClick={()=>run({kind:'cancelDue',id:due.id},t('سررسید حذف شد.','Date removed.'))}>
            {t('فقط همین نوبت','Only this date')}</button>
          <button className="secondary full" onClick={()=>run({kind:'cancelPlan',planId:due.planId},t('برنامه لغو شد.','Plan canceled.'))}>
            {t('حذف سررسیدهای باقیمانده','Remove unpaid dates')}</button>
        </> : <>
          <label>{t('حساب پرداخت','Paying account')}
            <select value={wallet} onChange={e=>setWallet(e.target.value as Wallet)}>
              <option value="bank">{t('کارت بانکی','Bank card')}</option><option value="wallet">{t('کیف پول','Wallet')}</option>
            </select>
          </label>
          <DateField t={t} label={t('تاریخ پرداخت','Payment date')} required max={today} value={review!.day}
            onChange={day=>setReview({...review!,day})}/>
          <p>{t('هزینه در دستهٔ سایر ثبت می‌شود.','The expense is recorded under Other.')}</p>
          {warning.policy !== 'allow' && <p className="warning" role="alert">
            {warning.code === 'balance.unknown' ? t('مانده نامشخص است.','Balance unknown.') : t('مانده منفی می‌شود.','Balance would be negative.')}
            {warning.policy === 'block' && t(' ثبت مجاز نیست.',' Saving is blocked.')}
          </p>}
          <button className="primary full" disabled={warning.policy === 'block' || !validDay(review!.day) || review!.day > today} onClick={()=>run({
            kind:'settle',id:due.id,day:review!.day,wallet,operationId:uuid7(),approve:warning.policy==='warn',
          },t('پرداخت ثبت شد.','Payment recorded.'))}>
            {warning.policy === 'warn' ? t('با وجود هشدار، پرداخت را ثبت کن','Record payment despite warning')
              : t('تأیید پرداخت انجام‌شده','Confirm actual payment')}</button>
        </>}
        {back}
      </> : <>
        <button className="secondary full" onClick={()=>{
          setAdding(true);setFirst(today);setTitle('');setAmount('');setReview(undefined)
        }}>{t('برنامهٔ پرداخت جدید','New payment schedule')}</button>
        {dues.slice(0,limit).map(d=><div key={d.id} className="record" role="group"
          aria-label={[name(d),d.day<today&&t('معوق','Overdue'),shown(d.day),price(d.irr)].filter(Boolean).join(' · ')}>
          <div className="grow">
            <strong dir="auto">{d.title}</strong> · {labels[d.type]} {d.number}/{d.count}
            <small>{d.day<today ? t('معوق','Overdue') : d.day===today ? t('امروز','Today') : ''} <bdi>{shown(d.day)}</bdi> · {price(d.irr)}</small>
          </div>
          <div>
            <button className="secondary" aria-label={t('بررسی','Review')+' · '+name(d)} onClick={()=>setReview({id:d.id,day:today,cancel:false})}>
              {t('بررسی','Review')}</button>
            <button style={{display:'block'}} aria-label={t('لغو برنامه','Cancel plan')+' · '+name(d)} onClick={()=>setReview({id:d.id,day:today,cancel:true})}>
              {t('لغو برنامه','Cancel plan')}</button>
          </div>
        </div>)}
        {dues.length>limit && <button onClick={()=>setLimit(limit+10)}>{t('سررسیدهای بیشتر','Show more dates')}</button>}
      </>}
    </fieldset>
  </details>
}
