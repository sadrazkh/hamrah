import { useState, useMemo } from 'react'
import { localDay } from '../planning/calendar'
import { rial, type MoneyCommand } from '../sync/cloud-finance'
import { modes, policyCommand, rangeFor, report, validDay, type Policy } from '../sync/finance-report'
import type { CloudData } from '../sync/cloud'
import { MonthlyBudget } from './MonthlyBudget'
import { budgetScope } from '../sync/budget'

type Text = {t:(fa:string,en:string)=>string; price:(amount:string)=>string}

export function FinanceReport({cloud,t,price,ownerId}:Text & {cloud:CloudData;ownerId:string}) {
  const fa = t('fa','en') === 'fa'
  const [period, choose] = useState('month')
  const [custom, change] = useState(() => rangeFor('month', fa))
  const range = period === 'custom' ? custom : rangeFor(period,fa)
  const {start, end} = range
  const scope = budgetScope(ownerId,cloud.workspaceId)
  const data = useMemo(() => validDay(start) && validDay(end) && start <= end ?
    report(cloud,{start,end}) : null, [cloud,start,end])
  const fmt = new Intl.DateTimeFormat(fa ? 'fa-IR-u-ca-persian' : 'en-US',{dateStyle:'medium',timeZone:'UTC'})
  return <section className="cloud-stack cloud-target" data-testid="report-summary">
    <label>{t('بازه گزارش','Report period')}
      <select value={period} data-testid="report-period" onChange={e=>choose(e.target.value)}>
        <option value="month">{t('از ابتدای ماه شمسی','Month to date')}</option>
        <option value="previous">{t('ماه شمسی قبل','Previous month')}</option>
        <option value="year">{t('از ابتدای سال شمسی','Year to date')}</option>
        <option value="all">{t('همهٔ تاریخ‌ها','All dates')}</option>
        <option value="custom">{t('انتخاب تاریخ میلادی','Custom dates')}</option>
      </select>
    </label>
    {period === 'custom' && (['start','end'] as const).map(key=><label key={key}>
      {key === 'start' ? t('از','From') : t('تا','Through')}
      <input type="date" min="1900-01-01" max="2200-12-31" data-testid={'report-'+key}
        value={custom[key]} onChange={e=>change({...custom,[key]:e.target.value})}/>
    </label>)}
    {!data ? <small role="alert">{t('بازه را بررسی کن.','Check both dates.')}</small> : <>
      {period !== 'all' && <small>{fmt.format(new Date(range.start))} – {fmt.format(new Date(range.end))}</small>}
      <span>{t('درآمد','Income')} · {price(String(data.income))}</span>
      <span>{t('هزینه','Expenses')} · {price(String(data.expense))}</span>
      <strong data-testid="report-net">{t('خالص درآمد پس از هزینه','Income less expenses')} · {price(String(data.net))}</strong>
      <small>{t('ماندهٔ اولیه، اصل وام و مبلغ انتقال در درآمد و هزینه نیست. کارمزد هزینه است.',
        'Income and expenses exclude openings, loan principal and transfer principal. Fees count as expenses.')}</small>
      {period === 'month' && <MonthlyBudget key={scope} {...{cloud,scope,t,price}} groups={data.groups}/>}
      {!!data.groups.length && <strong>{t('به تفکیک دسته','By category')}</strong>}
      {data.groups.map(([id,g])=><span key={id}>{g.kind === 'income' ? t('درآمد','Income') : t('هزینه','Expense')} ·
        {' '}<bdi>{g.name}</bdi> · {price(String(g.amount))}</span>)}
      {!!data.movement.length && <strong>{t('خالص گردش حساب‌ها','Account movement')}</strong>}
      {data.movement.map(w=><span key={w.id}><bdi>{w.name}</bdi> · {price(String(w.amount))}
        {w.day && <small> · {t('کمترین ماندهٔ منفی پایان روز','Lowest negative day-end balance')} ·
          {' '}{price(String(w.low))} · {fmt.format(new Date(w.day))}</small>}
      </span>)}
    </>}
  </section>
}

export function FinancePolicy({name, policy, disabled, close, review, t, price}: Text & {
  name:string; policy:Policy; disabled:boolean; close:()=>void; review:(draft:MoneyCommand,summary:string)=>void
}) {
  const [unknown, setUnknown] = useState(policy.unknown)
  const [negative, setNegative] = useState(policy.negative)
  const [opening, setOpening] = useState('')
  const [date, setDate] = useState(() => localDay(new Date(), 'Asia/Tehran'))
  const irr = opening.trim() ? rial(opening,false,true) : undefined
  const label = (v:string) => v==='warn' ? t('هشدار و تأیید','Warn and confirm')
    : v==='block' ? t('جلوگیری از ثبت','Block') : t('اجازه بدون هشدار','Allow without warning')
  const issue = opening.trim() && (irr === undefined || !validDay(date))
  const same = negative===policy.negative && unknown===policy.unknown && !irr
  return <form className="cloud-stack cloud-target" onSubmit={e=>{
    e.preventDefault()
    if (issue || same || disabled) return
    const summary = [name,t('مانده نامعلوم','Unknown balance'),label(unknown),t('مانده منفی','Negative balance'),label(negative),
      irr && t('مانده اولیه قطعی','Final opening'), irr && price(irr), irr && date].filter(Boolean).join(' · ')
    review(policyCommand(policy,unknown,negative,irr,irr ? date : undefined),summary)
  }}>
    <strong dir="auto">{name}</strong>
    {(['unknown','negative'] as const).map(key=><label key={key}>
      {key==='unknown' ? t('مانده نامعلوم','Unknown balance') : t('مانده منفی','Negative balance')}
      <select data-testid={'finance-policy-'+key} value={key==='unknown' ? unknown : negative}
        onChange={e=>(key==='unknown' ? setUnknown : setNegative)(e.target.value)}>
        {modes.map(m=><option key={m} value={m}>{label(m)}</option>)}
      </select>
    </label>)}
    {!policy.known && <>
      <label>{t('مانده اولیه به ریال، اختیاری و فقط یک بار','Opening IRR, optional and set once')}
        <input data-testid="finance-opening" value={opening} inputMode="numeric" onChange={e=>setOpening(e.target.value)}/>
      </label>
      {!!opening.trim() && <label>{t('تاریخ میلادی مانده اولیه','Opening date')}
        <input type="date" data-testid="finance-opening-date" value={date} onChange={e=>setDate(e.target.value)}/></label>}
      {issue && <small role="alert">{t('مبلغ و تاریخ را بررسی کن.','Check amount and date.')}</small>}
    </>}
    <button className="primary" data-testid="finance-policy-review" disabled={disabled || !!issue || same}>{t('بررسی','Review')}</button>
    <button className="subtle" type="button" onClick={close}>{t('انصراف','Cancel')}</button>
  </form>
}
