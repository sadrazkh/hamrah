package hamrah

import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.sync.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CloudDraftTest {
    private fun row(intent: String, position: Int, capture: String = "source") = JSONObject()
        .put("captureId", capture).put("position", position).put("intent", intent).put("_version", "2")
        .put("state", "ready").put("missing", JSONArray())
        .put("payload", JSONObject().put("categoryId", "food").put("accountId", "cash"))

    private val money = row("RecordExpense", 1)
    private val task = row("CreateTask", 2)
    private val version = JSONObject().put("_version", "1")
    private val replica = JSONObject().put("draft_item", JSONObject().put("buy", money).put("call", task))
        .put("ledger_account", JSONObject().put("cash", version).put("backing", version))
        .put("category", JSONObject().put("food", JSONObject().put("_version", "1").put("accountId", "backing")))
        .put("calendar_state", JSONObject().put("schedule", JSONObject().put("_version", "3")))

    @Test fun onlyComplementaryReadyUneditedItemsCanBePaired() {
        val pair = replica.draftRows()
        assertTrue(pair.canApproveTogether(false))
        assertFalse(pair.canApproveTogether(true))
        assertFalse((pair + pair.first()).canApproveTogether(false))
        task.put("intent", "RecordExpense")
        assertFalse(replica.draftRows().canApproveTogether(false))
        task.put("intent", "CreateTask").put("missing", JSONArray().put("title"))
        assertFalse(replica.draftRows().canApproveTogether(false))
        assertTrue(runCatching { replica.draftApproval(replica.draftRows()) }.isFailure)
    }

    @Test fun warningMustBelongToReviewedPaymentAndCurrentPair() {
        val pair = replica.draftRows()
        val joint = replica.draftApproval(pair)
        assertTrue(replica.matchesDraftWarning(joint, "cash"))
        assertFalse(replica.matchesDraftWarning(joint, "backing"))
        assertFalse(replica.matchesDraftWarning(replica.draftApproval(pair.takeLast(1)), "cash"))
        task.put("_version", "3")
        assertFalse(replica.matchesDraftWarning(joint, "cash"))
    }

    @Test fun exactTargetsAndSelection() {
        val items = replica.draftRows()
        val payload = replica.draftApproval(items).getJSONObject("payload")
        assertEquals(2, payload.getJSONArray("items").length())
        val targets = payload.getJSONArray("targets").objects().associate { it.getString("id") to it.getString("version") }
        assertEquals(mapOf("cash" to "1", "food" to "1", "backing" to "1", "schedule" to "3"), targets)
        val call = replica.draftApproval(listOf(items.last())).getJSONObject("payload")
        assertEquals("schedule", call.getJSONArray("targets").objects().single().getString("id"))
    }

    @Test fun staleWrongCaptureAndIncompleteCannotBeApproved() {
        val before = replica.draftRows()
        money.put("state", "incomplete").put("missing", JSONArray().put("amount"))
        assertTrue(runCatching { replica.draftApproval(before) }.isFailure)
        assertTrue(runCatching { replica.draftApproval(replica.draftRows()) }.isFailure)
        task.put("captureId", "other")
        money.put("state", "ready").put("missing", JSONArray())
        assertTrue(runCatching { replica.draftApproval(replica.draftRows()) }.isFailure)
        task.put("state", "used")
        assertEquals("buy", replica.draftRows().single().id)
    }
}
