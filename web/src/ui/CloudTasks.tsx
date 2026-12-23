import { useState } from 'react'
import { Circle, CircleCheck, CalendarClock, Trash2 } from 'lucide-react'
import type { Pending } from '../sync/outbox'
import { Problem, toggleOccurrence, type Access, type Api, type CloudData } from '../sync/cloud'
import { calendarVersion, editTask, listTrash, type TaskEdit, type TrashPage } from '../sync/cloud-tasks'
import { Changed } from './editing'

type Props = {
  offline: boolean; outbox: Pending[]; stage: (target: TaskEdit | string, done: () => void) => void
  api: Api; cloud: CloudData; access: Access; busy: boolean; blocked: boolean; source: string
  run: (action: () => Promise<void>) => Promise<unknown>; commands: readonly string[]
  setCloud: (cloud?: CloudData) => void; setError: (message: string) => void; setNotice: (message: string) => void
  t: (fa: string, en: string) => string
}

export function CloudTasks({ offline, outbox, stage, api, cloud, access, busy, blocked, source, run, commands,
  setCloud, setError, setNotice, t }: Props) {
  const [edit, setEdit] = useState<TaskEdit>()
  const [trash, setTrash] = useState<TrashPage & { epoch: string; revision: string }>()
  const page = trash?.epoch === cloud.epoch && trash.revision === cloud.revision ? trash : undefined
  const locked = busy || blocked
  const rows = [...cloud.rows.values()]
  const tasks = rows.filter(r => r.kind === 'task')
  const slots = new Map<string, typeof rows>()
  for (const row of rows) {
    if (row.kind !== 'occurrence' || typeof row.value?.taskId !== 'string') continue
    const id = row.value.taskId
    if (!slots.has(id)) slots.set(id, [])
    slots.get(id)!.push(row)
  }
  const readTrash = (after?: string) => void run(async () => {
    const result = await listTrash(api, access, after)
    setTrash({ ...result, epoch: cloud.epoch, revision: cloud.revision })
  })
  const submit = (target: TaskEdit | string) => {
    if (offline) {
      stage(target, () => setEdit(undefined))
      return
    }
    void send(target)
  }
  const send = (target: TaskEdit | string) => run(async () => {
    if (blocked || busy) return
    try {
      const result = typeof target === 'string'
        ? await toggleOccurrence(api, access, cloud, source, target)
        : await editTask(api, access, cloud, source, target)
      setCloud(result.replica)
      setTrash(undefined)
      // A typed date survives a refused move. The form then shows whether the occurrence changed.
      if (result.confirmed || typeof target === 'string' || target.type !== 'MoveOccurrence') setEdit(undefined)
      if (result.confirmed) {
        setNotice(typeof target !== 'string' && target.type === 'TrashTask'
          ? t('کار به سطل زباله منتقل شد.', 'Task moved to trash.')
          : t('تغییر کار ابری ثبت شد.', 'Cloud task updated.'))
      } else {
        const code = 'code' in result && result.code
        setError(code === 'task.active_blocks'
          ? t('این کار بازهٔ زمانی فعال دارد و حذف نشد.', 'This task has active time blocks and cannot be trashed.')
          : code === 'trash.expired' ? t('مهلت بازیابی تمام شده است.', 'The restore period has expired.')
            : t('تغییر تأیید نشد. آخرین وضعیت از سرور دریافت شد.',
              'Change unconfirmed. Showing the latest server state.'))
      }
    } catch (e) {
      if (e instanceof Problem && [401, 403].includes(e.status)) throw e
      if (e instanceof Error && e.message === 'task.schedule') {
        setError(t('تاریخ و ساعت را بررسی کن.', 'Check the date and time.'))
        return
      }
      setCloud(undefined)
      setError(e instanceof Error && e.message === 'task.review'
        ? t('ابتدا انتقال را تمام یا لغو کن.', 'Finish or cancel the pending transfer first.')
        : t('نتیجهٔ تغییر مشخص نیست. ابتدا فضای ابری را به‌روزرسانی کن.',
          'Outcome unknown. Refresh the workspace before making another change.'))
    }
  })
  const moving = edit?.type === 'MoveOccurrence' ? cloud.rows.get('occurrence/' + edit.id) : undefined
  const changed = edit?.type === 'MoveOccurrence' && (moving?.version !== edit.baseVersion || edit.epoch !== cloud.epoch)
  return <>
    <div className="cloud-list">
      {tasks.map(task => {
        const title = String(task.value?.title)
        const pending = outbox.some(item => item.parent === task.id)
        return <div key={task.id} className="cloud-task" data-testid="cloud-task">
          <strong dir="auto">{title}</strong>
          {commands.includes('TrashTask') && <button className="icon" disabled={locked || pending || !!edit}
            aria-label={t('حذف کار', 'Trash task') + ' ' + title} data-testid="cloud-task-trash"
            onClick={() => setEdit({ type: 'TrashTask', epoch: cloud.epoch, id: task.id, title,
              baseVersion: task.version, calendarVersion: calendarVersion(cloud) })}><Trash2 size={16}/></button>}
          {slots.get(task.id)?.map(slot => {
            const done = slot.value?.state === 'done'
            const date = String(slot.value?.plannedDate)
            const time = String(slot.value?.plannedTime ?? '')
            const when = [date, time].join(' ').trim()
            const Icon = done ? CircleCheck : Circle
            return <div className="row" key={slot.id}>
              <button type="button" className="cloud-slot" data-testid="cloud-task-toggle"
                aria-label={[t('انجام شد', 'Completed'), title, when].join(' · ')} aria-pressed={done}
                disabled={locked || pending || !!edit || !commands.includes('SetOccurrenceState')}
                onClick={e => { if (e.detail <= 1) submit(slot.id) }}>
                <Icon size={18}/>{done ? t('انجام شد', 'Done') : t('باز', 'Open')} <bdi>{when}</bdi>
              </button>
              {!done && commands.includes('MoveOccurrence') && <button className="icon" disabled={locked || pending || !!edit}
                aria-label={[t('تغییر زمان', 'Reschedule'), title, when].join(' · ')} data-testid="cloud-task-move"
                onClick={() => setEdit({ type: 'MoveOccurrence', epoch: cloud.epoch, id: slot.id,
                  baseVersion: slot.version, title, date, time, zone: String(slot.value?.timeZone ?? 'Asia/Tehran') })}>
                <CalendarClock size={17}/>
              </button>}
            </div>
          })}
        </div>
      })}
    </div>
    {blocked && <small>{t('برای تغییر وضعیت کارها، انتقال را تمام یا لغو کن.',
      'Finish or cancel the transfer before updating cloud tasks.')}</small>}
    {!offline && commands.includes('RestoreTask') && !edit && <>
      <button className="subtle" disabled={busy} data-testid="cloud-trash-open" aria-expanded={!!page}
        onClick={() => page ? setTrash(undefined) : readTrash()}>
        {page ? t('بستن سطل زباله', 'Close trash') : t('سطل زبالهٔ کارها', 'Task trash')}
      </button>
      {page && <>
        {!page.items.length && <small>{t('سطل زباله خالی است.', 'Trash is empty.')}</small>}
        <div className="cloud-list">
          {page.items.map(item => <div key={item.taskId}>
            <strong dir="auto">{item.title}</strong>
            <button className="subtle" disabled={locked} data-testid="cloud-task-restore"
              onClick={() => setEdit({ type: 'RestoreTask', title: item.title, epoch: page.epoch,
                id: item.taskId, baseVersion: item.version })}>{t('بازیابی', 'Restore')}</button>
          </div>)}
        </div>
        {page.nextAfter && <button className="subtle" disabled={busy} onClick={() => readTrash(page.nextAfter!)}>
          {t('صفحهٔ بعد', 'Next page')}</button>}
      </>}
    </>}
    {edit && <form className="cloud-stack" onSubmit={event => {
      event.preventDefault()
      if (!locked && !changed) submit(edit)
    }}>
      <strong dir="auto">{edit.title}</strong>
      {edit.type === 'MoveOccurrence' ? <>
        <small>{t('فقط همین نوبت تغییر می‌کند. تاریخ میلادی و ساعت محلی', 'Only this occurrence will move. Gregorian date and local time')} · <bdi>{edit.zone}</bdi></small>
        <label>{t('تاریخ', 'Date')}
          <input dir="ltr" type="date" min="1900-01-01" max="2200-12-31" required data-testid="cloud-move-date"
            value={edit.date} onChange={e => setEdit({ ...edit, date: e.target.value })}/></label>
        <label>{t('ساعت اختیاری', 'Time (optional)')}
          <input dir="ltr" type="time" data-testid="cloud-move-time" value={edit.time}
            onChange={e => setEdit({ ...edit, time: e.target.value })}/></label>
        {changed && <Changed t={t} accept={moving?.value?.state === 'open' ? () =>
          setEdit({ ...edit, epoch: cloud.epoch, baseVersion: moving.version }) : undefined}>
          <bdi>{moving?.value ? [moving.value.plannedDate, moving.value.plannedTime].filter(Boolean).join(' ')
            : t('این نوبت دیگر وجود ندارد.', 'This occurrence no longer exists.')}</bdi>
        </Changed>}
        {!edit.time && <small>{t('بدون ساعت، یادآوری این نوبت لغو می‌شود.', 'Removing the time cancels this reminder.')}</small>}
      </> : <small>{edit.type === 'TrashTask'
        ? t('کار و همهٔ نوبت‌هایش به سطل زباله منتقل شوند؟ تا ۳۰ روز امکان بازیابی داری.',
          'Move the task and all its occurrences to trash? You can restore it within 30 days.')
        : t('این کار و نوبت‌هایش بازیابی شوند؟', 'Restore this task and its occurrences?')}</small>}
      <button className="primary" data-testid="cloud-edit-confirm" disabled={locked || changed || (offline && edit.type === 'RestoreTask')}>{t('تأیید تغییر', 'Confirm change')}</button>
      <button type="button" className="subtle" data-testid="cloud-edit-cancel" disabled={busy}
        onClick={() => setEdit(undefined)}>{t('لغو', 'Cancel')}</button>
    </form>}
  </>
}
