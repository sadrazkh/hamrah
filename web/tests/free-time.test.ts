import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { suggestFreeTime } from '../src/planning/free-time'

type Block = [number, number]
type Vector = {
  label: string
  locale: string
  window: Block
  duration: number
  occupied: (Block | null)[]
  expected: Block[] | null
}
const vectors: Vector[] = JSON.parse(readFileSync(new URL('../../tests/fixtures/free-time.json', import.meta.url), 'utf8'))
const block = ([start, end]: Block) => ({ start, end })

test('free-time planning matches the shared Persian and English cases without changing inputs', () => {
  assert.deepEqual([...new Set(vectors.map(v => v.locale))].sort(), ['en', 'fa-IR'])
  for (const v of vectors) {
    const occupied = Object.freeze(v.occupied.map(b => b === null ? null : Object.freeze(block(b))))
    assert.deepEqual(suggestFreeTime(Object.freeze(block(v.window)), v.duration, occupied),
      v.expected?.map(block) ?? null, v.label)
  }
})
