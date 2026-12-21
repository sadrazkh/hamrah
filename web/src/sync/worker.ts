import { connect } from '../storage/local'
import { appLockEnabled, dueBackup } from '../storage/schedule'
import { Api } from './cloud'
import { offlineView, permission } from './outbox'
import { backgroundSync, syncTag } from './background'
import { cloudDueScope, deliverDueAlert, dueAlertTag, guestDueScope } from '../finance/due-alerts'
import { openDues } from './cloud-dues'

type WorkerSync = {tag: string; waitUntil(work: Promise<unknown>): void}
const scope = self as unknown as {
  addEventListener(type: 'sync' | 'periodicsync', handler: (event: WorkerSync) => void): void
  addEventListener(type: 'notificationclick', handler: (event: {
    notification: Notification; waitUntil(work: Promise<unknown>): void
  }) => void): void
  registration: ServiceWorkerRegistration & {periodicSync?: {unregister(tag:string): Promise<void>}}
  clients: {
    matchAll(options: {type: 'window'; includeUncontrolled: boolean}): Promise<{url: string; focus(): Promise<unknown>}[]>
    openWindow(path: string): Promise<unknown>
  }
}
async function currentSource() {
  const db = await connect()
  try { return (await db.get('space','guest'))?.id } finally { db.close() }
}

async function handle(tag: string) {
  if (await appLockEnabled()) return
  if (tag === 'hamrah-backup-v1') return dueBackup()
  if (tag === dueAlertTag) return checkPayments()
  if (!navigator.locks) return
  await navigator.locks.request('hamrah-account',async () => {
    const result = await backgroundSync(new Api(),currentSource)
    if (!(await permission())?.background)
      await scope.registration.periodicSync?.unregister(syncTag).catch(() => {})
    if (result === 'revoked' && typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('hamrah-account')
      channel.postMessage('revoke')
      channel.close()
    }
  })
}

async function checkPayments() {
  const allowed = await navigator.permissions?.query({name:'notifications'}).catch(() => undefined)
  const canNotify = () => allowed?.state === 'granted'
  if (!canNotify()) return
  const db = await connect()
  try {
    const guest = await db.get('space', 'guest')
    if (!guest) return
    await deliverDueAlert(scope.registration, guestDueScope(guest.id), async () => {
      const current = await db.get('space', 'guest')
      if (current?.id === guest.id) return (current.dues ?? []).map(item =>
        ({id: item.id, day: item.day, version: '1'}))
    }, canNotify)
    const view = await offlineView(guest.id)
    if (!view?.background) return
    const key = cloudDueScope(view.access.actor.userId, view.access.workspaceId)
    await deliverDueAlert(scope.registration, key, async () => {
      if ((await db.get('space', 'guest'))?.id !== guest.id) return
      const latest = await offlineView(guest.id)
      if (!latest?.background || latest.until <= Date.now() ||
          latest.access.actor.sessionId !== view.access.actor.sessionId ||
          latest.access.actor.deviceId !== latest.cloud.deviceId ||
          latest.access.workspaceId !== latest.cloud.workspaceId ||
          !latest.access.actor.workspaceIds.includes(latest.access.workspaceId) ||
          !latest.commands.includes('SettleDue') ||
          cloudDueScope(latest.access.actor.userId, latest.access.workspaceId) !== key) return
      return openDues(latest.cloud).map(item =>
        ({id: item.id, day: item.day, version: latest.cloud.epoch + '/1'}))
    }, canNotify)
  } finally { db.close() }
}

function receive(event: WorkerSync) {
  if ([syncTag, 'hamrah-backup-v1', dueAlertTag].includes(event.tag)) event.waitUntil(handle(event.tag))
}
scope.addEventListener('sync', receive)
scope.addEventListener('periodicsync', receive)
scope.addEventListener('notificationclick', event => {
  if (event.notification.tag !== dueAlertTag) return
  event.notification.close()
  event.waitUntil((async () => {
    const windows = await scope.clients.matchAll({type:'window', includeUncontrolled:true})
    const existing = windows.find(client => new URL(client.url).pathname === '/')
    if (existing) await existing.focus()
    else await scope.clients.openWindow('/')
  })())
})
