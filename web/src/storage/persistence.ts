/** `kept`: the browser promised not to clear this site's data on its own. */
export type Persistence = 'kept' | 'clearable' | 'unknown'
const askedKey = 'hamrah-storage-asked'

export async function persistence(): Promise<Persistence> {
  try { return await navigator.storage.persisted() ? 'kept' : 'clearable' } catch { return 'unknown' }
}

export async function askToKeep(): Promise<Persistence> {
  try { localStorage.setItem(askedKey, 'yes') } catch { /* asked once per visit then */ }
  try { return await navigator.storage.persist() ? 'kept' : 'clearable' } catch { return 'unknown' }
}

let asked = false
/** Asks once, after the first record worth keeping was saved. Some browsers show their own question for it. */
export async function askAfterSaving() {
  try { asked ||= !!localStorage.getItem(askedKey) } catch { /* use the flag of this visit */ }
  if (asked) return
  asked = true
  if (await persistence() === 'clearable') await askToKeep()
}
