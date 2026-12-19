import { uuid7 } from '../ids'
import { localDay } from '../planning/calendar'
import { rial, type MoneyCommand } from './cloud-finance'
import type { CloudData } from './cloud'

export const modes = ['warn', 'block', 'allow'] as const
export type Policy = {
  id: string; version: string; unknown: string; negative: string; known: boolean; opened?: string
}
export function policiesFor(data: CloudData) {
  const policies = new Map<string,Policy>()
  for (const {kind, id, version, value} of data.rows.values()) {
    if (kind !== 'balance_policy' || !value?.accountId) continue
    const unknown = String(value?.unknownPolicy), negative = String(value?.negativePolicy)
    if (![unknown, negative].every(v => modes.some(m => m === v))) continue
    const known = value.openingState === 'zero' || value.openingState === 'posted'
    policies.set(String(value.accountId), {id,version,unknown,negative,known,
      opened: known && value.openingDate ? String(value.openingDate) : undefined})
  }
  return policies
}

export function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0,10) === day && day >= '1900-01-01' && day <= '2200-12-31'
}
export function policyCommand(policy: Policy, unknown: string, negative: string, opening?: string, date?: string): MoneyCommand {
  if (![unknown, negative].every(v => modes.some(m => m === v)) ||
      (opening === undefined) !== (date === undefined) ||
      opening !== undefined && (policy.known || rial(opening, false, true) !== opening || !validDay(date!)))
    throw Error('policy.invalid')
  const payload: Record<string,string> = {unknownPolicy:unknown, negativePolicy:negative}
  if (opening !== undefined) Object.assign(payload, {openingAmount:opening, openingDate:date})
  return {operationId:uuid7(), entityId:policy.id, type:'SetBalancePolicy', baseVersion:policy.version, payload}
}

export type Range = { start: string; end: string }
export function rangeFor(period: string, persian: boolean, now = new Date()): Range {
  const end = localDay(now, 'Asia/Tehran')
  if (period === 'all') return {start:'1900-01-01', end:'2200-12-31'}
  const fmt = new Intl.DateTimeFormat(persian ? 'en-US-u-ca-persian' : 'en-US', {
    day:'numeric', month:'numeric', year:'numeric', timeZone:'UTC',
  })
  const day = new Date(end)
  function part(key: 'day' | 'month') {
    return Number(fmt.formatToParts(day).find(p => p.type === key)!.value)
  }
  function firstDay() { day.setUTCDate(day.getUTCDate() + 1 - part('day')) }
  const iso = () => day.toISOString().slice(0, 10)
  firstDay()
  if (period === 'previous') {
    day.setUTCDate(day.getUTCDate() - 1)
    const previousEnd = iso()
    firstDay()
    return {start:iso(), end:previousEnd}
  }
  if (period === 'year') {
    const months = part('month') - 1
    for (let i=0; i<months; i++) {
      day.setUTCDate(day.getUTCDate()-1)
      firstDay()
    }
  }
  return {start:iso(), end}
}

// All signed lines participate, including fees and reversal lines. A correction belongs to its original business date.
export function report(data: CloudData, {start, end}: Range) {
  if (!validDay(start) || !validDay(end) || start > end) throw Error('report.date')
  const policies = policiesFor(data)
  const categories = new Map<string,{name:string; kind:string; amount:bigint}>()
  const wallets = new Map<string,{name:string; amount:bigint; days: Map<string,bigint>; since?:string}>()
  for (const row of data.rows.values()) {
    if (row.kind !== 'ledger_account' || !row.value) continue
    const {name, accountClass, kind} = row.value
    if (accountClass === 'expense' || accountClass === 'income')
      categories.set(row.id,{name:String(name), kind:accountClass, amount:0n})
    else if (kind === 'cash' || kind === 'bank')
      wallets.set(row.id,{name:String(name), amount:0n, days:new Map(), since:policies.get(row.id)?.opened})
  }
  let income = 0n, expense = 0n
  for (const {kind, value} of data.rows.values()) {
    if (kind !== 'posting' || !value) continue
    const date = String(data.rows.get('entry/' + value.entryId)?.value?.businessDate)
    if (date > end || date < start) continue
    const delta = BigInt(String(value.amount)) * (value.side === 'debit' ? 1n : -1n)
    const id = String(value.accountId)
    const group = categories.get(id)
    if (group?.kind === 'expense') { expense += delta; group.amount += delta }
    if (group?.kind === 'income') { income -= delta; group.amount -= delta }
    const wallet = wallets.get(id)
    if (wallet) {
      wallet.amount += delta
      wallet.days.set(date, (wallet.days.get(date) ?? 0n) + delta)
    }
  }
  const initial = new Map<string,bigint>()
  for (const {kind, value} of data.rows.values()) {
    if (kind !== 'posting' || !value || !wallets.has(String(value.accountId))) continue
    if (String(data.rows.get('entry/' + value.entryId)?.value?.businessDate) >= start) continue
    const key = String(value.accountId)
    initial.set(key, (initial.get(key) ?? 0n) + BigInt(String(value.amount)) * (value.side === 'debit' ? 1n : -1n))
  }
  const movement = [...wallets].map(([id,w]) => {
    let running = initial.get(id) ?? 0n
    let low: bigint | undefined, day: string | undefined
    if (w.since && w.since <= start && !w.days.has(start)) w.days.set(start, 0n)
    for (const date of [...w.days.keys()].sort()) {
      running += w.days.get(date)!
      if (w.since && date >= w.since && running < (low ?? 0n)) { low = running; day = date }
    }
    return { id, name:w.name, amount:w.amount, low, day }
  })
  const groups = [...categories].filter(([,v])=>v.amount!==0n)
    .sort(([,a],[,b])=>a.amount===b.amount ? 0 : a.amount>b.amount ? -1 : 1)
  return {income, expense, net:income-expense, groups, movement}
}
