import { openDB } from 'idb'
import { backupDues, backupKey, seal } from './backup'
import { connect, read } from './local'

export const day = 86400000
type Destination = FileSystemDirectoryHandle & {
  queryPermission: (options: {mode:'readwrite'}) => Promise<PermissionState>
}
export type Schedule = {
  token: string; key: CryptoKey; folder: Destination; space: string
  interval: number; last: number; deferred: boolean
}
export const options = () => openDB('hamrah-local-settings', 1, {
  upgrade(db) { db.createObjectStore('options') },
})
async function get<T>(name: string): Promise<T | undefined> {
  const db = await options()
  try { return await db.get('options', name) } finally { db.close() }
}
export const appLockEnabled = async () => !!await get('lockedApp')
export const schedule = () => get<Schedule>('backup')
const event = 'hamrah-backup-v1'

async function configurePeriodic(active: boolean) {
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    const periodic = (registration as unknown as {periodicSync?: {
      register(name:string, options:{minInterval:number}):Promise<void>
      unregister(name:string):Promise<void>
    }})?.periodicSync
    if (!periodic) return
    if (active) await periodic.register(event, {minInterval:day})
    else await periodic.unregister(event)
  } catch { /* The open, unlocked application still performs due checks. */ }
}

export async function disableBackup() {
  const db = await options()
  try { await db.delete('options','backup') } finally { db.close() }
  await configurePeriodic(false)
}
export async function enableBackup(space: string, password: string, interval: number) {
  if (interval !== day && interval !== day * 7) throw Error('interval')
  const folder = await (window as unknown as {
    showDirectoryPicker(options: {mode:'readwrite'}): Promise<Destination>
  }).showDirectoryPicker({mode:'readwrite'})
  const config: Schedule = {token:crypto.randomUUID(), space, folder, interval, last:0, deferred:false,
    key:await backupKey(password)}
  const db = await options()
  try { await db.put('options', config, 'backup') } finally { db.close() }
  await configurePeriodic(true)
  await dueBackup(true)
}

async function update(config: Schedule, success: boolean) {
  const db = await options()
  try {
    const tx = db.transaction('options','readwrite')
    const current: Schedule | undefined = await tx.store.get('backup')
    if (current?.token === config.token) {
      await tx.store.put({...current, last:success ? Date.now() : current.last, deferred:!success}, 'backup')
    }
    await tx.done
  } finally { db.close() }
}

// Worker calls never pass true. The UI passes true only while visible and unlocked.
export async function dueBackup(inApp = false): Promise<void> {
  const allowed = async () => inApp
    ? typeof document !== 'undefined' && document.visibilityState === 'visible' && document.documentElement.dataset.hamrahOpen === 'yes'
    : !(await appLockEnabled())
  if (!await allowed()) return
  async function perform() {
    if (!await allowed()) return
    const config = await schedule()
    if (!config || Date.now() - config.last < config.interval) return
    try {
      if (await config.folder.queryPermission({mode:'readwrite'}) !== 'granted') throw Error('destination')
      const guest = await connect()
      let model
      try { model = await read(guest) } finally { guest.close() }
      if (model.space.id !== config.space) throw Error('changed')
      const savedAt = new Date().toISOString()
      const data = await seal({id:config.space, accounts:model.space.accounts, savedAt,
        projects:model.space.projects, tasks:model.tasks, entries:model.entries, writings:model.space.writings, dues:backupDues(model.space), routines:model.space.routines},config.key)
      if (!await allowed() || (await schedule())?.token !== config.token) return
      const filename = 'hamrah-' + savedAt.slice(0,10) + '-' + crypto.randomUUID() + '.hmrb'
      const file = await config.folder.getFileHandle(filename, {create:true})
      const writer = await file.createWritable()
      try {
        await writer.write(data)
        if (!await allowed() || (await schedule())?.token !== config.token) throw Error('paused')
        await writer.close()
      } catch (error) {
        await writer.abort().catch(() => {})
        throw error
      }
      if ((await file.getFile()).size !== data.length) throw Error('incomplete')
      await update(config, true)
    } catch { await update(config, false) }
  }
  if (navigator.locks) await navigator.locks.request('hamrah-backup', perform)
  else await perform()
}
