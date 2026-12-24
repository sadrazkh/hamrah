import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { deleteDB } from 'idb'
import { parse } from '../src/assistant/parse'
import { effective, paid, postings, type Account, type Entry } from '../src/finance/money'
import { uuid7 } from '../src/ids'
import { localDay, nextDay } from '../src/planning/calendar'
import { backupDues, seal, unseal, validateBackup, type Backup } from '../src/storage/backup'
import { connect, execute, read, restoreGuest, type Command } from '../src/storage/local'
import { eligible, guestPlans } from '../src/sync/cloud'

const zone = 'Asia/Tehran', secret = 'رمز ساختگی آزمون ۱۲۳'
const today = localDay(new Date(), zone)
const unknown: Account = { opening: null, unknown: 'warn', negative: 'warn' }
const strict: Account = { opening: '0', unknown: 'block', negative: 'block' }
const databases = new Set<Awaited<ReturnType<typeof connect>>>()
type DB = Awaited<ReturnType<typeof connect>>
async function open() {
  const db = await connect()
  databases.add(db)
  return db
}
afterEach(async () => {
  for (const db of databases) db.close()
  databases.clear()
  await deleteDB('hamrah-local')
})
const run = async (db: DB, command: Command) => execute(db, (await read(db)).space, command)
async function say(db: DB, message: string) {
  await run(db, { kind: 'draft', draft: parse(message, false, new Date(), zone) })
  await run(db, { kind: 'confirm', selection: 'purchase', operationId: uuid7(), approve: true })
}
const latest = async (db: DB) => effective((await read(db)).entries)
type Change = Partial<Pick<Entry, 'title' | 'businessDate' | 'category' | 'wallet' | 'irr'>>
async function correct(db: DB, entry: Entry, change: Change, approve = false) {
  await run(db, { kind: 'correct', id: entry.id, irr: entry.irr, ...change, operationId: uuid7(), approve })
}
async function remove(db: DB, entry: Entry, approve = false) {
  await run(db, { kind: 'deleteEntry', id: entry.id, operationId: uuid7(), approve })
}
const balances = async (db: DB) => {
  const { entries } = await read(db)
  const rows = await db.getAll('postings')
  // The stored lines, the entries and the current list must agree on every wallet.
  return Object.fromEntries((['wallet', 'bank'] as const).map(wallet => {
    const lines = rows.filter(r => r.account === wallet)
      .reduce((sum, r) => sum + BigInt(r.irr) * (r.side === 'credit' ? 1n : -1n), 0n)
    assert.equal(lines, paid(entries, wallet))
    assert.equal(lines, paid(effective(entries), wallet))
    return [wallet, lines]
  }))
}

test('every field of an expense can be corrected and the ledger keeps the earlier entry', async () => {
  const db = await open()
  await say(db, '۲۰۰ هزار تومان ناهار خریدم')
  const [before] = await latest(db)
  const change = { title: 'تاکسی', businessDate: '2026-01-05', category: 'transport', wallet: 'bank', irr: '2500000' } as const
  await assert.rejects(correct(db, before, change), /warning/)
  await correct(db, before, { ...change, title: ' تاکسی ' }, true)
  const { entries } = await read(db)
  assert.equal(entries.length, 3)
  const reversal = entries.find(e => e.kind === 'reversal')!, replacement = entries.find(e => e.kind === 'replacement')!
  assert.deepEqual({ ...reversal, id: '', createdAt: '' },
    { ...before, id: '', createdAt: '', kind: 'reversal', previous: before.id, version: 2 })
  assert.deepEqual({ ...replacement, id: '', createdAt: '' },
    { ...before, ...change, id: '', createdAt: '', kind: 'replacement', previous: before.id, version: 2 })
  assert.equal(reversal.createdAt, replacement.createdAt)
  for (const entry of entries) assert.deepEqual((await db.getAll('postings')).filter(p => p.entryId === entry.id), postings(entry))
  assert.deepEqual(await balances(db), { wallet: 0n, bank: 2500000n })

  // A second correction starts from the replacement, not from the original.
  await correct(db, replacement, { category: 'food' })
  const [last] = await latest(db)
  assert.deepEqual([last.version, last.previous, last.category, last.title], [3, replacement.id, 'food', 'تاکسی'])
  await assert.rejects(correct(db, before, { title: 'قدیمی' }, true), /stale/)
})

test('only money that leaves a wallet needs a decision', async () => {
  const db = await open()
  await say(db, '۲۰۰ هزار تومان ناهار خریدم')
  await say(db, 'علی بهم ۵۰۰ هزار تومان داد')
  await run(db, { kind: 'accounts', accounts: { wallet: strict, bank: unknown } })
  const find = async (income: boolean) => (await latest(db)).find(e => !!e.income === income)!

  // Title, day and category move no money, whatever the policy says.
  await correct(db, await find(false), { title: 'شام', businessDate: '2026-01-05', category: 'other' })
  // The bank has no known balance, so an expense moved there asks first.
  await assert.rejects(correct(db, await find(false), { wallet: 'bank' }), /warning/)
  await correct(db, await find(false), { wallet: 'bank' }, true)
  // Money that was received but already spent cannot leave the wallet.
  await say(db, '۴۰۰ هزار تومان کفش خریدم')
  await assert.rejects(correct(db, await find(true), { wallet: 'bank' }, true), /warning/)
  assert.deepEqual(await balances(db), { wallet: -1000000n, bank: 2000000n })
  // The new wallet of an expense carries the new amount.
  const shoes = (await latest(db)).find(e => e.irr === '4000000')!
  await correct(db, shoes, { wallet: 'bank' }, true)
  await assert.rejects(correct(db, (await latest(db)).find(e => e.root === shoes.root)!, { wallet: 'wallet', irr: '5000001' }, true), /warning/)
  await correct(db, (await latest(db)).find(e => e.root === shoes.root)!, { wallet: 'wallet', irr: '5000000' })
  await correct(db, await find(true), { title: 'عیدی' })
  assert.deepEqual(await balances(db), { wallet: 0n, bank: 2000000n })
})

test('an unusable or empty correction changes nothing', async () => {
  const db = await open()
  await say(db, 'علی بهم ۵۰۰ هزار تومان داد')
  const [entry] = await latest(db)
  for (const change of [{}, { title: ' ' }, { title: 'a'.repeat(121) }, { businessDate: '' }, { businessDate: '2026-02-30' },
    { businessDate: '1899-12-31' }, { businessDate: nextDay(today) }, { category: 'food' }, { category: 'x' as 'food' }, { wallet: 'x' as 'bank' },
    { irr: '0' }, { irr: '-5' }, { irr: '9223372036854775808' }, { irr: '010' }] satisfies Change[])
    await assert.rejects(correct(db, entry, change, true), /entry/, JSON.stringify(change))
  assert.deepEqual((await read(db)).entries, [entry])
})

test('a title from before the limit may stay while the amount changes', async () => {
  const db = await open()
  await run(db, { kind: 'draft', draft: parse('a'.repeat(300) + ' ۲۰۰ هزار تومان خریدم', false, new Date(), zone, 'purchase') })
  await run(db, { kind: 'confirm', selection: 'purchase', operationId: uuid7(), approve: true })
  const [entry] = await latest(db)
  assert.ok(entry.title.length > 120)
  await correct(db, entry, { irr: '3000000' }, true)
  assert.equal((await latest(db))[0].irr, '3000000')
})

async function settled() {
  const db = await open()
  await run(db, { kind: 'schedule', plan: { type: 'rent', title: 'اجاره', irr: '9000000', first: today, count: 2, missing: 'last', calendar: 'persian' } })
  const [due] = (await read(db)).space.dues!
  await run(db, { kind: 'settle', id: due.id, wallet: 'bank', day: today, operationId: uuid7(), approve: true })
  return { db, due }
}

test('a corrected payment stays the payment of its due', async () => {
  const { db, due } = await settled()
  const [payment] = await latest(db)
  assert.equal(guestPlans(await read(db)).length, 1)
  await correct(db, payment, { title: 'اجارهٔ دی', irr: '9500000', wallet: 'wallet', businessDate: '2026-01-05', category: 'food' }, true)
  const { space, entries } = await read(db)
  const closed = space.closedDues!.find(d => d.id === due.id)!
  assert.deepEqual([closed.state, closed.paymentId, closed.irr, closed.title], ['paid', payment.root, '9000000', 'اجاره'])
  assert.equal(space.dues!.length, 1)
  validateBackup({ id: space.id, savedAt: '2026-12-21T11:30:00Z', accounts: space.accounts, tasks: [], entries, dues: backupDues(space) })
  // The released server accepts neither a corrected expense nor a plan paid by one. Both stay on the device.
  assert.deepEqual(eligible(await read(db)).expenses, [])
  assert.deepEqual(guestPlans(await read(db)), [])
})

const header = (file: Uint8Array) => new TextDecoder().decode(file.slice(0, 5))
async function archive(db: DB): Promise<Backup> {
  const { space, entries, tasks } = await read(db)
  return { id: space.id, savedAt: '2026-12-21T11:30:00Z', accounts: space.accounts, tasks, entries, dues: backupDues(space) }
}

test('only a changed title, day, category or wallet needs a version 7 reader', async () => {
  const db = await open()
  await say(db, '۲۰۰ هزار تومان ناهار خریدم')
  await correct(db, (await latest(db))[0], { irr: '3000000' }, true)
  assert.equal(header(await seal(await archive(db), secret)), 'HMRB1')
  await say(db, 'علی بهم ۵۰۰ هزار تومان داد')
  assert.equal(header(await seal(await archive(db), secret)), 'HMRB6')
  for (const change of [{ title: 'شام' }, { businessDate: '2026-01-05' }, { category: 'other' }, { wallet: 'bank' }] satisfies Change[]) {
    const input = await archive(db)
    const row = input.entries.find(e => e.kind === 'replacement')!
    input.entries = input.entries.map(e => e === row ? { ...e, ...change } : e)
    assert.equal(header(await seal(input, secret)), 'HMRB7', JSON.stringify(change))
  }
})

test('a corrected ledger with a paid due restores with the same balances', async () => {
  const { db } = await settled()
  await correct(db, (await latest(db))[0], { title: 'اجارهٔ دی', wallet: 'wallet', businessDate: '2026-01-05' }, true)
  await say(db, 'علی بهم ۵۰۰ هزار تومان داد')
  const before = { rows: await latest(db), totals: await balances(db) }
  const file = await seal(await archive(db), secret)
  assert.equal(header(file), 'HMRB7')
  db.close()
  await deleteDB('hamrah-local')
  const fresh = await open()
  await restoreGuest(fresh, await unseal(file, secret), (await read(fresh)).space)
  assert.deepEqual(await balances(fresh), before.totals)
  assert.deepEqual((await latest(fresh)).map(e => [e.root, e.title, e.businessDate, e.wallet]).sort(),
    before.rows.map(e => [e.root, e.title, e.businessDate, e.wallet]).sort())
})

/** Writes any payload under any header, as a damaged or foreign file would. */
async function forge(version: number, input: Backup) {
  const encoder = new TextEncoder(), prefix = crypto.getRandomValues(new Uint8Array(33))
  prefix.set(encoder.encode('HMRB' + version))
  const material = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: prefix.slice(5, 21), iterations: 600000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: prefix.slice(21), additionalData: prefix }, key,
    encoder.encode(JSON.stringify(input))))
  const file = new Uint8Array(33 + data.length)
  file.set(prefix)
  file.set(data, 33)
  return file
}

test('changed fields under an older header, and version 7 without them, are refused', async () => {
  const db = await open()
  await say(db, '۲۰۰ هزار تومان ناهار خریدم')
  await correct(db, (await latest(db))[0], { irr: '3000000' }, true)
  const plain = await archive(db)
  await correct(db, (await latest(db))[0], { title: 'شام' })
  const changed = await archive(db)
  delete plain.dues
  delete changed.dues
  await unseal(await forge(1, plain), secret)
  await unseal(await forge(7, changed), secret)
  for (const [version, input] of [[1, changed], [6, changed], [7, plain], [8, changed]] as const)
    await assert.rejects(unseal(await forge(version, input), secret), /backup.invalid/, String(version))
})

test('a reversal always repeats its parent and a correction never changes the type', async () => {
  const db = await open()
  await say(db, '۲۰۰ هزار تومان ناهار خریدم')
  await correct(db, (await latest(db))[0], { title: 'شام' })
  const input = await archive(db)
  delete input.dues
  validateBackup(input)
  const patch = (kind: string, change: object) =>
    ({ ...input, entries: input.entries.map(e => e.kind === kind ? { ...e, ...change } : e) }) as Backup
  for (const change of [{ title: 'x' }, { wallet: 'bank' }, { category: 'other' }, { businessDate: '2026-01-05' }, { irr: '1' }])
    assert.throws(() => validateBackup(patch('reversal', change)), /backup.invalid/, JSON.stringify(change))
  for (const change of [{ income: true, category: 'other' }, { version: 3 }, { root: uuid7() }, { capturedAt: '2026-12-17T10:40:00Z' }])
    assert.throws(() => validateBackup(patch('replacement', change)), /backup.invalid/, JSON.stringify(change))
})

test('deleting an original or corrected record posts one reversal and takes it out of the lists', async () => {
  const db = await open()
  await say(db, '۲۰۰ هزار تومان ناهار خریدم')
  await say(db, '۴۰۰ هزار تومان کفش خریدم')
  const lunch = (await latest(db)).find(e => e.irr === '2000000')!, shoes = (await latest(db)).find(e => e.irr === '4000000')!
  // An expense gives its money back, so a strict account asks nothing.
  await run(db, { kind: 'accounts', accounts: { wallet: strict, bank: strict } })
  await remove(db, lunch)
  const reversal = (await read(db)).entries.find(e => e.kind === 'reversal')!
  assert.deepEqual({ ...reversal, id: '', createdAt: '' },
    { ...lunch, id: '', createdAt: '', kind: 'reversal', previous: lunch.id, version: 2 })
  assert.deepEqual((await db.getAll('postings')).filter(p => p.entryId === reversal.id), postings(reversal))
  assert.deepEqual((await latest(db)).map(e => e.id), [shoes.id])
  assert.deepEqual(await balances(db), { wallet: 4000000n, bank: 0n })

  await correct(db, shoes, { title: 'کتانی' })
  const [corrected] = await latest(db)
  await assert.rejects(remove(db, shoes), /stale/)
  await remove(db, corrected)
  assert.deepEqual(await latest(db), [])
  assert.deepEqual(await balances(db), { wallet: 0n, bank: 0n })
  assert.equal((await read(db)).entries.length, 6)
  // The chain has ended.
  for (const gone of [lunch, shoes, corrected]) {
    await assert.rejects(remove(db, gone, true), /stale/)
    await assert.rejects(correct(db, gone, { title: 'دوباره' }, true), /stale/)
  }
  assert.equal((await read(db)).entries.length, 6)
})

test('deleting an income asks its wallet, and an older review is refused', async () => {
  const db = await open()
  await say(db, 'علی بهم ۵۰۰ هزار تومان داد')
  const [income] = await latest(db)
  const before = (await read(db)).space
  await assert.rejects(remove(db, income), /warning/)
  await run(db, { kind: 'accounts', accounts: { wallet: { opening: '0', unknown: 'block', negative: 'warn' }, bank: unknown } })
  await say(db, '۱۰۰ هزار تومان ناهار خریدم')
  await assert.rejects(remove(db, income), /warning/)
  await run(db, { kind: 'accounts', accounts: { wallet: strict, bank: unknown } })
  await assert.rejects(remove(db, income, true), /warning/)
  await assert.rejects(execute(db, before, { kind: 'deleteEntry', id: income.id, operationId: uuid7(), approve: true }), /stale/)
  assert.equal((await read(db)).entries.length, 2)
  await run(db, { kind: 'accounts', accounts: { wallet: { opening: '1000000', unknown: 'block', negative: 'block' }, bank: unknown } })
  const space = (await read(db)).space
  const command = { kind: 'deleteEntry', id: income.id, operationId: uuid7(), approve: false } as const
  await execute(db, space, command)
  await execute(db, space, command)
  assert.equal((await read(db)).entries.length, 3)
  assert.deepEqual(await balances(db), { wallet: 1000000n, bank: 0n })
})

test('deleting a payment reopens exactly its due, which can be paid again', async () => {
  const { db, due } = await settled()
  await correct(db, (await latest(db))[0], { title: 'اجارهٔ دی', businessDate: '2026-01-05' }, true)
  await run(db, { kind: 'cancelPlan', planId: due.planId })
  const [payment] = await latest(db)
  await remove(db, payment)
  const { space } = await read(db)
  assert.deepEqual(space.dues, [due])
  assert.deepEqual(space.closedDues!.map(d => [d.number, d.state]), [[2, 'cancelled']])
  validateBackup(await archive(db))
  await run(db, { kind: 'settle', id: due.id, wallet: 'wallet', day: today, operationId: uuid7(), approve: true })
  const [again] = await latest(db)
  assert.notEqual(again.root, payment.root)
  assert.equal((await read(db)).space.closedDues!.find(d => d.id === due.id)!.paymentId, again.root)
  assert.deepEqual(await balances(db), { wallet: 9000000n, bank: 0n })
})

test('a deleted record is never offered for a transfer, and its reopened plan is', async () => {
  const { db } = await settled()
  await say(db, '۲۰۰ هزار تومان ناهار خریدم')
  const lunch = (await latest(db)).find(e => e.irr === '2000000')!
  await remove(db, lunch)
  assert.deepEqual(eligible(await read(db)).expenses.map(e => e.irr), ['9000000'])
  await remove(db, (await latest(db))[0])
  assert.deepEqual(eligible(await read(db)).expenses, [])
  assert.deepEqual(guestPlans(await read(db)).map(plan => plan.slots.map(slot => slot.state)), [['open', 'open']])
})

test('a file with a deleted record needs version 7 and restores without it', async () => {
  const db = await open()
  await say(db, '۲۰۰ هزار تومان ناهار خریدم')
  await say(db, 'علی بهم ۵۰۰ هزار تومان داد')
  const plain = await archive(db)
  await remove(db, (await latest(db)).find(e => !e.income)!)
  const input = await archive(db), totals = await balances(db)
  const file = await seal(input, secret)
  assert.equal(header(file), 'HMRB7')
  delete plain.dues
  delete input.dues
  for (const [version, data] of [[1, input], [6, input], [7, plain]] as const)
    await assert.rejects(unseal(await forge(version, data), secret), /backup.invalid/, String(version))
  db.close()
  await deleteDB('hamrah-local')
  const fresh = await open()
  await restoreGuest(fresh, await unseal(file, secret), (await read(fresh)).space)
  assert.deepEqual(await balances(fresh), totals)
  assert.deepEqual((await latest(fresh)).map(e => e.income), [true])
  assert.equal(header(await seal(await archive(fresh), secret)), 'HMRB7')
})

test('a chain with a missing, repeated or continued reversal is refused', async () => {
  const { db } = await settled()
  await correct(db, (await latest(db))[0], { title: 'اجارهٔ دی' }, true)
  const paidFile = await archive(db)
  const [current] = await latest(db)
  await remove(db, current)
  const input = await archive(db)
  validateBackup(input)
  const last = input.entries.find(e => e.previous === current.id)!
  const refuse = (entries: Entry[], label: string, dues = input.dues) =>
    assert.throws(() => validateBackup({ ...input, entries, dues }), /backup.invalid/, label)
  refuse(input.entries.filter(e => e.kind !== 'reversal' || e === last), 'a replacement without its reversal')
  refuse([...input.entries, { ...last, id: uuid7() }], 'two reversals')
  refuse([...input.entries, { ...last, id: uuid7(), previous: last.id, version: 4 }], 'a child of a reversal')
  refuse([...input.entries, { ...last, id: uuid7(), kind: 'replacement', previous: last.id, version: 4 }], 'a replacement of a reversal')
  refuse(input.entries.map(e => e === last ? { ...e, irr: '1' } : e), 'a reversal of another amount')
  refuse(input.entries, 'a due paid by a deleted record', paidFile.dues)
})
