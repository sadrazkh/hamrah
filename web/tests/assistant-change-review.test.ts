import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AssistantChangeReview, selectAssistantChanges, type ReviewCandidate, type ReviewState } from '../src/ui/preview/assistant-change-review'

const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/cloud/assistant-changes.json', import.meta.url), 'utf8')) as { selectionLimit: number; records: { id: string; version: string; day?: string }[] }
const text = (en: string, fa: string) => ({ en, 'fa-IR': fa })
const get = (id: string) => {
  const record = fixture.records.find(row => row.id === id)
  assert.ok(record)
  return record
}

const scope = {
  workspace: 'synthetic-workspace',
  candidates: [
    { ...get('task-today'), kind: 'task', title: text('Call', 'تماس'),
      before: text('09:00', '۰۹:۰۰'), after: text('Trashed', 'به زباله‌دان') },
    { ...get('task-tomorrow'), kind: 'task', title: text('Call', 'تماس'),
      before: text('10:00', '۱۰:۰۰'), after: text('Trashed', 'به زباله‌دان') },
    { ...get('draft-time'), kind: 'time', title: text('Call draft', 'پیش‌نویس تماس'),
      before: text('Unscheduled', 'بدون زمان'), clarification: text('8 am or 8 pm?', '۸ صبح یا ۸ شب؟') },
    { ...get('draft-expense'), kind: 'dismiss', title: text('Expense draft', 'پیش‌نویس هزینه'),
      before: text('Open draft', 'پیش‌نویس باز'), after: text('Dismissed draft', 'پیش‌نویس کنارگذاشته‌شده') },
    { ...get('entry-cafe'), kind: 'correction', title: text('Coffee', 'قهوه'),
      originalDay: '2026-03-19', beforeAmount: { quantity: '200000', unit: 'toman' },
      afterAmount: { quantity: '250000', unit: 'toman' },
      warning: text('Review the balance warning.', 'هشدار موجودی را بررسی کنید.') },
  ] satisfies ReviewCandidate[],
}
function start(): ReviewState { return { workspace: scope.workspace, selected: [] } }

test('renders original and proposed values, duplicate titles with dates, and a clarification in both locales', () => {
  for (const [locale, direction, formattedUnit, warning, clarification] of [
    ['en', 'ltr', 'toman', 'Review the balance warning.', '8 am or 8 pm?'],
    ['fa-IR', 'rtl', 'تومان', 'هشدار موجودی را بررسی کنید.', '۸ صبح یا ۸ شب؟'],
  ] as const) {
    const markup = renderToStaticMarkup(createElement(AssistantChangeReview, { locale, scope, state: start() }))
    assert.ok(markup.includes(`lang="${locale}" dir="${direction}"`))
    const title = locale === 'en' ? 'Call' : 'تماس'
    assert.equal(markup.split(`<h2>${title}</h2>`).length - 1, 2)
    for (const value of ['2026-03-20', '2026-03-21', '2026-03-19', `200000 ${formattedUnit}`,
      `250000 ${formattedUnit}`, warning, clarification,
      locale === 'en' ? 'Dismissed draft' : 'پیش‌نویس کنارگذاشته‌شده']) assert.ok(markup.includes(value), value)
  }
})

test('holds at two exact selected versions, refuses a third and keeps unrelated drafts', () => {
  const pick = (state: ReviewState, id: string, version: string) =>
    selectAssistantChanges(state, scope, { type: 'toggle', id, version })
  const one = pick(start(), 'task-today', '3')
  const two = pick(one, 'draft-expense', '1')
  assert.equal(two.selected.length, fixture.selectionLimit)
  assert.equal(pick(two, 'task-tomorrow', '1'), two)
  const removed = pick(two, 'draft-expense', '1')
  assert.deepEqual(removed.selected, [{ id: 'task-today', version: '3' }])
  assert.ok(scope.candidates.some(row => row.id === 'draft-time'))
  assert.ok(scope.candidates.some(row => row.id === 'draft-expense'))
})

test('blocks stale and unresolved candidates and clears selected versions on a workspace reset', () => {
  const initial = start()
  assert.equal(selectAssistantChanges(initial, scope, { type: 'toggle', id: 'task-today', version: '2' }), initial)
  assert.equal(selectAssistantChanges(initial, scope, { type: 'toggle', id: 'draft-time', version: '2' }), initial)
  const selected = selectAssistantChanges(initial, scope, { type: 'toggle', id: 'task-today', version: '3' })
  const refreshed = { ...scope, candidates: scope.candidates.map(item => item.id === 'task-today'
    ? { ...item, version: '4' } : item) }
  const stale = renderToStaticMarkup(createElement(AssistantChangeReview, { locale: 'en', scope: refreshed, state: selected }))
  assert.ok(stale.includes('Review the changed selection.'))
  assert.equal(selectAssistantChanges(selected, scope, { type: 'workspace', workspace: scope.workspace }), selected)
  const switched = selectAssistantChanges(selected, scope, { type: 'workspace', workspace: 'other-synthetic' })
  assert.deepEqual(switched.selected, [])
  const markup = renderToStaticMarkup(createElement(AssistantChangeReview, { locale: 'en', scope, state: switched }))
  assert.ok(!markup.includes('Coffee'))
  assert.ok(!markup.includes('2026-03-19'))
})
