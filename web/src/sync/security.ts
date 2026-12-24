import { Problem, type Access, type Api } from './cloud'

// Password, recovery code and device calls. The rules are in docs/69-username.md.
export type RecoveryStatus = { supported: boolean; createdAt: string | null }
export type RecoveryCode = { code: string; createdAt: string }
export type Device = { deviceId: string; channel: 'web' | 'android'; createdAt: string; lastUsedAt?: string | null; current: boolean }
export type Failure = 'wrong' | 'locked' | 'wait' | 'email' | 'invalid' | 'older' | 'denied' | 'unavailable' | 'unknown'

export const recoveryStatus = (api: Api) => api.call<RecoveryStatus>('auth/recovery-code')
export const changePassword = (api: Api, currentPassword: string, newPassword: string) =>
  api.call<void>('auth/password', { currentPassword, newPassword })
export const createCode = (api: Api, password: string) => api.call<RecoveryCode>('auth/recovery-code', { password })
export const recover = (api: Api, username: string, code: string, newPassword: string) =>
  api.call<void>('auth/recover', { username: username.trim(), code: code.trim(), newPassword })
export const devices = async (api: Api) => (await api.call<{ devices: Device[] }>('auth/devices')).devices
  .sort((a, b) => Number(b.current) - Number(a.current))
export const signOutDevice = (api: Api, deviceId: string) => api.call<void>('auth/revoke', { deviceId })

/** Undefined means the session itself ended, so the account dialog must handle the error. */
export function failure(error: unknown, signedIn: boolean): Failure | undefined {
  // Without an answer nobody knows whether the server acted.
  if (!(error instanceof Problem)) return 'unknown'
  if (error.status === 401 || error.status === 403)
    return signedIn ? undefined : error.status === 401 ? 'denied' : 'unavailable'
  if (error.message === 'password.incorrect') return 'wrong'
  if (error.message === 'password.locked') return 'locked'
  if (error.message === 'recovery.unsupported') return 'email'
  if (error.status === 429) return 'wait'
  if (error.status === 404) return 'older'
  if (error.status === 400) return 'invalid'
  return error.status >= 500 && error.message === 'cloud.error' ? 'unknown' : 'unavailable'
}

export function passwordProblem(fresh: string, repeat: string, current?: string): 'length' | 'same' | 'repeat' | undefined {
  if (fresh.length < 15 || fresh.length > 128) return 'length'
  if (fresh === current) return 'same'
  if (fresh !== repeat) return 'repeat'
}

export const completeCode = (value: string) => value.length <= 100 && (value.match(/[\p{L}\p{N}]/gu) ?? []).length === 28

const offer = 'hamrah-code-offer'
type Store = Pick<Storage, 'getItem' | 'setItem'>
export function offerClosed(storage: Store, access: Access) {
  try { return storage.getItem(offer) === access.actor.sessionId } catch { return false }
}
export function closeOffer(storage: Store, access: Access) {
  try { storage.setItem(offer, access.actor.sessionId) } catch { /* The offer returns after a reload. */ }
}
