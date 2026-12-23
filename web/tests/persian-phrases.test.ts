import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '../src/assistant/parse'

type Case = {
  id: string
  text: string
  capturedAt?: string
  expense?: { date: string; irr: string | null }
  task?: { title: string; date: string; time: string }
}
type Manual = { id: string; text: string; kind: 'expense' | 'task'; date: string }
const data = JSON.parse(readFileSync(new URL('../../tests/fixtures/persian-phrases.json', import.meta.url), 'utf8'))

for (const item of data.cases as Case[]) test('phrase ' + item.id, () => {
  const { purchase, task } = parse(item.text, false, new Date(item.capturedAt ?? data.capturedAt), data.timeZone)
  assert.deepEqual({
    expense: purchase && { date: purchase.businessDate, irr: purchase.irr },
    task: task && { title: task.title, date: task.dueDate, time: task.dueTime },
  }, {
    expense: item.expense,
    task: item.task && { title: item.task.title, date: item.task.date, time: item.task.time },
  })
})

for (const item of data.manualCases as Manual[]) test('phrase ' + item.id, () => {
  const draft = parse(item.text, false, new Date(data.capturedAt), data.timeZone,
    item.kind === 'expense' ? 'purchase' : 'task')
  assert.equal(item.kind === 'expense' ? draft.purchase?.businessDate : draft.task?.dueDate, item.date)
})

test('a resolved day is not repeated in the expense title', () => {
  const draft = parse('دیروز ۲۰۰ هزار تومان ناهار خریدم', false, new Date(data.capturedAt), data.timeZone)
  assert.equal(draft.purchase?.title, '۲۰۰ هزار تومان ناهار خریدم')
})
