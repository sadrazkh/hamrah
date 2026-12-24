import { readIncome } from './parse'

/** An income found in a message, before it is entered in the cloud ledger. Nothing here has been sent or saved. */
export type IncomeOffer = {
  title: string
  day: string
  irr: string | null
  /** What an unclear amount can mean, in rials. The person chooses. */
  choices: string[]
  /** The other parts of the message in their own words. They are not part of this income. */
  rest: string[]
}

export function incomeOffer(message: string, en: boolean, at: Date, zone: string): IncomeOffer | undefined {
  const found = readIncome(message, en, at, zone)
  if (!found) return
  const { title, businessDate, irr, suggestion } = found.income
  const number = irr || !suggestion ? 0n : BigInt(suggestion)
  // "80" often means 80 thousand. A number that already reaches a million does not. The guest review does the same.
  const choices = [number < 1_000_000n ? number * 1000n : 0n, number]
    .map((toman) => toman * 10n).filter((value) => value > 0n && value <= 9223372036854775807n).map(String)
  return { title: title.slice(0, 500), day: businessDate, irr, choices, rest: found.rest }
}
