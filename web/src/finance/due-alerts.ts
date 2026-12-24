import { openDB } from 'idb'
import { appLockEnabled, options } from '../storage/schedule'

// Browsers wake a closed app rarely. A payment stays worth reviewing for the rest of the day.
const catchUp = 12 * 60 * 60_000
const checkInterval = 15 * 60_000
export const dueAlertTag = 'hamrah-payment-due-v1'
export const guestDueScope = (id: string) => 'guest/' + id
export const cloudDueScope = (user: string, space: string) => 'cloud/' + user + '/' + space
export type DueSlot = { id: string; version: string; day: string }
type Alert = { key: string; at: number }
export type DueSettings = { time: string; notifications: boolean; fa: boolean }
type DueRegistration = {
  periodicSync?: { register(tag: string, options: {minInterval: number}): Promise<void> }
}
const settingsKey = (scope: string) => 'payment-due/' + scope
const clock = /^([01]\d|2[0-3]):[0-5]\d$/
const zone = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Tehran', timeZoneName: 'longOffset' })

export function dueAt(day: string, time: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !clock.test(time)) return NaN
  const nominal = Date.parse(day + 'T' + time + ':00Z')
  if (!Number.isFinite(nominal) || new Date(nominal).toISOString().slice(0, 10) !== day) return NaN
  // Resolve the Tehran offset at the event, not at the current device time.
  const offset = (at: number) => {
    const name = zone.formatToParts(at).find(p => p.type === 'timeZoneName')?.value
    const match = /^GMT([+-])(\d\d):(\d\d)(?::(\d\d))?$/.exec(name ?? '')
    return match ? (match[1] === '-' ? -1 : 1) *
      (+match[2] * 3600 + +match[3] * 60 + +(match[4] ?? 0)) * 1000 : NaN
  }
  const corrected = nominal - offset(nominal)
  return Number.isFinite(corrected) ? nominal - offset(corrected) : NaN
}

export async function dueSettings(scope: string): Promise<DueSettings | undefined> {
  const db = await options()
  try { return await db.get('options', settingsKey(scope)) }
  finally { db.close() }
}

export async function saveDueSettings(scope: string, value: DueSettings) {
  if (value.time && !clock.test(value.time) || value.notifications && !value.time) throw Error('due.time')
  const db = await options()
  try { await db.put('options', value, settingsKey(scope)) }
  finally { db.close() }
}

export async function forgetDueSettings(scope: string) {
  const db = await options()
  try { await db.delete('options', settingsKey(scope)) }
  finally { db.close() }
}

export function dueCandidates(scope: string, slots: DueSlot[], time: string, now: number): Alert[] {
  return slots.flatMap(slot => {
    const at = dueAt(slot.day, time)
    return at <= now && now < at + catchUp
      ? [{ key: JSON.stringify([scope, slot.id, slot.version, at]), at }] : []
  })
}

async function claim(items: Alert[]) {
  const keys = await Promise.all(items.map(item =>
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(item.key))))
  const db = await openDB('hamrah-payment-alerts', 1, {
    upgrade(db) { db.createObjectStore('claims').createIndex('end', 'end') },
  })
  try {
    const tx = db.transaction('claims', 'readwrite')
    const now = Date.now()
    for (const expired of await tx.store.index('end').getAllKeys(IDBKeyRange.upperBound(now)))
      await tx.store.delete(expired)
    let found = false
    for (const [i, item] of items.entries()) {
      const end = item.at + catchUp
      if (item.at <= now && end > now && !await tx.store.get(keys[i])) {
        await tx.store.put({end}, keys[i])
        found = true
      }
    }
    await tx.done
    return found
  } finally { db.close() }
}

export async function deliverDueAlert(registration: Pick<ServiceWorkerRegistration, 'showNotification'>, scope: string,
    load: () => Promise<DueSlot[] | undefined>, allowed: () => boolean) {
  if (!allowed() || await appLockEnabled()) return
  const settings = await dueSettings(scope)
  if (!settings?.notifications) return
  const slots = await load()
  if (!slots?.length) return
  const current = (latest: DueSettings | undefined) => allowed() &&
    latest?.notifications && latest.time === settings.time
  if (!current(await dueSettings(scope)) || await appLockEnabled()) return
  const items = dueCandidates(scope, slots, settings.time, Date.now())
  if (!items.length || !await claim(items)) return
  // A second read rejects a removed/replaced scope, paid slot or expired grant
  // while async notification deduplication ran.
  const remaining = await load()
  const latest = await dueSettings(scope)
  if (!remaining || !current(latest) || await appLockEnabled()) return
  if (!allowed() || !dueCandidates(scope, remaining, settings.time, Date.now())
    .some(item => items.some(old => old.key === item.key))) return
  await registration.showNotification('Hamrah · همراه', {
    body: latest?.fa ? 'برای بررسی سررسیدها، همراه را باز کنید.' : 'Open Hamrah to review due payments.',
    tag: dueAlertTag,
    icon: '/mark.svg',
  })
}

export async function enablePeriodicDue(registration?: ServiceWorkerRegistration) {
  try {
    const periodic = (registration as DueRegistration | undefined)?.periodicSync
    if (!periodic || await appLockEnabled()) return false
    await periodic.register(dueAlertTag, {minInterval: checkInterval})
    return true
  } catch { return false }
}
