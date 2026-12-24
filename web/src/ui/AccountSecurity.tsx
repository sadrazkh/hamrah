import { useEffect, useState, type FormEvent } from 'react'
import { type Access, type Api } from '../sync/cloud'
import {
  changePassword, closeOffer, completeCode, createCode, devices, failure, offerClosed, passwordProblem, recover,
  recoveryStatus, signOutDevice, type Device, type Failure, type RecoveryCode, type RecoveryStatus,
} from '../sync/security'

type T = (fa: string, en: string) => string
/** "free" work does not depend on the records on screen, so a sync in between does not cancel it. */
type Run = (action: () => Promise<void>, authenticated: boolean, mode: 'free') => Promise<unknown>
type Shared = { api: Api; busy: boolean; run: Run; t: T }

function explain(reason: Failure, t: T, unknown: string) {
  switch (reason) {
    case 'wrong': return t('رمز درست نیست. همچنان وارد حساب هستی.', 'The password is not correct. You are still signed in.')
    case 'locked': return t('چند بار رمز اشتباه وارد شده است. ۱۵ دقیقه صبر کن و دوباره امتحان کن. همچنان وارد حساب هستی.',
      'Too many wrong passwords. Wait 15 minutes and try again. You are still signed in.')
    case 'wait': return t('تعداد درخواست‌ها زیاد است. کمی بعد دوباره امتحان کن.', 'Too many attempts. Try again later.')
    case 'email': return t('این حساب با ایمیل وارد می‌شود و کد بازیابی ندارد.', 'This account signs in with email and cannot have a recovery code.')
    case 'invalid': return t('اطلاعات واردشده را بررسی کن و دوباره امتحان کن.', 'Check the entered information and try again.')
    case 'older': return t('این سرور هنوز این امکان را ندارد.', 'This server does not support this yet.')
    case 'denied': return t('نام کاربری یا کد پذیرفته نشد. هر کد فقط یک بار کار می‌کند.', 'The username or code was not accepted. A code works only once.')
    case 'unavailable': return t('درخواست انجام نشد. وقتی سرور در دسترس بود دوباره امتحان کن.', 'The request could not be completed. Retry when the server is available.')
    case 'unknown': return unknown
  }
}

function moment(value: string, t: T, time = false) {
  return new Intl.DateTimeFormat(t('fa-IR-u-ca-persian', 'en'), time ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'long' })
    .format(new Date(value))
}

function Secret({ label, value, change, fresh, busy }: {
  label: string; value: string; change: (value: string) => void; fresh?: boolean; busy: boolean
}) {
  return <label>{label}
    <input dir="ltr" type="password" autoComplete={fresh ? 'new-password' : 'current-password'} required maxLength={128}
      readOnly={busy} value={value} onChange={e => change(e.target.value)}/>
  </label>
}

function useNewPassword(t: T, current?: string) {
  const [fresh, setFresh] = useState('')
  const [repeat, setRepeat] = useState('')
  const problem = passwordProblem(fresh, repeat, current)
  const hint = problem === 'same' ? t('رمز تازه باید با رمز فعلی فرق داشته باشد.', 'Choose a password that differs from the current one.')
    : problem === 'repeat' && repeat ? t('رمز تازه و تکرار آن یکی نیستند.', 'The two new passwords differ.')
      : t('۱۵ تا ۱۲۸ نویسه', '15–128 characters')
  return {
    fresh, ready: !problem, clear: () => { setFresh(''); setRepeat('') },
    fields: (busy: boolean) => <>
      <Secret label={t('رمز تازه', 'New password')} value={fresh} change={setFresh} busy={busy} fresh/>
      <Secret label={t('تکرار رمز تازه', 'Repeat new password')} value={repeat} change={setRepeat} busy={busy} fresh/>
      <small>{hint}</small>
    </>,
  }
}

/**
 * Password, recovery code and devices of the signed-in account. Refusals stay in this panel. Only an ended session
 * reaches the account dialog. The code is component state only, and [hold] keeps the dialog open until it is saved.
 */
export function SecurityPanel({ api, access, busy, offline, run, t, hold }: Shared & {
  access: Access; offline: boolean; hold: (open: boolean) => void
}) {
  const [status, setStatus] = useState<RecoveryStatus>()
  const [older, setOlder] = useState(false)
  const [open, setOpen] = useState(false)
  const [attempt, retry] = useState(0)
  const [offered, answer] = useState(() => offerClosed(localStorage, access))
  const [form, setForm] = useState<'password' | 'code'>()
  const [secret, setSecret] = useState<RecoveryCode>()
  const [copied, setCopied] = useState<boolean>()
  const [list, setList] = useState<Device[]>()
  const [asking, ask] = useState('')
  const [changed, setChanged] = useState(false)
  const [problem, tell] = useState('')
  useEffect(() => {
    if (offline || status || older) return
    let live = true
    // A failed check is repeated when the section opens or the connection returns. It never touches the session.
    recoveryStatus(api).then(value => { if (live) setStatus(value) },
      error => { if (live && failure(error, true) === 'older') setOlder(true) })
    return () => { live = false }
  }, [api, offline, status, older, attempt])
  useEffect(() => {
    hold(!!secret)
    return () => hold(false)
  }, [secret])

  const act = (action: () => Promise<void>, unknown: string, after?: () => Promise<unknown>) => {
    tell('')
    return run(async () => {
      try { await action() } catch (error) {
        const reason = failure(error, true)
        if (!reason) throw error
        tell(explain(reason, t, unknown))
        if (reason === 'unknown') await after?.().catch(() => {})
      }
    }, true, 'free')
  }
  const show = (next: typeof form) => { setForm(next); setChanged(false); tell('') }
  const network = t('اتصال برقرار نشد. دوباره امتحان کن.', 'Could not connect. Try again.')
  const disabled = busy || offline
  const canCode = !!status?.supported
  const replace = !!status?.createdAt
  const codeLabel = replace ? t('تعویض کد بازیابی', 'Replace recovery code') : t('ساخت کد بازیابی', 'Create recovery code')
  const message = problem && <p role="alert" className="err">{problem}</p>

  if (secret) return <section className="cloud-stack cloud-target" data-testid="cloud-code-once">
    <h3>{t('همین حالا این کد را یادداشت کن. دوباره نشان داده نمی‌شود.', 'Write this code down now. It will not be shown again.')}</h3>
    <output className="cloud-code" dir="ltr" translate="no" data-testid="cloud-code">{secret.code}</output>
    <button type="button" className="subtle" onClick={() => {
      void navigator.clipboard.writeText(secret.code).then(() => setCopied(true), () => setCopied(false))
    }}>{t('کپی', 'Copy')}</button>
    {copied !== undefined && <small role="status">{copied
      ? t('کپی شد. بعد از نگه‌داری کد، حافظهٔ کپی را پاک کن.', 'Copied. Clear the clipboard after you have saved the code.')
      : t('کپی نشد. کد را انتخاب و دستی کپی کن.', 'Copying failed. Select the code and copy it yourself.')}</small>}
    <button type="button" className="primary" data-testid="cloud-code-saved" onClick={() => {
      setSecret(undefined); setCopied(undefined); show(undefined)
    }}>{t('کد را نگه داشتم', 'I have saved the code')}</button>
  </section>

  return <>
    {canCode && !replace && !offered && !form && !offline && <section className="cloud-stack cloud-target" data-testid="cloud-code-offer">
      <h3>{t('کد بازیابی بساز', 'Create a recovery code')}</h3>
      <small>{t('اگر رمز را فراموش کنی، فقط با این کد می‌توانی حساب را باز کنی. بعداً هم از بخش «رمز و دستگاه‌ها» می‌توانی آن را بسازی.',
        'If you forget your password, only this code can open the account. You can also do this later under Password and devices.')}</small>
      <button type="button" className="primary" disabled={busy} onClick={() => { show('code'); setOpen(true) }}>{t('ساخت کد', 'Create code')}</button>
      <button type="button" className="subtle" onClick={() => { closeOffer(localStorage, access); answer(true) }}>{t('فعلاً نه', 'Not now')}</button>
    </section>}
    <details open={open} data-testid="cloud-security" onToggle={e => {
      setOpen(e.currentTarget.open)
      if (e.currentTarget.open) retry(n => n + 1)
    }}>
      <summary>{t('رمز و دستگاه‌ها', 'Password and devices')}</summary>
      <div className="cloud-stack">
        {offline && <small>{t('برای تغییر رمز و دیدن دستگاه‌ها به اینترنت وصل شو.', 'Connect to the internet to change the password or see devices.')}</small>}
        {message}
        {canCode && <small data-testid="cloud-code-status">{replace
          ? t('کد بازیابی ساخته‌شده در ', 'Recovery code created ') + moment(status.createdAt!, t)
          : t('هنوز کد بازیابی نداری. بدون آن، رمز فراموش‌شده را نمی‌شود عوض کرد.',
            'No recovery code yet. Without one, a forgotten password cannot be replaced.')}</small>}
        {changed && <>
          <p role="status" className="notice">{t('رمز عوض شد. بقیهٔ دستگاه‌ها از حساب خارج شدند. این مرورگر وارد حساب مانده است.',
            'Password changed. Other devices were signed out. This browser stays signed in.')}</p>
          {replace && <small>{t('کد بازیابی قبلی هنوز کار می‌کند. اگر ممکن است کسی آن را دیده باشد، عوضش کن.',
            'The existing recovery code still works. Replace it if someone else may have seen it.')}</small>}
        </>}
        {status && !form && <button type="button" className="subtle" disabled={disabled} data-testid="cloud-password-open"
          onClick={() => show('password')}>{t('تغییر رمز', 'Change password')}</button>}
        {canCode && !form && <button type="button" className="subtle" disabled={disabled} data-testid="cloud-code-open"
          onClick={() => show('code')}>{codeLabel}</button>}
        {form === 'password' && <ChangeForm {...{ t, busy: disabled }} close={() => show(undefined)} submit={(current, fresh) =>
          act(async () => {
            await changePassword(api, current, fresh)
            setForm(undefined); setChanged(true); setList(undefined)
          }, t('پاسخی نرسید و ممکن است رمز عوض شده باشد. دوباره امتحان کن. اگر رمز فعلی پذیرفته نشد، رمز تازه ثبت شده است.',
            'No answer arrived, so the password may have changed. Try again. If the current password is refused, the new one is already in place.'))}/>}
        {form === 'code' && <CodeForm {...{ t, busy: disabled, replace, label: codeLabel }} close={() => show(undefined)} submit={password =>
          act(async () => {
            const made = await createCode(api, password)
            setSecret(made)
            setStatus({ supported: true, createdAt: made.createdAt })
          }, t('پاسخی نرسید. ممکن است کدی ساخته شده باشد که آن را ندیده‌ای. یک کد دیگر بساز. فقط آخرین کد کار می‌کند.',
            'No answer arrived. A code you have not seen may have been created. Create another one. Only the latest code works.'),
          async () => setStatus(await recoveryStatus(api)))}/>}
        {!form && <button type="button" className="subtle" disabled={disabled} data-testid="cloud-devices-open"
          onClick={() => act(async () => { setList(undefined); ask(''); setList(await devices(api)) }, network)}>
          {t('دستگاه‌های واردشده', 'Signed-in devices')}</button>}
        {!form && list && <div className="cloud-list" data-testid="cloud-devices">{list.map(device => <div key={device.deviceId}>
          <span><strong>{device.channel === 'android' ? t('گوشی اندروید', 'Android phone') : t('مرورگر', 'Browser')}</strong>
            <br/><small>{device.lastUsedAt ? t('آخرین استفاده: ', 'Last used ') + moment(device.lastUsedAt, t, true)
              : t('زمان ورود: ', 'Signed in ') + moment(device.createdAt, t, true)}</small></span>
          {device.current ? <small>{t('همین دستگاه', 'This device')}</small>
            : <button type="button" className="subtle" disabled={disabled} onClick={() => {
              if (asking !== device.deviceId) { ask(device.deviceId); return }
              void act(async () => {
                await signOutDevice(api, device.deviceId)
                setList(rows => rows?.filter(row => row.deviceId !== device.deviceId))
              }, network)
            }}>{asking === device.deviceId ? t('خارج شود؟ تأیید', 'Sign out? Confirm') : t('خروج', 'Sign out')}</button>}
        </div>)}</div>}
      </div>
    </details>
  </>
}

function ChangeForm({ t, busy, close, submit }: {
  t: T; busy: boolean; close: () => void; submit: (current: string, fresh: string) => Promise<unknown>
}) {
  const [current, setCurrent] = useState('')
  const next = useNewPassword(t, current)
  return <form className="cloud-stack" data-testid="cloud-password-form" onSubmit={event => {
    event.preventDefault()
    if (busy || !next.ready || !current) return
    setCurrent('')
    void submit(current, next.fresh)
  }}>
    <small>{t('بقیهٔ دستگاه‌ها از حساب خارج می‌شوند. این مرورگر وارد حساب می‌ماند.', 'Every other device will be signed out. This browser stays signed in.')}</small>
    <Secret label={t('رمز فعلی', 'Current password')} value={current} change={setCurrent} busy={busy}/>
    {next.fields(busy)}
    <button className="primary" disabled={busy || !next.ready || !current}>{t('تغییر رمز', 'Change password')}</button>
    <button type="button" className="subtle" disabled={busy} onClick={close}>{t('انصراف', 'Cancel')}</button>
  </form>
}

function CodeForm({ t, busy, replace, label, close, submit }: {
  t: T; busy: boolean; replace: boolean; label: string; close: () => void; submit: (password: string) => Promise<unknown>
}) {
  const [password, setPassword] = useState('')
  return <form className="cloud-stack" data-testid="cloud-code-form" onSubmit={event => {
    event.preventDefault()
    if (busy || !password) return
    setPassword('')
    void submit(password)
  }}>
    <small>{t('کد فقط یک بار نشان داده می‌شود. آن را روی کاغذ یا در برنامهٔ مدیریت رمز نگه دار. هر کسی این کد و نام کاربری‌ات را داشته باشد می‌تواند رمزت را عوض کند.',
      'The code is shown once. Keep it on paper or in a password manager. Anyone with this code and your username can change your password.')}</small>
    {replace && <small>{t('با ساخته شدن کد تازه، کد قبلی از کار می‌افتد.', 'The old code stops working as soon as the new one is created.')}</small>}
    <Secret label={t('رمز فعلی', 'Current password')} value={password} change={setPassword} busy={busy}/>
    <button className="primary" disabled={busy || !password}>{label}</button>
    <button type="button" className="subtle" disabled={busy} onClick={close}>{t('انصراف', 'Cancel')}</button>
  </form>
}

/** Works without a session. A server without this route hides it after the first answer. */
export function RecoverPanel({ api, busy, run, t, username, done }: Shared & { username: string; done: (username: string) => void }) {
  const [older, setOlder] = useState(false)
  const [open, setOpen] = useState(false)
  const [problem, tell] = useState('')
  if (older) return <small role="status">{explain('older', t, '')}</small>
  return <details open={open} onToggle={e => setOpen(e.currentTarget.open)} data-testid="cloud-recover">
    <summary>{t('رمز را فراموش کرده‌ام', 'Forgot password')}</summary>
    {problem && <p role="alert" className="err">{problem}</p>}
    {open && <RecoverForm {...{ t, busy, username }} submit={(name, code, fresh) => {
      tell('')
      return run(async () => {
        try {
          await recover(api, name, code, fresh)
          setOpen(false)
          done(name.trim())
        } catch (error) {
          const reason = failure(error, false)!
          if (reason === 'older') setOlder(true)
          else tell(explain(reason, t, t('پاسخی نرسید. اول با رمز تازه وارد شو. اگر نشد، کد را دوباره امتحان کن.',
            'No answer arrived. Try to sign in with the new password first. If that fails, try the code again.')))
        }
      }, false, 'free')
    }}/>}
  </details>
}

function RecoverForm({ t, busy, username, submit }: {
  t: T; busy: boolean; username: string; submit: (username: string, code: string, fresh: string) => Promise<unknown>
}) {
  const valid = (value: string) => /^[A-Za-z0-9_]{3,32}$/.test(value.trim())
  const [name, setName] = useState(valid(username) ? username.trim() : '')
  const [code, setCode] = useState('')
  const next = useNewPassword(t)
  const ready = valid(name) && completeCode(code) && next.ready
  return <form className="cloud-stack" onSubmit={event => {
    event.preventDefault()
    if (!busy && ready) void submit(name, code, next.fresh)
  }}>
    <small>{t('نام کاربری، کد بازیابی که نگه داشته‌ای و رمز تازه را بنویس. کد فقط یک بار کار می‌کند و همهٔ دستگاه‌ها از حساب خارج می‌شوند.',
      'Enter your username, your saved recovery code and a new password. The code works once, and every device will be signed out.')}</small>
    <label>{t('نام کاربری', 'Username')}
      <input dir="ltr" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={40} readOnly={busy}
        value={name} onChange={e => setName(e.target.value)}/></label>
    <label>{t('کد بازیابی', 'Recovery code')}
      <input dir="ltr" autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={100} readOnly={busy}
        value={code} onChange={e => setCode(e.target.value)}/>
      <small>{t('۲۸ حرف و رقم. فاصله، خط تیره و بزرگی یا کوچکی حروف مهم نیست.', '28 letters and digits. Spaces, dashes and letter case do not matter.')}</small></label>
    {next.fields(busy)}
    <button className="primary" disabled={busy || !ready}>{t('ثبت رمز تازه', 'Set new password')}</button>
  </form>
}
