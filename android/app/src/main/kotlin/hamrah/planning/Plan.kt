package hamrah.planning

import hamrah.finance.asciiDigits
import hamrah.storage.PersianMonths
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeParseException
import java.util.Locale

data class Plan(val title: String, val date: LocalDate, val time: LocalTime?) {
    init { require(title.isNotBlank()) }
    val slotKey = "once"
}

private val typedDay = Regex("""([0-9]{4})([/.-])([0-9]{1,2})\2([0-9]{1,2})""")

/**
 * Reads a civil day in either calendar, year first. The year tells the calendars apart: 1278–1580 is Persian and
 * 1900–2200 is Gregorian. Every other form stays unread, so an unfinished date is never saved as another day.
 */
fun parseDay(text: String): LocalDate? {
    val (year, _, month, day) = typedDay.matchEntire(asciiDigits(text.trim()))?.destructured ?: return null
    val date = PersianMonths.day(year.toInt(), month.toInt(), day.toInt())
        ?: runCatching { LocalDate.of(year.toInt(), month.toInt(), day.toInt()) }.getOrNull()
    return date?.takeIf { it.year in 1900..2200 }
}

/** The day in the calendar and digits of the interface, in a form that [parseDay] reads back. */
fun showDay(day: LocalDate, fa: Boolean): String {
    if (!fa || day.year !in 1900..2200) return day.toString()
    val date = PersianMonths.date(day)
    return "%04d/%02d/%02d".format(Locale.ROOT, date.year, date.month, date.day)
        .map { if (it in '0'..'9') '۰' + (it - '0') else it }.joinToString("")
}

fun parsePlan(title: String, date: String, time: String): Plan? {
    if (title.isBlank() || title.length > 240) return null
    val day = parseDay(date) ?: return null
    val clock = asciiDigits(time.trim())
    if (clock.isNotEmpty() && !clock.matches(Regex("""[0-9]{1,2}:[0-9]{2}"""))) return null
    return try {
        Plan(title.trim(), day, clock.takeIf { it.isNotEmpty() }?.let { LocalTime.parse(it.padStart(5, '0')) })
    } catch (_: DateTimeParseException) {
        null
    }
}
