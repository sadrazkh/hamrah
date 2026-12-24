package hamrah

import hamrah.assistant.InputKind
import hamrah.assistant.suggest
import hamrah.assistant.unreadParts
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
                    if (draft.expenseOpen) "${if (draft.income) "income" else "expense"} ${draft.businessDate} ${draft.amount}" else null,
                    if (draft.taskOpen) "task ${draft.dueDate} ${draft.dueTime} ${draft.taskTitle}" else null,
                )
                val items = case.getJSONArray("items").objects()
                val expected = items.map {
                    if (it.getString("kind") == "task") "task ${it.getString("date")} ${it.getString("time")} ${it.getString("title")}"
                    else "${it.getString("kind")} ${it.getString("date")} ${if (it.isNull("amountIrr")) null else it.getString("amountIrr")}"
                }
                val unread = case.optJSONArray("unread")?.let { rows -> (0 until rows.length()).map(rows::getString) }.orEmpty()
                val left = if (items.isEmpty()) unread else unreadParts(draft)
                "${case.getString("id")}: expected $expected $unread but got $actual $left".takeIf { expected != actual || unread != left }
            }
            assertEquals("", wrong.joinToString("\n"))
        }
    }

    @Test fun manualChoiceNeverHidesAnUnreadDay() {
        for (case in extended.getJSONArray("manualCases").objects()) {
            val kind = InputKind.valueOf(case.getString("kind").uppercase())
            val draft = suggest(case.getString("message"), extended.at(), kind)
            assertEquals(case.getString("id"), case.getString("date"), if (kind == InputKind.TASK) draft.dueDate else draft.businessDate)
            assertEquals(case.getString("id"), kind == InputKind.INCOME, draft.income)
        }
    }

    @Test fun aResolvedDayIsNotRepeatedInTheExpenseTitle() {
        assertEquals("200 هزار تومان ناهار خریدم", suggest("دیروز ۲۰۰ هزار تومان ناهار خریدم", extended.at()).expenseTitle)
    }
}
