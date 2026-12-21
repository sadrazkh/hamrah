import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { VoicePackPreview, reduceVoicePack } from '../src/ui/preview/voice-pack-preview'
import type { VoicePackState } from '../src/ui/preview/voice-pack-preview'

const base: VoicePackState = {
  status: 'available', locale: 'fa', draft: 'یادداشت آزمایشی', airplaneMode: false,
  packMiB: 24, availableMiB: 32,
}

function render(state: VoicePackState) {
  return renderToStaticMarkup(createElement(VoicePackPreview, {
    state, onEvent: () => assert.fail('Unexpected callback while rendering'),
  }))
}
function button(markup: string, key: string) {
  return markup.match(new RegExp('<button[^>]*data-action="' + key + '"[^>]*>'))?.[0]
}

test('shows unavailable Persian recognition with no download action', () => {
  const view = render({ ...base, status: 'unavailable' })
  assert.match(view, /lang="fa" dir="rtl"/)
  assert.match(view, /role="status"/)
  assert.match(view, /تشخیص گفتار فارسی در دسترس نیست/)
  assert.equal(button(view, 'start'), undefined)
})

test('reports insufficient mock storage and rejects start', () => {
  const state = { ...base, locale: 'en', availableMiB: 23 } as const
  assert.match(render(state), /Insufficient storage/)
  assert.match(render(state), /24 MiB/)
  assert.match(button(render(state), 'start') ?? '', /disabled/)
  assert.equal(reduceVoicePack(state, { type: 'start' }), state)
})

test('an interrupted preview can retry explicitly and a cancel preserves the typed draft', () => {
  const started = reduceVoicePack(base, { type: 'start' })
  assert.equal(started.status, 'downloading')
  assert.ok(button(render(started), 'cancel'))
  assert.match(button(render(started), 'cancel') ?? '', /aria-label/)
  const interrupted = reduceVoicePack(started, { type: 'interrupted' })
  assert.equal(interrupted.status, 'interrupted')
  assert.ok(button(render(interrupted), 'start'))
  const restarted = reduceVoicePack(interrupted, { type: 'start' })
  const cancelled = reduceVoicePack(restarted, { type: 'cancel' })
  assert.equal(cancelled.status, 'cancelled')
  assert.equal(cancelled.draft, base.draft)
  assert.equal(reduceVoicePack(cancelled, { type: 'completed' }), cancelled)
})

test('airplane mode interrupts the preview and leaves text and offline-ready state intact', () => {
  const airplane = { type: 'airplane-mode', enabled: true } as const
  const started = reduceVoicePack(base, { type: 'start' })
  const interrupted = reduceVoicePack(started, airplane)
  assert.equal(interrupted.status, 'interrupted')
  assert.equal(interrupted.draft, base.draft)
  assert.match(button(render(interrupted), 'start') ?? '', /disabled/)
  const ready = reduceVoicePack(reduceVoicePack(started, { type: 'completed' }), airplane)
  assert.equal(ready.status, 'ready')
  assert.match(render(ready), /آمادهٔ استفادهٔ آفلاین/)
  assert.equal(ready.draft, base.draft)
  assert.equal(button(render(ready), 'start'), undefined)
  assert.doesNotMatch(render(ready), /hosted|provider/i)
})
