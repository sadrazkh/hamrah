package hamrah

import hamrah.assistant.InputKind
import hamrah.assistant.suggest
import java.time.OffsetDateTime
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PersianPhraseTest {
    private val data = JSONObject(javaClass.getResourceAsStream("/persian-phrases.json")!!.bufferedReader().use { it.readText() })
    private fun at(case: JSONObject) = OffsetDateTime.parse(case.optString("capturedAt").ifEmpty { data.getString("capturedAt") })
        .atZoneSameInstant(ZoneId.of(data.getString("timeZone")))
    private fun JSONArray.cases() = (0 until length()).map(::getJSONObject)

    @Test fun everyPhraseHasTheSharedMeaning() {
        val cases = data.getJSONArray("cases").cases()
        assertTrue(cases.size > 100)
        val wrong = cases.mapNotNull { case ->
            val draft = suggest(case.getString("text"), at(case))
            val actual = listOf(
                if (draft.expenseOpen) "${draft.businessDate} ${draft.amount}" else "-",
                if (draft.taskOpen) "${draft.dueDate} ${draft.dueTime} ${draft.taskTitle}" else "-",
            )
            val expense = case.optJSONObject("expense")
            val task = case.optJSONObject("task")
            val expected = listOf(
                expense?.let { "${it.getString("date")} ${if (it.isNull("irr")) null else it.getString("irr")}" } ?: "-",
                task?.let { "${it.getString("date")} ${it.getString("time")} ${it.getString("title")}" } ?: "-",
            )
            "${case.getString("id")}: expected $expected but got $actual".takeIf { expected != actual }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    @Test fun manualChoiceNeverHidesAnUnreadDay() {
        for (case in data.getJSONArray("manualCases").cases()) {
            val expense = case.getString("kind") == "expense"
            val draft = suggest(case.getString("text"), at(case), if (expense) InputKind.EXPENSE else InputKind.TASK)
            assertEquals(case.getString("id"), case.getString("date"), if (expense) draft.businessDate else draft.dueDate)
        }
    }

    @Test fun aResolvedDayIsNotRepeatedInTheExpenseTitle() {
        assertEquals("200 هزار تومان ناهار خریدم", suggest("دیروز ۲۰۰ هزار تومان ناهار خریدم", at(data)).expenseTitle)
    }
}
