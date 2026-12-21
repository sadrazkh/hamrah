import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MiniDraftReview, reduceDraftPreview, type DraftPreview } from '../src/ui/preview/mini-draft-review'

function preview(): DraftPreview {
  return {
    subject: 'synthetic-a',
    items: [
      { id: 'task-1', kind: 'task', version: '1', title: { en: 'Call Sara', 'fa-IR': 'تماس با سارا' } },
      { id: 'expense-1', kind: 'expense', version: '3', title: { en: 'Coffee', 'fa-IR': 'قهوه' },
        wallet: { en: 'Cash wallet', 'fa-IR': 'کیف پول نقدی' }, amount: null,
        options: [{ quantity: '250', unit: 'rial' }, { quantity: '250', unit: 'toman' }] },
    ],
    pending: null,
  }
}

test('renders ready task and unresolved expense independently in both directions', () => {
  for (const [locale, direction, unitLabel, wallet, version] of [
    ['en', 'ltr', '250 toman', 'Cash wallet', 'Version'],
    ['fa-IR', 'rtl', '250 تومان', 'کیف پول نقدی', 'نسخه'],
  ] as const) {
    const events: unknown[] = []
    const html = renderToStaticMarkup(createElement(MiniDraftReview, {
      locale, preview: preview(), onAction: event => events.push(event),
    }))
    assert.ok(html.includes(`lang="${locale}" dir="${direction}"`))
    assert.ok(html.includes(unitLabel))
    assert.ok(html.includes(wallet))
    assert.ok(html.includes(`${version} 3`))
    assert.equal((html.match(/data-action="confirm"/g) ?? []).length, 1)
    assert.equal((html.match(/data-action="cancel"/g) ?? []).length, 2)
    assert.equal((html.match(/data-action="revise"/g) ?? []).length, 1)
    assert.deepEqual(events, [])
  }
})

test('unit selection updates only the expense and stale edits never emit actions', () => {
  const view = preview()
  const stale = reduceDraftPreview(view, { type: 'revise', id: 'expense-1', version: '2', text: '250 rial' })
  assert.equal(stale.preview, view)
  assert.equal(stale.action, null)
  const selected = reduceDraftPreview(view, { type: 'unit', id: 'expense-1', version: '3', index: 1 })
  assert.deepEqual(selected.action, { type: 'unit', id: 'expense-1', version: '3', index: 1 })
  assert.equal(selected.preview.items[0], view.items[0])
  assert.deepEqual(selected.preview.items[1], { ...view.items[1], version: '4', amount: { quantity: '250', unit: 'toman' } })
  const revise = reduceDraftPreview(selected.preview, { type: 'revise', id: 'expense-1', version: '4', text: '500 rial' })
  assert.deepEqual(revise.action, { type: 'revise', id: 'expense-1', version: '4', text: '500 rial' })
  assert.equal(revise.preview, selected.preview)
})

test('interruption and same-subject resume preserve independent drafts without approving again', () => {
  const view = preview()
  const attempt = { type: 'confirm', id: 'task-1', version: '1' } as const
  const started = reduceDraftPreview(view, attempt)
  assert.deepEqual(started.action, attempt)
  assert.deepEqual(started.preview.items, view.items)
  const interrupted = reduceDraftPreview(started.preview, { type: 'interrupt' })
  assert.equal(interrupted.action, null)
  assert.equal(interrupted.preview.pending?.status, 'interrupted')
  assert.equal(reduceDraftPreview(interrupted.preview, attempt).action, null)
  const resumed = reduceDraftPreview(interrupted.preview, { type: 'resume', subject: view.subject })
  assert.equal(resumed.action, null)
  assert.equal(resumed.preview, interrupted.preview)
  const markup = renderToStaticMarkup(createElement(MiniDraftReview, { locale: 'en', preview: resumed.preview }))
  assert.ok(markup.includes('Confirmation interrupted'))
  assert.ok(markup.includes('Coffee'))
  const changed = reduceDraftPreview(resumed.preview, { type: 'resume', subject: 'synthetic-b' })
  assert.equal(changed.action, null)
  assert.deepEqual(changed.preview, { subject: 'synthetic-b', items: [], pending: null })
})

test('cancellation preserves unrelated drafts and unresolved confirmation has no effect', () => {
  const view = preview()
  const unresolved = reduceDraftPreview(view, { type: 'confirm', id: 'expense-1', version: '3' })
  assert.equal(unresolved.action, null)
  assert.equal(unresolved.preview, view)
  const dismissed = reduceDraftPreview(view, { type: 'cancel', id: 'expense-1', version: '3' })
  assert.deepEqual(dismissed.action, { type: 'cancel', id: 'expense-1', version: '3' })
  assert.deepEqual(dismissed.preview.items, [view.items[0]])
})
