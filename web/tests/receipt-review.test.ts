import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReceiptReview, reduceReceipt, type ReceiptState } from '../src/ui/preview/receipt-review'

const draft: ReceiptState = {
  locale: 'en', generation: 1, status: 'ready',
  fields: {
    amount: { value: '145', uncertain: true },
    unit: { value: '', uncertain: false },
    date: { value: '2026-12-18', uncertain: false },
    merchant: { value: 'Sample Bakery', uncertain: false },
  },
  siblings: [{ id: 'sample-2' }],
}

function render(state: ReceiptState) {
  return renderToStaticMarkup(createElement(ReceiptReview, {
    state, onEvent: () => assert.fail('Rendering must not emit an event'),
  }))
}

test('maps both locales and leaves a missing unit unresolved', () => {
  const en = render(draft)
  assert.match(en, /lang="en" dir="ltr"/)
  assert.match(en, /<button[^>]*data-action="confirm"[^>]*disabled/)
  assert.match(en, /Currency unit/)
  const fa = render({ ...draft, locale: 'fa' })
  assert.match(fa, /lang="fa" dir="rtl"/)
  for (const label of ['مبلغ', 'واحد پول', 'تاریخ', 'فروشنده']) assert.ok(fa.includes(label))
  assert.equal(reduceReceipt(draft, { type: 'confirm', generation: 1 }), draft)
})

test('corrects one field without replacing siblings or converting the amount', () => {
  const amount = reduceReceipt(draft, { type: 'correct', generation: 1, field: 'amount', value: '۲۰۰' })
  assert.deepEqual(amount.fields.amount, { value: '۲۰۰', uncertain: false })
  const unit = reduceReceipt(amount, { type: 'correct', generation: 1, field: 'unit', value: 'تومان' })
  assert.equal(unit.fields.date, draft.fields.date)
  assert.equal(unit.fields.merchant, draft.fields.merchant)
  assert.equal(unit.siblings, draft.siblings)
  assert.equal(unit.fields.amount.value, '۲۰۰')
  assert.doesNotMatch(render(unit), /<button[^>]*data-action="confirm"[^>]*disabled/)
  assert.equal(reduceReceipt(unit, { type: 'confirm', generation: 1 }), unit)
})

test('retry, cancellation and expiry invalidate obsolete outcomes', () => {
  const old = { type: 'result', generation: 1, fields: draft.fields } as const
  for (const type of ['retry', 'cancel', 'expire'] as const) {
    const next = reduceReceipt(draft, { type, generation: 1 })
    assert.equal(next.siblings, draft.siblings)
    assert.equal(reduceReceipt(next, old), next)
    assert.equal(reduceReceipt(next, { type: 'correct', generation: 1, field: 'unit', value: 'IRR' }), next)
  }
  const retry = reduceReceipt(draft, { type: 'retry', generation: 1 })
  const ready = reduceReceipt(retry, { ...old, generation: retry.generation })
  assert.equal(ready.status, 'ready')
  assert.equal(reduceReceipt(ready, { ...old, generation: retry.generation }), ready)
})
