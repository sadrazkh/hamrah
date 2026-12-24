import type { Draft } from '../assistant/parse'
import type { ArchivedDue, Due } from '../finance/dues'
import { assess, paid, type Account, type Entry, type Wallet } from '../finance/money'
import { validDay, validTask } from '../planning/calendar'
import type { Routines } from '../storage/routines'

export type Selection = 'both' | 'purchase' | 'task'
export type Space = {
  projects?: import('../storage/guest-projects').GuestProject[]
  writings?: Writing[]
  routines?: Routines
  id: string
  version: number
  draft?: Draft
  dues?: Due[]
  closedDues?: ArchivedDue[]
  accounts: Record<Wallet, Account>
}
export function question(space: Space, entries: Entry[], selection: Selection) {
  const d = space.draft
  if (selection !== 'purchase' && (!d?.task || !validTask(d.task))) throw Error('task')
  if (selection === 'task') return null
  const p = d?.purchase
  if (!p?.irr || !p.title.trim()) throw Error('amount')
  if (!validDay(p.businessDate)) throw Error('date')
  if (p.income) return null
  const result = assess(space.accounts[p.wallet], paid(entries, p.wallet), p.irr)
  return result.policy === 'allow' ? null : result
}
import type { Writing } from '../storage/writing'
