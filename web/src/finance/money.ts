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
  const reverse = entry.kind === 'reversal'
  return [
    {
      entryId: entry.id,
      line: 1,
      account: entry.category,
      side: reverse ? 'credit' : 'debit',
      irr: entry.irr,
    },
    {
      entryId: entry.id,
      line: 2,
      account: entry.wallet,
      side: reverse ? 'debit' : 'credit',
      irr: entry.irr,
    },
  ]
}
export function effective(entries: Entry[]) {
  const latest = new Map<string, Entry>()
  for (const e of entries) {
    if (e.kind !== 'reversal' && (latest.get(e.root)?.version ?? 0) < e.version) latest.set(e.root, e)
  }
  return [...latest.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}
export function paid(entries: Entry[], wallet?: Wallet) {
  return entries.reduce(
    (sum, e) =>
      wallet && e.wallet !== wallet ? sum : sum + BigInt(e.irr) * (e.kind === 'reversal' ? -1n : 1n),
    0n,
  )
}
