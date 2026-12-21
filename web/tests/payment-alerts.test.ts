import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { deliverDueAlert, dueAt, dueCandidates, saveDueSettings } from '../src/finance/due-alerts'
import { options } from '../src/storage/schedule'

test('payment alert candidates use Tehran time and the exclusive shared cutoff', () => {
  const {slots, cases} = JSON.parse(readFileSync(
    new URL('../../tests/fixtures/due-alerts.json', import.meta.url), 'utf8'))
  for (const vector of cases) {
    const now = Date.parse(vector.at)
    const open = slots.filter((slot: {state: string; accessible: boolean; enabled: boolean}) =>
      slot.state === 'open' && slot.accessible && slot.enabled)
    const timed = open.filter((slot: {alertTime: string | null}) => !!slot.alertTime)
    const optedIn = vector.enabled !== false && (!vector.offline || Date.parse(vector.grantUntil) > now)
    const result = optedIn ? timed.flatMap((slot: {id:string; version:string; dueDay:string; alertTime:string}) =>
      dueCandidates('sample', [{...slot, day: slot.dueDay}], slot.alertTime, now).map(() =>
        slot.id + ':' + slot.version)).filter((id: string) => !vector.delivered?.includes(id)) : []
    assert.deepEqual(result.sort(), vector.expected.slice().sort(), vector.id)
  }
  assert.ok(Number.isNaN(dueAt('2027-02-31', '09:00')))
  assert.ok(Number.isNaN(dueAt('2027-01-01', '')))
})

test('opt-in coalesces overlapping saves without leaking slot details or alerting under app lock', async t => {
  const now = Date.parse('2026-12-31T20:35:00Z')
  t.mock.timers.enable({apis: ['Date'], now})
  const scope = 'synthetic-notice'
  const calls: NotificationOptions[] = []
  const registration = {
    showNotification: async (_: string, value: NotificationOptions) => { calls.push(value) },
    getNotifications: async () => [],
  }
  const load = async () => [
    {id: 'private-a', day: '2027-01-01', version: '1'},
    {id: 'private-b', day: '2027-01-01', version: '1'},
  ]
  const check = () => deliverDueAlert(registration, scope, load, () => true)
  await check()
  await saveDueSettings(scope, {time: '00:05', notifications: true, fa: false})
  assert.equal(calls.length, 0)
  const db = await options()
  try {
    await db.put('options', true, 'lockedApp')
    await check()
    assert.equal(calls.length, 0)
    await db.delete('options', 'lockedApp')
    await Promise.all([check(),check()])
    await check()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].body, 'Open Hamrah to review due payments.')
    assert.doesNotMatch(JSON.stringify(calls), /private-a|private-b|2027/)
  } finally { db.close() }
})
