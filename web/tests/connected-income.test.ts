import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { incomeOffer } from '../src/assistant/income'
import { command } from '../src/sync/cloud-finance'

type Case = { id: string; message: string; date?: string; amountIrr?: string | null; choices?: string[]; rest?: string[] }
const data: { now: string; zone: string; cases: Case[] } =
  JSON.parse(readFileSync(new URL('../../tests/fixtures/connected-income.json', import.meta.url), 'utf8'))
const now = new Date(data.now)

for (const item of data.cases) test('connected income ' + item.id, () => {
  const offer = incomeOffer(item.message, false, now, data.zone)
  assert.deepEqual(offer && { date: offer.day, amountIrr: offer.irr, choices: offer.choices, rest: offer.rest },
    item.date && { date: item.date, amountIrr: item.amountIrr, choices: item.choices, rest: item.rest })
})

test('an income keeps its own words and never the other parts of the message', () => {
  assert.equal(incomeOffer('دیروز حقوقم ۳۰ میلیون تومان واریز شد، سلام', false, now, data.zone)?.title, 'حقوقم ۳۰ میلیون تومان واریز شد')
})

test('an income of an earlier day is recorded at noon of that day in Tehran', () => {
  const fields = { amount: '5000000', accountId: 'a', categoryId: 'c' }
  assert.equal(command('RecordIncome', fields, undefined, now, '2026-12-23').payload.occurredAt, '2026-12-23T08:30:00.000Z')
  // Today keeps the real time, as in the form without a day.
  assert.equal(command('RecordIncome', fields, undefined, now, '2026-12-24').payload.occurredAt, now.toISOString())
  assert.equal(command('RecordIncome', fields, undefined, now).payload.occurredAt, now.toISOString())
})
