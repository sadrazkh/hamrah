import type { ReactElement } from 'react'

const SECTIONS = ['today', 'calendar', 'account', 'report'] as const
type Section = typeof SECTIONS[number]
type Locale = 'en' | 'fa-IR'
type PreviewItem = { readonly id: string; readonly title: string }
type PreviewData = Partial<Record<Section, readonly PreviewItem[]>>

const COPY = {
  en: {
    today: 'Today', calendar: 'Calendar', account: 'Account', report: 'Report',
    empty: 'No items to show.', unavailable: 'Preview unavailable.', expired: 'Preview expired.',
    navigation: 'Mini App sections',
  },
  'fa-IR': {
    today: 'امروز', calendar: 'تقویم', account: 'حساب', report: 'گزارش',
    empty: 'موردی برای نمایش نیست.', unavailable: 'پیش‌نمایش در دسترس نیست.', expired: 'پیش‌نمایش منقضی شده است.',
    navigation: 'بخش‌های مینی‌اپ',
  },
}

export type MiniShellState = {
  readonly subject: string | null
  readonly visible: boolean
  readonly expired: boolean
  readonly compact: boolean
  readonly section: Section
  readonly selection: Readonly<Partial<Record<Section, string>>>
}

export type MiniShellEvent =
  | { type: 'open'; section: Section }
  | { type: 'select'; id: string }
  | { type: 'resize'; width: number }
  | { type: 'back' | 'close' | 'expire' }
  | { type: 'resume'; subject: string | null }

export function initialMiniShell(subject: string | null): MiniShellState {
  return { subject, visible: true, expired: false, compact: false, section: 'today', selection: {} }
}

export function reduceMiniShell(state: MiniShellState, event: MiniShellEvent): MiniShellState {
  switch (event.type) {
    case 'resize':
      return { ...state, compact: event.width <= 360 }
    case 'resume':
      return event.subject === state.subject
        ? { ...state, visible: true }
        : { ...initialMiniShell(event.subject), compact: state.compact }
    case 'expire':
      return { ...state, expired: true, selection: {} }
    case 'close':
      return { ...state, visible: false }
    case 'back':
      return { ...state, section: 'today' }
    case 'open':
    case 'select':
      if (!state.visible || !state.subject || state.expired) return state
      return event.type === 'open'
        ? { ...state, section: event.section }
        : { ...state, selection: { ...state.selection, [state.section]: event.id } }
  }
}

type MiniShellProps = {
  readonly locale: Locale
  readonly state: MiniShellState
  readonly data: PreviewData
  readonly loading?: boolean
  readonly dataSubject?: string
  readonly onEvent?: (event: MiniShellEvent) => void
}

/** Stateless presentation. The embedding surface owns session validation and data disposal. */
export function MiniShell({ locale, state, data, dataSubject, loading, onEvent }: MiniShellProps): ReactElement | null {
  if (!state.visible) return null
  const copy = COPY[locale]
  const available = !!state.subject && state.subject === dataSubject
  const status = state.expired ? copy.expired : !available ? copy.unavailable : null
  const items = data[state.section] ?? []

  return (
    <section lang={locale} dir={locale === 'fa-IR' ? 'rtl' : 'ltr'}
      style={{ maxInlineSize: '32rem', padding: state.compact ? '0.5rem' : '1rem' }}>
      {status ? <p role="status">{status}</p> : (
        <>
          <nav aria-label={copy.navigation} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {SECTIONS.map(section => (
              <button key={section} type="button" aria-current={section === state.section ? 'page' : undefined}
                onClick={() => onEvent?.({ type: 'open', section })}>
                {copy[section]}
              </button>
            ))}
          </nav>
          <h1>{copy[state.section]}</h1>
          {loading ? <p role="status">{locale === 'en' ? 'Loading…' : 'در حال دریافت…'}</p> : items.length > 0 ? (
            <ul>
              {items.map(item => (
                <li key={item.id}>
                  <button type="button" aria-pressed={state.selection[state.section] === item.id}
                    onClick={() => onEvent?.({ type: 'select', id: item.id })}>
                    {item.title}
                  </button>
                </li>
              ))}
            </ul>
          ) : <p role="status">{copy.empty}</p>}
        </>
      )}
    </section>
  )
}
