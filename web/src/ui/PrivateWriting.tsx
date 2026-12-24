import { useEffect, useState } from 'react'
import type { Space } from '../confirmation/decision'
import { uuid7 } from '../ids'
import { saveWriting, type connect } from '../storage/local'
import { retainedWriting, type Writing } from '../storage/writing'
import { dueLabel } from '../finance/dues'
import { DateField } from './DateField'
import { Cancel, Changed, rebase } from './editing'

type Props = {
  db: Awaited<ReturnType<typeof connect>>
  space: Space
  today: string
  t: (fa: string, en: string) => string
  changed: () => Promise<void>
  /** Tells whether typed text is waiting to be saved. */
  typing: (unsaved: boolean) => void
}

export function PrivateWriting({db, space, today, t, changed, typing}: Props) {
  const [tab, select] = useState<'active'|'hidden'|'trash'>('active')
  const [edit, setEdit] = useState<{previous?: Writing; start: Writing; draft: Writing}>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [purge, setPurge] = useState<string>()
  const saved = retainedWriting(space.writings ?? [])
  const rows = saved.filter(row =>
    tab === 'trash' ? row.trashedAt !== null : row.trashedAt === null && row.hidden === (tab === 'hidden'))
  const draft = edit?.draft
  const fa = t('fa','en') === 'fa'
  const update = (patch: Partial<Writing>) => setEdit(current =>
    current && {...current, draft: {...current.draft, ...patch}})
  const open = (row: Writing, previous?: Writing) => setEdit({previous, start: row, draft: row})
  const create = (journal: boolean) => open({
    id: uuid7(), title: '', body: '', day: journal ? today : null, tags: [], checklist: [],
    hidden: false, trashedAt: null,
  })
  const same = (a?: Writing, b?: Writing) => JSON.stringify(a) === JSON.stringify(b)
  const dirty = !!edit && !same(edit.draft, edit.start)
  // Another tab may save or remove the opened writing. An untouched form follows it. Typed text waits for a decision.
  const stored = edit?.previous && saved.find(row => row.id === edit.previous!.id)
  const elsewhere = !!edit?.previous && !same(stored, edit.previous)
  useEffect(() => { typing(dirty); return () => typing(false) }, [dirty])
  if (elsewhere && !dirty) setEdit(stored && {previous: stored, start: stored, draft: stored})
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
    if (!event.currentTarget.open) setPurge(undefined)
  }}>
    <summary>{t('یادداشت‌ها و ژورنال','Notes and journal')}</summary>
    <small>{t('این نوشته‌ها در فضای مهمان می‌مانند. دستیار و حساب ابری به آن‌ها دسترسی ندارند.',
      'These writings stay in the guest space. The assistant and cloud account cannot access them.')}</small>
    <div className="row">
      <button type="button" disabled={busy || dirty} onClick={() => create(false)}>{t('یادداشت جدید','New note')}</button>
      <button type="button" disabled={busy || dirty} onClick={() => create(true)}>{t('ژورنال جدید','New journal entry')}</button>
    </div>
    {draft && <form className="cloud-stack" onSubmit={event => {
      event.preventDefault()
      if (elsewhere) return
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
        <label className="check"><input type="checkbox" checked={item.done}
          aria-label={[t('انجام شد','Done'), item.text].filter(Boolean).join(' · ')} onChange={event => update({
          checklist: draft.checklist.map((line, i) => i === index ? {...line, done: event.target.checked} : line),
        })}/>{t('انجام شد','Done')}</label>
        <input aria-label={t('متن مورد چک‌لیست','Checklist item')} maxLength={200} value={item.text}
          onChange={event => update({checklist: draft.checklist.map((line, i) =>
            i === index ? {...line, text: event.target.value} : line)})}/>
        <button type="button" aria-label={[t('حذف مورد','Remove item'), item.text].filter(Boolean).join(' · ')}
          onClick={() => update({checklist: draft.checklist.filter((_, i) => i !== index)})}>
          {t('حذف مورد','Remove item')}</button>
      </div>)}
      <button type="button" disabled={draft.checklist.length >= 20} onClick={() =>
        update({checklist: [...draft.checklist, {text:'', done:false}]})}>
        {t('افزودن مورد چک‌لیست','Add checklist item')}</button>
      {elsewhere && dirty && <Changed t={t} accept={() => setEdit(stored ?
        {previous: stored, start: stored, draft: rebase(draft, edit.previous!, stored)} : {start: edit.start, draft})}>
        <span>{stored ? <bdi>{stored.title}</bdi> : t('این نوشته در جای دیگری حذف شد. با ادامه، نوشتهٔ تو تازه ذخیره می‌شود.',
          'This writing was removed elsewhere. Continuing saves yours as a new one.')}</span></Changed>}
      <button type="submit" disabled={busy || elsewhere || !draft.title.trim()}>{t('ذخیرهٔ نوشته','Save writing')}</button>
      <Cancel t={t} dirty={dirty} close={() => setEdit(undefined)}/>
    </form>}
    {error && <p role="alert">{t('نوشته ذخیره نشد. دوباره بررسی کنید.','Writing could not be saved. Check it and try again.')}</p>}
    <label>{t('نمای نوشته‌ها','Writing view')}<select value={tab} disabled={dirty}
      onChange={event => {select(event.target.value as typeof tab); setEdit(undefined); setPurge(undefined)}}>
      <option value="active">{t('فعال','Active')}</option>
      <option value="hidden">{t('پنهان','Hidden')}</option>
      <option value="trash">{t('سطل زباله','Trash')}</option>
    </select></label>
    {dirty && <small>{t('برای کارهای دیگر، اول این نوشته را ذخیره کن یا انصراف بده.', 'Save or cancel this writing before you change another one.')}</small>}
    {rows.map(row => <article key={row.id} className="panel" aria-label={row.title}>
      <strong dir="auto">{row.title}</strong>
      {row.day && <p><bdi>{dueLabel(row.day, fa ? 'persian' : 'gregorian', fa)}</bdi></p>}
      {row.tags.length > 0 && <p dir="auto">{row.tags.join(' · ')}</p>}
      {tab !== 'trash' ? <div className="row">
        <button type="button" disabled={busy || dirty} aria-label={t('باز کردن','Open') + ' · ' + row.title}
          onClick={() => open(row, row)}>{t('باز کردن','Open')}</button>
        <button type="button" disabled={busy || dirty} aria-label={(row.hidden ? t('نمایش دوباره','Show again') : t('پنهان کردن','Hide')) + ' · ' + row.title}
          onClick={() => void save(row, {...row, hidden: !row.hidden})}>
          {row.hidden ? t('نمایش دوباره','Show again') : t('پنهان کردن','Hide')}</button>
        <button type="button" disabled={busy || dirty} aria-label={t('انتقال به سطل','Move to trash') + ' · ' + row.title}
          onClick={() => void save(row, {...row, trashedAt: new Date().toISOString()})}>
          {t('انتقال به سطل','Move to trash')}</button>
      </div> : <div className="row">
        <button type="button" disabled={busy || dirty} aria-label={t('بازیابی','Restore') + ' · ' + row.title}
          onClick={() => void save(row, {...row, trashedAt: null})}>{t('بازیابی','Restore')}</button>
        {purge === row.id ? <button type="button" disabled={busy || dirty} aria-label={t('تأیید حذف دائمی','Confirm permanent removal') + ' · ' + row.title}
          onClick={() => void save(row, undefined)}>
          {t('تأیید حذف دائمی','Confirm permanent removal')}</button> :
          <button type="button" disabled={busy || dirty} aria-label={t('حذف دائمی','Remove permanently') + ' · ' + row.title}
          onClick={() => setPurge(row.id)}>{t('حذف دائمی','Remove permanently')}</button>}
      </div>}
    </article>)}
  </details>
}
