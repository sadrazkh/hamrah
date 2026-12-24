import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { deleteDB, openDB } from 'idb'
import { parse } from '../src/assistant/parse'
import { dueSettings, guestDueScope, saveDueSettings } from '../src/finance/due-alerts'
import { effective, paid } from '../src/finance/money'
import { uuid7 } from '../src/ids'
import { seal, unseal } from '../src/storage/backup'
import { connect, emptyGuest, eraseGuest, execute, read, restoreGuest, saveRoutines, snapshotOf, type Command } from '../src/storage/local'
import { guestLinks, releaseGuest } from '../src/storage/links'
import { options, schedule } from '../src/storage/schedule'

const secret = 'رمز ساختگی آزمون ۱۲۳', zone = 'Asia/Tehran'
type DB = Awaited<ReturnType<typeof connect>>
const databases = new Set<DB>()
async function open() {
  const db = await connect()
  databases.add(db)
  return db
}
afterEach(async () => {
  for (const db of databases) db.close()
  databases.clear()
  for (const name of ['hamrah-local', 'hamrah-local-settings']) await deleteDB(name)
})
const run = async (db: DB, command: Command) => execute(db, (await read(db)).space, command)
async function say(db: DB, message: string) {
  const draft = parse(message, false, new Date(), zone)
  await run(db, { kind: 'draft', draft })
  await run(db, { kind: 'confirm', selection: draft.task ? 'task' : 'purchase', operationId: uuid7(), approve: true })
}
const stores = ['entries', 'postings', 'tasks', 'occurrences', 'consumed', 'receipts'] as const
const counts = async (db: DB) => Promise.all(stores.map(name => db.count(name)))

/** The archive of another device: one task and one corrected expense. */
async function foreign() {
  const db = await open()
  await say(db, 'فردا ساعت ۹ با سارا تماس بگیرم')
  await say(db, '۲۰۰ هزار تومان ناهار خریدم')
  const [entry] = effective((await read(db)).entries)
  await run(db, { kind: 'correct', id: entry.id, irr: '3000000', operationId: uuid7(), approve: true })
  const file = await seal(snapshotOf(await read(db)), secret)
  db.close()
  databases.delete(db)
  await deleteDB('hamrah-local')
  return unseal(file, secret)
}

test('a space with data is replaced only on request, as a whole and never merged', async () => {
  const backup = await foreign()
  const db = await open()
  assert.equal(emptyGuest(await read(db)), true)
  await say(db, 'امروز ساعت ۱۸ با سمیرا تماس بگیرم')
  await say(db, '۵۰ هزار تومان تاکسی خریدم')
  await run(db, { kind: 'accounts', accounts: { wallet: { opening: '0', unknown: 'block', negative: 'allow' }, bank: { opening: null, unknown: 'warn', negative: 'warn' } } })
  await run(db, { kind: 'draft', draft: parse('۷۰ هزار تومان نان خریدم', false, new Date(), zone) })
  const before = await read(db)
  assert.equal(emptyGuest(before), false)
  await assert.rejects(restoreGuest(db, backup, before.space), /backup.notEmpty/)
  assert.deepEqual(await read(db), before)
  await restoreGuest(db, backup, before.space, true)
  const after = await read(db)
  assert.equal(after.space.id, backup.id)
  assert.equal(after.space.version, before.space.version + 1)
  assert.equal(after.space.draft, undefined)
  assert.deepEqual(after.space.accounts, backup.accounts)
  assert.deepEqual(after.tasks, backup.tasks)
  assert.equal(paid(after.entries), 3000000n)
  assert.deepEqual(await counts(db), [3, 6, 1, 1, 0, 0])
  // The replaced space keeps working.
  await say(db, '۵۰ هزار تومان تاکسی خریدم')
  assert.equal(paid((await read(db)).entries), 3500000n)
})

test('any change after the safety copy stops the replacement and the erasure', async () => {
  const backup = await foreign()
  const db = await open()
  await say(db, 'امروز ساعت ۱۸ با سمیرا تماس بگیرم')
  const { space } = await read(db)
  // Habits and notes do not raise the space version, so the whole space is compared.
  await saveRoutines(db, space, { habits: [{ id: uuid7(), title: 'ورزش', anchorDate: '2026-12-01', hidden: false, days: [] }], focus: null })
  const changed = await read(db)
  assert.equal(changed.space.version, space.version)
  await assert.rejects(restoreGuest(db, backup, space, true), /stale/)
  await assert.rejects(eraseGuest(db, space), /stale/)
  assert.deepEqual(await read(db), changed)
})

test('a damaged file or an interrupted write leaves the current data as it was', async () => {
  const backup = await foreign()
  const db = await open()
  await say(db, 'امروز ساعت ۱۸ با سمیرا تماس بگیرم')
  const before = await read(db), rows = await counts(db)
  await assert.rejects(restoreGuest(db, { ...backup, entries: backup.entries.slice(1) }, before.space, true), /backup.invalid/)
  const add = IDBObjectStore.prototype.add
  IDBObjectStore.prototype.add = function (value, key) {
    if (this.name === 'postings') throw Error('interrupted')
    return add.call(this, value, key)
  }
  try { await assert.rejects(restoreGuest(db, backup, before.space, true), /interrupted/) }
  finally { IDBObjectStore.prototype.add = add }
  assert.deepEqual(await read(db), before)
  assert.deepEqual(await counts(db), rows)
})

test('erasing leaves a fresh space that can be used and restored into', async () => {
  const backup = await foreign()
  const db = await open()
  await say(db, 'امروز ساعت ۱۸ با سمیرا تماس بگیرم')
  await say(db, '۵۰ هزار تومان تاکسی خریدم')
  await run(db, { kind: 'schedule', plan: { type: 'rent', title: 'اجاره', irr: '9000000', first: '2027-01-05', count: 2, missing: 'last', calendar: 'persian' } })
  const before = await read(db)
  await eraseGuest(db, before.space)
  const after = await read(db)
  assert.deepEqual(await counts(db), [0, 0, 0, 0, 0, 0])
  assert.notEqual(after.space.id, before.space.id)
  assert.deepEqual(Object.keys(after.space).sort(), ['accounts', 'id', 'version'])
  assert.ok(after.space.version > before.space.version)
  assert.equal(emptyGuest(after), true)
  await restoreGuest(db, backup, after.space)
  assert.equal((await read(db)).tasks.length, 1)
})

test('device settings of the removed space go with it and nothing of the cloud account does', async () => {
  const source = uuid7(), other = uuid7()
  const settings = await options()
  await settings.put('options', { token: 'x', space: source, interval: 1, last: 0, deferred: false }, 'backup')
  await settings.put('options', { salt: 'x' }, 'lockedApp')
  settings.close()
  await saveDueSettings(guestDueScope(source), { time: '09:00', notifications: false, fa: true })
  await saveDueSettings('cloud/user/space', { time: '10:00', notifications: false, fa: true })
  const { queued } = await import('../src/sync/cloud')
  const access = { actor: { userId: 'u', workspaceIds: ['w'] }, workspaceId: 'w' } as never
  await queued(access, source)
  const cloud = await openDB('hamrah-connected')
  await cloud.put('cloud', { epoch: '1' }, 'u/w')
  for (const id of [source, other]) await cloud.put('jobs', { plan: id }, 'u/w/' + id)
  assert.deepEqual(await guestLinks(other), { backup: false, dues: false, transfer: true })
  assert.deepEqual(await guestLinks(source), { backup: true, dues: true, transfer: true })

  await releaseGuest(source)
  assert.deepEqual(await guestLinks(source), { backup: false, dues: false, transfer: false })
  assert.equal(await schedule(), undefined)
  assert.equal(await dueSettings(guestDueScope(source)), undefined)
  assert.ok(await dueSettings('cloud/user/space'))
  assert.deepEqual([await cloud.getAllKeys('jobs'), await cloud.count('cloud')], [['u/w/' + other], 1])
  cloud.close()
  const kept = await options()
  assert.ok(await kept.get('options', 'lockedApp'))
  kept.close()
})
