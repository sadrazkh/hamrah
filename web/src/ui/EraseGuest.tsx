import { useState } from 'react'
import { emptyGuest, eraseGuest, snapshotOf, type connect, type Model } from '../storage/local'
import { guestLinks, releaseGuest, type GuestLinks } from '../storage/links'
import { focusOnce, GuestContents, GuestLeaves, UnsavedNote } from './GuestContents'

type Props = {
  db: Awaited<ReturnType<typeof connect>>
  guest: Model
  t: (fa: string, en: string) => string
  changed: () => Promise<void>
  unsaved: boolean
}

export function EraseGuest({ db, guest, t, changed, unsaved }: Props) {
  const [links, setLinks] = useState<GuestLinks>()
  const [open, setOpen] = useState(false)
  // The exact data the last question was asked about.
  const [asked, ask] = useState<Model>()
  const [busy, setBusy] = useState(false)
  const [note, say] = useState('')
  const close = () => { setOpen(false); ask(undefined) }
  async function start() {
    say('')
    setLinks(await guestLinks(guest.space.id).catch(() => undefined))
    setOpen(true)
  }
  async function erase() {
    if (busy || unsaved || !asked) return
    setBusy(true)
    try {
      await eraseGuest(db, asked.space)
      const released = await releaseGuest(asked.space.id).then(() => true, () => false)
      close()
      await changed()
      say(released ? t('همهٔ داده‌های مهمان از این دستگاه پاک شد.', 'All guest data was erased from this device.')
        : t('داده‌های مهمان پاک شد، ولی تنظیم پشتیبان خودکار یا انتقال ناتمام پاک نشد. از «قفل و پشتیبان خودکار» آن را متوقف کنید.',
          'Guest data was erased, but the automatic backup or an unfinished transfer was not. Stop it under App lock and automatic backup.'))
    } catch (e) {
      ask(undefined)
      const stale = e instanceof Error && e.message === 'stale'
      if (stale) await changed().catch(() => {})
      say(stale ? t('داده‌ها در این فاصله تغییر کردند و چیزی پاک نشد. دوباره بررسی کنید.', 'The data changed in the meantime, so nothing was erased. Review it again.')
        : t('پاک کردن انجام نشد. داده‌ها همان‌طور که بودند مانده‌اند.', 'Nothing was erased. The data is as it was.'))
    } finally { setBusy(false) }
  }
  return <section>
    {!open ? <button className="subtle full" data-testid="erase-open" onClick={() => void start()}>
      {t('پاک کردن همهٔ داده‌های مهمان', 'Erase all guest data')}</button>
      : <div className="fields" data-testid="erase-panel">
        <h3>{t('پاک کردن همهٔ داده‌های مهمان', 'Erase all guest data')}</h3>
        {unsaved && <UnsavedNote t={t}/>}
        {emptyGuest(guest) ? <p>{t('دادهٔ مهمانی روی این دستگاه نیست.', 'There is no guest data on this device.')}</p> : <>
          <p data-testid="erase-contents">{t('از این دستگاه پاک می‌شود:', 'This is removed from this device:')}{' '}
            <GuestContents t={t} data={snapshotOf(asked ?? guest)}/></p>
          <GuestLeaves t={t} links={links} draft={!!(asked ?? guest).space.draft}/>
          <p>{t('اگر شاید بعداً لازمشان داشته باشید، اول از «پشتیبان و بازیابی» یک فایل بسازید.',
            'If you may need them later, first create a file under Backup and restore.')}</p>
        </>}
        {asked ? <div className="warning" role="alert" data-testid="erase-ask">
          <h3>{t('همهٔ این داده‌ها برای همیشه پاک شود؟', 'Erase all of this for good?')}</h3>
          <p>{t('این کار برنمی‌گردد.', 'This cannot be undone.')}</p>
          <button type="button" className="secondary" data-testid="erase-confirm" disabled={busy || unsaved} onClick={() => void erase()}>
            {t('پاک کردن برای همیشه', 'Erase for good')}</button>
          <button type="button" autoFocus disabled={busy} data-testid="erase-keep" onClick={close}>
            {t('نگه داشتن داده‌ها', 'Keep the data')}</button>
        </div> : <>
          {!emptyGuest(guest) && <button type="button" className="subtle" data-testid="erase-next" disabled={unsaved} onClick={() => { say(''); ask(guest) }}>
            {t('ادامه برای پاک کردن', 'Continue to erase')}</button>}
          <button type="button" onClick={close}>{t('بستن', 'Close')}</button>
        </>}
      </div>}
    {note && <p role="status" tabIndex={-1} ref={focusOnce}>{note}</p>}
  </section>
}
