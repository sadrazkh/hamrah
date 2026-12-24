import { AssistantStyle, assistantReply, useAssistantStyle } from './AssistantStyle'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  ArrowUp,
  CalendarDays,
  Check,
  CheckCheck,
  Circle,
  CircleCheckBig,
  Coffee,
  HardDrive,
  History,
  Languages,
  NotebookPen,
  Pencil,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react'
import { parse, unreadParts, type Draft } from '../assistant/parse'
import { offlineReady } from '../composition/offline'
import { question, type Selection } from '../confirmation/decision'
import {
  effective,
  money,
  paid,
  type Category,
  type Entry,
  type Unit,
  type Wallet as WalletName,
} from '../finance/money'
import { localDay, nextDay, validDay, validTask, type Task } from '../planning/calendar'
import { connect, execute, read, type Command } from '../storage/local'
import { uuid7 } from '../ids'
import { Privacy } from './Privacy'
import { BackupPanel } from './BackupPanel'
import { EraseGuest } from './EraseGuest'
import { StorageStatus } from './StorageStatus'
import { UpdateNotice } from './UpdateNotice'
import { carriedMessage } from '../composition/update'
import { askAfterSaving } from '../storage/persistence'
import { PrivateWriting } from './PrivateWriting'
import { GuestRoutines } from './GuestRoutines'
import { saveRoutines } from '../storage/local'
import { AccountPanel } from './AccountPanel'
import { Dues } from './Dues'
import { CloudAccount } from './CloudAccount'
import { DateField } from './DateField'
import { TaskPanel } from './TaskPanel'
import { CorrectionPanel } from './CorrectionPanel'

type Model = Awaited<ReturnType<typeof read>>
type DB = Awaited<ReturnType<typeof connect>>
const zone = 'Asia/Tehran'
const example = [
  '۲۵۰ برای قهوه دادم، فردا ساعت ۹ با سارا تماس بگیرم',
  'Spent 250 on coffee. Call Sara tomorrow at 9 am.',
]
const currentDay = () => localDay(new Date(), zone)
function initialLanguage() {
  try {
    return localStorage.getItem('hamrah-lang') === 'en'
  } catch {
    return false
  }
}

export function App() {
  const [en, setEnglish] = useState(initialLanguage)
  const assistantStyle = useAssistantStyle()
  const [today, setDay] = useState(currentDay)
  const [offline, setOffline] = useState(false)
  const [model, setModel] = useState<Model>()
  const [fatal, setFatal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(false)
  const [panel, setPanel] = useState<string>()
  const [message, setMessage] = useState(carriedMessage)
  const [manual, setManual] = useState(false)
  const [editor, setEditor] = useState<null | 'amount' | 'task' | 'purchase' | 'discard'>(null)
  const [editDraft, setEditDraft] = useState<Draft>()
  const [selection, setSelection] = useState<Selection>()
  const [typed, setTyped] = useState('')
  const [unit, setUnit] = useState<Unit>('toman')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const db = useRef<DB>(undefined)
  const channel = useRef<BroadcastChannel>(undefined)
  const pending = useRef(false)
  const focusAfterUpdate = useRef<string>(undefined)
  const latest = useRef<Model>(undefined)
  const [visited, setVisited] = useState(false)
  const [unsavedNote, setUnsavedNote] = useState(false)
  const [storageChecks, checkStorage] = useState(0)
  const lang = en ? 'en' : 'fa'
  const t = (fa: string, english: string) => (en ? english : fa)
  const n = (value: bigint | number) => value.toLocaleString(lang)
  const price = (irr: string | bigint) =>
    BigInt(irr) % 10n
      ? n(BigInt(irr)) + t(' ریال', ' rials')
      : n(BigInt(irr) / 10n) + t(' تومان', ' tomans')
  const calendar = (day: string, options: Intl.DateTimeFormatOptions) =>
    new Date(day + 'T12:00:00Z').toLocaleDateString(en ? 'en-US' : 'fa-IR', { timeZone: zone, ...options })
  // Name the year only when it is not the current one.
  const date = (day: string) => {
    const [year, current] = [day, today].map((value) => calendar(value, { year: 'numeric' }))
    return calendar(day, { weekday: 'long', month: 'long', day: 'numeric' }) +
      (year === current ? '' : t(' ', ', ') + year)
  }
  const relative = (day: string) =>
    day === today ? t('امروز', 'Today') : day === nextDay(today) ? t('فردا', 'Tomorrow') : date(day)
  const draft = model?.space.draft
  const p = draft?.purchase
  const task = draft?.task
  const entries = effective(model?.entries ?? [])
  const displayed = entries.filter((e) => history || e.businessDate === today)
    .sort((a, b) => b.businessDate.localeCompare(a.businessDate) || b.createdAt.localeCompare(a.createdAt))
  const expenses = displayed.filter((e) => !e.income)
  const incomes = displayed.filter((e) => e.income)
  const tasks = (model?.tasks ?? [])
    .filter((e) => history || e.dueDate === today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.dueTime.localeCompare(b.dueTime))
  const accountText = (k: WalletName) =>
    k === 'wallet' ? t('کیف پول', 'Wallet') : t('کارت بانکی', 'Bank card')
  const categoryText = (k: Category) =>
    k === 'food'
      ? t('خوراک', 'Food')
      : k === 'transport'
        ? t('رفت‌وآمد', 'Transport')
        : t('سایر', 'Other')
  const spent = !!p?.irr && validDay(p.businessDate)
  const planned = !!task && validTask(task)
  const warning = selection && model ? question(model.space, model.entries, selection) : null

  useEffect(() => {
    const target = focusAfterUpdate.current
    if (!target) return
    focusAfterUpdate.current = undefined
    ;(document.getElementById(target) ?? document.getElementById('notice'))?.focus()
  }, [model, editor, selection, panel])

  // Another tab or a finished write supplies a newer model. An open record form stays, because it checks its own
  // record. The review editor stays while its draft is the same.
  function show(next: Model) {
    const previous = latest.current
    if (previous?.space.id === next.space.id && next.space.version < previous.space.version) return
    latest.current = next
    setModel(next)
    setSelection(undefined)
    if (JSON.stringify(previous?.space.draft) !== JSON.stringify(next.space.draft)) setEditor(null)
  }

  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = en ? 'ltr' : 'rtl'
    try {
      localStorage.setItem('hamrah-lang', lang)
    } catch {
      /* session only */
    }
  }, [lang, en])

  useEffect(() => {
    let stop = false
    const refresh = async () => {
      setDay(currentDay())
      if (!db.current || stop || pending.current) return
      try {
        show(await read(db.current))
      } catch {
        setFatal(true)
      }
    }
    const ready = () => {
      void offlineReady()
        .then(setOffline)
        .catch(() => setOffline(false))
    }
    const visible = () => {
      if (!document.hidden) {
        setDay(currentDay())
        ready()
      }
    }
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('hamrah-guest')
      channel.current.onmessage = refresh
    }
    connect(() => setFatal(true))
      .then(async (conn) => {
        if (stop) return conn.close()
        db.current = conn
        await refresh()
        ready()
      })
      .catch(() => setFatal(true))
    const interval = setInterval(() => setDay(currentDay()), 60000)
    document.addEventListener('visibilitychange', visible)
    return () => {
      stop = true
      clearInterval(interval)
      channel.current?.close()
      db.current?.close()
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])

  async function run(cmd: Command, result = '') {
    if (pending.current || !model || !db.current || fatal) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await execute(db.current, model.space, cmd)
      channel.current?.postMessage('changed')
      const next = await read(db.current)
      if (cmd.kind === 'draft' || cmd.kind === 'confirm') {
        focusAfterUpdate.current = !next.space.draft ? 'message'
          : editor === 'amount' ? 'review-amount-button' : 'review-heading'
      }
      show(next)
      if (cmd.kind === 'draft' || cmd.kind === 'confirm') {
        setEditor(null)
        setManual(false)
      }
      if (['accounts', 'correct', 'deleteEntry', 'editTask', 'deleteTask'].includes(cmd.kind)) closePanel()
      setNotice(result)
      if (cmd.kind === 'draft') setMessage('')
      else void askAfterSaving().then(() => checkStorage((count) => count + 1))
      return true
    } catch (e) {
      const stale = e instanceof Error && e.message === 'stale'
      if (stale) show(await read(db.current))
      setError(stale ? 'stale' : 'write')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  // After a change that did not go through `run`. Other tabs read it too.
  async function reload() {
    channel.current?.postMessage('changed')
    show(await read(db.current!))
  }
  function openPanel(name: string) {
    setError('')
    setNotice('')
    setPanel(name)
  }
  // Return to the button that opened the form. When its row is gone, the saved message takes the focus.
  function closePanel() {
    if (panel) focusAfterUpdate.current = panel === 'settings' ? 'settings-button' : 'edit-' + panel
    setPanel(undefined)
  }
  function review(as?: 'task' | 'purchase' | 'income') {
    if (!message.trim()) return
    const proposal = parse(message.trim(), en, new Date(), zone, as)
    if (!proposal.purchase && !proposal.task) return setManual(true)
    void run({ kind: 'draft', draft: proposal })
  }
  function change(partial: Partial<Draft>) {
    if (!draft) return
    const updated = { ...draft, ...partial, version: draft.version + 1 }
    void run({ kind: 'draft', draft: updated.purchase || updated.task ? updated : undefined })
  }
  function chooseType(income: boolean) {
    if (!p || !!p.income === income) return
    const { income: _, ...rest } = p
    change({ purchase: { ...rest, category: 'other', ...(income && { income }) } })
  }
  function updateAmount(irr: string) {
    if (p) change({ purchase: { ...p, irr } })
  }
  function openEditor(kind: typeof editor) {
    setError('')
    setSelection(undefined)
    if (editor === 'amount' && kind === null) focusAfterUpdate.current = 'review-amount-button'
    setEditor(kind)
    setEditDraft(draft)
    if (kind === 'amount') {
      const rial = !!p?.irr && BigInt(p.irr) % 10n !== 0n
      setUnit(rial ? 'rial' : 'toman')
      setTyped(p?.irr ? String(BigInt(p.irr) / (rial ? 1n : 10n)) : '')
    }
  }
  function confirm(mode: Selection, approve = false) {
    if (!model) return
    const issue = question(model.space, model.entries, mode)
    if (issue && !approve) {
      focusAfterUpdate.current = 'balance-heading'
      return setSelection(mode)
    }
    void run(
      { kind: 'confirm', operationId: uuid7(), selection: mode, approve },
      mode === 'task' ? 'task' : mode === 'both' ? 'both' : p?.income ? 'income' : 'expense',
    )
  }
  const action = (id: string, label: string, onClick: () => void, style = 'subtle') => (
    <button className={style} type="button" disabled={busy} data-testid={id}
      id={id === 'manual' ? 'review-amount-button' : id === 'settings' ? 'settings-button' : undefined} onClick={onClick}>
      {label}
    </button>
  )
  const record = (e: Entry) => (
    <div className="record" key={e.id} data-testid={e.income ? 'income-row' : 'expense-row'} role="group"
      aria-label={(e.income ? t('درآمد', 'Income') : t('خرید', 'Expense')) + ' · ' + describeEntry(e)}>
      <span className={e.income ? 'tile' : 'tile amber'}>
        {e.income ? <ArrowDownToLine size={17} /> : <Wallet size={17} />}
      </span>
      <div className="grow">
        <strong dir="auto">{e.title}</strong>
        <small>
          {relative(e.businessDate)} · {accountText(e.wallet)}
          {e.version > 1 && ' · ' + t('اصلاح‌شده', 'Corrected')}
        </small>
      </div>
      <bdi>{price(e.irr)}</bdi>
      {free && (
        <button
          id={'edit-entry-' + e.root}
          data-testid="correct"
          className="icon"
          disabled={busy}
          aria-label={(e.income ? t('اصلاح درآمد', 'Correct income') : t('اصلاح خرید', 'Correct purchase')) + ' · ' + e.title}
          onClick={() => openPanel('entry-' + e.root)}
        >
          <Pencil size={15} />
        </button>
      )}
    </div>
  )
  const describe = (item: Task) => [item.title, relative(item.dueDate), item.dueTime].filter(Boolean).join(' · ')
  const taskState = (item: Task) => item.done ? t('انجام‌شده', 'Done')
    : item.dueDate < today ? t('عقب‌افتاده', 'Overdue') : t('انجام‌نشده', 'Open')
  const describeEntry = (e: Entry) => [e.title, price(e.irr), relative(e.businessDate), accountText(e.wallet),
    e.version > 1 && t('اصلاح‌شده', 'Corrected')].filter(Boolean).join(' · ')
  const openHistory = () => {
    setVisited(true)
    setHistory(true)
  }
  const free = !editor && !selection && !panel
  // A correction gives the entry a new ID. Its root stays.
  const corrected = panel?.startsWith('entry-') ? panel.slice(6) : undefined
  const editedTask = panel?.startsWith('task-') ? panel.slice(5) : undefined
  const remove = (kind: 'task' | 'purchase') => (
    <button
      className="icon"
      disabled={busy}
      onClick={() => openEditor('discard')}
      aria-label={t('کنار گذاشتن پیشنهادها', 'Dismiss suggestions') + ' · ' + (kind === 'task' ? task?.title : p?.title)}
      data-kind={kind}
    >
      <X size={17} />
    </button>
  )
  const unread = useMemo(() => draft ? unreadParts(draft) : [], [draft])
  const suggested = p?.suggestion ? BigInt(p.suggestion) : 0n
  // "250" often means 250 thousand. A number that already reaches a million does not.
  const choices = [suggested < 1_000_000n ? suggested * 1000n : 0n, suggested].filter(
    (value) => value > 0 && 'irr' in money(String(value), 'toman'),
  )
  const status = fatal
    ? t(
        'ذخیره‌سازی در دسترس نیست. متن را پیش از خروج کپی کن. پس از آزاد کردن فضا یا بستن تب‌های دیگر، صفحه را تازه کن.',
        'Storage unavailable. Copy your text before leaving. Free some space or close other tabs, then reload.',
      )
    : error === 'stale'
      ? t(
          'اطلاعات در تب دیگری تغییر کرد. دوباره بررسی کن.',
          'This changed in another tab. Please review again.',
        )
      : error === 'write'
        ? t(
            'نتیجهٔ ثبت را بررسی کن. اگر ذخیره نشده، فضای مرورگر را بررسی و دوباره تلاش کن.',
            'Check your saved items and available storage, then try again.',
          )
        : ''
  const saved = notice === 'both' || notice === 'task' || notice === 'expense' || notice === 'income'
  const success = saved ? assistantReply(assistantStyle.p, t, notice) : notice
  return (
    <>
      <header>
        <div className="wrap bar">
          <div className="brand">
            <img width="40" height="40" src="/mark.svg" alt="" />
            {t('همراه', 'Hamrah')}
          </div>
          <div className="tools">
            <span
              className="offline"
              data-testid={offline && model && !fatal ? 'offline-ready' : 'offline-pending'}
            >
              <HardDrive size={16} />
              {offline && model && !fatal
                ? t('آمادهٔ آفلاین', 'Offline ready')
                : t('مهمان محلی', 'Local guest')}
            </span>
            {model && !fatal && (
              <CloudAccount guest={model} fresh={() => read(db.current!)} t={t} price={price} />
            )}
            <button data-testid="lang" onClick={() => setEnglish(!en)}>
              <Languages size={17} />
              {t('English', 'فارسی')}
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        <UpdateNotice t={t} message={message} busy={busy} />
        <div className="intro">
          <h1>{t('امروز', 'Today')}</h1>
          <span>{date(today)}</span>
        </div>
        <div className="columns">
          <div className="assistant">
            {status && (
              <div role="alert" className="notice err">
                {status}
              </div>
            )}
            {success && (
              <div role="status" className="notice" id="notice" tabIndex={-1}>
                <CheckCheck size={20} />
                <bdi lang={!saved || assistantStyle.p.language === 'app' ? undefined : assistantStyle.p.language}>{success}</bdi>
                {' · '}{t('روی این دستگاه', 'On this device')}
              </div>
            )}
            {!draft ? (
              <section className="composer">
                <div className="sky" aria-hidden="true">
                  <div className="sun" />
                  <div className="hill one" />
                  <div className="hill two" />
                  <div className="hill three" />
                </div>
                <div className="eyebrow">
                  <Sparkles size={16} />
                  {t('دستیار من', 'My assistant')}
                </div>
                <AssistantStyle t={t} settings={assistantStyle} remaining={(model?.tasks ?? []).filter(x=>!x.done && x.dueDate===today).length}
                  overdue={(model?.tasks ?? []).filter(x=>!x.done && x.dueDate<today).length}/>
                <form
                  className="compose"
                  onSubmit={(e) => {
                    e.preventDefault()
                    review()
                  }}
                >
                  <textarea
                    id="message"
                    aria-label={t('پیام', 'Message')}
                    rows={3}
                    dir="auto"
                    maxLength={500}
                    value={message}
                    placeholder={t(
                      'مثلاً برای قهوه ۲۵۰ هزار تومان دادم…',
                      'I spent 250,000 tomans on coffee…',
                    )}
                    onChange={(e) => {
                      setMessage(e.target.value)
                      setManual(false)
                      setNotice('')
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) review()
                    }}
                  />
                  <div className="row">
                    {!assistantStyle.p.hideTools && <button
                      type="button"
                      className="subtle"
                      onClick={() => {
                        setMessage(example[+en])
                        setManual(false)
                        setNotice('')
                        document.getElementById('message')?.focus()
                      }}
                    >
                      <NotebookPen size={16} />
                      {t('پیام نمونه', 'Use example')}
                    </button>}
                    <button
                      className="primary"
                      data-testid="review"
                      disabled={!message.trim() || busy || !model || fatal}
                    >
                      {t('بررسی', 'Review')}
                      <ArrowUp size={18} />
                    </button>
                  </div>
                  {manual && (
                    <div className="manual">
                      <p>{t('این پیام را چطور ثبت کنم؟', 'How should I save this message?')}</p>
                      {action(
                        'as-purchase',
                        t('خرید', 'Expense'),
                        () => review('purchase'),
                        'secondary',
                      )}
                      {action('as-income', t('درآمد', 'Income'), () => review('income'), 'secondary')}
                      {action('as-task', t('کار', 'Task'), () => review('task'), 'secondary')}
                    </div>
                  )}
                </form>
              </section>
            ) : (
              <section className="review panel">
                <div className="row">
                  <h2 id="review-heading" tabIndex={-1}>
                    <Sparkles size={20} />
                    {t('بررسی پیشنهادها', 'Review suggestions')}
                  </h2>
                  {action('discard', t('لغو درخواست', 'Cancel request'), () => openEditor('discard'))}
                </div>
                <blockquote dir="auto">{draft.message}</blockquote>
                {unread.length > 0 && <p dir="auto" data-testid="unread">{t('این بخش خوانده نشد: ', 'Not read: ') + unread.join(' · ')}</p>}
                {p && (
                  <div className="item">
                    <div className="row">
                      <span className={p.income ? 'tile' : 'tile amber'}>
                        {p.income ? <ArrowDownToLine /> : <Coffee />}
                      </span>
                      <div className="grow">
                        <h3 dir="auto">{p.title}</h3>
                        <small>
                          {accountText(p.wallet)} · {p.income ? t('درآمد', 'Income') : categoryText(p.category)} ·{' '}
                          {validDay(p.businessDate) ? relative(p.businessDate) : t('روز نامشخص', 'No day yet')}
                        </small>
                      </div>
                      {!editor && !selection && (
                        <>
                          <button
                            className="icon"
                            aria-label={(p.income ? t('ویرایش درآمد', 'Edit income') : t('ویرایش خرید', 'Edit expense')) + ' · ' + p.title}
                            onClick={() => openEditor('purchase')}
                          >
                            <Pencil size={16} />
                          </button>
                          {remove('purchase')}
                        </>
                      )}
                    </div>
                    {!editor && !selection && (
                      <div className="choices" role="group" aria-label={t('نوع این مورد', 'Type of this item')}>
                        {([false, true] as const).map((income) => (
                          <button key={String(income)} type="button" disabled={busy} aria-pressed={!!p.income === income}
                            className={!!p.income === income ? 'secondary' : 'subtle'}
                            data-testid={income ? 'type-income' : 'type-expense'} onClick={() => chooseType(income)}>
                            {income ? t('درآمد', 'Income') : t('خرید', 'Expense')}
                          </button>
                        ))}
                      </div>
                    )}
                    {editor === 'purchase' && editDraft?.purchase && (
                      <form
                        className="fields"
                        onSubmit={(e) => {
                          e.preventDefault()
                          if (editDraft.purchase?.title.trim()) change({ purchase: editDraft.purchase })
                        }}
                      >
                        <label>
                          {p.income ? t('عنوان درآمد', 'Income title') : t('عنوان خرید', 'Expense title')}
                          <input
                            autoFocus
                            required
                            value={editDraft.purchase.title}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                purchase: { ...editDraft.purchase!, title: e.target.value },
                              })
                            }
                          />
                        </label>
                        <div className="row">
                          <label>
                            {t('حساب', 'Account')}
                            <select
                              value={editDraft.purchase.wallet}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  purchase: {
                                    ...editDraft.purchase!,
                                    wallet: e.target.value as WalletName,
                                  },
                                })
                              }
                            >
                              {(['wallet', 'bank'] as const).map((k) => (
                                <option key={k} value={k}>
                                  {accountText(k)}
                                </option>
                              ))}
                            </select>
                          </label>
                          {!p.income && <label>
                            {t('دسته', 'Category')}
                            <select
                              value={editDraft.purchase.category}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  purchase: {
                                    ...editDraft.purchase!,
                                    category: e.target.value as Category,
                                  },
                                })
                              }
                            >
                              {(['food', 'transport', 'other'] as const).map((k) => (
                                <option key={k} value={k}>
                                  {categoryText(k)}
                                </option>
                              ))}
                            </select>
                          </label>}
                        </div>
                        <DateField t={t} required max={today}
                          label={p.income ? t('تاریخ دریافت', 'Income date') : t('تاریخ خرید', 'Expense date')}
                          value={editDraft.purchase.businessDate}
                          onChange={(businessDate) =>
                            setEditDraft({ ...editDraft, purchase: { ...editDraft.purchase!, businessDate } })
                          }
                        />
                        <button
                          className="primary"
                          disabled={
                            !editDraft.purchase.title.trim() ||
                            !validDay(editDraft.purchase.businessDate) ||
                            editDraft.purchase.businessDate > today ||
                            busy
                          }
                        >
                          {t('اعمال تغییر', 'Apply changes')}
                        </button>
                        {action('back', t('انصراف', 'Cancel'), () => openEditor(null))}
                      </form>
                    )}
                    {!validDay(p.businessDate) && !editor && !selection && (
                      <>
                        <p className="question">{p.income ? t('این پول چه روزی رسید؟', 'Which day did you receive this?') : t('این خرید چه روزی بود؟', 'Which day was this expense?')}</p>
                        {action('expense-day', t('انتخاب روز', 'Choose the day'), () => openEditor('purchase'), 'secondary')}
                      </>
                    )}
                    {editor === 'amount' ? (
                      <form
                        className="fields"
                        onSubmit={(e) => {
                          e.preventDefault()
                          const value = money(typed, unit)
                          if ('error' in value) {
                            setError(value.error)
                            document.getElementById('amount')?.focus()
                            return
                          }
                          updateAmount(value.irr)
                        }}
                      >
                        <label htmlFor="amount">{t('مبلغ دقیق', 'Exact amount')}</label>
                        <div className="row">
                          <input
                            id="amount"
                            dir="ltr"
                            inputMode="numeric"
                            autoFocus
                            maxLength={30}
                            value={typed}
                            onChange={(e) => {
                              setTyped(e.target.value)
                              setError('')
                            }}
                          />
                          <select
                            id="unit"
                            aria-label={t('واحد', 'Unit')}
                            value={unit}
                            onChange={(e) => {
                              setUnit(e.target.value as Unit)
                              setError('')
                            }}
                          >
                            <option value="toman">{t('تومان', 'Tomans')}</option>
                            <option value="rial">{t('ریال', 'Rials')}</option>
                          </select>
                        </div>
                        {['invalid', 'overflow'].includes(error) && (
                          <p className="err" role="alert">
                            {error === 'overflow'
                              ? t('مبلغ از حد مجاز بیشتر است.', 'Amount exceeds the limit.')
                              : t('عدد صحیح مثبت وارد کن.', 'Enter a positive whole amount.')}
                          </p>
                        )}
                        <button data-testid="apply" className="primary" disabled={busy}>
                          {t('اعمال مبلغ', 'Apply amount')}
                        </button>
                        {action('back', t('انصراف', 'Cancel'), () => openEditor(null))}
                      </form>
                    ) : p.irr ? (
                      <div className="row amount">
                        <strong>{price(p.irr)}</strong>
                        {!editor &&
                          !selection &&
                          action('manual', t('ویرایش مبلغ', 'Edit amount'), () => openEditor('amount'))}
                      </div>
                    ) : (
                      !editor &&
                      !selection && (
                        <>
                          <p className="question">
                            {choices.length
                              ? t('منظورت کدام مبلغ بود؟', 'Which amount did you mean?')
                              : t('مبلغ چقدر بود؟', 'What was the amount?')}
                          </p>
                          {assistantStyle.p.language !== 'app' && <p dir="auto" lang={assistantStyle.p.language}>
                            {assistantReply(assistantStyle.p, t, 'clarify')}
                          </p>}
                          <div className="choices">
                            {choices.map((v, i) => (
                              <span key={String(v)}>
                                {action(
                                  i === 0 ? 'large' : 'small',
                                  price(v * 10n),
                                  () => updateAmount(String(v * 10n)),
                                  'secondary',
                                )}
                              </span>
                            ))}
                            {action('manual', t('مبلغ دیگر', 'Other amount'), () =>
                              openEditor('amount'),
                            )}
                          </div>
                        </>
                      )
                    )}
                  </div>
                )}
                {task && (
                  <div className="item">
                    <div className="row">
                      <span className="tile">
                        <CircleCheckBig />
                      </span>
                      <div className="grow">
                        <h3 dir="auto">{task.title}</h3>
                        <small>
                          {validDay(task.dueDate) ? date(task.dueDate) : t('روز نامشخص', 'No day yet')}{' '}
                          {task.dueTime && '· ' + task.dueTime}
                        </small>
                      </div>
                      {!editor && !selection && (
                        <>
                          <button
                            className="icon"
                            aria-label={t('ویرایش کار', 'Edit task') + ' · ' + task.title}
                            onClick={() => openEditor('task')}
                          >
                            <Pencil size={16} />
                          </button>
                          {remove('task')}
                        </>
                      )}
                    </div>
                    {!validDay(task.dueDate) && !editor && !selection && (
                      <>
                        <p className="question">{t('این کار برای چه روزی است؟', 'Which day is this task for?')}</p>
                        {action('task-day', t('انتخاب روز', 'Choose the day'), () => openEditor('task'), 'secondary')}
                      </>
                    )}
                    {editor === 'task' && editDraft?.task && (
                      <form
                        className="fields"
                        onSubmit={(e) => {
                          e.preventDefault()
                          if (editDraft.task && validTask(editDraft.task))
                            change({ task: editDraft.task })
                        }}
                      >
                        <label>
                          {t('عنوان کار', 'Task title')}
                          <input
                            autoFocus
                            required
                            value={editDraft.task.title}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                task: { ...editDraft.task!, title: e.target.value },
                              })
                            }
                          />
                        </label>
                        <div className="row">
                          <DateField t={t} required label={t('تاریخ', 'Date')} value={editDraft.task.dueDate}
                            onChange={(dueDate) =>
                              setEditDraft({ ...editDraft, task: { ...editDraft.task!, dueDate } })
                            }
                          />
                          <label>
                            {t('ساعت تهران', 'Tehran time')}
                            <input
                              type="time"
                              value={editDraft.task.dueTime}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  task: { ...editDraft.task!, dueTime: e.target.value },
                                })
                              }
                            />
                          </label>
                        </div>
                        <button className="primary" disabled={!validTask(editDraft.task) || busy}>
                          {t('اعمال تغییر', 'Apply changes')}
                        </button>
                        {action('back', t('انصراف', 'Cancel'), () => openEditor(null))}
                      </form>
                    )}
                  </div>
                )}
                {editor === 'discard' && (
                  <div className="warning">
                    <h3>{t('کدام پیشنهاد را کنار بگذارم؟', 'Which draft should I dismiss?')}</h3>
                    <p>{t('مورد ثبت‌شده تغییر نمی‌کند.', 'Saved items will be preserved.')}</p>
                    {p &&
                      action(
                        'dismiss-expense',
                        p.income ? t('درآمد', 'Income') : t('خرید', 'Expense'),
                        () => change({ purchase: undefined }),
                        'secondary',
                      )}
                    {task &&
                      action(
                        'dismiss-task',
                        t('کار', 'Task'),
                        () => change({ task: undefined }),
                        'secondary',
                      )}
                    {p &&
                      task &&
                      action(
                        'dismiss-all',
                        t('هر دو', 'Both'),
                        () => change({ task: undefined, purchase: undefined }),
                        'secondary',
                      )}
                    {action('back', t('برگشت', 'Back'), () => openEditor(null))}
                  </div>
                )}
                {warning && selection && (
                  <div
                    className="warning"
                    role="alert"
                    data-testid="warning"
                    data-code={warning.code}
                    data-policy={warning.policy}
                  >
                    <h3 id="balance-heading" tabIndex={-1}>
                      {warning.code === 'balance.unknown'
                        ? t('ماندهٔ حساب مشخص نیست', 'Balance unknown')
                        : t('مانده منفی می‌شود', 'Balance would be negative')}
                    </h3>
                    <p>
                      {warning.policy === 'block'
                        ? t('ثبت با این حساب مجاز نیست.', 'This account blocks saving.')
                        : warning.code === 'balance.unknown'
                          ? t(
                              'خرید ثبت می‌شود، اما این کار ماندهٔ حساب را مشخص نمی‌کند.',
                              'Saving the purchase will not establish your balance.',
                            )
                          : t(
                              'پس از خرید، کسری این حساب برابر است با ',
                              'After saving, this account will have a shortfall of ',
                            ) + price(paid(entries, p!.wallet) + BigInt(p!.irr!))}
                    </p>
                    {warning.policy === 'warn' &&
                      action(
                        'approve',
                        t('با این وضعیت ثبت کن', 'Save anyway'),
                        () => confirm(selection, true),
                        'primary full',
                      )}
                    {selection === 'both' &&
                      action('save-task', t('فقط ثبت کار', 'Save just the task'), () =>
                        confirm('task'),
                      )}
                    {action('back', t('برگشت', 'Back'), () => setSelection(undefined))}
                  </div>
                )}
                {!editor && !warning && (
                  <div className="actions">
                    {spent &&
                      planned &&
                      action(
                        'save-both',
                        t('ثبت هر دو مورد', 'Save both'),
                        () => confirm('both'),
                        'primary full',
                      )}
                    {spent &&
                      action(
                        p.income ? 'save-income' : 'save-expense',
                        p.income
                          ? task ? t('فقط ثبت درآمد', 'Save just the income') : t('ثبت درآمد', 'Save income')
                          : task ? t('فقط ثبت خرید', 'Save just the expense') : t('ثبت خرید', 'Save expense'),
                        () => confirm('purchase'),
                        task ? 'subtle' : 'primary full',
                      )}
                    {planned &&
                      action(
                        'save-task',
                        p ? t('فقط ثبت کار', 'Save just the task') : t('ثبت کار', 'Save task'),
                        () => confirm('task'),
                        p ? 'subtle' : 'primary full',
                      )}
                  </div>
                )}
              </section>
            )}
            <div className="privacy">
              <ShieldCheck size={19} />
              {t(
                'اطلاعات مهمان تا تأیید انتقال فقط در این مرورگر می‌ماند. پاک کردن داده‌های سایت، نسخهٔ محلی را حذف می‌کند.',
                'Guest records stay in this browser until you approve a transfer. Clearing site data deletes local copies.',
              )}
            </div>
          </div>
          <section className="panel timeline">
            <div className="tabs">
              <button
                data-testid="home"
                aria-pressed={!history}
                onClick={() => setHistory(false)}
              >
                <CalendarDays size={17} />
                {t('امروز', 'Today')}
              </button>
              <button data-testid="history" aria-pressed={history} onClick={openHistory}>
                <History size={17} />
                {t('همهٔ ثبت‌ها', 'All records')}
              </button>
            </div>
            <div className="stats">
              <div>
                <small>
                  {history ? t('مجموع هزینه‌ها', 'Total spending') : t('هزینهٔ امروز', 'Spent today')}
                </small>
                <strong data-testid="spent">{price(paid(expenses))}</strong>
              </div>
              <div>
                <small>
                  {history ? t('مجموع درآمدها', 'Total income') : t('درآمد امروز', 'Received today')}
                </small>
                <strong data-testid="received">{price(-paid(incomes))}</strong>
              </div>
              <div>
                <small>{t('کارهای انجام‌شده', 'Tasks done')}</small>
                <strong>
                  {n(tasks.filter((x) => x.done).length)} {t('از', 'of')} {n(tasks.length)}
                </strong>
              </div>
            </div>
            {model && <Dues t={t} price={price} today={today} space={model.space} entries={entries}
              disabled={busy || !!selection || !!panel || !!editor || fatal} run={run}/>}
            <h3 className="label">{t('کارها', 'Tasks')}</h3>
            {!tasks.length && (
              <p className="empty">
                <CircleCheckBig size={19} />
                {t('هنوز کاری برای این بازه نداری.', 'No tasks for this period yet.')}
              </p>
            )}
            {tasks.map((item) => (
              <div className="record" key={item.id} data-testid="task-row" role="group"
                aria-label={describe(item) + ' · ' + taskState(item)}>
                <button
                  className="icon"
                  disabled={busy || !!selection || !!editor || editedTask === item.id}
                  aria-pressed={item.done}
                  aria-label={t('انجام شد', 'Completed') + ' · ' + describe(item)}
                  onClick={() => run({ kind: 'toggle', id: item.id })}
                >
                  {item.done ? <Check /> : <Circle />}
                </button>
                <span className={item.done ? 'done grow' : 'grow'} dir="auto">
                  {item.title}
                </span>
                <small>
                  {!item.done && item.dueDate < today && taskState(item) + ' · '}
                  {relative(item.dueDate)} {item.dueTime}
                </small>
                {free && (
                  <button
                    id={'edit-task-' + item.id}
                    className="icon"
                    disabled={busy}
                    data-testid="task-edit"
                    aria-label={t('ویرایش کار', 'Edit task') + ' · ' + describe(item)}
                    onClick={() => openPanel('task-' + item.id)}
                  >
                    <Pencil size={15} />
                  </button>
                )}
              </div>
            ))}
            <h3 className="label">{t('خریدها', 'Expenses')}</h3>
            {!expenses.length && (
              <p className="empty">
                <Wallet size={19} />
                {t('هنوز خریدی ثبت نشده.', 'No expenses saved yet.')}
              </p>
            )}
            {expenses.map(record)}
            {!!incomes.length && <h3 className="label">{t('درآمدها', 'Income')}</h3>}
            {incomes.map(record)}
            {!history &&
              tasks.length < (model?.tasks.length ?? 0) &&
              action(
                'show-more',
                t('دیدن کارهای روزهای دیگر', 'See tasks for other days'),
                openHistory,
                'subtle full',
              )}
            {history &&
              model &&
              free &&
              action(
                'settings',
                t('تنظیمات حساب‌ها', 'Account settings'),
                () => openPanel('settings'),
                'subtle full',
              )}
            {visited && model && db.current && (
              // Hide instead of unmounting, so a half-written note survives opening another form or view.
              <div hidden={!history || !free}><Privacy space={model.space.id} t={t}/>
              <PrivateWriting key={model.space.id} db={db.current} space={model.space} today={today} t={t} changed={reload}
                typing={setUnsavedNote}/>
              <GuestRoutines key={model.space.id} space={model.space} t={t} save={async next => {
                await saveRoutines(db.current!, model.space, next)
                await reload()
              }}/>
              <StorageStatus t={t} check={storageChecks}/>
              <BackupPanel db={db.current} t={t} guest={model} changed={reload} unsaved={unsavedNote}/>
              <EraseGuest db={db.current} t={t} guest={model} changed={reload} unsaved={unsavedNote}/></div>
            )}
            {editedTask && model && (
              <TaskPanel
                key={panel}
                task={model.tasks.find((x) => x.id === editedTask)}
                today={today}
                t={t}
                describe={describe}
                busy={busy}
                submit={(cmd, message) => void run(cmd, message)}
                close={closePanel}
              />
            )}
            {corrected && model && (
              <CorrectionPanel
                key={panel}
                entry={entries.find((x) => x.root === corrected)}
                space={model.space}
                describe={describeEntry}
                busy={busy}
                submit={(cmd, message) => void run(cmd, message)}
                close={closePanel}
                {...{ entries, today, t, price, accountText, categoryText }}
              />
            )}
            {panel === 'settings' && model && (
              <AccountPanel
                accounts={model.space.accounts}
                t={t}
                busy={busy}
                submit={(cmd) => void run(cmd, t('تنظیم حساب‌ها ذخیره شد.', 'Account settings saved.'))}
                close={closePanel}
              />
            )}
          </section>
        </div>
      </main>
    </>
  )
}
