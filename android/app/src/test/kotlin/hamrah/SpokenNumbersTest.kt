package hamrah

import hamrah.assistant.spokenNumbers
import hamrah.assistant.suggest
import java.time.ZonedDateTime
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SpokenNumbersTest {
    private val cases = load("cases")
    private fun load(name: String) = JSONObject(checkNotNull(javaClass.getResource("/spoken-numbers.json")).readText()).getJSONArray(name)
        .let { rows -> (0 until rows.length()).map(rows::getJSONObject) }
    private val now = ZonedDateTime.parse("2026-12-24T08:00:00+03:30[Asia/Tehran]")

    @Test fun rewritesOnlyCertainPhrases() {
        assertTrue(cases.size > 80)
        val wrong = cases.filter { spokenNumbers(it.getString("spoken")) != it.getString("written") }
            .map { "${it.getString("id")}: ${spokenNumbers(it.getString("spoken"))}" }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test fun typedTextCanMixDigitsAndWords() {
        val wrong = load("typed").filter { spokenNumbers(it.getString("spoken"), true) != it.getString("written") }
            .map { "${it.getString("id")}: ${spokenNumbers(it.getString("spoken"), true)}" }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test fun rewritingTwiceChangesNothingMore() {
        for (row in cases) {
            val once = spokenNumbers(row.getString("spoken"))
            assertEquals(row.getString("id"), once, spokenNumbers(once))
        }
    }

    @Test fun everyWholeThousandUpToOneMillionKeepsItsValue() {
        val small = listOf("", "یک", "دو", "سه", "چهار", "پنج", "شش", "هفت", "هشت", "نه", "ده", "یازده", "دوازده", "سیزده",
            "چهارده", "پانزده", "شانزده", "هفده", "هجده", "نوزده")
        val tens = listOf("", "", "بیست", "سی", "چهل", "پنجاه", "شصت", "هفتاد", "هشتاد", "نود")
        val hundreds = listOf("", "صد", "دویست", "سیصد", "چهارصد", "پانصد", "ششصد", "هفتصد", "هشتصد", "نهصد")
        for (n in 1..999) {
            val rest = n % 100
            val spoken = listOf(hundreds[n / 100], if (rest < 20) small[rest] else tens[rest / 10],
                if (rest < 20) "" else small[rest % 10]).filter { it.isNotEmpty() }.joinToString(" و ")
            val written = spokenNumbers("$spoken هزار تومان نان خریدم")
            // Nine thousand can also be heard as no, one thousand.
            if (n == 9) assertEquals("$spoken هزار تومان نان خریدم", written)
            else assertEquals(spoken, n * 10_000L, suggest(written, now).amount)
        }
    }

    @Test fun parserReadsTheRewrittenSentence() {
        assertEquals(2_500_000L, suggest(spokenNumbers("دویست و پنجاه هزار تومان قهوه خریدم"), now).amount)
        assertEquals(1_200_000L, suggest(spokenNumbers("سه کیلو سیب صد و بیست هزار تومان خریدم"), now).amount)
        val plan = suggest(spokenNumbers("فردا ساعت نه و نیم با سارا تماس بگیرم"), now)
        assertEquals("09:30", plan.dueTime)
        assertEquals("2026-12-25", plan.dueDate)
        assertEquals("تماس با سارا", plan.taskTitle)
        // An unclear amount must reach the user as missing, not as a smaller number.
        for (text in listOf("پنج تومن نان خریدم", "دویست هزار تا سیصد هزار تومان خرید", "دو میلیون و پانصد تومان دادم"))
            assertNull(text, suggest(spokenNumbers(text), now).amount)
    }
}
