import { useState } from 'react'
import type { Space } from '../confirmation/decision'
import { uuid7 } from '../ids'
import { saveWriting, type connect } from '../storage/local'
import { retainedWriting, type Writing } from '../storage/writing'
import { dueLabel } from '../finance/dues'
import { DateField } from './DateField'

type Props = {
  db: Awaited<ReturnType<typeof connect>>
  space: Space
  today: string
  t: (fa: string, en: string) => string
  changed: () => Promise<void>
}

export function PrivateWriting({db, space, today, t, changed}: Props) {
  const [tab, select] = useState<'active'|'hidden'|'trash'>('active')
  const [edit, setEdit] = useState<{previous?: Writing; draft: Writing}>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [purge, setPurge] = useState<string>()
  const rows = retainedWriting(space.writings ?? []).filter(row =>
    tab === 'trash' ? row.trashedAt !== null : row.trashedAt === null && row.hidden === (tab === 'hidden'))
  const draft = edit?.draft
  const fa = t('fa','en') === 'fa'
  const update = (patch: Partial<Writing>) => setEdit(current =>
    current && {...current, draft: {...current.draft, ...patch}})
  const create = (journal: boolean) => setEdit({draft: {
    id: uuid7(), title: '', body: '', day: journal ? today : null, tags: [], checklist: [],
    hidden: false, trashedAt: null,
  }})
  async function save(previous: Writing | undefined, next: Writing | undefined) {
    if (busy) return
    setBusy(true)
    setError(false)
    try {
      await saveWriting(db, space, previous, next)
      setEdit(undefined)
      setPurge(undefined)
      await changed()
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  return <details onToggle={event => {
    if (!event.currentTarget.open) {setEdit(undefined); setPurge(undefined)}
  }}>
    <summary>{t('یادداشت‌ها و ژورنال','Notes and journal')}</summary>
    <small>{t('این نوشته‌ها در فضای مهمان می‌مانند. دستیار و حساب ابری به آن‌ها دسترسی ندارند.',
      'These writings stay in the guest space. The assistant and cloud account cannot access them.')}</small>
    <div className="row">
      <button type="button" disabled={busy} onClick={() => create(false)}>{t('یادداشت جدید','New note')}</button>
      <button type="button" disabled={busy} onClick={() => create(true)}>{t('ژورنال جدید','New journal entry')}</button>
    </div>
    {draft && <form className="cloud-stack" onSubmit={event => {
      event.preventDefault()
      void save(edit?.previous, {...draft, title: draft.title.trim(), tags: draft.tags.map(tag => tag.trim()).filter(Boolean),
        checklist: draft.checklist.filter(item => item.text.trim())})
    }}>
      <label>{t('عنوان نوشته','Writing title')}<input maxLength={120} required value={draft.title}
        onChange={event => update({title: event.target.value})}/></label>
      {draft.day !== null && <DateField t={t} label={t('تاریخ ژورنال','Journal date')} required value={draft.day}
        onChange={day => update({day})}/>}
      <label>{t('متن نوشته','Writing body')}<textarea rows={4} maxLength={4000} value={draft.body}
        onChange={event => update({body: event.target.value})}/></label>
      <label>{t('برچسب‌ها با ویرگول انگلیسی','Tags separated by commas')}
        <input value={draft.tags.join(',')} maxLength={309}
          onChange={event => update({tags: event.target.value.split(',').slice(0, 10).map(tag => tag.slice(0, 30))})}/></label>
      {draft.checklist.map((item, index) => <div key={index} className="row">
        <label><input type="checkbox" checked={item.done} onChange={event => update({
          checklist: draft.checklist.map((line, i) => i === index ? {...line, done: event.target.checked} : line),
        })}/>{t('انجام شد','Done')}</label>
        <input aria-label={t('متن مورد چک‌لیست','Checklist item')} maxLength={200} value={item.text}
          onChange={event => update({checklist: draft.checklist.map((line, i) =>
            i === index ? {...line, text: event.target.value} : line)})}/>
        <button type="button" onClick={() => update({checklist: draft.checklist.filter((_, i) => i !== index)})}>
          {t('حذف مورد','Remove item')}</button>
      </div>)}
      <button type="button" disabled={draft.checklist.length >= 20} onClick={() =>
        update({checklist: [...draft.checklist, {text:'', done:false}]})}>
        {t('افزودن مورد چک‌لیست','Add checklist item')}</button>
      <button type="submit" disabled={busy || !draft.title.trim()}>{t('ذخیرهٔ نوشته','Save writing')}</button>
      <button type="button" disabled={busy} onClick={() => setEdit(undefined)}>{t('انصراف','Cancel')}</button>
    </form>}
    {error && <p role="alert">{t('نوشته ذخیره نشد. دوباره بررسی کنید.','Writing could not be saved. Check it and try again.')}</p>}
    <label>{t('نمای نوشته‌ها','Writing view')}<select value={tab}
      onChange={event => {select(event.target.value as typeof tab); setEdit(undefined); setPurge(undefined)}}>
      <option value="active">{t('فعال','Active')}</option>
      <option value="hidden">{t('پنهان','Hidden')}</option>
      <option value="trash">{t('سطل زباله','Trash')}</option>
    </select></label>
    {rows.map(row => <article key={row.id} className="panel">
      <strong dir="auto">{row.title}</strong>
      {row.day && <p><bdi>{dueLabel(row.day, fa ? 'persian' : 'gregorian', fa)}</bdi></p>}
      {row.tags.length > 0 && <p dir="auto">{row.tags.join(' · ')}</p>}
      {tab !== 'trash' ? <div className="row">
        <button type="button" disabled={busy} onClick={() => setEdit({previous: row, draft: row})}>{t('باز کردن','Open')}</button>
        <button type="button" disabled={busy} onClick={() => void save(row, {...row, hidden: !row.hidden})}>
          {row.hidden ? t('نمایش دوباره','Show again') : t('پنهان کردن','Hide')}</button>
        <button type="button" disabled={busy} onClick={() => void save(row, {...row, trashedAt: new Date().toISOString()})}>
          {t('انتقال به سطل','Move to trash')}</button>
      </div> : <div className="row">
        <button type="button" disabled={busy} onClick={() => void save(row, {...row, trashedAt: null})}>{t('بازیابی','Restore')}</button>
        {purge === row.id ? <button type="button" disabled={busy} onClick={() => void save(row, undefined)}>
          {t('تأیید حذف دائمی','Confirm permanent removal')}</button> :
          <button type="button" disabled={busy} onClick={() => setPurge(row.id)}>{t('حذف دائمی','Remove permanently')}</button>}
      </div>}
    </article>)}
  </details>
}
