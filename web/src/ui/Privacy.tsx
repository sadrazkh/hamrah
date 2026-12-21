import { useEffect, useState, type ReactNode } from 'react'
import { appLockEnabled, day, disableBackup, dueBackup, enableBackup, schedule, type Schedule } from '../storage/schedule'
import { enroll, verify } from '../storage/gate'

type Translate = (fa:string, en:string) => string
function notify() {
  window.dispatchEvent(new Event('gate-changed'))
  if ('BroadcastChannel' in window) {
    const channel = new BroadcastChannel('hamrah-gate')
    channel.postMessage('changed')
    channel.close()
  }
}

export function ScreenGate({children}:{children:ReactNode}) {
  const [status, set] = useState<'loading'|'open'|'locked'|'failed'>('loading')
  const [secret, type] = useState('')
  const [busy, wait] = useState(false)
  const [bad, error] = useState(false)
  const t: Translate = (fa,en) => document.documentElement.lang === 'en' ? en : fa
  useEffect(() => {
    let stopped = false
    let hidden = 0
    let protectedScreen = true
    let timer: number | undefined
    let check = 0
    const reload = async () => {
      const id = ++check
      delete document.documentElement.dataset.hamrahOpen
      set('loading'); type(''); error(false)
      try {
        const enabled = await appLockEnabled()
        if (!stopped && id === check) {
          protectedScreen = enabled
          set(enabled ? 'locked' : 'open')
        }
      } catch { if (!stopped && id === check) set('failed') }
    }
    const change = () => { void reload() }
    const relock = () => { if (protectedScreen) change() }
    const visibility = () => {
      window.clearTimeout(timer)
      if (document.hidden) {
        hidden = Date.now()
        timer = window.setTimeout(relock, 60000)
      } else {
        if (hidden && Date.now() - hidden >= 60000) relock()
        hidden = 0
      }
    }
    try { document.documentElement.lang = localStorage.getItem('hamrah-lang') === 'en' ? 'en' : 'fa' } catch { /* use initial language */ }
    change()
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel('hamrah-gate') : null
    if (channel) channel.onmessage = change
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('gate-changed',change)
    window.addEventListener('pagehide',relock)
    return () => {
      stopped = true
      channel?.close()
      window.clearTimeout(timer)
      window.removeEventListener('gate-changed',change)
      window.removeEventListener('pagehide',relock)
      document.removeEventListener('visibilitychange',visibility)
    }
  },[])
  useEffect(() => {
    if (status !== 'open') return
    document.documentElement.dataset.hamrahOpen = 'yes'
    const run = () => { void dueBackup(true).catch(() => {}) }
    run()
    const timer = window.setInterval(run, 900000)
    document.addEventListener('visibilitychange',run)
    return () => {
      delete document.documentElement.dataset.hamrahOpen
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange',run)
    }
  },[status])
  if (status === 'open') return children
  if (status === 'loading') return null
  return <main dir={t('rtl','ltr')} style={{maxWidth:420,display:'block',margin:'12vh auto'}}>
    <h2>{t('ورود به همراه','Unlock Hamrah')}</h2>
    {status === 'failed' ? <p role="alert">{t('حافظهٔ محلی در دسترس نیست.', 'Local storage unavailable.')}</p> :
    <form onSubmit={async e => {
      e.preventDefault()
      if (busy) return
      wait(true)
      try {
        if (await verify(secret)) { set('open'); error(false) } else error(true)
      } catch { error(true) } finally { type(''); wait(false) }
    }}>
      <label>{t('رمز محلی این مرورگر','Local browser password')}
        <input data-testid="gate-password" type="password" autoComplete="off" maxLength={128}
          value={secret} onChange={e => type(e.target.value)}/></label>
      <button data-testid="gate-unlock" className="primary" disabled={busy}>{t('باز کردن','Unlock')}</button>
      {bad && <p role="alert">{t('رمز نادرست است یا باید کمی صبر کنید.', 'Incorrect password or retry delay active.')}</p>}
    </form>}
  </main>
}

export function Privacy({t,space}:{t:Translate;space:string}) {
  const [active,setActive] = useState(false)
  const [enabled,lock] = useState(false)
  const [secret,type] = useState('')
  const [repeat,again] = useState('')
  const [backup,save] = useState<Schedule>()
  const [interval,period] = useState(day)
  const [busy,wait] = useState(false)
  const [note,feedback] = useState('')
  const [tab,select] = useState<'backup'|'gate'>('gate')
  const clear = () => {type(''); again(''); feedback('')}
  const reload = async () => { lock(await appLockEnabled()); save(await schedule()) }
  const available = 'showDirectoryPicker' in window
  async function run(action:()=>Promise<void>) {
    if (busy) return
    wait(true)
    try { await action(); clear(); await reload() }
    catch { feedback(t('رمز، مجوز پوشه و دسترسی مرورگر را بررسی کنید.', 'Check password, folder and browser permissions.')) }
    finally { wait(false) }
  }
  const gate = tab === 'gate'
  const needRepeat = !gate || !enabled
  return <section>
    <button className="subtle full" data-testid="privacy" disabled={busy} onClick={() => {
      clear();setActive(!active);void run(reload)
    }}>{t('قفل و پشتیبان خودکار','App lock and automatic backup')}</button>
    {active && <form onSubmit={e=>{ e.preventDefault(); void run(async () => {
      if (gate) {
        if (enabled) { if (!await verify(secret,true)) throw Error('invalid') }
        else await enroll(secret)
        notify()
      } else await enableBackup(space,secret,interval)
    })}}>
      <button type="button" disabled={busy} data-testid="privacy-switch" onClick={()=>{ clear(); select(gate?'backup':'gate') }}>
        {gate ? t('تنظیم پشتیبان خودکار','Configure scheduled backups') : t('تنظیم قفل','Configure lock')}
      </button>
      {gate ? <>
        <p>{t('قفل نمای برنامه با رمز محلی، هنگام بازشدن و پس از یک دقیقه پنهان بودن. اطلاعات مرورگر رمزگذاری نمی‌شود. رمز فراموش‌شده قابل بازیابی نیست.',
          'Screen lock on open and after a minute hidden. Browser data is not encrypted. A lost password cannot be recovered.')}</p>
        {enabled && <button type="button" data-testid="lock-now" onClick={notify}>{t('قفل کن','Lock now')}</button>}
      </> : <>
        <p>{t('فایل‌های جداگانه در پوشهٔ انتخابی ذخیره می‌شوند. کلید غیرقابل‌خروج در مرورگر می‌ماند. زمان اجرا به مرورگر بستگی دارد. با قفل فعال فقط در صفحهٔ باز انجام می‌شود.',
          'New files in your folder. The browser retains a non-exportable key. Timing depends on browser support. With app lock, only an open, unlocked page can run backups.')}</p>
        {backup && <>
          <p>{backup.folder.name} · {backup.last ? new Date(backup.last).toLocaleString() : t('هنوز ذخیره نشده','No file yet')}
            {backup.deferred && t(' · ذخیره به تعویق افتاد',' · Deferred')}</p>
          <button type="button" disabled={busy} data-testid="schedule-off" onClick={()=>void run(disableBackup)}>{t('توقف و حذف کلید ذخیره‌شده','Stop and forget key')}</button>
        </>}
        {!available ? <p>{t('انتخاب پوشه در این مرورگر فعال نیست. از پشتیبان دستی استفاده کنید.', 'Folder access unavailable. Use manual backup.')}</p> :
          <label>{t('فاصلهٔ پشتیبان','Frequency')}<select value={interval} onChange={e=>period(Number(e.target.value))}>
            <option value={day}>{t('روزانه','Daily')}</option><option value={day*7}>{t('هفتگی','Weekly')}</option>
          </select></label>}
      </>}
      {(available || gate) && <>
        <label>{gate ? t('رمز محلی، حداقل ۸ نویسه','Local password, minimum 8') : t('رمز فایل، حداقل ۱۲ نویسه','File password, minimum 12')}
          <input data-testid="privacy-secret" type="password" value={secret} maxLength={gate?128:256}
            autoComplete="off" disabled={busy} onChange={e=>type(e.target.value)}/></label>
        {needRepeat && <label>{t('تکرار رمز','Repeat password')}
          <input data-testid="privacy-again" type="password" value={repeat} autoComplete="off"
            disabled={busy} onChange={e=>again(e.target.value)}/></label>}
        <button data-testid="privacy-submit" className="primary" disabled={busy || secret.trim().length < (gate?8:12) || (needRepeat && repeat!==secret)}>
          {gate ? enabled ? t('غیرفعال‌کردن قفل','Disable lock') : t('فعال‌کردن قفل','Enable lock') : t('انتخاب پوشه و شروع','Choose folder and start')}
        </button>
      </>}
      {note && <p role="alert">{note}</p>}
    </form>}
  </section>
}
