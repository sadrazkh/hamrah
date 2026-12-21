import assert from 'node:assert/strict'
import test from 'node:test'
import { seriesPreview } from '../src/seriesPreview'
import type { SeriesPreviewInput } from '../src/seriesPreview'

const timed = (time: string, reminder: 'default' | 'override', alertTime: string) =>
  ({ day: '2027-01-03', time, reminder, alertTime })
const before = timed('09:00', 'default', '08:50')
const input: SeriesPreviewInput = {
  language: 'en', selectedId: 'original', reviewedVersion: '4', currentVersion: '4',
  rows: [
    { id: 'original', before, after: timed('10:00', 'default', '09:50') },
    { id: 'off', before, after: { day: '2027-01-03', time: '10:00', reminder: 'off', alertTime: null } },
    { id: 'override', before, after: timed('10:00', 'override', '09:30') },
    { id: 'date-only', before, after: { day: '2027-01-04', time: null, reminder: 'none', alertTime: null } },
  ],
}

test('defaults to one occurrence and displays supplied times and default alert', () => {
  const view = seriesPreview(input)
  assert.equal(view.scope, 'occurrence')
  assert.equal(view.rows.length, 1)
  assert.equal(view.rows[0].id, 'original')
  assert.equal(view.rows[0].before.time, '09:00')
  assert.equal(view.rows[0].after.time, '10:00')
  assert.equal(view.rows[0].after.alertTime, '09:50')
  assert.equal(view.rows[0].after.reminderLabel, 'Default reminder')
  assert.equal(view.canConfirm, true)
})

test('an explicit future scope displays off, override and date-only rows in Persian', () => {
  const original = structuredClone(input)
  const view = seriesPreview({ ...input, language: 'fa', requestedScope: 'future' })
  assert.equal(view.dir, 'rtl')
  assert.equal(view.scopeLabel, 'این نوبت و نوبت‌های آینده')
  assert.deepEqual(view.rows.map(row => [row.id, row.after.alertTime]), [
    ['original', '09:50'], ['off', null], ['override', '09:30'], ['date-only', null],
  ])
  assert.equal(view.rows[1].after.reminderLabel, 'یادآوری خاموش')
  assert.equal(view.rows[2].after.reminderLabel, 'یادآوری اختصاصی')
  assert.equal(view.rows[3].after.time, null)
  assert.equal(view.rows[3].after.day, '2027-01-04')
  assert.equal(view.rows[3].after.reminderLabel, 'بدون زمان و یادآوری')
  assert.deepEqual(input, original)
})

test('changed or unavailable version blocks confirmation for both scopes', () => {
  assert.equal(seriesPreview({ ...input, currentVersion: '5' }).canConfirm, false)
  assert.equal(seriesPreview({ ...input, requestedScope: 'future', currentVersion: null }).canConfirm, false)
})

test('missing selected occurrence and duplicate IDs cannot confirm', () => {
  assert.equal(seriesPreview({ ...input, selectedId: 'missing' }).canConfirm, false)
  assert.equal(seriesPreview({ ...input, rows: [...input.rows, input.rows[0]] }).canConfirm, false)
})
