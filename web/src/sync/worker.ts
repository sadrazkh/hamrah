import { connect } from '../storage/local'
import { appLockEnabled, dueBackup } from '../storage/schedule'
import { Api } from './cloud'
import { permission } from './outbox'
import { backgroundSync, syncTag } from './background'

type WorkerSync = {tag: string; waitUntil(work: Promise<unknown>): void}
const scope = self as unknown as {
  addEventListener(type: 'sync' | 'periodicsync', handler: (event: WorkerSync) => void): void
  registration: {periodicSync?: {unregister(tag:string): Promise<void>}}
}
async function currentSource() {
  const db = await connect()
  try { return (await db.get('space','guest'))?.id } finally { db.close() }
}

async function handle(tag: string) {
  if (await appLockEnabled()) return
  if (tag === 'hamrah-backup-v1') return dueBackup()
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

function receive(event: WorkerSync) {
  if (event.tag === syncTag || event.tag === 'hamrah-backup-v1') event.waitUntil(handle(event.tag))
}
scope.addEventListener('sync', receive)
scope.addEventListener('periodicsync', receive)
