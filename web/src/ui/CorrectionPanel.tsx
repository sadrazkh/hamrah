import { useState } from 'react'
import { assessDeletion, correctable, entryTitleLimit, money, reassess, validCorrection, type Category, type Correction, type Entry,
  type Wallet } from '../finance/money'
import type { Space } from '../confirmation/decision'
import type { Command } from '../storage/local'
import { uuid7 } from '../ids'
import { nextDay } from '../planning/calendar'
import { DateField } from './DateField'
import { Cancel, Changed, rebase, useSeen } from './editing'

type Props = {
  /** The current version of the record. Absent once it was deleted, or its space was replaced or erased. */
  entry?: Entry
  entries: Entry[]
  space: Space
  today: string
  t: (fa: string, en: string) => string
  price: (irr: string) => string
  accountText: (wallet: Wallet) => string
  categoryText: (category: Category) => string
  describe: (entry: Entry) => string
  busy: boolean
  submit: (command: Command, message: string) => void
  close: () => void
}
const fields = ({ title, businessDate, category, wallet, irr }: Correction): Correction => ({ title, businessDate, category, wallet, irr })

export function CorrectionPanel({ entry, entries, space, today, t, price, accountText, categoryText, describe, busy, submit, close }: Props) {
  // The version this form was started on. It is replaced only when the person accepts a newer one.
  const [before, start] = useState(entry)
  const [draft, edit] = useState<Correction>(() => before ? fields(before) :
    { title: '', businessDate: '', category: 'other', wallet: 'wallet', irr: '' })
  const [approved, approve] = useState('')
  const amount = money(draft.irr, 'rial')
  const title = draft.title === before?.title ? draft.title : draft.title.trim()
  const next = { ...draft, title, irr: 'irr' in amount ? amount.irr : draft.irr }
  const dirty = !before || correctable.some(key => before[key] !== next[key])
  const { changed, accept } = useSeen(entry?.id ?? '', dirty, () => {
    if (!entry) return
    start(entry)
    edit(fields(entry))
  })
  const valid = !!before && validCorrection(before, next, today)
  const warning = valid && entry && !changed ? reassess(space.accounts, entries, before, next) : undefined
  // An approval covers exactly the values and the balance it was shown for.
  const review = JSON.stringify([space.version, next])
  const asking = approved === review && warning?.policy === 'warn'
  const blocked = busy || !warning || warning.policy === 'block'
  // The question stays open only for the guest version it was asked about.
  const [asked, ask] = useState<number>()
  const deleting = asked === space.version
  const deletion = before && entry && !changed ? assessDeletion(space.accounts, entries, before) : undefined
  const settled = space.closedDues?.find(due => due.paymentId === before?.root)
  const income = !!before?.income
  const set = (patch: Partial<Correction>) => edit({ ...draft, ...patch })
  return <form className="fields" data-testid="correction-panel" onSubmit={event => {
    event.preventDefault()
    if (blocked || deleting) return
    if (warning.policy === 'warn' && !asking) return approve(review)
    submit({ kind: 'correct', id: before!.id, ...next, operationId: uuid7(), approve: asking },
      t('اصلاح ثبت شد.', 'Correction saved.'))
  }}>
    <h3>{income ? t('اصلاح درآمد', 'Correct income') : t('اصلاح خرید', 'Correct purchase')}</h3>
    <p>{t('سابقهٔ تغییر در دفتر می‌ماند. مورد اصلاح‌شده به حساب ابری منتقل نمی‌شود و روی همین دستگاه می‌ماند.',
      'The earlier entry stays in the ledger history. A corrected record stays on this device and is not transferred to a cloud account.')}</p>
    {settled && <p>{t('این خرید، پرداخت سررسید است و پس از اصلاح هم به آن وصل می‌ماند. کل برنامهٔ آن هم فقط روی این دستگاه می‌ماند', 'This purchase paid a due date and stays linked to it after the correction. Its whole plan then stays on this device too')}
      {' · '}<bdi>{settled.title}</bdi> {settled.number}/{settled.count}</p>}
    <label>{t('مبلغ جدید به ریال', 'New amount in rials')}
      <input id="correct-irr" required autoFocus dir="ltr" inputMode="numeric" maxLength={30} value={draft.irr}
        aria-invalid={'error' in amount} aria-describedby="correct-amount-hint" onChange={event => set({ irr: event.target.value })}/></label>
    <small id="correct-amount-hint" className={'error' in amount ? 'invalid' : undefined}>
      {'irr' in amount ? price(amount.irr) : t('مبلغ ریالی معتبر وارد کن.', 'Enter a valid rial amount.')}</small>
    <label>{t('عنوان', 'Title')}
      <input id="correct-title" required dir="auto" maxLength={Math.max(entryTitleLimit, before?.title.length ?? 0)} value={draft.title}
        onChange={event => set({ title: event.target.value })}/></label>
    <DateField t={t} required max={before && before.businessDate > today ? before.businessDate : today} testId="correct-date"
      label={income ? t('تاریخ دریافت', 'Income date') : t('تاریخ خرید', 'Expense date')}
      value={draft.businessDate} onChange={businessDate => set({ businessDate })}/>
    <div className="choices">
      {([[today, t('امروز', 'Today')], [nextDay(today, -1), t('دیروز', 'Yesterday')]] as const).map(([day, name]) =>
        <button key={day} type="button" className="secondary" aria-pressed={draft.businessDate === day}
          onClick={() => set({ businessDate: day })}>{name}</button>)}
    </div>
    <div className="row">
      <label>{t('حساب', 'Account')}
        <select id="correct-wallet" value={draft.wallet} onChange={event => set({ wallet: event.target.value as Wallet })}>
          {(['wallet', 'bank'] as const).map(key => <option key={key} value={key}>{accountText(key)}</option>)}
        </select></label>
      {!income && <label>{t('دسته', 'Category')}
        <select id="correct-category" value={draft.category} onChange={event => set({ category: event.target.value as Category })}>
          {(['food', 'transport', 'other'] as const).map(key => <option key={key} value={key}>{categoryText(key)}</option>)}
        </select></label>}
    </div>
    {!entry ? <p role="alert" className="warning">{t('این مورد در جای دیگری حذف شد. نوشتهٔ تو تا بستن این بخش می‌ماند.',
      'This record was deleted elsewhere. What you typed stays until you close this form.')}</p>
      : changed && <Changed t={t} accept={() => {
        if (before) edit(rebase(draft, before, entry))
        start(entry)
        accept()
      }}><bdi>{describe(entry)}</bdi></Changed>}
    {warning?.policy === 'block' && !deleting && <p role="alert" className="warning">
      {t('تنظیم این حساب اجازهٔ این اصلاح را نمی‌دهد.', 'The account policy blocks this correction.')}</p>}
    {asking && !deleting && <p className="warning" role="alert">{warning.code === 'balance.unknown'
      ? t('مانده نامشخص است. اصلاح شود؟', 'Balance unknown. Save correction?')
      : t('مانده منفی می‌شود. اصلاح شود؟', 'Balance would be negative. Save correction?')}</p>}
    {deleting && before ? <div className="warning" role="alert" data-testid="entry-delete-ask">
      <h3 dir="auto">{describe(before)}</h3>
      <p>{income
        ? t('این درآمد حذف شود؟ از فهرست و گزارش‌ها برداشته می‌شود و سابقهٔ آن در دفتر می‌ماند.',
          'Delete this income? It leaves your lists and reports. Its history stays in the ledger.')
        : t('این خرید حذف شود؟ از فهرست و گزارش‌ها برداشته می‌شود و سابقهٔ آن در دفتر می‌ماند.',
          'Delete this purchase? It leaves your lists and reports. Its history stays in the ledger.')}
        {settled && ' ' + t('سررسید آن دوباره باز می‌شود.', 'Its scheduled payment opens again.')}</p>
      {deletion && deletion.policy !== 'allow' && <p>{deletion.policy === 'block'
        ? t('تنظیم این حساب اجازهٔ این حذف را نمی‌دهد.', 'The account policy blocks this deletion.')
        : deletion.code === 'balance.unknown' ? t('مانده نامشخص است.', 'Balance unknown.')
          : t('مانده منفی می‌شود.', 'Balance would be negative.')}</p>}
      <button type="button" className="secondary" data-testid="entry-delete-confirm"
        disabled={busy || !deletion || deletion.policy === 'block'}
        onClick={() => submit({ kind: 'deleteEntry', id: before.id, operationId: uuid7(), approve: deletion?.policy === 'warn' },
          income ? t('درآمد حذف شد.', 'Income deleted.') : t('خرید حذف شد.', 'Purchase deleted.'))}>
        {income ? t('تأیید حذف درآمد', 'Confirm deletion') : t('تأیید حذف خرید', 'Confirm deletion')}</button>
      <button type="button" autoFocus onClick={() => ask(undefined)}>
        {income ? t('نگه داشتن درآمد', 'Keep the income') : t('نگه داشتن خرید', 'Keep the purchase')}</button>
    </div> : <>
      <button className="primary" data-testid={asking ? 'approve-correction' : 'apply-correction'} disabled={blocked}>
        {asking ? t('تأیید اصلاح', 'Confirm correction') : t('ذخیرهٔ تغییر', 'Save changes')}</button>
      <Cancel t={t} dirty={dirty} close={close}/>
      <button type="button" className="subtle" data-testid="entry-delete" disabled={busy || !deletion}
        onClick={() => ask(space.version)}>
        {income ? t('حذف درآمد', 'Delete income') : t('حذف خرید', 'Delete purchase')}</button>
    </>}
  </form>
}
