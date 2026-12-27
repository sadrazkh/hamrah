// Day and clock expressions of one clause. The rules are in docs/46-assistant.md and are repeated in
// Dates.kt and TextDates.cs. tests/fixtures/persian-phrases.json keeps the three in step.
import { digits } from '../finance/money'

type Offset = { kind: 'offset'; days: number; night: boolean }
type Weekday = { kind: 'weekday'; weekday: number; past: boolean }
type Dated = { kind: 'date'; jalali: boolean; day: number; month: number; year?: number }
export type Ref = Offset | Weekday | Dated
type Span = [start: number, end: number]
/** night marks 12 and 1 to 4 at night, which are after midnight. */
type Time = { hour: number; minute: number; night: boolean }
export type When = {
  refs: Ref[]
  /** The clause repeats, or names a day that these rules cannot turn into one date. */
  unreadable: boolean
  /** Only a problem for a task that names no other day, for example "weekly report". */
  vague: boolean
  /** "For Friday" or "by Friday" is a purpose or a deadline. It never says when money was spent. */
  aimed: boolean
  time?: Time
  /** Minutes from now, for example "in half an hour". The day and the clock follow from the capture time. */
  after?: number
  /** Where the day words are. The normalized text keeps the length of the original. */
  days: Span[]
  title: string
}
export type Now = { today: number; minute: number }

const day = 86_400_000
export const dayNumber = (iso: string) => Date.parse(iso + 'T00:00:00Z') / day
export const isoDay = (n: number) => new Date(n * day).toISOString().slice(0, 10)
const weekdayOf = (n: number) => (n + 4) % 7

export const normalize = (text: string) =>
  digits(text).replace(/[يك\u00a0\u202f]/g, (c) => (c === 'ي' ? 'ی' : c === 'ك' ? 'ک' : ' '))

// \b ignores Persian letters in JavaScript, and older Safari versions reject lookbehind.
const inside = '[\\p{L}\\p{M}\\p{N}_\\u200c]'
const start = `(^|(?!${inside})[^])`
const end = `(?!${inside})`
export const words = (expression: string) => new RegExp(`${start}(?:${expression})${end}`, 'iu')
const gap = '[\\s\\u200c]*'
const ezafe = '[\\u0654\\u200c]*ی?\\s*'

const cardinals = ('یک دو سه چهار پنج شش هفت هشت نه ده یازده دوازده سیزده چهارده پانزده شانزده هفده هجده نوزده ' +
  'بیست').split(' ')
const hours = cardinals.slice(0, 12).join('|')
const jalaliMonths = 'فروردین اردیبهشت خرداد تیر مرداد شهریور مهر آبان آذر دی بهمن اسفند'.split(' ')
const months = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|' +
  'oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
const persianDays = ['یک', 'دو', 'سه', 'چهار|چار', 'پنج']
const englishDays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const weekday = `(?:(?:${persianDays.join('|')})${gap})?شنبه|جمعه|${englishDays.join('|')}`
const nightWords = `نیمه${gap}شب|نصفه?${gap}شب|شب`
const dayParts = `بعد${gap}(?:از${gap})?ظهر|بامداد|صبح|ظهر|عصر|غروب`
const part = `(?:${dayParts}|${nightWords}|(?:in\\s+the\\s+|at\\s+)?(?:morning|afternoon|evening|night))`
const amountWord = /^\s*(?:هزار|میلیون|تومان|تومن|ریال|thousand|million|k\b|tomans?|rials?)/i

const repeated = words([
  `هر\\s+(?:(?:[0-9]+|چند|${cardinals.join('|')})\\s+)?(?:روز|شب|صبح|ظهر|عصر|هفته|ماه|سال|ساعت|${weekday})`,
  `(?:${weekday}|شب|صبح|عصر)${gap}ها`, 'روزهای', 'روز\\s+در\\s+میان', `(?:روزی|هفته${gap}ای)\\s+[0-9]+`,
  '(?:every|each)\\s+(?:[a-z0-9]+\\s+)?(?:day|night|morning|afternoon|evening|week|month|year|hour|weekday)s?',
  `(?:every|each)\\s+(?:other\\s+)?(?:${englishDays.join('|')})`, 'everyday', `(?:${englishDays.join('|')})s`,
].join('|'))
const unsupported = words([
  `(?:هفته|ماه|سال)${ezafe}(?:بعدی?|آینده|دیگ[هر]|پیش|قبل|گذشته)`, '^این\\s+(?:هفته|ماه|سال)',
  `(?:روز|شب|ساعت|دقیقه)${ezafe}(?:بعدی?|آینده|دیگ[هر]|پیش|قبل)`,
  `(?:اوایل|اواسط|اواخر|نیمه|وسط|آخر)${ezafe}(?:${jalaliMonths.join('|')})`, `چهارشنبه${gap}سوری`,
  '[0-9]{1,2}\\s+(?:محرم|صفر|رجب|شعبان|رمضان|شوال|ژانویه|فوریه|مارس|آوریل|ژوئن|ژوئیه|جولای|اوت|آگوست|سپتامبر|اکتبر|نوامبر|دسامبر)',
  '[0-9]{1,4}[/-][0-9]{1,2}[/-][0-9]{1,4}', `(?:next|coming)\\s+(?:${englishDays.join('|')})`,
  '(?:next|last)\\s+(?:week|weekend|month|year)',
  'in\\s+(?:an?\\s+)?[a-z0-9]+\\s+(?:minute|hour|day|week|month|year)s?',
  '(?:minute|hour|day|week|month|year)s?\\s+(?:ago|later|from\\s+now)',
].join('|'))
const count = `[0-9]{1,3}|یه|${cardinals.join('|')}`
/** Groups: boundary, hours, half an hour, and a half, and a quarter, more minutes, minutes, a quarter, then the English ones. */
const ahead = new RegExp(`${start}(?:(?:تا|برای|واسه|حدود)\\s+)*(?:(?:(${count})|(نیم))\\s+ساعت(?:\\s+و\\s+(?:(نیم)|(ربع))|` +
  `\\s+(?:و\\s+)?(${count})\\s+دقیقه)?|(${count})\\s+دقیقه|(?:(?:یک|یه)\\s+)?(ربع))\\s+دیگ[هر]${end}|` +
  `${start}in\\s+(?:(half\\s+an\\s+hour)|(an?|[0-9]{1,3})\\s+(minute|hour)s?)${end}`, 'giu')
/** "A day and two hours from now", "2-3 hours" or "in an hour and a half" says more than these rules read. */
const cutBefore = new RegExp(`(?:[0-9]\\s*[-–—/٫:.,]?|(?:^|\\s)(?:و|یا|تا|${count}))\\s*$`)
/** "At 10 three days from now" is a clock and a day. */
const clockBefore = /(?:ساعت|at)\s*[0-9]{1,2}(?::[0-9]{2})?\s*$/i
/** "Three more days are left" is not a date. */
const remaining = words('مونده|مانده|باقی|وقت|فرصت|مهلت')
const cutAfter = /^\s*(?:و|یا|and|or)\s/i

// "Friday after lunch" is a normal day. "The Friday after" is not, because it can mean two dates.
const following = words(`(?:${weekday})${ezafe}(?:بعدی?|آینده|دیگ[هر])(\\s+از${end})?`)
const dayOfMonth = words(`[0-9]{1,2}${gap}ام|the\\s+[0-9]{1,2}(?:st|nd|rd|th)`)
const vague = words([
  'روزانه|هفتگی|ماهانه|ماهیانه|سالانه|daily|weekly|monthly|yearly|annually', 'یلدا|نوروز|عید|christmas|new\\s+year',
  '(?:این|اول|وسط|آخر|اوایل|اواخر|پایان|سر)\\s+(?:هفته|ماه|سال|برج)', '[0-9]{1,2}/[0-9]{1,2}',
  'this\\s+(?:week|month|year)|weekend|end\\s+of',
].join('|'))

const lead = '(?:(?:برای|واسه|تا|در|روز|تاریخ|این|on|by|for|this|the)\\s+)*'
/** Groups: boundary, part of day before, open start, day words, the expression's own groups, part of day after. */
const dayWords = (expression: string) => new RegExp(
  `${start}(${part}[\\s\\u200c]+)?((?:از|from|since|starting)\\s+)?(${lead}(?:${expression}))([\\s\\u200c]+${part})?${end}`, 'giu')
const offset = (days: number, night = false) => (): Ref => ({ kind: 'offset', days, night })
const spokenDays = `(?:بیست|سی)\\s+و\\s+(?:${cardinals.slice(0, 9).join('|')})|${cardinals.filter((n) => n !== 'یک' && n !== 'نه').join('|')}|سی`
const several = '[2-9]|[1-9][0-9]{1,2}'
const away = (days: number) => ([before, after]: string[]): Ref =>
  ({ kind: 'offset', days: days * (/^an?$/i.test(before ?? after) ? 1 : spokenNumber(before ?? after)), night: false })
/** "Three days from now". "یه روز دیگه" means some other day, and "نه" before "روز" can mean no, so both need review. */
const later: [RegExp, (groups: string[]) => Ref][] = [
  [dayWords(`(${several}|${spokenDays})${gap}روز${ezafe}دیگ[هر]`), away(1)],
  [dayWords(`([1-9][0-9]{0,2}|یک|یه|${spokenDays})${gap}هفته${ezafe}دیگ[هر]`), away(7)],
  [dayWords(`in\\s+(${several})\\s+days|(${several})\\s+days\\s+from\\s+now`), away(1)],
  [dayWords('in\\s+(an?|[1-9][0-9]{0,2})\\s+weeks?|(an?|[1-9][0-9]{0,2})\\s+weeks?\\s+from\\s+now'), away(7)],
]
const rules: [RegExp, (groups: string[]) => Ref][] = [
  ...later,
  [dayWords(`([0-9]{1,2}|(?:(?:بیست|سی)\\s+و\\s+)?(?:${cardinals.join('|')}|سو|سی|اول))(?:${gap}ام|م)?\\s+` +
    `(${jalaliMonths.join('|')})(?:${gap}ماه)?(?:\\s+(?:سال\\s+)?(1[34][0-9]{2}))?`),
  ([number, month, year]) => ({ kind: 'date', jalali: true, day: spokenNumber(number),
    month: jalaliMonths.indexOf(month) + 1, year: year ? Number(year) : undefined })],
  [dayWords(`(?:(${months})\\s+([0-9]{1,2})(?:st|nd|rd|th)?|([0-9]{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${months}))` +
    '(?:\\s+((?:19|20)[0-9]{2}))?'),
  ([before, after, number, month, year]) => ({ kind: 'date', jalali: false, day: Number(after ?? number),
    month: 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf((before ?? month).slice(0, 3).toLowerCase()) / 3 + 1,
    year: year ? Number(year) : undefined })],
  [dayWords(`پس${gap}فردا|day\\s+after\\s+tomorrow`), offset(2)],
  [dayWords('فردا|tomorrow'), offset(1)],
  [dayWords(`پری${gap}شب`), offset(-2, true)],
  [dayWords(`پری${gap}روز|day\\s+before\\s+yesterday`), offset(-2)],
  [dayWords('دیشب|last\\s+night'), offset(-1, true)],
  [dayWords('دیروز|yesterday'), offset(-1)],
  [dayWords('امشب|tonight'), offset(0, true)],
  [dayWords('امروز|today'), offset(0)],
  [dayWords(`(last\\s+)?(${weekday})(?:${ezafe}(گذشته|پیش|قبلی))?`),
    ([before, name, after]) => ({ kind: 'weekday', weekday: weekdayIndex(name), past: !!(before || after) })],
]

function spokenNumber(text: string) {
  if (/^[0-9]/.test(text)) return Number(text)
  return text.split(/\s+و\s+/).reduce((sum, word) =>
    sum + (word === 'اول' || word === 'یه' ? 1 : word === 'سو' ? 3 : word === 'سی' ? 30 : cardinals.indexOf(word) + 1), 0)
}
function minutesAhead([, , hours, half, halfMore, quarterMore, more, minutes, quarter, , halfHour, number, unit]: RegExpMatchArray) {
  if (number) return (/^an?$/i.test(number) ? 1 : Number(number)) * (/hour/i.test(unit) ? 60 : 1)
  if (quarter) return 15
  if (minutes) return spokenNumber(minutes)
  return (half || halfHour ? 30 : spokenNumber(hours) * 60) + (halfMore ? 30 : quarterMore ? 15 : more ? spokenNumber(more) : 0)
}
function weekdayIndex(name: string) {
  const english = englishDays.indexOf(name.toLowerCase())
  if (english >= 0) return english
  if (name === 'جمعه') return 5
  const prefix = name.replace(new RegExp(gap + 'شنبه$', 'u'), '')
  return prefix ? persianDays.findIndex((d) => d.split('|').includes(prefix)) : 6
}

const meridiem = '[ap]\\.?m\\.?'
const clocks = new RegExp(`${start}(?:(?:(${part})[\\s\\u200c]+)?(?:حدود\\s+)?(?:ساعت\\s*([0-9:]+|(?:${hours})${end})|at\\s+([0-9:]+))` +
  `(?:[\\s\\u200c]*(${part}${end}|${meridiem}))?|` +
  // Without the word "hour" a bare "3 شب" can also mean three nights, so night is not accepted here.
  `([0-9]{1,2}(?::[0-9]{2})?)\\s*((?:${dayParts}|in\\s+the\\s+(?:morning|afternoon|evening))${end}|${meridiem}))`, 'giu')
const continued = new RegExp(`^\\s*(?:[-–—/٫:.,]\\s*[0-9]|(?:(?:to|or|and|تا|یا|و)\\s+)?(?:نیم|ربع)${end}|` +
  `(?:to|or|and|تا|یا|و)\\s+(?:[0-9]|(?:${hours})${end})|(?:am|pm|${part})${end})`, 'iu')

/** The 24-hour value of a clock hour in one part of the day, or undefined if people do not say that. */
function hourIn(name: string, hour: number) {
  const word = name.replace(/[\s\u200c.]/g, '').toLowerCase()
  const half = hour % 12
  if (/شب|night/.test(word)) {
    if (hour > 12) return
    return half < 5 ? half : word === 'شب' || word.endsWith('night') ? half + 12 : undefined
  }
  if (word === 'بامداد') return hour <= 12 ? half : undefined
  if (hour < 1 || hour > 12) return
  if (/am|صبح|morning/.test(word)) return half
  if (word === 'ظهر') return hour === 11 ? 11 : half < 4 ? half + 12 : undefined
  return /عصر|غروب|evening/.test(word) && hour === 12 ? undefined : half + 12
}

function readClock(text: string, stop: number, value: string, parts: string[]): Time | undefined {
  if (new RegExp('^' + inside, 'u').test(text.slice(stop)) || continued.test(text.slice(stop))) return
  const spoken = cardinals.indexOf(value) + 1
  const [first, second, ...more] = spoken ? [String(spoken)] : value.split(':')
  if (more.length || !/^[0-9]{1,2}$/.test(first) || (second !== undefined && !/^[0-9]{2}$/.test(second))) return
  const minute = Number(second ?? 0)
  if (Number(first) > 23 || minute > 59) return
  const values = new Set(parts.map((name) => hourIn(name, Number(first))))
  if (values.size > 1 || values.has(undefined)) return
  const hour = parts.length ? [...values][0]! : Number(first)
  return { hour, minute, night: hour < 5 && parts.some((name) => /شب|night/i.test(name)) }
}

export function without(text: string, spans: Span[]) {
  return [...spans].sort((a, b) => b[0] - a[0])
    .reduce((left, [from, to]) => left.slice(0, from) + ' ' + left.slice(to), text).replace(/\s+/g, ' ').trim()
}

/** Reads a normalized clause. */
export function readWhen(text: string): When {
  const refs: Ref[] = []
  const parts: string[] = []
  const days: Span[] = []
  const spare: Span[] = []
  const next = following.exec(text)
  let aimed = false
  let rest = text
  let after: number | undefined
  const soon = [...text.matchAll(ahead)]
  for (const match of soon) {
    const from = match.index + (match[1] ?? match[9]).length
    const to = match.index + match[0].length
    after = minutesAhead(match)
    spare.push([from, to])
    rest = rest.slice(0, from) + ' '.repeat(to - from) + rest.slice(to)
    if (cutBefore.test(text.slice(0, from)) || cutAfter.test(text.slice(to))) after = NaN
  }
  const named = later.reduce((left, [pattern]) => left.replace(pattern, ' '), rest)
  let unreadable = repeated.test(rest) || unsupported.test(named) || (named !== rest && remaining.test(rest)) ||
    (!!next && !next[2]) || soon.length > 1 || Number.isNaN(after)
  for (const [pattern, ref] of rules)
    for (const match of rest.matchAll(pattern)) {
      const [whole, boundary, before = '', open, body] = match
      const after = match.at(-1) ?? ''
      const from = match.index + boundary.length + before.length
      const found = ref(match.slice(5, -1))
      const to = from + (open ?? '').length + body.length
      refs.push(found)
      days.push([from, to])
      if (before) parts.push(before.trim()), spare.push([from - before.length, from])
      if (after) parts.push(after.trim()), spare.push([to, to + after.length])
      if (found.kind === 'offset' && found.night) parts.push('شب')
      if (/(?:برای|واسه|تا|for|by)\s/i.test(body)) aimed = true
      if (later.some(([known]) => known === pattern)) {
        const [left, right] = [text.slice(0, match.index + boundary.length), text.slice(match.index + whole.length)]
        if ((cutBefore.test(left) && !clockBefore.test(left)) || cutAfter.test(right)) unreadable = true
      }
      // "شب جمعه" is the eve of Friday to some people and Friday night to others.
      if (open || (found.kind === 'weekday' && /شب|night/i.test(before)) ||
        (found.kind === 'date' && found.year && amountWord.test(rest.slice(match.index + whole.length)))) unreadable = true
      rest = rest.slice(0, match.index + boundary.length) + ' '.repeat(whole.length - boundary.length) +
        rest.slice(match.index + whole.length)
    }
  if (dayOfMonth.test(rest)) unreadable = true

  const found = [...rest.matchAll(clocks)].filter((m) => !m[6] || !/[.,:/٫−-]/.test(m[1]))
  let time: Time | undefined
  if (found.length === 1) {
    const [whole, boundary, before, hour, at, , bare] = found[0]
    const from = found[0].index + boundary.length
    const to = found[0].index + whole.length
    const own = [before, found[0][5], found[0][7]].filter((name) => name !== undefined)
    time = readClock(rest, to, hour ?? at ?? bare, [...parts, ...own])
    if (time) spare.push([from, to])
  }
  if (after !== undefined && (refs.length || found.length)) unreadable = true
  const kept = days.filter((_, i) => time || !('night' in refs[i] && refs[i].night))
  return {
    refs, unreadable, vague: vague.test(rest), aimed, time, after, days,
    title: without(text, time || after ? [...days, ...spare] : kept),
  }
}

// Leap years of the Solar Hijri calendar. This agrees with the astronomical calendar from 1300 to 1500.
const leap = (year: number) => [1, 5, 9, 13, 17, 22, 26, 30].includes(year % 33)
function jalaliDay(year: number, month: number, date: number) {
  let first = dayNumber('2021-03-21')
  for (let y = 1400; y < year; y++) first += leap(y) ? 366 : 365
  for (let y = year; y < 1400; y++) first -= leap(y) ? 366 : 365
  const length = month < 7 ? 31 : month < 12 || leap(year) ? 30 : 29
  if (date < 1 || date > length) return
  return first + (month < 8 ? (month - 1) * 31 : 186 + (month - 7) * 30) + date - 1
}
function gregorianDay(year: number, month: number, date: number) {
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`
  const n = dayNumber(iso)
  return Number.isFinite(n) && isoDay(n) === iso ? n : undefined
}

function dated(ref: Dated, today: number, past: boolean) {
  const at = (year: number) => (ref.jalali ? jalaliDay : gregorianDay)(year, ref.month, ref.day)
  if (ref.year) return at(ref.year)
  const gregorian = Number(isoDay(today).slice(0, 4))
  const year = !ref.jalali ? gregorian : gregorian - (jalaliDay(gregorian - 621, 1, 1)! <= today ? 621 : 622)
  const all = [year - 1, year, year + 1].map(at).filter((n) => n !== undefined)
  const last = all.filter((n) => n <= today).at(-1)
  const next = all.find((n) => n >= today)
  const [chosen, other] = past ? [last, next] : [next, last]
  if (chosen === undefined || Math.abs(chosen - today) > 365) return
  // "I paid on the 15th", said on the 3rd, is more likely a slip than a payment from last year.
  return past && chosen !== today && other !== undefined && other - today <= 30 ? undefined : chosen
}

/** The one day that the clause names, today if it names none, or undefined if it needs review. */
export function resolveDay(when: When, today: number, past: boolean): number | undefined {
  if (when.unreadable || (past && (when.aimed || when.after !== undefined))) return
  const fixed = new Set<number | undefined>()
  const named = new Set<number>()
  for (const ref of when.refs) {
    if (ref.kind === 'weekday') {
      if (ref.past && !past) return
      named.add(ref.weekday)
    } else fixed.add(ref.kind === 'offset' ? today + ref.days : dated(ref, today, past))
  }
  if (fixed.size > 1 || named.size > 1) return
  let result: number | undefined = today
  const [name] = named
  if (fixed.size) {
    ;[result] = fixed
    if (result === undefined || (name !== undefined && weekdayOf(result) !== name)) return
  } else if (name !== undefined)
    result = past ? today - ((weekdayOf(today) - name + 7) % 7 || 7) : today + ((name - weekdayOf(today) + 7) % 7 || 7)
  return past ? (result <= today ? result : undefined) : result >= today ? result : undefined
}

/** The calendar day of a task, or undefined if it needs review. */
export function resolveTaskDay(when: When, now: Now): number | undefined {
  const { time, refs } = when
  // "Tomorrow at 2 at night" can mean two dates. Tonight and no day at all mean the next such hour.
  if (time?.night && refs.some((ref) => ref.kind !== 'offset' || ref.days !== 0 || !ref.night)) return
  const result = resolveDay(when, now.today, false)
  if (result === undefined || !time) return result
  const ahead = time.hour * 60 + time.minute >= now.minute
  if (time.night) return ahead ? result : result + 1
  // Today's own weekday name means today while the hour is still ahead.
  return ahead && result === now.today + 7 && refs.every((ref) => ref.kind === 'weekday') ? now.today : result
}
