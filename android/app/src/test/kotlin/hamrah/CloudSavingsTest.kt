package hamrah

import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.sync.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CloudSavingsTest {
    private val goal = JSONObject().put("source", "finance").put("unit", "IRR").put("target", "100")
        .put("_version", "5").put("title", "Trip")
    private val accounts = listOf(FinanceAccount("cash", "Cash", "cash"))
    private val saving = JSONObject().put("goalId", "g").put("accountId", "cash")
        .put("target", "100").put("progress", "0").put("_version", "2")
    private val allocations = JSONObject()
    private val image = JSONObject().put("projection", REPLICA_PROJECTION).put("epoch", "epoch")
        .put("revision", 14).put("goal", JSONObject().put("g", goal))
        .put("saving_allocation", allocations).put("saving_goal", JSONObject().put("g", saving))

    private fun line(id: String, kind: String = "income", side: String = "debit", reverses: String? = null) {
        image.child("entry").put(id, JSONObject().put("kind", kind).put("businessDate", "2026-03-20")
            .put("reversesId", reverses))
        image.child("posting").put(id, JSONObject().put("entryId", id).put("accountId", "cash")
            .put("amount", "100").put("side", side))
    }

    private fun allocated(id: String, posting: String, amount: String, goal: String = "g") {
        allocations.put(id, JSONObject().put("savingId", goal).put("postingId", posting).put("amount", amount))
    }

    private fun ledger() = CloudFinanceState(accounts = accounts, savings = image.savings())

    @Test fun standaloneBindingAndArchivedProjectsAreDistinct() {
        image.remove("saving_goal")
        val current = ledger()
        val choice = SavingChoice(current.savings.single(), "cash")
        val bind = choice.command(current)
        assertEquals("BindSavingGoal", bind.getString("type"))
        assertTrue(bind.isNull("baseVersion"))
        assertEquals("5", bind.getJSONObject("payload").getString("goalVersion"))
        assertEquals(2, bind.getJSONObject("payload").length())
        goal.put("projectId", "archived")
        assertTrue(ledger().savings.single().archived)
        image.child("project").put("archived", JSONObject().put("state", "archived").put("title", "Old"))
        assertThrows(CloudError::class.java) { choice.command(ledger()) }
        goal.put("source", "manual")
        assertTrue(image.savings().isEmpty())
    }

    @Test fun effectivePostingCapacitySignsAndStaleChoice() {
        line("opening", "opening")
        line("old")
        line("reverse", "reversal", "credit", "old")
        line("replacement")
        line("out", "expense", "credit")
        allocated("split", "replacement", "40", "other")
        val current = ledger()
        val item = current.savings.single()
        assertEquals(setOf("replacement", "out"), item.lines.map { it.id }.toSet())
        val debit = SavingChoice(item, "cash", item.lines.single { it.debit }, "60")
        assertEquals("60", debit.command(current).getJSONObject("payload").getString("amount"))
        assertThrows(CloudError::class.java) { debit.copy(magnitude = "61").command(current) }
        val credit = SavingChoice(item, "cash", item.lines.single { !it.debit }, "15").command(current)
        assertEquals("AllocateSaving", credit.getString("type"))
        assertEquals("2", credit.getString("baseVersion"))
        assertEquals("-15", credit.getJSONObject("payload").getString("amount"))
        allocated("new", "replacement", "1")
        saving.put("progress", "1").put("_version", "3")
        assertThrows(CloudError::class.java) { debit.command(ledger()) }
        assertEquals("out", ledger().savings.single().lines.single().id)
    }

    @Test fun restoredProgressIncludesReversalsAndLargeSignedTotals() {
        allocated("a", "1", Long.MAX_VALUE.toString())
        allocated("b", "2", "21")
        allocated("c", "3", "-13")
        val total = "9223372036854775815"
        saving.put("progress", total)
        assertEquals(total, JSONObject(image.toString()).savings().single().progress)
        saving.put("progress", "0")
        assertTrue(image.savings().isEmpty())
        image.put("projection", REPLICA_PROJECTION - 1)
        assertTrue(image.savings().isEmpty())
    }

    @Test fun laterReversalDoesNotInvalidateOriginalReceipt() {
        line("source")
        val current = ledger()
        val item = current.savings.single()
        val command = SavingChoice(item, "cash", item.lines.single(), "25").command(current)
        val receipt = JSONObject().put("status", "accepted").put("operationId", command.getString("operationId"))
            .put("entityId", "g").put("entityVersion", "3").put("epoch", "epoch").put("revision", "13")
            .put("resultIds", JSONArray().put("g").put("a"))
        allocated("a", "source", "25")
        allocated("reverse", "contra", "-25")
        saving.put("_version", "4")
        assertTrue(image.matchesSaving(command, receipt))
        assertFalse(image.matchesSaving(command, receipt.put("epoch", "foreign")))
        allocated("a", "different", "25")
        assertFalse(image.matchesSaving(command, receipt.put("epoch", "epoch")))
    }
}
