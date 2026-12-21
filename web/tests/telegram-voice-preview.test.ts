import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { initialVoicePreview, reduceVoicePreview, TelegramVoicePreview, type VoicePreviewState } from '../src/ui/preview/telegram-voice-preview'

const clipA = { ref: 'synthetic-clip-a', availability: 'ready' } as const
const clipB = { ref: 'synthetic-clip-b', availability: 'ready' } as const
const provider = 'speech.example.invalid'
const heard = 'Synthetic transcript'
function choose(state: VoicePreviewState, clip: NonNullable<VoicePreviewState['clip']> = clipA) {
  return reduceVoicePreview(state, { type: 'choose', clip })
}

test('discloses one private clip, provider and Telegram retention in both locales', () => {
  const state = choose(initialVoicePreview(provider))
  for (const [locale, direction, title, retention] of [
    ['en', 'ltr', 'Private voice clip', 'Telegram may retain the clip.'],
    ['fa-IR', 'rtl', 'ضبط صوتی خصوصی', 'ممکن است تلگرام ضبط را نگه دارد.'],
  ] as const) {
    const markup = renderToStaticMarkup(createElement(TelegramVoicePreview, {
      locale, state, onEvent: () => assert.fail('Unexpected render action'),
    }))
    assert.ok(markup.includes(`lang="${locale}" dir="${direction}"`))
    for (const value of [title, retention, provider]) assert.ok(markup.includes(value), value)
    assert.equal((markup.match(/data-action="consent"/g) ?? []).length, 1)
    assert.doesNotMatch(markup, /synthetic-clip|textarea|data-action="insert"/)
  }
})

test('insertion is explicit, editable and bound to the approved clip', () => {
  let state = choose(initialVoicePreview(provider))
  const transcript = { type: 'transcript', ref: clipA.ref, generation: state.generation, text: heard } as const
  assert.equal(reduceVoicePreview(state, transcript), state)
  state = reduceVoicePreview(state, { type: 'consent', ref: clipA.ref, generation: state.generation })
  state = reduceVoicePreview(state, transcript)
  assert.equal(state.editableText, null)
  for (const [locale, insert] of [['fa-IR', 'درج برای ویرایش'], ['en', 'Insert for editing']] as const) {
    const markup = renderToStaticMarkup(createElement(TelegramVoicePreview, { locale, state }))
    assert.ok(markup.includes(heard))
    assert.ok(markup.includes(insert))
    assert.doesNotMatch(markup, /textarea/)
  }
  state = reduceVoicePreview(state, { type: 'insert', ref: clipA.ref, generation: state.generation })
  assert.equal(state.editableText, heard)
  const editor = renderToStaticMarkup(createElement(TelegramVoicePreview, { locale: 'en', state, onEvent: () => {} }))
  assert.match(editor, /<textarea>Synthetic transcript<\/textarea>/)
  state = reduceVoicePreview(state, { type: 'edit', ref: clipA.ref, generation: state.generation, text: 'Corrected text' })
  assert.equal(state.editableText, 'Corrected text')
})

test('replacement and cancellation invalidate pending transcript and insertion events', () => {
  const first = choose(initialVoicePreview(provider))
  const oldConsent = { type: 'consent', ref: clipA.ref, generation: first.generation } as const
  const started = reduceVoicePreview(first, oldConsent)
  const replaced = choose(started, clipB)
  assert.equal(replaced.phase, 'review')
  const waiting = reduceVoicePreview(replaced, { type: 'consent', ref: clipB.ref, generation: replaced.generation })
  assert.equal(reduceVoicePreview(waiting, { type: 'transcript', ref: clipA.ref, generation: started.generation, text: heard }), waiting)
  assert.equal(reduceVoicePreview(waiting, { type: 'insert', ref: clipA.ref, generation: started.generation }), waiting)
  const newReview = choose(waiting)
  assert.equal(reduceVoicePreview(newReview, oldConsent), newReview)
  const reselected = reduceVoicePreview(newReview, { ...oldConsent, generation: newReview.generation })
  const newPreview = reduceVoicePreview(reselected, {
    type: 'transcript', ref: clipA.ref, generation: reselected.generation, text: heard,
  })
  assert.equal(reduceVoicePreview(newPreview, {
    type: 'insert', ref: clipA.ref, generation: started.generation,
  }), newPreview)
  assert.equal(reduceVoicePreview(reselected, {
    type: 'transcript', ref: clipA.ref, generation: started.generation, text: heard,
  }), reselected)
  const cleared = reduceVoicePreview(waiting, { type: 'cancel', ref: clipB.ref, generation: waiting.generation })
  assert.equal(cleared.clip, null)
  assert.equal(reduceVoicePreview(cleared, { type: 'transcript', ref: clipB.ref, generation: waiting.generation, text: heard }), cleared)
})

test('blocked clips show the reason in both languages and cannot receive consent', () => {
  for (const [availability, english, persian] of [
    ['oversize', 'The clip is too large.', 'حجم ضبط بیش از حد است.'],
    ['unsupported', 'This clip format is unsupported.', 'قالب این ضبط پشتیبانی نمی‌شود.'],
  ] as const) {
    const state = reduceVoicePreview(initialVoicePreview(provider), {
      type: 'choose', clip: { ref: 'synthetic-blocked', availability },
    })
    for (const [locale, reason] of [['en', english], ['fa-IR', persian]] as const) {
      const markup = renderToStaticMarkup(createElement(TelegramVoicePreview, { locale, state }))
      assert.ok(markup.includes(reason))
      assert.doesNotMatch(markup, /data-action="consent"|textarea/)
    }
    assert.equal(reduceVoicePreview(state, { type: 'consent', ref: 'synthetic-blocked', generation: state.generation }), state)
  }
})
