import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MiniShell, reduceMiniShell, initialMiniShell, type MiniShellState } from '../src/ui/preview/mini-shell'

const data = {
  today: [{ id: 'item-today', title: 'Test today item' }],
  calendar: [{ id: 'item-calendar', title: 'Test calendar item' }],
  account: [{ id: 'item-account', title: 'Test account item' }],
  report: [{ id: 'item-report', title: 'Test report item' }],
}

test('renders four views with the correct language and direction', () => {
  for (const [locale, direction] of [['fa-IR', 'rtl'], ['en', 'ltr']] as const) {
    for (const section of ['today', 'calendar', 'account', 'report'] as const) {
      const state = reduceMiniShell(initialMiniShell('synthetic-a'), { type: 'open', section })
      const markup = renderToStaticMarkup(createElement(MiniShell, { locale, state, data, dataSubject: 'synthetic-a' }))
      assert.match(markup, new RegExp(`lang="${locale}" dir="${direction}"`))
      assert.ok(markup.includes(data[section][0].title))
      for (const other of Object.keys(data) as (keyof typeof data)[]) {
        if (other !== section) assert.ok(!markup.includes(data[other][0].title))
      }
    }
  }
})

test('renders empty, unavailable and expired states with localized copy', () => {
  const cases: {state: MiniShellState; en: string; fa: string}[] = [
    { state: initialMiniShell('synthetic-a'), en: 'No items to show.', fa: 'موردی برای نمایش نیست.' },
    { state: initialMiniShell(null), en: 'Preview unavailable.', fa: 'پیش‌نمایش در دسترس نیست.' },
    {
      state: reduceMiniShell(initialMiniShell('synthetic-a'), { type: 'expire' }),
      en: 'Preview expired.', fa: 'پیش‌نمایش منقضی شده است.',
    },
  ]
  for (const {state, en, fa} of cases) {
    for (const [locale, expected] of [['en', en], ['fa-IR', fa]] as const) {
      const markup = renderToStaticMarkup(createElement(MiniShell, { locale, state, data: {}, dataSubject: 'synthetic-a' }))
      assert.ok(markup.includes(expected))
    }
  }
})

test('handles back, close, narrow resize and resume through fake host events', () => {
  let state = initialMiniShell('synthetic-a')
  state = reduceMiniShell(state, { type: 'open', section: 'calendar' })
  state = reduceMiniShell(state, { type: 'select', id: 'item-calendar' })
  state = reduceMiniShell(state, { type: 'resize', width: 320 })
  assert.equal(state.compact, true)
  assert.equal(state.selection.calendar, 'item-calendar')
  state = reduceMiniShell(state, { type: 'back' })
  assert.equal(state.section, 'today')
  state = reduceMiniShell(state, { type: 'close' })
  assert.equal(state.visible, false)
  assert.equal(renderToStaticMarkup(createElement(MiniShell, { locale: 'en', state, data })), '')
  state = reduceMiniShell(state, { type: 'resume', subject: 'synthetic-a' })
  assert.equal(state.visible, true)
  assert.equal(state.selection.calendar, 'item-calendar')
})

test('expiry and a different fake subject clear every selection', () => {
  let state = initialMiniShell('synthetic-a')
  for (const section of ['today', 'calendar', 'account', 'report'] as const) {
    state = reduceMiniShell(state, { type: 'open', section })
    state = reduceMiniShell(state, { type: 'select', id: data[section][0].id })
  }
  assert.equal(Object.keys(state.selection).length, 4)
  const expired = reduceMiniShell(state, { type: 'expire' })
  assert.deepEqual(expired.selection, {})
  const changed = reduceMiniShell(state, { type: 'resume', subject: 'synthetic-b' })
  assert.deepEqual(changed.selection, {})
  assert.equal(changed.section, 'today')
  const markup = renderToStaticMarkup(createElement(MiniShell, { locale: 'en', state: changed, data, dataSubject: 'synthetic-a' }))
  assert.ok(!markup.includes(data.today[0].title))
})
