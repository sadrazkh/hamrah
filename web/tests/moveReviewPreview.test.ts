import assert from 'node:assert/strict'
import { test } from 'node:test'
import { declineMove, reviewMove, type MoveCandidate } from '../src/moveReviewPreview'

function candidates(): readonly MoveCandidate[] {
  return Object.freeze([
    Object.freeze({
      id: 'synthetic-a', previous: Object.freeze({ start: '09:00', end: '09:30' }),
      proposed: Object.freeze({ start: '11:00', end: '11:30' }), reminderMinutes: 10, conflicting: false,
    }),
    Object.freeze({
      id: 'synthetic-b', previous: Object.freeze({ start: '15:00', end: '16:00' }),
      proposed: Object.freeze({ start: '16:00', end: '17:00' }), reminderMinutes: null, conflicting: false,
    }),
  ])
}

test('shows only the selected move in both locales', () => {
  const moves = candidates()
  for (const [locale, scope, reminder] of [
    ['en', 'This block only', '10 minutes before'],
    ['fa-IR', 'فقط همین بازه', '۱۰ دقیقه قبل'],
  ] as const) {
    const review = reviewMove({ moves, selectedId: 'synthetic-a', proposalVersion: '5',
      currentVersion: '5', locale })
    assert.deepEqual(review, {
      status: 'ready', canConfirm: true, impact: {
        id: 'synthetic-a', previous: '09:00–09:30', proposed: '11:00–11:30', scope, reminder,
      },
    })
    assert.ok(!JSON.stringify(review).includes('synthetic-b'))
  }
})

test('declining one candidate preserves its sibling and leaves input unchanged', () => {
  const moves = candidates()
  const declined = declineMove(moves, 'synthetic-a')
  assert.deepEqual(declined, [moves[1]])
  assert.equal(declined[0], moves[1])
  assert.equal(moves.length, 2)
  assert.equal(moves[0].previous.start, '09:00')
  assert.equal(declineMove(moves, 'unknown'), moves)
})

test('stale version, conflict or absent selection disables confirmation and hides impact', () => {
  const moves = candidates()
  const input = { moves, selectedId: 'synthetic-a', proposalVersion: '5', currentVersion: '5', locale: 'en' } as const
  assert.deepEqual(reviewMove({ ...input, currentVersion: '6' }),
    { status: 'stale', canConfirm: false, impact: null })
  assert.deepEqual(reviewMove({ ...input, moves: [{ ...moves[0], conflicting: true }, moves[1]] }),
    { status: 'conflict', canConfirm: false, impact: null })
  assert.deepEqual(reviewMove({ ...input, selectedId: null }),
    { status: 'unselected', canConfirm: false, impact: null })
  assert.deepEqual(reviewMove({ ...input, selectedId: 'unknown' }),
    { status: 'unselected', canConfirm: false, impact: null })
  assert.deepEqual(reviewMove({ ...input, moves: [moves[0], moves[0]] }),
    { status: 'invalid', canConfirm: false, impact: null })
  assert.deepEqual(reviewMove({ ...input, moves: [{ ...moves[0], proposed: { start: '10:00', end: '09:00' } }] }),
    { status: 'invalid', canConfirm: false, impact: null })
})

test('renders a move without an alert and never mutates the proposed range', () => {
  const moves = candidates()
  const result = reviewMove({ moves, selectedId: 'synthetic-b', proposalVersion: '5', currentVersion: '5', locale: 'fa-IR' })
  assert.equal(result.impact?.reminder, 'بدون یادآوری')
  assert.equal(result.impact?.proposed, '16:00–17:00')
  assert.equal(moves[1].reminderMinutes, null)
  assert.deepEqual(moves[1].previous, { start: '15:00', end: '16:00' })
})

test('distinguishes a start-time reminder from a disabled reminder', () => {
  const [move] = candidates()
  const input = {
    moves: [{ ...move, reminderMinutes: 0 }], selectedId: move.id,
    proposalVersion: '5', currentVersion: '5', locale: 'en',
  } as const
  assert.equal(reviewMove(input).impact?.reminder, 'At start')
  assert.equal(reviewMove({ ...input, moves: [{ ...move, reminderMinutes: 10081 }] }).canConfirm, false)
})

test('rejects trailing line breaks in clock fields and calendar versions', () => {
  const [move] = candidates()
  const input = {
    moves: [move], selectedId: move.id, proposalVersion: '5', currentVersion: '5', locale: 'en',
  } as const
  assert.equal(reviewMove({ ...input, proposalVersion: '5\n', currentVersion: '5\n' }).status, 'invalid')
  assert.equal(reviewMove({ ...input, moves: [{ ...move, proposed: { start: '11:00\n', end: '11:30' } }] }).status, 'invalid')
})
