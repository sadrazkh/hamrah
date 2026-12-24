import { useState } from 'react'
import { validDay } from '../planning/calendar'
import { uuid7 } from '../ids'
import { pushOne, type CloudData } from '../sync/cloud'
import type { PlanCommand } from '../sync/planning'
import { DateField } from './DateField'
import type { SeriesScopeProps } from './CloudPlanning'

type Edit = { slot: string; future: boolean; date: string; time: string; reminder: number }
type Change = NonNullable<ReturnType<CloudData['rows']['get']>>
type Reviewed = { command: PlanCommand; revision: string; epoch: string; rows: Change[] }

export function CloudSeriesScope({api,access,cloud,source,commands,run,setCloud,t,send,disabled}: SeriesScopeProps) {
  const slots = [...cloud.rows.values()].filter(row => row.kind === 'occurrence' &&
    row.value?.state === 'open' && typeof cloud.rows.get('task/'+String(row.value.taskId))?.value?.ruleId === 'string')
  const [edit, setEdit] = useState<Edit>()
  const [reviewed, review] = useState<Reviewed>()
  const [invalid, flag] = useState(false)
  const slot = slots.find(row => row.id === edit?.slot)
  const task = slot && cloud.rows.get('task/'+String(slot.value?.taskId))
  const rule = task && cloud.rows.get('recurrence/'+String(task.value?.ruleId))
  if (!slots.length || !commands.includes('MoveOccurrence')) return null
  const canFuture = commands.includes('PreviewFutureSeries') && commands.includes('ApplyFutureSeries')
  const current = (!edit?.future || canFuture) && reviewed?.epoch === cloud.epoch && reviewed?.revision === cloud.revision
  const label = (value: unknown) => typeof value === 'string' ? value : ''
  function update(patch: Partial<Edit>) {
    if (edit) setEdit({...edit,...patch})
    review(undefined)
    flag(false)
  }
  function preview() {
    if (!edit || !slot?.value || !rule?.value || disabled || reviewed && current) return
    const timeZone = label(edit.future ? task?.value?.timeZone : slot.value.timeZone) || 'Asia/Tehran'
    const operationId = uuid7()
    if (!edit.future) {
      const payload = { plannedDate:edit.date, ...(edit.time && { plannedTime:edit.time, timeZone }) }
      review({command:{ operationId,entityId:slot.id,type:'MoveOccurrence',baseVersion:slot.version,payload },
        epoch:cloud.epoch,revision:cloud.revision,rows:[]})
      return
    }
    if (!canFuture) return
    const payload = { previewId:operationId, fromOriginalDay:slot.value.slotKey,
      frequency:rule.value.frequency, interval:rule.value.interval, monthPolicy:rule.value.monthPolicy,
      ...(edit.time && {dueTime:edit.time,timeZone,reminderMinutes:edit.reminder}) }
    const command = {operationId,entityId:rule.id,type:'PreviewFutureSeries',baseVersion:rule.version,payload}
    void run(async()=>{
      flag(false)
      const {replica,outcome} = await pushOne(api,access,cloud,source,command)
      setCloud(replica)
      const result = outcome as typeof outcome & {seriesReview?:{observedRevision:string};previewChanges?:Change[]}
      const rows = result.previewChanges
      if (result.status !== 'preview' || result.code !== 'series.review' ||
          result.entityId !== command.entityId || result.entityVersion !== command.baseVersion ||
          result.epoch !== cloud.epoch || result.epoch !== replica.epoch || replica.revision !== cloud.revision ||
          result.seriesReview?.observedRevision !== replica.revision || !Array.isArray(rows) ||
          result.resultIds?.length !== rows.length || rows.some((row,i)=>row.id!==result.resultIds?.[i]) ||
          !rows.some(row=>row.kind==='task' && row.id===task?.id && row.value?.ruleId===rule.id) ||
          !rows.some(row=>row.kind==='recurrence' && row.id===rule.id && row.action==='upsert') ||
          !rows.some(row=>row.kind==='calendar_state') ||
          rows.some(row=>row.kind==='occurrence' &&
            (row.action==='delete'?replica.rows.get('occurrence/'+row.id)?.value:row.value)?.taskId!==task?.id)) {
        flag(true)
        return
      }
      review({command:{...command,type:'ApplyFutureSeries',operationId:uuid7()},epoch:replica.epoch,
        revision:replica.revision,rows})
    })
  }
  function dateTime(row?: Change) {
    if (!row?.value || row.action==='delete') return '—'
    return [row.value.plannedDate,row.value.plannedTime].filter(Boolean).join(' ')
  }
  return <details>
    <summary>{t('ویرایش نوبت تکراری', 'Edit recurring occurrence')}</summary>
    <div className="cloud-stack">
      <label>{t('نوبت', 'Occurrence')}
        <select value={slot?.id ?? ''} disabled={disabled} onChange={event=>{
          const row = slots.find(item=>item.id===event.target.value)
          review(undefined); flag(false)
          setEdit(row ? {slot:row.id,future:false,date:label(row.value?.plannedDate),
            time:label(row.value?.plannedTime),
            reminder:Number(cloud.rows.get('task/'+String(row.value?.taskId))?.value?.reminderMinutes??10)} : undefined)
        }}>
          <option value="">{t('انتخاب نوبت', 'Choose occurrence')}</option>
          {slots.map(row=><option key={row.id} value={row.id}>
            {label(cloud.rows.get('task/'+String(row.value?.taskId))?.value?.title)} · {label(row.value?.plannedDate)}
          </option>)}
        </select>
      </label>
      {slot && edit && <>
        {canFuture && <label>{t('محدوده', 'Scope')}
          <select value={edit.future?'future':'one'} disabled={disabled} onChange={event=>update({future:event.target.value==='future'})}>
            <option value="one">{t('فقط این نوبت','This occurrence only')}</option>
            <option value="future">{t('این نوبت و نوبت‌های آینده','This and future occurrences')}</option>
          </select>
        </label>}
        {!edit.future && <DateField t={t} label={t('تاریخ','Gregorian date')} value={edit.date}
          disabled={disabled} onChange={date=>update({date})}/>}
        <label>{t('زمان','Time')}<input type="time" value={edit.time}
          disabled={disabled} onChange={event=>update({time:event.target.value})}/></label>
        {edit.future && edit.time && <label>{t('دقیقه تا یادآوری، منفی یک برای خاموش','Reminder lead, or −1 to turn off')}
          <input type="number" min={-1} max={10080} value={Number.isNaN(edit.reminder)?'':edit.reminder} disabled={disabled}
            onChange={event=>update({reminder:event.target.valueAsNumber})}/></label>}
        <button disabled={disabled || Boolean(reviewed && current) || (!edit.future && !validDay(edit.date)) || (edit.future && !canFuture) || Boolean(edit.future && edit.time &&
          (!Number.isInteger(edit.reminder) || edit.reminder < -1 || edit.reminder > 10080))} onClick={preview}>
          {t('پیش‌نمایش','Preview')}
        </button>
        {!edit.time && <small>{t('تغییر بدون ساعت، یادآوری خودکار ندارد.','An edit without a time has no automatic reminder.')}</small>}
        {edit.future && <small>{t('از تاریخ اصلی به بعد، به‌جز نوبت‌های تکمیل‌شده یا جابه‌جاشده','From the original date, except completed and moved occurrences')} · <bdi>{label(slot.value?.slotKey)}</bdi></small>}
        {!edit.future && edit.time && <small>{t('یادآوری فعلی، دقیقه قبل','Current reminder, minutes before')} · {
          (slot.value?.reminderMinutes??task?.value?.reminderMinutes)===-1 ? t('خاموش','Off') :
            Number(slot.value?.reminderMinutes??task?.value?.reminderMinutes??10)
        }</small>}
        {(invalid || reviewed && !current) && <p role="alert">{t('پیش‌نمایش تازه بگیر.','Request a fresh preview.')}</p>}
        {reviewed && current && <>
          {edit.future ? <ul>
            {reviewed.rows.filter(row=>row.kind==='occurrence'||row.kind==='reminder').map(row=>{
              const old = cloud.rows.get(row.kind+'/'+row.id)
              const when = (record?:Change) => row.kind==='occurrence' ? dateTime(record) :
                record?.value?.state==='scheduled' ? label(record.value.triggerAt) : t('خاموش','Off')
              return <li key={row.kind+'/'+row.id}>
                {row.kind==='reminder' && t('یادآوری','Reminder')+' · '}<bdi>{when(old)} → {when(row)}</bdi>
              </li>
            })}
          </ul> : <p><bdi>{dateTime(slot)} → {edit.date} {edit.time}</bdi></p>}
          <button disabled={disabled} onClick={()=>{
            send(reviewed.command,()=>setEdit(undefined))
            review(undefined)
          }}>{t('تأیید تغییر','Confirm change')}</button>
        </>}
      </>}
    </div>
  </details>
}
