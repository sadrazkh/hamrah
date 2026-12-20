package hamrah

import hamrah.assistant.suggest
import java.time.ZonedDateTime
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class PaymentPlanTest {
    @Test fun plannedPaymentsNeverOpenAnExpense() {
        val cases = JSONArray(javaClass.getResourceAsStream("/payment-plans.json")!!.bufferedReader().use { it.readText() })
        val now = ZonedDateTime.parse("2027-01-01T00:30:00+03:30[Asia/Tehran]")
        repeat(cases.length()) {
            val item = cases.getJSONObject(it)
            val draft = suggest(item.getString("text"), now)
            assertFalse(draft.text, draft.expenseOpen)
            assertEquals(draft.text, !item.optBoolean("review"), draft.taskOpen)
            if (draft.taskOpen) {
                assertEquals(item.getString("title"), draft.taskTitle)
                assertEquals(item.getString("day"), draft.dueDate)
                assertEquals(item.optString("time"), draft.dueTime)
            }
        }
    }
}
