import { useState } from 'react'

type Translate = (fa:string,en:string)=>string
const clean = (s:string) => s.replace(/[^\p{L}\p{Nd} \u200c-]/gu,'').slice(0,24)

export function style(value:unknown){
  const v=(value && typeof value==='object'?value:{}) as Record<string,unknown>
  return {
    name:typeof v.name==='string'?clean(v.name).trim():'',
    tone:v.tone==='formal'||v.tone==='warm'?v.tone:'normal',
    short:v.short===true, emoji:v.emoji===true,
  }
}

export function guidance(p:ReturnType<typeof style>,t:Translate,n:number,m:number,cloud=false){
  const title=p.tone==='formal'?t('لطفاً برنامهٔ خود را وارد کنید','Please enter your plan'):
    p.tone==='warm'?t('بیا با هم برنامه بچینیم!','Let’s plan together!'):t('امروز چه خبر؟','What’s happening today?')
  const count=cloud?t(`آماده ${n} · نیاز به تکمیل ${m}`,`Ready ${n} · Needs details ${m}`):
    t(`باقی‌ماندهٔ امروز ${n} · عقب‌افتاده ${m}`,`Open today ${n} · Overdue ${m}`)
  const hint=cloud?t('ابتدا قسمت‌های مبهم را تکمیل کن.','Resolve missing details first.'):
    t('خرج و برنامه‌ات را در یک پیام بنویس.','Enter an expense and a task in one message.')
  return [title+(p.emoji?' ✨':''),p.short?count:count+' · '+hint]
}

type Props={t:Translate;remaining:number;overdue:number;scope?:string}

export function AssistantStyle(props:Props){
  return <Editor key={props.scope??'guest'} {...props}/>
}

function Editor({t,remaining,overdue,scope}:Props){
  const key='hamrah.style.'+(scope??'guest')
  const [p,set]=useState(()=>{
    try{return style(JSON.parse(localStorage.getItem(key)??'null'))}
    catch{return style(null)}
  })
  const [failed,fail]=useState(false)
  const [open,show]=useState(false)
  const update=(patch:Partial<typeof p>|null)=>{
    const next=patch?{...p,...patch}:style(null)
    set(next)
    try{
      if(patch) localStorage.setItem(key,JSON.stringify(style(next)))
      else localStorage.removeItem(key)
      fail(false)
    }catch{fail(true)}
  }
  const [title,guide]=guidance(p,t,remaining,overdue,!!scope)
  return <>
    <h2 style={{overflowWrap:'anywhere'}}>{p.name.trim()&&<><bdi>{p.name.trim()}</bdi> · </>}{title}</h2>
    <p>{guide}</p>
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
      <button type="button" data-testid="style-reset" className="subtle" onClick={()=>update(null)}>{t('بازنشانی شخصیت','Reset style')}</button>
    </div>}
    {failed&&<p role="alert">{t('ذخیرهٔ تغییرات ممکن نیست.','Cannot save these changes.')}</p>}
  </>
}
