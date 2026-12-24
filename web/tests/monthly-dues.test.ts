import 'fake-indexeddb/auto'
import { deleteDB } from 'idb'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createDues, dueLabel, schedule, type Plan } from '../src/finance/dues'
import { persianDate } from '../src/finance/persian'
import { uuid7 } from '../src/ids'
import { backupDues, seal, unseal } from '../src/storage/backup'
import { connect, execute, read } from '../src/storage/local'
import { scheduleDues } from '../src/sync/cloud-dues'
import { prepareTransfer, type Source } from '../src/sync/guest-transfer'

type Case = Pick<Plan, 'calendar' | 'missing' | 'first'> & { name: string; days: string[]; persian?: string[] }
const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/monthly-dues.json', import.meta.url), 'utf8')) as {
  cases: Case[]; rejected: (Omit<Case, 'days'> & { count: number })[]; nowruzFrom: number; nowruz: string[]
  imports: { name: string; digest: string; payload: Extract<Source['command'], { type: 'ImportDuePlan' }>['payload'] }[]
}
const terms = { type: 'rent', title: 'Home', irr: '2500000' } as const
const iso = (day: string) => {
  const { year, month, day: number } = persianDate(day)
  return [year, String(month).padStart(2, '0'), String(number).padStart(2, '0')].join('-')
}

for (const { name, calendar, missing, first, days, persian } of fixture.cases) test(name, () => {
  assert.deepEqual(schedule({ ...terms, calendar, missing, first, count: days.length }), days)
  if (persian) assert.deepEqual(days.map(iso), persian)
})

test('unsupported calendars and dates after 2200 reject the whole plan', () => {
  for (const { name, ...plan } of fixture.rejected) assert.throws(() => schedule({ ...terms, ...plan }), /schedule/, name)
})

test('every Persian new year in the accepted range matches the server calendar', () => {
  const { nowruz, nowruzFrom } = fixture
  nowruz.forEach((first, i) => {
    assert.equal(iso(first), nowruzFrom + i + '-01-01')
    if (i + 1 < nowruz.length) assert.equal(schedule({ ...terms, calendar: 'persian', missing: 'last', first, count: 13 })[12], nowruz[i + 1])
  })
})

test('previews name the chosen calendar without the platform calendar', () => {
  assert.equal(dueLabel('2026-12-26', 'persian', true), '۵ دی ۱۴۰۵')
  assert.equal(dueLabel('2124-03-20', 'persian', false), '1 Farvardin 1503')
  assert.equal(dueLabel('2026-12-26', 'gregorian', true), '2026-12-26')
})

test('only a recurring Persian cloud plan names its calendar', () => {
  const plan: Plan = { ...terms, first: '2026-12-26', count: 3, missing: 'last' }
  const keys = ['amount', 'count', 'currency', 'first', 'kind', 'missing', 'title']
  for (const legacy of [plan, { ...plan, calendar: 'gregorian' as const },
    { ...plan, type: 'check' as const, count: 1, calendar: 'persian' as const }])
    assert.deepEqual(Object.keys(scheduleDues(legacy).payload).sort(), keys)
  assert.equal(scheduleDues({ ...plan, calendar: 'persian' }).payload.calendar, 'persian')
})

test('import digests bind the calendar and keep the released Gregorian value', async () => {
  const id = () => crypto.randomUUID()
  const context = { ownerId: id(), workspaceId: id(), epoch: id(), sourceSpaceId: id(), revision: '0' }
  const prepare = (payload: (typeof fixture.imports)[number]['payload']) => prepareTransfer(context, [{ version: '1',
    command: { operationId: id(), entityId: id(), baseVersion: null, type: 'ImportDuePlan', payload } }])
  for (const { name, payload, digest } of fixture.imports)
    assert.equal((await prepare(payload)).preview.items[0].digest, digest, name)
  // One plan has one wire form. Gregorian stays implicit.
  await assert.rejects(prepare({ ...fixture.imports[0].payload, calendar: 'gregorian' as 'persian' }), /review_required/)
})

test('a Persian guest plan stores plain dated slots and keeps the version 4 backup', async t => {
  const db = await connect()
  t.after(async () => { db.close(); await deleteDB('hamrah-local') })
  const { days, first, missing } = fixture.cases[0]
  await execute(db, (await read(db)).space, { kind: 'schedule', plan: { ...terms, calendar: 'persian', first, missing, count: days.length } })
  const { space, entries } = await read(db)
  assert.deepEqual(space.dues?.map(d => d.day), days)
  assert.equal(entries.length, 0)
  assert.deepEqual(Object.keys(space.dues![0]).sort(), Object.keys(createDues({ ...terms, first, missing, count: 1 })[0]).sort())
  const dues = backupDues(space)!
  const file = await seal({ id: uuid7(), savedAt: new Date().toISOString(), accounts: space.accounts, tasks: [], entries, dues }, 'Synthetic backup password')
  assert.equal(new TextDecoder().decode(file.slice(0, 5)), 'HMRB4')
  assert.deepEqual((await unseal(file, 'Synthetic backup password')).dues, dues)
})
