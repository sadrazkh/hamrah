import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TodaySummaryPreview, type TodaySummarySnapshot } from '../src/ui/preview/today-summary-preview'

const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/today_summary.json', import.meta.url), 'utf8')) as {
  steps: { action: string; ref?: string; expect: TodaySummarySnapshot | null }[]
}
const draftStep = fixture.steps.find(step => step.ref === 'draft' && step.action === 'read')?.expect
assert.ok(draftStep)
const complete = draftStep
const firstPageStep = fixture.steps.find(step => step.ref === 'page1')?.expect
assert.ok(firstPageStep)
const partial = firstPageStep

function render(summary: TodaySummarySnapshot | null, locale: 'en' | 'fa' = 'en', visible = true) {
  return renderToStaticMarkup(createElement(TodaySummaryPreview, { summary, locale, visible, unit: 'toman' }))
}

test('presents the projected English day, obligations, tasks, drafts and net expenses independently', () => {
  const markup = render(complete)
  assert.match(markup, /lang="en" dir="ltr"/)
  assert.match(markup, /<time[^>]+dateTime="2026-03-21"[^>]*>2026-03-21<\/time>/)
  for (const [label, value] of [
    ['Due tasks', '2'], ['Overdue tasks', '1'], ['Open payment slots', '1'],
    ['Ready drafts', '1'], ['Incomplete drafts', '1'], ['Outstanding amount', '130,001 rials'],
    ['Net expenses today', '0 tomans'], ['Net expenses for the period', '9,007,199,254,740,993 rials'],
  ]) {
    assert.ok(markup.includes(`<dt>${label}</dt><dd>${value}</dd>`), label)
  }
  assert.doesNotMatch(markup, /<button|<input|SYNTHETIC-JOURNAL-EXCLUDED|SettleDue/)
})

test('presents Persian RTL and formats exact large rial and divisible toman amounts', () => {
  const markup = render({ ...complete, outstandingIrr: '130000' }, 'fa')
  assert.match(markup, /lang="fa" dir="rtl"/)
  assert.match(markup, /<dt>کارهای سررسید امروز<\/dt><dd>۲<\/dd>/)
  assert.match(markup, /<dt>مبلغ سررسیدهای باز<\/dt><dd>۱۳٬۰۰۰ تومان<\/dd>/)
  assert.match(markup, /<dt>خالص هزینه‌های دوره<\/dt><dd>۹٬۰۰۷٬۱۹۹٬۲۵۴٬۷۴۰٬۹۹۳ ریال<\/dd>/)
})

test('distinguishes missing and zero amounts and displays both supplied status flags', () => {
  const markup = render({ ...partial, offline: true })
  assert.match(markup, /Partial summary/)
  assert.match(markup, /Offline summary/)
  assert.match(markup, /<dt>Net expenses today<\/dt><dd>0 tomans<\/dd>/)
  assert.match(markup, /<dt>Net expenses for the period<\/dt><dd>Unavailable<\/dd>/)
  assert.doesNotMatch(render(complete), /Partial summary|Offline summary/)
})

test('renders nothing for a hidden or absent summary', () => {
  assert.equal(render(complete, 'en', false), '')
  assert.equal(render(null, 'fa'), '')
})
