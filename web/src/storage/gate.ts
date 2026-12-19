import { options } from './schedule'

type Gate = { salt: Uint8Array<ArrayBuffer>; hash: Uint8Array<ArrayBuffer>; attempts:number; next:number }
async function fingerprint(secret: string, salt: Uint8Array<ArrayBuffer>) {
  if (secret.trim().length < 8 || secret.length > 128) throw Error('length')
  const raw = new TextEncoder().encode(secret)
  const key = await crypto.subtle.importKey('raw',raw,'PBKDF2',false,['deriveBits'])
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2',salt,hash:'SHA-256',iterations:600000},key,256)
  return new Uint8Array(bits)
}
export async function enroll(secret: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await fingerprint(secret,salt)
  const db = await options()
  try { await db.add('options',{salt,hash,attempts:0,next:0},'lockedApp') } finally { db.close() }
}
export async function verify(secret: string, disable = false) {
  const db = await options()
  try {
    const gate: Gate | undefined = await db.get('options','lockedApp')
    if (!gate || gate.next > Date.now()) return false
    const hash = await fingerprint(secret,gate.salt)
    const tx = db.transaction('options','readwrite')
    const latest: Gate | undefined = await tx.store.get('lockedApp')
    if (!latest || latest.next > Date.now() ||
        !gate.salt.every((x,i) => latest.salt[i] === x)) return false
    const ok = hash.every((x,i) => latest.hash[i] === x)
    if (ok && disable) await tx.store.delete('lockedApp')
    else {
      const attempts = ok ? 0 : latest.attempts + 1
      const next = attempts < 5 ? 0 : Date.now() + Math.min(300000, 5000 * 2 ** (attempts-5))
      await tx.store.put({...latest, attempts, next},'lockedApp')
    }
    await tx.done
    return ok
  } finally { db.close() }
}
