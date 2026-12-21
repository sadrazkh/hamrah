import assert from 'node:assert/strict'
import test from 'node:test'
import { startWritingPageReview } from '../src/writingPageReview'

function id(n: number) {
  return '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
}
const epoch = id(100)
const revision = '9007199254740993'
const capabilities = {
  writingVersion: 1,
  supportedCommands: ['create', 'edit', 'resolve', 'check', 'trash', 'restore', 'purge'].map(x => 'writing.' + x),
}
const head = { title: 'Synthetic title', body: 'Synthetic body', day: null, tags: ['Synthetic tag'], hidden: true }
const date = '2026-03-21T00:00:00+00:00'
const active = (n: number) => ({
  id: id(n), version: '2', state: 'active', deletedAt: null, heads: [head],
  items: [{ itemId: id(99), version: '1', text: 'Synthetic item', done: true }],
})
const removed = (n: number, state: 'trashed' | 'purged') => ({
  id: id(n), version: '3', state, deletedAt: date, heads: null, items: null,
})
const initial = {
  epoch, revision, items: [active(1), removed(2, 'trashed'), ...Array.from({ length: 8 }, (_, i) => active(i + 3))],
  nextAfter: id(10),
}
const final = { epoch, revision, items: [removed(11, 'purged')], nextAfter: null }
const page = (body: unknown) => ({ status: 200 as const, body })

function start() {
  const review = startWritingPageReview(capabilities, epoch)
  assert.equal(review.status, 'pending')
  return review
}
function afterFirst() {
  const review = start().receive(page(initial))
  assert.equal(review.status, 'pending')
  return review
}

test('releases eleven records only after ten initial rows and the final row', () => {
  const pending = afterFirst()
  assert.equal(pending.after, id(10))
  assert.equal(pending.revision, revision)
  assert.equal(Object.hasOwn(pending, 'items'), false)
  const review = pending.receive(page(final))
  assert.equal(review.status, 'ready')
  assert.equal(review.epoch, epoch)
  assert.equal(review.revision, revision)
  assert.deepEqual(review.items, [...initial.items, ...final.items])
  assert.notEqual(review.items[0], initial.items[0])
})

test('requires a supported capability and the requested epoch', () => {
  for (const candidate of [undefined, {}, { ...capabilities, writingVersion: 2 },
    { ...capabilities, supportedCommands: capabilities.supportedCommands.slice(1) }]) {
    assert.deepEqual(startWritingPageReview(candidate, epoch), { status: 'rejected', reason: 'capability' })
  }
  assert.deepEqual(start().receive(page({ ...initial, epoch: id(101) })), { status: 'rejected', reason: 'epoch' })
})

test('rejects altered revision, duplicate rows and repeated or misplaced cursors', () => {
  assert.deepEqual(afterFirst().receive(page({ ...final, revision: '9007199254740992' })),
    { status: 'rejected', reason: 'revision' })
  for (const invalid of ['01', 1, '-1', '9223372036854775808', '1e3', '1\n']) {
    assert.equal(start().receive(page({ ...initial, revision: invalid })).status, 'rejected')
  }
  assert.equal(start().receive(page({ ...initial, items: [active(1)], nextAfter: id(1) })).status, 'pending')
  for (const invalid of [{ ...final, items: [active(10)] }, { ...final, nextAfter: id(10) },
    { ...final, nextAfter: id(12) }, { ...final, items: [] }, { ...final, items: [active(11), active(11)] }]) {
    assert.equal(afterFirst().receive(page(invalid)).status, 'rejected')
  }
})

test('rejects removed content, malformed heads and unrecognized fields without private diagnostics', () => {
  for (const invalid of [{ ...removed(1, 'trashed'), heads: [head] }, { ...removed(1, 'purged'), body: head.body },
    { ...active(1), heads: [{ ...head, day: '2026-02-29' }] }, { ...active(1), heads: [] },
    { ...active(1), heads: [{ ...head, body: '\0' }] }, { ...active(1), version: '0' },
    { ...active(1), items: [{ ...active(1).items[0], version: '0' }] },
    { ...active(1), items: [{ ...active(1).items[0], text: ' ' }] },
    { ...active(1), items: [{ ...active(1).items[0], text: 'a'.repeat(201) }] }]) {
    const result = start().receive(page({ ...final, items: [invalid] }))
    assert.deepEqual(result, { status: 'rejected', reason: 'page' })
  }
})

test('a 409 returns a body-free restart and leaves a separate draft unchanged', () => {
  const draft = Object.freeze({ ...head, body: 'Unsent synthetic edit' })
  const before = structuredClone(draft)
  assert.deepEqual(afterFirst().receive({ status: 409 }), { status: 'restart' })
  assert.deepEqual(draft, before)
  const restarted = start()
  assert.equal(restarted.after, null)
  assert.equal(restarted.revision, null)
  assert.deepEqual(restarted.receive(page({ epoch, revision: '0', items: [], nextAfter: null })),
    { status: 'ready', epoch, revision: '0', items: [] })
})
