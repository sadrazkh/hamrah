const delimiter = '\u001e'
const revisionPattern = /^(0|[1-9][0-9]{0,18})$/

type Hint = { workspaceId: string; epoch: string; latestRevision: string }
export type HintSignal = { type: 'connected' } | { type: 'hint'; hint: Hint }

export function subscribeHints(workspaceId: string, receive: (signal: HintSignal) => void, host: Window = window) {
  if (host.location.protocol !== 'https:' || typeof WebSocket === 'undefined') return () => {}
  const url = new URL('/hubs/v1/changes', host.location.origin)
  url.protocol = 'wss:'
  url.searchParams.set('workspaceId', workspaceId)
  let socket: WebSocket | undefined
  let retry: number | undefined
  let handshakeTimeout: number | undefined
  let heartbeat: number | undefined
  let lastFrame = 0
  const Socket = globalThis.WebSocket
  let delay = 1000
  let disposed = false

  function idle() {
    host.clearTimeout(retry)
    host.clearTimeout(handshakeTimeout)
    host.clearInterval(heartbeat)
    const previous = socket
    socket = undefined
    previous?.close()
  }

  function connect() {
    if (disposed || socket || !host.navigator.onLine || host.document.visibilityState !== 'visible') return
    let client: WebSocket
    try {
      client = new Socket(url)
    } catch {
      return
    }
    socket = client
    let acknowledged = false
    handshakeTimeout = host.setTimeout(() => client.close(), 10000)
    client.onopen = () => {
      if (socket === client) client.send(JSON.stringify({ protocol: 'json', version: 1 }) + delimiter)
    }
    client.onmessage = event => {
      if (socket !== client || typeof event.data !== 'string' || event.data.length > 65536) return
      for (const frame of event.data.split(delimiter)) {
        if (!frame) continue
        let message
        try { message = JSON.parse(frame) } catch { client.close(); return }
        if (!message || typeof message !== 'object') { client.close(); return }
        lastFrame = Date.now()
        if (!acknowledged) {
          if (Object.keys(message).length !== 0) { client.close(); return }
          acknowledged = true
          delay = 1000
          host.clearTimeout(handshakeTimeout)
          heartbeat = host.setInterval(() => {
            if (Date.now() - lastFrame > 45000) client.close()
            else if (client.readyState === Socket.OPEN) client.send('{"type":6}' + delimiter)
          }, 15000)
          receive({ type: 'connected' })
          continue
        }
        if (message.type === 7) { client.close(); return }
        const hint = message.arguments?.[0]
        if (message.type === 1 && message.target === 'WorkspaceChanged' && hint?.workspaceId === workspaceId &&
            typeof hint.epoch === 'string' && typeof hint.latestRevision === 'string' &&
            revisionPattern.test(hint.latestRevision) && BigInt(hint.latestRevision) <= 9223372036854775807n)
          receive({ type: 'hint', hint })
      }
    }
    client.onclose = () => {
      if (socket !== client) return
      idle()
      retry = host.setTimeout(connect, delay)
      delay = Math.min(delay * 2, 30000)
    }
  }

  const lifetime = new AbortController()
  const options = { signal: lifetime.signal }
  host.addEventListener('offline', idle, options)
  host.addEventListener('online', connect, options)
  host.document.addEventListener('visibilitychange', () => {
    if (host.document.visibilityState === 'visible') connect()
    else idle()
  }, options)
  connect()
  return () => { disposed = true; lifetime.abort(); idle() }
}
