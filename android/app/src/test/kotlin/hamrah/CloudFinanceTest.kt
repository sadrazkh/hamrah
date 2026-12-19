package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.storage.GuestDb
import hamrah.sync.*
import java.math.BigInteger
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CloudFinanceTest {
    private val db = Room.inMemoryDatabaseBuilder(
        ApplicationProvider.getApplicationContext<Context>(), GuestDb::class.java
    ).build()
    @After fun close() { db.close() }

    private fun id() = UUID.randomUUID().toString()
    private val wallet = id()
    private val category = id()
    private val backing = id()
    private val space = id()
    private val epoch = id()
    private val policy = id()
    private val charges = mutableListOf<JSONObject>()
    private var receipt: JSONObject? = null
    private var changes = JSONArray()
    private var drop = false
    private var missing = false
    private var queriedCapabilities = false
    private var block = false
    private var saved: String? = null
    private val storage = object : CloudStorage {
        override fun read(): String? = saved
        override fun write(data: String) { saved = data }
    }

    private fun row(kind: String, key: String, data: JSONObject) = JSONObject().put("kind", kind).put("id", key)
        .put("action", "upsert").put("version", "1").put("value", data)
    private fun line(entry: String, n: Int, amount: String, rev: Boolean = false) =
        JSONObject().put("entryId", entry).put("lineNo", n).put("amount", amount)
            .put("accountId", if (n == 1) backing else wallet)
            .put("side", if ((n == 1) != rev) "debit" else "credit")
    private fun expense() = financeCommand("RecordExpense", JSONObject()
        .put("amount", "3200").put("categoryId", category).put("accountId", wallet))
    private fun client() = CloudClient(db, storage, CloudTransport { _, path, body, _ ->
        val data = JSONObject()
        fun page() = data.put("workspaceId", space).put("epoch", epoch).put("schemaVersion", 1)
        when (path.substringBefore('?')) {
            "/v1/auth/login" -> data.put("channel", "android").put("userId", id()).put("deviceId", id())
                .put("sessionId", id()).put("workspaceIds", JSONArray().put(space))
                .put("expiresAt", Instant.now().plusSeconds(1200).toString())
                .put("accessExpiresAt", Instant.now().plusSeconds(600).toString())
                .put("accessToken", id()).put("refreshToken", id())
            "/v1/capabilities" -> {
                queriedCapabilities = true
                data.put("supportedCommands", JSONArray().put("RecordExpense"))
            }
            "/v1/sync/snapshot" -> page().put("asOfRevision", "8").put("finalCursor", "base")
                .put("records", JSONArray()
                    .put(row("ledger_account", wallet, JSONObject().put("name", "Cash").put("kind", "cash")))
                    .put(row("ledger_account", backing, JSONObject().put("name", "Food")
                        .put("kind", "category").put("accountClass", "expense")))
                    .put(row("balance_policy", policy, JSONObject().put("accountId", wallet).put("openingState", "unknown")))
                    .put(row("category", category, JSONObject().put("accountId", backing).put("title", "Food"))))
            "/v1/sync/ack" -> data
            "/v1/sync/changes" -> page().put("nextCursor", "next").put("hasMore", false)
                .put("batches", changes).also { changes = JSONArray() }
            "/v1/sync/push" -> {
                val cmd = requireNotNull(body).getJSONArray("commands").getJSONObject(0)
                val entry = cmd.getString("entityId")
                charges.add(cmd)
                val result = JSONObject().put("operationId", cmd.getString("operationId"))
                when {
                    block -> result.put("status", "rejected").put("code", "balance.unknown.blocked")
                    !cmd.has("warnings") -> result.put("status", "needsConfirmation")
                        .put("warning", JSONObject().put("accountId", wallet).put("policyVersion", "1")
                            .put("observedRevision", "8").put("code", "balance.unknown"))
                    else -> {
                        result.put("status", "accepted").put("epoch", epoch).put("revision", "9").put("entityId", entry)
                        changes.put(JSONObject().put("revision", "9").put("changes", JSONArray()
                            .put(row("entry", entry, JSONObject().put("businessDate", "2026-12-19").put("kind", "expense")))
                            .put(row("posting", id(), line(entry, 1, "3200")))
                            .put(row("posting", id(), line(entry, 2, "3200")))))
                    }
                }
                receipt = result
                if (drop) throw CloudError("network")
                data.put("results", JSONArray().put(result))
            }
            "/v1/sync/receipts/" + receipt?.getString("operationId") ->
                if (missing) throw CloudError("receipt.missing") else requireNotNull(receipt)
            else -> error(path)
        }
    })
    private suspend fun login() = client().login("https://example.invalid", "synthetic@example.invalid", "fixture")

    @Test fun stoppingJobDuringCapabilitiesKeepsExpenseWaiting() = runBlocking {
        val queued = client().postFinance(login(), expense(), "Food", defer = true)
        val held = client().background(queued) { !queriedCapabilities }
        assertTrue(queriedCapabilities)
        assertEquals(queued.edits, held.edits)
        assertFalse(held.finance.pending)
        assertTrue(charges.isEmpty())
        assertEquals(queued.edits.single().id, client().background(held).finance.review?.id)
        assertEquals(1, charges.size)
    }

    @Test fun deferredExpenseWaitsForExplicitWarningAcceptance() = runBlocking {
        val queued = client().postFinance(login(), expense(), "Food", defer = true)
        val operation = queued.edits.single().id
        assertTrue(charges.isEmpty())
        assertEquals(queued, client().restore())
        val warning = client().background(queued)
        assertTrue(warning.edits.isEmpty())
        assertNotNull(warning.finance.review)
        assertEquals(operation, charges.single().getString("operationId"))
        client().background(warning)
        assertEquals(1, charges.size)
        val charged = client().reviewFinance(warning, requireNotNull(warning.finance.review), true)
        assertEquals(BigInteger("-3200"), charged.finance.accounts.single().net)
        assertEquals(2, charges.size)
    }

    @Test fun lostDeferredReplyAndBlockedExpenseNeverAutoRetry() = runBlocking {
        val queued = client().postFinance(login(), expense(), "Food", defer = true)
        block = true
        drop = true
        val error = runCatching { client().background(queued) }.exceptionOrNull()
        assertEquals("network", (error as CloudError).code)
        assertTrue(client().restore().finance.pending)
        val blocked = runCatching { client().background(queued) }.exceptionOrNull()
        assertEquals("finance.blocked", (blocked as CloudError).code)
        val reviewed = client().background(queued)
        val edit = reviewed.edits.single()
        assertEquals("inspect", edit.reason)
        assertFalse(edit.canReapply)
        assertTrue(client().discardEdit(edit).edits.isEmpty())
        assertEquals(1, charges.size)
    }

    @Test fun missingReceiptAfterWarningKeepsInspectionOnlyAndNeverReplaysTheCharge() = runBlocking {
        val queued = client().postFinance(login(), expense(), "Food", defer = true)
        val warning = client().background(queued)
        missing = true
        drop = true
        val error = runCatching { client().reviewFinance(warning, requireNotNull(warning.finance.review), true) }.exceptionOrNull()
        assertEquals("network", (error as CloudError).code)
        val intent = JSONObject(requireNotNull(saved)).getJSONObject("financeIntents")
        val pending = intent.getJSONObject(intent.keys().next()).getJSONObject("deferred")
        assertEquals(charges.last().getString("operationId"), pending.getJSONObject("command").getString("operationId"))
        val unknown = runCatching { client().refresh() }.exceptionOrNull()
        assertEquals("finance.conflict", (unknown as CloudError).code)
        val latest = client().background(warning)
        assertEquals(BigInteger("-3200"), latest.finance.accounts.single().net)
        val proposal = latest.edits.single()
        assertEquals(charges.last().getString("operationId"), proposal.id)
        assertEquals("inspect", proposal.reason)
        assertFalse(proposal.canReapply)
        assertEquals(2, charges.size)
    }

    @Test fun changedWorkspaceRequiresFreshFinancialReview() = runBlocking {
        val queued = client().postFinance(login(), expense(), "Food", defer = true)
        changes.put(JSONObject().put("revision", "9").put("changes", JSONArray()
            .put(row("ledger_account", wallet, JSONObject().put("name", "Renamed").put("kind", "cash")))))
        val stale = client().background(queued).edits.single()
        assertEquals("stale", stale.reason)
        assertFalse(stale.canReapply)
        assertTrue(charges.isEmpty())
    }

    @Test fun warningIsExplicitAndACommittedChargeSurvivesALostReply() = runBlocking {
        val session = login()
        assertFalse(session.finance.accounts.single().known)
        assertEquals(category, session.finance.categories.single().id)
        val warning = client().postFinance(session, expense(), "Food")
        assertTrue(warning.finance.pending)
        assertEquals("balance.unknown", warning.finance.review?.code)
        assertTrue(warning.finance.entries.isEmpty())
        assertEquals(1, charges.size)
        drop = true
        val error = runCatching { client().reviewFinance(warning, requireNotNull(warning.finance.review), true) }.exceptionOrNull()
        assertTrue(error is CloudError)
        assertTrue(client().restore().finance.pending)
        val recovered = client().refresh()
        assertFalse(recovered.finance.pending)
        assertEquals(2, charges.size)
        assertNotEquals(charges[0].getString("operationId"), charges[1].getString("operationId"))
        assertEquals(charges[0].getString("entityId"), charges[1].getString("entityId"))
        assertEquals(BigInteger("-3200"), recovered.finance.accounts.single().net)
        assertEquals(BigInteger("3200"), recovered.finance.entries.single().amount)
    }

    @Test fun decliningAndBlockingCannotCreateAPayment() = runBlocking {
        val warned = client().postFinance(login(), expense(), "Food")
        val declined = client().reviewFinance(warned, requireNotNull(warned.finance.review), false)
        assertFalse(declined.finance.pending)
        assertEquals(1, charges.size)
        block = true
        val error = runCatching { client().postFinance(declined, expense(), "Food") }.exceptionOrNull()
        assertEquals("finance.blocked", (error as CloudError).code)
        assertFalse(client().restore().finance.pending)
        assertTrue(client().restore().finance.entries.isEmpty())
    }

    @Test fun amountsAndTehranOpeningsUseExactUnits() {
        assertEquals("1230", financeAmount("۰۱۲٣", true, false))
        assertEquals("0", financeAmount("0", false, true))
        for (invalid in listOf("0", "1.5", "-1", "922337203685477581")) assertNull(financeAmount(invalid, true, false))
        val cmd = financeCommand("CreateAccount", JSONObject().put("openingAmount", "0"),
            now = Instant.parse("2026-12-19T21:40:00Z"))
        assertEquals("2026-12-20", cmd.getJSONObject("payload").getString("openingDate"))
    }

    @Test fun correctedAmountAppearsOnceAndBalancesIncludeReversals() {
        val old = id()
        val latest = id()
        val rows = JSONObject()
        val postings = JSONObject()
        val replica = JSONObject().put("ledger_account", JSONObject().put(wallet,
            JSONObject().put("kind", "cash").put("name", "Cash")))
            .put("entry", rows).put("posting", postings)
        for ((key, sum) in listOf(old to "10", id() to "10", latest to "9007199254740993")) {
            val reverse = key != latest && key != old
            val row = JSONObject().put("businessDate", "2026-12-19").put("kind", "expense")
                .put("rootEntryId", old).put("chainVersion", if (key == latest) "2" else "1")
            if (reverse) row.put("reversesId", old)
            rows.put(key, row)
            for (n in 1..2) postings.put(id(), line(key, n, sum, reverse))
        }
        val ledger = replica.ledger()
        assertEquals(BigInteger("-9007199254740993"), ledger.accounts.single().net)
        val current = ledger.entries.single()
        assertEquals(latest, current.id)
        val cmd = financeCommand("CancelEntry", JSONObject().put("effectiveEntryId", latest), current)
        assertEquals(old, cmd.getString("entityId"))
        assertEquals("2", cmd.getString("baseVersion"))
        assertFalse(cmd.getJSONObject("payload").has("currency"))
    }
}
