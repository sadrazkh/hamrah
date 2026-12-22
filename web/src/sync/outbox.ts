import { openDB, type DBSchema } from 'idb'
import { uuid7 } from '../ids'
import { validTask } from '../planning/calendar'
import { cachedReplica, Problem, pushOne, queued, refresh, type Access, type Api, type CloudData, type Outcome } from './cloud'
import { linkCommand, linkCurrent, type ProjectLink } from './projects'
import { calendarVersion, type TaskEdit } from './cloud-tasks'

type Change = ProjectLink | Exclude<TaskEdit, {type: 'RestoreTask'}> | {
  type: 'SetOccurrenceState'; id: string; epoch: string; title: string; baseVersion: string
  state: 'done' | 'open'; changedAt: string
}
export type Pending = {
  recovery?: 'confirmed' | 'unresolved' | 'conflict'
  key: string; operationId: string; userId: string; workspaceId: string; sessionId: string; deviceId: string
  source: string; parent: string; desired: Change; revision: string; status: 'queued' | 'checking' | 'review'
}
type Grant = { background?: boolean; access: Access; commands: readonly string[]; source: string; until: number }
interface Store extends DBSchema {
  settings: {key: string; value: Grant}
  edits: {key: string; value: Pending; indexes: { scope: [string, string] }}
}

const open = () => openDB<Store>('hamrah-scheduled-edits', 1, {
  upgrade(db) {
    db.createObjectStore('settings')
    db.createObjectStore('edits', {keyPath: 'key'}).createIndex('scope', ['userId', 'workspaceId'])
  },
})
let store: ReturnType<typeof open> | undefined
const connection = () => store ??= open()
const belongs = (a: Access, b: Access) => a.actor.userId === b.actor.userId && a.actor.deviceId === b.actor.deviceId &&
  a.actor.sessionId === b.actor.sessionId && a.workspaceId === b.workspaceId && b.actor.workspaceIds.includes(b.workspaceId)

export async function grant(access: Access, source: string, commands: readonly string[], now = Date.now()) {
  const saved = await saveGrant(access,source,commands,false,now)
  if (!saved) throw Error('offline.expired')
  return saved.until
}

export async function renew(access: Access, source: string, commands: readonly string[], now?: number) {
  return saveGrant(access,source,commands,true,now)
}

async function saveGrant(access: Access, source: string, commands: readonly string[], renewing: boolean, at?: number) {
  const tx = (await connection()).transaction('settings','readwrite')
  const current = await tx.store.get('active')
  const now = at ?? Date.now()
  const matches = !!current && current.until > now && current.source === source && belongs(current.access,access)
  if (renewing && !matches) return
  const {userId, sessionId, deviceId, workspaceIds, expiresAt} = access.actor
  const until = Math.min(now + 30 * 60_000, Date.parse(expiresAt ?? ''))
  if (!(until > now) || !workspaceIds.includes(access.workspaceId)) return
  const actor = { userId, sessionId, deviceId, workspaceIds, expiresAt }
  const background = !!current?.background && matches
  await tx.store.put({access: {actor, workspaceId: access.workspaceId}, source, commands, until, background}, 'active')
  await tx.done
  return {until,background}
}
export async function revoke() { await (await connection()).delete('settings', 'active') }

export async function permission(access?: Access, now = Date.now()) {
  const saved = await (await connection()).get('settings', 'active')
  if (saved && saved.until > now && (!access || belongs(saved.access, access))) return saved
}

export async function setBackground(access: Access, source: string, enabled: boolean) {
  const tx = (await connection()).transaction('settings','readwrite')
  const saved = await tx.store.get('active')
  if (!saved || saved.until <= Date.now() || saved.source !== source || !belongs(saved.access,access))
    throw Error('offline.expired')
  await tx.store.put({...saved, background: enabled},'active')
  await tx.done
}

export async function offlineView(source: string) {
  const saved = await permission()
  if (!saved || saved.source !== source) return
  const cloud = await cachedReplica(saved.access)
  if (cloud) return { ...saved, cloud }
}

export const pending = async (access: Access) =>
  (await connection()).getAllFromIndex('edits', 'scope', [access.actor.userId, access.workspaceId])

export function currentTarget(cloud: CloudData, change: Change) {
  return cloud.rows.get((change.type === 'TrashTask' || change.type === 'SetTaskProject' ? 'task/' : 'occurrence/') + change.id)
}

function matches(cloud: CloudData, desired: Change) {
  const row = currentTarget(cloud, desired)
  return desired.epoch === cloud.epoch && row && row.version === desired.baseVersion &&
    (desired.type !== 'SetTaskProject' || linkCurrent(cloud, desired)) &&
    (desired.type !== 'TrashTask' || desired.calendarVersion === calendarVersion(cloud)) &&
    (desired.type !== 'MoveOccurrence' || row.value?.state === 'open')
}

function replacement(access: Access, cloud: CloudData, source: string, desired: Change): Pending {
  const {userId, deviceId, sessionId} = access.actor
  const {workspaceId} = access
  const parent = desired.type === 'TrashTask' || desired.type === 'SetTaskProject' ? desired.id : currentTarget(cloud, desired)?.value?.taskId
  if (typeof parent !== 'string' || !cloud.rows.has('task/' + parent) || !matches(cloud, desired) ||
      !access.actor.workspaceIds.includes(workspaceId) || cloud.workspaceId !== workspaceId || cloud.deviceId !== deviceId)
    throw Error('task.unavailable')
  if (desired.type === 'MoveOccurrence' && (!validTask({id:desired.id, title:desired.title,
    dueDate:desired.date, dueTime:desired.time, done:false}) || desired.date < '1900-01-01' ||
    desired.date > '2200-12-31')) throw Error('task.schedule')
  return { key: [userId, workspaceId, parent].join('/'), operationId:uuid7(), userId, deviceId, sessionId,
    source, workspaceId, parent, desired, status:'queued', revision:cloud.revision }
}

export async function enqueue(access: Access, cloud: CloudData, source: string, target: TaskEdit | ProjectLink | string) {
  if (typeof target !== 'string' && target.type === 'RestoreTask') throw Error('task.unavailable')
  let desired: Change
  if (typeof target === 'string') {
    const row = cloud.rows.get('occurrence/' + target)
    const title = cloud.rows.get('task/' + row?.value?.taskId)?.value?.title
    if (!row || typeof title !== 'string' || !['done', 'open'].includes(String(row.value?.state))) throw Error('task.unavailable')
    desired = {type:'SetOccurrenceState', title, id:target, epoch:cloud.epoch, baseVersion:row.version,
      state:row.value?.state === 'done' ? 'open' : 'done', changedAt:new Date().toISOString()}
  } else desired = target
  if (await queued(access, source)) throw Error('task.review')
  const row = replacement(access, cloud, source, desired)
  const tx = (await connection()).transaction(['settings', 'edits'], 'readwrite')
  const saved = await tx.objectStore('settings').get('active')
  if (!saved || saved.until <= Date.now() || saved.source !== source || !belongs(saved.access, access) ||
    !saved.commands.includes(desired.type)) throw Error('offline.expired')
  await tx.objectStore('edits').add(row).catch(async e => { await tx.done.catch(() => {}); throw e })
  await tx.done
  return row
}

// Every transition checks the exact row shown or claimed, including its phase.
async function replace(row: Pending, next?: Pending) {
  const tx = (await connection()).transaction('edits','readwrite')
  const current = await tx.store.get(row.key)
  if (current?.operationId !== row.operationId || current.status !== row.status || current.recovery !== row.recovery) throw Error('task.changed')
  if (next) await tx.store.put(next)
  else await tx.store.delete(row.key)
  await tx.done
}

export async function discard(access: Access, row: Pending) {
  if (row.userId !== access.actor.userId || row.workspaceId !== access.workspaceId || row.status === 'checking')
    throw Error('task.unavailable')
  await replace(row)
}

export function repropose(cloud: CloudData, row: Pending): Change | undefined {
  const target = currentTarget(cloud, row.desired)
  const title = cloud.rows.get('task/' + row.parent)?.value?.title
  if (!target || row.status !== 'review' || cloud.epoch !== row.desired.epoch || typeof title !== 'string') return
  const baseVersion = target.version
  const value = target.value!
  if (row.desired.type === 'TrashTask') return { ...row.desired, baseVersion, title, calendarVersion:calendarVersion(cloud) }
  // Never rebase a relationship or silently substitute another project. Require fresh selection.
  if (row.desired.type === 'SetTaskProject') return
  if (value.taskId !== row.parent) return
  if (row.desired.type === 'MoveOccurrence') {
    if (value.timeZone !== row.desired.zone || value.state !== 'open' ||
      (value.plannedDate === row.desired.date && (value.plannedTime ?? '') === row.desired.time)) return
    return { ...row.desired, baseVersion, title }
  }
  if (value.state !== row.desired.state) return { ...row.desired, baseVersion, title, changedAt:new Date().toISOString() }
}

export async function reapply(access: Access, cloud: CloudData, source: string, row: Pending) {
  const desired = repropose(cloud, row)
  if (!desired || await queued(access, source)) throw Error('task.unavailable')
  const next = replacement(access, cloud, source, desired)
  if (row.key !== next.key || row.source !== source) throw Error('task.unavailable')
  await replace(row,next)
}

function command(row: Pending) {
  const {desired: d, operationId} = row
  if (d.type === 'SetTaskProject') return linkCommand(d, operationId)
  const payload = d.type === 'TrashTask' ? {calendarVersion:d.calendarVersion} :
    d.type === 'MoveOccurrence' ? {plannedDate:d.date, ...(d.time && {plannedTime:d.time}), timeZone:d.zone} :
      {state:d.state, changedAt:d.changedAt}
  return { operationId, entityId:d.id, type:d.type, baseVersion:d.baseVersion, payload }
}

function confirmed(row: Pending, outcome: Outcome, data: CloudData) {
  const d = row.desired
  const current = currentTarget(data,d)
  if (outcome.status !== 'accepted' || outcome.operationId !== row.operationId ||
    outcome.entityId !== d.id || outcome.epoch !== data.epoch || data.epoch !== d.epoch ||
    outcome.entityVersion !== String(BigInt(d.baseVersion)+1n) || !outcome.revision ||
    BigInt(outcome.revision) <= BigInt(row.revision) || BigInt(outcome.revision) > BigInt(data.revision)) return false
  if (d.type === 'TrashTask') return !current
  if (!current || current.version !== outcome.entityVersion) return false
  if (d.type === 'SetTaskProject') return !!current.value && (d.unlink ? current.value.projectId == null : current.value.projectId === d.projectId)
  return d.type === 'SetOccurrenceState' ? current.value?.state === d.state :
    current.value?.plannedDate === d.date && (current.value.plannedTime ?? '') === d.time && current.value.timeZone === d.zone
}

// Caller verifies the active actor and holds the shared account lock. Never resend an uncertain write.
export async function drain(api: Api, access: Access, source: string, cloud: CloudData, commands: readonly string[]) {
  if (await queued(access,source)) return cloud
  for (const original of await pending(access)) {
    if (original.desired.epoch !== cloud.epoch) {
      const row = currentTarget(cloud,original.desired)
      let recovery: Pending['recovery'] = row && row.version !== original.desired.baseVersion ? 'conflict' : 'unresolved'
      if (original.status !== 'queued') {
        try {
          const outcome = await api.call<Outcome>('sync/receipts/' + original.operationId + '?workspaceId=' + access.workspaceId)
          const d = original.desired
          const effect = d.type !== 'SetTaskProject' && d.type !== 'TrashTask' && row?.version === outcome.entityVersion && row?.value?.taskId === original.parent &&
            (d.type === 'SetOccurrenceState' ? row.value.state === d.state :
              row.value.plannedDate === d.date && (row.value.plannedTime ?? '') === d.time && row.value.timeZone === d.zone)
          recovery = effect && !!outcome.revision && /^[1-9]\d*$/.test(outcome.revision) &&
            BigInt(outcome.revision) > BigInt(original.revision) && outcome.operationId === original.operationId && outcome.status === 'accepted' &&
            outcome.epoch === d.epoch && outcome.entityId === d.id && outcome.entityVersion === String(BigInt(d.baseVersion)+1n)
            ? 'confirmed' : 'conflict'
        } catch (e) {
          if (!(e instanceof Problem && e.status === 404 && e.message === 'receipt.missing')) throw e
        }
      }
      await replace(original,{...original,status:'review',recovery})
      continue
    }
    if (original.status === 'review') continue
    const review = {...original, status:'review' as const}
    const checking = {...original, status:'checking' as const}
    let outcome: Outcome
    if (original.status === 'checking') {
      try {
        outcome = await api.call<Outcome>('sync/receipts/' + original.operationId + '?workspaceId=' + access.workspaceId)
      } catch (e) {
        if (!(e instanceof Problem && e.status === 404 && e.message === 'receipt.missing')) throw e
        await replace(original,review)
        continue
      }
      cloud = await refresh(api,access)
    } else {
      if (original.deviceId !== access.actor.deviceId || original.sessionId !== access.actor.sessionId ||
        original.source !== source || !commands.includes(original.desired.type) ||
        !matches(cloud,original.desired) || BigInt(cloud.revision) < BigInt(original.revision)) {
        await replace(original,review)
        continue
      }
      await replace(original,checking)
      const result = await pushOne(api,access,cloud,source,command(original))
      cloud = result.replica
      outcome = result.outcome
    }
    await replace(checking, confirmed(checking,outcome,cloud) ? undefined : review)
  }
  return cloud
}
