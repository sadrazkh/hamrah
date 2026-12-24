// Rewrites Persian number words as digits only where the meaning is certain. Same rules as SpokenNumbers.kt and
// SpokenNumbers.cs. The rules are in docs/84-voice.md and every rule has a case in tests/fixtures/spoken-numbers.json.
import { digits } from '../finance/money'

const [half, quarter, and, hour, minute, nineOrNo] = ['نیم', 'ربع', 'و', 'ساعت', 'دقیقه', 'نه']
const table = (...groups: [string, number][]) =>
  new Map(groups.flatMap(([names, value]) => names.split(' ').map((name) => [name, value] as const)))
const list = (names: string) => new Set(names.split(' '))

const units = table(['یک یه', 1], ['دو', 2], ['سه', 3], ['چهار چار', 4], ['پنج', 5], ['شش شیش', 6], ['هفت', 7], ['هشت', 8], ['نه', 9])
const teens = table(['ده', 10], ['یازده', 11], ['دوازده', 12], ['سیزده', 13], ['چهارده', 14], ['پانزده پونزده', 15],
  ['شانزده شونزده', 16], ['هفده هیفده', 17], ['هجده هیجده', 18], ['نوزده', 19])
const tens = table(['بیست', 20], ['سی', 30], ['چهل', 40], ['پنجاه', 50], ['شصت', 60], ['هفتاد', 70], ['هشتاد', 80], ['نود', 90])
const hundreds = table(['صد یکصد', 100], ['دویست', 200], ['سیصد', 300], ['چهارصد', 400], ['پانصد پونصد', 500],
  ['ششصد شیشصد', 600], ['هفتصد', 700], ['هشتصد', 800], ['نهصد', 900])
const scales = table(['هزار', 1e3], ['میلیون ملیون', 1e6], ['میلیارد ملیارد', 1e9])
const ordinals = table(['اول یکم', 1], ['دوم', 2], ['سوم', 3], ['چهارم', 4], ['پنجم', 5], ['ششم', 6], ['هفتم', 7], ['هشتم', 8],
  ['نهم', 9], ['دهم', 10], ['یازدهم', 11], ['دوازدهم', 12], ['سیزدهم', 13], ['چهاردهم', 14], ['پانزدهم', 15], ['شانزدهم', 16],
  ['هفدهم', 17], ['هجدهم هیجدهم', 18], ['نوزدهم', 19], ['بیستم', 20], ['سیام', 30])
const months = table(['فروردین اردیبهشت خرداد تیر مرداد امرداد شهریور', 31], ['مهر آبان آذر دی بهمن اسفند', 30],
  ['ژانویه مارس ژوئیه جولای اوت آگوست اکتبر دسامبر', 31], ['آوریل ژوئن سپتامبر نوامبر', 30], ['فوریه', 29])
// Also a bullet and a stamp. A small cardinal in front of these can be a count.
const nounMonths = list('تیر مهر')
const currency = list('تومان تومن ریال')
const counters = list('تا عدد نفر کیلو کیلوگرم گرم لیتر متر کیلومتر بسته جلد صفحه بار لیوان قرص درصد دقیقه ساعت روز هفته ماه سال')
const calendarCounters = list('روز هفته ماه سال')
const alternatives = list('تا الی یا')
const vague = list('چند چندین ها های منفی ممیز اندی خرده نصف یکی')
const later = list('دیگه دیگر')
const dayParts = list('صبح ظهر عصر غروب بعدازظهر بعد')

type Word = { text: string; start: number; end: number; stop: boolean }

// The model often joins neighbouring number words, for example a scale and its unit.
const joined = (() => {
  const any = (...names: Iterable<string>[]) => names.flatMap((n) => [...n]).sort((a, b) => b.length - a.length).join('|')
  const large = any(hundreds.keys(), tens.keys(), teens.keys())
  const every = any(hundreds.keys(), tens.keys(), teens.keys(), units.keys())
  return new RegExp(`^(${and})?(?:(${large})|(${every}|[0-9,]+)?(${any(scales.keys())})(${any(currency)})?)(${and})?$`)
})()

const clean = (text: string) => digits(text).replace(/[\u200c\u064b-\u0652]/g, '').replace(/ي/g, 'ی').replace(/ك/g, 'ک')
/** A whole number that is already written in digits. Longer numbers are complete amounts, never a part of one. */
const written = (word: string) =>
  word.length < 8 && /^(?:[0-9]{1,6}|[0-9]{1,3},[0-9]{3})$/.test(word) ? Number(word.replace(',', '')) : undefined

function tokens(text: string, typed: boolean) {
  const words: Word[] = []
  const edge = '.,،؛;:!?؟«»()[]"…'
  for (const match of text.matchAll(/\S+/g)) {
    let [first, last] = [0, match[0].length]
    while (first < last && edge.includes(match[0][first])) first++
    while (last > first && edge.includes(match[0][last - 1])) last--
    if (first === last) continue
    const core = match[0].slice(first, last)
    const from = match.index + first
    const whole = clean(core)
    const parts = [units, tens, hundreds, ordinals].some((names) => names.has(whole))
      ? [[0, core] as const] : [...core.matchAll(/[^\u200c]+/g)].map((m) => [m.index, m[0]] as const)
    for (const [offset, word] of parts) {
      const plain = clean(word)
      const pieces = (plain.length === word.length && (typed || !/[0-9]/.test(plain)) && joined.exec(plain)?.slice(1).filter(Boolean)) || [plain]
      let at = from + offset
      for (const piece of pieces) {
        const end = pieces.length === 1 ? from + offset + word.length : at + piece.length
        words.push({ text: piece, start: at, end, stop: false })
        at = end
      }
    }
    // Punctuation after the last piece ends any phrase.
    if (last < match[0].length) words[words.length - 1].stop = true
  }
  return words
}

function persian(value: number, group = true) {
  const plain = String(value)
  return (group ? plain.replace(/\B(?=(?:\d{3})+$)/g, '٬') : plain).replace(/\d/g, (c) => String.fromCharCode(0x6f0 + Number(c)))
}

class Spoken {
  used: boolean[] = []
  constructor(readonly words: Word[], readonly typed: boolean) {}
  at(i: number) { return this.words[i]?.text ?? '' }
  /** Digits count as a part of a number only in typed text. */
  digit(i: number) { return this.typed ? written(this.at(i)) : undefined }
  private cardinal(i: number) {
    const word = this.at(i)
    return [units, teens, tens, hundreds, scales].some((names) => names.has(word)) || word === 'صفر' || /[0-9]/.test(word)
  }
  /** Anything that could be a price on its own, unlike a small count such as two coffees. */
  large(i: number) { return this.cardinal(i) && !units.has(this.at(i)) }
  /** True if a new number starts at i. */
  number(i: number) {
    return i >= 0 && i < this.words.length && !this.used[i] && (this.cardinal(i) || ordinals.has(this.at(i)) || this.at(i) === half)
  }
  open(i: number) { return i >= 0 && i < this.words.length && !this.words[i].stop }

  /** All words of one uninterrupted number phrase, whether or not it is a valid number. */
  run(from: number) {
    let i = from
    if (ordinals.has(this.at(i))) return i + 1
    for (;;) {
      i++
      if (!this.open(i - 1)) return i
      const next = this.at(i) === and && this.open(i) ? i + 1 : i
      if (!this.number(next)) return i
      if (ordinals.has(this.at(next))) return next === i + 1 && tens.has(this.at(i - 1)) ? next + 1 : i
      i = next
    }
  }

  /** Whole numbers below one hundred that start at i, with the index after each. */
  small(i: number) {
    const found: [value: number, end: number][] = []
    const digit = this.digit(i)
    if (digit !== undefined && digit < 100) found.push([digit, i + 1])
    const low = units.get(this.at(i)) ?? teens.get(this.at(i))
    if (low) found.push([low, i + 1])
    const high = tens.get(this.at(i))
    if (high) {
      found.push([high, i + 1])
      const unit = this.open(i) && this.open(i + 1) && this.at(i + 1) === and && units.get(this.at(i + 2))
      if (unit) found.push([high + unit, i + 3])
    }
    return found
  }

  /** Reads the whole range as an amount. Null means that a part or the scale is missing or unclear. */
  amount(from: number, to: number, money: boolean): number | null {
    let [total, scale, thousands, i] = [0, Infinity, false, from]
    for (;;) {
      if (total > 0 && this.at(i) === half && i + 1 === to) return scale >= 1e6 ? total + scale / 2 : null
      let [value, limit] = [0, 1000]
      const digit = i < to ? this.digit(i) : undefined
      if (digit !== undefined) { value = digit; i++ }
      else while (i < to) {
        const split = this.at(i + 1) === 'صد' && i + 1 < to && ['چهار', 'شش', 'هفت', 'هشت'].includes(this.at(i))
        const word = this.at(i)
        const part = split ? units.get(word)! * 100 : hundreds.get(word) ?? tens.get(word) ?? teens.get(word) ?? units.get(word)
        if (!part) break
        const size = part >= 100 ? 1000 : part >= 20 ? 100 : 20
        if (size > limit || (part >= 10 && part <= 19 && limit < 100)) return null
        value += part
        limit = part >= 100 ? 100 : part >= 20 ? 10 : 0
        i += split ? 2 : 1
        if (!(limit > 0 && this.at(i) === and && i + 1 < to && this.at(i + 1) !== half)) break
        const next = tens.get(this.at(i + 1)) ?? teens.get(this.at(i + 1)) ?? units.get(this.at(i + 1))
        if (!next || (limit === 10 && next >= 10)) break
        if (limit === 10) limit = 20
        i++
      }
      let halved = false
      if (value > 0 && this.at(i) === and && i + 1 < to && this.at(i + 1) === half) { halved = true; i += 2 }
      else if (value === 0 && total === 0 && this.at(i) === half) { halved = true; i++ }
      if ((value === 0 && !halved) || value >= scale) return null
      const unit = i < to ? scales.get(this.at(i)) : undefined
      if (unit === undefined) {
        if (i !== to || halved || (scale === Infinity && money)) return null
        // Two million and five hundred usually means two and a half million. So does two thousand and five hundred.
        if (total > 0 && value < 1000 && (!thousands || total + value < 10_000)) return null
        return total + value
      }
      if (unit >= scale) return null
      scale = unit
      thousands ||= unit === 1000
      total += value * unit + (halved ? unit / 2 : 0)
      i++
      if (i === to) return total
      if (this.at(i) !== and) return null
      i++
    }
  }

  /** True if a longer number, a range or a counted thing follows, so the phrase before i is not a time. */
  continues(i: number) {
    if (!this.open(i - 1) || i >= this.words.length) return false
    const next = this.at(i)
    if (this.number(i) || currency.has(next) || scales.has(next) || next === half || next === quarter) return true
    if (counters.has(next) && !calendarCounters.has(next) && !alternatives.has(next)) return true
    if (next === 'مانده' || next === 'مونده') return true
    return (next === and || next === 'به' || alternatives.has(next)) && (this.number(i + 1) || this.at(i + 1) === quarter)
  }

  /** True if the counted hours or minutes before i end in "from now". */
  ahead(i: number) {
    while (this.open(i - 1) && ([and, half, quarter, minute].includes(this.at(i)) || this.number(i))) i++
    return this.open(i - 1) && later.has(this.at(i))
  }
}

/** Minutes after midnight and the index after the time. Undefined unless exactly one reading is possible. */
function clock(phrase: Spoken, start: number): [minutes: number, end: number] | undefined {
  const found = new Map<string, [number, number]>()
  const add = (minutes: number, end: number) => { if (!phrase.continues(end)) found.set(minutes + ' ' + end, [minutes, end]) }
  const before = (amount: number, from: number) => {
    const i = ['مانده', 'مونده'].includes(phrase.at(from)) ? from + 1 : from
    if (phrase.at(i) !== 'به') return
    for (const [value, end] of phrase.small(i + 1)) if (value >= 1 && value <= 12) add((value === 1 ? 13 : value) * 60 - amount, end)
  }
  if (phrase.at(start) === quarter) before(15, start + 1)
  if (['یک', 'یه'].includes(phrase.at(start)) && phrase.at(start + 1) === quarter) before(15, start + 2)
  for (const [value, end] of phrase.small(start)) {
    if (value >= 1 && value <= 59 && phrase.at(end) === minute) before(value, end + 1)
    if (value > 23) continue
    add(value * 60, end)
    if (!phrase.open(end - 1) || phrase.at(end) !== and || !phrase.open(end)) continue
    if (phrase.at(end + 1) === half) add(value * 60 + 30, end + 2)
    if (phrase.at(end + 1) === quarter) add(value * 60 + 15, end + 2)
    for (const [past, last] of phrase.small(end + 1)) {
      if (past > 59) continue
      if (phrase.open(last - 1) && phrase.at(last) === minute) add(value * 60 + past, last + 1)
      else if (past >= 10) add(value * 60 + past, last)
    }
  }
  return found.size === 1 ? [...found.values()][0] : undefined
}

/**
 * Returns the text with certain number phrases in digits. Text without such a phrase is returned unchanged.
 * The parser reads every clause with typed = true, because typed text can mix digits and words. Counts and dates then
 * stay as the person wrote them, an amount does not need its currency, and a small amount without a scale is kept so
 * that the review can ask about it.
 */
export function spokenNumbers(text: string, typed = false): string {
  const phrase = new Spoken(tokens(text, typed), typed)
  const { words } = phrase
  const edits: { start: number; end: number; text: string }[] = []
  const replace = (from: number, to: number, value: string) => {
    for (let i = from; i < to; i++) phrase.used[i] = true
    edits.push({ start: words[from].start, end: words[to - 1].end, text: value })
  }
  const show = (minutes: number) => persian(Math.floor(minutes / 60), false) +
    (minutes % 60 ? ':' + persian(minutes % 60, false).padStart(2, '۰') : '')

  words.forEach((word, i) => {
    if (word.text === hour && !word.stop && !phrase.number(i - 1)) {
      const time = clock(phrase, i + 1)
      if (!time) return
      if (time[1] > i + 2 || phrase.digit(i + 1) === undefined) replace(i + 1, time[1], show(time[0]))
      else phrase.used[i + 1] = true
      return
    }
    if (!typed || phrase.used[i] || phrase.number(i - 1) || [hour, and].includes(phrase.at(i - 1))) return
    // "Half past seven in the morning" and "a quarter to eight" need no word for hour in typed text.
    if (phrase.number(i) && phrase.at(i + 1) === and && [half, quarter].includes(phrase.at(i + 2)) && dayParts.has(phrase.at(i + 3)) && phrase.open(i + 2)) {
      const time = clock(phrase, i)
      if (time) replace(i, time[1], show(time[0]))
      return
    }
    const one = ['یک', 'یه'].includes(word.text) && phrase.open(i) && phrase.at(i + 1) === quarter
    if (!one && word.text !== quarter) return
    const time = clock(phrase, i)
    if (time && time[1] > i + 2) replace(i, time[1], hour + ' ' + show(time[0]))
  })

  type Found = [from: number, to: number, value: string]
  const amounts: Found[] = []
  const others: Found[] = []
  let [unclear, money] = [false, false]
  for (let i = 0; i < words.length;) {
    if (!phrase.number(i)) { i++; continue }
    const from = i
    const to = phrase.run(i)
    i = to
    const next = phrase.open(to - 1) ? phrase.at(to) : ''
    const before = phrase.open(from - 1) ? phrase.at(from - 1) : ''
    const single = to === from + 1 ? phrase.at(from) : ''
    // Digits with at most a scale are what the parsers already read.
    if (typed && /[0-9]/.test(phrase.at(from)) && (single || (to === from + 2 && scales.has(phrase.at(from + 1))))) {
      continue
    }
    const ranged = alternatives.has(next) && phrase.open(to) && phrase.number(to + 1)
    const afterRange = (alternatives.has(before) || before === and) && phrase.number(from - 2)
    const certain = !vague.has(before) && !ranged && !afterRange
    const leadingNine = phrase.at(from) === nineOrNo
    // After "and", this can be the end of a larger amount whose beginning was misheard.
    const priced = certain && before !== and && !(leadingNine && ![1e6, 1e9].includes(scales.get(phrase.at(from + 1)) ?? 0))
    const loose = typed && !currency.has(next) && !months.has(next) && !counters.has(next) && priced ? phrase.amount(from, to, true) : null
    if (currency.has(next)) {
      const value = priced ? phrase.amount(from, to, !typed) : null
      if (value === null) unclear = true
      else amounts.push([from, to, persian(value)])
    } else if (loose !== null) amounts.push([from, to, persian(loose)])
    else if (months.has(next)) {
      const ordinal = ordinals.get(phrase.at(to - 1))
      let value: number | undefined
      if (ordinal === undefined) {
        value = phrase.small(from).find(([, end]) => end === to)?.[0]
        if (single === nineOrNo || (nounMonths.has(next) && value !== undefined && value <= 10)) value = undefined
      } else if (to === from + 1) value = ordinal
      else if (to === from + 3 && ordinal < 10) value = (tens.get(phrase.at(from)) ?? NaN) + ordinal
      if (certain && value && value <= months.get(next)!) others.push([from, to, persian(value)])
    } else if (single === 'سی' && next === 'ام' && phrase.open(to) && months.has(phrase.at(to + 1))) {
      // "سی ام" arrives as two words.
      if (certain && months.get(phrase.at(to + 1))! >= 30) others.push([from, to + 1, persian(30)])
      i = to + 1
    } else if (counters.has(next) && !ranged) {
      const joinedTime = (next === hour && phrase.open(to) && phrase.number(to + 1)) || before === hour
      const value = phrase.amount(from, to, false)
      if (!certain || value === null || value <= 1 || leadingNine) continue
      if (typed) { if ([hour, minute].includes(next) && phrase.ahead(to + 1)) replace(from, to, persian(value)) }
      else if (!joinedTime) others.push([from, to, persian(value)])
    } else if (ordinals.has(phrase.at(to - 1))) continue
    // An unexplained number beside an amount can be a correction, a range or a second price.
    else if (ranged || words.slice(from, to).some((_, n) => phrase.large(from + n))) unclear = true
  }
  money ||= amounts.length > 0 || unclear
  // The parsers accept one number in a purchase. Counts and dates beside money stay in words.
  if (!unclear) for (const found of amounts) replace(...found)
  if (!money && !typed) for (const found of others) replace(...found)
  if (!edits.length) return text
  let [result, end] = ['', 0]
  const letter = /\p{L}/u
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    result += text.slice(end, edit.start)
    // Joined words need a space next to the digits.
    if (edit.start > end && letter.test(text[edit.start - 1])) result += ' '
    result += edit.text
    if (edit.end < text.length && letter.test(text[edit.end])) result += ' '
    end = edit.end
  }
  return result + text.slice(end)
}
