import { useEffect, useState } from 'react'
import { askToKeep, persistence, type Persistence } from '../storage/persistence'

/** Says honestly whether the browser may clear the guest data. `check` rises when that may have changed. */
export function StorageStatus({ t, check }: { t: (fa: string, en: string) => string; check: unknown }) {
  const [state, show] = useState<Persistence>()
  const [refused, refuse] = useState(false)
  useEffect(() => {
    let left = false
    void persistence().then(next => { if (!left) show(next) })
    return () => { left = true }
  }, [check])
  if (!state) return null
  return <div data-testid="storage-status" data-state={state}>
    <small role={refused ? 'status' : undefined}>
      {state === 'kept' ? t('مرورگر پذیرفته که داده‌های همراه را خودبه‌خود پاک نکند.', 'The browser agreed not to clear Hamrah’s data on its own.')
        : state === 'unknown' ? t('این مرورگر نمی‌گوید داده‌ها را نگه می‌دارد یا نه.', 'This browser does not say whether it keeps the data.')
          : refused ? t('مرورگر نپذیرفت. اگر برنامه را نصب کنید یا بیشتر استفاده کنید، شاید بعداً بپذیرد.',
            'The browser did not agree. It may later, if you install the app or use it more.')
            : t('مرورگر ممکن است هنگام کمبود فضا یا پس از مدتی استفاده نکردن، داده‌های همراه را پاک کند.',
              'The browser may clear Hamrah’s data when space runs low or after a long time without use.')}
      {' '}{t('پاک کردن داده‌های سایت یا گم شدن دستگاه در هر حال داده‌ها را از بین می‌برد. فایل پشتیبان نگه دارید.',
        'Clearing the site data or losing the device removes it in any case. Keep a backup file.')}</small>
    {state === 'clearable' && <button type="button" className="subtle full" data-testid="storage-ask"
      onClick={() => void askToKeep().then(next => { show(next); refuse(next !== 'kept') })}>
      {t('درخواست نگهداری داده‌ها از مرورگر', 'Ask the browser to keep the data')}</button>}
  </div>
}
