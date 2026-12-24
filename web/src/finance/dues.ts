import { money } from './money'
import { persianDate, persianMonth } from './persian'
import { uuid7 } from '../ids'

export type Plan = {
  type: 'installment' | 'check' | 'rent'
  title: string
  irr: string
  first: string
  count: number
  missing: 'last' | 'skip'
  /** Absent means Gregorian. Saved slots hold explicit dates, so this is an input and is never stored. */
  calendar?: 'gregorian' | 'persian'
}
export type Due = Pick<Plan, 'type' | 'title' | 'irr' | 'count'> & {
  id: string
  planId: string
  day: string
  number: number
}

export type ArchivedDue = Due & (
  | { state: 'open' | 'cancelled'; paymentId?: never }
  | { state: 'paid'; paymentId: string }
)

export function schedule(plan: Plan) {
  const {type, title, first, count, irr, missing, calendar = 'gregorian'} = plan
  const amount = money(irr, 'rial')
  const anchor = new Date(first + 'T00:00:00Z')
  if (!['installment','check','rent'].includes(type) || !title.trim() || title.length > 100 ||
    !('irr' in amount) || amount.irr !== irr || !Number.isInteger(count) || count < 1 || count > 120 ||
    type === 'check' && count !== 1 || !['last','skip'].includes(missing) ||
    !['gregorian','persian'].includes(calendar) ||
    !/^\d{4}-\d\d-\d\d$/.test(first) || first < '1900-01-01' || first > '2200-12-31' ||
    !Number.isFinite(anchor.valueOf()) || anchor.toISOString().slice(0,10) !== first) throw Error('schedule')
  const dates: string[] = []
  for (let offset = 0; dates.length < count; ++offset) {
    if (calendar === 'persian') {
      const {date, missing: absent} = persianMonth(first, offset)
      if (date.getUTCFullYear() > 2200) throw Error('schedule')
      if (!absent || missing === 'last') dates.push(date.toISOString().slice(0,10))
      continue
    }
    const end = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + offset + 1, 0))
    if (end.getUTCFullYear() > 2200) throw Error('schedule')
    if (end.getUTCDate() < anchor.getUTCDate() && missing === 'skip') continue
    end.setUTCDate(Math.min(anchor.getUTCDate(), end.getUTCDate()))
    dates.push(end.toISOString().slice(0,10))
  }
  return dates
}

export function createDues(plan: Plan): Due[] {
  const planId = uuid7()
  const {type,title,irr,count} = plan
  return schedule(plan).map((day,i) => ({
    type,title:title.trim(),irr,count,planId,id:uuid7(),number:i+1,day,
  }))
}

const months = {
  fa: ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'],
  en: ['Farvardin','Ordibehesht','Khordad','Tir','Mordad','Shahrivar','Mehr','Aban','Azar','Dey','Bahman','Esfand'],
}

/** Show a due date in the plan's own calendar. Gregorian stays in the ISO form used by the date input. */
export function dueLabel(iso: string, calendar: Plan['calendar'], fa: boolean) {
  if (calendar !== 'persian' || iso < '1900-01-01' || iso > '2200-12-31') return iso
  const {year, month, day} = persianDate(iso)
  const digits = new Intl.NumberFormat(fa ? 'fa-IR' : 'en-US', {useGrouping:false})
  return [digits.format(day), months[fa ? 'fa' : 'en'][month - 1], digits.format(year)].join(' ')
}
