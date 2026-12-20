import { digits, money, type Purchase } from '../finance/money'
import { localDay, nextDay, type Task } from '../planning/calendar'
import { uuid7 } from '../ids'

export type Draft = {
  id: string
  version: number
  message: string
  capturedAt: string
  zone: string
  purchase?: Purchase
  task?: Task
}
const spending = /خرید|دادم|پرداخت|خرج|تومان|تومن|ریال|\b(?:spent|paid|bought|tomans?|rials?)\b/i
const futureAction = /پرداخت\s*(?:کنم|کنید|کن)|بپردازم|پاس\s*کنم|یاد(?:م\s*بنداز|آوری)|\b(?:pay|remind)\b/i
const completed = /دادم|پرداخت\s*کردم|خریدم|خرج\s*کردم|\b(?:paid|spent|bought)\b/i
const days = /پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b|فردا|امروز|\b(?:today|tomorrow)\b/gi
const later = /پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b/i
const planning = /فردا|ساعت|تماس|زنگ|یادآوری|\b(?:call|tomorrow|remind|task)\b/i

function purchase(text: string, day: string, en: boolean): Purchase {
  // Never reinterpret a fractional, negative or multi-number phrase as a smaller amount.
  const clean = digits(text)
  const unsafe = /[-−]\s*\d|\d[.٫:]\d/.test(clean) || clean.match(/\d[\d,]*/g)?.length !== 1
  const match = !unsafe
    ? clean.match(/(\d[\d,]*)\s*(هزار|میلیون|thousand|million|k)?\s*(تومان|تومن|ریال|tomans?|rials?)?/i)
    : null
  const [, amount, scale, unit] = match ?? []
  const factor = /میلیون|million/i.test(scale) ? 1000000n : scale ? 1000n : 1n
  const parsed = amount && money(amount, 'rial')
  const value = parsed && 'irr' in parsed ? BigInt(parsed.irr) * factor : null
  const exact = value && money(String(value), /ریال|rial/i.test(unit) ? 'rial' : 'toman')
  const coffee = /قهوه|coffee/i.test(text)
  const food = /ناهار|غذا|شام|خوراک|lunch|dinner|food/i.test(text)
  const transport = /تاکسی|اسنپ|بنزین|taxi|fuel/i.test(text)
  return {
    id: uuid7(),
    title: coffee ? (en ? 'Coffee' : 'خرید قهوه') : text.trim(),
    wallet: /کارت|بانک|bank|card/i.test(text) ? 'bank' : 'wallet',
    category: coffee || food ? 'food' : transport ? 'transport' : 'other',
    irr: unit && exact && 'irr' in exact ? exact.irr : null,
    suggestion: value ? String(value) : null,
    businessDate: day,
  }
}

function task(text: string, day: string): Task {
  const normalized = digits(text)
  const clock = /(?:ساعت\s*|\bat\s+)([0-9]{1,2})(?::([0-9]{2}))?(?![0-9:])\s*(am|pm|صبح|عصر|شب)?/i
  const time = normalized.match(clock)
  let hour = Number(time?.[1])
  const marker = time?.[3]
  const valid = hour < 24 && Number(time?.[2] ?? 0) < 60 && (!marker || (hour >= 1 && hour <= 12))
  if (marker) hour = (hour % 12) + (/pm|عصر|شب/i.test(marker) ? 12 : 0)
  const dueTime = valid ? String(hour).padStart(2, '0') + ':' + (time?.[2] ?? '00') : ''
  const date = later.test(text) ? nextDay(nextDay(day)) : /فردا|\btomorrow\b/i.test(text) ? nextDay(day) : day
  // Leave malformed times visible rather than silently truncating or dropping them.
  const title = (valid ? normalized.replace(clock, ' ') : normalized)
    .replace(/پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b|فردا|امروز|\btomorrow\b|\btoday\b|remind me to/gi, ' ')
    .replace(/[.!،]\s*$/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^با\s+(.+?)\s+(?:تماس بگیرم|زنگ بزنم)$/, 'تماس با $1')
  return { id: uuid7(), title: title || text, dueDate: date, dueTime, done: false }
}

export function parse(
  message: string,
  en: boolean,
  at: Date,
  zone: string,
  manual?: 'task' | 'purchase',
): Draft {
  const day = localDay(at, zone)
  const draft: Draft = { id: uuid7(), version: 1, message, zone, capturedAt: at.toISOString() }
  const pieces = manual
    ? [message]
    : message.split(/[،؛;\n]|[.,]\s+|\s+(?:و|and)\s+(?=پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b|فردا|تماس|ساعت|call|tomorrow)/i)
  for (const piece of pieces) {
    const text = piece.trim()
    if (!text) continue
    const planned = futureAction.test(text)
    const ambiguous = (text.match(days)?.length ?? 0) > 1 || (planned ? completed.test(text) : spending.test(text) && planning.test(text))
    const type = manual ?? (ambiguous ? undefined : planned || planning.test(text) ? 'task' : spending.test(text) ? 'purchase' : undefined)
    if (!type || draft[type]) return { ...draft, task: undefined, purchase: undefined }
    if (type === 'purchase') draft.purchase = purchase(text, day, en)
    else draft.task = task(text, day)
  }
  return draft
}
