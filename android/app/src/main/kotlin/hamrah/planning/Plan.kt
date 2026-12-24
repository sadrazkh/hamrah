package hamrah.planning

import hamrah.finance.asciiDigits
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeParseException

data class Plan(val title: String, val date: LocalDate, val time: LocalTime?) {
    init { require(title.isNotBlank()) }
    val slotKey = "once"
}

fun parseDay(text: String): LocalDate? {
    val day = asciiDigits(text.trim())
    if (!day.matches(Regex("""[0-9]{4}-[0-9]{2}-[0-9]{2}"""))) return null
    return try { LocalDate.parse(day) } catch (_: DateTimeParseException) { null }
}

fun parsePlan(title: String, date: String, time: String): Plan? {
    if (title.isBlank() || title.length > 240) return null
    val day = parseDay(date) ?: return null
    val clock = asciiDigits(time.trim())
    if (clock.isNotEmpty() && !clock.matches(Regex("""[0-9]{2}:[0-9]{2}"""))) return null
    return try {
        Plan(title.trim(), day, clock.takeIf { it.isNotEmpty() }?.let { LocalTime.parse(it) })
    } catch (_: DateTimeParseException) {
        null
    }
}
