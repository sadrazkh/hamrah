import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { GrantPreview } from '../src/ui/GrantPreview'
import type { GrantOutcome } from '../src/ui/GrantPreview'

const paid: GrantOutcome = { owner: 'demo-a', status: 'paid' }
const view = (outcome: GrantOutcome | null, owner = 'demo-a', online = true, locale: 'en' | 'fa-IR' = 'en') =>
  renderToStaticMarkup(createElement(GrantPreview, { outcome, owner, online, locale }))

test('shows only a current online paid result and preserves the three choices', () => {
  const html = view(paid)
  assert.match(html, /Paid plan/)
  for (const action of ['Continue as guest', 'Existing records', 'Export records']) assert.ok(html.includes(action))
  assert.ok(!html.includes('demo-a'))
})

test('drops paid display on account switch or lost connectivity', () => {
  for (const html of [view(paid, 'demo-b'), view(paid, 'demo-a', false)]) {
    assert.match(html, /Plan status unavailable/)
    assert.doesNotMatch(html, /Paid plan|Retry|<form/)
  }
})

test('shows expired and revoked outcomes and Persian labels', () => {
  assert.match(view({ ...paid, status: 'expired' }), /Plan expired/)
  assert.match(view({ ...paid, status: 'revoked' }), /Access revoked/)
  const html = view(paid, 'demo-a', true, 'fa-IR')
  assert.match(html, /dir="rtl"/)
  assert.match(html, /طرح پولی/)
  assert.match(html, /خروجی داده‌ها/)
  assert.match(view(null), /Plan status unavailable/)
})
