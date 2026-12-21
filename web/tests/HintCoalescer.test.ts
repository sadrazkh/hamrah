import assert from 'node:assert/strict'
import test from 'node:test'
import { coalesceHint, startHintCoalescer, takePull } from '../src/sync/HintCoalescer'

function setup(revision = '81', generation = 1, workspaceId = 'space-a') {
  return startHintCoalescer({ generation, workspaceId, epoch: 'epoch-a', revision })
}

function hint(revision: string, generation = 1, workspaceId = 'space-a', epoch = 'epoch-a') {
  return { type: 'hint' as const, generation, workspaceId, epoch, revision }
}

test('reordered and repeated hints request one pull from the durable cursor', () => {
  const state = [hint('84'), hint('83'), hint('84')].reduce((current, event) => coalesceHint(current, event), setup())
  assert.equal(state.scope.revision, '81')
  const [started, request] = takePull(state)
  assert.deepEqual(request, { generation: 1, pullId: 1, workspaceId: 'space-a', epoch: 'epoch-a', revision: '81' })
  assert.equal(takePull(started)[1], null)
  const completed = coalesceHint(started, { type: 'completed', generation: 1, pullId: 1, durable: { epoch: 'epoch-a', revision: '84' } })
  assert.equal(completed.scope.revision, '84')
  assert.equal(takePull(completed)[1], null)
})

test('in-flight hints can request one follow-up when the result did not cover them', () => {
  let [state] = takePull(coalesceHint(setup(), hint('84')))
  state = [hint('86'), hint('85'), hint('86')].reduce((current, event) => coalesceHint(current, event), state)
  assert.equal(takePull(state)[1], null)
  const original = state
  state = coalesceHint(state, { type: 'completed', generation: 1, pullId: 1, durable: { epoch: 'epoch-a', revision: '85' } })
  const [started, request] = takePull(state)
  assert.equal(request?.revision, '85')
  assert.equal(request?.pullId, 2)
  assert.equal(takePull(started)[1], null)
  const covered = coalesceHint(original, { type: 'completed', generation: 1, pullId: 1, durable: { epoch: 'epoch-a', revision: '86' } })
  assert.equal(takePull(covered)[1], null)
})

test('drops logged-out, previous-generation and foreign-workspace callbacks', () => {
  const [old] = takePull(coalesceHint(setup(), hint('84')))
  const loggedOut = coalesceHint(old, { type: 'logout' })
  assert.equal(coalesceHint(loggedOut, hint('90')), null)
  assert.equal(takePull(loggedOut)[1], null)
  const switched = setup('3', 2, 'space-b')
  assert.equal(coalesceHint(switched, { type: 'completed', generation: 1, pullId: 1, durable: { epoch: 'epoch-a', revision: '84' } }), switched)
  assert.equal(coalesceHint(switched, hint('88', 1, 'space-b')), switched)
  assert.equal(coalesceHint(switched, hint('88', 2, 'space-a')), switched)
  assert.equal(takePull(switched)[1], null)
})

test('reconnect and a different epoch request a pull without writing a cursor', () => {
  const state = setup()
  const changed = coalesceHint(state, hint('1', 1, 'space-a', 'restored'))
  const [started, request] = takePull(changed)
  assert.equal(request?.epoch, 'epoch-a')
  assert.equal(request?.revision, '81')
  assert.equal(started.scope.epoch, 'epoch-a')
  const adopted = coalesceHint(started, { type: 'completed', generation: 1, pullId: 1, durable: { epoch: 'restored', revision: '1' } })
  assert.equal(adopted.scope.epoch, 'restored')
  assert.equal(adopted.scope.revision, '1')
  const resumed = coalesceHint(adopted, { type: 'reconnected', generation: 1 })
  assert.equal(takePull(resumed)[1]?.revision, '1')
})

test('compares valid decimal counters above the exact Number range', () => {
  const state = setup('9007199254740992')
  assert.equal(coalesceHint(state, hint('9007199254740991')), state)
  assert.equal(coalesceHint(state, hint('9223372036854775808')), state)
  assert.equal(coalesceHint(state, hint('09007199254740993')), state)
  assert.equal(takePull(coalesceHint(state, hint('9007199254740993')))[1]?.revision, '9007199254740992')
})

test('ignores a late completion and does not retry a failed pull automatically', () => {
  let [state] = takePull(coalesceHint(setup(), hint('84')))
  state = coalesceHint(state, { type: 'completed', generation: 1, pullId: 1 })
  assert.equal(state.scope.revision, '81')
  assert.equal(takePull(state)[1], null)
  const [resumed] = takePull(coalesceHint(state, { type: 'reconnected', generation: 1 }))
  const late = coalesceHint(resumed, { type: 'completed', generation: 1, pullId: 1, durable: { epoch: 'epoch-a', revision: '84' } })
  assert.equal(late, resumed)
})
