import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { deleteDB } from 'idb'
import { effective, paid, type Entry } from '../src/finance/money'
import { fileLimit, seal, unseal, validateBackup, type Backup } from '../src/storage/backup'
import { connect, execute, read, restoreGuest } from '../src/storage/local'

const uuid = (): string => crypto.randomUUID()
const secret = 'رمز ساختگی آزمون ۱۲۳'
function fixture(): Backup {
  const root = uuid()
  const purchase: Entry = {
    id: root, root, kind: 'purchase', title: 'قهوه', businessDate: '2026-12-17', version: 1,
    wallet: 'bank', category: 'food', irr: '2500000', suggestion: null,
    capturedAt: '2026-12-17T10:40:00Z', createdAt: '2026-12-17T10:42:00Z',
  }
  const correction = { ...purchase, previous: root, version: 2, createdAt: '2026-12-20T08:13:00Z' }
  return {
    id: uuid(), savedAt: '2026-12-21T11:30:00Z',
    accounts: {
      wallet: { opening: null, unknown: 'warn', negative: 'warn' },
      bank: { opening: '0', unknown: 'block', negative: 'allow' },
    },
    tasks: [{ id: uuid(), title: 'Call Sara', dueDate: '2026-12-18', dueTime: '09:00', done: true }],
    entries: [
      purchase,
      { ...correction, id: uuid(), kind: 'reversal' },
      { ...correction, id: uuid(), kind: 'replacement', irr: '9007199254740993' },
    ],
  }
}

test('encrypted archives preserve Unicode, exclude extraneous fields and require the original password and bytes', async () => {
  const input = fixture()
  const extra = { ...input, draft: 'private draft', accessToken: 'test token' }
  await assert.rejects(seal(input, 'short'))
  const file = await seal(extra, secret)
  assert.notDeepEqual(file, await seal(extra, secret))
  assert.equal(new TextDecoder().decode(file).includes(input.tasks[0].title), false)
  assert.deepEqual(await unseal(file, secret), validateBackup(input))
  await assert.rejects(unseal(file, secret + 'x'))
  for (const index of [0, 5, 21, 33, file.length - 1]) {
    const changed = file.slice()
    changed[index] ^= 1
    await assert.rejects(unseal(changed, secret))
  }
  await assert.rejects(unseal(file.slice(0, 20), secret))
  await assert.rejects(unseal(new Uint8Array(fileLimit + 1), secret))
})

test('reject orphaned, unpaired, duplicate, inconsistent and out-of-range journal records', () => {
  const mutations: ((s: Backup) => void)[] = [
    s => { s.entries.splice(s.entries.findIndex(e => e.kind === 'reversal'), 1) },
    s => { s.entries[1].previous = ''; s.entries[2].previous = '' },
    s => { s.entries[1].previous = uuid() },
    s => { s.entries[1].irr = '2500010' },
    s => { s.entries[2].kind = 'reversal' },
    s => { s.entries[2].version++ },
    s => { s.entries[2].root = uuid() },
    s => { s.entries[1].businessDate = '2026-12-20' },
    s => { s.entries[1].wallet = 'wallet' },
    s => { s.entries[2].category = 'x' as 'other' },
    s => { s.entries[2].irr = '9223372036854775808' },
    s => { s.tasks[0].id = s.entries[0].id },
    s => { s.tasks[0].dueDate = '2026-02-31' },
  ]
  for (const mutation of mutations) {
    const input = fixture()
    mutation(input)
    assert.throws(() => validateBackup(input), /backup.invalid/, String(mutation))
  }
})

test('restore rebuilds balanced journal lines and occurrences once, preserving the original business date', async t => {
  const db = await connect()
  t.after(async () => { db.close(); await deleteDB('hamrah-local') })
  const { space } = await read(db)
  const input = fixture()
  const damaged = structuredClone(input)
  damaged.entries[1].irr = '1'
  await assert.rejects(restoreGuest(db, damaged, space))
  assert.equal(await db.count('entries'), 0)
  assert.equal(await db.count('postings'), 0)
  await restoreGuest(db, await unseal(await seal(input, secret), secret), space)
  const restored = await read(db)
  assert.equal(restored.space.id, input.id)
  assert.deepEqual(restored.space.accounts, input.accounts)
  assert.deepEqual(restored.tasks, input.tasks)
  assert.deepEqual(await db.getAll('occurrences'), [{taskId: input.tasks[0].id, slot: 'once', zone: 'Asia/Tehran'}])
  assert.equal(restored.entries.length, 3)
  assert.equal(paid(restored.entries), 9007199254740993n)
  assert.equal(effective(restored.entries).length, 1)
  assert.equal(effective(restored.entries)[0].businessDate, '2026-12-17')
  const lines = await db.getAll('postings')
  assert.equal(lines.length, 6)
  for (const entry of restored.entries) {
    const pair = lines.filter(line => line.entryId === entry.id)
    const sides = entry.kind === 'reversal' ? ['credit', 'debit'] : ['debit', 'credit']
    assert.deepEqual(pair.map(p => p.side), sides)
    assert.deepEqual(pair.map(p => p.account), ['food', 'bank'])
    assert.deepEqual(pair.map(p => p.irr), [entry.irr, entry.irr])
  }
  await assert.rejects(restoreGuest(db, fixture(), restored.space), /backup.notEmpty/)
  assert.deepEqual(await read(db), restored)
})

test('a guest edit after preview prevents restore and keeps the new policy intact', async t => {
  const db = await connect()
  t.after(async () => { db.close(); await deleteDB('hamrah-local') })
  const { space } = await read(db)
  const input = fixture()
  await execute(db, space, {kind: 'accounts', accounts: input.accounts})
  const current = await read(db)
  await assert.rejects(restoreGuest(db, input, space), /backup.notEmpty/)
  assert.deepEqual(await read(db), current)
  assert.equal(await db.count('postings'), 0)
})

function projectFixture() {
  const guest = fixture()
  return {...guest, projects: [{
    id:uuid(), title:'Study', archived:true, start:null, deadline:'2028-02-29',
    taskIds:[guest.tasks[0].id],
    goals:[{id:uuid(), title:'Book', unit:'page', target:'50', due:null, source:'manual' as const,
      history:[
        {id:uuid(), day:'2027-01-30', amount:'2', sequence:1},
        {id:uuid(), day:'2027-01-29', amount:'3', sequence:2},
      ]}],
  }]}
}

test('project restore preserves guest ownership, order and links across reopening, refuses partial writes', async t => {
  let db = await connect()
  t.after(async () => { db.close(); await deleteDB('hamrah-local') })
  const before = await read(db)
  const input = projectFixture()
  const file = await seal(input, secret)
  assert.equal(new TextDecoder().decode(file.slice(0,5)), 'HMRB5')
  const preview = await unseal(file, secret)
  assert.deepEqual(await read(db), before)
  // Fail the final write after tasks and entries were inserted.
  const original = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function(...args) {
    if (this.name === 'space') throw Error('interrupted')
    return original.apply(this, args)
  }
  try {
    await assert.rejects(restoreGuest(db, preview, before.space), /interrupted/)
  } finally { IDBObjectStore.prototype.put = original }
  assert.deepEqual(await read(db), before)
  await restoreGuest(db, preview, before.space)
  db.close()
  db = await connect()
  const restored = await read(db)
  assert.deepEqual(restored.space.projects, input.projects)
  assert.equal(restored.tasks[0].id, restored.space.projects![0].taskIds[0])
  await assert.rejects(restoreGuest(db, preview, restored.space), /backup.notEmpty/)
  assert.deepEqual(await read(db), restored)
})

test('invalid project graphs and incompatible goal sources never enter a preview', () => {
  const changes: ((input: ReturnType<typeof projectFixture>) => void)[] = [
    x => { x.projects = [] },
    x => { x.projects[0].id = x.tasks[0].id },
    x => { x.projects[0].goals[0].id = x.id },
    x => { x.projects[0].taskIds.push(uuid()) },
    x => { x.projects.push({...x.projects[0], id:uuid(), goals:[]}) },
    x => { x.projects[0].deadline = '2027-02-29' },
    x => { x.projects[0].deadline = '2201-01-01' },
    x => { Object.assign(x.projects[0], {start:'2029-01-01'}) },
    x => { Object.assign(x.projects[0], {operationId:uuid()}) },
    x => { Object.assign(x.projects[0].goals[0], {source:'ledger'}) },
    x => { Object.assign(x.projects[0].goals[0], {projectId:uuid()}) },
    x => { x.projects[0].goals[0].history.reverse() },
    x => { x.projects[0].goals[0].history[1].id = x.projects[0].goals[0].history[0].id },
    x => { x.projects[0].goals[0].history[1].amount = '9223372036854775807' },
    x => { x.projects[0].goals[0].target = '01' },
    x => { x.projects[0].goals[0].history[1].day = '2027-02-30' },
  ]
  for (const change of changes) {
    const item = projectFixture()
    change(item)
    assert.throws(() => validateBackup(item), /backup.invalid/, String(change))
  }
})
