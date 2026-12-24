import { useState } from 'react'

type Translate = (fa:string,en:string)=>string
const clean = (s:string) => s.replace(/[^\p{L}\p{Nd} \u200c-]/gu,'').slice(0,24)

export function style(value:unknown){
  const v=(value && typeof value==='object'?value:{}) as Record<string,unknown>
  return {
    name:typeof v.name==='string'?clean(v.name).trim():'',
    tone:v.tone==='formal'||v.tone==='warm'?v.tone:'normal',
    short:v.short===true, emoji:v.emoji===true,
    language: v.language === 'fa' || v.language === 'en' ? v.language : 'app',
    hideTools: v.hideTools === true,
    hideOverview: v.hideOverview === true,
  }
}

type Style = ReturnType<typeof style>
type Reply = 'clarify' | 'task' | 'expense' | 'income' | 'both' | 'review' | 'saved'
function replyLanguage(p: Style, t: Translate): Translate {
  return p.language === 'app' ? t : (fa, en) => p.language === 'fa' ? fa : en
}

export function assistantReply(p: Style, t: Translate, reply: Reply) {
  const translate = replyLanguage(p, t)
  const labels: Record<Reply, string> = {
    clarify: translate('جزئیات مشخص‌نشده را تکمیل کن.', 'Complete the missing details.'),
    task: translate('کار ثبت شد', 'Task saved'),
    expense: translate('خرید ثبت شد', 'Expense saved'),
    income: translate('درآمد ثبت شد', 'Income saved'),
    both: translate('هر دو مورد ثبت شدند', 'Both items saved'),
    review: translate('پیشنهادها آمادهٔ بررسی‌اند.', 'Suggestions are ready for review.'),
    saved: translate('انتخابت ثبت شد.', 'Your selection was saved.'),
  }
  const prefix = p.short || reply === 'clarify' ? '' : p.tone === 'warm'
    ? translate('انجام شد. ', 'Done. ') : p.tone === 'formal'
      ? translate('به‌روزرسانی همراه. ', 'Hamrah update. ') : ''
  return prefix + labels[reply]
}

const persian = (count: number) => count.toLocaleString('fa-IR')
export function guidance(p:ReturnType<typeof style>,t:Translate,n:number,m:number,cloud=false){
  t = replyLanguage(p, t)
  const title=p.tone==='formal'?t('لطفاً برنامهٔ خود را وارد کنید','Please enter your plan'):
    p.tone==='warm'?t('بیا با هم برنامه بچینیم!','Let’s plan together!'):t('امروز چه خبر؟','What’s happening today?')
  const count=cloud?t(`آماده ${persian(n)} · نیاز به تکمیل ${persian(m)}`,`Ready ${n} · Needs details ${m}`):
    t(`باقی‌ماندهٔ امروز ${persian(n)} · عقب‌افتاده ${persian(m)}`,`Open today ${n} · Overdue ${m}`)
  const hint=cloud?t('ابتدا قسمت‌های مبهم را تکمیل کن.','Resolve missing details first.'):
    t('خرج و برنامه‌ات را در یک پیام بنویس.','Enter an expense and a task in one message.')
  return [title+(p.emoji?' ✨':''),p.short?count:count+' · '+hint]
}

export function useAssistantStyle(scope = 'guest') {
  const key='hamrah.style.'+scope
  const [p,set]=useState(()=>{
    try{return style(JSON.parse(localStorage.getItem(key)??'null'))}
    catch{return style(null)}
  })
  const [failed,fail]=useState(false)
  const update=(patch:Partial<typeof p>|null)=>{
    const next=patch?{...p,...patch}:style(null)
    set(next)
    try{
      if(patch) localStorage.setItem(key,JSON.stringify(style(next)))
      else localStorage.removeItem(key)
      fail(false)
    }catch{fail(true)}
  }
  return { p, failed, update }
}

type Props = { t: Translate; remaining: number; overdue: number; cloud?: boolean;
  settings: ReturnType<typeof useAssistantStyle> }

export function AssistantStyle({t,remaining,overdue,cloud,settings}: Props){
  const {p,failed,update}=settings
  const [open,show]=useState(false)
  const [title,guide]=guidance(p,t,remaining,overdue,cloud)
  return <>
    <h2 style={{overflowWrap:'anywhere'}}>{p.name.trim()&&<><bdi>{p.name.trim()}</bdi> · </>}
      <bdi lang={p.language === 'app' ? undefined : p.language}>{title}</bdi></h2>
    {!p.hideOverview && <p dir="auto" lang={p.language === 'app' ? undefined : p.language}>{guide}</p>}
    <button type="button" className="subtle" style={{background:'#e8f1eb'}} aria-expanded={open}
      data-testid="style-open" onClick={()=>show(!open)}>{t('شخصیت دستیار','Assistant style')}</button>
    {open&&<div className="compose cloud-stack">
      <small>{t('تنها برای این فضا در این مرورگر','Only for this space in this browser')}</small>
      <label>{t('نام دستیار','Assistant name')}
        <input dir="auto" maxLength={24} value={p.name} data-testid="style-name" onChange={e=>update({name:clean(e.target.value)})}/>
      </label>
      <label>{t('لحن','Tone')}
        <select value={p.tone} data-testid="style-tone" onChange={e=>update({tone:e.target.value})}>
          <option value="normal">{t('معمولی','Neutral')}</option>
          <option value="warm">{t('صمیمی','Friendly')}</option>
          <option value="formal">{t('رسمی','Formal')}</option>
        </select>
      </label>
      <label><input style={{display:'inline',width:'auto',verticalAlign:'middle'}} type="checkbox"  checked={p.short} onChange={()=>update({short:!p.short})}/> {t('پاسخ کوتاه','Brief replies')}</label>
      <label><input style={{display:'inline',width:'auto',verticalAlign:'middle'}} type="checkbox"  checked={p.emoji} onChange={()=>update({emoji:!p.emoji})}/> {t('شکلک','Emoji')}</label>
      <label>{t('زبان پاسخ دستیار','Assistant reply language')}
        <select value={p.language} data-testid="style-language" onChange={e=>update({language:e.target.value})}>
          <option value="app">{t('همان زبان برنامه','Match app language')}</option>
          <option value="fa">فارسی</option>
          <option value="en">English</option>
        </select>
      </label>
      <label><input type="checkbox" checked={p.hideTools} onChange={e=>update({hideTools:e.target.checked})}/>
        {cloud ? t('پنهان کردن ابزارهای ورودی اختیاری','Hide optional input tools') : t('پنهان کردن پیام نمونه','Hide example input')}</label>
      <label><input type="checkbox" checked={p.hideOverview} onChange={e=>update({hideOverview:e.target.checked})}/>
        {t('پنهان کردن خلاصهٔ دستیار','Hide assistant summary')}</label>
      <button type="button" data-testid="style-reset" className="subtle" onClick={()=>update(null)}>{t('بازنشانی شخصیت','Reset style')}</button>
    </div>}
    {failed&&<p role="alert">{t('ذخیرهٔ تغییرات ممکن نیست.','Cannot save these changes.')}</p>}
  </>
}
