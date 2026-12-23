const fieldNames = ['amount', 'unit', 'date', 'merchant'] as const
type Field = typeof fieldNames[number]
type Fields = Record<Field, { value: string; uncertain: boolean }>

export type ReceiptState = {
  locale: 'fa' | 'en'
  generation: number
  status: 'awaiting' | 'ready' | 'cancelled' | 'expired'
  fields: Fields
  siblings: ReadonlyArray<{ id: string }>
}

type Event = { generation: number } & (
  | { type: 'correct'; field: Field; value: string }
  | { type: 'result'; fields: Fields }
  | { type: 'retry' | 'cancel' | 'expire' | 'confirm' }
)

function resolved(field: Fields[Field]) {
  return !field.uncertain && field.value.trim() !== ''
}

/** Apply synthetic presentation events without interpreting values or creating commands. */
export function reduceReceipt(state: ReceiptState, event: Event): ReceiptState {
  if (event.generation !== state.generation) return state
  switch (event.type) {
    case 'retry':
      return { ...state, status: 'awaiting', generation: state.generation + 1 }
    case 'cancel':
    case 'expire':
      if (state.status !== 'ready' && state.status !== 'awaiting') return state
      return {
        ...state, generation: state.generation + 1,
        status: event.type === 'cancel' ? 'cancelled' : 'expired',
      }
    case 'result':
      return state.status === 'awaiting' ? { ...state, status: 'ready', fields: event.fields } : state
    case 'correct':
      return state.status === 'ready' ? {
        ...state, fields: { ...state.fields, [event.field]: { value: event.value, uncertain: false } },
      } : state
    case 'confirm':
      return state
  }
}

const copy = {
  en: {
    title: 'Sample receipt review', amount: 'Amount', unit: 'Currency unit',
    date: 'Date', merchant: 'Merchant', unresolved: 'Needs review',
    awaiting: 'Waiting for sample fields.', cancelled: 'Review cancelled.', expired: 'Review expired.',
    retry: 'Retry sample', cancel: 'Cancel review', confirm: 'Confirm preview',
  },
  fa: {
    title: 'بررسی رسید نمونه', amount: 'مبلغ', unit: 'واحد پول',
    date: 'تاریخ', merchant: 'فروشنده', unresolved: 'نیاز به بررسی',
    awaiting: 'در انتظار اطلاعات نمونه.', cancelled: 'بررسی لغو شد.', expired: 'مهلت بررسی تمام شد.',
    retry: 'تلاش دوباره با نمونه', cancel: 'لغو بررسی', confirm: 'تأیید پیش‌نمایش',
  },
} as const

export function ReceiptReview({ state, onEvent }: { state: ReceiptState; onEvent: (event: Event) => void }) {
  const t = copy[state.locale]
  const generation = state.generation
  const ready = state.status === 'ready'
  const active = ready || state.status === 'awaiting'
  return <section lang={state.locale} dir={state.locale === 'fa' ? 'rtl' : 'ltr'}>
    <h2>{t.title}</h2>
    {state.status !== 'ready' && <p role="status">{t[state.status]}</p>}
    {ready && fieldNames.map(field => {
      const value = state.fields[field]
      return <label key={field}>
        <span>{t[field]}</span>
        <input type="text" dir="auto" value={value.value}
          onChange={e => onEvent({ type: 'correct', field, value: e.currentTarget.value, generation })} />
        {!resolved(value) && <span>{t.unresolved}</span>}
      </label>
    })}
    {active && <button type="button" onClick={() => onEvent({ type: 'cancel', generation })}>{t.cancel}</button>}
    <button type="button" onClick={() => onEvent({ type: 'retry', generation })}>{t.retry}</button>
    <button type="button" data-action="confirm" disabled={!ready || fieldNames.some(field => !resolved(state.fields[field]))}
      onClick={() => onEvent({ type: 'confirm', generation })}>{t.confirm}</button>
  </section>
}
