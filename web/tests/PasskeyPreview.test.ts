import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PasskeyPreview } from '../src/ui/PasskeyPreview'
import type { PasskeyPreviewProps } from '../src/ui/PasskeyPreview'

const fallback = { username: () => assert.fail('render called username'), local: () => assert.fail('render called local') }
const signIn = { ...fallback, locale: 'en', mode: 'sign-in', capability: true, state: 'ready',
  onPrompt: () => assert.fail('render started a prompt'), onInspect: () => assert.fail('render inspected state'),
} as const

function render(props: PasskeyPreviewProps) {
  return renderToStaticMarkup(createElement(PasskeyPreview, props))
}

function action(markup: string, key: string) {
  return markup.match(new RegExp('<button[^>]*data-action="' + key + '"[^>]*>'))?.[0]
}

test('absent capability and unavailable device keep both fallback choices', () => {
  for (const props of [{ ...signIn, capability: false }, { ...signIn, state: 'unavailable' as const }]) {
    const markup = render(props)
    assert.match(markup, /Sign in with username and password/)
    assert.match(markup, /Use locally/)
    assert.ok(action(markup, 'username'))
    assert.ok(action(markup, 'local'))
    assert.equal(action(markup, 'prompt'), undefined)
  }
  assert.match(render({ ...signIn, state: 'unavailable' }), /unavailable on this device/)
})

test('bilingual cancelled and expired prompts require a fresh voluntary choice', () => {
  const cancelled = render({ ...signIn, state: 'cancelled' })
  assert.match(cancelled, /Passkey prompt cancelled/)
  assert.ok(action(cancelled, 'prompt'))
  const expired = render({ ...signIn, state: 'expired', locale: 'fa' })
  assert.match(expired, /dir="rtl"/)
  assert.match(expired, /مهلت درخواست کلید عبور تمام شد/)
  assert.ok(action(expired, 'username'))
  assert.ok(action(expired, 'local'))
  assert.ok(action(expired, 'prompt'))
})

test('lost completion only offers inspection and pending states cannot start another prompt', () => {
  for (const mode of ['sign-in', 'manage'] as const) {
    const lost = render({ ...signIn, mode, state: 'completion-unknown' })
    assert.equal(action(lost, 'prompt'), undefined)
    assert.ok(action(lost, 'inspect'))
    const pending = render({ ...signIn, mode, state: 'pending' })
    assert.equal(action(pending, 'prompt'), undefined)
    assert.equal(action(pending, 'inspect'), undefined)
  }
})

test('uses the supplied removal eligibility and disables the final method', () => {
  const onRemove = () => assert.fail('render removed a method')
  const final = render({ ...signIn, mode: 'manage', removal: { allowed: false, onRemove } })
  assert.match(final, /Keep a usable sign-in method/)
  assert.match(action(final, 'remove') ?? '', /disabled/)
  const eligible = render({ ...signIn, mode: 'manage', removal: { allowed: true, onRemove } })
  assert.ok(action(eligible, 'remove'))
  assert.doesNotMatch(action(eligible, 'remove') ?? '', /disabled/)
  const inspection = render({ ...signIn, mode: 'manage', state: 'completion-unknown', removal: { allowed: true, onRemove } })
  assert.match(action(inspection, 'remove') ?? '', /disabled/)
})
