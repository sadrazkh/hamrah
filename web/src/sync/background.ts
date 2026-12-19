import { appLockEnabled } from '../storage/schedule'
import { Api, Problem, queued, refresh, type Access } from './cloud'
import { drain, permission, revoke, setBackground } from './outbox'

export const syncTag = 'hamrah-cloud-v1'
type Registration = {
  active: unknown
  sync?: { register(tag: string): Promise<void> }
  periodicSync?: {
    register(tag: string, options: {minInterval: number}): Promise<void>
    unregister(tag: string): Promise<void>
  }
}

async function registration(): Promise<Registration | undefined> {
  if (!navigator.locks || !navigator.serviceWorker) return
  const worker: Registration | undefined = await navigator.serviceWorker.getRegistration()
  if (worker?.active && (worker.sync || worker.periodicSync)) return worker
}

export async function scheduleSync(worker?: Registration, periodic = true) {
  const jobs: Promise<void>[] = []
  if (worker?.sync) jobs.push(worker.sync.register(syncTag))
  if (worker?.periodicSync && periodic) jobs.push(worker.periodicSync.register(syncTag,{minInterval:15 * 60_000}))
  return (await Promise.allSettled(jobs)).some(result => result.status === 'fulfilled')
}

export async function disablePeriodic() {
  try { await (await registration())?.periodicSync?.unregister(syncTag) } catch { /* revoked grants stay inert */ }
}

export async function configureSync(access: Access, source: string, enabled: boolean) {
  if (!enabled) {
    await setBackground(access,source,false)
    await disablePeriodic()
    return false
  }
  if (await appLockEnabled()) return false
  const worker = await registration()
  if (!worker) return false
  await setBackground(access,source,true)
  try {
    if (await scheduleSync(worker)) return true
  } catch { /* deny on failed registration */ }
  await setBackground(access,source,false)
  return false
}

export async function wakeOnReconnect(access: Access, source: string) {
  const saved = await permission(access)
  if (!saved?.background || saved.source !== source || await appLockEnabled()) return
  await scheduleSync(await registration(),false)
}

// Caller holds hamrah-account across verification, refresh and outbox reconciliation.
export async function backgroundSync(api: Api, currentSource: () => Promise<string | undefined>,
    locked = appLockEnabled) {
  if (await locked()) return
  const saved = await permission()
  if (!saved?.background || saved.source !== await currentSource()) return
  const {access,source} = saved
  if (await queued(access,source)) return
  const paused = Error('background.paused')
  class ScopedApi extends Api {
    override async call<T>(path: string, body?: unknown): Promise<T> {
      if (await locked()) throw paused
      const active = await permission(access)
      if (!active?.background || active.source !== source) throw paused
      return api.call<T>(path,body)
    }
  }
  const scoped = new ScopedApi()
  try {
    await scoped.verify(access)
    const caps = await scoped.call<{supportedSchemas:number[];supportedCommands?:string[]}>('capabilities')
    if (!caps.supportedSchemas.includes(1)) return
    const cloud = await refresh(scoped,access)
    await drain(scoped, access, source, cloud, caps.supportedCommands ?? [])
    return 'updated'
  } catch (e) {
    if (e === paused) return
    if (!(e instanceof Problem && [401,403].includes(e.status))) throw e
    await revoke()
    return 'revoked'
  }
}
