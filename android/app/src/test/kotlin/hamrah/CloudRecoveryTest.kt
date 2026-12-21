package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.storage.GuestDb
import hamrah.sync.*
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
class CloudRecoveryTest {
    private val db = Room.inMemoryDatabaseBuilder(
        ApplicationProvider.getApplicationContext<Context>(), GuestDb::class.java
    ).build()
    @After fun close() { db.close() }

    private fun id() = UUID.randomUUID().toString()
    private val original = id()
    private val restored = id()
    private var epoch = original
    private var owner = id()
    private val workspace = id()
    private val wallet = id()
    private val category = id()
    private var saved: String? = null
    private var stop = false
    private var mixed = false
    private var duplicate = false
    private var missing = false
    private var pushes = 0
    private val lookups = mutableListOf<String>()
    private val acks = mutableListOf<String>()
    private fun expense() = financeCommand("RecordExpense", JSONObject()
        .put("amount", "3200").put("categoryId", category).put("accountId", wallet))
    private val paid = expense()
    private val operation = paid.getString("operationId")
    private val entry = paid.getString("entityId")
    private val storage = object : CloudStorage {
        override fun read(): String? = saved
        override fun write(data: String) { saved = data }
    }

    private fun row(kind: String, key: String, value: JSONObject) = JSONObject().put("kind", kind)
        .put("id", key).put("value", value).put("action", "upsert").put("version", "1")
    private fun client() = CloudClient(db, storage, CloudTransport { _, path, _, _ ->
        val data = JSONObject()
        fun page() = data.put("workspaceId", workspace).put("epoch", epoch).put("schemaVersion", 1)
        when (path.substringBefore('?')) {
            "/v1/auth/login" -> data.put("channel", "android").put("userId", owner).put("deviceId", id())
                .put("sessionId", id()).put("workspaceIds", JSONArray().put(workspace))
                .put("expiresAt", Instant.now().plusSeconds(1200).toString())
                .put("accessExpiresAt", Instant.now().plusSeconds(600).toString())
                .put("accessToken", id()).put("refreshToken", id())
            "/v1/auth/logout" -> data
            "/v1/capabilities" -> data.put("supportedCommands", JSONArray().put("RecordExpense"))
            "/v1/sync/snapshot" -> {
                val rows = JSONArray()
                page().put("asOfRevision", if (epoch == original) "8" else "0").put("records", rows)
                when {
                    epoch == original -> data.put("finalCursor", "old")
                    !path.contains("pageToken") -> {
                        rows.put(row("entry", entry, JSONObject().put("businessDate", "2026-12-19")
                            .put("kind", "expense").put("operationId", operation)))
                        data.put("nextPageToken", "second")
                    }
                    stop -> throw CloudError("network")
                    duplicate -> data.put("nextPageToken", "second")
                    else -> {
                        if (mixed) data.put("asOfRevision", "1")
                        for (i in 1..2) rows.put(row("posting", id(), JSONObject()
                            .put("entryId", entry).put("lineNo", i).put("amount", "3200")
                            .put("accountId", if (i == 1) wallet else category)
                            .put("side", if (i == 1) "credit" else "debit")))
                        data.put("finalCursor", "new")
                    }
                }
            }
            "/v1/sync/changes" -> page().put("nextCursor", if (epoch == original) "old" else "new")
                .put("hasMore", false).put("batches", JSONArray())
            "/v1/sync/ack" -> data.also { acks.add(epoch) }
            "/v1/sync/push" -> { pushes++; throw CloudError("network") }
            else -> {
                require(path.startsWith("/v1/sync/receipts/"))
                val key = path.substringBefore('?').substringAfterLast('/')
                lookups.add(key)
                if (missing || key != operation) throw CloudError("receipt.missing")
                data.put("operationId", key).put("status", "accepted").put("entityId", entry)
                    .put("epoch", original).put("revision", "9").put("entityVersion", "1")
            }
        }
    })
    private suspend fun login() = client().login("https://example.invalid", "synthetic", "fixture")

    @Test fun interruptedSnapshotAndMultiplePendingCommandsSurviveRestart() = runBlocking {
        val first = client().postFinance(login(), paid, "First", defer = true)
        val both = client().postFinance(first, expense(), "Second", defer = true)
        assertTrue(runCatching { client().refresh() }.isFailure)
        epoch = restored
        stop = true
        assertTrue(runCatching { client().refresh() }.isFailure)
        val held = client().restore()
        assertTrue(held.finance.pending)
        assertEquals(original, held.finance.epoch)
        assertEquals(8L, held.revision)
        assertTrue(held.finance.entries.isEmpty())
        stop = false
        mixed = true
        assertTrue(runCatching { client().refresh() }.isFailure)
        mixed = false
        duplicate = true
        assertTrue(runCatching { client().refresh() }.isFailure)
        assertEquals(held, client().restore())
        assertFalse(acks.contains(restored))
        duplicate = false
        val image = client().refresh()
        assertEquals(0L, image.revision)
        assertEquals(entry, image.finance.entries.single().id)
        assertEquals(both.edits.map { it.id }.toSet(), image.edits.map { it.id }.toSet())
        assertEquals("recovered", image.edits.single { it.id == operation }.reason)
        assertEquals("epoch", image.edits.single { it.id != operation }.reason)
        assertTrue(image.edits.none { it.canReapply })
        assertEquals(image, client().background(image))
        assertEquals(1, pushes)
        assertEquals(setOf(operation), lookups.toSet())
        assertEquals(1, client().discardEdit(image.edits.first()).edits.size)
    }

    @Test fun missingImmediateReceiptAfterRestoreRequiresOwnerReview() = runBlocking {
        assertTrue(runCatching { client().postFinance(login(), paid, "First") }.isFailure)
        epoch = restored
        missing = true
        val pending = client().refresh().edits.single()
        assertEquals(operation, pending.id)
        assertEquals("inspect", pending.reason)
        val originalOwner = owner
        client().logout()
        owner = id()
        assertTrue(login().edits.isEmpty())
        assertTrue(runCatching { client().discardEdit(pending) }.isFailure)
        client().logout()
        owner = originalOwner
        assertEquals(pending, login().edits.single())
        assertTrue(client().discardEdit(pending).edits.isEmpty())
        assertEquals(1, pushes)
    }
}
