export type Task = { id: string; title: string; dueDate: string; dueTime: string; done: boolean }
export function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0,10) === day && day >= '1900-01-01' && day <= '2200-12-31'
}
export function localDay(date: Date, zone: string) {
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  return fmt.format(date)
}
/** The instant of 12:00 on a civil day in a zone. */
export function noon(day: string, zone: string) {
  const utc = new Date(day + 'T12:00:00Z')
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' }).format(utc)
  return new Date(2 * utc.getTime() - Date.parse(local.replace(' ', 'T') + 'Z')).toISOString()
}
export function nextDay(day: string, days = 1) {
  const date = new Date(day + 'T12:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
export function validTask(task: Task) {
  const date = Date.parse(task.dueDate + 'T12:00:00Z')
  return (
    task.title.trim() !== '' &&
    !Number.isNaN(date) &&
    new Date(date).toISOString().slice(0, 10) === task.dueDate &&
    (!task.dueTime || /^([01]\d|2[0-3]):[0-5]\d$/.test(task.dueTime))
  )
}
export const taskTitleLimit = 240
/** Older saved titles can be longer than the limit. They may stay, but a new one may not exceed it. */
export function editableTask(next: Task, before: Task) {
  return validTask(next) && validDay(next.dueDate) &&
    (next.title.length <= taskTitleLimit || next.title === before.title.trim())
}
export function sameTask(a: Task, b: Task) {
  return a.id === b.id && a.title === b.title && a.dueDate === b.dueDate && a.dueTime === b.dueTime && a.done === b.done
}
