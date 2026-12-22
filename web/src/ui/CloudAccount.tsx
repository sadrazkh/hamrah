import { CloudToday } from './CloudToday'
import { ClosureExperiment } from './ClosureExperiment'
import { CloudWriting } from './CloudWriting'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TelegramLink } from './TelegramLink'
import { Cloud, RefreshCw, X, LogOut } from 'lucide-react'
import { configureSync, disablePeriodic, wakeOnReconnect } from '../sync/background'
import { CloudOutbox } from './CloudOutbox'
import { discard, drain, enqueue, grant, offlineView, pending, permission, reapply, renew, revoke, type Pending } from '../sync/outbox'
import { CloudTasks } from './CloudTasks'
import { DueReminders } from './DueReminders'
import { DueAlerts } from './DueAlerts'
import { cloudDueScope } from '../finance/due-alerts'
import { openDues } from '../sync/cloud-dues'
import { CloudProjects } from './CloudProjects'
import { CloudPlanning } from './CloudPlanning'
import { CloudRoutines } from './CloudRoutines'
import { routineCommands } from '../sync/routines'
import { CloudFinance } from './CloudFinance'
import { localDay } from '../planning/calendar'
import { subscribeHints, type HintSignal } from '../sync/hintSubscription'
import { listenForeground } from '../sync/foreground'
import {
  Api, Problem, cancel, eligible, forget, guestPlans, preview, queued, refresh, retireTransfer, sources, upload,
  type Session, type Access, type CloudData, type Guest, type Job, type Warning,
} from '../sync/cloud'
import './cloud.css'

type Props = {
  guest: Guest; fresh: () => Promise<Guest>; t: (fa: string, en: string) => string
  price: (value: string) => string
}

function AccountDueAlerts({access, cloud, expires, t, canEdit}: {
  access: Access; cloud: CloudData; expires?: number; canEdit: boolean; t: Props['t']
}) {
  const slots = useMemo(() => openDues(cloud).map(due =>
    ({id: due.id, day: due.day, version: cloud.epoch + '/1'})), [cloud])
  const sessionEnd = access.actor.expiresAt ? Date.parse(access.actor.expiresAt) : Infinity
  const deadline = Math.min(sessionEnd, expires ?? Infinity)
  const scope = cloudDueScope(access.actor.userId, access.workspaceId)
  if (access.actor.deviceId !== cloud.deviceId || access.workspaceId !== cloud.workspaceId ||
      !access.actor.workspaceIds.includes(access.workspaceId)) return null
  return <DueAlerts key={scope} scope={scope} slots={slots} expires={deadline} t={t} canEdit={canEdit}/>
}

export function CloudAccount(props: Props) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  const label = props.t('حساب ابری', 'Cloud account')
  return <>
    <button ref={trigger} className="cloud-open" data-testid="cloud-open" aria-label={label} onClick={() => setOpen(true)}>
      <Cloud size={18}/><span>{label}</span>
    </button>
    {open && createPortal(<AccountDialog {...props} close={close} />, document.body)}
  </>
}

const accounts = 'hamrah-account'
function AccountDialog({ guest, fresh, t, price, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const api = useRef(new Api()).current
  const channel = useRef<BroadcastChannel>(undefined)
  const active = useRef(false)
  const requestForeground = useRef<() => void>(undefined)
  const [liveEnabled, setLiveEnabled] = useState(false)
  const retrySession = useRef(false)
  const nextPull = useRef(0)
  const failures = useRef(0)
  const [delayed, setDelayed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<'login' | 'register'>('login')
  const [identifier, setIdentifier] = useState('')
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
  const [allowPlans,setAllowPlans]=useState(false)
  const [closureAllowed, allowClosure] = useState(false)
  const [supported, setSupported] = useState(false)
  const [commands, setCommands] = useState<readonly string[]>([])
  const [outbox, setOutbox] = useState<Pending[]>([])
  const [background, setBackground] = useState(false)
  const [expires, setExpires] = useState(0)
  const [disconnected, disconnect] = useState(!navigator.onLine)
  const offline = disconnected && !!expires
  const clear = () => {
    setLiveEnabled(false); setBackground(false); setExpires(0); setCommands([]); setOutbox([])
    disconnect(!navigator.onLine)
    retrySession.current = false; setDelayed(false)
    setAccess(undefined); setCloud(undefined); setJob(undefined); setWarning(undefined)
    setSelected(undefined); setNotice(''); setForm('login'); setIdentifier('')
  }
  const closeExpired = useEffectEvent(() => {
    if (expires && Date.now() >= expires) {
      if (disconnected) clear()
      setExpires(0)
    }
  })
  useEffect(() => {
    const lose = () => disconnect(true)
    window.addEventListener('offline', lose)
    const timer = expires ? window.setTimeout(closeExpired, Math.max(0,expires - Date.now())) : undefined
    return () => { window.removeEventListener('offline', lose); window.clearTimeout(timer) }
  }, [expires])
  async function sync(next: Access, enabled: readonly string[]) {
    const source = guest.space.id
    const data = await refresh(api,next)
    const saved = await renew(next,source,enabled)
    disconnect(false)
    setCloud(data)
    setExpires(saved?.until ?? 0)
    setBackground(!!saved?.background)
    try {
      setCloud(await drain(api,next,source,data,enabled))
    } finally { setOutbox(await pending(next)) }
  }
  async function load(next: Access) {
    retrySession.current = false
    allowClosure(false)
    setAccess(next); setCloud(undefined); setSupported(false); setWarning(undefined); setJob(undefined)
    const capabilities = await api.call<{
      experimentalAccountSuspension?:boolean; liveEnabled?:boolean; supportedSchemas: number[]; guestImport?: {kinds?:string[]}; supportedCommands?: string[]
    }>('capabilities')
    setLiveEnabled(capabilities.liveEnabled===true)
    setAllowPlans(capabilities.guestImport?.kinds?.includes('due_plan')===true)
    allowClosure(capabilities.experimentalAccountSuspension===true)
    setSupported(capabilities.supportedSchemas.includes(1) && !!capabilities.guestImport)
    const enabled = capabilities.supportedSchemas.includes(1) ? capabilities.supportedCommands ?? [] : []
    setCommands(enabled)
    await sync(next,enabled)
    setDelayed(false)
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
      if (e instanceof Problem && [401,403].includes(e.status)) await revoke().catch(() => {})
      if (e instanceof TypeError || e instanceof DOMException && e.name === 'TimeoutError') disconnect(true)
      if (automatic && !(e instanceof Problem && [401, 403].includes(e.status))) {
        setDelayed(true)
        const delay = e instanceof Problem && e.status === 429 ? 60_000
          : Math.min(120_000, 5_000 * 2 ** failures.current++)
        nextPull.current = Date.now() + delay + Math.random() * 1000
      } else if (e instanceof Problem && e.status === 401) {
        clear()
        setError(authenticated
          ? t('نشست تغییر کرده یا پایان یافته. دوباره وارد شو.', 'Session changed or expired. Sign in again.')
          : t('نام کاربری یا رمز عبور درست نیست.', 'Check your username or email and password.'))
      } else {
        if (job && access) setJob(await queued(access, guest.space.id).catch(() => job))
        if (e instanceof Problem && e.message === 'username.unavailable') {
          setError(t('این نام کاربری در دسترس نیست. نام دیگری انتخاب کن یا وارد شو.',
            'That username is unavailable. Try another or sign in.'))
        } else if (e instanceof Problem && !authenticated && e.message === 'input.invalid') {
          setError(t('نام کاربری و طول رمز عبور را بررسی کن.', 'Check your username and password length.'))
        } else if (e instanceof Problem && e.message === 'guest.balance_review' && e.details?.reviewToken) {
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
    let actor: Session
    try {
      actor = await api.call<Session>('auth/session')
    } catch (e) {
      if (e instanceof Problem && e.status === 401) {
        retrySession.current = false
        await revoke()
        return
      }
      if (!(e instanceof TypeError || e instanceof DOMException && e.name === 'TimeoutError')) throw e
      const cached = await offlineView(guest.space.id)
      if (!cached) throw e
      setAccess(cached.access); setCommands(cached.commands); setExpires(cached.until); setCloud(cached.cloud)
      setBackground(!!cached.background)
      setOutbox(await pending(cached.access))
      await restore(cached.access)
      disconnect(true)
      return
    }
    retrySession.current = false
    const saved = await permission()
    const workspaceId = saved && actor.workspaceIds.includes(saved.access.workspaceId) &&
      actor.userId === saved.access.actor.userId && actor.sessionId === saved.access.actor.sessionId ?
      saved.access.workspaceId : actor.workspaceIds[0]
    const next = { actor, workspaceId }
    if (!await permission(next)) await revoke()
    await load(next)
  }
  const foreground = useEffectEvent(() => {
    if (active.current || (job && !disconnected) || Date.now() < nextPull.current) return
    if (access) {
      void run(async () => {
        if (!cloud || disconnected) await load(access)
        else {
          await sync(access,commands)
          if (await queued(access, guest.space.id)) await restore(access)
        }
      }, true, true)
    } else if (retrySession.current && !identifier && form === 'login') void run(openSession, false, true)
  })
  useEffect(() => listenForeground(foreground, document, window, schedule => {
    requestForeground.current = schedule
  }), [])
  const handleHint = useEffectEvent((workspaceId: string, sessionId: string, signal: HintSignal) => {
    if (!liveEnabled || disconnected || access?.workspaceId !== workspaceId ||
        access.actor.sessionId !== sessionId) return
    if (!cloud || signal.type==='connected' || signal.hint.epoch!==cloud.epoch ||
        BigInt(signal.hint.latestRevision)>BigInt(cloud.revision)) requestForeground.current?.()
  })
  const liveWorkspace = access?.workspaceId
  const liveSession = access?.actor.sessionId
  useEffect(() => {
    if (!liveEnabled || !liveWorkspace || !liveSession || disconnected) return
    return subscribeHints(liveWorkspace, signal => handleHint(liveWorkspace, liveSession, signal))
  }, [liveEnabled,liveWorkspace,liveSession,disconnected])
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    heading.current?.focus()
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
  const plans=useMemo(()=>guestPlans(guest),[guest])
  const planLabel=(id:string)=>{
    const plan=plans.find(p=>p.planId===id)
    if(!plan)return ''
    return [plan.title,price(plan.irr),...plan.slots.map(slot=>{
      const state=slot.state==='paid'?t('پرداخت‌شده','Paid'):slot.state==='open'?t('باز','Open'):t('لغوشده','Cancelled')
      return slot.day+' '+state
    })].join(' · ')
  }
  const local = [
    ...(allowPlans?plans.map(p=>({id:p.planId,title:t('برنامهٔ پرداخت','Payment schedule'),detail:planLabel(p.planId)})):[]),
    ...tasks.map(task => ({
      id: task.id, title: task.title, detail: task.dueDate + ' ' + task.dueTime,
    })),
    ...expenses.map(e => ({
      id: e.root, title: e.title, detail: e.businessDate + ' · ' + price(e.irr),
    })),
  ]
  const ids = local.map(r => r.id).filter(id => selected ? selected.has(id) : !plans.some(p=>p.planId===id))
  const missingPurchase=plans.some(p=>ids.includes(p.planId) && p.slots.some(s=>s.paymentId && !ids.includes(s.paymentId)))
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
  function dismiss() {
    dialog.current?.close()
    close()
  }
  return <dialog className="cloud-panel" ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) dismiss() }}
    aria-label={label}>
    <div className="row">
      <h2 ref={heading} tabIndex={-1}><Cloud size={21}/>{label}</h2>
      <button className="icon" aria-label={t('بستن', 'Close')} onClick={dismiss} disabled={busy}><X size={20}/></button>
    </div>
    <div className="cloud-body">
      {busy && <p role="status">{t('در حال بررسی…', 'Working…')}</p>}
      {delayed && <p role="status" data-testid="cloud-delayed">{t('به‌روزرسانی انجام نشد. ممکن است اطلاعات قدیمی باشد.',
        'Refresh delayed. Displayed data may be out of date.')}</p>}
      {error && <p role="alert" className="err">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {import.meta.env.DEV && !disconnected && <ClosureExperiment
        {...{api,access,busy,run,t}} enabled={closureAllowed} stop={async()=>{
          await revoke()
          await disablePeriodic()
          channel.current?.postMessage('logout')
          clear()
          if(access)await forget(access.actor)
        }}/>}
      {!access ? <>
        <p>{t('ورود اختیاری است. داده‌های مهمان فقط با تأیید جداگانه منتقل می‌شوند.',
          'Sign-in is optional. Moving guest data requires separate approval.')}</p>
        <form className="cloud-stack" key={form} onSubmit={event => {
          event.preventDefault()
          const fields = new FormData(event.currentTarget)
          const name = identifier.trim()
          const password = String(fields.get('password'))
          const legacy = form === 'login' && name.includes('@')
          if (!legacy && !/^[A-Za-z0-9_]{3,32}$/.test(name)) {
            setError(t('نام کاربری باید ۳ تا ۳۲ نویسه و شامل حروف انگلیسی، عدد یا زیرخط باشد.',
              'Use 3–32 English letters, digits or underscores for your username.'))
            return
          }
          void run(async () => {
            if (form === 'register') {
              await api.call('auth/register', { username: name, password })
              setForm('login')
            }
            const identity = legacy ? { email: name } : { username: name }
            const actor = await api.call<Session>('auth/login', { ...identity, password, channel: 'web' })
            await revoke()
            channel.current?.postMessage('login')
            await load({ actor, workspaceId: actor.workspaceIds[0] })
          }, false)
        }}>
          <label>{form === 'register' ? t('نام کاربری', 'Username') : t('نام کاربری یا ایمیل قبلی', 'Username or existing email')}
            <input data-testid="cloud-username" dir="ltr" type="text" name="username" autoComplete="username"
              autoCapitalize="none" spellCheck={false} required readOnly={busy}
              value={identifier} onChange={e => setIdentifier(e.target.value)}/>
          </label>
          {form === 'register' && <small>{t('۳ تا ۳۲ نویسه از حروف انگلیسی، عدد و زیرخط. بزرگی و کوچکی حروف تفاوتی ندارد.',
            'Use 3–32 English letters, digits or underscores. Usernames are case-insensitive.')}</small>}
          <label>{t('رمز عبور', 'Password')}
            <input dir="ltr" type="password" data-testid="cloud-password" minLength={15} maxLength={128}
              autoComplete={form === 'register' ? 'new-password' : 'current-password'} readOnly={busy} required name="password"/>
            <small>{t('۱۵ تا ۱۲۸ نویسه', '15–128 characters')}</small>
          </label>
          {form === 'register' && <small>{t('رمز را در جای امنی نگه دار. بازیابی رمز برای حساب بدون ایمیل فعلاً ممکن نیست.',
            'Save your password securely. Password recovery is unavailable for username-only accounts.')}</small>}
          <button type="submit" className="primary" disabled={busy}
            data-testid={form === 'login' ? 'cloud-login' : 'cloud-complete'}>
            {form === 'login' ? t('ورود', 'Sign in') : t('ساخت حساب و ورود', 'Create account and sign in')}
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
          <small>{t('کاربر', 'Owner')} <bdi>{identifier || access.actor.userId}</bdi></small>
          {access.actor.workspaceIds.length > 1 ?
            <select aria-label={t('فضا', 'Workspace')} disabled={busy || disconnected} value={access.workspaceId}
              onChange={e => { const workspaceId = e.target.value; void run(async () => {
                await revoke()
                await disablePeriodic()
                setExpires(0); setBackground(false)
                channel.current?.postMessage('revoke')
                await load({ ...access, workspaceId })
              }) }}>
              {access.actor.workspaceIds.map(id => <option key={id}>{id}</option>)}
            </select> : <small>{t('شناسهٔ فضا', 'Workspace ID')} <bdi>{access.workspaceId}</bdi></small>}
        </div>
        {cloud && <>
          <label className="row"><input type="checkbox" data-testid="cloud-offline-enable"
            checked={!!expires} disabled={busy || (disconnected && !expires)}
            onChange={event => {
              const enabled = event.target.checked
              void run(async () => {
                if (enabled) {
                  setExpires(await grant(access,guest.space.id,commands))
                  setBackground(false)
                }
                else {
                  await revoke()
                  await disablePeriodic()
                  setBackground(false)
                  setExpires(0)
                  if (disconnected) clear()
                  channel.current?.postMessage('revoke')
                }
              }, enabled)
            }}/>{t('دسترسی آفلاین در این مرورگر', 'Allow offline access on this browser')}</label>
          <small>{t('تا ۳۰ دقیقه پس از دریافت، افراد این پروفایل می‌توانند اطلاعات ذخیره‌شده را ببینند. تغییر کارها پس از اتصال ارسال می‌شود.',
            'This profile can view the saved copy for up to 30 minutes after refresh. Offline task changes send on reconnect.')}</small>
          {!!expires && <>
            <label className="row"><input type="checkbox" data-testid="cloud-background"
              checked={background} disabled={busy || (disconnected && !background)}
              onChange={event => {
                const enabled = event.target.checked
                void run(async () => {
                  const granted = await configureSync(access,guest.space.id,enabled)
                  setBackground(granted)
                  if (enabled && !granted) setNotice(t('مجوز مرورگر، پشتیبانی برنامه یا تنظیم قفل اجازه نمی‌دهد. همگام‌سازی در برنامه ادامه دارد.',
                    'Browser access, support or app lock prevents background sync. Foreground sync remains available.'))
                }, enabled)
              }}/>{t('همگام‌سازی پس‌زمینه در صورت پشتیبانی مرورگر','Allow background sync when supported')}</label>
            <small>{t('در بازهٔ دسترسی آفلاین، حتی با بسته بودن برنامه، تغییرات را دریافت و ویرایش کارها را ارسال می‌کند. با فعال شدن قفل برنامه متوقف می‌شود.',
              'While offline access is valid, the browser may pull changes and send task edits with the app closed. App lock pauses this.')}</small>
          </>}
          {offline && <p role="status" data-testid="cloud-offline">{t('آفلاین · دادهٔ ذخیره‌شده', 'Offline · saved copy')}</p>}
          {(!disconnected || offline) && <CloudToday {...{api,access,cloud,offline,expires,t}}/>}
          {commands.includes('writing.edit') && (!disconnected || offline) && <CloudWriting key={[access.actor.sessionId,access.workspaceId,cloud.epoch].join('/')} {...{api,access,cloud,guest,fresh,offline,busy,expires,t,run}}/>}
          <CloudOutbox cloud={cloud} items={outbox} busy={busy || !!job} offline={disconnected} t={t}
            decide={(item,keep) => void run(async () => {
              try {
                if (keep) {
                  await reapply(access,cloud,guest.space.id,item)
                  await sync(access,commands)
                } else await discard(access,item)
              } finally { setOutbox(await pending(access)) }
            }, keep)}/>
          <h3>{t('کارهای ابری', 'Cloud tasks')}</h3>
          <DueReminders access={access} cloud={cloud} t={t} expires={disconnected ? expires : undefined}/>
          {!disconnected && <CloudPlanning key={'plan/'+access.actor.userId+'/'+access.workspaceId+'/'+cloud.epoch}
            {...{api,access,cloud,source:guest.space.id,commands,busy,blocked:!!job||!!outbox.length,
              run,setCloud,setError,setNotice,t,price}}/>}
          {offline && commands.includes('CreateProject') &&
            <CloudProjects key={[access.actor.userId,access.workspaceId,cloud.epoch].join('/')}
              cloud={cloud} t={t} commands={commands} disabled={busy || !!job || !!outbox.length}
              stage={target=>void run(async()=>{
                try {
                  await enqueue(access,cloud,guest.space.id,target)
                  await wakeOnReconnect(access,guest.space.id).catch(()=>{})
                } finally { setOutbox(await pending(access)) }
              },false)}/>}
          {offline && routineCommands.some(type => commands.includes(type)) &&
            <CloudRoutines key={'routines/'+access.actor.userId+'/'+access.workspaceId+'/'+cloud.epoch}
              cloud={cloud} t={t} commands={commands}/>}
          {![...cloud.rows.values()].some(r => r.kind === 'task') &&
            <small>{t('هنوز کار ابری نداری.', 'No cloud tasks yet.')}</small>}
          <CloudTasks key={access.actor.userId + '/' + access.workspaceId}
            offline={offline} outbox={outbox} stage={target => void run(async () => {
              try {
                await enqueue(access,cloud,guest.space.id,target)
                await wakeOnReconnect(access,guest.space.id).catch(() => {})
              } finally { setOutbox(await pending(access)) }
            },false)}
            {...{ api, access, cloud, busy, blocked: !!job || (disconnected && !offline), commands, source: guest.space.id,
              run, setCloud, setError, setNotice, t }}/>
          {commands.includes('SettleDue') && <AccountDueAlerts
            access={access} cloud={cloud} expires={disconnected ? expires ?? 0 : undefined}
            canEdit={!busy} t={t}/>}
          <CloudFinance key={'ledger/' + access.actor.userId + '/' + access.workspaceId}
            offline={offline}
            run={action => run(async () => {
              if (offline && !(await permission(access))) throw Error('offline.expired')
              await action()
            },!offline)}
            {...{ api, access, cloud, busy, blocked: !!job || (disconnected && !offline), commands, source: guest.space.id,
              setCloud, setError, setNotice, t, price }}/>
          {!supported && <small>{t('انتقال در این نسخهٔ سرور در دسترس نیست.', 'Transfer unavailable on this server version.')}</small>}
          {supported && !job && (guest.tasks.length > tasks.length || guest.entries.length > expenses.length) &&
            <small>{t('کارهای انجام‌شده، خریدهای اصلاح‌شده، عنوان‌های بلند و خریدهای قدیمی با زمان نامشخص فقط محلی می‌مانند.',
              'Completed tasks, corrected expenses, long titles and older expenses without a matching timestamp stay local.')}</small>}
          {supported && !job && !disconnected && !outbox.length && local.length > 0 && <>
            <h3>{t('انتخاب از این مرورگر', 'Choose from this browser')}</h3>
            <small>{t('کارهای باز و خریدهای تأییدشده قابل انتقال‌اند. حساب و دستهٔ خریدها هم بررسی می‌شوند. پیش‌نمایش فقط شناسه‌ها و اثر انگشت داده‌ها را می‌فرستد.',
              'Choose open tasks and confirmed expenses, including their accounts and categories. Preview sends IDs and fingerprints without content.')}</small>
            {allowPlans && plans.length>0 && <small>{t('برنامه‌ها اختیاری‌اند. خرج مربوط به هر نوبت پرداخت‌شده را هم انتخاب کن.',
              'Schedules are optional. Select the expense for every paid date too.')}</small>}
            <div className="cloud-list">
              {local.map(item => <label key={item.id}>
                <input type="checkbox" checked={ids.includes(item.id)} disabled={busy}
                  onChange={e => { const chosen = new Set(ids); if (e.target.checked) chosen.add(item.id)
                    else chosen.delete(item.id); setSelected(chosen) }}/>
                <span><strong dir="auto">{item.title}</strong><small>{item.detail}</small></span>
              </label>)}
            </div>
            {missingPurchase && <small role="alert">{t('خرج مرتبط انتخاب نشده است.','A linked expense is missing.')}</small>}
            <button className="primary" disabled={busy || missingPurchase || !ids.length || ids.length > 245} data-testid="cloud-preview"
              onClick={() => void run(async () => {
                const data = await refresh(api, access)
                setCloud(data)
                const next = await preview(api, access, data, await fresh(), ids)
                setJob(next); setMerge(next.plan.revision !== '0' || next.plan.items.some(i => i.classification !== 'new'))
                setSkip(new Set())
              })}>{t('پیش‌نمایش انتقال', 'Preview transfer')} ({ids.length})</button>
            {ids.length > 245 && <small>{t('حداکثر ۲۴۵ مورد انتخاب کن.', 'Choose at most 245 records per review.')}</small>}
          </>}
          {job && job.prepared.preview.epoch !== cloud.epoch && <section className="cloud-stack" data-testid="transfer-recovery">
            <h3>{t('انتقال حل‌نشده', 'Unresolved transfer')}</h3>
            <p>{t('نسخهٔ سرور تغییر کرده است. قبل از کنار گذاشتن انتقال، حساب را بررسی کن. اطلاعات مهمان حفظ می‌شود.',
              'The server was restored. Review the account before retiring this transfer. Guest records stay on this device.')}</p>
            <button disabled={busy || disconnected} onClick={() => void run(async () => {
              await retireTransfer(api,access,guest.space.id,job,cloud)
              setJob(undefined); setWarning(undefined); setSelected(new Set())
            })}>{t('بررسی کردم، انتقال را بدون ارسال کنار بگذار','Reviewed, retire transfer without sending')}</button>
          </section>}
          {job && job.prepared.preview.epoch === cloud.epoch && <>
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
                  const summary = c.type === 'ImportDuePlan' ? planLabel(sourceId)
                    : c.type === 'CreateTask' ? [c.payload.title, c.payload.dueDate, c.payload.dueTime].join(' ')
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
        {!disconnected && <TelegramLink key={access.actor.sessionId} access={access} api={api} t={t}/>}
        {disconnected && <small id="cloud-logout-offline">{expires
          ? t('برای خروج از حساب به اینترنت وصل شو. برای قطع دسترسی ذخیره‌شده و همگام‌سازی پس‌زمینه همین حالا «دسترسی آفلاین در این مرورگر» را خاموش کن.',
            'Reconnect to sign out. To stop cached access and background sync now, turn off “Allow offline access on this browser”.')
          : t('برای خروج از حساب به اینترنت وصل شو.', 'Reconnect to sign out.')}</small>}
        <button className="subtle" disabled={busy || disconnected} data-testid="cloud-logout"
          aria-describedby={disconnected ? 'cloud-logout-offline' : undefined} onClick={() => void run(async () => {
          await revoke()
          await disablePeriodic()
          setExpires(0)
          await api.call('auth/logout', {})
          channel.current?.postMessage('logout')
          clear()
          await forget(access.actor)
        })}><LogOut size={15}/>{t('خروج از حساب', 'Sign out')}</button>
      </>}
    </div>
  </dialog>
}
