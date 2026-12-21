type Locale = 'en' | 'fa-IR'
type Localized = Readonly<Record<Locale, string>>
type Amount = { readonly quantity: string; readonly unit: 'rial' | 'toman' }
type DraftBase = { readonly id: string; readonly version: string; readonly title: Localized }
type Draft = (DraftBase & { readonly kind: 'task' }) | (DraftBase & {
  readonly kind: 'expense'
  readonly wallet: Localized
  readonly amount: Amount | null
  readonly options: readonly Amount[]
})

type ItemAction = { readonly id: string; readonly version: string } & (
  { readonly type: 'confirm' | 'cancel' }
  | { readonly type: 'unit'; readonly index: number }
  | { readonly type: 'revise'; readonly text: string }
)
type PreviewEvent = ItemAction | { type: 'interrupt' } | { type: 'resume'; subject: string }

export type DraftPreview = {
  readonly subject: string
  readonly items: readonly Draft[]
  readonly pending: { readonly id: string; readonly status: 'confirming' | 'interrupted' } | null
}

type Transition = { preview: DraftPreview; action: ItemAction | null }

export function reduceDraftPreview(preview: DraftPreview, event: PreviewEvent): Transition {
  const unchanged = { preview, action: null }
  if (event.type === 'resume') {
    return event.subject === preview.subject ? unchanged
      : { preview: { subject: event.subject, items: [], pending: null }, action: null }
  }
  if (event.type === 'interrupt') {
    return preview.pending
      ? { preview: { ...preview, pending: { ...preview.pending, status: 'interrupted' } }, action: null }
      : unchanged
  }

  const item = preview.items.find(row => row.id === event.id)
  if (!item || event.version !== item.version || preview.pending?.id === item.id) return unchanged

  switch (event.type) {
    case 'confirm':
      if (preview.pending || (item.kind === 'expense' && item.amount === null)) return unchanged
      return { preview: { ...preview, pending: { id: item.id, status: 'confirming' } }, action: event }
    case 'cancel':
      return { preview: { ...preview, items: preview.items.filter(row => row.id !== item.id) }, action: event }
    case 'revise':
      return item.kind === 'expense' && event.text.trim() ? { preview, action: event } : unchanged
    case 'unit': {
      if (item.kind !== 'expense' || item.amount || !Number.isInteger(event.index) ||
          event.index < 0 || event.index >= item.options.length || !/^[1-9]\d*$/.test(item.version)) return unchanged
      const amount = item.options[event.index]
      const version = (BigInt(item.version) + 1n).toString()
      const items = preview.items.map(row => row.id === item.id ? { ...item, amount, version } : row)
      return { preview: { ...preview, items }, action: event }
    }
  }
}

const COPY = {
  en: {
    title: 'Review drafts', task: 'Task', expense: 'Expense', wallet: 'Selected wallet',
    version: 'Version', amountMissing: 'Choose an amount unit.', revise: 'Revise amount',
    instruction: 'Enter the corrected amount and unit.', confirm: 'Confirm', cancel: 'Cancel',
    confirming: 'Confirmation pending.', interrupted: 'Confirmation interrupted. Review the current draft before continuing.',
    empty: 'No drafts to review.', rial: 'rial', toman: 'toman',
  },
  'fa-IR': {
    title: 'بررسی پیش‌نویس‌ها', task: 'کار', expense: 'هزینه', wallet: 'کیف پول انتخاب‌شده',
    version: 'نسخه', amountMissing: 'واحد مبلغ را انتخاب کنید.', revise: 'اصلاح مبلغ',
    instruction: 'مبلغ اصلاح‌شده را با واحد وارد کنید.', confirm: 'تأیید', cancel: 'لغو',
    confirming: 'در انتظار نتیجهٔ تأیید.', interrupted: 'تأیید قطع شد. پیش‌نویس فعلی را دوباره بررسی کنید.',
    empty: 'پیش‌نویسی برای بررسی نیست.', rial: 'ریال', toman: 'تومان',
  },
}

type MiniDraftReviewProps = {
  locale: Locale
  preview: DraftPreview
  onAction?: (event: ItemAction) => void
}

/** Detached fixture view. Actions are handled by the supplied mock sink. */
export function MiniDraftReview({ locale, preview, onAction }: MiniDraftReviewProps) {
  const copy = COPY[locale]
  const displayAmount = ({ quantity, unit }: Amount) => `${quantity} ${copy[unit]}`
  return (
    <section lang={locale} dir={locale === 'fa-IR' ? 'rtl' : 'ltr'}>
      <h1>{copy.title}</h1>
      {preview.items.length === 0 && <p role="status">{copy.empty}</p>}
      {preview.items.map(item => {
        const { id, version } = item
        const busy = preview.pending?.id === id
        return (
          <section key={id}>
            <h2>{item.title[locale]}</h2>
            <p>{copy[item.kind]} · {copy.version} {version}</p>
            {item.kind === 'expense' && (
              <>
                <p>{copy.wallet} · {item.wallet[locale]}</p>
                {item.amount ? <p>{displayAmount(item.amount)}</p> : (
                  <>
                    <p>{copy.amountMissing}</p>
                    {item.options.map((amount, index) => (
                      <button key={`${amount.quantity}:${amount.unit}`} disabled={busy} type="button"
                        onClick={() => onAction?.({ type: 'unit', id, version, index })}>
                        {displayAmount(amount)}
                      </button>
                    ))}
                  </>
                )}
                <form onSubmit={event => {
                  event.preventDefault()
                  if (busy) return
                  const text = new FormData(event.currentTarget).get('revision')
                  if (typeof text === 'string' && text.trim()) onAction?.({ type: 'revise', id, version, text })
                }}>
                  <label>
                    {copy.instruction}
                    <input type="text" name="revision" required disabled={busy} />
                  </label>
                  <button type="submit" data-action="revise" disabled={busy}>{copy.revise}</button>
                </form>
              </>
            )}
            {busy && <p role="status">{preview.pending?.status === 'interrupted' ? copy.interrupted : copy.confirming}</p>}
            {(item.kind === 'task' || item.amount !== null) && (
              <button type="button" data-action="confirm" disabled={preview.pending !== null}
                onClick={() => onAction?.({ type: 'confirm', id, version })}>{copy.confirm}</button>
            )}
            <button type="button" data-action="cancel" disabled={busy}
              onClick={() => onAction?.({ type: 'cancel', id, version })}>{copy.cancel}</button>
          </section>
        )
      })}
    </section>
  )
}
