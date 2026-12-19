package hamrah

import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.sync.*
import java.math.BigInteger
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class FinanceReportTest {
    private val policy = CloudPolicy("policy", "3", "warn", "block", true, "2024-03-19")

    @Test fun tehranNowruz() {
        val now = Instant.parse("2024-03-19T21:15:00Z")
        assertEquals("2024-03-20" to "2024-03-20", financePeriod("year", true, now))
        assertEquals("2024-02-20" to "2024-03-19", financePeriod("previous", true, now))
        assertEquals("2024-03-01", financePeriod("month", false, now).first)
    }

    @Test fun signedReportIncludingFeeAndReversal() {
        val wallet = FinanceAccount("cash", "Wallet", "cash", policy = policy)
        val lines = mutableListOf<FinanceLine>()
        fun pair(day: String, name: String, kind: String, amount: String) {
            lines += FinanceLine(name, name, kind, day, amount.toBigInteger())
            lines += FinanceLine("cash", "Wallet", "asset", day, -amount.toBigInteger())
        }
        pair("2024-03-19", "Initial", "equity", "-10")
        pair("2024-03-20", "Food", "expense", "999")
        pair("2024-03-20", "Food", "expense", "-999")
        pair("2024-03-20", "Food", "expense", "20")
        pair("2024-03-20", "Fees", "expense", "1")
        pair("2024-03-21", "Salary", "income", "-9007199254740993")
        pair("2024-03-22", "Food", "expense", "1")
        val state = CloudFinanceState(accounts = listOf(wallet), lines = lines)
        val result = state.report("2024-03-20", "2024-03-21")
        assertEquals(BigInteger("9007199254740993"), result.income)
        assertEquals(BigInteger("21"), result.expense)
        assertEquals(listOf("Salary", "Food", "Fees"), result.groups.map { it.name })
        assertEquals(FinanceMovement("Wallet", BigInteger("9007199254740972"), BigInteger("-11"),
            "2024-03-20"), result.movement.single())
        assertNull(state.copy(accounts = listOf(wallet.copy(policy = null)))
            .report("2024-03-20", "2024-03-21").movement.single().low)
    }

    @Test fun optimisticPolicyAndOpening() {
        val edit = policy.command("allow", "warn")
        assertEquals("policy", edit.getString("entityId"))
        assertEquals("3", edit.getString("baseVersion"))
        assertFalse(edit.getJSONObject("payload").has("openingAmount"))
        assertThrows(IllegalArgumentException::class.java) { policy.command("allow", "warn", "0", "2024-03-20") }
        val unknown = policy.copy(known = false, opened = null)
        assertEquals("0", unknown.command("warn", "block", "0", "2024-03-20")
            .getJSONObject("payload").getString("openingAmount"))
        assertThrows(IllegalArgumentException::class.java) { unknown.command("warn", "block", "0", "2024-02-30") }
    }
}
