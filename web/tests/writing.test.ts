import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { seal, unseal } from '../src/storage/backup'
import { connect, read, restoreGuest, saveWriting } from '../src/storage/local'
import { retainedWriting, validateWriting, type Writing } from '../src/storage/writing'

const row: Writing = {
  id:'00000000-0000-4000-8000-000000000123', title:'یادداشت ساختگی', body:'Synthetic private text',
  day:'2028-02-29', tags:['خانه','sample'], checklist:[{text:'نمونه', done:true}],
  hidden:false, trashedAt:null,
}

test('local writing supports independent stale checks, trash restore and removal with archive round trip', async () => {
  const db = await connect()
  try {
    const {space} = await read(db)
    await saveWriting(db, space, undefined, row)
    const hidden = {...row, hidden:true}
    await saveWriting(db, space, row, hidden)
    await assert.rejects(saveWriting(db, space, row, {...row, title:'Stale'}), /writing.changed/)
    const trashed = {...hidden, trashedAt: new Date().toISOString()}
    await saveWriting(db, space, hidden, trashed)
    await saveWriting(db, space, trashed, hidden)
    assert.deepEqual((await read(db)).space.writings, [hidden])
    await saveWriting(db, space, hidden, trashed)
    await saveWriting(db, space, trashed, undefined)
    assert.deepEqual((await read(db)).space.writings, [])
    const backup = {id:space.id, accounts:space.accounts, entries:[], tasks:[], writings:[row], savedAt:new Date().toISOString()}
    const secret = 'Synthetic-demo-123'
    const encrypted = await seal(backup, secret)
    assert.equal(new TextDecoder().decode(encrypted.subarray(0, 5)), 'HMRB2')
    assert.equal(new TextDecoder().decode(encrypted).includes(row.body), false)
    const opened = await unseal(encrypted, secret)
    await restoreGuest(db, opened, space)
    assert.deepEqual((await read(db)).space.writings, [row])
    await assert.rejects(restoreGuest(db, opened, (await read(db)).space), /backup.notEmpty/)
  } finally { db.close() }
})

test('writing validation strips unknown fields and expires trash at thirty days', () => {
  assert.throws(() => validateWriting({...row, day:'2027-02-29'}), /writing.invalid/)
  assert.deepEqual(validateWriting({...row, internal:'private'}), row)
  const expired = {...row, trashedAt:'2026-01-01T00:00:00.000Z'}
  assert.deepEqual(retainedWriting([expired, row], Date.parse('2026-01-31T00:00:00Z')), [row])
})
