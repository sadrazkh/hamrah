import 'fake-indexeddb/auto'
import { deleteDB } from 'idb'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { uuid7 } from '../src/ids'
import { schedule, type Plan } from '../src/finance/dues'
import { connect, execute, read, restoreGuest } from '../src/storage/local'
import { localDay, nextDay } from '../src/planning/calendar'
import { backupDues, seal, unseal, validateBackup } from '../src/storage/backup'
import { parse } from '../src/assistant/parse'

const plan: Plan = { type: 'rent', title: 'Home', first: '2028-01-31', irr: '12300', count: 3, missing: 'last' }
test('monthly anchors survive leap years and skipped months, checks are one-off', () => {
  assert.deepEqual(schedule(plan), ['2028-01-31','2028-02-29','2028-03-31'])
  assert.deepEqual(schedule({...plan, type:'installment', missing:'skip'}), ['2028-01-31','2028-03-31','2028-05-31'])
  assert.deepEqual(schedule({...plan, type:'check', count:1}), ['2028-01-31'])
  for (const change of [{type:'check' as const}, {count:121}, {count:1.5}, {irr:'-5'}, {first:'2028-02-30'}]) {
    assert.throws(() => schedule({...plan,...change}))
  }
})
test('a payment is recorded on the day it was made, never on a later or unreadable one', async t => {
  const db = await connect()
  t.after(async () => { db.close(); await deleteDB('hamrah-local') })
  await execute(db, (await read(db)).space, {kind:'schedule', plan})
  const {space} = await read(db)
  const payment = {kind:'settle', id:space.dues![0].id, wallet:'bank', approve:true, operationId:uuid7()} as const
  const today = localDay(new Date(),'Asia/Tehran')
  for (const day of [nextDay(today), '2026-02-30', '1899-12-31', ''])
    await assert.rejects(execute(db,space,{...payment,day}),/stale/,day)
  await execute(db,space,{...payment,day:'2026-01-05'})
  const after = await read(db)
  assert.equal(after.entries[0].businessDate,'2026-01-05')
  assert.equal(after.space.closedDues![0].paymentId,after.entries[0].id)
  validateBackup({id:space.id, accounts:space.accounts, tasks:[], entries:after.entries,
    savedAt:new Date().toISOString(), dues:backupDues(after.space)!})
})
test('payment survives cancellation and stale retries, never consumes an unrelated draft', async t => {
  const db = await connect()
  t.after(async () => { db.close(); await deleteDB('hamrah-local') })
  const draft = parse('Call Sara tomorrow', true, new Date(), 'Asia/Tehran', 'task')
  await execute(db, (await read(db)).space, {kind:'draft', draft})
  await execute(db, (await read(db)).space, {kind:'schedule', plan})
  const {space, entries} = await read(db)
  assert.equal(entries.length, 0)
  const due = space.dues![0]
  const payment = {kind:'settle', id:due.id, wallet:'bank', day:localDay(new Date(),'Asia/Tehran'),
    approve:true, operationId:uuid7()} as const
  await assert.rejects(execute(db,space,{...payment,approve:false}),/warning/)
  await assert.rejects(execute(db,space,payment,()=>{throw Error('interrupt')}),/interrupt/)
  assert.equal((await read(db)).space.dues?.length, 3)
  await execute(db,space,payment)
  await execute(db,space,payment)
  const after = await read(db)
  await assert.rejects(execute(db,after.space,{...payment,operationId:uuid7()}),/stale/)
  await execute(db,after.space,{kind:'cancelDue',id:after.space.dues![0].id})
  const remaining = await read(db)
  assert.equal(remaining.space.dues?.length,1)
  const snapshot = {id:space.id, accounts:space.accounts, tasks:[], entries:remaining.entries,
    savedAt:new Date().toISOString(), dues:backupDues(remaining.space)!}
  const password = 'Synthetic backup password'
  const file = await seal(snapshot, password)
  assert.equal(new TextDecoder().decode(file.slice(0,5)), 'HMRB4')
  const restored = await unseal(file,password)
  assert.deepEqual(restored.dues, snapshot.dues)
  await assert.rejects(unseal(file.slice().fill(57,4,5),password))
  for (const change of [{paymentId:uuid7()}, {state:'open'}, {id:snapshot.dues[0].id}, {number:3}, {irr:'10'}]) {
    const bad = structuredClone(snapshot)
    Object.assign(bad.dues.find(d => d.state === 'paid')!, change)
    assert.throws(() => validateBackup(bad))
  }
  await execute(db,remaining.space,{kind:'cancelPlan',planId:due.planId})
  const final = await read(db)
  assert.deepEqual(final.space.draft,draft)
  assert.deepEqual(final.space.dues,[])
  assert.equal(final.entries.length,1)
  assert.equal(final.entries[0].businessDate,payment.day)
  assert.equal(await db.count('postings'),2)
  db.close()
  await deleteDB('hamrah-local')
  const clean = await connect()
  try {
    await restoreGuest(clean,restored,(await read(clean)).space)
    const recovered = await read(clean)
    assert.deepEqual(backupDues(recovered.space),snapshot.dues)
    assert.equal(recovered.space.dues?.length,1)
    await assert.rejects(execute(clean,recovered.space,payment),/stale/)
  } finally { clean.close() }
})

test('a guest space with only pending dues is occupied for backup restore', async t => {
  const db = await connect()
  t.after(async () => { db.close(); await deleteDB('hamrah-local') })
  await execute(db,(await read(db)).space,{kind:'schedule',plan})
  const {space} = await read(db)
  const snapshot = {id:uuid7(), savedAt:new Date().toISOString(), entries:[], tasks:[], accounts:space.accounts}
  await assert.rejects(restoreGuest(db,snapshot,space), /backup.notEmpty/)
  assert.deepEqual((await read(db)).space, space)
})
