import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { persianDate, persianText, typedDay } from '../src/finance/persian'

const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/typed-dates.json', import.meta.url), 'utf8')) as {
  accepted: { text: string; day: string }[]; rejected: string[]; shown: { day: string; persian: string }[]
}

test('typed Persian and Gregorian days store the same ISO day on every client', () => {
  for (const { text, day } of fixture.accepted) assert.equal(typedDay(text), day, text)
})

test('text that names no day is refused instead of being moved to a nearby one', () => {
  for (const text of fixture.rejected) assert.equal(typedDay(text), null, JSON.stringify(text))
})

test('a stored day is shown in the form the field accepts', () => {
  for (const { day, persian } of fixture.shown) assert.equal(persianText(day), persian)
  assert.equal(persianText(''), '')
  assert.equal(persianText('2026-02-30x'), '2026-02-30x')
})

test('every day from 1900 to 2200 survives being shown and typed again', () => {
  for (let at = Date.UTC(1900, 0, 1); at <= Date.UTC(2200, 11, 31); at += 86_400_000) {
    const day = new Date(at).toISOString().slice(0, 10)
    if (typedDay(persianText(day)) !== day) assert.fail(day)
  }
  assert.deepEqual(persianDate('2026-12-26'), { year: 1405, month: 10, day: 5 })
})
