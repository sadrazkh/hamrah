package hamrah

import hamrah.assistant.InputKind
import hamrah.assistant.suggest
import hamrah.confirmation.Choice
import hamrah.confirmation.select
import hamrah.finance.BalancePolicy
import hamrah.finance.Check
import hamrah.finance.MoneyResult
import hamrah.finance.Policy
import hamrah.finance.UnitOfMoney
import hamrah.finance.Voucher
import hamrah.finance.parseAmount
import hamrah.planning.parsePlan
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime

class GuestTest {
    private fun fixture(path: String) = requireNotNull(javaClass.classLoader?.getResourceAsStream(path)) {
        "Missing shared test resource: $path"
    }.bufferedReader().use { JSONObject(it.readText()) }

    @Test fun allSharedMoneyCases() {
        val inputs = fixture("39-confirmation-cases.json").getJSONArray("localInput")
        for (index in 0 until inputs.length()) {
            val item = inputs.getJSONObject(index)
            val u = if (item.isNull("unit")) null else UnitOfMoney.valueOf(item.getString("unit").uppercase())
            val actual = when (val parsed = parseAmount(item.getString("text"), u)) {
                MoneyResult.Ambiguous -> "ambiguous"
                MoneyResult.Overflow -> "overflow"
                MoneyResult.Invalid -> "invalid"
                is MoneyResult.Valid -> parsed.irr.toString()
            }
            assertEquals(item.toString(), item.optString("irr", item.optString("expect")), actual)
        }
    }

    @Test fun twoLanguagesShareOneReviewContract() {
        val data = fixture("guest.json")
        val cases = data.getJSONArray("cases")
        val expected = data.getJSONObject("expected")
        val clock = OffsetDateTime.parse(data.getString("capturedAt")).atZoneSameInstant(ZoneId.of(data.getString("timeZone")))
        for (index in 0 until cases.length()) {
            val case = cases.getJSONObject(index)
            val draft = suggest(case.getString("text"), clock)
            assertTrue(draft.expenseOpen && draft.taskOpen)
            assertNull(draft.amount)
            assertEquals("250", draft.suggestedNumber)
            assertEquals(expected.getString("businessDate"), draft.businessDate)
            assertEquals(case.getString("taskTitle"), draft.taskTitle)
            assertEquals(expected.getString("dueTime"), draft.dueTime)
            assertEquals(expected.getString("dueDate"), draft.dueDate)
            val taskOnly = select(draft, Choice.TASK)
            assertNull(taskOnly.voucher)
            assertEquals(Check.OK, taskOnly.check)
            val money = parseAmount(data.getString("amountText"), UnitOfMoney.valueOf(data.getString("unit").uppercase()))
            val saved = select(draft.copy(amount = (money as MoneyResult.Valid).irr), Choice.BOTH)
            assertEquals(taskOnly.plan, saved.plan)
            assertEquals("once", saved.plan?.slotKey)
            assertEquals("balance." + saved.check.name.lowercase(), expected.getString("warning"))
            assertEquals(expected.getString("debitIrr"), saved.voucher?.debit?.amount.toString())
            assertEquals(expected.getString("creditIrr"), saved.voucher?.credit?.amount.toString())
        }
    }

    @Test fun explicitUnitAndManualTask() {
        val day = ZonedDateTime.parse("2026-12-31T23:59:59+03:30[Asia/Tehran]")
        assertEquals(2500000L, suggest("۲۵۰ هزار تومان خرج کردم", day).amount)
        assertEquals(2500000L, suggest("Paid 2,500,000 rials", day).amount)
        assertNull(suggest("Paid -20 rials", day).amount)
        val call = suggest("Call Ali tomorrow at 1:15 pm", day)
        assertEquals("13:15", call.dueTime)
        assertEquals("2027-01-01", call.dueDate)
        assertFalse(suggest("خرید شیر", day, InputKind.TASK).expenseOpen)
        assertNull(parsePlan("Task", "2026-02-31", "09:00"))
        assertNull(parsePlan("Task", "2026-12-31", "24:00"))
    }

    @Test fun sharedClockCases() {
        val data = fixture("guest.json")
        val cases = data.getJSONArray("taskCases")
        val day = OffsetDateTime.parse(data.getString("capturedAt")).atZoneSameInstant(ZoneId.of(data.getString("timeZone")))
        repeat(cases.length()) { index ->
            val case = cases.getJSONObject(index)
            val task = suggest(case.getString("text"), day)
            assertEquals(case.getString("title"), task.taskTitle)
            assertEquals(case.getString("dueTime"), task.dueTime)
            assertEquals(data.getJSONObject("expected").getString("dueDate"), task.dueDate)
        }
    }

    @Test fun distinctAccountChecksAndBalancedReversal() {
        assertEquals(Check.UNKNOWN, BalancePolicy().check(null, 10))
        assertEquals(Check.NEGATIVE, BalancePolicy().check(0, 10))
        assertEquals(Check.OK, BalancePolicy().check(10, 10))
        val policy = BalancePolicy(unknown = Policy.BLOCK, negative = Policy.ALLOW)
        assertEquals(Check.BLOCKED, policy.check(null, 10))
        assertEquals(Check.OK, policy.check(-10, 10))
        val original = Voucher.expense("food", "cash", 2500000)
        val reversed = original.reversed()
        assertEquals(original.debit.account, reversed.credit.account)
        assertEquals(original.credit.account, reversed.debit.account)
        assertEquals(original.debit.amount, reversed.debit.amount)
        assertTrue(runCatching { Voucher.expense("food", "cash", 0) }.isFailure)
    }
}
