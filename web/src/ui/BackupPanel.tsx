import { useState } from 'react'
import { backupDues, fileLimit, seal, unseal, type Backup } from '../storage/backup'
import { read, restoreGuest, type connect } from '../storage/local'
import type { Space } from '../confirmation/decision'

type Props = {
  db: Awaited<ReturnType<typeof connect>>
  space: Space
  t: (fa: string, en: string) => string
  changed: () => Promise<void>
}

export function BackupPanel({db, space, t, changed}: Props) {
  const [mode, setMode] = useState<'save' | 'open'>()
  const [secret, password] = useState('')
  const [again, confirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [file, choose] = useState<File>()
  const [preview, show] = useState<Backup>()
  const [note, feedback] = useState('')
  const reset = () => {
    password(''); confirm(''); choose(undefined); show(undefined); feedback(''); setMode(undefined)
  }
  async function submit() {
    if (busy) return
    setBusy(true); feedback('')
    try {
      if (preview) {
        await restoreGuest(db, preview, space)
        reset()
        await changed()
        feedback(t('بازیابی انجام شد.', 'Guest data restored.'))
      } else if (mode === 'save') {
        if (secret !== again) throw Error()
        const current = await read(db)
        const data = await seal({id: current.space.id, accounts: current.space.accounts,
          savedAt:new Date().toISOString(), tasks:current.tasks, entries:current.entries,
          projects:current.space.projects, writings:current.space.writings, dues:backupDues(current.space), routines:current.space.routines},secret)
        const link = document.createElement('a')
        const url = URL.createObjectURL(new Blob([data], {type:'application/octet-stream'}))
        link.href = url
        link.download = 'hamrah-' + new Date().toISOString().slice(0,10) + '.hmrb'
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
        reset()
        feedback(t('فایل را در دانلودها بررسی کنید.', 'Check your downloads for the file.'))
      } else {
        if (!file || file.size > fileLimit) throw Error()
        const data = await unseal(new Uint8Array(await file.arrayBuffer()), secret)
        show(data); password(''); choose(undefined)
      }
    } catch {
      feedback(mode === 'save'
        ? t('ساخت فایل ممکن نشد. اندازه و رمز را بررسی کنید.', 'Could not export. Check size and password.')
        : preview ? t('بازیابی انجام نشد. فضای مهمان باید خالی و تازه باشد.', 'Restore failed. Use a fresh guest space.')
          : t('رمز یا فایل معتبر نیست.', 'Invalid password or file.'))
    } finally { setBusy(false) }
  }
  const count = preview?.entries.filter(e => e.kind === 'purchase' && !e.income).length
  const received = preview?.entries.filter(e => e.kind === 'purchase' && e.income).length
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
      </> : <p data-testid="backup-preview">
        {new Date(preview.savedAt).toLocaleString(t('fa-IR','en-US'))} · {preview.tasks.length} {t('کار',preview.tasks.length === 1 ? 'task' : 'tasks')} ·
        {' '}{count} {t('خرید',count === 1 ? 'purchase' : 'purchases')}{!!received && <> · {received} {t('درآمد', 'income')}</>}.{' '}
        {preview.projects && <>{preview.projects.length} {t('پروژه', preview.projects.length === 1 ? 'project' : 'projects')}.{' '}</>}
        {preview.dues && <>{preview.dues.length} {t('سررسید', 'payment slots')}.{' '} </>}
        {preview.routines && <>{preview.routines.habits.length} {t('عادت', 'habits')}.{' '}
          {preview.routines.focus && t('زمان تمرکز ذخیره شده است. ', 'Includes saved focus. ')}</>}
        {t('فقط فضای مهمان تازه و خالی قابل بازیابی است.', 'Requires a fresh, empty guest space.')}
      </p>}
      <button className="primary" data-testid="backup-submit" disabled={busy || (!preview &&
        (secret.trim().length < 12 || (mode === 'save' ? secret !== again : !file)))}>
        {preview ? t('تأیید بازیابی','Confirm restore') : mode === 'save' ? t('دریافت فایل','Download file') : t('پیش‌نمایش','Preview')}
      </button>
      <button type="button" disabled={busy} onClick={reset}>{t('بستن','Close')}</button>
    </form>}
    {note && <p role="status">{note}</p>}
  </section>
}
