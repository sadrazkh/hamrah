package hamrah

import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.assistant.incomeOffer
import hamrah.sync.financeCommand
import hamrah.sync.objects
import hamrah.sync.str
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

/** What the connected assistant reads as income before it sends anything. The web client runs the same cases. */
@RunWith(AndroidJUnit4::class)
class ConnectedIncomeTest {
    private val fixture = JSONObject(File("../../tests/fixtures/connected-income.json").readText())
    private val now = OffsetDateTime.parse(fixture.getString("now")).atZoneSameInstant(ZoneId.of(fixture.getString("zone")))
    private fun JSONArray.strings() = List(length()) { getString(it) }

    @Test fun readsTheSharedCases() {
        for (case in fixture.getJSONArray("cases").objects()) {
            val offer = incomeOffer(case.getString("message"), now)
            val name = case.getString("id")
            if (!case.has("date")) {
                assertNull(name, offer)
                continue
            }
            requireNotNull(offer) { name }
            assertEquals(name, listOf(case.getString("date"), case.str("amountIrr"), case.getJSONArray("choices").strings(),
                case.getJSONArray("rest").strings()),
                listOf(offer.day, offer.irr?.toString(), offer.choices.map { it.toString() }, offer.rest))
            assertTrue(name, offer.title.isNotBlank() && offer.rest.none { it in offer.title })
        }
        assertNull(incomeOffer(" ", now))
        assertNull(incomeOffer("علی ۵۰۰ هزار تومن بهم داد ".repeat(100), now))
    }

    @Test fun anEarlierDayIsRecordedAtNoonInTehran() {
        val at = Instant.parse("2026-12-24T10:30:00Z")
        fun occurred(day: LocalDate?) =
            financeCommand("RecordIncome", JSONObject(), now = at, day = day).getJSONObject("payload").getString("occurredAt")
        assertEquals("2026-12-23T08:30:00Z", occurred(LocalDate.parse("2026-12-23")))
        // Today keeps the real time, as in the form without a day.
        assertEquals(at.toString(), occurred(LocalDate.parse("2026-12-24")))
        assertEquals(at.toString(), occurred(null))
    }
}
