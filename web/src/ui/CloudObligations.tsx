import { useState } from 'react'
import { obligations, obligationDraft } from '../sync/obligations'
import { rial, type MoneyCommand } from '../sync/cloud-finance'
import type { CloudData } from '../sync/cloud'
import { Changed } from './editing'

type Account={id:string;name:string}
type Props={cloud:CloudData;t:(fa:string,en:string)=>string;price:(s:string)=>string;disabled:boolean
  wallets:Account[];categories:Account[];review:(d:MoneyCommand,s:string)=>void}

export function CloudObligations({cloud,t,price,disabled,wallets,categories,review}:Props){
  const rows=obligations(cloud)
  // The obligation as it was when the user chose it. Typed amounts stay bound to that version.
  const [row,choose]=useState<(typeof rows)[number]>()
  const [typed,type]=useState(false)
  const [error,invalid]=useState(false)
  const current=row&&rows.find(x=>x.id===row.id)
  const changed=!!row&&current?.version!==row.version
  if(changed&&!typed)choose(current)
  const lend=t('قرض دادم','Lend'),borrow=t('قرض گرفتم','Borrow')
  const cash=t('نقد یا انتقال','Cash or transfer'),check=t('چک وصول شده','Cleared check')
  const fee=t('کارمزد','Fee'),interest=t('بهره','Interest')
  const options=(list:Account[])=>list.map(x=><option key={x.id} value={x.id}>{x.name}</option>)
  const wallet=(key:unknown)=>wallets.find(w=>w.id===key)?.name
  const charge=(key:string,label:string)=><label>{label}
    <input name={key} inputMode="numeric"/>
    <select name={key+'CategoryId'} aria-label={label+' · '+t('دسته','Category')}>
      <option value="">—</option>{options(categories)}
    </select>
  </label>
  return <details>
    <summary>{t('طلب و وام','Receivables and loans')}</summary>
    <fieldset disabled={disabled} className="cloud-stack">
      <select aria-label={t('قرارداد','Obligation')} value={row?.id??''} onChange={e=>{
        choose(rows.find(x=>x.id===e.target.value));type(false);invalid(false)}}>
        <option value="">{t('ثبت جدید','New')}</option>
        {rows.map(x=><option key={x.id} value={x.id}>{x.title} · {x.borrowing?borrow:lend} · {price(x.outstanding)}</option>)}
      </select>
      {row?.outstanding!=='0' && <form key={row?.id??''} className="cloud-stack" onInput={()=>type(true)} onSubmit={event=>{
        event.preventDefault()
        if(changed)return
        const data=new FormData(event.currentTarget)
        const fields:Record<string,string>={}
        for(const [k,v] of data.entries()) if(v) fields[k]=String(v)
        for(const k of ['amount','fee','interest']) if(fields[k]) fields[k]=rial(fields[k],fields.unit==='toman')??'invalid'
        try {
          const draft=obligationDraft(fields,row)
          const action=row?(row.borrowing?t('بازپرداخت','Repay'):t('دریافت','Collect')):fields.kind==='borrowing'?borrow:lend
          const total=String(BigInt(fields.amount)+BigInt(fields.fee??0)+BigInt(fields.interest??0))
          review(draft,[action,row?.title??fields.title,wallet(fields.accountId),price(fields.amount),
            row && (fields.method==='cash'?cash:check),
            ...['fee','interest'].filter(k=>fields[k]).map(k=>[k==='fee'?fee:interest,price(fields[k]),
              categories.find(c=>c.id===fields[k+'CategoryId'])?.name].join(' ')),
            t('جمع','Total')+' '+price(total)].filter(Boolean).join(' · '))
        } catch {invalid(true)}
      }}>
        {!row && <>
          <select name="kind" required aria-label={t('نوع','Type')}><option value="">—</option>
            <option value="receivable">{lend}</option><option value="borrowing">{borrow}</option></select>
          <label>{t('عنوان','Title')}<input name="title" required maxLength={120}/></label>
        </>}
        <label>{t('حساب','Wallet')}<select name="accountId" required><option value="">—</option>{options(wallets)}</select></label>
        <label>{t('اصل مبلغ','Principal')}<input name="amount" required inputMode="numeric"/></label>
        <select name="unit" aria-label={t('واحد همهٔ مبالغ','Unit for all amounts')}>
          <option value="toman">{t('تومان','Toman')}</option><option value="irr">{t('ریال','IRR')}</option>
        </select>
        {row && <select required name="method" aria-label={t('روش تسویه','Method')}>
          <option value="">—</option><option value="cash">{cash}</option><option value="clearedCheck">{check}</option>
        </select>}
        {row?.borrowing && <>{charge('fee',fee)}{charge('interest',interest)}</>}
        {error && <p role="alert">{t('مبلغ، مانده و دسته‌های مجزا را بررسی کنید.','Check amounts, outstanding principal and distinct categories.')}</p>}
        {changed && <Changed t={t} accept={current&&current.outstanding!=='0'?()=>choose(current):undefined}>
          {current&&<bdi>{t('مانده','Outstanding')} · {price(current.outstanding)}</bdi>}
        </Changed>}
        <button disabled={changed}>{t('بررسی','Review')}</button>
      </form>}
      {!changed && row?.reversible.map(x=>{
        const entryId=String(x.entryId)
        const day=String(cloud.rows.get('entry/'+entryId)?.value?.businessDate??'')
        const summary=[t('برگشت سند','Reverse'),row.title,day,'#'+x.obligationVersion,wallet(x.accountId),
          x.method==='clearedCheck'?check:cash,price(String(x.amount)),fee+' '+price(String(x.fee)),
          interest+' '+price(String(x.interest))].join(' · ')
        return <button key={entryId} type="button" onClick={()=>review(obligationDraft({entryId},row),summary)}>{summary}</button>
      })}
    </fieldset>
  </details>
}
