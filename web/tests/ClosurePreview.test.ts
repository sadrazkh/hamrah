import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ClosurePreview, closurePreview, canRequestClosure, canCancelClosure } from '../src/ui/ClosurePreview'
import type { ClosureState } from '../src/ui/ClosurePreview'

const active: ClosureState = {
  status: 'active', creationEnabled: true, proofSaved: false, proofMatch: false, confirmed: false,
}
const ready: ClosureState = { ...active, proofSaved: true, proofMatch: true, confirmed: true }
const suspended: ClosureState = { status: 'suspended', cancellationOpen: true }

function render(state: ClosureState, locale: 'en' | 'fa' = 'en') {
  return renderToStaticMarkup(createElement(ClosurePreview, {
    state, locale, onEvent: () => assert.fail('render invoked a callback'),
  }))
}
function button(markup: string, key: string) {
  return markup.match(new RegExp('<button[^>]*data-action="' + key + '"[^>]*>'))?.[0]
}

test('creation requires both synthetic proof checks and explicit confirmation', () => {
  for (const blocked of [
    active, { ...ready, proofSaved: false }, { ...ready, proofMatch: false },
    { ...ready, confirmed: false }, { ...ready, creationEnabled: false },
  ] satisfies ClosureState[]) {
    assert.equal(canRequestClosure(blocked), false)
    assert.equal(closurePreview(blocked, { type: 'request' }), blocked)
    assert.match(button(render(blocked), 'closure') ?? '', /disabled/)
  }
  assert.equal(canRequestClosure(ready), true)
  assert.doesNotMatch(button(render(ready), 'closure') ?? '', /disabled/)
  assert.equal(closurePreview(ready, { type: 'request' }).status, 'request-pending')
})

test('proof edits require fresh confirmation after both checks', () => {
  const confirm = { type: 'proof', field: 'confirmed', value: true } as const
  assert.deepEqual(closurePreview(active, confirm), active)
  for (const field of ['proofSaved', 'proofMatch'] as const) {
    const changed = closurePreview(ready, { type: 'proof', field, value: false })
    const restored = closurePreview(changed, { type: 'proof', field, value: true })
    assert.equal(canRequestClosure(restored), false)
    assert.equal(canRequestClosure(closurePreview(restored, confirm)), true)
  }
})

test('in-flight requests and lost results never provide automatic replay', () => {
  const started = closurePreview(ready, { type: 'request' })
  assert.equal(closurePreview(started, { type: 'request' }), started)
  assert.equal(closurePreview(started, { type: 'cancel-completed' }), started)
  assert.equal(button(render(started), 'closure'), undefined)
  const lost = closurePreview(started, { type: 'response-lost' })
  assert.equal(lost.status, 'response-unknown')
  for (const event of [{ type: 'request' }, { type: 'cancel' }] as const) {
    assert.equal(closurePreview(lost, event), lost)
  }
  const screen = render(lost)
  assert.ok(button(screen, 'inspect'))
  assert.equal(button(screen, 'closure'), undefined)
  assert.equal(button(screen, 'cancel'), undefined)
})

test('a simulated 202 stops connected actions and allows cancellation with creation disabled', () => {
  const pending = closurePreview(ready, { type: 'request' })
  const after202 = closurePreview(pending, { type: 'request-accepted' })
  assert.deepEqual(after202, suspended)
  assert.equal(canRequestClosure(after202), false)
  assert.equal(canCancelClosure(after202), true)
  assert.match(render(after202), /Connected actions stopped/)
  assert.equal(button(render(after202), 'closure'), undefined)
  assert.ok(button(render(after202), 'cancel'))
  assert.equal(canCancelClosure({ ...suspended, cancellationOpen: false }), false)
})

test('a simulated 204 requires fresh sign-in and does not restore connected actions', () => {
  const pending = closurePreview(suspended, { type: 'cancel' })
  assert.equal(pending.status, 'cancel-pending')
  assert.equal(closurePreview(pending, { type: 'cancel' }), pending)
  const after204 = closurePreview(pending, { type: 'cancel-completed' })
  assert.equal(after204.status, 'fresh-login')
  assert.ok(button(render(after204), 'sign-in'))
  assert.equal(canRequestClosure(after204), false)
  assert.equal(button(render(after204), 'cancel'), undefined)
})

test('distinguishes guest deletion and the 30-day deadline in both languages', () => {
  assert.match(render(ready), /Deleting guest data only affects this device/)
  assert.match(render(suspended), /within 30 days/)
  const persian = render(suspended, 'fa')
  assert.match(persian, /dir="rtl"/)
  assert.match(persian, /۳۰ روز/)
  assert.match(persian, /حذف داده‌های مهمان فقط بر همین دستگاه اثر دارد/)
})
