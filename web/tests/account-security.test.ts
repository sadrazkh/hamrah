import assert from 'node:assert/strict'
import test from 'node:test'
import { Api, Problem, type Access } from '../src/sync/cloud'
import {
  changePassword, completeCode, createCode, failure, offerClosed, closeOffer, passwordProblem, recover, recoveryStatus,
} from '../src/sync/security'

class Mock extends Api {
  constructor(private respond: (path: string, body?: unknown) => unknown) { super() }
  override async call<T>(path: string, body?: unknown) { return this.respond(path, body) as T }
}
const access = { workspaceId: 'w', actor: { userId: 'u', sessionId: 's1', deviceId: 'd', workspaceIds: ['w'] } } as Access

test('a refused password never looks like an ended session', () => {
  const on = (status: number, code = 'cloud.error') => failure(new Problem(status, code), true)
  assert.equal(on(422, 'password.incorrect'), 'wrong')
  assert.equal(on(429, 'password.locked'), 'locked')
  assert.equal(on(429, 'access.rate_limited'), 'wait')
  assert.equal(on(429), 'wait')
  assert.equal(on(409, 'recovery.unsupported'), 'email')
  assert.equal(on(400, 'input.invalid'), 'invalid')
  assert.equal(on(404), 'older')
  assert.equal(on(503, 'service.unavailable'), 'unavailable')
  // The caller hands these to the shared handler, which ends the session.
  assert.equal(on(401, 'access.denied'), undefined)
  assert.equal(on(403, 'access.forbidden'), undefined)
})

test('a recovery refusal is a message, not a sign-out', () => {
  assert.equal(failure(new Problem(401, 'access.denied'), false), 'denied')
  assert.equal(failure(new Problem(403, 'access.forbidden'), false), 'unavailable')
  assert.equal(failure(new Problem(429, 'access.rate_limited'), false), 'wait')
})

test('a missing answer is reported as unknown', () => {
  for (const error of [new TypeError('fetch'), new DOMException('late', 'TimeoutError'), new Problem(502, 'cloud.error'), new SyntaxError()])
    assert.equal(failure(error, true), 'unknown')
})

test('new passwords are checked before they are sent', () => {
  const fine = 'Synthetic-Pass-012345'
  assert.equal(passwordProblem(fine, fine, 'Old-Synthetic-Pass-1'), undefined)
  assert.equal(passwordProblem('short', 'short'), 'length')
  assert.equal(passwordProblem('x'.repeat(129), 'x'.repeat(129)), 'length')
  assert.equal(passwordProblem(fine, fine + '!'), 'repeat')
  assert.equal(passwordProblem(fine, fine, fine), 'same')
})

test('codes are complete in any case, spacing or digit style', () => {
  const code = '2345-6789-ABCD-EFGH-JKMN-PQRS-TVWX'
  assert.ok(completeCode(code))
  assert.ok(completeCode(' ' + code.toLowerCase().replaceAll('-', ' ')))
  assert.ok(completeCode('\u200e۲۳۴۵-۶۷۸۹' + code.slice(9)))
  assert.ok(!completeCode(code.slice(1)))
  assert.ok(!completeCode(code + 'X'))
  assert.ok(!completeCode(code + ' '.repeat(100)))
})

test('requests carry only the documented fields', async () => {
  const calls: unknown[] = []
  const api = new Mock((path, body) => {
    calls.push([path, body])
    if (path === 'auth/recovery-code') return body ? { code: 'CODE', createdAt: '2027-01-02T09:00:00Z' } : { supported: true, createdAt: null }
  })
  assert.deepEqual(await recoveryStatus(api), { supported: true, createdAt: null })
  await changePassword(api, 'old', 'new')
  assert.equal((await createCode(api, 'old')).code, 'CODE')
  await recover(api, ' Alpha_01 ', ' code ', 'new')
  assert.deepEqual(calls, [
    ['auth/recovery-code', undefined],
    ['auth/password', { currentPassword: 'old', newPassword: 'new' }],
    ['auth/recovery-code', { password: 'old' }],
    ['auth/recover', { username: 'Alpha_01', code: 'code', newPassword: 'new' }],
  ])
})

test('the offer is answered once for each sign-in', () => {
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
  assert.equal(offerClosed(storage, access), false)
  closeOffer(storage, access)
  assert.equal(offerClosed(storage, access), true)
  assert.equal(offerClosed(storage, { ...access, actor: { ...access.actor, sessionId: 's2' } }), false)
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  closeOffer(broken, access)
  assert.equal(offerClosed(broken, access), false)
})
