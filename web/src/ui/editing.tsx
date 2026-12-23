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
