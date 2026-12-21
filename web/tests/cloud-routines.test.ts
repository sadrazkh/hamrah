import assert from 'node:assert/strict'
import test from 'node:test'
import type { CloudData } from '../src/sync/cloud'
import { checkCloudHabit, cloudRoutines, createCloudHabit, focusCommand } from '../src/sync/routines'

const now = Date.parse('2027-01-03T20:29:59Z')
const create = () => ({
  deviceId: 'device', workspaceId: 'space', epoch: 'example', cursor: 'zero', revision: '1',
  rows: new Map(),
} satisfies CloudData)

test('daily cloud check-ins use the habit civil zone and count only missed scheduled dates', () => {
  const data = create()
  function row(kind: string, id: string, value: Record<string, unknown>, version = '1') {
    data.rows.set(kind + '/' + id, {kind, id, value, version, action: 'upsert'})
  }
  row('habit', 'h', {ruleId: 'r', title: 'تمرین', mode: 'daily', timeZone: 'Asia/Tehran'})
  row('recurrence', 'r', {frequency: 'daily', interval: 1, anchorDate: '2027-01-01', endsOn: '2027-01-03'})
  row('habit_log', 'log', {habitId: 'h', localDate: '2027-01-01'})
  const [habit] = cloudRoutines(data, now).habits
  assert.equal(habit.today, '2027-01-03')
  assert.equal(habit.missed, 1)
  assert.deepEqual(checkCloudHabit(habit, now).payload,
    {habitId: 'h', localDate: habit.today, occurredAt: '2027-01-03T20:29:59.000Z'})
  assert.throws(() => checkCloudHabit(habit, now + 1000), /habit.slot/)
  row('habit_log', 'new', {habitId: 'h', localDate: habit.today})
  const [checked] = cloudRoutines(data, now + 1000).habits
  assert.equal(checked.missed, 1)
  assert.throws(() => checkCloudHabit(cloudRoutines(data, now).habits[0], now), /habit.slot/)
  const scheduled = createCloudHabit(' تمرین ', now + 1000)
  assert.equal(scheduled.type, 'CreateHabit')
  assert.deepEqual(scheduled.payload, {title: 'تمرین', mode: 'daily', timeZone: 'Asia/Tehran',
    anchorDate: '2027-01-04', endsOn: '2028-01-04', frequency: 'daily', interval: 1,
    calendar: 'persian', monthPolicy: 'clamp'})
})

test('cloud timer recovers the open replica and binds every transition to its displayed version', () => {
  const data = create()
  data.rows.set('focus_session/closed', {id: 'closed', kind: 'focus_session', action: 'upsert', version: '4',
    value: {state: 'stopped', lastAt: '2027-01-03T21:00:00Z', activeMilliseconds: '1000'}})
  data.rows.set('focus_session/current', {id: 'current', kind: 'focus_session', action: 'upsert', version: '2',
    value: {state: 'paused', lastAt: '2027-01-03T20:30:01Z', activeMilliseconds: '3000'}})
  const {focus} = cloudRoutines(data, now)
  assert.equal(focus?.activeMs, 3000)
  const resume = focusCommand('ResumeFocus', focus, now)
  assert.equal(resume.entityId, 'current')
  assert.equal(resume.baseVersion, '2')
  assert.deepEqual(resume.payload, {at: '2027-01-03T20:30:01.000Z'})
  assert.throws(() => focusCommand('StartFocus', focus, now), /focus.transition/)
  assert.throws(() => focusCommand('PauseFocus', focus, now), /focus.transition/)
})
