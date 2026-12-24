import { CloudSavings } from './CloudSavings'
import { CloudObligations } from './CloudObligations'
import { obligationCommands } from '../sync/obligations'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Problem, type Access, type Api, type CloudData } from '../sync/cloud'
import { resolveFinance, type FinanceReview, command, ledger, pendingFinance, postFinance, recoverFinance, rial,
  type Entry, type MoneyCommand } from '../sync/cloud-finance'
import { FinanceReport, FinancePolicy } from './FinanceReport'
import { policiesFor, type Policy } from '../sync/finance-report'
import { Changed } from './editing'
import { DateField } from './DateField'
import { discardPayment, savePayment, sendPayment } from '../sync/cloud-finance'
import type { IncomeOffer } from '../assistant/income'
import { localDay, noon, validDay } from '../planning/calendar'
import './cloud-finance.css'
import { CloudDues } from './CloudDues'

/** An income read from an assistant message, and what the ledger tells the assistant about it. */
export type IncomeRequest = IncomeOffer & {
  /** The form cannot open now. The message stays where it is. */
  wait: (reason: string) => void
  /** The entry is in the ledger, or only in the queue of this device. */
  saved: (queued: boolean) => void
  decline: () => void
  /** Return the focus to the assistant. */
  back: () => void
}
type Props = {
  income?: IncomeRequest
  api: Api; access: Access; cloud: CloudData; source: string; commands: readonly string[]
  offline?: boolean; busy: boolean; blocked: boolean; run: (action: () => Promise<void>) => Promise<unknown>
  /** Why a new review cannot start now. Forms stay open for typing. */
  held: string
  setCloud: (data: CloudData) => void; setError: (message: string) => void; setNotice: (message: string) => void
  t: (fa: string, en: string) => string; price: (value: string) => string
}
type Form = {
  mode: string; entry?: Entry; kind: string; name: string; amount: string; unit: string; source: string; target: string
  /** The message that this income came from. */
  offer?: IncomeRequest; day?: string
  /** The unfinished income to return to after a missing account or category was created. */
  parent?: Form
}
type Review = { draft: MoneyCommand; summary: string; epoch: string; revision: string }
const blank: Form = { mode: '', kind: 'cash', source: '', target: '', name: '', amount: '', unit: 'toman' }
const zone = 'Asia/Tehran'
function written(irr: string) {
  const whole = irr.endsWith('0')
  return { amount: whole ? irr.slice(0, -1) : irr, unit: whole ? 'toman' : 'rial' }
}
const types: Record<string, string> = {
  expense: 'RecordExpense', income: 'RecordIncome', transfer: 'Transfer', wallet: 'CreateAccount',
  category: 'CreateAccount', change: 'CorrectEntry', void: 'CancelEntry',
}

export function CloudFinance({ income, api, access, cloud, source, commands, busy, offline=false, blocked, held, run,
  setCloud, setNotice, setError, price, t }: Props) {
  const { wallets, categories, entries } = useMemo(() => ledger(cloud), [cloud])
  const [reportOpen, reports] = useState(false)
  // The policy version on which the settings form was opened.
  const [opened, configure] = useState<{ wallet: string; policy: Policy }>()
  const settings = !offline && opened
  const policies = useMemo(() => policiesFor(cloud), [cloud])
  const policy = opened && policies.get(opened.wallet)
  const policyChanged = opened && policy?.version !== opened.policy.version
  const [saved, finish] = useState({ times: 0, id: '' })
  // Forms that were in use before the connection was lost stay on screen.
  const [wasOnline, online] = useState(!offline)
  if (!offline && !wasOnline) online(true)
  const [queued, queue] = useState<Review>()
  const [form, setForm] = useState<Form>()
  const [review, setReview] = useState<Review>()
  const [pending, setPending] = useState<boolean>()
  const [receipt, setReceipt] = useState<FinanceReview>()
  const [unavailable, setUnavailable] = useState(false)
  // An income from a message whose entry was sent. The message is finished only when the entry is in the ledger.
  const [sent, track] = useState<{ entityId: string; offer: IncomeRequest }>()
  const answered = useRef<IncomeRequest>(undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  const check = () => pendingFinance(access).then(x => {
    setPending(!!x)
    setReceipt(x?.recovery)
    queue(x?.local && { ...x.local, epoch:x.epoch })
  }).catch(() => setUnavailable(true))
  useEffect(() => { void check() }, [access.actor.userId, access.workspaceId])
  // A review belongs to the connection state it was made in. What was typed for it stays.
  useEffect(() => setReview(undefined), [offline])
  useEffect(() => {
    if (!income || answered.current === income || pending === undefined && !unavailable) return
    answered.current = income
    const unfinished = settings || (form ? !form.offer && !form.parent &&
      (form.entry || form.name.trim() || form.amount.trim() || form.source) : review)
    const reason = unavailable ? t('ذخیرهٔ رسید در این مرورگر در دسترس نیست.', 'Receipt storage unavailable.')
      : queued ? t('یک ثبت ارسال‌نشده در دفتر مالی مانده است. اول آن را ارسال یا حذف کن.',
        'The ledger holds an unsent entry. Send or discard it first.')
      : pending ? t('نتیجهٔ ثبت قبلی روشن نیست. اول رسیدش را در دفتر مالی بررسی کن تا چیزی دو بار ثبت نشود.',
        'The result of the previous entry is unknown. Check its receipt in the ledger first, so nothing is recorded twice.')
      : unfinished ? t('یک فرم نیمه‌کاره در دفتر مالی باز است. اول آن را تمام یا لغو کن.',
        'The ledger has an unfinished form. Finish or cancel it first.')
      : blocked ? held : ''
    if (reason) return income.wait(reason)
    setError(''); setNotice(''); setReview(undefined)
    const open = form?.offer ?? form?.parent?.offer
    // Asking again for the same message leads back to its form and keeps what was corrected there.
    if (open && JSON.stringify(open) === JSON.stringify(income)) return heading.current?.focus()
    setForm({ ...blank, mode: 'income', name: income.title, day: income.day, offer: income,
      ...(income.irr && written(income.irr)) })
  }, [income, pending, unavailable])
  const { offer } = form ?? {}
  // A form that opens far below the message must be found by a keyboard and a screen reader too.
  useEffect(() => { if (offer && !review) heading.current?.focus() }, [offer, review])
  // Direct answers, a checked receipt and a later sync all bring the entry. Only then is the message finished.
  useEffect(() => {
    if (!sent || !cloud.rows.has('entry/' + sent.entityId)) return
    sent.offer.saved(false)
    track(undefined)
  }, [cloud, sent])
  const labels: Record<string, string> = {
    expense: t('هزینه', 'Expense'), income: t('درآمد', 'Income'), transfer: t('انتقال بین حساب‌ها', 'Transfer'),
    wallet: t('حساب تازه', 'New account'), category: t('دستهٔ تازه', 'New category'),
    cash: t('نقدی', 'Cash'), bank: t('بانک', 'Bank'), opening: t('ماندهٔ اولیه', 'Opening balance'),
    change: t('اصلاح مبلغ', 'Correct amount'), void: t('برگشت سند', 'Reverse entry'),
  }
  const action = form?.mode ?? ''
  const create = action === 'wallet' || action === 'category'
  const transfer = action === 'transfer'
  const payment = action === 'expense' || action === 'income'
  const targets = transfer ? wallets.filter(a => a.id !== form?.source) : categories.filter(c => c.kind === action)
  const irr = form && rial(form.amount, form.unit === 'toman', action === 'wallet')
  // The only account or category of a message's income is suggested. With several, the person chooses.
  const sole = (rows: { id: string }[]) => offer && rows.length === 1 ? rows[0].id : ''
  const from = form?.source || sole(wallets)
  const into = form?.target || sole(targets)
  const dated = !offer || validDay(form!.day ?? '') && form!.day! <= localDay(new Date(), zone)
  const entry = form?.entry && entries.find(e => e.root === form.entry!.root)
  const entryChanged = form?.entry && (entry?.id !== form.entry.id || entry.version !== form.entry.version)
  const later = offline && !payment && !transfer
  const ready = form && dated && !entryChanged && !later && (!create || !!form.name.trim()) &&
    (action === 'void' || action === 'category' || (action === 'wallet' && !form.amount.trim()) || irr) &&
    (!(payment || transfer) || (wallets.some(a => a.id === from) && targets.some(a => a.id === into)))
  const stale = review && (review.epoch !== cloud.epoch || review.revision !== cloud.revision)
  const warning = review?.draft.warnings?.[0]
  const frozen = busy || unavailable || pending !== false
  const disabled = frozen || blocked
  const label = (e: Entry) => labels[e.kind] ?? t('سند مالی', 'Ledger entry')
  const account = (id: string) => wallets.find(w => w.id === id)?.name
  const reset = () => { setReview(undefined); setForm(form?.parent); configure(undefined) }
  const done = (id: string) => { reset(); finish(({ times }) => ({ times: times + 1, id })) }
  function propose(draft: MoneyCommand, summary: string) {
    if (held) setError(held)
    else setReview({ draft, summary, revision: cloud.revision, epoch: cloud.epoch })
  }
  function edit(mode: string, entry?: Entry) {
    setReview(undefined)
    setForm({ ...blank, mode, entry, kind: mode === 'category' ? 'expense' : 'cash' })
  }
  /** What the income of a message still needs. The income waits and comes back afterwards. */
  function need(mode: 'wallet' | 'category') {
    setForm({ ...blank, mode, kind: mode === 'category' ? 'income' : 'cash', parent: form })
  }
  function preview() {
    if (!form || !ready || !commands.includes(types[action])) return
    const fields: Record<string, string> = {}
    if (create) {
      fields.kind = form.kind
      fields.name = form.name.trim()
      if (irr && action === 'wallet') fields.openingAmount = irr
    } else {
      if (irr) fields.amount = irr
      if (transfer) { fields.fromAccountId = from; fields.toAccountId = into }
      if (payment) {
        fields.accountId = from
        fields.categoryId = into
        if (form.name.trim()) fields.description = form.name.trim()
      }
    }
    const draft = command(types[action], fields, form.entry, undefined, form.day)
    const old = form.entry
    const summary = [labels[action], create && labels[form.kind], form.name.trim(),
      old && [label(old), old.title, old.date, old.accounts, price(old.amount)].filter(Boolean).join(' · '),
      form.day && new Intl.DateTimeFormat(t('fa-IR', 'en'), { dateStyle: 'medium', timeZone: zone }).format(new Date(noon(form.day, zone))),
      account(from), targets.find(a => a.id === into)?.name,
      irr ? price(irr) : action === 'wallet' && t('مانده نامعلوم', 'Balance unknown')]
      .filter(Boolean).join(' · ')
    setReview({ draft, summary, revision: cloud.revision, epoch: cloud.epoch })
  }
  const conflict = t('اطلاعات تغییر کرده یا رسید تأیید نشد. دفتر مالی را پیش از ثبت دوباره بررسی کن.',
    'Data changed or the receipt was not confirmed. Review the ledger before entering another record.')
  async function submit(current?: Review) {
    if (current && (stale || (disabled && current !== queued) || !commands.includes(current.draft.type))) return
    try {
      if (offline) {
        if (current && current !== queued && !warning) {
          await savePayment(access,cloud,current.draft,current.summary)
          done(current.draft.entityId)
          offer?.saved(true)
          offer?.back()
        }
        return
      }
      if (offer && current && current !== queued) track({ entityId: current.draft.entityId, offer })
      const result = current && current === queued ? await sendPayment(api,access,cloud,source,current.draft.operationId)
        : current ? await postFinance(api, access, cloud, source, current.draft)
        : await recoverFinance(api, access)
      setCloud(result.replica)
      if (result.review && current) {
        setReview({ ...current, draft: result.review, revision: result.replica.revision })
        return
      }
      // A queued payment and a checked receipt have no form of their own. A refused record keeps what was typed.
      if (current && current !== queued) {
        if (['conflict', 'blocked', 'rejected'].includes(result.result)) setReview(undefined)
        else {
          done(current.draft.entityId)
          offer?.back()
        }
      }
      if (result.result === 'review') return
      if (result.result === 'saved') setNotice(t('در دفتر ابری ثبت شد.', 'Saved to the cloud ledger.'))
      else setError(result.result === 'blocked' ? t('قوانین حساب اجازهٔ این تغییر را نمی‌دهند.', 'Account policy blocks this change.')
        : result.result === 'rejected' ? t('ثبت پذیرفته نشد. جزئیات را بررسی کن.', 'Record declined. Check the details.') : conflict)
    } catch (e) {
      if (current && current !== queued) done(current.draft.entityId)
      if (e instanceof Problem && [401, 403, 429].includes(e.status)) throw e
      setError(t('نتیجه مشخص نیست. پیش از هر ثبت تازه رسید را بررسی کن.', 'Result uncertain. Check the receipt before entering a new record.'))
    } finally { await check() }
  }
  const choices = ['expense', 'income', 'transfer', 'wallet', 'category'].filter(mode =>
    commands.includes(types[mode]) && (!offline || mode === action || !['wallet','category'].includes(mode)))
  const elsewhere = { display: form || settings || review ? 'none' : undefined }
  return <section className="cloud-stack finance-panel" aria-label={t('دفتر مالی', 'Ledger')}>
    <h3>{t('دفتر مالی', 'Ledger')}</h3>
    <div style={elsewhere}>
      <CloudSavings key={cloud.epoch} {...{cloud,disabled:frozen,t,price,wallets,offline:offline && !wasOnline,commands,saved}} review={propose}/>
    </div>
    {wasOnline && <div className="cloud-stack" style={elsewhere}>
      {obligationCommands.every(c=>commands.includes(c)) &&
        <CloudObligations key={[cloud.workspaceId,cloud.epoch,saved.times].join('/')} {...{cloud,disabled:frozen,t,price,wallets}}
          categories={categories.filter(c=>c.kind==='expense')} review={propose}/>}
      {['ScheduleDues','SettleDue','CancelDue'].every(c=>commands.includes(c)) &&
        <CloudDues key={[cloud.workspaceId,cloud.epoch,'dues',saved.times].join('/')} {...{cloud,disabled:frozen,t,price,wallets,commands}}
          categories={categories.filter(c=>c.kind==='expense')} review={propose}/>}
    </div>}
    <button className="subtle" data-testid="finance-report" aria-expanded={reportOpen}
      onClick={()=>reports(!reportOpen)}>{t('گزارش درآمد و هزینه','Income and expense report')}</button>
    {reportOpen && <FinanceReport {...{cloud,t,price}} ownerId={access.actor.userId}/>}
    {!!wallets.length && <div className="cloud-list">{wallets.map(w => <div key={w.id} data-testid="cloud-wallet">
      <strong dir="auto">{w.name}</strong>
      <span>{w.known ? price(w.net) : t('مانده نامعلوم · خالص گردش ', 'Unknown balance · Net movement ') + price(w.net)}</span>
      {commands.includes('SetBalancePolicy') && !form && !review && !offline && <button className="subtle"
        data-testid="finance-policy" disabled={disabled || !policies.has(w.id)}
        onClick={()=>configure({ wallet: w.id, policy: policies.get(w.id)! })}>{t('تنظیمات','Settings')}</button>}
    </div>)}</div>}
    {opened && <div className="cloud-stack" style={{ display: review || offline ? 'none' : undefined }}>
      {policyChanged && <Changed t={t} accept={policy && (() => configure({ ...opened, policy }))}/>}
      <FinancePolicy key={opened.wallet+'/'+cloud.epoch} policy={opened.policy} {...{t,price}} disabled={disabled || !!policyChanged}
        name={account(opened.wallet) ?? ''} close={reset} review={propose}/>
    </div>}
    {unavailable && <p role="alert">{t('ذخیرهٔ رسید در این مرورگر در دسترس نیست.', 'Receipt storage unavailable.')}</p>}
    {queued && <div className="cloud-stack cloud-target" data-testid="finance-outbox">
      <strong>{t('ارسال نشده و در مانده نیست','Not sent or included in balances')}</strong>
      <span>{queued.summary}</span>
      {queued.revision === cloud.revision && queued.epoch === cloud.epoch ?
        <button data-testid="finance-send" className="primary" disabled={busy || offline || blocked}
          onClick={()=>void run(()=>submit(queued))}>{t('تأیید و ارسال','Confirm and send')}</button> :
        <p role="alert">{t('دادهٔ ابری عوض شده است. جزئیات را بررسی و ثبت را دوباره ایجاد کن.',
          'Cloud data changed. Review these details and recreate the entry.')}</p>}
      <button data-testid="finance-discard" className="subtle" disabled={busy}
        onClick={()=>void run(async()=>{ await discardPayment(access,queued.draft.operationId); await check() })}>
        {t('حذف ثبت ارسال‌نشده','Discard unsent entry')}</button>
    </div>}
    {pending && !queued && <div role="alert" className="cloud-stack">
      {receipt && receipt.epoch === cloud.epoch && receipt.revision === cloud.revision ?
        <div className="cloud-stack" data-testid={'finance-' + receipt.state}>
          <strong>{receipt.state === 'confirmed' ? t('رسید و ثبت تأیید شدند','Confirmed receipt and record')
            : receipt.state === 'unresolved' ? t('نتیجه نامشخص است','Unresolved write')
            : t('رسید و داده‌ها همخوانی ندارند','Conflicting evidence')}</strong>
          <small>{t('شناسهٔ ثبت','Record ID')} · <bdi>{receipt.entityId}</bdi></small>
          <p>{t('دفتر مالی را بررسی کن. بستن این بررسی ثبت جدیدی ایجاد نمی‌کند.',
            'Inspect the ledger. Closing this review will never submit a new payment.')}</p>
          <button type="button" disabled={busy || blocked || offline} data-testid="finance-resolve"
            onClick={()=>void run(async()=>{ await resolveFinance(api,access,receipt); await check() })}>
            {t('بررسی کردم، بدون ارسال ببند','Reviewed, close without sending')}</button>
        </div> : t('نتیجهٔ ثبت قبلی نامشخص است.', 'Previous transaction needs verification.')}
      <button type="button" data-testid="finance-recover" disabled={busy || blocked || offline} onClick={() => void run(() => submit())}>
        {t('بررسی رسید', 'Check receipt')}</button>
    </div>}
    {!form && !review && !settings && !!choices.length && !pending && <button className="primary" data-testid="finance-new" disabled={disabled}
      onClick={() => edit(!wallets.length && choices.includes('wallet') ? 'wallet' : choices[0])}>
      {t('ثبت تازه', 'New record')}</button>}
    {form && !review && <form className="cloud-stack" onSubmit={e => { e.preventDefault(); preview() }}>
      {offer ? <>
        <h4 ref={heading} tabIndex={-1} data-testid="income-heading">{t('درآمد از پیام تو', 'Income from your message')}</h4>
        <small>{t('هنوز چیزی ثبت نشده است و متن پیام سر جایش می‌ماند.', 'Nothing is saved yet and your message stays in the box.')}</small>
        {!!offer.rest.length && <small dir="auto" data-testid="income-rest">{t('این بخش در این فرم نیست و در کادر دستیار می‌ماند: ',
          'Not in this form. This part stays in the assistant box: ')}{offer.rest.join(' · ')}</small>}
      </> : form.parent ? <strong>{labels[action]}</strong>
        : form.entry ? <strong>{labels[action]} · {form.entry.title} · {form.entry.accounts} · {price(form.entry.amount)}</strong>
        : <label>{t('نوع ثبت', 'Record type')}<select data-testid="finance-mode" value={action} onChange={e => edit(e.target.value)}>
          {choices.map(m => <option value={m} key={m}>{labels[m]}</option>)}</select></label>}
      {create && <label>{t('نوع', 'Type')}<select data-testid="finance-kind" value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}>
        {(action === 'wallet' ? ['cash', 'bank'] : ['expense', 'income']).map(k =>
          <option value={k} key={k}>{labels[k]}</option>)}</select></label>}
      {(payment || transfer) && <>
        {offer && ([['wallet', wallets, t('هنوز حساب نقدی یا بانکی نداری.', 'You have no cash or bank account yet.'), t('ساخت حساب', 'Create account')],
          ['category', targets, t('هنوز دستهٔ درآمد نداری.', 'You have no income category yet.'), t('ساخت دستهٔ درآمد', 'Create income category')]] as const)
          .map(([mode, rows, text, title]) => !rows.length && <div className="cloud-stack" key={mode}>
            <small>{text}{offline && ' ' + t('ساختنش به اینترنت نیاز دارد.', 'Creating one needs a connection.')}</small>
            <button type="button" className="subtle" data-testid={'income-' + mode} disabled={disabled || offline || !commands.includes(types[mode])}
              onClick={() => need(mode)}>{title}</button>
          </div>)}
        {!offer && (!wallets.length || !targets.length || (transfer && wallets.length < 2)) &&
          <small>{transfer ? t('دو حساب متفاوت لازم است.', 'Add two different accounts first.')
            : t('ابتدا حساب و دستهٔ متناسب بساز.', 'Add an account and a matching category first.')}</small>}
        <label>{transfer ? t('از حساب', 'From account') : t('حساب', 'Account')}
          <select data-testid="finance-source" value={from} onChange={e => setForm({ ...form, source: e.target.value, target: '' })}>
            <option value="">—</option>{wallets.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select></label>
        <label>{transfer ? t('به حساب', 'To account') : t('دسته', 'Category')}
          <select data-testid="finance-target" value={into} onChange={e => setForm({ ...form, target: e.target.value })}>
            <option value="">—</option>{targets.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select></label></>}
      {(create || payment) && <label>{create ? t('نام', 'Name') : t('توضیح اختیاری', 'Optional description')}
        <input data-testid="finance-name" value={form.name} dir="auto" maxLength={create ? 120 : 500}
          onChange={e => setForm({ ...form, name: e.target.value })}/></label>}
      {offer && <>
        <DateField t={t} label={t('روز دریافت', 'Day received')} required testId="finance-day" value={form.day ?? ''}
          max={localDay(new Date(), zone)} onChange={day => setForm({ ...form, day })}/>
        {!!form.day && !dated && <small role="alert">{t('روز دریافت باید امروز یا قبل از آن باشد.', 'Choose today or an earlier day.')}</small>}
        {!form.amount.trim() && <>
          <small>{offer.choices.length ? t('منظورت کدام مبلغ بود؟', 'Which amount did you mean?') : t('مبلغ چقدر بود؟', 'What was the amount?')}</small>
          {offer.choices.map(value => <button type="button" className="subtle" key={value} data-testid="income-amount"
            onClick={() => setForm({ ...form, ...written(value) })}>{price(value)}</button>)}
        </>}
      </>}
      {action !== 'category' && action !== 'void' && <>
        <label>{action === 'wallet' ? t('ماندهٔ اولیه، برای نامعلوم خالی بگذار', 'Opening balance, blank if unknown')
          : t('مبلغ', 'Amount')}
          <input data-testid="finance-amount" value={form.amount} inputMode="numeric" dir="ltr" onChange={e => setForm({ ...form, amount: e.target.value })}/></label>
        <label>{t('واحد', 'Unit')}<select data-testid="finance-unit" value={form.unit} onChange={e => setForm({ ...form, unit: e.target.value })}>
          <option value="toman">{t('تومان', 'Toman')}</option><option value="rial">{t('ریال', 'IRR')}</option>
        </select></label>
        {form.amount.trim() && !irr && <small role="alert">{t('مبلغ معتبر و صحیح وارد کن.', 'Enter a valid whole amount.')}</small>}
      </>}
      {entryChanged && <Changed t={t} accept={entry && (() => setForm({ ...form, entry }))}>
        {entry && <bdi>{[entry.title || label(entry), entry.date, price(entry.amount)].join(' · ')}</bdi>}
      </Changed>}
      {later && <small role="status">{t('این ثبت پس از اتصال ممکن است.', 'This record needs a connection.')}</small>}
      <button className="primary" data-testid="finance-review" disabled={disabled || !ready}>{t('بررسی', 'Review')}</button>
      {offer && <button type="button" className="subtle" data-testid="income-decline" disabled={busy}
        onClick={() => { reset(); offer.back(); offer.decline() }}>{t('درآمد نیست، پیشنهاد کار یا هزینه بگیر', 'Not income, get task or expense suggestions')}</button>}
      <button type="button" className="subtle" disabled={busy} onClick={reset}>{t('لغو', 'Cancel')}</button>
    </form>}
    {review && <div className="cloud-stack cloud-target">
      <strong dir="auto">{review.summary}</strong>
      <small>{action === 'void' ? t('برگشت سند در تاریخ اصلی قطعی است.', 'This permanently reverses the original entry.')
        : t('ثبت دفتری به وقت تهران است. پرداخت بانکی انجام نمی‌شود.', 'Ledger only, Tehran time. No bank payment is made.')}</small>
      {offline && <p>{t('فقط روی این دستگاه ذخیره می‌شود. برای ارسال پس از اتصال، تأیید دوباره لازم است.',
        'Stored on this device only. Confirm again when online to send.')}</p>}
      {stale ? <p role="alert">{conflict}</p> : warning && <p role="alert">{account(warning.accountId)} · {
        warning.code === 'balance.unknown' ? t('مانده نامعلوم است.', 'The balance is unknown.')
          : t('مانده منفی می‌شود.', 'The balance will become negative.')}</p>}
      <button type="button" className="primary" data-testid={warning ? 'finance-accept' : 'finance-confirm'}
        disabled={disabled || !!stale || (offline && (!!warning || !['RecordExpense','RecordIncome','Transfer'].includes(review.draft.type)))} onClick={() => void run(() => submit(review))}>
        {offline ? t('ذخیره برای ارسال','Save for later') : warning ? t('پذیرش هشدار و ثبت', 'Accept warning and record') : t('تأیید و ثبت', 'Confirm and record')}</button>
      <button type="button" className="subtle" disabled={busy} onClick={() => setReview(undefined)}>{t('لغو', 'Cancel')}</button>
    </div>}
    <div className="cloud-list">{entries.map(e => <div className="ledger-entry" key={e.id} data-testid={'cloud-' + e.kind}>
      <strong dir="auto">{e.title || label(e)}</strong><span>{price(e.amount)}</span>
      <small>{[label(e), e.date, e.accounts].join(' · ')}</small>
      {['expense', 'income', 'transfer'].includes(e.kind) && !form && !offline && !settings && !review && <div>
        {['change', 'void'].filter(m => commands.includes(types[m])).map(m =>
          <button key={m} data-testid={'finance-' + m} className="subtle" disabled={disabled} onClick={() => edit(m, e)}>{labels[m]}</button>)}
      </div>}
    </div>)}</div>
  </section>
}
