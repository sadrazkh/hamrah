package hamrah.assistant

import hamrah.finance.asciiDigits
import java.time.DateTimeException
import java.time.LocalDate
import java.time.LocalTime
import java.time.temporal.ChronoUnit.DAYS
import kotlin.math.abs

// Day and clock expressions of one clause. The rules are in docs/46-assistant.md and are repeated in
// dates.ts and TextDates.cs. tests/fixtures/persian-phrases.json keeps the three in step.
internal sealed interface DayRef {
    data class Offset(val days: Long, val night: Boolean) : DayRef
    data class Weekday(val day: Int, val past: Boolean) : DayRef
    data class Dated(val jalali: Boolean, val day: Int, val month: Int, val year: Int?) : DayRef
}

internal data class ClockTime(val time: LocalTime, val night: Boolean)

/**
 * [unreadable] marks a clause that repeats or names a day without one supported date. [vague] only matters for a
 * task that names no other day, for example "weekly report". [aimed] is "for Friday" or "by Friday", which never
 * says when money was spent. [after] is a number of minutes from now, for example "in half an hour".
 */
internal data class When(
    val refs: List<DayRef>, val unreadable: Boolean, val vague: Boolean, val aimed: Boolean,
    val time: ClockTime?, val days: List<IntRange>, val title: String, val after: Long? = null,
)

internal fun normalize(text: String) = asciiDigits(text)
    .replace('ي', 'ی').replace('ك', 'ک').replace('\u00a0', ' ').replace('\u202f', ' ').replace('٬', ',')

// \b depends on the Android version for Persian letters and half spaces, so the boundary is explicit.
private const val INSIDE = """[\p{L}\p{M}\p{N}_\u200c]"""
private const val START = "(?<!$INSIDE)"
private const val END = "(?!$INSIDE)"
internal fun words(expression: String) = Regex("$START(?:$expression)$END", RegexOption.IGNORE_CASE)
private const val GAP = """[\s\u200c]*"""
private const val EZAFE = """[\u0654\u200c]*ی?\s*"""

private val cardinals = ("یک دو سه چهار پنج شش هفت هشت نه ده یازده دوازده سیزده چهارده پانزده شانزده هفده هجده نوزده " +
    "بیست").split(' ')
private val hours = cardinals.take(12).joinToString("|")
private val jalaliMonths = "فروردین اردیبهشت خرداد تیر مرداد شهریور مهر آبان آذر دی بهمن اسفند".split(' ')
private const val MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|" +
    "oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"
private val persianDays = listOf("یک", "دو", "سه", "چهار|چار", "پنج")
private val englishDays = listOf("sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday")
private val english = englishDays.joinToString("|")
private val weekday = "(?:(?:${persianDays.joinToString("|")})$GAP)?شنبه|جمعه|$english"
private const val DAY_PARTS = "بعد$GAP(?:از$GAP)?ظهر|بامداد|صبح|ظهر|عصر|غروب"
private const val PART = """(?:$DAY_PARTS|نیمه${GAP}شب|نصفه?${GAP}شب|شب|(?:in\s+the\s+|at\s+)?(?:morning|afternoon|evening|night))"""
private val amountWord = Regex("""^\s*(?:هزار|میلیون|تومان|تومن|ریال|thousand|million|k$END|tomans?|rials?)""", RegexOption.IGNORE_CASE)
private val night = Regex("شب|night", RegexOption.IGNORE_CASE)
private val aim = Regex("""(?:برای|واسه|تا|for|by)\s""", RegexOption.IGNORE_CASE)

private val repeated = words(listOf(
    """هر\s+(?:(?:[0-9]+|چند|${cardinals.joinToString("|")})\s+)?(?:روز|شب|صبح|ظهر|عصر|هفته|ماه|سال|ساعت|$weekday)""",
    "(?:$weekday|شب|صبح|عصر)${GAP}ها", "روزهای", """روز\s+در\s+میان""", """(?:روزی|هفته${GAP}ای)\s+[0-9]+""",
    """(?:every|each)\s+(?:[a-z0-9]+\s+)?(?:day|night|morning|afternoon|evening|week|month|year|hour|weekday)s?""",
    """(?:every|each)\s+(?:other\s+)?(?:$english)""", "everyday", "(?:$english)s",
).joinToString("|"))
private val unsupported = words(listOf(
    "(?:هفته|ماه|سال)$EZAFE(?:بعدی?|آینده|دیگ[هر]|پیش|قبل|گذشته)", """^این\s+(?:هفته|ماه|سال)""",
    "(?:روز|شب|ساعت|دقیقه)$EZAFE(?:بعدی?|آینده|دیگ[هر]|پیش|قبل)",
    "(?:اوایل|اواسط|اواخر|نیمه|وسط|آخر)$EZAFE(?:${jalaliMonths.joinToString("|")})", "چهارشنبه${GAP}سوری",
    """[0-9]{1,2}\s+(?:محرم|صفر|رجب|شعبان|رمضان|شوال|ژانویه|فوریه|مارس|آوریل|ژوئن|ژوئیه|جولای|اوت|آگوست|سپتامبر|اکتبر|نوامبر|دسامبر)""",
    "[0-9]{1,4}[/-][0-9]{1,2}[/-][0-9]{1,4}", """(?:next|coming)\s+(?:$english)""",
    """(?:next|last)\s+(?:week|weekend|month|year)""",
    """in\s+(?:an?\s+)?[a-z0-9]+\s+(?:minute|hour|day|week|month|year)s?""",
    """(?:minute|hour|day|week|month|year)s?\s+(?:ago|later|from\s+now)""",
).joinToString("|"))
private val count = "[0-9]{1,3}|یه|${cardinals.joinToString("|")}"
/** Groups: hours, half an hour, and a half, and a quarter, more minutes, minutes, a quarter, then the English ones. */
private val ahead = words("""(?:(?:تا|برای|واسه|حدود)\s+)*(?:(?:($count)|(نیم))\s+ساعت(?:\s+و\s+(?:(نیم)|(ربع))|\s+(?:و\s+)?($count)\s+دقیقه)?|""" +
    """($count)\s+دقیقه|(?:(?:یک|یه)\s+)?(ربع))\s+دیگ[هر]|in\s+(?:(half\s+an\s+hour)|(an?|[0-9]{1,3})\s+(minute|hour)s?)""")
/** "A day and two hours from now", "2-3 hours" or "in an hour and a half" says more than these rules read. */
private val cutBefore = Regex("""(?:[0-9]\s*[-–—/٫:.,]?|(?:^|\s)(?:و|یا|تا|$count))\s*$""")
/** "At 10 three days from now" is a clock and a day. */
private val clockBefore = Regex("""(?:ساعت|at)\s*[0-9]{1,2}(?::[0-9]{2})?\s*$""", RegexOption.IGNORE_CASE)
/** "Three more days are left" is not a date. */
private val remaining = words("مونده|مانده|باقی|وقت|فرصت|مهلت")
private val cutAfter = Regex("""^\s*(?:و|یا|and|or)\s""", RegexOption.IGNORE_CASE)
private fun minutesAhead(groups: List<String>): Long {
    val (hours, half, halfMore, quarterMore, more) = groups.drop(1)
    val (minutes, quarter, halfHour, number, unit) = groups.drop(6)
    fun value(text: String) = spokenNumber(text).toLong()
    return when {
        number.isNotEmpty() -> (number.toLongOrNull() ?: 1) * if (unit.lowercase() == "hour") 60 else 1
        quarter.isNotEmpty() -> 15
        minutes.isNotEmpty() -> value(minutes)
        else -> (if (half.isNotEmpty() || halfHour.isNotEmpty()) 30 else value(hours) * 60) +
            if (halfMore.isNotEmpty()) 30 else if (quarterMore.isNotEmpty()) 15 else if (more.isNotEmpty()) value(more) else 0
    }
}

// "Friday after lunch" is a normal day. "The Friday after" is not, because it can mean two dates.
private val following = words("(?:$weekday)$EZAFE(?:بعدی?|آینده|دیگ[هر])" + """(\s+از$END)?""")
private val dayOfMonth = words("""[0-9]{1,2}${GAP}ام|the\s+[0-9]{1,2}(?:st|nd|rd|th)""")
private val vague = words(listOf(
    "روزانه|هفتگی|ماهانه|ماهیانه|سالانه|daily|weekly|monthly|yearly|annually", """یلدا|نوروز|عید|christmas|new\s+year""",
    """(?:این|اول|وسط|آخر|اوایل|اواخر|پایان|سر)\s+(?:هفته|ماه|سال|برج)""", "[0-9]{1,2}/[0-9]{1,2}",
    """this\s+(?:week|month|year)|weekend|end\s+of""",
).joinToString("|"))

private const val LEAD = """(?:(?:برای|واسه|تا|در|روز|تاریخ|این|on|by|for|this|the)\s+)*"""
/** Groups: part of day before, open start, day words, the expression's own groups, part of day after. */
private fun dayWords(expression: String) = Regex(
    """$START($PART[\s\u200c]+)?((?:از|from|since|starting)\s+)?($LEAD(?:$expression))([\s\u200c]+$PART)?$END""",
    RegexOption.IGNORE_CASE)
private fun offset(expression: String, days: Long, night: Boolean = false) =
    dayWords(expression) to { _: List<String> -> DayRef.Offset(days, night) as DayRef }
private val spokenDays = """(?:بیست|سی)\s+و\s+(?:${cardinals.take(9).joinToString("|")})|""" +
    (cardinals - setOf("یک", "نه")).joinToString("|") + "|سی"
private const val SEVERAL = "[2-9]|[1-9][0-9]{1,2}"
private fun away(expression: String, days: Long) = dayWords(expression) to { (before, after): List<String> ->
    val number = before.ifEmpty { after }
    DayRef.Offset(days * if (number.lowercase() in setOf("a", "an")) 1 else spokenNumber(number), false) as DayRef
}
/** "Three days from now". "یه روز دیگه" means some other day, and "نه" before "روز" can mean no, so both need review. */
private val later = listOf(
    away("($SEVERAL|$spokenDays)${GAP}روز${EZAFE}دیگ[هر]", 1),
    away("([1-9][0-9]{0,2}|یک|یه|$spokenDays)${GAP}هفته${EZAFE}دیگ[هر]", 7),
    away("""in\s+($SEVERAL)\s+days|($SEVERAL)\s+days\s+from\s+now""", 1),
    away("""in\s+(an?|[1-9][0-9]{0,2})\s+weeks?|(an?|[1-9][0-9]{0,2})\s+weeks?\s+from\s+now""", 7),
)
private val rules: List<Pair<Regex, (List<String>) -> DayRef>> = later + listOf(
    dayWords("""([0-9]{1,2}|(?:(?:بیست|سی)\s+و\s+)?(?:${cardinals.joinToString("|")}|سو|سی|اول))(?:${GAP}ام|م)?\s+""" +
        """(${jalaliMonths.joinToString("|")})(?:${GAP}ماه)?(?:\s+(?:سال\s+)?(1[34][0-9]{2}))?""") to
        { (number, month, year) -> DayRef.Dated(true, spokenNumber(number), jalaliMonths.indexOf(month) + 1, year.toIntOrNull()) },
    dayWords("""(?:($MONTHS)\s+([0-9]{1,2})(?:st|nd|rd|th)?|([0-9]{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?($MONTHS))""" +
        """(?:\s+((?:19|20)[0-9]{2}))?""") to
        { (before, after, number, month, year) -> DayRef.Dated(false, after.ifEmpty { number }.toInt(),
            "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(before.ifEmpty { month }.take(3).lowercase()) / 3 + 1, year.toIntOrNull()) },
    offset("""پس${GAP}فردا|day\s+after\s+tomorrow""", 2),
    offset("فردا|tomorrow", 1),
    offset("پری${GAP}شب", -2, true),
    offset("""پری${GAP}روز|day\s+before\s+yesterday""", -2),
    offset("""دیشب|last\s+night""", -1, true),
    offset("دیروز|yesterday", -1),
    offset("امشب|tonight", 0, true),
    offset("امروز|today", 0),
    dayWords("""(last\s+)?($weekday)(?:$EZAFE(گذشته|پیش|قبلی))?""") to
        { (before, name, after) -> DayRef.Weekday(weekdayIndex(name), before.isNotEmpty() || after.isNotEmpty()) },
)

private fun spokenNumber(text: String): Int = text.toIntOrNull() ?: text.split(Regex("""\s+و\s+""")).sumOf {
    when (it) { "اول", "یه" -> 1; "سو" -> 3; "سی" -> 30; else -> cardinals.indexOf(it) + 1 }
}

/** Sunday is 0. */
private fun weekdayIndex(name: String): Int {
    val index = englishDays.indexOf(name.lowercase())
    if (index >= 0) return index
    if (name == "جمعه") return 5
    val prefix = name.replace(Regex(GAP + "شنبه$"), "")
    return if (prefix.isEmpty()) 6 else persianDays.indexOfFirst { prefix in it.split('|') }
}

private const val MERIDIEM = """[ap]\.?m\.?"""
private val clocks = Regex("""$START(?:(?:($PART)[\s\u200c]+)?(?:حدود\s+)?(?:ساعت\s*([0-9:]+|(?:$hours)$END)|at\s+([0-9:]+))""" +
    """(?:[\s\u200c]*($PART$END|$MERIDIEM))?|""" +
    // Without the word "hour" a bare "3 شب" can also mean three nights, so night is not accepted here.
    """([0-9]{1,2}(?::[0-9]{2})?)\s*((?:$DAY_PARTS|in\s+the\s+(?:morning|afternoon|evening))$END|$MERIDIEM))""", RegexOption.IGNORE_CASE)
private val continued = Regex("""^\s*(?:[-–—/٫:.,]\s*[0-9]|(?:(?:to|or|and|تا|یا|و)\s+)?(?:نیم|ربع)$END|""" +
    """(?:to|or|and|تا|یا|و)\s+(?:[0-9]|(?:$hours)$END)|(?:am|pm|$PART)$END)""", RegexOption.IGNORE_CASE)
private val glued = Regex("^$INSIDE")
private val clockText = Regex("([0-9]{1,2})(?::([0-9]{2}))?")

/** The 24-hour value of a clock hour in one part of the day, or null if people do not say that. */
private fun hourIn(name: String, hour: Int): Int? {
    val word = name.replace(Regex("""[\s\u200c.]"""), "").lowercase()
    val half = hour % 12
    return when {
        night.containsMatchIn(word) -> when {
            hour > 12 -> null
            half < 5 -> half
            word == "شب" || word.endsWith("night") -> half + 12
            else -> null
        }
        word == "بامداد" -> half.takeIf { hour <= 12 }
        hour !in 1..12 -> null
        listOf("am", "صبح", "morning").any { it in word } -> half
        word == "ظهر" -> if (hour == 11) 11 else (half + 12).takeIf { half < 4 }
        hour == 12 && listOf("عصر", "غروب", "evening").any { it in word } -> null
        else -> half + 12
    }
}

private fun readClock(text: String, stop: Int, value: String, parts: List<String>): ClockTime? {
    val rest = text.substring(stop)
    if (glued.containsMatchIn(rest) || continued.containsMatchIn(rest)) return null
    val spoken = cardinals.indexOf(value) + 1
    val (first, second) = clockText.matchEntire(if (spoken > 0) spoken.toString() else value)?.destructured ?: return null
    val minute = second.toIntOrNull() ?: 0
    if (first.toInt() > 23 || minute > 59) return null
    val hour = if (parts.isEmpty()) first.toInt()
        else parts.map { hourIn(it, first.toInt()) }.distinct().singleOrNull() ?: return null
    return ClockTime(LocalTime.of(hour, minute), hour < 5 && parts.any(night::containsMatchIn))
}

internal fun without(text: String, spans: List<IntRange>) = spans.sortedByDescending { it.first }
    .fold(text) { left, span -> left.replaceRange(span, " ") }.replace(Regex("""\s+"""), " ").trim()

/** Reads a normalized clause. */
internal fun readWhen(text: String): When {
    val refs = mutableListOf<DayRef>()
    val parts = mutableListOf<String>()
    val days = mutableListOf<IntRange>()
    val spare = mutableListOf<IntRange>()
    var aimed = false
    var rest = text
    val soon = ahead.findAll(text).toList()
    for (match in soon) {
        spare += match.range
        rest = rest.replaceRange(match.range, " ".repeat(match.value.length))
    }
    val named = later.fold(rest) { left, (pattern) -> left.replace(pattern, " ") }
    var unreadable = repeated.containsMatchIn(rest) || unsupported.containsMatchIn(named) || soon.size > 1 ||
        named != rest && remaining.containsMatchIn(rest) ||
        following.find(text)?.let { it.groupValues[1].isEmpty() } == true ||
        soon.any { cutBefore.containsMatchIn(text.substring(0, it.range.first)) || cutAfter.containsMatchIn(text.substring(it.range.last + 1)) }
    for ((pattern, read) in rules) for (match in pattern.findAll(rest).toList()) {
        val groups = match.groupValues
        val (before, open, body) = groups.drop(1)
        val after = groups.last()
        val from = match.range.first + before.length
        val to = from + open.length + body.length
        val ref = read(groups.subList(4, groups.size - 1) + List(5) { "" })
        refs += ref
        days += from until to
        if (before.isNotEmpty()) { parts += before.trim(); spare += match.range.first until from }
        if (after.isNotEmpty()) { parts += after.trim(); spare += to until to + after.length }
        if (ref is DayRef.Offset && ref.night) parts += "شب"
        if (aim.containsMatchIn(body)) aimed = true
        if (later.any { it.first === pattern }) {
            val left = text.substring(0, match.range.first)
            if (cutBefore.containsMatchIn(left) && !clockBefore.containsMatchIn(left) ||
                cutAfter.containsMatchIn(text.substring(match.range.last + 1))) unreadable = true
        }
        // "شب جمعه" is the eve of Friday to some people and Friday night to others.
        if (open.isNotEmpty() || ref is DayRef.Weekday && night.containsMatchIn(before) ||
            ref is DayRef.Dated && ref.year != null && amountWord.containsMatchIn(rest.substring(match.range.last + 1))) unreadable = true
        rest = rest.replaceRange(match.range, " ".repeat(match.value.length))
    }
    if (dayOfMonth.containsMatchIn(rest)) unreadable = true

    val found = clocks.findAll(rest).filter { it.groupValues[5].isEmpty() || it.range.first == 0 || rest[it.range.first - 1] !in ".,:/٫−-" }.toList()
    if (soon.isNotEmpty() && (refs.isNotEmpty() || found.isNotEmpty())) unreadable = true
    val time = found.singleOrNull()?.let { match ->
        val (before, hour, at, after, bare, bareAfter) = match.destructured
        readClock(rest, match.range.last + 1, hour + at + bare, parts + listOf(before, after, bareAfter).filter { it.isNotEmpty() })
            ?.also { spare += match.range }
    }
    val kept = days.filterIndexed { i, _ -> time != null || (refs[i] as? DayRef.Offset)?.night != true }
    return When(refs, unreadable, vague.containsMatchIn(rest), aimed, time, days,
        without(text, if (time != null || soon.isNotEmpty()) days + spare else kept), soon.firstOrNull()?.let { minutesAhead(it.groupValues) })
}

// Leap years of the Solar Hijri calendar. This agrees with the astronomical calendar from 1300 to 1500.
private fun leap(year: Int) = year % 33 in setOf(1, 5, 9, 13, 17, 22, 26, 30)
private fun jalaliDay(year: Int, month: Int, day: Int): LocalDate? {
    var first = LocalDate.of(2021, 3, 21)
    for (y in 1400 until year) first = first.plusDays(if (leap(y)) 366 else 365)
    for (y in year until 1400) first = first.minusDays(if (leap(y)) 366 else 365)
    val length = if (month < 7) 31 else if (month < 12 || leap(year)) 30 else 29
    if (day !in 1..length) return null
    return first.plusDays((if (month < 8) (month - 1) * 31 else 186 + (month - 7) * 30) + day - 1L)
}
private fun gregorianDay(year: Int, month: Int, day: Int) =
    try { LocalDate.of(year, month, day) } catch (_: DateTimeException) { null }

private fun dated(ref: DayRef.Dated, today: LocalDate, past: Boolean): LocalDate? {
    fun at(year: Int) = if (ref.jalali) jalaliDay(year, ref.month, ref.day) else gregorianDay(year, ref.month, ref.day)
    ref.year?.let { return at(it) }
    val year = if (!ref.jalali) today.year
        else today.year - if (jalaliDay(today.year - 621, 1, 1)!! <= today) 621 else 622
    val all = (year - 1..year + 1).mapNotNull(::at)
    val last = all.lastOrNull { it <= today }
    val next = all.firstOrNull { it >= today }
    val chosen = (if (past) last else next)?.takeIf { abs(DAYS.between(today, it)) <= 365 } ?: return null
    val other = if (past) next else last
    // "I paid on the 15th", said on the 3rd, is more likely a slip than a payment from last year.
    return chosen.takeUnless { past && chosen != today && other != null && DAYS.between(today, other) <= 30 }
}

/** The one day that the clause names, today if it names none, or null if it needs review. */
internal fun resolveDay(w: When, today: LocalDate, past: Boolean): LocalDate? {
    if (w.unreadable || past && (w.aimed || w.after != null)) return null
    if (!past && w.refs.any { it is DayRef.Weekday && it.past }) return null
    val named = w.refs.filterIsInstance<DayRef.Weekday>().map { it.day }.distinct()
    val fixed = w.refs.filter { it !is DayRef.Weekday }.map {
        if (it is DayRef.Offset) today.plusDays(it.days) else dated(it as DayRef.Dated, today, past)
    }.distinct()
    if (named.size > 1 || fixed.size > 1) return null
    val name = named.singleOrNull()
    val current = today.dayOfWeek.value % 7
    val result = when {
        fixed.isNotEmpty() -> fixed.single()?.takeIf { name == null || it.dayOfWeek.value % 7 == name } ?: return null
        name == null -> today
        past -> today.minusDays(((current - name + 7) % 7).let { if (it == 0) 7L else it.toLong() })
        else -> today.plusDays(((name - current + 7) % 7).let { if (it == 0) 7L else it.toLong() })
    }
    return result.takeIf { if (past) it <= today else it >= today }
}

/** The calendar day of a task, or null if it needs review. */
internal fun resolveTaskDay(w: When, today: LocalDate, now: LocalTime): LocalDate? {
    val clock = w.time
    // "Tomorrow at 2 at night" can mean two dates. Tonight and no day at all mean the next such hour.
    if (clock?.night == true && w.refs.any { it !is DayRef.Offset || it.days != 0L || !it.night }) return null
    val result = resolveDay(w, today, false) ?: return null
    if (clock == null) return result
    val ahead = clock.time >= now.withSecond(0).withNano(0)
    if (clock.night) return if (ahead) result else result.plusDays(1)
    // Today's own weekday name means today while the hour is still ahead.
    return if (ahead && result == today.plusDays(7) && w.refs.all { it is DayRef.Weekday }) today else result
}
