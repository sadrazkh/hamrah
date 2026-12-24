import { useState, type ReactNode } from 'react'

type Text = (fa: string, en: string) => string

/**
 * Binds typed input to the record version it was started on. An untouched form follows new versions
 * (`follow` refreshes its defaults). Once the user has typed, a new version waits for `accept`.
 */
export function useSeen(version: string, dirty: boolean, follow?: () => void) {
  const [seen, see] = useState(version)
  if (!dirty && seen !== version) {
    see(version)
    follow?.()
  }
  return { changed: dirty && seen !== version, accept: () => see(version) }
}

export function Changed({ t, accept, children }: { t: Text; accept?: () => void; children?: ReactNode }) {
  return <div role="alert" className="cloud-stack" data-testid="record-changed">
    <span>{t('این مورد در جای دیگری تغییر کرده است. نوشتهٔ تو حفظ شده است.', 'This record changed elsewhere. What you typed is still here.')}</span>
    {children}
    {accept && <button type="button" className="subtle" onClick={accept}>
      {t('ادامه با نسخهٔ فعلی', 'Continue with the current version')}</button>}
  </div>
}

/** Continues on a newer record. Fields the person changed stay typed. Every other field takes the current value. */
export function rebase<T extends object>(draft: T, before: T, current: T): T {
  return Object.fromEntries((Object.keys(draft) as (keyof T)[]).map(key =>
    [key, draft[key] === before[key] ? current[key] : draft[key]])) as T
}

/** Closes a form. While typed changes would be lost, the first tap only says so. */
export function Cancel({ t, dirty, close }: { t: Text; dirty: boolean; close: () => void }) {
  const [asked, ask] = useState(false)
  const leaving = dirty && asked
  return <>
    {leaving && <small role="alert">{t('تغییرها ذخیره نشده‌اند. برای دور ریختن آن‌ها دوباره بزن.',
      'These changes are not saved. Tap again to discard them.')}</small>}
    <button type="button" data-testid="cancel-panel" onClick={() => dirty && !asked ? ask(true) : close()}>
      {leaving ? t('دور ریختن تغییرها', 'Discard changes') : t('انصراف', 'Cancel')}</button>
  </>
}
