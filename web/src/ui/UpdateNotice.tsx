import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { carryMessage, watchUpdates, type Update } from '../composition/update'

type Props = { t: (fa: string, en: string) => string; message: string; busy: boolean }

/** Every open field someone typed into. A saved form is gone or empty, and the message is carried over. */
function useTyped(onInput: () => void) {
  const fields = useRef(new Set<HTMLInputElement | HTMLTextAreaElement>())
  const changed = useEffectEvent(onInput)
  useEffect(() => {
    const typed = ({ target }: Event) => {
      changed()
      if ((target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement && target.type !== 'checkbox') &&
        target.id !== 'message') fields.current.add(target)
    }
    document.addEventListener('input', typed, true)
    return () => document.removeEventListener('input', typed, true)
  }, [])
  return () => {
    for (const field of fields.current) if (!field.isConnected) fields.current.delete(field)
    return [...fields.current].some(field => field.value.trim())
  }
}

export function UpdateNotice({ t, message, busy }: Props) {
  const [update, report] = useState<Update>()
  const [later, postpone] = useState(false)
  const [warned, warn] = useState(false)
  const [waiting, wait] = useState(false)
  const watcher = useRef<ReturnType<typeof watchUpdates>>(undefined)
  // New typing after the warning needs a new one.
  const typed = useTyped(() => warn(false))
  useEffect(() => {
    const current = watchUpdates(next => { report(next); postpone(false); wait(false) })
    watcher.current = current
    return current.stop
  }, [])
  if (!update || later) return null
  return <div role="status" className="notice" data-testid="update-notice">
    <p>{update === 'waiting' ? t('نسخهٔ تازهٔ همراه آماده است.', 'A new version of Hamrah is ready.')
      : t('همراه در برگهٔ دیگری به‌روز شد. این برگه را هم تازه کن.', 'Hamrah was updated in another tab. Reload this tab too.')}
      {' '}{t('داده‌های ذخیره‌شده و متن کادر دستیار سر جایشان می‌مانند.', 'Saved data and the text in the assistant box stay.')}</p>
    {warned && <p role="alert">{t('در یک بخش باز چیزی نوشته‌ای که هنوز ذخیره نشده. اول آن را ذخیره کن، وگرنه با تازه شدن صفحه از بین می‌رود.',
      'Something you typed in an open section is not saved yet. Save it first, or it is lost when the page reloads.')}</p>}
    <button type="button" className="primary" data-testid="update-apply" disabled={busy || waiting} onClick={() => {
      if (!warned && (typed() || !carryMessage(message))) return warn(true)
      carryMessage(message)
      wait(true)
      // The button returns when the browser did not switch.
      setTimeout(() => wait(false), 8000)
      watcher.current?.apply()
    }}>{warned ? t('با این حال تازه کن', 'Reload anyway') : update === 'waiting' ? t('به‌روزرسانی', 'Update now') : t('تازه کردن', 'Reload')}</button>
    <button type="button" className="subtle" data-testid="update-later" onClick={() => { warn(false); postpone(true) }}>
      {t('بعداً', 'Later')}</button>
  </div>
}
