type Scope = 'occurrence' | 'future'
type Slot = { day: string; time: string | null } & (
  | { reminder: 'default' | 'override'; alertTime: string }
  | { reminder: 'off' | 'none'; alertTime: null }
)
type Row = { id: string; before: Slot; after: Slot }

export type SeriesPreviewInput = {
  language: 'en' | 'fa'
  selectedId: string
  requestedScope?: Scope
  reviewedVersion: string
  currentVersion: string | null
  rows: readonly Row[]
}

const translations = {
  en: {
    occurrence: 'This occurrence only', future: 'This and future occurrences',
    default: 'Default reminder', off: 'Reminder off', override: 'Custom reminder', none: 'No time or reminder',
  },
  fa: {
    occurrence: 'فقط این نوبت', future: 'این نوبت و نوبت‌های آینده',
    default: 'یادآوری پیش‌فرض', off: 'یادآوری خاموش', override: 'یادآوری اختصاصی', none: 'بدون زمان و یادآوری',
  },
} as const

/** Presents supplied review rows. Future scope is explicit and caller-provided. */
export function seriesPreview(input: SeriesPreviewInput) {
  const scope = input.requestedScope ?? 'occurrence'
  const labels = translations[input.language]
  const visible = scope === 'future' ? input.rows : input.rows.filter(row => row.id === input.selectedId)
  const slot = (value: Slot) => ({ ...value, reminderLabel: labels[value.reminder] })
  return {
    dir: input.language === 'fa' ? 'rtl' as const : 'ltr' as const,
    scope,
    scopeLabel: labels[scope],
    rows: visible.map(row => ({ id: row.id, before: slot(row.before), after: slot(row.after) })),
    canConfirm: Boolean(input.reviewedVersion) && input.currentVersion === input.reviewedVersion &&
      visible.some(row => row.id === input.selectedId) && new Set(visible.map(row => row.id)).size === visible.length,
  }
}
