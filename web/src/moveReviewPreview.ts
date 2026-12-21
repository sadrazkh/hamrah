type Locale = 'en' | 'fa-IR'
type TimeRange = { readonly start: string; readonly end: string }

export type MoveCandidate = {
  readonly id: string
  readonly previous: TimeRange
  readonly proposed: TimeRange
  readonly reminderMinutes: number | null
  readonly conflicting: boolean
}

type ReviewInput = {
  readonly moves: readonly MoveCandidate[]
  readonly selectedId: string | null
  readonly proposalVersion: string
  readonly currentVersion: string
  readonly locale: Locale
}

type MoveImpact = {
  readonly id: string
  readonly previous: string
  readonly proposed: string
  readonly scope: string
  readonly reminder: string
}

type BlockedStatus = 'unselected' | 'stale' | 'conflict' | 'invalid'
type Review =
  | { status: BlockedStatus; canConfirm: false; impact: null }
  | { status: 'ready'; canConfirm: true; impact: MoveImpact }

const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const VERSION = /^[1-9]\d*(?![\s\S])/

function validRange({ start, end }: TimeRange) {
  return start.length === 5 && end.length === 5 && CLOCK_TIME.test(start) && CLOCK_TIME.test(end) && start < end
}

function blocked(status: BlockedStatus): Review {
  return { status, canConfirm: false, impact: null }
}

const COPY = {
  en: { scope: 'This block only', none: 'No reminder', starts: 'At start', minutes: 'minutes before' },
  'fa-IR': { scope: 'فقط همین بازه', none: 'بدون یادآوری', starts: 'هنگام شروع', minutes: 'دقیقه قبل' },
}

export function reviewMove({ moves, selectedId, proposalVersion, currentVersion, locale }: ReviewInput): Review {
  if (!selectedId) return blocked('unselected')
  if (!VERSION.test(proposalVersion) || !VERSION.test(currentVersion)) return blocked('invalid')
  if (proposalVersion !== currentVersion) return blocked('stale')
  const candidates = moves.filter(move => move.id === selectedId)
  if (candidates.length === 0) return blocked('unselected')
  if (candidates.length !== 1) return blocked('invalid')
  const move = candidates[0]
  if (move.conflicting) return blocked('conflict')
  const minutes = move.reminderMinutes
  if (!validRange(move.previous) || !validRange(move.proposed) ||
      (minutes !== null && (!Number.isSafeInteger(minutes) || minutes < 0 || minutes > 10080))) return blocked('invalid')
  const copy = COPY[locale]
  const number = new Intl.NumberFormat(locale, { useGrouping: false })
  return {
    status: 'ready', canConfirm: true,
    impact: {
      id: move.id,
      previous: `${move.previous.start}–${move.previous.end}`,
      proposed: `${move.proposed.start}–${move.proposed.end}`,
      scope: copy.scope,
      reminder: minutes === null ? copy.none : minutes === 0 ? copy.starts : `${number.format(minutes)} ${copy.minutes}`,
    },
  }
}

export function declineMove(moves: readonly MoveCandidate[], selectedId: string | null): readonly MoveCandidate[] {
  return selectedId && moves.filter(move => move.id === selectedId).length === 1
    ? moves.filter(move => move.id !== selectedId)
    : moves
}
