import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '../src/assistant/parse'

type Item =
  | { kind: 'expense' | 'income'; date: string; amountIrr: string | null }
  | { kind: 'task'; date: string; time: string; title: string; unreadTime?: boolean }
type Case = { id: string; message: string; now?: string; items: Item[] }
type Manual = { id: string; message: string; kind: 'expense' | 'task'; date: string }
type Phrases = { now: string; zone: string; cases: Case[]; manualCases?: Manual[] }
const load = (name: string): Phrases =>
  JSON.parse(readFileSync(new URL('../../tests/fixtures/' + name + '.json', import.meta.url), 'utf8'))
const extended = load('persian-phrases-extended')

for (const data of [load('persian-phrases'), extended]) for (const item of data.cases) test('phrase ' + item.id, () => {
  const { purchase, task } = parse(item.message, false, new Date(item.now ?? data.now), data.zone)
  // Income has no record type yet. It must not become an expense, and nothing beside it may be saved alone.
  const expected = item.items.some(({ kind }) => kind === 'income') ? [] : item.items
  assert.deepEqual([
    ...(purchase ? [{ kind: 'expense', date: purchase.businessDate, amountIrr: purchase.irr }] : []),
    ...(task ? [{ kind: 'task', date: task.dueDate, time: task.dueTime, title: task.title }] : []),
  ], expected.map((record) => record.kind === 'task'
    ? { kind: 'task', date: record.date, time: record.time, title: record.title } : record))
})

for (const item of extended.manualCases!) test('phrase ' + item.id, () => {
  const draft = parse(item.message, false, new Date(extended.now), extended.zone,
    item.kind === 'expense' ? 'purchase' : 'task')
  assert.equal(item.kind === 'expense' ? draft.purchase?.businessDate : draft.task?.dueDate, item.date)
})

test('a resolved day is not repeated in the expense title', () => {
  const draft = parse('دیروز ۲۰۰ هزار تومان ناهار خریدم', false, new Date(extended.now), extended.zone)
  assert.equal(draft.purchase?.title, '۲۰۰ هزار تومان ناهار خریدم')
})
