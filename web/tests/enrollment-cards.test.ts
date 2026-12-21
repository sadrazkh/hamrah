import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { EnrollmentCard } from '../src/ui/preview/enrollment-cards'

const traceUrl = new URL('../../tests/fixtures/cloud/telegram-enrollment.json', import.meta.url)
const traces: { case: string; display: string; username: string; steps: (string | null)[][] }[] =
  JSON.parse(readFileSync(traceUrl, 'utf8'))

test('gives both locales the same neutral choices for offered, separate, occupied and sole-method traces', () => {
  const cases = [
    { trace: 'new-and-returning', outcome: 'offered', title: ['Start with Telegram', 'شروع با تلگرام'],
      actions: ['start-separate', 'pair-existing'] },
    { trace: 'discover-after-onboarding', outcome: 'separate', title: ['Keep your accounts separate', 'حساب‌ها را جدا نگه دارید'],
      actions: ['keep-separate', 'open-sign-in'] },
    { trace: 'discover-after-onboarding', outcome: 'occupied', title: ['Pairing could not be completed', 'پیوند کامل نشد'],
      actions: [] },
    { trace: 'new-and-returning', outcome: 'recovery-required', title: ['Add another sign-in method', 'روش ورود دیگری اضافه کنید'],
      actions: ['open-recovery'] },
  ] as const
  for (const { trace, outcome, title, actions } of cases) {
    const source = traces.find(row => row.case === trace)
    assert.ok(source)
    assert.ok(source.steps.some(([, result]) => result === outcome))
    for (const [locale, direction, expectedTitle] of [
      ['en', 'ltr', title[0]], ['fa-IR', 'rtl', title[1]],
    ] as const) {
      const strict = { state: outcome, locale, onAction: () => assert.fail('Unexpected render action') } as const
      const markup = renderToStaticMarkup(createElement(EnrollmentCard, strict))
      assert.ok(markup.includes(`lang="${locale}" dir="${direction}"`))
      assert.ok(markup.includes(`<h2>${expectedTitle}</h2>`))
      assert.deepEqual([...markup.matchAll(/data-action="([^"]+)"/g)].map(([, action]) => action), actions)
      assert.ok(!markup.includes(source.display))
      assert.ok(!markup.includes(source.username))
    }
  }
})

test('suspended view is generic and offers neither controls nor links', () => {
  const source = traces.find(row => row.case === 'suspended')
  assert.ok(source?.steps.every(([, outcome]) => outcome === 'denied'))
  for (const locale of ['en', 'fa-IR'] as const) {
    const markup = renderToStaticMarkup(createElement(EnrollmentCard, { state: 'suspended', locale }))
    assert.doesNotMatch(markup, /<(?:a|button|form|input)\b/)
    assert.doesNotMatch(markup, /blocked|suspended|Example|same/)
    assert.ok(markup.includes(locale === 'en' ? 'Unavailable' : 'در دسترس نیست'))
  }
})
