import assert from 'node:assert/strict'
import test from 'node:test'
import { previewWritingConflict, reviewWritingMerge, previewChecklistToggle } from '../src/writingConflictPreview'
import type { ConflictInput } from '../src/writingConflictPreview'

const context: ConflictInput = {
  language: 'en', access: 'open', now: 1_000, expiresAt: 2_000, version: '7',
  heads: [
    { title: 'یادداشت آزمایشی', body: 'نسخهٔ فارسی', day: null, tags: ['آزمایشی'], hidden: true },
    { title: 'Synthetic note', body: 'English version', day: null, tags: ['demo'], hidden: true },
  ],
  items: [
    { id: 'item-a', version: '2', text: 'First item', done: false },
    { id: 'item-b', version: '3', text: 'Second item', done: true },
  ],
}
const reviewed = { version: '7', selected: 1 }

test('shows both heads independently without choosing one and localizes the editor controls', () => {
  const fa = previewWritingConflict({ ...context, language: 'fa' })
  const en = previewWritingConflict(context)
  assert.equal(fa.state, 'review')
  assert.equal(en.state, 'review')
  assert.equal(fa.dir, 'rtl')
  assert.equal(en.dir, 'ltr')
  assert.notEqual(fa.labels.choose, en.labels.choose)
  assert.deepEqual(fa.heads.map(x => x.content), context.heads)
  assert.deepEqual(fa.heads.map(x => x.index), [0, 1])
  assert.equal(fa.selected, null)
  for (const selected of [0, 1]) {
    const view = previewWritingConflict(context, { ...reviewed, selected })
    assert.equal(view.state, 'review')
    assert.equal(view.selected, selected)
  }
  assert.deepEqual(reviewWritingMerge(context, { ...reviewed, selected: 2 }), { state: 'selection-required' })
})

test('declines merge eligibility after a version change, cancellation or expiry and keeps the draft separate', () => {
  const draft = Object.freeze({ title: 'Synthetic unsent edit', body: 'Unsubmitted body' })
  const original = structuredClone(draft)
  assert.deepEqual(reviewWritingMerge(context, reviewed), { state: 'reviewed', version: '7', selected: 1 })
  assert.deepEqual(reviewWritingMerge({ ...context, version: '8' }, reviewed), { state: 'stale' })
  assert.deepEqual(reviewWritingMerge({ ...context, now: 2_000 }, reviewed), { state: 'expired' })
  assert.deepEqual(reviewWritingMerge(context, null), { state: 'cancelled' })
  assert.deepEqual(draft, original)
})

test('redacts private fields while closed, locked, expired or cancelled', () => {
  for (const access of ['closed', 'locked'] as const) {
    const input = { ...context, access }
    assert.deepEqual(previewWritingConflict(input, reviewed), { state: access })
    assert.deepEqual(reviewWritingMerge(input, reviewed), { state: access })
    assert.deepEqual(previewChecklistToggle(input, 'item-a', '2'), { state: access })
  }
  assert.deepEqual(previewWritingConflict({ ...context, now: 2_000 }, reviewed), { state: 'expired' })
  assert.deepEqual(previewWritingConflict(context, null), { state: 'cancelled' })
})

test('previews only the selected checklist change and compares that item version', () => {
  const input = { ...context, version: '8' }
  const next = previewChecklistToggle(input, 'item-a', '2')
  assert.equal(next.state, 'preview')
  assert.deepEqual(next.items, [{ ...context.items[0], done: true }, context.items[1]])
  assert.equal(context.items[0].done, false)
  assert.deepEqual(previewChecklistToggle(input, 'item-a', '1'), { state: 'stale' })
  assert.deepEqual(previewChecklistToggle(input, 'missing', '2'), { state: 'stale' })
})
