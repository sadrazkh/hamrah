package hamrah

import hamrah.planning.parseDay
import hamrah.planning.parsePlan
import hamrah.planning.showDay
import hamrah.ui.shownDay
import hamrah.ui.storedDay
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TypedDayTest {
    @Test fun bothCalendarsAndEveryDigitFormGiveTheSameDay() {
        for (text in listOf("1405/10/05", "۱۴۰۵/۱۰/۰۵", "١٤٠٥/١٠/٠٥", "1405-10-5", "۱۴۰۵/۱۰/۵", "1405.10.05", " 2026-12-26 ",
            "2026/12/26", "۲۰۲۶-۱۲-۲۶"))
            assertEquals(text, "2026-12-26", storedDay(text))
        assertEquals("2025-03-20", storedDay("1403/12/30"))
        assertEquals("2026-01-05", storedDay("2026-1-5"))
    }

    @Test fun unfinishedOrMissingDaysStayAsTyped() {
        for (text in listOf("", "1405", "1405/10", "1405/10/", "1404/12/30", "1405/13/01", "1405/07/31", "1405/10-05",
            "05/10/1405", "2026-02-29", "0621-01-01", "1899-12-31", "2201-01-01", "1405/10/051", "فردا")) {
            assertNull(text, parseDay(text))
            assertEquals(text, storedDay(text))
            assertEquals(text, shownDay(text, true))
        }
    }

    @Test fun theShownFormReadsBackAsTheSameDay() {
        assertEquals("۱۴۰۵/۱۰/۰۵", shownDay("2026-12-26", true))
        assertEquals("2026-12-26", shownDay("2026-12-26", false))
        var day = LocalDate.of(1900, 1, 1)
        while (day.year <= 2200) {
            assertEquals(day, parseDay(showDay(day, true)))
            day = day.plusDays(17)
        }
    }

    @Test fun aTaskTypedWithAPersianDateIsStoredInIsoForm() {
        assertEquals("2026-12-26", parsePlan("Call", "۱۴۰۵/۱۰/۰۵", "۰۹:۳۰")?.date.toString())
    }
}
