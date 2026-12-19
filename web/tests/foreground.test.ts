import test from 'node:test'
import assert from 'node:assert/strict'
import { listenForeground } from '../src/sync/foreground'

test('foreground polling coalesces resume events, pauses offline, hidden or idle and detaches on close', t => {
  let time = 0, pulls = 0
  t.mock.method(Date, 'now', () => time)
  let tick: (() => void) | undefined
  let deferred: (() => void) | undefined
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const host = Object.assign(new EventTarget(), {
    navigator: { onLine: true },
    setInterval(callback: () => void, ms: number) {
      assert.equal(ms, 45_000)
      tick = callback
      return 1
    },
    clearInterval() { tick = undefined },
    setTimeout(callback: () => void) {
      assert.equal(deferred, undefined)
      deferred = callback
      return 2
    },
    clearTimeout() { deferred = undefined },
  })
  const settle = () => { deferred?.(); deferred = undefined }
  const close = listenForeground(() => pulls++, page as unknown as Document, host as unknown as Window)
  time = 45_000
  tick!()
  settle()
  assert.equal(pulls, 1)
  time = 135_000
  tick!()
  settle()
  assert.equal(pulls, 1)
  page.dispatchEvent(new Event('keydown'))
  host.dispatchEvent(new Event('focus'))
  settle()
  assert.equal(pulls, 2)
  page.visibilityState = 'hidden'
  tick!()
  host.dispatchEvent(new Event('online'))
  settle()
  assert.equal(pulls, 2)
  host.navigator.onLine = false
  page.visibilityState = 'visible'
  page.dispatchEvent(new Event('visibilitychange'))
  tick!()
  settle()
  assert.equal(pulls, 2)
  host.navigator.onLine = true
  host.dispatchEvent(new Event('online'))
  host.dispatchEvent(new Event('pageshow'))
  settle()
  assert.equal(pulls, 3)
  page.dispatchEvent(new Event('visibilitychange'))
  close()
  host.dispatchEvent(new Event('focus'))
  assert.equal(tick, undefined)
  assert.equal(deferred, undefined)
})
