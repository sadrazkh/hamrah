import { validDay } from '../planning/calendar'

export type Unit = 'toman' | 'rial'
export const limit = 9223372036854775807n
export function digits(value: string) {
  return value.replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) % 16)).replaceAll('٬', ',')
}

// Never pass currency through a JS Number, including during unit conversion.
export function money(
  text: string,
  unit: Unit | null,
): { irr: string } | { error: 'invalid' | 'overflow' | 'ambiguous' } {
  const clean = digits(text.trim())
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(clean)) return { error: 'invalid' }
  const significant = clean.replaceAll(',', '').replace(/^0+/, '')
  if (!significant) return { error: 'invalid' }
  if (unit === null) return { error: 'ambiguous' }
  if (significant.length > 19) return { error: 'overflow' }
  const value = BigInt(significant) * (unit === 'toman' ? 10n : 1n)
  return value <= limit ? { irr: String(value) } : { error: 'overflow' }
}

export type Policy = 'allow' | 'warn' | 'block'
export type Account = { opening: string | null; unknown: Policy; negative: Policy }
export type Wallet = 'wallet' | 'bank'
export type Category = 'food' | 'transport' | 'other'

export function assess(account: Account, paid: bigint, amount: string) {
  if (account.opening === null) return { code: 'balance.unknown', policy: account.unknown } as const
  if (BigInt(account.opening) - paid < BigInt(amount)) {
    return { code: 'balance.negative', policy: account.negative } as const
  }
  return { code: 'ok', policy: 'allow' } as const
}

export type Purchase = {
  id: string
  title: string
  wallet: Wallet
  category: Category
  irr: string | null
  suggestion: string | null
  businessDate: string
  /** Money received. Absent on an expense, as in every record from before income was supported. */
  income?: true
}
export type Entry = Purchase & {
  irr: string
  root: string
  version: number
  kind: 'purchase' | 'reversal' | 'replacement'
  previous?: string
  createdAt: string
  capturedAt?: string
}
export function postings(entry: Entry) {
  const parsed = money(entry.irr, 'rial')
  if (!('irr' in parsed) || parsed.irr !== entry.irr) throw Error('amount')
  // An expense debits its category and credits the wallet. An income and a reversal each swap the sides.
  const swap = (entry.kind === 'reversal') !== !!entry.income
  return [
    {
      entryId: entry.id,
      line: 1,
      account: entry.income ? 'income' : entry.category,
      side: swap ? 'credit' : 'debit',
      irr: entry.irr,
    },
    {
      entryId: entry.id,
      line: 2,
      account: entry.wallet,
      side: swap ? 'debit' : 'credit',
      irr: entry.irr,
    },
  ]
}
/** The current version of every record. A chain that ends in a reversal is a deleted record. */
export function effective(entries: Entry[]) {
  const latest = new Map<string, Entry>()
  const reversed = new Set(entries.map((e) => e.kind === 'reversal' && e.previous))
  for (const e of entries) {
    if (e.kind !== 'reversal' && (latest.get(e.root)?.version ?? 0) < e.version) latest.set(e.root, e)
  }
  return [...latest.values()].filter((e) => !reversed.has(e.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}
/** Money out minus money in. Negative when more was received than spent. */
export function paid(entries: Entry[], wallet?: Wallet) {
  return entries.reduce(
    (sum, e) =>
      wallet && e.wallet !== wallet ? sum : sum + BigInt(e.irr) * ((e.kind === 'reversal') !== !!e.income ? -1n : 1n),
    0n,
  )
}
/** The fields a correction may replace. An expense never becomes an income or the reverse. */
export type Correction = Pick<Entry, 'title' | 'businessDate' | 'category' | 'wallet' | 'irr'>
export const entryTitleLimit = 120
export const correctable = ['title', 'businessDate', 'category', 'wallet', 'irr'] as const

/** Older saved titles and days may stay as they are, but a new value must be within the limits. */
export function validCorrection(current: Entry, next: Correction, today: string) {
  const amount = money(next.irr, 'rial')
  return correctable.some((key) => current[key] !== next[key]) && !!next.title.trim() &&
    (next.title.length <= entryTitleLimit || next.title === current.title) &&
    (next.businessDate === current.businessDate || validDay(next.businessDate) && next.businessDate <= today) &&
    ['wallet', 'bank'].includes(next.wallet) && 'irr' in amount && amount.irr === next.irr &&
    (current.income ? ['other'] : ['food', 'transport', 'other']).includes(next.category)
}

const none = { code: 'ok', policy: 'allow' } as const
/** Deleting an income takes its money out of the wallet. Deleting an expense gives money back. */
export function assessDeletion(accounts: Record<Wallet, Account>, entries: Entry[], current: Entry) {
  return current.income ? assess(accounts[current.wallet], paid(entries, current.wallet), current.irr) : none
}
/** Only money that leaves a wallet because of the correction needs a decision by its account policy. */
export function reassess(accounts: Record<Wallet, Account>, entries: Entry[], current: Entry,
  next: Pick<Entry, 'wallet' | 'irr'>) {
  if (current.wallet !== next.wallet) {
    const from = current.income ? current.wallet : next.wallet
    return assess(accounts[from], paid(entries, from), current.income ? current.irr : next.irr)
  }
  const account = accounts[current.wallet], out = paid(entries, current.wallet)
  if (current.irr === next.irr) return none
  if (!current.income) return assess(account, out - BigInt(current.irr), next.irr)
  const less = BigInt(current.irr) - BigInt(next.irr)
  return less > 0n ? assess(account, out, String(less)) : none
}
