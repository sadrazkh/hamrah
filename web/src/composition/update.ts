/** `waiting`: a complete new version is ready. `replaced`: another tab already switched to it. */
export type Update = 'waiting' | 'replaced'
const hour = 3_600_000

/** Reports a new version and never applies it by itself. Returns how to apply it and how to stop watching. */
export function watchUpdates(report: (update: Update) => void) {
  const worker = import.meta.env.PROD ? navigator.serviceWorker : undefined
  if (!worker) return { apply: () => {}, stop: () => {} }
  let registration: ServiceWorkerRegistration | undefined
  let checked = Date.now(), stopped = false, applying = false
  // The first worker of a new installation takes over a page without one. That is not an update.
  let controlled = !!worker.controller
  const look = () => { if (!stopped && registration?.waiting && worker.controller) report('waiting') }
  const found = () => {
    const next = registration?.installing
    next?.addEventListener('statechange', () => { if (next.state === 'installed') look() })
  }
  const changed = () => {
    if (applying) return location.reload()
    if (controlled) report('replaced')
    controlled = true
  }
  const check = () => {
    if (document.hidden || !navigator.onLine || Date.now() - checked < hour) return
    checked = Date.now()
    void registration?.update().catch(() => { /* offline or an interrupted download, checked again later */ })
  }
  worker.addEventListener('controllerchange', changed)
  document.addEventListener('visibilitychange', check)
  const timer = setInterval(check, hour / 4)
  void worker.ready.then(ready => {
    if (stopped) return
    registration = ready
    ready.addEventListener('updatefound', found)
    found()
    look()
  })
  return {
    apply() {
      const next = registration?.waiting
      // Nothing waits when another tab was faster. The page only needs to load again.
      if (!next) return location.reload()
      applying = true
      next.postMessage('use-new-version')
    },
    stop() {
      stopped = true
      clearInterval(timer)
      worker.removeEventListener('controllerchange', changed)
      document.removeEventListener('visibilitychange', check)
      registration?.removeEventListener('updatefound', found)
    },
  }
}

const kept = 'hamrah-unsent-message'
/** Carries the unsent message over one reload of this tab. Reading it removes it. */
export function carryMessage(text: string) {
  try {
    if (text) sessionStorage.setItem(kept, text)
    return true
  } catch { return !text }
}
export function carriedMessage() {
  try {
    const text = sessionStorage.getItem(kept) ?? ''
    sessionStorage.removeItem(kept)
    return text
  } catch { return '' }
}
