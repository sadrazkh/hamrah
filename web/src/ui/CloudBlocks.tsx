import { useState } from 'react'
import { applyMove, candidates, createBlock, movable, moveCards, proposeMove } from '../sync/moves'
import type { SeriesScopeProps } from './CloudPlanning'

type Props = Pick<SeriesScopeProps,'cloud'|'t'|'send'|'disabled'|'commands'>

export function CloudBlocks({cloud,t,send,disabled,commands}:Props) {
  const [title,name]=useState('')
  const [day,date]=useState('')
  const [start,begin]=useState('')
  const [end,finish]=useState('')
  const [key,pick]=useState('')
  const [from,earliest]=useState('08:00')
  const [to,latest]=useState('18:00')
  const [invalid,flag]=useState(false)
  const [dismissed,dismiss]=useState<string[]>([])
  const blocks=movable(cloud)
  const selected=blocks.find(b=>b.key===key)
  const options=selected ? candidates(cloud,key,from,to) : null
  const cards=moveCards(cloud,t('fa-IR','en')==='en'?'en':'fa-IR').filter(c=>!dismissed.includes(c.key))
  return <details>
    <summary data-testid="block-open">{t('بازه‌های تقویم و پیشنهاد زمان','Calendar blocks and time suggestions')}</summary>
    {commands.includes('CreateBlock') && <form className="cloud-stack" onSubmit={e=>{
      e.preventDefault()
      if(disabled)return
      try {
        const cmd=createBlock(title,day,start,end)
        flag(false)
        send(cmd,()=>{name('');begin('');finish('')})
      } catch {flag(true)}
    }}>
      <label>{t('عنوان بازه','Block title')}<input required maxLength={240} value={title} onChange={e=>name(e.target.value)}/></label>
      <label>{t('تاریخ میلادی','Gregorian date')}<input type="date" required min="1900-01-01" max="2200-12-31"
        value={day} onChange={e=>date(e.target.value)}/></label>
      <label>{t('شروع به وقت تهران','Start in Tehran')}<input type="time" required value={start} onChange={e=>begin(e.target.value)}/></label>
      <label>{t('پایان به وقت تهران','End in Tehran')}<input type="time" required value={end} onChange={e=>finish(e.target.value)}/></label>
      {invalid && <small role="alert">{t('عنوان و ساعت شروع و پایان را بررسی کن.','Check title and time range.')}</small>}
      <button disabled={disabled}>{t('تأیید و ثبت بازه','Confirm new block')}</button>
    </form>}
    {commands.includes('ProposeMoves') && commands.includes('ApplyProposal') && blocks.length>0 &&
      <div className="cloud-stack">
        <label>{t('انتخاب بازه برای جابه‌جایی','Choose block to move')}
          <select data-testid="block-select" value={selected?key:''} disabled={disabled} onChange={e=>pick(e.target.value)}>
            <option value="">{t('انتخاب بازه','Select block')}</option>
            {blocks.map(b=><option key={b.key} value={b.key}>{b.title} · {b.day} · {b.previous.start}–{b.previous.end} · {b.timeZone}</option>)}
          </select>
        </label>
        {key&&!selected&&<small role="alert">{t('تقویم تغییر کرد. دوباره انتخاب کن.','Calendar changed. Select again.')}</small>}
        {selected&&<>
          <label>{t('زودترین شروع در همین روز','Earliest start on this day')}
            <input type="time" value={from} disabled={disabled} onChange={e=>earliest(e.target.value)}/></label>
          <label>{t('دیرترین پایان در همین روز','Latest end on this day')}
            <input type="time" value={to} disabled={disabled} onChange={e=>latest(e.target.value)}/></label>
          {!options ? <small role="alert">{t('بازه را بررسی کن.','Check the time window.')}</small>
            : !options.length && <small>{t('زمان خالی پیدا نشد.','No free time found.')}</small>}
          {options?.map(o=><button key={o.startAt} disabled={disabled} data-testid="block-preview"
            onClick={()=>send(proposeMove(cloud,key,from,to,o.startAt),()=>pick(''))}>
            {t('ذخیرهٔ پیشنهاد بدون جابه‌جایی','Save preview without moving')} · <bdi>{o.label}</bdi>
          </button>)}
        </>}
      </div>}
    {commands.includes('ApplyProposal') && cards.map(({key,block,impact})=>
      <article key={key} className="cloud-stack" data-testid="block-review">
        <strong dir="auto">{block.title}</strong>
        <bdi>{block.day} · {block.timeZone}</bdi>
        <span>{t('قبلی','Before')} <bdi>{impact.previous}</bdi> · {t('جدید','After')} <bdi>{impact.proposed}</bdi></span>
        <small>{impact.scope} · {impact.reminder} · {t('یادآوری کار تغییری نمی‌کند.','Task reminders stay unchanged.')}</small>
        <button disabled={disabled} onClick={()=>send(applyMove(cloud,key),()=>pick(''))}>
          {t('تأیید همین جابه‌جایی','Confirm this move')}</button>
        <button disabled={disabled} onClick={()=>dismiss(ids=>[...ids,key])}>
          {t('رد در این نمایش','Dismiss for this view')}</button>
      </article>)}
  </details>
}
