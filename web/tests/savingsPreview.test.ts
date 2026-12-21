import test from 'node:test'
import assert from 'node:assert/strict'
import { savingsPreview } from '../src/savingsPreview'

const base = {
  targetIrr: '1000000',
  postedIrr: '300000',
  hidden: false,
  allocationStale: false,
} as const

test('shows exact target, posted progress and remaining in both locales', () => {
  assert.deepEqual(savingsPreview(base, 'en', 'rial'), {
    status: 'in-progress',
    target: '1,000,000 rials',
    posted: '300,000 rials',
    remaining: '700,000 rials',
    canConfirm: true,
  })
  assert.deepEqual(savingsPreview(base, 'fa', 'toman'), {
    status: 'in-progress',
    target: '۱۰۰٬۰۰۰ تومان',
    posted: '۳۰٬۰۰۰ تومان',
    remaining: '۷۰٬۰۰۰ تومان',
    canConfirm: true,
  })
})

test('retains odd rial precision and exact integer differences above the safe Number limit', () => {
  const view = savingsPreview({
    ...base,
    targetIrr: '90071992547409930',
    postedIrr: '9007199254740993',
  }, 'en', 'toman')
  assert.deepEqual(view, {
    status: 'in-progress',
    target: '9,007,199,254,740,993 tomans',
    posted: '9,007,199,254,740,993 rials',
    remaining: '81,064,793,292,668,937 rials',
    canConfirm: true,
  })
})

test('hides amounts and disables confirmation when hidden', () => {
  assert.deepEqual(savingsPreview({ ...base, hidden: true }, 'en', 'rial'),
    { status: 'hidden', canConfirm: false })
})

test('shows reached with zero remaining and keeps a stale preview available', () => {
  const reached = savingsPreview({ ...base, postedIrr: '1200000' }, 'en', 'rial')
  assert.deepEqual(reached, {
    status: 'reached',
    target: '1,000,000 rials',
    posted: '1,200,000 rials',
    remaining: '0 rials',
    canConfirm: true,
  })
  assert.deepEqual(savingsPreview({ ...base, postedIrr: '1200000', allocationStale: true }, 'en', 'rial'),
    { ...reached, canConfirm: false })
  assert.deepEqual(savingsPreview({ ...base, allocationStale: true }, 'en', 'rial'),
    { ...savingsPreview(base, 'en', 'rial'), canConfirm: false })
})

test('rejects invalid target and noncanonical whole rial inputs', () => {
  for (const targetIrr of ['0', '-1', '04', '1.1', '1e5', '9223372036854775808']) {
    assert.throws(() => savingsPreview({ ...base, targetIrr }, 'en', 'rial'), RangeError)
  }
  for (const postedIrr of ['-0', '1.5', '1e8', ' 9', '9\n']) {
    assert.throws(() => savingsPreview({ ...base, postedIrr }, 'en', 'rial'), RangeError)
  }
  const negative = savingsPreview({ ...base, postedIrr: '-1' }, 'en', 'toman')
  assert.equal(negative.status, 'in-progress')
  assert.equal(negative.posted, '-1 rials')
  assert.equal(negative.remaining, '1,000,001 rials')
})
