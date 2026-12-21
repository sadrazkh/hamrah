import { useEffect, useState } from 'react'
import { deliverDueAlert, dueAlertTag, dueAt, dueSettings, enablePeriodicDue, saveDueSettings,
  type DueSettings, type DueSlot } from '../finance/due-alerts'

type Props = {
  scope: string; slots: DueSlot[]; t: (fa: string, en: string) => string
  expires?: number; canEdit?: boolean
}
const visible = () => document.visibilityState === 'visible' &&
  document.documentElement.dataset.hamrahOpen === 'yes'

export function DueAlerts({scope, slots, t, expires, canEdit = true}: Props) {
  const [settings, setSettings] = useState<DueSettings>()
  const [active, setActive] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let timer: number | undefined
    let generation = 0
    async function check() {
      window.clearTimeout(timer)
      const current = ++generation
      const open = () => current === generation && visible() && (expires === undefined || expires > Date.now())
      setActive(open())
      if (!open()) return
      const at = Date.now()
      setNow(at)
      let next = Math.min(at + 60_000, expires ?? Infinity)
      const latest = await dueSettings(scope).catch(() => undefined)
      if (!open()) return
      setSettings(latest)
      for (const slot of slots) {
        const trigger = latest?.time ? dueAt(slot.day, latest.time) : NaN
        if (trigger > at) next = Math.min(next, trigger)
      }
      timer = window.setTimeout(check, Math.max(1, next - Date.now()))
      if (latest?.notifications && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const registration = await navigator.serviceWorker?.getRegistration()
        if (registration?.active) await deliverDueAlert(registration, scope,
          async () => open() ? slots : undefined,
          () => open() && Notification.permission === 'granted').catch(() => {})
      }
    }
    timer = window.setTimeout(check, 0)
    const listeners = ['pageshow', 'gate-changed', 'hamrah-due-settings']
    listeners.forEach(event => window.addEventListener(event, check))
    document.addEventListener('visibilitychange', check)
    return () => {
      ++generation
      window.clearTimeout(timer)
      listeners.forEach(event => window.removeEventListener(event, check))
      document.removeEventListener('visibilitychange', check)
    }
  }, [scope, slots, expires])

  async function save(next: DueSettings) {
    setBusy(true)
    setMessage('')
    try {
      await saveDueSettings(scope, next)
      setSettings(next)
      window.dispatchEvent(new Event('hamrah-due-settings'))
      const registration = await navigator.serviceWorker?.getRegistration()
      if (!next.notifications)
        for (const notification of await registration?.getNotifications({tag: dueAlertTag}) ?? [])
          notification.close()
      return registration
    } catch {
      setMessage(t('تنظیم ذخیره نشد.', 'Could not save setting.'))
    } finally { setBusy(false) }
  }

  const fa = t('fa', 'en') === 'fa'
  async function enable() {
    if (!settings?.time || typeof Notification === 'undefined') {
      setMessage(t('این مرورگر اعلان را پشتیبانی نمی‌کند.', 'This browser does not support notifications.'))
      return
    }
    setBusy(true)
    try {
      if (await Notification.requestPermission() !== 'granted') {
        setMessage(t('مجوز اعلان داده نشد. سررسیدها در همراه در دسترس‌اند.',
          'Notifications were not allowed. Due payments are available in Hamrah.'))
        return
      }
      const registration = await save({...settings, notifications: true, fa})
      if (!await enablePeriodicDue(registration)) setMessage(t('اعلان در صفحهٔ بسته در دسترس نیست. پس از بازگشت سررسیدها را ببینید.',
        'Closed-page delivery is unavailable. Review due payments when you return.'))
    } catch {
      setMessage(t('اعلان در دسترس نیست.', 'Notifications are unavailable.'))
    } finally { setBusy(false) }
  }

  if (!active || !visible() || (expires !== undefined && expires <= Date.now())) return null
  const missed = settings?.time ? slots.some(slot => dueAt(slot.day, settings.time) <= now) : false
  return <section className="fields" aria-label={t('اعلان سررسید','Payment reminders')}>
    {missed && <p role="status">{t('سررسید باز برای بررسی دارید.','Open payments are due for review.')}</p>}
    {canEdit && <>
      <label>{t('زمان یادآوری همهٔ سررسیدها به وقت تهران','Reminder time for all due payments in Tehran')}
        <input type="time" value={settings?.time ?? ''} disabled={busy}
          onChange={event => {
            const time = event.target.value
            void save({time, fa, notifications: !!time && !!settings?.notifications})
          }}/>
      </label>
      <button type="button" className="subtle" disabled={busy || !settings?.time}
        onClick={() => settings?.notifications ? void save({...settings, notifications: false, fa}) : void enable()}>
        {settings?.notifications ? t('غیرفعال کردن اعلان سررسید','Turn off payment notifications')
          : t('فعال کردن اعلان سررسید','Enable payment notifications')}
      </button>
      <small>{t('اعلان فقط یادآوریِ بررسی است. اعلان در صفحهٔ بسته به پشتیبانی مرورگر بستگی دارد. قفل برنامه اعلان سیستمی را متوقف می‌کند.',
        'Notifications only prompt review. Closed-page delivery depends on the browser. App lock pauses system notifications.')}</small>
      {message && <small role="status">{message}</small>}
    </>}
  </section>
}
