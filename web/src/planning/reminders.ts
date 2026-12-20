import { openDB } from 'idb'
import type { Access, CloudData } from '../sync/cloud'

// Limit catch-up to avoid showing an entire missed schedule on reconnect.
export const reminderWindow = 15 * 60_000
export type Due = { key: string; title: string; time: string; zone: string; at: number }

export function eligible(access: Access, cloud: CloudData, now: number, expires?: number) {
  const { actor, workspaceId } = access
  return actor.deviceId === cloud.deviceId && workspaceId === cloud.workspaceId &&
    actor.workspaceIds.includes(workspaceId) && (expires === undefined || expires > now) &&
    (actor.expiresAt === undefined || Date.parse(actor.expiresAt) > now)
}

export function reminders(access: Access, cloud: CloudData): Due[] {
  const list: Due[] = []
  for (const row of cloud.rows.values()) {
    const r = row.value
    if (row.kind !== 'reminder' || row.action !== 'upsert' || r?.state !== 'scheduled' ||
        r.channel !== 'inApp' || typeof r.occurrenceId !== 'string' || typeof r.triggerAt !== 'string' ||
        !/(Z|[+-]\d\d:\d\d)$/.test(r.triggerAt)) continue
    const at = Date.parse(r.triggerAt)
    if (!Number.isFinite(at)) continue
    const slot = cloud.rows.get('occurrence/' + r.occurrenceId)?.value
    if (slot?.state !== 'open' || typeof slot.taskId !== 'string' ||
        typeof slot.plannedTime !== 'string' || typeof slot.timeZone !== 'string') continue
    const task = cloud.rows.get('task/' + slot.taskId)?.value
    if (task?.state !== 'open' || typeof task.title !== 'string') continue
    const key = [access.actor.userId, cloud.workspaceId, cloud.epoch, row.id, row.version, at].join('/')
    list.push({ key, title: task.title, time: slot.plannedTime, zone: slot.timeZone, at })
  }
  return list.sort((a,b) => a.at - b.at)
}

export const due = (item: Due, now: number) => item.at <= now && now < item.at + reminderWindow

// A single read/write transaction arbitrates overlapping tabs without sending
// task content through a broadcast channel or storing it in the claim database.
const fallback = new Map<string, number>()
export async function claim(item: Due, active: () => boolean) {
  const allowed = () => active() && due(item, Date.now())
  if (!allowed()) return false
  const end = item.at + reminderWindow
  try {
    const keyDigest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(item.key))
    const db = await openDB('hamrah-in-app-reminders', 1, {
      upgrade(db) { db.createObjectStore('claims').createIndex('end','end') },
    })
    try {
      const tx = db.transaction('claims','readwrite')
      const store = tx.store
      const expired = await store.index('end').getAllKeys(IDBKeyRange.upperBound(Date.now()))
      for (const key of expired) await store.delete(key)
      const won = !(await store.get(keyDigest)) && allowed()
      if (won) await store.put({end},keyDigest)
      await tx.done
      return won && allowed()
    } finally { db.close() }
  } catch {
    for (const [key,until] of fallback) if (until <= Date.now()) fallback.delete(key)
    if (!allowed() || fallback.has(item.key)) return false
    fallback.set(item.key,end)
    return true
  }
}
