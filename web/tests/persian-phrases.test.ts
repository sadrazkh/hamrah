import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse, unreadParts } from '../src/assistant/parse'

type Item =
  // The released server contract accepts a small amount that a guest review asks about.
  | { kind: 'expense' | 'income'; date: string; amountIrr: string | null; connectedIrr?: string }
  | { kind: 'task'; date: string; time: string; title: string; unreadTime?: boolean }
type Case = { id: string; message: string; now?: string; items: Item[]; unread?: string[] }
type Manual = { id: string; message: string; kind: 'expense' | 'income' | 'task'; date: string }
type Phrases = { now: string; zone: string; cases: Case[]; manualCases?: Manual[] }
const load = (name: string): Phrases =>
  JSON.parse(readFileSync(new URL('../../tests/fixtures/' + name + '.json', import.meta.url), 'utf8'))
const extended = load('persian-phrases-extended')

for (const data of [load('persian-phrases'), extended]) for (const item of data.cases) test('phrase ' + item.id, () => {
  const draft = parse(item.message, false, new Date(item.now ?? data.now), data.zone)
  const { purchase, task } = draft
  assert.deepEqual([
    ...(purchase ? [{ kind: purchase.income ? 'income' : 'expense', date: purchase.businessDate, amountIrr: purchase.irr }] : []),
    ...(task ? [{ kind: 'task', date: task.dueDate, time: task.dueTime, title: task.title }] : []),
  ], item.items.map((record) => record.kind === 'task'
    ? { kind: 'task', date: record.date, time: record.time, title: record.title } : { kind: record.kind, date: record.date, amountIrr: record.amountIrr }))
  if (item.items.length) assert.deepEqual(unreadParts(draft), item.unread ?? [])
})

for (const item of extended.manualCases!) test('phrase ' + item.id, () => {
  const draft = parse(item.message, false, new Date(extended.now), extended.zone,
    item.kind === 'expense' ? 'purchase' : item.kind)
  assert.equal(item.kind === 'task' ? draft.task?.dueDate : draft.purchase?.businessDate, item.date)
  assert.equal(!!draft.purchase?.income, item.kind === 'income')
})

test('a resolved day is not repeated in the expense title', () => {
  const draft = parse('دیروز ۲۰۰ هزار تومان ناهار خریدم', false, new Date(extended.now), extended.zone)
  assert.equal(draft.purchase?.title, '۲۰۰ هزار تومان ناهار خریدم')
})
