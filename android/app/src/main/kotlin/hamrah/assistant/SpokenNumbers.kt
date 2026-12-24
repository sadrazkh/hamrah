package hamrah.assistant

import hamrah.finance.asciiDigits

/*
 * Rewrites Persian number words as digits only where the meaning is certain. The rules and their reasons are in
 * docs/84-voice.md and every rule has a case in tests/fixtures/spoken-numbers.json. Anything else stays as spoken.
 * spokenNumbers.ts and SpokenNumbers.cs hold the same rules.
 */

private const val HALF = "نیم"
private const val QUARTER = "ربع"
private const val AND = "و"
private const val HOUR = "ساعت"
private const val MINUTE = "دقیقه"
private const val NINE_OR_NO = "نه"

private fun words(vararg groups: Pair<String, Int>) =
    groups.flatMap { (names, value) -> names.split(' ').map { it to value } }.toMap()

private val units = words("یک یه" to 1, "دو" to 2, "سه" to 3, "چهار چار" to 4, "پنج" to 5, "شش شیش" to 6,
    "هفت" to 7, "هشت" to 8, "نه" to 9)
private val teens = words("ده" to 10, "یازده" to 11, "دوازده" to 12, "سیزده" to 13, "چهارده" to 14,
    "پانزده پونزده" to 15, "شانزده شونزده" to 16, "هفده هیفده" to 17, "هجده هیجده" to 18, "نوزده" to 19)
private val tens = words("بیست" to 20, "سی" to 30, "چهل" to 40, "پنجاه" to 50, "شصت" to 60, "هفتاد" to 70,
    "هشتاد" to 80, "نود" to 90)
private val hundreds = words("صد یکصد" to 100, "دویست" to 200, "سیصد" to 300, "چهارصد" to 400,
    "پانصد پونصد" to 500, "ششصد شیشصد" to 600, "هفتصد" to 700, "هشتصد" to 800, "نهصد" to 900)
private val scales = mapOf("هزار" to 1_000L, "میلیون" to 1_000_000L, "ملیون" to 1_000_000L,
    "میلیارد" to 1_000_000_000L, "ملیارد" to 1_000_000_000L)
private val ordinals = words("اول یکم" to 1, "دوم" to 2, "سوم" to 3, "چهارم" to 4, "پنجم" to 5, "ششم" to 6,
    "هفتم" to 7, "هشتم" to 8, "نهم" to 9, "دهم" to 10, "یازدهم" to 11, "دوازدهم" to 12, "سیزدهم" to 13,
    "چهاردهم" to 14, "پانزدهم" to 15, "شانزدهم" to 16, "هفدهم" to 17, "هجدهم هیجدهم" to 18, "نوزدهم" to 19,
    "بیستم" to 20, "سیام" to 30)
private val months = words("فروردین اردیبهشت خرداد تیر مرداد امرداد شهریور" to 31, "مهر آبان آذر دی بهمن اسفند" to 30,
    "ژانویه مارس ژوئیه جولای اوت آگوست اکتبر دسامبر" to 31, "آوریل ژوئن سپتامبر نوامبر" to 30, "فوریه" to 29)
// Also a bullet and a stamp. A small cardinal in front of these can be a count.
private val nounMonths = setOf("تیر", "مهر")
private val currency = setOf("تومان", "تومن", "ریال")
private val counters = setOf("تا", "عدد", "نفر", "کیلو", "کیلوگرم", "گرم", "لیتر", "متر", "کیلومتر", "بسته", "جلد",
    "صفحه", "بار", "لیوان", "قرص", "درصد", MINUTE, HOUR, "روز", "هفته", "ماه", "سال")
private val calendarCounters = setOf("روز", "هفته", "ماه", "سال")
private val alternatives = setOf("تا", "الی", "یا")
private val vague = setOf("چند", "چندین", "ها", "های", "منفی", "ممیز", "اندی", "خرده", "نصف", "یکی")
private val later = setOf("دیگه", "دیگر")
private val dayParts = setOf("صبح", "ظهر", "عصر", "غروب", "بعدازظهر", "بعد")

private class Word(val text: String, val start: Int, val end: Int, val stop: Boolean)
private class Edit(val start: Int, val end: Int, val text: String)

// The model often joins neighbouring number words, for example a scale and its unit.
private val joined = run {
    fun any(vararg names: Collection<String>) = names.flatMap { it }.sortedByDescending { it.length }.joinToString("|")
    val large = any(hundreds.keys, tens.keys, teens.keys)
    val every = any(hundreds.keys, tens.keys, teens.keys, units.keys)
    Regex("($AND)?(?:($large)|($every|[0-9,]+)?(${any(scales.keys)})(${any(currency)})?)($AND)?")
}

private fun clean(text: String) = asciiDigits(text).replace('٬', ',').filterNot { it == '\u200c' || it in '\u064b'..'\u0652' }
    .replace('ي', 'ی').replace('ك', 'ک')

/** A whole number that is already written in digits. Longer numbers are complete amounts, never a part of one. */
private fun written(word: String) = word.takeIf { it.length < 8 && digitNumber.matches(it) }?.replace(",", "")?.toInt()
private val digitNumber = Regex("[0-9]{1,6}|[0-9]{1,3},[0-9]{3}")

private fun tokens(text: String, typed: Boolean): List<Word> = buildList {
    val edge = ".,،؛;:!?؟«»()[]\"…"
    for (match in Regex("""\S+""").findAll(text)) {
        val core = match.value.trim { it in edge }
        if (core.isEmpty()) continue
        val from = match.range.first + match.value.indexOf(core)
        val parts = if (clean(core).let { it in units || it in tens || it in hundreds || it in ordinals }) listOf(0 until core.length)
            else Regex("[^\u200c]+").findAll(core).map { it.range }.toList()
        for (part in parts) {
            val word = core.substring(part)
            val pieces = joined.matchEntire(clean(word))?.takeIf { clean(word).length == word.length && (typed || word.none(Char::isDigit)) }
                ?.groups?.drop(1)?.mapNotNull { it?.range } ?: listOf(word.indices)
            for (piece in pieces) add(Word(clean(word.substring(piece)), from + part.first + piece.first,
                from + part.first + piece.last + 1, false))
        }
        // Punctuation after the last piece ends any phrase.
        if (from + core.length <= match.range.last) add(removeAt(lastIndex).let { Word(it.text, it.start, it.end, true) })
    }
}

private fun persian(value: Long, group: Boolean = true): String {
    val digits = value.toString()
    return buildString {
        digits.forEachIndexed { i, c ->
            if (group && i > 0 && (digits.length - i) % 3 == 0) append('٬')
            append('۰' + (c - '0'))
        }
    }
}

private class Spoken(val words: List<Word>, val typed: Boolean) {
    val used = BooleanArray(words.size)

    fun at(i: Int) = words.getOrNull(i)?.text
    /** Digits count as a part of a number only in typed text. */
    fun digit(i: Int) = if (typed) at(i)?.let(::written) else null
    private fun cardinal(i: Int): Boolean {
        val word = at(i) ?: return false
        return word in units || word in teens || word in tens || word in hundreds || word in scales || word == "صفر" ||
            word.any { it.isDigit() }
    }
    /** Anything that could be a price on its own, unlike a small count such as two coffees. */
    fun large(i: Int) = cardinal(i) && at(i) !in units
    /** True if a new number starts at [i]. */
    fun number(i: Int) = i in words.indices && !used[i] && (cardinal(i) || at(i) in ordinals || at(i) == HALF)
    fun open(i: Int) = i in 0 until words.size && !words[i].stop

    /** All words of one uninterrupted number phrase, whether or not it is a valid number. */
    fun run(from: Int): Int {
        var i = from
        if (at(i) in ordinals) return i + 1
        while (true) {
            i++
            if (!open(i - 1)) return i
            val next = if (at(i) == AND && open(i)) i + 1 else i
            if (!number(next)) return i
            if (at(next) in ordinals) return if (next == i + 1 && at(i - 1) in tens) next + 1 else i
            i = next
        }
    }

    /** Whole numbers below one hundred that start at [i], with the index after each. */
    fun small(i: Int): List<Pair<Int, Int>> = buildList {
        digit(i)?.takeIf { it < 100 }?.let { add(it to i + 1) }
        (units[at(i)] ?: teens[at(i)])?.let { add(it to i + 1) }
        tens[at(i)]?.let { value ->
            add(value to i + 1)
            if (open(i) && open(i + 1) && at(i + 1) == AND) units[at(i + 2)]?.let { add(value + it to i + 3) }
        }
    }

    /** Reads the whole range as an amount. Null means that a part or the scale is missing or unclear. */
    fun amount(from: Int, to: Int, money: Boolean): Long? {
        var total = 0L
        var scale = Long.MAX_VALUE
        var thousands = false
        var i = from
        while (true) {
            if (total > 0 && at(i) == HALF && i + 1 == to) {
                return if (scale >= 1_000_000L) total + scale / 2 else null
            }
            var value = 0L
            var limit = 1000
            val digit = if (i < to) digit(i) else null
            if (digit != null) { value = digit.toLong(); i++ }
            else while (i < to) {
                val split = at(i + 1) == "صد" && i + 1 < to && at(i) in setOf("چهار", "شش", "هفت", "هشت")
                val part = if (split) units.getValue(at(i)!!) * 100
                    else hundreds[at(i)] ?: tens[at(i)] ?: teens[at(i)] ?: units[at(i)] ?: break
                val size = if (part >= 100) 1000 else if (part >= 20) 100 else 20
                if (size > limit || (part in 10..19 && limit < 100)) return null
                value += part
                limit = if (part >= 100) 100 else if (part >= 20) 10 else 0
                i += if (split) 2 else 1
                if (limit > 0 && at(i) == AND && i + 1 < to && at(i + 1) != HALF) {
                    val next = tens[at(i + 1)] ?: teens[at(i + 1)] ?: units[at(i + 1)]
                    if (next == null || (limit == 10 && next >= 10)) break
                    if (limit == 10) limit = 20
                    i++
                } else break
            }
            var half = false
            if (value > 0 && at(i) == AND && i + 1 < to && at(i + 1) == HALF) { half = true; i += 2 }
            else if (value == 0L && total == 0L && at(i) == HALF) { half = true; i++ }
            if (value == 0L && !half || value >= scale) return null
            val unit = if (i < to) scales[at(i)] else null
            if (unit == null) {
                if (i != to || half || scale == Long.MAX_VALUE && money) return null
                // Two million and five hundred usually means two and a half million. So does two thousand and five hundred.
                if (total > 0 && value < 1000 && (!thousands || total + value < 10_000)) return null
                return total + value
            }
            if (unit >= scale) return null
            scale = unit
            thousands = thousands || unit == 1000L
            total += value * unit + if (half) unit / 2 else 0
            i++
            if (i == to) return total
            if (at(i) != AND) return null
            i++
        }
    }

    /** True if a longer number, a range or a counted thing follows, so the phrase before [i] is not a time. */
    fun continues(i: Int): Boolean {
        if (!open(i - 1)) return false
        val next = at(i) ?: return false
        if (number(i) || next in currency || next in scales || next == HALF || next == QUARTER) return true
        if (next in counters && next !in calendarCounters && next !in alternatives) return true
        if (next == "مانده" || next == "مونده") return true
        return (next == AND || next == "به" || next in alternatives) && (number(i + 1) || at(i + 1) == QUARTER)
    }

    /** True if the counted hours or minutes before [from] end in "from now". */
    fun ahead(from: Int): Boolean {
        var i = from
        while (open(i - 1) && (at(i) in setOf(AND, HALF, QUARTER, MINUTE) || number(i))) i++
        return open(i - 1) && at(i) in later
    }
}

/**
 * Returns [text] with certain number phrases in digits. Text without such a phrase is returned unchanged.
 * The parser reads every clause with [typed], because typed text can mix digits and words. Counts and dates then stay
 * as the person wrote them, an amount does not need its currency, and a small amount without a scale is kept so that
 * the review can ask about it.
 */
fun spokenNumbers(text: String, typed: Boolean = false): String {
    val phrase = Spoken(tokens(text, typed), typed)
    val words = phrase.words
    val edits = mutableListOf<Edit>()
    fun replace(from: Int, to: Int, value: String) {
        for (i in from until to) phrase.used[i] = true
        edits += Edit(words[from].start, words[to - 1].end, value)
    }

    fun show(minutes: Int) = persian((minutes / 60).toLong(), false) +
        if (minutes % 60 == 0) "" else ":" + persian((minutes % 60).toLong(), false).padStart(2, '۰')

    for (i in words.indices) {
        if (words[i].text == HOUR && !words[i].stop && !phrase.number(i - 1)) {
            clock(phrase, i + 1)?.let { (minutes, end) ->
                if (end > i + 2 || phrase.digit(i + 1) == null) replace(i + 1, end, show(minutes)) else phrase.used[i + 1] = true
            }
            continue
        }
        if (!typed || phrase.used[i] || phrase.number(i - 1) || phrase.at(i - 1) in setOf(HOUR, AND)) continue
        // "Half past seven in the morning" and "a quarter to eight" need no word for hour in typed text.
        if (phrase.number(i) && phrase.at(i + 1) == AND && phrase.at(i + 2) in setOf(HALF, QUARTER) && phrase.at(i + 3) in dayParts && phrase.open(i + 2)) {
            clock(phrase, i)?.let { (minutes, end) -> replace(i, end, show(minutes)) }
            continue
        }
        if (words[i].text != QUARTER && !(words[i].text in setOf("یک", "یه") && phrase.open(i) && phrase.at(i + 1) == QUARTER)) continue
        clock(phrase, i)?.takeIf { it.second > i + 2 }?.let { (minutes, end) -> replace(i, end, HOUR + " " + show(minutes)) }
    }

    class Found(val from: Int, val to: Int, val value: String)
    val amounts = mutableListOf<Found>()
    val others = mutableListOf<Found>()
    var unclear = false
    var i = 0
    while (i < words.size) {
        if (!phrase.number(i)) { i++; continue }
        val from = i
        val to = phrase.run(i)
        i = to
        val next = if (phrase.open(to - 1)) phrase.at(to) else null
        val before = if (from > 0 && phrase.open(from - 1)) phrase.at(from - 1) else null
        val single = if (to == from + 1) phrase.at(from) else null
        // Digits with at most a scale are what the parser already reads.
        if (typed && phrase.at(from)!!.any(Char::isDigit) && (single != null || to == from + 2 && phrase.at(from + 1) in scales)) continue
        val ranged = next in alternatives && phrase.open(to) && phrase.number(to + 1)
        val afterRange = (before in alternatives || before == AND) && phrase.number(from - 2)
        val certain = before !in vague && !ranged && !afterRange
        val leadingNine = phrase.at(from) == NINE_OR_NO
        // After "and", this can be the end of a larger amount whose beginning was misheard.
        val priced = certain && before != AND && !(leadingNine && phrase.at(from + 1) !in setOf("میلیون", "میلیارد"))
        val loose = if (typed && priced && next !in currency && next !in months && next !in counters) phrase.amount(from, to, true) else null
        when {
            next in currency -> {
                val value = if (priced) phrase.amount(from, to, !typed) else null
                if (value == null) unclear = true else amounts += Found(from, to, persian(value))
            }
            loose != null -> amounts += Found(from, to, persian(loose))
            next in months -> {
                val spoken = phrase.at(to - 1)
                val ordinal = ordinals[spoken]
                val value = when {
                    ordinal == null -> phrase.small(from).firstOrNull { it.second == to }?.first
                        ?.takeIf { single != NINE_OR_NO && !(next in nounMonths && it <= 10) }
                    to == from + 1 -> ordinal
                    to == from + 3 && ordinal < 10 -> tens[phrase.at(from)]?.plus(ordinal)
                    else -> null
                }
                if (certain && value != null && value <= months.getValue(next!!)) others += Found(from, to, persian(value.toLong()))
            }
            // "سی ام" arrives as two words.
            single == "سی" && next == "ام" && phrase.open(to) && phrase.at(to + 1) in months -> {
                if (certain && months.getValue(phrase.at(to + 1)!!) >= 30) others += Found(from, to + 1, persian(30))
                i = to + 1
            }
            next in counters && !ranged -> {
                val joined = next == HOUR && phrase.open(to) && phrase.number(to + 1) || before == HOUR
                val value = phrase.amount(from, to, false)?.takeIf { certain && it > 1 && !leadingNine }
                when {
                    value == null -> Unit
                    !typed -> if (!joined) others += Found(from, to, persian(value))
                    (next == HOUR || next == MINUTE) && phrase.ahead(to + 1) -> replace(from, to, persian(value))
                }
            }
            phrase.at(to - 1) in ordinals -> Unit
            // An unexplained number beside an amount can be a correction, a range or a second price.
            ranged || (from until to).any(phrase::large) -> unclear = true
        }
    }
    val money = amounts.isNotEmpty() || unclear
    // The parsers accept one number in a purchase. Counts and dates beside money stay in words.
    if (!unclear) amounts.forEach { replace(it.from, it.to, it.value) }
    if (!money && !typed) others.forEach { replace(it.from, it.to, it.value) }
    if (edits.isEmpty()) return text
    return buildString {
        var end = 0
        for (edit in edits.sortedBy { it.start }) {
            append(text, end, edit.start)
            // Joined words need a space next to the digits.
            if (edit.start > end && text[edit.start - 1].isLetter()) append(' ')
            append(edit.text)
            if (edit.end < text.length && text[edit.end].isLetter()) append(' ')
            end = edit.end
        }
        append(text, end, text.length)
    }
}

/** Minutes after midnight and the index after the time. Null unless exactly one reading is possible. */
private fun clock(phrase: Spoken, start: Int): Pair<Int, Int>? {
    val found = mutableSetOf<Pair<Int, Int>>()
    fun add(minutes: Int, end: Int) { if (!phrase.continues(end)) found += minutes to end }
    fun before(amount: Int, from: Int) {
        var i = from
        if (phrase.at(i) == "مانده" || phrase.at(i) == "مونده") i++
        if (phrase.at(i) != "به") return
        for ((hour, end) in phrase.small(i + 1)) {
            if (hour in 1..12) add((if (hour == 1) 13 else hour) * 60 - amount, end)
        }
    }
    if (phrase.at(start) == QUARTER) before(15, start + 1)
    if (phrase.at(start) in setOf("یک", "یه") && phrase.at(start + 1) == QUARTER) before(15, start + 2)
    for ((value, end) in phrase.small(start)) {
        if (value in 1..59 && phrase.at(end) == MINUTE) before(value, end + 1)
        if (value > 23) continue
        val hour = value * 60
        add(hour, end)
        if (!phrase.open(end - 1) || phrase.at(end) != AND || !phrase.open(end)) continue
        if (phrase.at(end + 1) == HALF) add(hour + 30, end + 2)
        if (phrase.at(end + 1) == QUARTER) add(hour + 15, end + 2)
        for ((minute, last) in phrase.small(end + 1)) {
            if (minute > 59) continue
            if (phrase.open(last - 1) && phrase.at(last) == MINUTE) add(hour + minute, last + 1)
            else if (minute >= 10) add(hour + minute, last)
        }
    }
    return found.singleOrNull()
}
