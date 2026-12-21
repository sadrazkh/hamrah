import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { seal, unseal, type Backup } from '../src/storage/backup'
import { connect, read, saveRoutines } from '../src/storage/local'
import { checkIn, elapsed, missed, tehranDay, transition, type Habit } from '../src/storage/routines'

const habit: Habit = {
  id: '00000000-0000-4000-8000-000000000022', title: 'تمرین', anchorDate: '2027-01-01', hidden: false, days: [],
}

test('check-in is idempotent and missed days follow Tehran business date', () => {
  assert.equal(tehranDay(Date.parse('2026-12-31T20:30:00Z')), '2027-01-01')
  const done = checkIn(habit, '2027-01-01')
  assert.equal(checkIn(done, '2027-01-01'), done)
  assert.equal(missed(done, '2027-01-03'), 1)
  assert.throws(() => checkIn({ ...done, hidden: true }, '2027-01-03'))
})

test('focus persists paused time and handles clock rollback without subtracting time', () => {
  const start = transition(null, 'start', 10_000)
  const pause = transition(start, 'pause', 15_000)
  const restored = JSON.parse(JSON.stringify(pause))
  assert.equal(elapsed(restored, 40_000), 5_000)
  const resumed = transition(restored, 'resume', 9_000)
  assert.equal(elapsed(resumed, 8_000), 5_000)
  assert.equal(transition(resumed, 'stop', 21_000).activeMs, 11_000)
  assert.throws(() => transition(pause, 'pause', 21_000))
})

test('guest state rejects stale writes and archive restores an active timer as paused', async () => {
  const db = await connect()
  try {
    const before = (await read(db)).space
    const routines = { habits: [habit], focus: transition(null, 'start', 10_000) }
    await saveRoutines(db, before, routines)
    await assert.rejects(saveRoutines(db, before, { ...routines, habits: [] }), /routines.changed/)
    const snapshot: Backup = {
      id: before.id, savedAt: new Date(15_000).toISOString(), accounts: before.accounts,
      entries: [], tasks: [], routines,
    }
    const secret = 'Synthetic archive example'
    const archive = await seal(snapshot, secret)
    assert.equal(new TextDecoder().decode(archive.slice(0, 5)), 'HMRB3')
    assert.deepEqual((await unseal(archive, secret)).routines, { habits: [habit],
      focus: { state: 'paused', lastAt: 15_000, activeMs: 5_000 } })
    const legacy = await seal({ ...snapshot, routines: undefined }, secret)
    assert.equal(new TextDecoder().decode(legacy.slice(0, 5)), 'HMRB1')
    assert.equal((await unseal(legacy, secret)).routines, undefined)
  } finally { db.close() }
})
