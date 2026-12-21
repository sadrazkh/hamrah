import { limit, type Unit } from './finance/money'

type SavingsSnapshot = Readonly<{
  targetIrr: string
  postedIrr: string
  hidden: boolean
  allocationStale: boolean
}>

type Locale = 'fa' | 'en'

type SavingsPreview =
  | { status: 'hidden'; canConfirm: false }
  | {
    status: 'in-progress' | 'reached'
    target: string
    posted: string
    remaining: string
    canConfirm: boolean
  }

function wholeRials(value: string) {
  if (!/^(?:0|-?[1-9][0-9]*)(?![\s\S])/.test(value)) throw new RangeError('Expected whole rial amount')
  return BigInt(value)
}

// Match the existing display policy. Amounts with a rial remainder stay in rials.
function display(irr: bigint, locale: Locale, unit: Unit) {
  const toman = unit === 'toman' && irr % 10n === 0n
  const amount = toman ? irr / 10n : irr
  const suffix = locale === 'fa' ? (toman ? 'تومان' : 'ریال') : (toman ? 'tomans' : 'rials')
  return `${amount.toLocaleString(locale)} ${suffix}`
}

/** Format supplied posted progress for review without deriving it from the ledger. */
export function savingsPreview(snapshot: SavingsSnapshot, locale: Locale, unit: Unit): SavingsPreview {
  if (snapshot.hidden) return { status: 'hidden', canConfirm: false }

  const target = wholeRials(snapshot.targetIrr)
  if (target <= 0n || target > limit) throw new RangeError('Invalid savings target')
  const posted = wholeRials(snapshot.postedIrr)
  const reached = posted >= target

  return {
    status: reached ? 'reached' : 'in-progress',
    target: display(target, locale, unit),
    posted: display(posted, locale, unit),
    remaining: display(reached ? 0n : target - posted, locale, unit),
    canConfirm: !snapshot.allocationStale,
  }
}
