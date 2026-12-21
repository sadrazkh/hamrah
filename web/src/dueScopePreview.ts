import { validDay } from './planning/calendar'

export type DueRow = Readonly<{
  id: string
  state: 'open' | 'paid' | 'cancelled'
  version: string
  dueDay: string
  originalDay?: string
}>

type SingleScope = { kind: 'selected'; id: string }
type Scope = { kind: 'none' } | SingleScope | { kind: 'future'; ids: readonly string[] }

type Review = Readonly<
  { action: 'cancel'; scope: Scope } |
  { action: 'defer'; scope: SingleScope | { kind: 'none' }; proposedDay?: string }
>

const copy = {
  en: {
    cancel: 'Cancel due date', defer: 'Defer due date',
    none: 'No selection', selected: 'Selected slot', future: 'Future open slots',
    open: 'Open', paid: 'Paid', cancelled: 'Cancelled',
  },
  fa: {
    cancel: 'لغو سررسید', defer: 'تعویق سررسید',
    none: 'بدون انتخاب', selected: 'سررسید انتخاب‌شده', future: 'سررسیدهای باز آینده',
    open: 'باز', paid: 'پرداخت‌شده', cancelled: 'لغوشده',
  },
} as const

function changed(reviewed: readonly DueRow[], latest: readonly DueRow[]) {
  const snapshot = new Map(latest.map(row => [row.id, row]))
  if (latest.length !== reviewed.length || snapshot.size !== latest.length ||
      new Set(reviewed.map(row => row.id)).size !== reviewed.length) return true
  return reviewed.some(row => {
    const current = snapshot.get(row.id)
    return !current || current.version !== row.version || current.state !== row.state ||
      current.dueDay !== row.dueDay || current.originalDay !== row.originalDay
  })
}

/** Create a detached review for supplied slots from one authorized plan. */
export function dueScopePreview(
  reviewed: readonly DueRow[], latest: readonly DueRow[], review: Review, locale: keyof typeof copy,
) {
  const labels = copy[locale]
  const scope = review.scope
  // The caller supplies an explicit future set. The display never calculates recurrence or chooses scope.
  const requested = scope.kind === 'none' ? [] : scope.kind === 'selected' ? [scope.id] : scope.ids
  const requestedIds = new Set(requested)
  const selectable = reviewed.filter(row => row.state === 'open')
  const selectedIds = selectable.filter(row => requestedIds.has(row.id)).map(row => row.id)
  const selectionValid = requested.length === requestedIds.size &&
    requested.every(id => reviewed.some(row => row.id === id)) && selectedIds.length > 0
  const proposedDay = review.action === 'defer' ? review.proposedDay ?? null : null
  const stale = changed(reviewed, latest)
  const validDeferral = review.action !== 'defer' || !!proposedDay && validDay(proposedDay) &&
    selectedIds.length === 1 && reviewed.some(row => row.id === selectedIds[0] && proposedDay > row.dueDay)

  return {
    actionLabel: labels[review.action],
    scopeLabel: labels[scope.kind],
    rows: reviewed.map(row => ({
      id: row.id,
      version: row.version,
      statusLabel: labels[row.state],
      originalDay: row.originalDay ?? row.dueDay,
      currentDay: row.dueDay,
      proposedDay: selectedIds.includes(row.id) ? proposedDay : null,
    })),
    selectableIds: selectable.map(row => row.id),
    selectedIds,
    stale,
    canConfirm: !stale && selectionValid && validDeferral,
  }
}
