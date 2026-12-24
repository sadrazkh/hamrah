import { useState } from 'react'
import { Changed, useSeen } from './editing'
import { savingsPreview } from '../savingsPreview'
import type { CloudData } from '../sync/cloud'
import { rial, type MoneyCommand } from '../sync/cloud-finance'
import { savings, savingDraft } from '../sync/savings'

type Props={
  cloud:CloudData;disabled:boolean;commands:readonly string[];offline:boolean
  wallets:{id:string;name:string}[];review:(command:MoneyCommand,text:string)=>void
  price:(irr:string)=>string;t:(fa:string,en:string)=>string
  /** Counts finished confirmations and names the record of the last one. */
  saved:{times:number;id:string}
}

export function CloudSavings({cloud,disabled,commands,offline,wallets,review,price,t,saved}:Props){
  const [hidden,hide]=useState<string[]>([])
  const [rials,changeUnit]=useState(false)
  const goals=savings(cloud)
  if(!goals.length)return null
  return <details data-testid="savings">
    <summary>{t('اهداف پس‌انداز','Savings targets')}</summary>
    <label><input type="checkbox" checked={rials} onChange={e=>changeUnit(e.target.checked)}/>
      {t('نمایش ریال','Show rials')}</label>
    {!!hidden.length&&<button onClick={()=>hide([])}>{t('نمایش همه','Show all')}</button>}
    {goals.map(goal=>{
      const view=savingsPreview({targetIrr:goal.target,postedIrr:goal.progress,
        hidden:hidden.includes(goal.id),allocationStale:!goal.active},t('fa','en')==='fa'?'fa':'en',rials?'rial':'toman')
      if(view.status==='hidden')return null
      const wallet=wallets.find(w=>w.id===goal.account)
      const action=goal.binding?'AllocateSaving':'BindSavingGoal'
      return <section className="cloud-stack" key={goal.id}>
        <strong dir="auto">{goal.title}</strong>
        <span>{t('هدف','Target')} · {view.target}</span>
        {!goal.consistent?<small role="alert">{t('حساب را تازه‌سازی کن.','Refresh the account.')}</small>:
          !goal.binding?<small>{t('هنوز به حساب متصل نیست.','No wallet bound yet.')}</small>:<>
        <span>{t('پیشرفت','Progress')} · {view.posted}</span>
        <span>{t('باقی‌مانده','Remaining')} · {view.remaining}</span></>}
        <button onClick={()=>hide([...hidden,goal.id])}>{t('پنهان کردن','Hide')}</button>
        {wallet&&<span>{wallet.name}</span>}
        {!offline&&goal.consistent&&view.canConfirm&&commands.includes(action)&&
          <SavingForm key={goal.id+'/'+!!goal.binding} {...{goal,wallet,wallets,disabled,rials,price,t,saved,
            left:view.remaining,make:(choice,amount)=>savingDraft(cloud,goal.id,choice,amount),
            review:(draft,details)=>review(draft,[goal.title,...details,!goal.binding&&view.target].filter(Boolean).join(' · '))}}/>}
      </section>
    })}
  </details>
}

type FormProps=Pick<Props,'wallets'|'disabled'|'price'|'t'|'saved'> & {
  goal:ReturnType<typeof savings>[number];wallet?:{name:string};rials:boolean;left:string
  make:(choice:string,amount?:string)=>MoneyCommand;review:(command:MoneyCommand,details:(string|undefined)[])=>void
}

// Keeps what was typed while other records of the account change. Only a new version of this goal asks for a decision.
function SavingForm({goal,wallet,wallets,disabled,rials,left,price,t,saved,make,review}:FormProps){
  const [choice,choose]=useState('')
  const [amount,type]=useState('')
  const [unit,measure]=useState(rials?'rial':'toman')
  const [invalid,flag]=useState(false)
  const clear=()=>{choose('');type('');flag(false)}
  const [finished,finish]=useState(saved.times)
  if(finished!==saved.times){
    finish(saved.times)
    if(saved.id===goal.id)clear()
  }
  const {changed,accept}=useSeen(goal.version+'/'+(goal.binding?.version??''),!!choice||!!amount)
  const line=goal.lines.find(l=>l.postingId===choice)
  const account=wallets.find(w=>w.id===choice)
  const gone=!!choice&&!(goal.binding?line:account)
  return <form className="cloud-stack" onSubmit={event=>{
    event.preventDefault()
    if(disabled||changed||gone)return
    try{
      const draft=make(choice,goal.binding?rial(amount,unit==='toman'):undefined)
      flag(false)
      review(draft,line?[wallet?.name,t('تخصیص','Allocate'),line.date,line.label,choice.slice(-8),price(draft.payload.amount)]:
        [account?.name,t('اتصال به حساب','Bind wallet')])
    }catch{flag(true)}
  }}>
    <fieldset disabled={disabled}>
      <label>{goal.binding?t('ردیف سند','Posting'):t('حساب','Wallet')}
        <select required name="choice" value={gone?'':choice} onChange={e=>choose(e.target.value)}>
          <option value="">—</option>
          {goal.binding?goal.lines.map(line=><option key={line.postingId} value={line.postingId}>
            {[line.date,line.label,line.postingId.slice(-8),(line.credit?'−':'+')+price(String(line.capacity))].filter(Boolean).join(' · ')}
          </option>):wallets.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      </label>
      {gone&&<small role="alert">{t('گزینهٔ قبلی دیگر در دسترس نیست. یکی دیگر انتخاب کن.','The earlier choice is no longer available. Choose another one.')}</small>}
      {goal.binding&&<>
        <label>{t('مبلغ مثبت، جهت از سند','Positive amount, direction from posting')}
          <input name="amount" required inputMode="numeric" value={amount} onChange={e=>type(e.target.value)}/></label>
        <select name="unit" aria-label={t('واحد','Unit')} value={unit} onChange={e=>measure(e.target.value)}>
          <option value="toman">{t('تومان','Tomans')}</option>
          <option value="rial">{t('ریال','Rials')}</option>
        </select>
        {!goal.lines.length&&<small>{t('ردیف قابل تخصیص نیست.','No eligible postings.')}</small>}
      </>}
      {changed&&<Changed t={t} accept={accept}><span>{t('باقی‌مانده','Remaining')} · {left}</span></Changed>}
      {invalid&&<small role="alert">{t('مبلغ و ظرفیت را بازبینی کن.','Check amount and capacity.')}</small>}
      <button disabled={changed||!!goal.binding&&!goal.lines.length}>{t('بررسی','Review')}</button>
    </fieldset>
  </form>
}
