import { useState } from 'react'
import { editableTask, nextDay, sameTask, taskTitleLimit, type Task } from '../planning/calendar'
import type { Command } from '../storage/local'
import { DateField } from './DateField'
import { Cancel, Changed, rebase, useSeen } from './editing'

type Props = {
  /** The saved task. Absent once another tab deleted it. */
  task?: Task
  today: string
  t: (fa: string, en: string) => string
  describe: (task: Task) => string
  busy: boolean
  submit: (command: Command, message: string) => void
  close: () => void
}

export function TaskPanel({ task, today, t, describe, busy, submit, close }: Props) {
  // The record this form was started on. It is replaced only when the person accepts a newer one.
  const [before, start] = useState(task)
  const [draft, edit] = useState(before ?? { id: '', title: '', dueDate: '', dueTime: '', done: false })
  const [deleting, ask] = useState(false)
  const next = { ...draft, title: draft.title.trim() }
  const dirty = !before || !sameTask(before, { ...next, done: before.done })
  const { changed, accept } = useSeen(JSON.stringify(task ?? null), dirty, () => {
    if (!task) return
    start(task)
    edit(task)
  })
  const week = [0, 1, 2, 3, 4, 5, 6].reduce(nextDay, today)
  const days = [[today, t('انتقال به امروز', 'Move to today')], [nextDay(today), t('انتقال به فردا', 'Move to tomorrow')],
    [week, t('انتقال به هفتهٔ بعد', 'Move one week ahead')]]
  const blocked = busy || !task || changed || !before
  return <form className="fields" data-testid="task-panel" onSubmit={event => {
    event.preventDefault()
    if (blocked || deleting || !dirty || !editableTask(next, before)) return
    submit({ kind: 'editTask', before, title: next.title, dueDate: next.dueDate, dueTime: next.dueTime },
      before.dueDate !== next.dueDate && before.title.trim() === next.title
        ? t('کار جابه‌جا شد.', 'Task moved.') : t('تغییر کار ذخیره شد.', 'Task updated.'))
  }}>
    <h3>{t('ویرایش کار', 'Edit task')}</h3>
    <label>{t('عنوان کار', 'Task title')}
      <input id="task-title" autoFocus required dir="auto" value={draft.title}
        maxLength={Math.max(taskTitleLimit, before?.title.length ?? 0)}
        onChange={event => edit({ ...draft, title: event.target.value })}/></label>
    <DateField t={t} label={t('تاریخ', 'Date')} required value={draft.dueDate} onChange={dueDate => edit({ ...draft, dueDate })}/>
    <div className="choices" role="group" aria-label={t('انتقال به روز دیگر', 'Move to another day')}>
      {days.map(([day, label]) => <button key={day} type="button" className="secondary" aria-pressed={draft.dueDate === day}
        onClick={() => edit({ ...draft, dueDate: day })}>{label}</button>)}
    </div>
    <label>{t('ساعت تهران، اختیاری', 'Tehran time, optional')}
      <input type="time" value={draft.dueTime} onChange={event => edit({ ...draft, dueTime: event.target.value })}/></label>
    <small>{t('کار مهمان یک‌باره است و نسخهٔ وب برای آن یادآور نمی‌فرستد.',
      'Guest tasks happen once. The web app sends no reminder for them.')}</small>
    {!task ? <p role="alert" className="warning">{t('این کار در جای دیگری حذف شد. نوشتهٔ تو تا بستن این بخش می‌ماند.',
      'This task was deleted elsewhere. What you typed stays until you close this form.')}</p>
      : changed && <Changed t={t} accept={() => {
        if (before) edit(rebase(draft, before, task))
        start(task)
        accept()
      }}><bdi>{describe(task)}</bdi></Changed>}
    {deleting ? <div className="warning" role="alert" data-testid="task-delete-ask">
      <h3 dir="auto">{before?.title}</h3>
      <p>{t('این کار حذف شود؟ دیگر برنمی‌گردد.', 'Delete this task? This cannot be undone.')}</p>
      <button type="button" className="secondary" data-testid="task-delete-confirm" disabled={blocked}
        onClick={() => before && submit({ kind: 'deleteTask', before }, t('کار حذف شد.', 'Task deleted.'))}>
        {t('تأیید حذف کار', 'Confirm deletion')}</button>
      <button type="button" autoFocus onClick={() => ask(false)}>{t('نگه داشتن کار', 'Keep the task')}</button>
    </div> : <>
      <button className="primary" data-testid="task-save" disabled={blocked || !dirty || !editableTask(next, before)}>
        {t('ذخیرهٔ تغییر', 'Save changes')}</button>
      <Cancel t={t} dirty={dirty} close={close}/>
      <button type="button" className="subtle" data-testid="task-delete" disabled={blocked} onClick={() => ask(true)}>
        {t('حذف کار', 'Delete task')}</button>
    </>}
  </form>
}
