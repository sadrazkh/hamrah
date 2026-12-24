import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spokenNumbers } from '../src/assistant/spokenNumbers'

const { cases, typed }: Record<'cases' | 'typed', { id: string; spoken: string; written: string }[]> =
  JSON.parse(readFileSync(new URL('../../tests/fixtures/spoken-numbers.json', import.meta.url), 'utf8'))

for (const item of cases) test('spoken ' + item.id, () => {
  assert.equal(spokenNumbers(item.spoken), item.written)
  assert.equal(spokenNumbers(item.written), item.written)
})
for (const item of typed) test('typed ' + item.id, () => {
  assert.equal(spokenNumbers(item.spoken, true), item.written)
  assert.equal(spokenNumbers(item.written, true), item.written)
})
