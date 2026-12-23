import { useState } from 'react'
import { savingsPreview } from '../savingsPreview'
import type { CloudData } from '../sync/cloud'
import { rial, type MoneyCommand } from '../sync/cloud-finance'
import { savings, savingDraft } from '../sync/savings'

type Props={
  cloud:CloudData;disabled:boolean;commands:readonly string[];offline:boolean
  wallets:{id:string;name:string}[];review:(command:MoneyCommand,text:string)=>void
  price:(irr:string)=>string;t:(fa:string,en:string)=>string
}

export function CloudSavings({cloud,disabled,commands,offline,wallets,review,price,t}:Props){
  const [hidden,hide]=useState<string[]>([])
  const [rials,changeUnit]=useState(false)
  const [invalid,flag]=useState('')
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
          <form className="cloud-stack" key={cloud.revision} onSubmit={event=>{
            event.preventDefault()
            const data=new FormData(event.currentTarget)
            const choice=String(data.get('choice'))
            try{
              const amount=goal.binding?rial(String(data.get('amount')),data.get('unit')==='toman'):undefined
              const draft=savingDraft(cloud,goal.id,choice,amount)
              const line=goal.lines.find(l=>l.postingId===choice)
              const name=wallet?.name??wallets.find(w=>w.id===choice)?.name
              const details=line?[t('تخصیص','Allocate'),line.date,line.label,choice.slice(-8),price(draft.payload.amount)]:
                [t('اتصال به حساب','Bind wallet'),view.target]
              flag('')
              review(draft,[goal.title,name,...details].filter(Boolean).join(' · '))
            }catch{flag(goal.id)}
          }}>
            <fieldset disabled={disabled}>
              <label>{goal.binding?t('ردیف سند','Posting'):t('حساب','Wallet')}
                <select required name="choice" defaultValue="">
                  <option value="">—</option>
                  {goal.binding?goal.lines.map(line=><option key={line.postingId} value={line.postingId}>
                    {[line.date,line.label,line.postingId.slice(-8),(line.credit?'−':'+')+price(String(line.capacity))].filter(Boolean).join(' · ')}
                  </option>):wallets.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </label>
              {goal.binding&&<>
                <label>{t('مبلغ مثبت، جهت از سند','Positive amount, direction from posting')}
                  <input name="amount" required inputMode="numeric"/></label>
                <select name="unit" aria-label={t('واحد','Unit')} defaultValue={rials?'rial':'toman'}>
                  <option value="toman">{t('تومان','Tomans')}</option>
                  <option value="rial">{t('ریال','Rials')}</option>
                </select>
                {!goal.lines.length&&<small>{t('ردیف قابل تخصیص نیست.','No eligible postings.')}</small>}
              </>}
              {invalid===goal.id&&<small role="alert">{t('مبلغ و ظرفیت را بازبینی کن.','Check amount and capacity.')}</small>}
              <button disabled={!!goal.binding&&!goal.lines.length}>{t('بررسی','Review')}</button>
            </fieldset>
          </form>}
      </section>
    })}
  </details>
}
