import { useEffect, useMemo, useState } from 'react'
import { budgetProgress, expenseCategories, saveBudget } from '../sync/budget'
import { rial } from '../sync/cloud-finance'
import type { CloudData } from '../sync/cloud'
import type { report } from '../sync/finance-report'

type Props = {
  cloud: CloudData; scope: string; groups: ReturnType<typeof report>['groups']
  t:(fa:string,en:string)=>string; price:(amount:string)=>string
}

export function MonthlyBudget({cloud,scope,groups,t,price}: Props) {
  const categories = useMemo(()=>expenseCategories(cloud,groups),[cloud,groups])
  const [editing, edit] = useState(false)
  const [selection, select] = useState('')
  const [amount, type] = useState('')
  const [unit, choose] = useState('toman')
  const [refresh, reload] = useState(0)
  const [error, fail] = useState(false)
  const limits = useMemo(()=>{
    try {
      const saved = new Map<string,string>()
      for (const {id} of categories) {
        const value = localStorage.getItem(scope + id)
        if (value && rial(value,false) === value) saved.set(id,value)
      }
      return saved
    } catch { return undefined }
  },[categories,scope,refresh])
  useEffect(()=>{
    const changed = (event:StorageEvent)=>{
      if (!event.key || event.key.startsWith(scope)) reload(n=>n+1)
    }
    window.addEventListener('storage',changed)
    return ()=>window.removeEventListener('storage',changed)
  },[scope])
  const limit = rial(amount,unit === 'toman')
  const valid = categories.some(row=>row.id === selection)
  function write(id:string,value?:string) {
    try {
      saveBudget(localStorage,scope,id,value)
      fail(false); reload(n=>n+1); edit(false); type('')
    } catch { fail(true) }
  }
  function open(id:string) {
    const cap = limits?.get(id)
    const toman = !cap || cap.endsWith('0')
    select(id); choose(toman ? 'toman' : 'rial')
    type(cap ? toman ? cap.slice(0,-1) : cap : '')
    edit(true)
  }
  if (!categories.length) return null
  const warning = t('دسترسی به فضای ذخیرهٔ مرورگر را بررسی کن.','Check browser storage access.')
  return <section className="cloud-stack" data-testid="budget">
    <strong>{t('بودجهٔ ماهانه','Monthly budgets')}</strong>
    {!limits || error ? <small role="alert">{warning}</small> : null}
    {!!limits && categories.map(({id,name,spent})=>{
      const cap = limits.get(id)
      if (!cap) return null
      const {state,percent,remaining} = budgetProgress(spent,BigInt(cap))
      return <div key={id} className="cloud-stack" data-testid="budget-row">
        <span><bdi>{name}</bdi> · {price(String(spent))} / {price(cap)} · {String(percent)}%</span>
        <progress aria-label={name} max={100} value={Number(percent > 100n ? 100n : percent)}/>
        <small role="status" data-testid={'budget-'+state}>
          {state === 'over' ? t('بیش از سقف','Over budget')+' · '+price(String(-remaining)) :
            state === 'reached' ? t('سقف بودجه پر شد','Limit reached') :
            (state === 'near' ? t('نزدیک سقف · ','Near limit · ') : '')+
              t('باقی‌مانده','Remaining')+' · '+price(String(remaining))}
        </small>
        <div className="row">
          <button type="button" className="subtle" onClick={()=>open(id)}>{t('ویرایش','Edit')}</button>
          <button type="button" className="subtle" data-testid="budget-remove"
            onClick={()=>{ if (window.confirm(t('سقف این دسته حذف شود؟','Remove this category limit?'))) write(id) }}>
            {t('حذف سقف','Remove limit')}
          </button>
        </div>
      </div>
    })}
    {limits && !editing && limits.size < categories.length &&
      <button type="button" data-testid="budget-new" className="subtle"
        onClick={()=>open(categories.find(c=>!limits.has(c.id))!.id)}>{t('تعیین سقف دسته','Set category limit')}</button>}
    {limits && editing && <form className="cloud-stack" onSubmit={e=>{
      e.preventDefault()
      if (valid && limit) write(selection,limit)
    }}>
      <small>{t('این سقف هر ماه تکرار می‌شود و فقط در همین مرورگر می‌ماند. هشدار در گزارش از ۸۰٪ شروع می‌شود.',
        'Repeats monthly on this browser only. Report warnings start at 80%.')}</small>
      <label>{t('دستهٔ هزینه','Expense category')}
        <select data-testid="budget-category" value={valid ? selection : ''} onChange={e=>open(e.target.value)}>
          {!valid && <option value="" disabled>{t('انتخاب دسته','Choose category')}</option>}
          {categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label>{t('واحد','Unit')}
        <select data-testid="budget-unit" value={unit} onChange={e=>choose(e.target.value)}>
          <option value="toman">{t('تومان','Toman')}</option><option value="rial">{t('ریال','IRR')}</option>
        </select>
      </label>
      <label>{t('سقف ماهانه','Monthly limit')}
        <input data-testid="budget-limit" required dir="ltr" inputMode="numeric" maxLength={19}
          value={amount} onChange={e=>type(e.target.value)}/>
      </label>
      {amount && <small>{limit ? price(limit) : t('عدد صحیح مثبت وارد کن.','Enter a positive whole amount.')}</small>}
      <button type="submit" className="primary" data-testid="budget-save" disabled={!valid || !limit}>
        {t('ذخیره در مرورگر','Save in browser')}
      </button>
      <button type="button" className="subtle" onClick={()=>edit(false)}>{t('انصراف','Cancel')}</button>
    </form>}
  </section>
}
