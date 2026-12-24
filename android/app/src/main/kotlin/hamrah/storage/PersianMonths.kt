package hamrah.storage

import java.time.LocalDate

internal data class PersianDate(val year: Int, val month: Int, val day: Int)

/**
 * Civil Persian months for 1278–1580, enough for due dates in 1900–2200. Do not use android.icu here:
 * its leap years after 1502 depend on the device version, while the server uses .NET PersianCalendar.
 */
internal object PersianMonths {
    private const val START = 1278
    private val nowruz = (START..1580).runningFold(LocalDate.of(1899, 3, 21).toEpochDay()) { day, year ->
        day + if (leap(year)) 366 else 365
    }

    // The 33-year rule with the two corrections PersianCalendar makes in this range.
    private fun leap(year: Int) = when (year) {
        1503, 1536 -> true
        1502, 1535 -> false
        else -> (25 * year + 11) % 33 < 8
    }

    // Months 1–6 have 31 days, 7–11 have 30, Esfand has 29 or 30.
    private fun offset(month: Int) = if (month <= 6) 31 * (month - 1) else 30 * (month - 1) + 6
    private fun length(year: Int, month: Int) = if (month <= 6) 31 else if (month < 12 || leap(year)) 30 else 29

    fun date(day: LocalDate): PersianDate {
        var year = day.year - 621
        if (day.toEpochDay() < nowruz[year - START]) year--
        val index = (day.toEpochDay() - nowruz[year - START]).toInt()
        val month = if (index < 186) index / 31 + 1 else (index - 6) / 30 + 1
        return PersianDate(year, month, index - offset(month) + 1)
    }

    /** Null for a day that this calendar does not have. */
    fun day(year: Int, month: Int, day: Int): LocalDate? {
        if (year !in START..1580 || month !in 1..12 || day !in 1..length(year, month)) return null
        return LocalDate.ofEpochDay(nowruz[year - START] + offset(month) + day - 1)
    }

    /** Counts from the anchor every time, so a clamped day never becomes the next anchor. Second is false for a missing day. */
    fun plus(anchor: LocalDate, months: Int): Pair<LocalDate, Boolean> {
        val from = date(anchor)
        val index = from.year * 12 + from.month - 1 + months
        val year = index / 12
        val month = index % 12 + 1
        val last = length(year, month)
        val day = nowruz[year - START] + offset(month) + minOf(from.day, last) - 1
        return LocalDate.ofEpochDay(day) to (from.day <= last)
    }
}
