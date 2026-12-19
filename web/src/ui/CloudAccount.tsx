import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Cloud, RefreshCw, X, LogOut, Circle, CircleCheck } from 'lucide-react'
import { localDay } from '../planning/calendar'
import { listenForeground } from '../sync/foreground'
import {
  Api, Problem, cancel, eligible, forget, preview, queued, refresh, sources, toggleOccurrence, upload,
  type Session, type Access, type CloudData, type Guest, type Job, type Warning,
} from '../sync/cloud'
import './cloud.css'

type Props = {
  guest: Guest; fresh: () => Promise<Guest>; t: (fa: string, en: string) => string
  price: (value: string) => string
}

export function CloudAccount(props: Props) {
  const [open, setOpen] = useState(false)
  const label = props.t('حساب ابری', 'Cloud account')
  return <>
    <button className="cloud-open" data-testid="cloud-open" aria-label={label} onClick={() => setOpen(true)}>
      <Cloud size={18}/><span>{label}</span>
    </button>
    {open && createPortal(<AccountDialog {...props} close={() => setOpen(false)} />, document.body)}
  </>
}

const accounts = 'hamrah-account'
function AccountDialog({ guest, fresh, t, price, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const api = useRef(new Api()).current
  const channel = useRef<BroadcastChannel>(undefined)
  const active = useRef(false)
  const retrySession = useRef(false)
  const nextPull = useRef(0)
  const failures = useRef(0)
  const [delayed, setDelayed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<'login' | 'register' | 'verify'>('login')
  const [email, setEmail] = useState('')
  const [access, setAccess] = useState<Access>()
  const [cloud, setCloud] = useState<CloudData>()
  const [job, setJob] = useState<Job>()
  const [warning, setWarning] = useState<Warning>()
  const alert = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (warning) alert.current?.focus() }, [warning])
  const [selected, setSelected] = useState<Set<string>>()
  const [merge, setMerge] = useState(false)
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [supported, setSupported] = useState(false)
  const [canToggle, setCanToggle] = useState(false)
  const clear = () => {
    retrySession.current = false; setDelayed(false)
    setAccess(undefined); setCloud(undefined); setJob(undefined); setWarning(undefined)
    setSelected(undefined); setNotice(''); setForm('login'); setEmail('')
  }
  async function load(next: Access) {
    retrySession.current = false
    setAccess(next); setCloud(undefined); setSupported(false); setWarning(undefined); setJob(undefined)
    const capabilities = await api.call<{
      supportedSchemas: number[]; guestImport?: unknown; supportedCommands?: string[]
    }>('capabilities')
    setSupported(capabilities.supportedSchemas.includes(1) && !!capabilities.guestImport)
    setCanToggle(capabilities.supportedSchemas.includes(1) && !!capabilities.supportedCommands?.includes('SetOccurrenceState'))
    const data = await refresh(api, next)
    setDelayed(false)
    setCloud(data)
    await restore(next)
  }
  async function restore(next: Access) {
    const pending = await queued(next, guest.space.id)
    setJob(pending)
    setSkip(new Set())
    setMerge(pending?.plan.revision !== '0' || !!pending?.plan.items.some(i => i.classification !== 'new'))
  }
  async function run(action: () => Promise<void>, authenticated = true, automatic = false) {
    if (active.current) return
    active.current = true
    setBusy(true)
    if (!automatic) { setError(''); setNotice('') }
    try {
      const locked = async () => {
        if (authenticated && access) await api.verify(access)
        await action()
      }
      if (navigator.locks) await navigator.locks.request(accounts, locked)
      else await locked()
      if (automatic) {
        failures.current = 0
        nextPull.current = 0
        setDelayed(false)
      }
    } catch (e) {
      if (automatic && !(e instanceof Problem && [401, 403].includes(e.status))) {
        setDelayed(true)
        const delay = e instanceof Problem && e.status === 429 ? 60_000
          : Math.min(120_000, 5_000 * 2 ** failures.current++)
        nextPull.current = Date.now() + delay + Math.random() * 1000
      } else if (e instanceof Problem && e.status === 401) {
        clear()
        setError(authenticated
          ? t('نشست تغییر کرده یا پایان یافته. دوباره وارد شو.', 'Session changed or expired. Sign in again.')
          : t('ایمیل، رمز یا کد تأیید درست نیست.', 'Check the email, password or verification code.'))
      } else {
        if (job && access) setJob(await queued(access, guest.space.id).catch(() => job))
        if (e instanceof Problem && e.message === 'guest.balance_review' && e.details?.reviewToken) {
          setWarning(e.details)
        } else if (e instanceof Problem && e.status === 403) {
          clear(); setError(t('دسترسی تغییر کرده است. حساب را دوباره بررسی کن.', 'Access changed. Check the account again.'))
        } else if (e instanceof Problem && e.status === 429) {
          setError(t('یک دقیقه بعد دوباره امتحان کن.', 'Please retry in one minute.'))
        } else if (e instanceof Error && (e.message === 'guest.review_required' ||
          (e instanceof Problem && e.status === 409))) {
          setError(t('اطلاعات یا شرایط انتقال تغییر کرده. موارد وابسته را بررسی کن یا پیش‌نمایش را لغو و دوباره ایجاد کن.',
            'Review changed records, balance settings and account dependencies. Cancel and preview again if needed.'))
        } else {
          setError(t('عملیات کامل نشد. اتصال و دسترسی به سرور را بررسی و دوباره تلاش کن. داده‌های محلی حفظ شده‌اند.',
            'Request interrupted. Check the connection and server, then retry. Local data is safe.'))
        }
      }
    } finally { active.current = false; setBusy(false) }
  }
  async function openSession() {
    retrySession.current = true
    const actor = await api.call<Session>('auth/session').catch(e => {
      if (e instanceof Problem && e.status === 401) return null
      throw e
    })
    retrySession.current = false
    if (actor) await load({ actor, workspaceId: actor.workspaceIds[0] })
  }
  const foreground = useEffectEvent(() => {
    if (active.current || job || Date.now() < nextPull.current) return
    if (access) {
      void run(async () => {
        if (!cloud) await load(access)
        else {
          const replica = await refresh(api, access)
          setCloud(replica)
          if (await queued(access, guest.space.id)) await restore(access)
        }
      }, true, true)
    } else if (retrySession.current && !email && form === 'login') void run(openSession, false, true)
  })
  useEffect(() => listenForeground(foreground), [])
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    if ('BroadcastChannel' in window) {
      const bus = channel.current = new BroadcastChannel(accounts)
      bus.onmessage = () => {
        clear(); setError(t('نشست در تب دیگری تغییر کرد. حساب را دوباره باز کن.', 'Session changed in another tab. Reopen this panel.'))
      }
    }
    void run(openSession, false, true)
    return () => { channel.current?.close(); el.close() }
  }, [])

  const { tasks, expenses } = useMemo(() => eligible(guest), [guest])
  const local = [
    ...tasks.map(task => ({
      id: task.id, title: task.title, detail: task.dueDate + ' ' + task.dueTime,
    })),
    ...expenses.map(e => ({
      id: e.root, title: e.title, detail: e.businessDate + ' · ' + price(e.irr),
    })),
  ]
  const ids = local.map(r => r.id).filter(id => !selected || selected.has(id))
  const rows = [...cloud?.rows.values() ?? []]
  const reversed = new Set(rows.filter(r => r.kind === 'entry').map(r => r.value?.reversesId))
  const amounts = new Map(rows.filter(r => r.kind === 'posting' && r.value?.lineNo === 1)
    .map(r => [r.value!.entryId, String(r.value!.amount)]))
  const remote = rows.filter(r => r.kind === 'task' || r.kind === 'entry' &&
    r.value?.kind === 'expense' && !reversed.has(r.id))
  const slots = new Map<string, typeof rows>()
  for (const row of rows) {
    if (row.kind !== 'occurrence' || typeof row.value?.taskId !== 'string') continue
    const id = row.value.taskId
    if (!slots.has(id)) slots.set(id, [])
    slots.get(id)!.push(row)
  }
  const changeTask = async (id: string) => {
    if (!access || !cloud || job || !canToggle) return
    try {
      const { replica, confirmed } = await toggleOccurrence(api, access, cloud, guest.space.id, id)
      setCloud(replica)
      if (confirmed) setNotice(t('وضعیت نوبت ابری ذخیره شد.', 'Cloud occurrence updated.'))
      else setError(t('تغییر تأیید نشد. آخرین وضعیت از سرور دریافت شد.',
        'Change unconfirmed. Showing the latest server state.'))
    } catch (e) {
      if (e instanceof Problem && [401, 403].includes(e.status)) throw e
      if (e instanceof Error && e.message === 'task.review') {
        await restore(access)
        return
      }
      setCloud(undefined)
      setError(t('نتیجهٔ تغییر مشخص نیست. پیش از هر اقدام، فضای ابری را به‌روزرسانی کن.',
        'Outcome unknown. Refresh the workspace before making another change.'))
    }
  }
  const label = t('حساب ابری', 'Cloud account')
  let reviewRows: ReturnType<typeof sources> = []
  if (job) {
    try { reviewRows = sources(guest, job.selection) } catch { /* local selection changed */ }
  }
  const action = (id: string, classification: string) => skip.has(id) ? 'skip' :
    classification === 'new' ? 'create' : classification === 'possibleDuplicate' ? 'link' : 'skip'
  const transfer = async () => {
    if (!job || !access || !cloud) return
    const choices = new Map(job.plan.items.map(i => [i.sourceId, action(i.sourceId, i.classification)] as const))
    const result = await upload(api, access, cloud, job, fresh, choices, merge ? 'merge' : 'transfer', warning?.reviewToken)
    setCloud(result); setJob(undefined); setWarning(undefined); setSelected(undefined)
    setNotice(t('انتقال بررسی شد. نسخهٔ محلی باقی ماند.', 'Transfer reconciled. The local copy is intact.'))
  }
  const switchForm = (next: typeof form) => {
    setForm(next); setError(''); setNotice('')
  }
  return <dialog className="cloud-panel" ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) close() }}
    aria-label={label}>
    <div className="row">
      <h2><Cloud size={21}/>{label}</h2>
      <button className="icon" aria-label={t('بستن', 'Close')} onClick={close} disabled={busy}><X size={20}/></button>
    </div>
    <div className="cloud-body">
      {busy && <p role="status">{t('در حال بررسی…', 'Working…')}</p>}
      {delayed && <p role="status" data-testid="cloud-delayed">{t('به‌روزرسانی انجام نشد. ممکن است اطلاعات قدیمی باشد.',
        'Refresh delayed. Displayed data may be out of date.')}</p>}
      {error && <p role="alert" className="err">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {!access ? <>
        <p>{t('ورود اختیاری است. داده‌های مهمان فقط با تأیید جداگانه منتقل می‌شوند.',
          'Sign-in is optional. Moving guest data requires separate approval.')}</p>
        <form className="cloud-stack" key={form} onSubmit={event => {
          event.preventDefault()
          const fields = new FormData(event.currentTarget)
          const address = email.trim()
          const password = String(fields.get('password'))
          void run(async () => {
            if (form === 'register') {
              await api.call('auth/email', { email: address, purpose: 'register' })
              setForm('verify')
              return
            }
            if (form === 'verify') {
              await api.call('auth/complete', { email: address, password, code: String(fields.get('code')).trim(), purpose: 'register' })
              setForm('login')
            }
            const actor = await api.call<Session>('auth/login', { email: address, password, channel: 'web' })
            channel.current?.postMessage('login')
            await load({ actor, workspaceId: actor.workspaceIds[0] })
          }, false)
        }}>
          <label>{t('ایمیل', 'Email')}
            <input data-testid="cloud-email" dir="ltr" type="email" autoComplete="username" required
              readOnly={form === 'verify'} value={email} onChange={e => setEmail(e.target.value)}/>
          </label>
          {form === 'verify' && <label>{t('کد تأیید ایمیل', 'Email verification code')}
            <input dir="ltr" data-testid="cloud-code" required name="code" autoComplete="one-time-code"/>
          </label>}
          {form !== 'register' && <label>{t('رمز عبور', 'Password')}
            <input dir="ltr" type="password" data-testid="cloud-password" minLength={15} maxLength={128}
              autoComplete={form === 'verify' ? 'new-password' : 'current-password'} required name="password"/>
            <small>{t('حداقل ۱۵ نویسه', 'At least 15 characters')}</small>
          </label>}
          <button type="submit" className="primary" disabled={busy}
            data-testid={form === 'login' ? 'cloud-login' : form === 'register' ? 'cloud-send-code' : 'cloud-complete'}>
            {form === 'login' ? t('ورود', 'Sign in') : form === 'register' ? t('ارسال کد تأیید', 'Send verification code')
              : t('تأیید و ورود', 'Verify and sign in')}
          </button>
          <button disabled={busy} type="button" data-testid="cloud-register" className="subtle"
            onClick={() => switchForm(form === 'login' ? 'register' : 'login')}>
            {form === 'login' ? t('ساخت حساب', 'Create account') : t('بازگشت به ورود', 'Back to sign in')}
          </button>
        </form>
      </> : <>
        <div className="cloud-target" data-testid="cloud-ready">
          <div className="row">
            <h3>{t('فضای ابری', 'Cloud workspace')}</h3>
            <button disabled={busy} className="icon" data-testid="cloud-refresh" onClick={() => void run(() => load(access))}>
              <RefreshCw size={15}/>{t('به‌روزرسانی', 'Refresh')}
            </button>
          </div>
          <small>{t('کاربر', 'Owner')} <bdi>{email || access.actor.userId}</bdi></small>
          {access.actor.workspaceIds.length > 1 ?
            <select aria-label={t('فضا', 'Workspace')} disabled={busy} value={access.workspaceId}
              onChange={e => { const workspaceId = e.target.value; void run(() => load({ ...access, workspaceId })) }}>
              {access.actor.workspaceIds.map(id => <option key={id}>{id}</option>)}
            </select> : <small>{t('شناسهٔ فضا', 'Workspace ID')} <bdi>{access.workspaceId}</bdi></small>}
        </div>
        {cloud && <>
          {remote.length === 0 && <small>{t('هنوز کار یا خرید ابری نداری.', 'No cloud tasks or expenses yet.')}</small>}
          <div className="cloud-list">
            {remote.map(r => <div key={r.kind + r.id} data-testid={r.kind === 'task' ? 'cloud-task' : 'cloud-expense'}
              className={r.kind === 'task' ? 'cloud-task' : undefined}>
              <strong dir="auto">{String(r.value?.title ?? r.value?.description ?? t('خرید', 'Expense'))}</strong>
              {r.kind === 'task' ? slots.get(r.id)?.map(slot => {
                const done = slot.value?.state === 'done'
                const date = [slot.value?.plannedDate, slot.value?.plannedTime].join(' ').trim()
                const Icon = done ? CircleCheck : Circle
                return <button key={slot.id} type="button" className="cloud-slot" data-testid="cloud-task-toggle"
                  aria-label={[t('انجام شد', 'Completed'), r.value?.title, date].join(' · ')} aria-pressed={done}
                  disabled={busy || !!job || !canToggle} onClick={e => {
                    if (e.detail <= 1) void run(() => changeTask(slot.id))
                  }}>
                  <Icon size={18}/>{done ? t('انجام شد', 'Done') : t('باز', 'Open')} <bdi>{date}</bdi>
                </button>
              }) : <small>{String(r.value?.businessDate) + ' · ' + (amounts.has(r.id) ? price(amounts.get(r.id)!) : '—')}</small>}
            </div>)}
          </div>
          {job && slots.size > 0 && <small>{t('برای تغییر وضعیت کارها، انتقال را تمام یا لغو کن.',
            'Finish or cancel the transfer before updating cloud tasks.')}</small>}
          {!supported && <small>{t('انتقال در این نسخهٔ سرور در دسترس نیست.', 'Transfer unavailable on this server version.')}</small>}
          {supported && !job && (guest.tasks.length > tasks.length || guest.entries.length > expenses.length) &&
            <small>{t('کارهای انجام‌شده، خریدهای اصلاح‌شده، عنوان‌های بلند و خریدهای قدیمی با زمان نامشخص فقط محلی می‌مانند.',
              'Completed tasks, corrected expenses, long titles and older expenses without a matching timestamp stay local.')}</small>}
          {supported && !job && local.length > 0 && <>
            <h3>{t('انتخاب از این مرورگر', 'Choose from this browser')}</h3>
            <small>{t('کارهای باز و خریدهای تأییدشده قابل انتقال‌اند. حساب و دستهٔ خریدها هم بررسی می‌شوند. پیش‌نمایش فقط شناسه‌ها و اثر انگشت داده‌ها را می‌فرستد.',
              'Choose open tasks and confirmed expenses, including their accounts and categories. Preview sends IDs and fingerprints without content.')}</small>
            <div className="cloud-list">
              {local.map(item => <label key={item.id}>
                <input type="checkbox" checked={ids.includes(item.id)} disabled={busy}
                  onChange={e => { const chosen = new Set(ids); if (e.target.checked) chosen.add(item.id)
                    else chosen.delete(item.id); setSelected(chosen) }}/>
                <span><strong dir="auto">{item.title}</strong><small>{item.detail}</small></span>
              </label>)}
            </div>
            <button className="primary" disabled={busy || !ids.length || ids.length > 245} data-testid="cloud-preview"
              onClick={() => void run(async () => {
                const data = await refresh(api, access)
                setCloud(data)
                const next = await preview(api, access, data, await fresh(), ids)
                setJob(next); setMerge(next.plan.revision !== '0' || next.plan.items.some(i => i.classification !== 'new'))
                setSkip(new Set())
              })}>{t('پیش‌نمایش انتقال', 'Preview transfer')} ({ids.length})</button>
            {ids.length > 245 && <small>{t('حداکثر ۲۴۵ مورد انتخاب کن.', 'Choose at most 245 records per review.')}</small>}
          </>}
          {job && <>
            <h3>{t('بازبینی انتقال', 'Review transfer')}</h3>
            {!job.approved && <>
              <select aria-label={t('روش انتقال', 'Transfer mode')} value={merge ? 'merge' : 'transfer'}
                disabled={busy || job.plan.revision !== '0' || job.plan.items.some(i => i.classification !== 'new')}
                onChange={e => setMerge(e.target.value === 'merge')}>
                <option value="transfer">{t('انتقال به فضای خالی', 'Transfer to empty workspace')}</option>
                <option value="merge">{t('ادغام انتخابی', 'Selective merge')}</option>
              </select>
              <div className="cloud-list">
                {reviewRows.map(({command: c}, i) => {
                  const { sourceId, classification } = job.plan.items[i]
                  const choice = action(sourceId, classification)
                  const disabled = !['new', 'possibleDuplicate'].includes(classification)
                  const summary = c.type === 'CreateTask' ? [c.payload.title, c.payload.dueDate, c.payload.dueTime].join(' ')
                    : c.type === 'CreateAccount' ? [c.payload.name,
                      c.payload.openingAmount ? price(c.payload.openingAmount) : '', c.payload.openingDate,
                      c.payload.unknownPolicy, c.payload.negativePolicy].join(' ')
                    : [c.payload.description, price(c.payload.amount), localDay(new Date(c.payload.occurredAt), c.payload.timeZone)].join(' ')
                  return <label key={sourceId}>
                    {merge && <input type="checkbox" disabled={busy || disabled} checked={choice !== 'skip'}
                      onChange={e => { const next = new Set(skip); if (e.target.checked) next.delete(sourceId)
                        else next.add(sourceId); setSkip(next) }}/>}
                    <span><strong dir="auto">{summary}</strong><small>{disabled ? t('تعارض، منتقل نمی‌شود', 'Conflict, excluded')
                      : choice === 'link' ? t('پیوند به نسخهٔ قبلی', 'Link existing')
                        : choice === 'create' ? t('ایجاد', 'Create') : t('نادیده گرفتن', 'Skip')}</small></span>
                  </label>
                })}
              </div>
              <small>{t('حساب و دستهٔ وابسته باید انتخاب شوند. اطلاعات محلی پس از انتقال حفظ می‌شود.',
                'Keep the linked account and category selected. Local records stay intact.')}</small>
            </>}
            {warning && <p role="alert" ref={alert} tabIndex={-1} className="err">{warning.warning.code === 'balance.unknown'
              ? t('موجودی حساب مشخص نیست. این خرید ثبت شود؟', 'Account balance is unknown. Record this expense?')
              : t('موجودی حساب منفی می‌شود. این خرید ثبت شود؟', 'This expense makes the balance negative. Continue?')}
              {' '}{reviewRows.filter(r => r.command.entityId === warning.sourceId).map(({command: c}) =>
                c.type === 'RecordExpense' && <bdi key={c.entityId}>{c.payload.description} · {price(c.payload.amount)}</bdi>)}</p>}
            {reviewRows.length === 0 && <small>{t('انتخاب محلی تغییر کرده است.', 'Local selection changed.')}</small>}
            <button className="primary" onClick={() => void run(transfer)}
              disabled={busy || (!job.approved && !reviewRows.length)} data-testid={warning ? 'cloud-warning-confirm' : job.approved ? 'cloud-resume' : 'cloud-approve'}>
              {warning ? t('تأیید هشدار و ثبت', 'Accept warning and record')
                : job.approved ? t('بررسی وضعیت و ادامه', 'Check status and resume')
                  : t('تأیید و انتقال', 'Approve transfer')}
            </button>
            <button className="subtle" disabled={busy} data-testid="cloud-cancel" onClick={() => void run(async () => {
              await cancel(api, access, guest.space.id, job)
              setJob(undefined); setWarning(undefined)
            })}>{t('لغو انتقال', 'Cancel transfer')}</button>
          </>}
        </>}
        <button className="subtle" disabled={busy} data-testid="cloud-logout" onClick={() => void run(async () => {
          await api.call('auth/logout', {})
          channel.current?.postMessage('logout')
          clear()
          await forget(access.actor)
        })}><LogOut size={15}/>{t('خروج از حساب', 'Sign out')}</button>
      </>}
    </div>
  </dialog>
}
