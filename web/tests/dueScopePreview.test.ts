import test from 'node:test'
import assert from 'node:assert/strict'
import { dueScopePreview, type DueRow } from '../src/dueScopePreview'

const reviewed: DueRow[] = [
  { id: 'one', state: 'open', version: '1', originalDay: '2026-04-01', dueDay: '2026-04-02' },
  { id: 'two', state: 'paid', version: '2', dueDay: '2026-05-02' },
  { id: 'three', state: 'cancelled', version: '2', dueDay: '2026-06-02' },
  { id: 'four', state: 'open', version: '1', dueDay: '2026-07-02' },
]

test('labels all reviewed rows in English and Persian while offering only open rows', () => {
  const view = dueScopePreview(reviewed, reviewed, { action: 'cancel', scope: { kind: 'none' } }, 'en')
  assert.deepEqual(view.rows.map(row => row.statusLabel), ['Open', 'Paid', 'Cancelled', 'Open'])
  assert.deepEqual(view.selectableIds, ['one', 'four'])
  assert.deepEqual(view.selectedIds, [])
  assert.equal(view.canConfirm, false)

  const persian = dueScopePreview(reviewed, reviewed, {
    action: 'cancel', scope: { kind: 'selected', id: 'one' },
  }, 'fa')
  assert.equal(persian.actionLabel, 'لغو سررسید')
  assert.deepEqual(persian.rows.map(row => row.statusLabel), ['باز', 'پرداخت‌شده', 'لغوشده', 'باز'])
  assert.deepEqual(persian.selectedIds, ['one'])
  assert.equal(persian.canConfirm, true)
})

test('preserves both civil dates when explicitly deferring one open slot', () => {
  const view = dueScopePreview(reviewed, reviewed, {
    action: 'defer', scope: { kind: 'selected', id: 'one' }, proposedDay: '2026-04-08',
  }, 'en')
  assert.deepEqual(view.rows.map(row => [row.originalDay, row.currentDay, row.proposedDay]), [
    ['2026-04-01', '2026-04-02', '2026-04-08'], ['2026-05-02', '2026-05-02', null],
    ['2026-06-02', '2026-06-02', null], ['2026-07-02', '2026-07-02', null],
  ])
  assert.equal(view.canConfirm, true)
  for (const proposedDay of [undefined, '2026-02-29', '2026-04-02', '2026-04-01']) {
    assert.equal(dueScopePreview(reviewed, reviewed, {
      action: 'defer', scope: { kind: 'selected', id: 'one' }, proposedDay,
    }, 'en').canConfirm, false)
  }
})

test('series scope uses explicit supplied open ids and excludes closed rows', () => {
  const view = dueScopePreview(reviewed, reviewed, {
    action: 'cancel', scope: { kind: 'future', ids: ['four', 'two', 'one', 'three'] },
  }, 'en')
  assert.equal(view.scopeLabel, 'Future open slots')
  assert.deepEqual(view.selectedIds, ['one', 'four'])
  assert.equal(view.canConfirm, true)
  assert.equal(dueScopePreview(reviewed, reviewed, {
    action: 'cancel', scope: { kind: 'future', ids: [] },
  }, 'en').canConfirm, false)
  assert.equal(dueScopePreview(reviewed, reviewed, {
    action: 'cancel', scope: { kind: 'selected', id: 'three' },
  }, 'en').canConfirm, false)
})

test('changed version, settlement, or membership blocks confirmation without clearing review rows', () => {
  const request = { action: 'defer', scope: { kind: 'selected', id: 'one' }, proposedDay: '2026-04-08' } as const
  const old = dueScopePreview(reviewed, reviewed, request, 'en')
  for (const latest of [
    reviewed.map(row => row.id === 'two' ? { ...row, version: '3' } : row),
    reviewed.map(row => row.id === 'one' ? { ...row, state: 'paid' as const, version: '2' } : row),
    reviewed.slice(0, -1),
    [...reviewed, reviewed[0]],
  ]) {
    const view = dueScopePreview(reviewed, latest, request, 'en')
    assert.deepEqual(view, { ...old, stale: true, canConfirm: false })
  }
})
