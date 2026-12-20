import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '../src/assistant/parse'

const cases = JSON.parse(readFileSync(new URL('../../tests/fixtures/payment-plans.json', import.meta.url), 'utf8'))
for (const item of cases) test('No financial posting from ' + item.text, () => {
  const draft = parse(item.text, false, new Date('2026-12-31T21:00:00Z'), 'Asia/Tehran')
  assert.equal(draft.purchase, undefined)
  if (item.review) return assert.equal(draft.task, undefined)
  assert.equal(draft.task?.title, item.title)
  assert.equal(draft.task?.dueDate, item.day)
  assert.equal(draft.task?.dueTime, item.time ?? '')
})
