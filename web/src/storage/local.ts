import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Draft } from '../assistant/parse'
import { question, type Selection, type Space } from '../confirmation/decision'
import { assess, assessDeletion, effective, paid, postings, reassess, validCorrection, type Correction,
  type Entry } from '../finance/money'
import { editableTask, sameTask, type Task } from '../planning/calendar'
import { backupDues, validateBackup, type Backup } from './backup'
import { uuid7 } from '../ids'
import { createDues, type Plan } from '../finance/dues'
import { localDay, validDay } from '../planning/calendar'
import type { Wallet } from '../finance/money'
import { retainedWriting, validateWritingList, type Writing } from './writing'
import { emptyRoutines, validateRoutines, type Routines } from './routines'

export type Model = { space: Space; entries: Entry[]; tasks: Task[] }
type Receipt = { operationId: string; digest: string }
interface GuestDB extends DBSchema {
  space: { key: string; value: Space }
  entries: { key: string; value: Entry }
  postings: { key: [string, number]; value: ReturnType<typeof postings>[number] }
  tasks: { key: string; value: Task }
  occurrences: { key: [string, string]; value: { taskId: string; slot: 'once'; zone: string } }
  consumed: { key: string; value: { itemId: string; operationId: string } }
  receipts: { key: string; value: Receipt }
}
type DB = IDBPDatabase<GuestDB>
const stores = ['space', 'entries', 'postings', 'tasks', 'occurrences', 'consumed', 'receipts'] as const
const account = { opening: null, unknown: 'warn', negative: 'warn' } as const

export async function saveRoutines(db: DB, expected: Space, next: Routines) {
  const validated = validateRoutines(next)
  const tx = db.transaction('space', 'readwrite')
  const owner = await tx.store.get('guest')
  if (!owner || owner.id !== expected.id ||
      JSON.stringify(owner.routines ?? emptyRoutines) !== JSON.stringify(expected.routines ?? emptyRoutines)) {
    await tx.done
    throw Error('routines.changed')
  }
  await tx.store.put({...owner, routines: validated}, 'guest')
  await tx.done
}

// Keep private writing in the single guest transaction. Cloud operations project supported
// sources explicitly and never carry this field.
export async function saveWriting(db: DB, expected: Space, previous: Writing | undefined, next: Writing | undefined) {
  const tx = db.transaction('space', 'readwrite')
  const owner = await tx.store.get('guest')
  if (!owner || owner.id !== expected.id) {
    await tx.done
    throw Error('writing.changed')
  }
  const current = retainedWriting(owner.writings ?? [])
  const id = previous?.id ?? next?.id
  const saved = current.find(row => row.id === id)
  if (JSON.stringify(saved) !== JSON.stringify(previous) || next && next.id !== id) {
    await tx.done
    throw Error('writing.changed')
  }
  try {
    const writings = validateWritingList([...current.filter(row => row.id !== id), ...(next ? [next] : [])])
    await tx.store.put({...owner, writings}, 'guest')
  } finally { await tx.done }
}

export async function connect(onStale: () => void = () => {}) {
  // Version 2 changes no store. It keeps an older client from opening data in which it would read income as spending.
  const db = await openDB<GuestDB>('hamrah-local', 2, {
    upgrade(db, version) {
      if (version) return
      db.createObjectStore('space')
      db.createObjectStore('tasks', { keyPath: 'id' })
      db.createObjectStore('occurrences', { keyPath: ['taskId', 'slot'] })
      db.createObjectStore('entries', { keyPath: 'id' })
      db.createObjectStore('postings', { keyPath: ['entryId', 'line'] })
      db.createObjectStore('consumed', { keyPath: 'itemId' })
      db.createObjectStore('receipts', { keyPath: 'operationId' })
    },
    blocking() {
      db.close()
      onStale()
    },
    blocked: onStale,
    terminated: onStale,
  })
  // Probe writes even on a previously initialized installation.
  const tx = db.transaction('space', 'readwrite')
  const existing = await tx.store.get('guest')
  const space: Space = existing ?? {
    id: uuid7(),
    version: 1,
    accounts: { wallet: account, bank: { ...account } },
  }
  if (space.writings) space.writings = retainedWriting(space.writings)
  await tx.store.put(space, 'guest')
  await tx.done
  if ((await db.get('space', 'guest'))?.id !== space.id) throw Error('storage')
  return db
}

export async function read(db: DB): Promise<Model> {
  const tx = db.transaction(['space', 'entries', 'tasks'])
  const [space, entries, tasks] = await Promise.all([
    tx.objectStore('space').get('guest'),
    tx.objectStore('entries').getAll(),
    tx.objectStore('tasks').getAll(),
  ])
  await tx.done
  if (!space) throw Error('storage')
  return { space, entries, tasks }
}

/** Everything a backup keeps. The unconfirmed draft and the receipts of finished commands stay out. */
export const snapshotOf = ({ space, tasks, entries }: Model): Backup => ({
  id: space.id, accounts: space.accounts, savedAt: new Date().toISOString(), tasks, entries,
  projects: space.projects, writings: space.writings, dues: backupDues(space), routines: space.routines,
})

const untouched = ({ opening, unknown, negative }: Space['accounts']['wallet']) =>
  opening === account.opening && unknown === account.unknown && negative === account.negative
/** Whether a restore would remove nothing. */
export const emptyGuest = ({ space, entries, tasks }: { space: Space; entries: unknown[]; tasks: unknown[] }) =>
  !entries.length && !tasks.length && !space.draft && !space.projects?.length && !space.dues?.length &&
  !space.closedDues?.length && !retainedWriting(space.writings ?? []).length && !space.routines?.habits.length &&
  !space.routines?.focus && untouched(space.accounts.wallet) && untouched(space.accounts.bank)

/**
 * Installs a backup, or a fresh space without one. Everything happens in one transaction, so an interrupted
 * run keeps the current data. Without `replace` the space must be empty.
 */
async function install(db: DB, expected: Space, snapshot: Backup | undefined, replace: boolean) {
  const tx = db.transaction(stores, 'readwrite')
  try {
    const owner = tx.objectStore('space')
    const before = await owner.get('guest')
    if (!before) throw Error('storage')
    if (replace) {
      // Notes and habits change without a new version. Compare all of it with what the person reviewed.
      if (JSON.stringify(before) !== JSON.stringify(expected)) throw Error('stale')
      for (const name of stores) await tx.objectStore(name).clear()
    } else {
      const [entries, tasks] = await Promise.all([tx.objectStore('entries').getAll(), tx.objectStore('tasks').getAll()])
      if (before.id !== expected.id || before.version !== expected.version || !emptyGuest({ space: before, entries, tasks }))
        throw Error('backup.notEmpty')
    }
    for (const row of snapshot?.entries ?? []) {
      await tx.objectStore('entries').add(row)
      for (const posting of postings(row)) await tx.objectStore('postings').add(posting)
    }
    for (const task of snapshot?.tasks ?? []) {
      await tx.objectStore('tasks').add(task)
      await tx.objectStore('occurrences').add({taskId: task.id, slot: 'once', zone:'Asia/Tehran'})
    }
    // The version keeps rising, so another tab cannot mistake the new content for an older one.
    const version = before.version + 1
    await owner.put(!snapshot ? { id: uuid7(), version, accounts: { wallet: account, bank: { ...account } } } : {
      id: snapshot.id, accounts:snapshot.accounts, version,
      ...(snapshot.projects ? {projects: snapshot.projects} : {}),
      ...(snapshot.dues ? {
        dues: snapshot.dues.filter(d => d.state === 'open').map(({state, ...slot}) => slot)
          .sort((a,b) => a.day.localeCompare(b.day)),
        closedDues: snapshot.dues.filter(d => d.state !== 'open'),
      } : {}),
      ...(snapshot.writings ? {writings: snapshot.writings} : {}),
      ...(snapshot.routines ? {routines: snapshot.routines} : {})}, 'guest')
    await tx.done
  } catch (e) {
    try { tx.abort() } catch { /* transaction already ended */ }
    await tx.done.catch(() => {})
    throw e
  }
}

export const restoreGuest = async (db: DB, input: Backup, expected: Space, replace = false) =>
  install(db, expected, validateBackup(input), replace)
export const eraseGuest = (db: DB, expected: Space) => install(db, expected, undefined, true)

export type Command =
  | { kind: 'schedule'; plan: Plan }
  | { kind: 'cancelPlan'; planId: string }
  | { kind: 'cancelDue'; id: string }
  | { kind: 'settle'; id: string; wallet: Wallet; day: string; operationId: string; approve: boolean }
  | { kind: 'draft'; draft?: Draft }
  | { kind: 'confirm'; selection: Selection; operationId: string; approve: boolean }
  | { kind: 'toggle'; id: string }
  | { kind: 'editTask'; before: Task; title: string; dueDate: string; dueTime: string }
  | { kind: 'deleteTask'; before: Task }
  | { kind: 'correct'; id: string; irr: string; operationId: string; approve: boolean } & Partial<Omit<Correction, 'irr'>>
  | { kind: 'deleteEntry'; id: string; operationId: string; approve: boolean }
  | { kind: 'accounts'; accounts: Space['accounts'] }

export async function execute(
  db: DB,
  expected: Space,
  command: Command,
  checkpoint?: (point: 'posting' | 'task') => void,
) {
  const tx = db.transaction(stores, 'readwrite')
  const owner = tx.objectStore('space')
  const receipts = tx.objectStore('receipts')
  try {
    const space = await owner.get('guest')
    if (!space || space.id !== expected.id) throw Error('stale')
    const digest = JSON.stringify([expected.id, expected.version, command])
    if ('operationId' in command) {
      const prior = await receipts.get(command.operationId)
      if (prior) {
        if (prior.digest !== digest) throw Error('conflict')
        await tx.done
        return
      }
    }
    if (expected.version !== space.version) throw Error('stale')
    const createdAt = new Date().toISOString()
    const insert = async (entry: Entry) => {
      await tx.objectStore('entries').add(entry)
      for (const row of postings(entry)) {
        await tx.objectStore('postings').add(row)
        checkpoint?.('posting')
      }
    }
    if (command.kind === 'schedule') {
      space.dues = [...(space.dues ?? []), ...createDues(command.plan)]
        .sort((a,b) => a.day.localeCompare(b.day))
    } else if (command.kind === 'cancelDue') {
      if (!space.dues?.some(d => d.id === command.id)) throw Error('stale')
      space.closedDues = [...(space.closedDues ?? []), {...space.dues.find(d => d.id === command.id)!, state:'cancelled'}]
      space.dues = space.dues.filter(d => d.id !== command.id)
    } else if (command.kind === 'cancelPlan') {
      if (!space.dues?.some(d => d.planId === command.planId)) throw Error('stale')
      space.closedDues = [...(space.closedDues ?? []), ...space.dues.filter(d => d.planId === command.planId)
        .map(d => ({...d, state:'cancelled' as const}))]
      space.dues = space.dues.filter(d => d.planId !== command.planId)
    } else if (command.kind === 'settle') {
      const { id, wallet, day, operationId } = command
      const due = space.dues?.find(d => d.id === id)
      if (!due || !validDay(day) || day > localDay(new Date(createdAt), 'Asia/Tehran')) throw Error('stale')
      const entries = await tx.objectStore('entries').getAll()
      const {policy} = assess(space.accounts[wallet], paid(entries, wallet), due.irr)
      if (policy === 'block' || (policy === 'warn' && !command.approve)) throw Error('warning')
      await tx.objectStore('consumed').add({ itemId:id, operationId })
      const paymentId = uuid7()
      space.closedDues = [...(space.closedDues ?? []), {...due, state:'paid', paymentId}]
      await insert({ id:paymentId, root:paymentId, title:due.title, wallet, category:'other', irr:due.irr,
        businessDate:day, suggestion:null, version:1, kind:'purchase', createdAt, capturedAt:createdAt })
      space.dues = space.dues?.filter(d => d.id !== id)
    } else if (command.kind === 'draft') {
      space.draft = command.draft
    } else if (command.kind === 'accounts') {
      space.accounts = command.accounts
    } else if (command.kind === 'toggle') {
      const task = await tx.objectStore('tasks').get(command.id)
      if (!task) throw Error('stale')
      await tx.objectStore('tasks').put({ ...task, done: !task.done })
    } else if (command.kind === 'editTask' || command.kind === 'deleteTask') {
      const { before } = command
      const task = await tx.objectStore('tasks').get(before.id)
      if (!task || !sameTask(task, before)) throw Error('stale')
      if (command.kind === 'editTask') {
        const next = { ...task, title: command.title.trim(), dueDate: command.dueDate, dueTime: command.dueTime }
        if (!editableTask(next, task)) throw Error('task')
        await tx.objectStore('tasks').put(next)
      } else {
        await tx.objectStore('tasks').delete(task.id)
        await tx.objectStore('occurrences').delete([task.id, 'once'])
        // A backup is valid only when every project link names a saved task.
        if (space.projects) space.projects = space.projects.map(project =>
          ({ ...project, taskIds: project.taskIds.filter(id => id !== task.id) }))
      }
    } else if (command.kind === 'confirm') {
      const draft = space.draft
      if (!draft) throw Error('stale')
      const { selection, operationId } = command
      const warning = question(space, await tx.objectStore('entries').getAll(), selection)
      if (warning && (warning.policy === 'block' || !command.approve)) throw Error('warning')
      if (selection !== 'task') {
        const p = draft.purchase!
        await tx.objectStore('consumed').add({ itemId: p.id, operationId })
        await insert({ ...p, ...(p.income && { category: 'other' }), irr: p.irr!, root: p.id, version: 1, kind: 'purchase', createdAt, capturedAt: draft.capturedAt })
        delete draft.purchase
      }
      if (selection !== 'purchase') {
        const t = draft.task!
        await tx.objectStore('consumed').add({ itemId: t.id, operationId })
        await tx.objectStore('tasks').add(t)
        checkpoint?.('task')
        await tx.objectStore('occurrences').add({ taskId: t.id, slot: 'once', zone: draft.zone })
        delete draft.task
      }
      if (!draft.task && !draft.purchase) delete space.draft
    } else {
      const entries = effective(await tx.objectStore('entries').getAll())
      const current = entries.find((x) => x.id === command.id)
      if (!current) throw Error('stale')
      // It repeats its parent in full. A settled due keeps pointing at the root purchase.
      const reversal: Entry = { ...current, kind: 'reversal', id: uuid7(), previous: current.id, createdAt,
        version: current.version + 1 }
      if (command.kind === 'deleteEntry') {
        const { policy } = assessDeletion(space.accounts, entries, current)
        if (policy === 'block' || (policy === 'warn' && !command.approve)) throw Error('warning')
        await insert(reversal)
        const settled = space.closedDues?.find(d => d.paymentId === current.root)
        if (settled) {
          const { state, paymentId, ...due } = settled
          space.closedDues = space.closedDues!.filter(d => d.id !== due.id)
          space.dues = [...(space.dues ?? []), due].sort((a,b) => a.day.localeCompare(b.day))
          // A slot is used once. Reopened, it can be paid again.
          await tx.objectStore('consumed').delete(due.id)
        }
      } else {
        const { title = current.title, businessDate = current.businessDate, category = current.category,
          wallet = current.wallet, irr } = command
        const change: Correction = { title: title === current.title ? title : title.trim(), businessDate, category, wallet, irr }
        if (!validCorrection(current, change, localDay(new Date(createdAt), 'Asia/Tehran'))) throw Error('entry')
        const { policy } = reassess(space.accounts, entries, current, change)
        if (policy === 'block' || (policy === 'warn' && !command.approve)) throw Error('warning')
        await insert(reversal)
        await insert({ ...reversal, ...change, kind: 'replacement', id: uuid7() })
      }
    }
    if ('operationId' in command) await receipts.add({ operationId: command.operationId, digest })
    await owner.put({ ...space, version: space.version + 1 }, 'guest')
    await tx.done
  } catch (error) {
    try {
      tx.abort()
    } catch {
      /* Already aborted by IndexedDB. */
    }
    await tx.done.catch(() => {})
    throw error
  }
}
