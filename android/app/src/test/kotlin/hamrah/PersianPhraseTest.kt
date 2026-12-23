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
    private fun load(name: String) =
        JSONObject(javaClass.getResourceAsStream("/$name.json")!!.bufferedReader().use { it.readText() })
    private val extended = load("persian-phrases-extended")
    private fun JSONObject.at(case: JSONObject = this) =
        OffsetDateTime.parse(case.optString("now").ifEmpty { getString("now") }).atZoneSameInstant(ZoneId.of(getString("zone")))
    private fun JSONArray.objects() = (0 until length()).map(::getJSONObject)

    @Test fun everyPhraseHasTheSharedMeaning() {
        for (data in listOf(load("persian-phrases"), extended)) {
            val cases = data.getJSONArray("cases").objects()
            assertTrue(cases.size >= 30)
            val wrong = cases.mapNotNull { case ->
                val draft = suggest(case.getString("message"), data.at(case))
                val actual = listOfNotNull(
                    if (draft.expenseOpen) "expense ${draft.businessDate} ${draft.amount}" else null,
                    if (draft.taskOpen) "task ${draft.dueDate} ${draft.dueTime} ${draft.taskTitle}" else null,
                )
                val items = case.getJSONArray("items").objects()
                // Income has no record type yet. It must not become an expense, and nothing beside it may be saved alone.
                val expected = if (items.any { it.getString("kind") == "income" }) emptyList() else items.map {
                    if (it.getString("kind") == "task") "task ${it.getString("date")} ${it.getString("time")} ${it.getString("title")}"
                    else "expense ${it.getString("date")} ${if (it.isNull("amountIrr")) null else it.getString("amountIrr")}"
                }
                "${case.getString("id")}: expected $expected but got $actual".takeIf { expected != actual }
            }
            assertEquals("", wrong.joinToString("\n"))
        }
    }

    @Test fun manualChoiceNeverHidesAnUnreadDay() {
        for (case in extended.getJSONArray("manualCases").objects()) {
            val expense = case.getString("kind") == "expense"
            val draft = suggest(case.getString("message"), extended.at(), if (expense) InputKind.EXPENSE else InputKind.TASK)
            assertEquals(case.getString("id"), case.getString("date"), if (expense) draft.businessDate else draft.dueDate)
        }
    }

    @Test fun aResolvedDayIsNotRepeatedInTheExpenseTitle() {
        assertEquals("200 هزار تومان ناهار خریدم", suggest("دیروز ۲۰۰ هزار تومان ناهار خریدم", extended.at()).expenseTitle)
    }
}
