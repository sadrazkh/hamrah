import { digits, money, type Purchase } from '../finance/money'
import { localDay, type Task } from '../planning/calendar'
import { uuid7 } from '../ids'
import { spokenNumbers } from './spokenNumbers'
import { dayNumber, isoDay, normalize, readWhen, resolveDay, resolveTaskDay, without, words, type Now, type When } from './dates'

export type Draft = {
  id: string
  version: number
  message: string
  capturedAt: string
  zone: string
  /** An empty businessDate or dueDate means the person must choose the day before saving. */
  /** An expense, or an income when its flag is set. */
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
const negated = words("(?:ن(?:داد|خرید|کرد|پرداخت|گرفت|ریخت|رسید|فرستاد)|نشد)\\S*|didn['’]?t|did\\s+not|haven['’]?t|have\\s+not|never")
// A bank as the receiver means a transfer between own accounts. Bank names that are also first names are left out.
const bank = '(?:(?:حساب|کارت|بانک)\\s+)?(?:ملت|ملی|صادرات|تجارت|سپه|پاسارگاد|پارسیان|رفاه|مسکن|کشاورزی|آینده|رسالت|اقتصاد|کارآفرین|گردشگری|ویپاد|باجه|بلو(?:[\\s\\u200c]*بانک)?)'
const moved = words([
  `به\\s+${bank}\\s(?:[\\s\\S]*\\s)?(?:زدم|زدیم)|(?:زدم|زدیم)\\s+به\\s+${bank}`,
  'واریز\\S*|انتقال\\S*|حواله\\S*|برداشت\\S*|کارت[\\s\\u200c]*به[\\s\\u200c]*کارت|به\\s+(?:حساب|کارت)\\S*',
  'وام\\S*|قرض\\S*|بدهی\\S*|طلب(?:م|ش|مان|مون)?|نسیه|پس[\\s\\u200c]*انداز\\S*|پس\\s+(?:داد|گرفت|فرستاد)\\S*|فروخت\\S*|برگشت\\S*|اومد|آمد|ریخت(?:ن|ند)?|(?:اجاره|کرایه|خسارت)\\S*\\s+(?:[\\s\\S]*\\s)?(?:گرفتم|گرفتیم)',
  'می[\\s\\u200c]*(?:ده|دهد|دن|دهند|گیرم|گیریم|رسه|رسد)',
  'داد(?:ی|ید|ند|ن)?|پرداخت\\s+کرد(?:ن|ند)?|(?:تومان|تومن|ریال|پول)\\s+(?:(?:را|رو)\\s+|(?:به|برای|از)\\s+\\S+\\s+)?(?:گرفت|فرستاد|رسید|ریخت)\\S*',
  '(?:got|get|was|were|been)\\s+paid|paid\\s+(?:me|us)|received|earned|refund(?:ed)?|deposit(?:ed)?|sold|income',
  'transfer(?:red)?|withdrew|wired|sent|saved|loans?|borrowed|lent|owed?|debt|repaid|gave\\s+(?:me|us)|got\\s+[0-9][\\s\\S]*\\s+from',
].join('|'))
const income = words('حقوق(?:م|ت|ش|مان|مون)?|دستمزد\\S*|پاداش\\S*|عیدی\\S*|یارانه\\S*|سود(?:م|ش|مون|مان)?|درآمد\\S*|مستمری\\S*|دریافت\\S*|salary|wages?|bonus')
// Money that has arrived. A completed verb is required, so a plan, a habit or a condition never becomes income.
const wage = '(?:حقوق|دستمزد|پاداش|عیدی|یارانه|مستمری|سود|درآمد|جایزه|فروش)'
const my = '\\u200c?(?:ا?م|مو|مان|مون|مونو)'
// An unclear amount stays in words, so "twenty or thirty thousand toman" must count as money too.
const sum = '[0-9][0-9,]*(?:\\s*(?:هزار|میلیون))?(?:\\s*(?:تومان|تومن|ریال))?|\\S+\\s+(?:تومان|تومن|ریال)'
const counted = `(?:${sum}|پول)`
const taken = '(?:گرفتم|گرفتیم|رسید)'
const wired = '(?:واریز|حواله|پرداخت|انتقال|کارت[\\s\\u200c]*به[\\s\\u200c]*کارت)\\s+(?:کرد(?:ن|ند)?|شد)'
const wages = words(`${wage}(?:${my})?|salary|wages?|bonus`)
const landed = words('گرفتم|گرفتیم|رسید|اومد|آمد|نشست|شد|داشتم|داشتیم|(?:was|were|got)\\s+(?:paid|deposited)|came|arrived|received|got')
const toMe = words(`${wage}${my}|بهم|بهمون|بهمان|به\\s+(?:من|ما)|(?:به|تو|توی|در|رو|روی)\\s+(?:حساب|کارت)(?:${my}|\\s+(?:من|ما))`)
const given = words('(?:داد|ریخت|فرستاد|زد)(?:ن|ند)?|رسید|اومد|آمد|نشست|' + wired)
const forMe = words('برا(?:م|مون|مان)|واس(?:م|مون)|(?:برای|واسه)\\s+(?:من|ما)')
const poured = words(`ریخت(?:ن|ند)?|(?:${counted}\\s+(?:(?:را|رو)\\s+)?(?:برا(?:م|مون|مان)\\s+)?)فرستاد(?:ن|ند)?|` + wired)
/** Somebody else deposited or returned money and names no receiver. The person who writes this received it. */
const unaddressed = words('(?:واریز|حواله)\\s+کرد(?:ن|ند)?|واریز\\s+شد|ریخت(?:ن|ند)?|پس\\s+داد(?:ن|ند)?|نشست')
const receiver = words('(?:به|برای|واسه)\\s+\\S+|(?:تو|توی|رو|روی)\\s+(?:حساب|کارت)\\S*|(?:برا|به|واس)(?:ش|شون|شان|ت|تون|تان)')
const billed = words('(?:قسط|قبض|شهریه|اجاره|کرایه|شارژ|مالیات|بیمه|قیمت|نرخ|دلار|یورو|سکه|طلا|بورس|سهام)\\S*')
/** "My boss gave 5 million" names a payer and an amount and nothing else, so the writer received it. */
const gave = new RegExp(`^(\\S+(?:\\s+\\S+){0,2})\\s+(?:${sum})\\s+(?:(?:را|رو)\\s+)?(?:داد|پرداخت\\s+کرد)(?:ن|ند)?[.!]?$`)
/** An object, a question, a bank or somebody's place before the amount changes who paid whom. */
const notPayer = words('را|رو|کی|چی|چه|کدوم|کدام|بانک\\S*|من|ما|خودم|خودمون|جای|جام|بجای|عوض')
/** Card to card holds the words "to card", so it is read as a deposit before the receiver is looked for. */
const cardToCard = /کارت[\s\u200c]*به[\s\u200c]*کارت/g
// "He paid what he owed me" is money received. "He gave me a loan" is not.
const claim = words('طلب(?:م|مون|مان)\\S*(?:\\s+\\S+){0,8}\\s+داد(?:ن|ند)?|(?:قرض|بدهی)(?:م|ش|مون|مان|شون|شان)\\S*(?:\\s+\\S+){0,8}\\s+داد(?:ن|ند)?|' +
  '(?:قرض|بدهی)(?:و|\\s+(?:را|رو))?\\s+پس\\s+داد(?:ن|ند)?|(?:paid|gave)\\s+(?:me|us)\\s+back')
/** Money that the person sent to somebody else. A transfer to an own account is not an expense. */
const sent = words('(?:ریخت|فرستاد|(?:واریز|حواله)\\s+کرد|انتقال\\s+داد)(?:م|یم)|(?:حساب|کارت)\\s[\\s\\S]*\\sزد(?:م|یم)')
const owned = words(`به\\s+${bank}|` + '(?:برای|واسه|به)\\s+(?:خود|صندوق|بانک|کیف|سپرده|سرمایه)\\S*|(?:حساب|کارت)(?:م|مون|مان|ها\\S*)|' +
  '(?:حساب|کارت)\\s+(?:\\S*(?:م|مون|مان)|دیگ\\S*|بانک\\S*|خود\\S*|سپرده\\S*|پس\\S*|واریز|حواله|پول|[0-9]\\S*)')
const lent = words('وام\\S*|قرض\\S*|بدهی\\S*|طلب\\S*|نسیه|امانت\\S*|پس[\\s\\u200c]*انداز\\S*|پس\\s+(?:داد|فرستاد)\\S*|اگه|اگر|وقتی|ماهانه|ماهیانه')
const received = words([
  'فروخت(?:م|یم)|sold', `برا(?:م|مون|مان)\\s(?:[\\s\\S]*\\s)?${wired}`, 'دریافت\\s+کرد(?:م|یم)|درآورد(?:م|یم)|(?:کار|سود)\\s+کرد(?:م|یم)',
  'پول(?:م|مو|مون|مونو|مان)\\s+(?:(?:را|رو)\\s+)?داد(?:ن|ند)?|(?:حقوق|دستمزد|پاداش|عیدی|یارانه)(?:\\s+این\\s+ماه)?\\s+(?:را|رو)\\s+(?:داد|ریخت|واریز\\s+کرد)(?:ن|ند)?',
  'پول\\S*\\s+(?:\\S+\\s+)?(?:(?:را|رو)\\s+)?(?:گرفتم|گرفتیم)|پول\\S*\\s+(?:\\S+\\s+)?(?:\\S+\\s+)?(?:اومد|آمد|رسید)',
  // "Got 50 thousand from Ali" is money. "Got bread for 50 thousand" is a purchase, so nothing may stand before it.
  `^(?:من\\s+)?(?:از\\s+\\S+\\s+${counted}|${counted}\\s+(?:(?:را|رو)\\s+)?از\\s+\\S+|${counted}\\s+بابت\\s[\\s\\S]*)\\s+(?:(?:را|رو|هدیه|کادو|اجاره|کرایه|خسارت)\\s+)?${taken}`,
  '^(?:درآمد(?:م|مون|مان)?|دریافتی|income)[\\s:][\\s\\S]*[0-9]',
  '(?:got|was|were)\\s+paid|paid\\s+(?:me|us)|(?:gave|sent)\\s+(?:me|us)\\s+(?:[0-9][0-9,]*|money)|received\\s+from|(?:received|earned|made)\\s+(?:[0-9][0-9,]*|money)',
  'got\\s+(?:[0-9][\\s\\S]*|money)\\s+from',
].join('|'))
/** "I worked" is only about money when an amount stands next to it. */
const needsAmount = words('(?:دریافت|کار|سود)\\s+کرد(?:م|یم)|درآورد(?:م|یم)|received\\s+from')
const cash = /[0-9]{3,}|پول|هزار|میلیون|تومان|تومن|ریال/
const notIncome = words([
  'وام\\S*|قرض\\S*|بدهی\\S*|طلب(?:م|ش|مان|مون)?|نسیه|پس[\\s\\u200c]*انداز\\S*|پس\\s+(?:داد(?:م|یم)|(?:گرفت|فرستاد)\\S*)|برداشت\\S*',
  'عابر\\S*|خودپرداز|از\\s+(?:بانک|حساب|کارت)\\S*|تخفیف\\S*|هزینه\\S*|خرج\\S*|خرید(?:م|یم|ن|ند)?|(?:داد|پرداخت\\s+کرد)(?:م|یم)',
  'ضرر\\S*|جریمه\\S*|اگه|اگر|وقتی|ماهانه|ماهیانه|loans?|borrowed|lent|owed?|debt|repaid|back|refund(?:ed)?|discount',
  'spent|bought|(?:i|and|then)\\s+paid|if|when|once|monthly',
].join('|'))
const happened = words('کردم|کردیم|زدم|زدیم|رفتم|رفتیم|گرفتم|گرفتیم|دیدم|دیدیم|داشتم|داشتیم|بودم|بودیم|خوردم|خوردیم|گفتم|گفتیم|' +
  'called|met|had|went|spoke|talked')
/** Such a clause changes the meaning of the clauses beside it. */
const condition = words('اگه|اگر|وقتی|if|when|once|unless')
const joined = new RegExp('[،؛;\\n]|[.,]\\s+|\\s+(?:و|and)\\s+(?=پس[ \\u200c]*فردا|(?:the\\s+)?day\\s+after\\s+tomorrow|فردا|امشب|دیروز|' +
  'تماس|ساعت|یادم|یادآوری|(?:(?:یک|دو|سه|چهار|چار|پنج)[\\s\\u200c]*)?شنبه|جمعه|call|remind|tomorrow|tonight|yesterday|' +
  '(?:on\\s+)?(?:sun|mon|tues|wednes|thurs|fri|satur)day)', 'i')

function purchase(original: string, text: string, when: When, day: string, en: boolean, income: boolean): Purchase {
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
  const coffee = !income && /قهوه|coffee/i.test(text)
  const food = !income && /ناهار|غذا|شام|خوراک|lunch|dinner|food/i.test(text)
  const transport = !income && /تاکسی|اسنپ|بنزین|taxi|fuel/i.test(text)
  return {
    id: uuid7(),
    // A saved title must not keep saying "yesterday". The day has its own field.
    title: coffee ? (en ? 'Coffee' : 'خرید قهوه') : (day && without(original, when.days)) || original,
    wallet: (income ? /کارت|بانک|حساب|واریز|bank|card|account|deposit/i : /کارت|بانک|bank|card/i).test(text) ? 'bank' : 'wallet',
    category: coffee || food ? 'food' : transport ? 'transport' : 'other',
    // People leave out "thousand". Below 1,000 tomans the review asks which amount was meant.
    irr: unit && exact && 'irr' in exact && (scale || value! >= 1000n || /ریال|rial/i.test(unit)) ? exact.irr : null,
    suggestion: value ? String(value) : null,
    businessDate: day,
    ...(income && { income }),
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

const deposits = (text: string) => text.replace(cardToCard, 'واریز')

function isIncome(source: string, when: When) {
  const owed = claim.test(source)
  const text = source.replace(claim, ' ')
  if ([notIncome, negated, intention, futureAction, planning, /[?؟]/].some((rule) => rule.test(text))) return false
  const priced = cash.test(source)
  if (owed || (priced && forMe.test(text) && poured.test(text))) return true
  const plain = deposits(text)
  if (priced && !receiver.test(plain) && !billed.test(plain)) {
    if (unaddressed.test(plain)) return true
    const payer = gave.exec(without(plain, when.days))?.[1]
    if (payer && !notPayer.test(payer) && !forMe.test(plain)) return true
  }
  return received.test(without(text, when.days).trim()) && (priced || !needsAmount.test(text)) ||
    (wages.test(text) && landed.test(text)) || (toMe.test(text) && given.test(text) && (priced || wages.test(text)))
}

const fromMine = new RegExp(words('از\\s+(?:حساب|کارت)(?:م|مون|مان)').source, 'giu')
function isSent(source: string) {
  const text = deposits(source).replace(fromMine, ' ')
  return cash.test(text) && sent.test(text) && receiver.test(text) &&
    ![owned, lent, negated, intention, futureAction, planning, /[?؟]/].some((rule) => rule.test(text))
}

/** Undefined means that the clause is unclear or cannot be represented. Never fall back to an expense. */
function classify(text: string, when: When): 'purchase' | 'income' | 'task' | undefined {
  if (isIncome(text, when)) return 'income'
  if (isSent(text)) return 'purchase'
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
  const dated = when.after !== undefined || when.refs.some((ref) => ref.kind !== 'offset' || ref.days > 0 || (ref.days === 0 && ref.night))
  if (!planned && !planning.test(text) && !dated) return
  return when.vague && !when.refs.length ? undefined : 'task'
}

function localNow(at: Date, zone: string): Now {
  const [hour, minute] = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(at).split(':').map(Number)
  return { today: dayNumber(localDay(at, zone)), minute: hour * 60 + minute }
}

type Manual = 'task' | 'purchase' | 'income'
/** The draft and every clause that it does not cover. An unclear clause never drops a clear one beside it. */
function read(message: string, en: boolean, at: Date, zone: string, manual?: Manual) {
  const now = localNow(at, zone)
  const draft: Draft = { id: uuid7(), version: 1, message, zone, capturedAt: at.toISOString() }
  const pieces: string[] = []
  const unread: string[] = []
  const found: { piece: string; purchase?: Purchase; task?: Task }[] = []
  let [scoped, priced] = [false, false]
  for (const part of manual ? [message] : message.split(joined)) {
    const piece = part.trim()
    if (!piece) continue
    pieces.push(piece)
    const original = spokenNumbers(piece, true)
    const text = normalize(original)
    const when = readWhen(text)
    const type = manual ?? classify(text, when)
    let day = type === 'task' ? resolveTaskDay(when, now) : resolveDay(when, now.today, true)
    if (type === 'task' && day !== undefined && when.after !== undefined) {
      const due = localNow(new Date(at.getTime() + when.after * 60_000), zone)
      day = due.today
      when.time = { hour: Math.floor(due.minute / 60), minute: due.minute % 60, night: false }
    }
    if (!type || (day === undefined && !manual)) {
      unread.push(piece)
      priced ||= cash.test(text)
      scoped ||= condition.test(text) || (when.unreadable && text.split(/\s+/).length < 4)
      continue
    }
    const iso = day === undefined ? '' : isoDay(day)
    found.push(type === 'task' ? { piece, task: task(text, when, iso) }
      : { piece, purchase: purchase(original, text, when, iso, en, type === 'income') })
  }
  // A draft holds one money item and one task. Two of a kind need review, and so does "fruit" beside "200 thousand".
  for (const slot of ['purchase', 'task'] as const) {
    const items = found.filter((item) => item[slot])
    const item = items[0]?.purchase
    if (!scoped && items.length === 1 && !(priced && item && !item.irr && !item.suggestion)) Object.assign(draft, { [slot]: items[0][slot] })
    else unread.push(...items.map(({ piece }) => piece))
  }
  return { draft, unread: pieces.filter((piece) => unread.includes(piece)), pieces, found, scoped }
}

export const parse = (message: string, en: boolean, at: Date, zone: string, manual?: Manual) =>
  read(message, en, at, zone, manual).draft

/** The clauses that automatic reading leaves out of a draft. Empty if the person chose the type instead. */
export function unreadParts({ message, capturedAt, zone, purchase, task }: Draft): string[] {
  const { draft, unread } = read(message, false, new Date(capturedAt), zone)
  return (purchase && !draft.purchase) || (task && !draft.task) ? [] : unread
}

/**
 * The first income in a message and every other clause in its original wording. The connected assistant uses it, because
 * the server does not draft income. A condition can change the meaning of its neighbor, so that message is not read.
 */
export function readIncome(message: string, en: boolean, at: Date, zone: string): { income: Purchase; rest: string[] } | undefined {
  const { found, pieces, scoped } = read(message, en, at, zone)
  const item = found.find(({ purchase }) => purchase?.income)
  if (!item?.purchase || scoped) return
  const own = pieces.indexOf(item.piece)
  return { income: item.purchase, rest: pieces.filter((_, i) => i !== own) }
}
