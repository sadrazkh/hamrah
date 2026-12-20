import { useEffect, useMemo, useState } from 'react'
import type { Access, CloudData } from '../sync/cloud'
import { claim, due, eligible, reminders, reminderWindow } from '../planning/reminders'

type Props = {
  access: Access; cloud: CloudData; expires?: number
  t: (fa: string, en: string) => string
}

const visible = () => document.visibilityState === 'visible' &&
  document.documentElement.dataset.hamrahOpen === 'yes'

export function DueReminders({access, cloud, expires, t}: Props) {
  const list = useMemo(() => reminders(access,cloud), [access,cloud])
  const [shown, show] = useState<string[]>([])
  const [hidden, hide] = useState(!visible())
  useEffect(() => {
    let disposed = false
    let timer: number | undefined
    let generation = 0
    const check = () => {
      window.clearTimeout(timer)
      const run = ++generation
      const now = Date.now()
      const active = () => !disposed && generation === run && visible() && eligible(access,cloud,Date.now(),expires)
      hide(!active())
      if (!active()) return
      let next = now + 60_000
      if (expires !== undefined) next = Math.min(next, expires)
      if (access.actor.expiresAt) next = Math.min(next, Date.parse(access.actor.expiresAt))
      const current = list.filter(item => due(item,now))
      show(previous => previous.filter(key => current.some(item => item.key === key)))
      for (const item of list) {
        if (item.at > now) next = Math.min(next,item.at)
        else if (due(item,now)) {
          next = Math.min(next,item.at + reminderWindow)
          void claim(item,active).then(won => {
            if (won && active()) show(keys => [...keys,item.key])
          })
        }
      }
      timer = window.setTimeout(check,Math.max(1,next - Date.now()))
    }
    // Let the parent screen gate finish its mount before checking visibility.
    timer = window.setTimeout(check,0)
    document.addEventListener('visibilitychange',check)
    window.addEventListener('pageshow',check)
    window.addEventListener('gate-changed',check)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange',check)
      window.removeEventListener('pageshow',check)
      window.removeEventListener('gate-changed',check)
    }
  },[access,cloud,expires,list])

  const now = Date.now()
  if (hidden || !visible() || !eligible(access,cloud,now,expires)) return null
  const notices = list.filter(item => shown.includes(item.key) && due(item,now))
  if (!notices.length) return null
  return <section className="cloud-target" data-testid="cloud-due-reminders" aria-live="polite">
    <strong>{t('یادآوری کارها','Task reminders')}</strong>
    <div className="cloud-list">
      {notices.map(item => <div key={item.key}>
        <div><span dir="auto">{item.title}</span><br/><bdi>{item.time} · {item.zone}</bdi></div>
        <button type="button" className="subtle" data-testid="cloud-reminder-dismiss"
          onClick={() => show(keys => keys.filter(key => key !== item.key))}>
          {t('بستن','Dismiss')}
        </button>
      </div>)}
    </div>
  </section>
}
