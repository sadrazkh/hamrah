import assert from 'node:assert/strict'
import test from 'node:test'
import { subscribeHints, type HintSignal } from '../src/sync/hintSubscription'

test('subscription handshakes, accepts workspace hints and ignores callbacks after disposal', () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const host = Object.assign(new EventTarget(), {
    location: { protocol: 'https:', origin: 'https://hamrah.example' },
    navigator: { onLine: true }, document: page,
    setTimeout, clearTimeout, setInterval, clearInterval,
  }) as unknown as Window
  class Socket {
    static last: Socket
    static OPEN = 1
    readyState = 1
    sent: string[] = []
    closed = false
    onopen?: () => void
    onmessage?: (event: {data: string}) => void
    constructor(readonly url: URL) { Socket.last = this }
    send(frame: string) { this.sent.push(frame) }
    close() { this.closed = true }
  }
  const original = globalThis.WebSocket
  const received: HintSignal[] = []
  globalThis.WebSocket = Socket as unknown as typeof WebSocket
  let dispose = () => {}
  try {
    dispose = subscribeHints('space', message => received.push(message), host)
    const socket = Socket.last
    assert.equal(String(socket.url), 'wss://hamrah.example/hubs/v1/changes?workspaceId=space')
    socket.onopen?.()
    assert.deepEqual(socket.sent, ['{"protocol":"json","version":1}\u001e'])
    const hint = { workspaceId: 'space', epoch: 'epoch', latestRevision: '84' }
    const emit = (workspaceId: string) => socket.onmessage?.({
      data: JSON.stringify({type:1,target:'WorkspaceChanged',arguments:[{...hint,workspaceId}]}) + '\u001e',
    })
    socket.onmessage?.({data:'{}\u001e'})
    emit('other')
    emit('space')
    assert.deepEqual(received, [{type:'connected'},{type:'hint',hint}])
    dispose()
    emit('space')
    socket.onopen?.()
    assert.equal(socket.sent.length, 1)
    assert.equal(received.length, 2)
    assert.equal(socket.closed, true)
  } finally {
    dispose()
    globalThis.WebSocket = original
  }
})
