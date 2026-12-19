import { uuid7 } from '../ids'
import { validTask } from '../planning/calendar'
import { pushOne, refresh, type Api, type Access, type CloudData } from './cloud'

export type TrashItem = {
  taskId: string; version: string; title: string; deletedAt: string; expiresAt: string
}
export type TrashPage = { items: TrashItem[]; nextAfter?: string | null }
export async function listTrash(api: Api, access: Access, after?: string) {
  const query = new URLSearchParams({ workspaceId: access.workspaceId })
  if (after) query.set('after', after)
  const page = await api.call<TrashPage>('sync/trash?' + query)
  if (!Array.isArray(page.items) || (page.nextAfter && page.nextAfter === after)) throw Error('task.unavailable')
  return page
}

type Origin = { epoch: string; id: string; baseVersion: string; title: string }
export type TaskEdit = Origin & (
  | { type: 'MoveOccurrence'; date: string; time: string; zone: string }
  | { type: 'TrashTask'; calendarVersion: string }
  | { type: 'RestoreTask' }
)

export function calendarVersion(cloud: CloudData) {
  const record = [...cloud.rows.values()].find(r => r.kind === 'calendar_state')
  if (!record) return '0'
  if (record.value?.scheduleVersion !== record.version) throw Error('task.unavailable')
  return record.version
}

export async function editTask(api: Api, access: Access, cloud: CloudData, source: string, edit: TaskEdit) {
  const { id, baseVersion, type, epoch } = edit
  const move = type === 'MoveOccurrence'
  const key = (move ? 'occurrence/' : 'task/') + id
  const row = cloud.rows.get(key)
  // Never substitute a newer version into the user's confirmation.
  if (cloud.epoch !== epoch || (type === 'RestoreTask' ? !!row : row?.version !== baseVersion) ||
      (type === 'TrashTask' && calendarVersion(cloud) !== edit.calendarVersion) ||
      (move && row?.value?.state !== 'open')) {
    return { replica: await refresh(api, access), confirmed: false, code: 'version.changed' }
  }
  if (move && (!validTask({ id, title: edit.title, dueDate: edit.date, dueTime: edit.time, done: false }) ||
    edit.date < '1900-01-01' || edit.date > '2200-12-31')) throw Error('task.schedule')
  const payload = move ? {
    plannedDate: edit.date, timeZone: edit.zone, ...(edit.time && { plannedTime: edit.time }),
  } : type === 'TrashTask' ? { calendarVersion: edit.calendarVersion } : {}
  const { outcome, replica } = await pushOne(api, access, cloud, source, {
    operationId: uuid7(), entityId: id, type, baseVersion, payload,
  })
  const current = replica.rows.get(key)
  const confirmed = outcome.status === 'accepted' && outcome.entityId === id &&
    outcome.epoch === epoch && replica.epoch === epoch && typeof outcome.revision === 'string' &&
    BigInt(outcome.revision) > BigInt(cloud.revision) && BigInt(outcome.revision) <= BigInt(replica.revision) &&
    outcome.entityVersion === String(BigInt(baseVersion) + 1n) &&
    (type === 'TrashTask' ? !current : current?.version === outcome.entityVersion) &&
    (!move || (current?.value?.plannedDate === edit.date && (current.value.plannedTime ?? '') === edit.time &&
      current.value.timeZone === edit.zone))
  return { replica, confirmed, code: outcome.code }
}
