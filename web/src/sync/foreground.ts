// Only the mounted account dialog subscribes. Timers must not renew an idle session indefinitely.
export function listenForeground(pull: () => void, page: Document = document, host: Window = window, onSchedule?: (schedule: () => void) => void) {
  let lastActivity = Date.now()
  let pending: number | undefined
  const ready = () => page.visibilityState === 'visible' && host.navigator.onLine
  const active = () => Date.now() - lastActivity < 120_000
  const schedule = () => {
    if (!ready() || !active() || pending !== undefined) return
    pending = host.setTimeout(() => {
      pending = undefined
      if (ready() && active()) pull()
    }, 250)
  }
  const interact = () => {
    const idle = !active()
    lastActivity = Date.now()
    if (idle) schedule()
  }
  const resume = () => {
    if (!ready()) return
    lastActivity = Date.now()
    schedule()
  }
  const listener = new AbortController()
  const options = { signal: listener.signal }
  for (const event of ['keydown', 'pointerdown', 'wheel']) page.addEventListener(event, interact, options)
  page.addEventListener('visibilitychange', resume, options)
  for (const event of ['focus', 'pageshow', 'online']) host.addEventListener(event, resume, options)
  onSchedule?.(schedule)
  const timer = host.setInterval(schedule, 45_000)
  return () => {
    listener.abort()
    host.clearInterval(timer)
    if (pending !== undefined) host.clearTimeout(pending)
  }
}
