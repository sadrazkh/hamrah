import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { deleteDB, openDB } from 'idb'
import { parse } from '../src/assistant/parse'
import { question } from '../src/confirmation/decision'
import { effective, paid, postings, type Entry } from '../src/finance/money'
import { uuid7 } from '../src/ids'
import { seal, unseal, validateBackup, type Backup } from '../src/storage/backup'
import { connect, execute, read, restoreGuest } from '../src/storage/local'
import { sources } from '../src/sync/cloud'

const zone = 'Asia/Tehran'
const secret = 'رمز ساختگی آزمون ۱۲۳'
const uuid = (): string => crypto.randomUUID()
const strict = { opening: '0', unknown: 'block', negative: 'block' } as const
const databases = new Set<Awaited<ReturnType<typeof connect>>>()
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

async function say(db: Awaited<ReturnType<typeof connect>>, message: string, approve = false) {
  await execute(db, (await read(db)).space, { kind: 'draft', draft: parse(message, false, new Date(), zone) })
  await execute(db, (await read(db)).space, { kind: 'confirm', selection: 'purchase', operationId: uuid7(), approve })
}
const amounts = async (db: Awaited<ReturnType<typeof connect>>) => effective((await read(db)).entries).map((e) => e.irr)

test('income debits the wallet, credits income and needs no balance warning', async () => {
  const db = await open()
  const { space } = await read(db)
  await execute(db, space, { kind: 'accounts', accounts: { wallet: strict, bank: { ...strict, opening: null } } })
  await say(db, 'حقوقم ۳۰ میلیون تومان واریز شد')
  const { entries } = await read(db)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].income, true)
  assert.equal(entries[0].category, 'other')
  assert.deepEqual((await db.getAll('postings')).map(({ account, side, irr }) => [account, side, irr]),
    [['income', 'credit', '300000000'], ['bank', 'debit', '300000000']])
  assert.equal(paid(entries), -300000000n)
})

test('income raises a known balance and only money above it needs a decision', async () => {
  const db = await open()
  await execute(db, (await read(db)).space, { kind: 'accounts', accounts: { wallet: strict, bank: strict } })
  await assert.rejects(say(db, '۱۰۰ هزار تومان ناهار خریدم', true), /warning/)
  await execute(db, (await read(db)).space, { kind: 'draft' })
  await say(db, 'علی بهم ۵۰۰ هزار تومان داد')
  await say(db, '۴۰۰ هزار تومان ناهار خریدم')
  await assert.rejects(say(db, '۲۰۰ هزار تومان ناهار خریدم', true), /warning/)
  await execute(db, (await read(db)).space, { kind: 'draft' })

  const { space, entries } = await read(db)
  const received = effective(entries).find((e) => e.income)!
  const correct = (irr: string) => ({ kind: 'correct', id: received.id, irr, operationId: uuid7(), approve: true }) as const
  // Money that was already spent cannot disappear, but the rest can be corrected in both directions.
  await assert.rejects(execute(db, space, correct('3999999')), /warning/)
  await execute(db, space, { ...correct('4000000'), approve: false })
  const after = await read(db)
  assert.equal(paid(after.entries, 'wallet'), 0n)
  const rows = effective(after.entries)
  assert.equal(rows.find((e) => e.income)?.irr, '4000000')
  const reversal = after.entries.find((e) => e.kind === 'reversal')!
  assert.deepEqual(postings(reversal).map((p) => [p.account, p.side, p.irr]),
    [['income', 'debit', '5000000'], ['wallet', 'credit', '5000000']])
  await execute(db, after.space, { kind: 'correct', id: rows.find((e) => e.income)!.id, irr: '9000000', operationId: uuid7(), approve: false })
  assert.deepEqual((await amounts(db)).sort(), ['4000000', '9000000'])
})

test('income still needs a title, an amount and a day', async () => {
  const db = await open()
  const { space } = await read(db)
  const draft = parse('یه چیزی فروختم', false, new Date(), zone)
  assert.equal(draft.purchase?.income, true)
  assert.throws(() => question({ ...space, draft }, [], 'purchase'), /amount/)
  draft.purchase!.irr = '10'
  assert.equal(question({ ...space, draft }, [], 'purchase'), null)
  draft.purchase!.businessDate = ''
  assert.throws(() => question({ ...space, draft }, [], 'purchase'), /date/)
})

function fixture(): Backup {
  const root = uuid(), bought = uuid()
  const row: Entry = { id: root, root, kind: 'purchase', title: 'حقوق', businessDate: '2026-12-17', version: 1, income: true,
    wallet: 'bank', category: 'other', irr: '300000000', suggestion: null,
    capturedAt: '2026-12-17T10:40:00Z', createdAt: '2026-12-17T10:42:00Z' }
  const correction = { ...row, previous: root, version: 2, createdAt: '2026-12-20T08:13:00Z' }
  const { income, ...expense } = row
  const policy = { opening: '0', unknown: 'warn', negative: 'warn' } as const
  return {
    id: uuid(), savedAt: '2026-12-21T11:30:00Z', accounts: { wallet: policy, bank: policy },
    tasks: [], entries: [row, { ...correction, id: uuid(), kind: 'reversal' },
      { ...correction, id: uuid(), kind: 'replacement', irr: '310000000' },
      { ...expense, id: bought, root: bought, title: 'ناهار', category: 'food', irr: '2500000' }],
  }
}
const header = (file: Uint8Array) => new TextDecoder().decode(file.slice(0, 5))

test('an archive with income needs a version 6 reader and restores the same balance', async () => {
  const input = fixture()
  const file = await seal(input, secret)
  assert.equal(header(file), 'HMRB6')
  const preview = await unseal(file, secret)
  assert.deepEqual(preview, validateBackup(input))
  const db = await open()
  await restoreGuest(db, preview, (await read(db)).space)
  const { entries } = await read(db)
  assert.equal(paid(entries, 'bank'), 2500000n - 310000000n)
  assert.equal(entries.filter((e) => e.income).length, 3)
  assert.equal((await db.getAll('postings')).filter((p) => p.account === 'income').length, 3)

  const plain = { ...input, entries: input.entries.filter((e) => !e.income) }
  assert.equal(header(await seal(plain, secret)), 'HMRB1')
})

// The previous writer had no version 6, so income under an older header was not made by any released client.
test('income under an older header, or a version 6 header without income, is refused', async (t) => {
  const input = fixture()
  for (const [version, entries] of [['1', input.entries], ['6', input.entries.filter((e) => !e.income)]] as const) {
    const encoder = new TextEncoder()
    const prefix = crypto.getRandomValues(new Uint8Array(33))
    prefix.set(encoder.encode('HMRB' + version))
    const material = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveKey'])
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: prefix.slice(5, 21), iterations: 600000, hash: 'SHA-256' },
      material, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: prefix.slice(21), additionalData: prefix }, key,
      encoder.encode(JSON.stringify(validateBackup({ ...input, entries: [...entries] }))))
    const file = new Uint8Array(33 + data.byteLength)
    file.set(prefix)
    file.set(new Uint8Array(data), 33)
    await assert.rejects(unseal(file, secret), /backup.invalid/, version)
  }
})

test('an archive cannot mix income and expense in one correction chain', () => {
  const changes: ((s: Backup) => void)[] = [
    (s) => { delete s.entries[1].income },
    (s) => { delete s.entries[0].income },
    (s) => { for (const e of s.entries.slice(0, 3)) e.category = 'food' },
    (s) => { Object.assign(s.entries[3], { income: false }) },
    (s) => { Object.assign(s.entries[3], { income: 'true' }) },
    (s) => {
      const { id, title, irr } = s.entries[0]
      s.dues = [{ id: uuid(), planId: uuid(), type: 'rent', title, irr, day: '2026-12-17', count: 1, number: 1, state: 'paid', paymentId: id }]
    },
  ]
  for (const change of changes) {
    const input = fixture()
    change(input)
    assert.throws(() => validateBackup(input), /backup.invalid/, String(change))
  }
})

test('data from before income opens unchanged and an older client cannot open the new data', async () => {
  const old = await openDB('hamrah-local', 1, { upgrade(db) {
    db.createObjectStore('space')
    db.createObjectStore('tasks', { keyPath: 'id' })
    db.createObjectStore('occurrences', { keyPath: ['taskId', 'slot'] })
    db.createObjectStore('entries', { keyPath: 'id' })
    db.createObjectStore('postings', { keyPath: ['entryId', 'line'] })
    db.createObjectStore('consumed', { keyPath: 'itemId' })
    db.createObjectStore('receipts', { keyPath: 'operationId' })
  } })
  const space = { id: uuid7(), version: 4, accounts: fixture().accounts }
  const entry = fixture().entries[3]
  await old.put('space', space, 'guest')
  await old.put('entries', entry)
  for (const row of postings(entry)) await old.put('postings', row)
  old.close()

  const db = await open()
  const model = await read(db)
  assert.deepEqual(model.space, space)
  assert.deepEqual(model.entries, [entry])
  assert.equal(await db.count('postings'), 2)
  await say(db, 'علی بهم ۵۰۰ هزار تومان داد')
  await assert.rejects(openDB('hamrah-local', 1), { name: 'VersionError' })
})

test('guest income moves to the cloud as income', async () => {
  const db = await open()
  await say(db, 'علی بهم ۵۰۰ هزار تومان داد')
  await say(db, '۲۰۰ هزار تومان ناهار خریدم', true)
  const guest = await read(db)
  const ids = guest.entries.map((e) => e.root)
  const keys = { wallet: uuid7(), bank: uuid7(), food: uuid7(), transport: uuid7(), other: uuid7(), income: uuid7() }
  const operations = Object.fromEntries([...ids, ...Object.values(keys)].map((id) => [id, uuid7()]))
  const commands = sources(guest, { ids, keys, operations }).map((row) => row.command)
  assert.deepEqual(commands.map((c) => c.type), ['CreateAccount', 'CreateAccount', 'CreateAccount', 'RecordIncome', 'RecordExpense'])
  const account = commands.find((c) => c.entityId === keys.income)!
  assert.ok(account.type === 'CreateAccount')
  assert.equal(account.payload.kind, 'income')
  const record = commands[3]
  assert.ok(record.type === 'RecordIncome')
  assert.equal(record.payload.amount, '5000000')
  assert.equal(record.payload.categoryId, keys.income)
  assert.equal(record.payload.accountId, keys.wallet)
})
