package hamrah

import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.sync.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.math.BigInteger
import java.time.Instant

@RunWith(AndroidJUnit4::class)
class BudgetTest {
    @Test fun monthlyNetUsesPostingAccountsAndOriginalDates() {
        val category = FinanceAccount("food-id", "Food", "expense", postingAccount = "ledger-id")
        fun leg(amount: Long, date: String = "2024-03-20", id: String = "ledger-id", kind: String = "expense") =
            FinanceLine(id, "Food", kind, date, BigInteger.valueOf(amount))
        val ledger = CloudFinanceState(categories = listOf(category), lines = listOf(
            leg(999), leg(-999), leg(80), leg(20, "2024-03-19"), leg(20, "2024-03-21"),
            leg(500, id = "unrelated"), leg(500, kind = "income")))
        fun result(fa: Boolean): BudgetProgress {
            val (start, end) = financePeriod("month", fa, Instant.parse("2024-03-19T21:15:00Z"))
            return ledger.budgets(start, end, mapOf("food-id" to 100L)).getValue("food-id")
        }
        assertEquals(BigInteger.valueOf(80), result(true).spent)
        assertTrue(result(true).near)
        assertFalse(result(true).exhausted)
        assertEquals(BigInteger.valueOf(100), result(false).spent)
        assertTrue(result(false).exhausted)
    }

    @Test fun exactThresholdsAndLargeValues() {
        val cap = BigInteger.valueOf(101)
        assertFalse(BudgetProgress(BigInteger.valueOf(80), cap).near)
        assertTrue(BudgetProgress(BigInteger.valueOf(81), cap).near)
        assertTrue(BudgetProgress(BigInteger.ONE.shiftLeft(64), cap).exhausted)
        assertEquals(BigInteger.ZERO, BudgetProgress(-cap, cap).percent)
        assertEquals("1230", financeAmount("123", true, false))
        assertEquals("123", financeAmount("123", false, false))
        assertNull(financeAmount("0", false, false))
        assertNull(financeAmount(Long.MAX_VALUE.toString(), true, false))
    }

    @Test fun limitsSurviveRestartsAndNeverCrossScopes() = runBlocking {
        var file: String? = null
        val storage = object : CloudStorage {
            override fun read(): String? = file
            override fun write(data: String) { file = data }
        }
        val state = CloudState(origin = "https://example.invalid", ownerId = "owner", workspaceId = "workspace")
        fun store(account: CloudState = state) = BudgetStore(storage, account)
        val alternate = state.copy(ownerId = "other")
        store().update("food", 1L)
        assertEquals(1L, store().load().getValue("food"))
        assertTrue(store(alternate).load().isEmpty())
        assertTrue(store(state.copy(workspaceId = "second")).load().isEmpty())
        assertTrue(store(state.copy(origin = "https://other.invalid")).load().isEmpty())
        store(alternate).update("food", 2L)
        assertTrue(runCatching { store().update("food", 0L) }.isFailure)
        assertTrue(store().update("food", null).isEmpty())
        assertEquals(2L, store(alternate).load().getValue("food"))
        assertTrue(runCatching { store(CloudState()) }.isFailure)
    }
}
