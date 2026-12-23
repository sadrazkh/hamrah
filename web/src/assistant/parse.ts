import { digits, money, type Purchase } from '../finance/money'
import { localDay, type Task } from '../planning/calendar'
import { uuid7 } from '../ids'
import { dayNumber, isoDay, normalize, readWhen, resolveDay, resolveTaskDay, without, words, type Now, type When } from './dates'

export type Draft = {
  id: string
  version: number
  message: string
  capturedAt: string
  zone: string
  /** An empty businessDate or dueDate means the person must choose the day before saving. */
  purchase?: Purchase
  task?: Task
}
// These expressions are repeated in Capture.kt and TextParser.cs. The shared phrase fixture covers all three.
const spending = /خرید|دادم|پرداخت|خرج|تومان|تومن|ریال|\b(?:spent|paid|bought|tomans?|rials?)\b/i
const futureAction = /پرداخت\s*(?:کنم|کنید|کن)|بپردازم|پاس\s*کنم|یاد(?:م\s*بنداز|آوری)|\b(?:pay|remind)\b/i
const completed = /دادم|پرداخت\s*کردم|خریدم|خرج\s*کردم|\b(?:paid|spent|bought)\b/i
const planning = /ساعت|تماس|زنگ|یادآوری|انجام|\b(?:call|remind|task)\b/i
/** With an amount, these announce a future purchase or payment. */
const intention = words('باید|می[\\s\\u200c]*خوا(?:م|هم|یم|هیم)|قراره|بخر(?:م|یم|ید)?|بد(?:م|هم|یم|هیم)|buy|must|should|(?:need|want|going|have)\\s+to')
/** Colloquial completed purchases. Needed only when the day alone does not show the direction. */
const settled = words('گرفتم|گرفتیم|زدم|زدیم|دادیم|خریدیم|کردیم|شد|cost')
const negated = words("(?:ن(?:داد|خرید|کرد|پرداخت|گرفت)|نشد)\\S*|didn['’]?t|did\\s+not|haven['’]?t|have\\s+not|never")
const moved = words([
  'واریز\\S*|انتقال\\S*|حواله\\S*|برداشت\\S*|کارت[\\s\\u200c]*به[\\s\\u200c]*کارت|به\\s+(?:حساب|کارت)\\S*',
  'وام\\S*|قرض\\S*|بدهی\\S*|طلب(?:م|ش|مان|مون)?|نسیه|پس[\\s\\u200c]*انداز\\S*|پس\\s+(?:داد|گرفت|فرستاد)\\S*|فروخت\\S*',
  'می[\\s\\u200c]*(?:ده|دهد|دن|دهند|گیرم|گیریم|رسه|رسد)',
  'داد(?:ی|ید|ند|ن)?|(?:تومان|تومن|ریال|پول)\\s+(?:(?:را|رو)\\s+|(?:به|برای|از)\\s+\\S+\\s+)?(?:گرفت|فرستاد|رسید|ریخت)\\S*',
  '(?:got|get|was|were|been)\\s+paid|paid\\s+(?:me|us)|received|earned|refund(?:ed)?|deposit(?:ed)?|sold|income',
  'transfer(?:red)?|withdrew|wired|sent|saved|loans?|borrowed|lent|owed?|debt|repaid|gave\\s+(?:me|us)|got\\s+[0-9][\\s\\S]*\\s+from',
].join('|'))
const income = words('حقوق(?:م|ت|ش|مان|مون)?|دستمزد\\S*|پاداش\\S*|عیدی\\S*|یارانه\\S*|سود|درآمد\\S*|مستمری\\S*|دریافت\\S*|salary|wages?|bonus')
const happened = words('کردم|کردیم|زدم|زدیم|رفتم|رفتیم|گرفتم|گرفتیم|دیدم|دیدیم|داشتم|داشتیم|بودم|بودیم|خوردم|خوردیم|گفتم|گفتیم|' +
  'called|met|had|went|spoke|talked')
const joined = new RegExp('[،؛;\\n]|[.,]\\s+|\\s+(?:و|and)\\s+(?=پس[ \\u200c]*فردا|(?:the\\s+)?day\\s+after\\s+tomorrow|فردا|امشب|دیروز|' +
  'تماس|ساعت|یادم|یادآوری|(?:(?:یک|دو|سه|چهار|چار|پنج)[\\s\\u200c]*)?شنبه|جمعه|call|remind|tomorrow|tonight|yesterday|' +
  '(?:on\\s+)?(?:sun|mon|tues|wednes|thurs|fri|satur)day)', 'i')

function purchase(original: string, text: string, when: When, day: string, en: boolean): Purchase {
  // Never reinterpret a fractional, negative or multi-number phrase as a smaller amount.
  const clean = without(text, when.days)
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
    // A saved title must not keep saying "yesterday". The day has its own field.
    title: coffee ? (en ? 'Coffee' : 'خرید قهوه') : (day && without(original, when.days)) || original,
    wallet: /کارت|بانک|bank|card/i.test(text) ? 'bank' : 'wallet',
    category: coffee || food ? 'food' : transport ? 'transport' : 'other',
    irr: unit && exact && 'irr' in exact ? exact.irr : null,
    suggestion: value ? String(value) : null,
    businessDate: day,
  }
}

function task(text: string, when: When, day: string): Task {
  const { time } = when
  const dueTime = time ? [time.hour, time.minute].map((n) => String(n).padStart(2, '0')).join(':') : ''
  // Leave unread times, and every day word without a chosen day, visible in the title.
  const title = (day ? when.title : text)
    .replace(/remind me to/gi, ' ')
    .replace(/[.!،]\s*$/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^با\s+(.+?)\s+(?:تماس بگیرم|زنگ بزنم)$/, 'تماس با $1')
  return { id: uuid7(), title: title || text, dueDate: day, dueTime, done: false }
}

/** Undefined means that the clause is unclear or cannot be represented. Never fall back to an expense. */
function classify(text: string, when: When): 'purchase' | 'task' | undefined {
  const spent = spending.test(text)
  const planned = futureAction.test(text) || (spent && intention.test(text))
  if ((spent || planned) && negated.test(text)) return
  if (spent && !planned) {
    if (planning.test(text) || moved.test(text) || (income.test(text) && !completed.test(text))) return
    // "Friday 200 tomans" can be a plan or a payment. A completed verb settles it.
    const open = when.refs.some((ref) => ref.kind !== 'offset' || (ref.days === 0 && ref.night))
    return open && !completed.test(text) && !settled.test(text) ? undefined : 'purchase'
  }
  if (planned ? completed.test(text) : happened.test(text)) return
  const dated = when.refs.some((ref) => ref.kind !== 'offset' || ref.days > 0 || (ref.days === 0 && ref.night))
  if (!planned && !planning.test(text) && !dated) return
  return when.vague && !when.refs.length ? undefined : 'task'
}

function localNow(at: Date, zone: string): Now {
  const [hour, minute] = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(at).split(':').map(Number)
  return { today: dayNumber(localDay(at, zone)), minute: hour * 60 + minute }
}

export function parse(
  message: string,
  en: boolean,
  at: Date,
  zone: string,
  manual?: 'task' | 'purchase',
): Draft {
  const now = localNow(at, zone)
  const draft: Draft = { id: uuid7(), version: 1, message, zone, capturedAt: at.toISOString() }
  for (const piece of manual ? [message] : message.split(joined)) {
    const original = piece.trim()
    if (!original) continue
    const text = normalize(original)
    const when = readWhen(text)
    const type = manual ?? classify(text, when)
    const day = type === 'purchase' ? resolveDay(when, now.today, true) : resolveTaskDay(when, now)
    if (!type || draft[type] || (day === undefined && !manual)) return { ...draft, task: undefined, purchase: undefined }
    const iso = day === undefined ? '' : isoDay(day)
    if (type === 'purchase') draft.purchase = purchase(original, text, when, iso, en)
    else draft.task = task(text, when, iso)
  }
  return draft
}
