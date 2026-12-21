type Locale = 'en' | 'fa-IR'
type Localized = Readonly<Record<Locale, string>>
type DisplayAmount = { readonly quantity: string; readonly unit: 'rial' | 'toman' }
type Candidate = { readonly id: string; readonly version: string; readonly title: Localized; readonly day?: string }
export type ReviewCandidate = Candidate & (
  | { readonly kind: 'task' | 'dismiss'; readonly before: Localized; readonly after: Localized }
  | { readonly kind: 'time'; readonly before: Localized; readonly clarification: Localized }
  | { readonly kind: 'correction'; readonly originalDay: string; readonly beforeAmount: DisplayAmount;
      readonly afterAmount: DisplayAmount; readonly warning: Localized }
)
type Selection = { readonly id: string; readonly version: string }
type ReviewScope = { readonly workspace: string; readonly candidates: readonly ReviewCandidate[] }
export type ReviewState = { readonly workspace: string; readonly selected: readonly Selection[] }
type ReviewEvent = { type: 'toggle'; id: string; version: string } | { type: 'workspace'; workspace: string }

const LIMIT = 2

export function selectAssistantChanges(state: ReviewState, scope: ReviewScope, event: ReviewEvent): ReviewState {
  if (event.type === 'workspace') {
    return event.workspace === state.workspace ? state : { workspace: event.workspace, selected: [] }
  }
  if (scope.workspace !== state.workspace) return state
  const candidate = scope.candidates.find(item => item.id === event.id)
  if (!candidate || candidate.version !== event.version || candidate.kind === 'time') return state
  if (state.selected.some(item => item.id === event.id)) {
    return { ...state, selected: state.selected.filter(item => item.id !== event.id) }
  }
  if (state.selected.length >= LIMIT) return state
  return { ...state, selected: [...state.selected, { id: candidate.id, version: candidate.version }] }
}

const COPY = {
  en: {
    title: 'Review changes', before: 'Before', after: 'After', date: 'Date', version: 'Version',
    originalDay: 'Original day', selected: 'Selected', pick: 'Select', limit: 'Choose up to two items.',
    stale: 'Review the changed selection.', empty: 'No candidates to review.', rial: 'rial', toman: 'toman',
  },
  'fa-IR': {
    title: 'بررسی تغییرات', before: 'قبل', after: 'بعد', date: 'تاریخ', version: 'نسخه',
    originalDay: 'روز اصلی', selected: 'انتخاب‌شده', pick: 'انتخاب', limit: 'حداکثر دو مورد را انتخاب کنید.',
    stale: 'انتخاب تغییرکرده را دوباره بررسی کنید.', empty: 'موردی برای بررسی نیست.', rial: 'ریال', toman: 'تومان',
  },
}

type ReviewProps = {
  readonly locale: Locale
  readonly scope: ReviewScope
  readonly state: ReviewState
  readonly onSelect?: (event: ReviewEvent) => void
}

export function AssistantChangeReview({ locale, scope, state, onSelect }: ReviewProps) {
  const copy = COPY[locale]
  const candidates = scope.workspace === state.workspace ? scope.candidates : []
  const stale = state.selected.some(selection =>
    !candidates.some(candidate => candidate.id === selection.id && candidate.version === selection.version),
  )
  const amount = (value: DisplayAmount) => `${value.quantity} ${copy[value.unit]}`

  return (
    <section lang={locale} dir={locale === 'fa-IR' ? 'rtl' : 'ltr'}>
      <h1>{copy.title}</h1>
      {candidates.length === 0 && <p role="status">{copy.empty}</p>}
      {candidates.length > LIMIT && <p>{copy.limit}</p>}
      {stale && <p role="status">{copy.stale}</p>}
      {candidates.map(candidate => {
        const { id, version } = candidate
        const selected = state.selected.some(item => item.id === id)
        const disabled = candidate.kind === 'time' || (!selected && state.selected.length >= LIMIT)

        return (
          <section key={id}>
            <h2>{candidate.title[locale]}</h2>
            <p>{copy.version} {version}</p>
            {candidate.kind === 'correction' ? (
              <>
                <p>{copy.originalDay} {candidate.originalDay}</p>
                <p>{copy.before} {amount(candidate.beforeAmount)}</p>
                <p>{copy.after} {amount(candidate.afterAmount)}</p>
                <p>{candidate.warning[locale]}</p>
              </>
            ) : (
              <>
                {candidate.day && <p>{copy.date} {candidate.day}</p>}
                <p>{copy.before} {candidate.before[locale]}</p>
                {candidate.kind === 'time'
                  ? <p>{candidate.clarification[locale]}</p>
                  : <p>{copy.after} {candidate.after[locale]}</p>}
              </>
            )}
            <button type="button" aria-pressed={selected} disabled={disabled}
              onClick={() => onSelect?.({ type: 'toggle', id, version })}>
              {selected ? copy.selected : copy.pick}
            </button>
          </section>
        )
      })}
    </section>
  )
}
