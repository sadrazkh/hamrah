import { useState } from 'react'
import { fileLimit, seal, unseal, type Backup } from '../storage/backup'
import { emptyGuest, read, restoreGuest, snapshotOf, type connect, type Model } from '../storage/local'
import { guestLinks, releaseGuest, type GuestLinks } from '../storage/links'
import { focusOnce, GuestContents, GuestLeaves, UnsavedNote } from './GuestContents'

type Props = {
  db: Awaited<ReturnType<typeof connect>>
  guest: Model
  t: (fa: string, en: string) => string
  changed: () => Promise<void>
  /** A half-written note would be lost with the space it belongs to. */
  unsaved: boolean
}

function download(data: Uint8Array<ArrayBuffer>, name: string) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(new Blob([data], {type:'application/octet-stream'}))
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function BackupPanel({db, guest, t, changed, unsaved}: Props) {
  const {space} = guest
  const [mode, setMode] = useState<'save' | 'open'>()
  const [secret, password] = useState('')
  const [again, confirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [file, choose] = useState<File>()
  const [preview, show] = useState<Backup>()
  const [note, feedback] = useState('')
  const [links, setLinks] = useState<GuestLinks>()
  // The data that will be replaced, and the name of its safety copy. Without a name the copy could not be made.
  const [old, keep] = useState<{guest: Model; file?: string}>()
  const [done, finish] = useState(false)
  const reset = () => {
    password(''); confirm(''); choose(undefined); show(undefined); feedback(''); setMode(undefined)
    keep(undefined); finish(false)
  }
  async function submit() {
    if (busy) return
    setBusy(true); feedback('')
    try {
      if (preview && !emptyGuest(guest)) {
        const current = await read(db)
        const name = 'hamrah-before-restore-' + new Date().toISOString().slice(0,10) + '.hmrb'
        const copy = await seal(snapshotOf(current), secret).then(data => { download(data, name); return true }, () => false)
        keep({guest: current, file: copy ? name : undefined})
      } else if (preview) {
        await restoreGuest(db, preview, space)
        reset()
        await changed()
        feedback(t('بازیابی انجام شد.', 'Guest data restored.'))
      } else if (mode === 'save') {
        if (secret !== again) throw Error()
        const data = await seal(snapshotOf(await read(db)), secret)
        download(data, 'hamrah-' + new Date().toISOString().slice(0,10) + '.hmrb')
        reset()
        feedback(t('فایل را در دانلودها بررسی کنید.', 'Check your downloads for the file.'))
      } else {
        if (!file || file.size > fileLimit) throw Error()
        const data = await unseal(new Uint8Array(await file.arrayBuffer()), secret)
        // The password stays until the form closes, because the safety copy uses it too.
        show(data); choose(undefined)
        setLinks(await guestLinks(space.id).catch(() => undefined))
      }
    } catch {
      feedback(mode === 'save'
        ? t('ساخت فایل ممکن نشد. اندازه و رمز را بررسی کنید.', 'Could not export. Check size and password.')
        : preview ? t('بازیابی انجام نشد. داده‌ها همان‌طور که بودند مانده‌اند.', 'Nothing was restored. The data is as it was.')
          : t('رمز یا فایل معتبر نیست.', 'Invalid password or file.'))
    } finally { setBusy(false) }
  }
  async function replace() {
    if (busy || unsaved || !preview || !old) return
    setBusy(true); feedback('')
    try {
      await restoreGuest(db, preview, old.guest.space, true)
      // Restoring a backup of this same space keeps what belongs to it.
      const released = preview.id === old.guest.space.id || await releaseGuest(old.guest.space.id).then(() => true, () => false)
      reset()
      await changed()
      finish(true)
      feedback(released ? t('بازیابی انجام شد. داده‌های قبلی این دستگاه جایگزین شدند.', 'Guest data restored. It replaced the earlier data on this device.')
        : t('بازیابی انجام شد، ولی پشتیبان خودکار قبلی خاموش نشد. آن را از «قفل و پشتیبان خودکار» متوقف کنید.',
          'Guest data restored, but the earlier automatic backup is still on. Stop it under App lock and automatic backup.'))
    } catch (e) {
      const stale = e instanceof Error && e.message === 'stale'
      if (stale) await changed().catch(() => {})
      keep(undefined)
      feedback(stale ? t('داده‌ها پس از ساخت نسخهٔ ایمنی تغییر کردند و چیزی جایگزین نشد. نسخهٔ ایمنی تازه بسازید.',
        'The data changed after the safety copy, so nothing was replaced. Make a new safety copy.')
        : t('جایگزینی انجام نشد. داده‌ها همان‌طور که بودند مانده‌اند.', 'Nothing was replaced. The data is as it was.'))
    } finally { setBusy(false) }
  }
  const occupied = !!preview && !emptyGuest(guest)
  return <section>
    {!mode ? <>
      <button className="subtle full" data-testid="backup-open" onClick={() => {reset(); setMode('save')}}>
        {t('پشتیبان و بازیابی', 'Backup and restore')}
      </button>
    </> : <form onSubmit={e => {e.preventDefault(); void submit()}}>
      <h3>{t('پشتیبان رمزگذاری‌شده', 'Encrypted backup')}</h3>
        <p>{t('فایل شامل کارها، پروژه‌ها، تاریخچهٔ اهداف، خریدها، درآمدها، سررسیدها، نوشته‌ها، عادت‌ها، زمان تمرکز و تنظیمات مهمان است. پیش‌نویس و اطلاعات ابری در فایل نیست. رمز قابل بازیابی نیست.',
        'The file includes guest tasks, projects, goal history, purchases, income, payment schedules, writing, habits, focus and account settings. It excludes drafts and cloud data. A lost password cannot be recovered.')}</p>
      {mode === 'save' && space.projects && <details>
        <summary>{t('پروژه‌های مهمان، شامل بایگانی', 'Guest projects including archived')} ({space.projects.length})</summary>
        {space.projects.map(project => <details key={project.id}>
          <summary>{project.title} {project.archived && t('· بایگانی', '· Archived')}</summary>
          <p>{project.taskIds.length} {t('کار', 'tasks')} · {project.goals.length} {t('هدف', 'goals')}</p>
          {project.goals.map(goal => <p key={goal.id}>
            {goal.title} · {goal.history.reduce((total, point) => total + BigInt(point.amount), 0n).toString()} / {goal.target} {goal.unit}
          </p>)}
        </details>)}
      </details>}
      {!preview ? <>
        <button type="button" disabled={busy} data-testid="backup-switch" onClick={() => {
          reset(); setMode(mode === 'save' ? 'open' : 'save')
        }}>{mode === 'save' ? t('بازیابی از فایل', 'Restore a file') : t('ساخت فایل', 'Create a file')}</button>
        {mode === 'open' && <label>{t('فایل پشتیبان تا ۸ مگابایت', 'Backup file up to 8 MiB')}
          <input style={{maxWidth:'100%'}} type="file" data-testid="backup-file" disabled={busy}
            onChange={e => choose(e.target.files?.[0])}/></label>}
        <label>{t('رمز فایل، حداقل ۱۲ نویسه', 'File password, at least 12 characters')}
          <input type="password" autoComplete="new-password" data-testid="backup-password" maxLength={256}
            value={secret} disabled={busy} onChange={e => password(e.target.value)}/></label>
        {mode === 'save' && <label>{t('تکرار رمز', 'Repeat password')}
          <input type="password" autoComplete="new-password" data-testid="backup-again" maxLength={256}
            value={again} disabled={busy} onChange={e => confirm(e.target.value)}/></label>}
      </> : <>
        <p data-testid="backup-preview">{t('در فایل', 'In the file')} ({new Date(preview.savedAt).toLocaleString(t('fa-IR','en-US'))}):{' '}
          <GuestContents t={t} data={preview}/></p>
        {occupied && <>
          <p data-testid="backup-current">{t('الان روی این دستگاه، که با بازیابی همه حذف می‌شود:', 'Now on this device, all removed by restoring:')}{' '}
            <GuestContents t={t} data={snapshotOf(old?.guest ?? guest)}/></p>
          <p>{t('داده‌های فایل جای داده‌های این دستگاه را می‌گیرند و با آن‌ها ترکیب نمی‌شوند.',
            'The file replaces the data on this device. Nothing is merged.')}</p>
          <GuestLeaves t={t} draft={!!(old?.guest ?? guest).space.draft} links={preview.id === space.id ? undefined : links}/>
          {unsaved && <UnsavedNote t={t}/>}
        </>}
      </>}
      {old ? <div className="warning" role="alert" data-testid="backup-ask">
        <h3>{t('جایگزینی داده‌های این دستگاه؟', 'Replace the data on this device?')}</h3>
        <p>{old.file ? <>{t('نسخهٔ ایمنی داده‌های فعلی با رمز همین فایل ساخته شد. پیش از ادامه آن را در دانلودها ببینید:',
          'A safety copy of the current data was made with the password of this file. Find it in your downloads before you continue:')}{' '}
          <bdi>{old.file}</bdi></>
          : t('نسخهٔ ایمنی ساخته نشد. اگر ادامه دهید، داده‌های فعلی برای همیشه حذف می‌شوند.',
            'The safety copy could not be made. If you continue, the current data is gone for good.')}</p>
        <button type="button" className="secondary" data-testid="backup-replace" disabled={busy || unsaved} onClick={() => void replace()}>
          {t('جایگزینی داده‌های این دستگاه', 'Replace the data on this device')}</button>
        <button type="button" autoFocus disabled={busy} data-testid="backup-keep" onClick={reset}>
          {t('نگه داشتن داده‌های فعلی', 'Keep the current data')}</button>
      </div> : <>
        <button className="primary" data-testid="backup-submit" disabled={busy || (occupied && unsaved) || (!preview &&
          (secret.trim().length < 12 || (mode === 'save' ? secret !== again : !file)))}>
          {occupied ? t('ساخت نسخهٔ ایمنی و ادامه', 'Make a safety copy and continue') :
            preview ? t('تأیید بازیابی','Confirm restore') : mode === 'save' ? t('دریافت فایل','Download file') : t('پیش‌نمایش','Preview')}
        </button>
        <button type="button" disabled={busy} onClick={reset}>{t('بستن','Close')}</button>
      </>}
    </form>}
    {note && <p role="status" tabIndex={-1} ref={done ? focusOnce : undefined}>{note}</p>}
  </section>
}
