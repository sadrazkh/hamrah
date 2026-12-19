package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.storage.Entry
import hamrah.storage.GuestDb
import hamrah.storage.GuestStore
import hamrah.storage.Occurrence
import hamrah.storage.Posting
import hamrah.storage.Task
import hamrah.sync.CloudClient
import hamrah.sync.CloudError
import hamrah.sync.CloudStorage
import hamrah.sync.CloudTransport
import hamrah.sync.httpsOrigin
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
class CloudClientTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val db = Room.inMemoryDatabaseBuilder(context, GuestDb::class.java).build()
    private val store = GuestStore(db)
    private fun id() = UUID.randomUUID().toString()
    private val owner = id()
    private val space = id()
    private val session = id()
    private val device = id()
    private var epoch = id()
    private val task = id()
    private val slot = id()
    private val plan = id()
    private val calls = mutableListOf<String>()
    private var saved: String? = null
    private var offline = false
    private var committed = false
    private var loseReply = false
    private var approved = false
    private var snapshotRequired = false
    private var expire = false
    private var differentOwner = false
    private var mappings = JSONArray()
    private val receipts = mutableMapOf<String, String>()
    private val warningToken = id()
    private val storage = object : CloudStorage {
        override fun read(): String? = saved
        override fun write(data: String) { saved = data }
    }

    private fun client() = CloudClient(db, storage, CloudTransport { _, path, body, _ ->
        val route = path.removePrefix("/v1/").substringBefore('?')
        calls.add(route)
        if (offline) throw CloudError("network")
        val response = JSONObject()
        fun page() = response.put("workspaceId", space).put("epoch", epoch).put("schemaVersion", 1)
        fun status() = response.put("importId", plan).put("mappings", mappings)
            .put("nextPart", if (committed) "1" else "0")
            .put("state", if (committed) "completed" else if (approved) "approved" else "preview")
        when (route) {
            "auth/login", "auth/refresh" -> {
                if (route == "auth/refresh") assertFalse(JSONObject(saved!!).getJSONObject("session").has("refreshToken"))
                response.put("userId", if (differentOwner) id() else owner)
                    .put("channel", "android").put("sessionId", session).put("deviceId", device)
                    .put("workspaceIds", JSONArray().put(space))
                    .put("expiresAt", Instant.now().plusSeconds(1200).toString())
                    .put("accessExpiresAt", Instant.now().plusSeconds(if (expire) -1 else 600).toString())
                    .put("accessToken", id()).put("refreshToken", id())
            }
            "sync/snapshot" -> page().put("asOfRevision", "0").put("records", JSONArray()).put("finalCursor", "initial")
            "sync/changes" -> {
                if (snapshotRequired) {
                    snapshotRequired = false
                    throw CloudError("sync.snapshot_required")
                }
                val batches = JSONArray()
                if (committed && "cursor=initial" in path) {
                    val change = JSONObject().put("kind", "task").put("id", task).put("action", "upsert")
                        .put("value", JSONObject().put("title", "Cloud copy").put("state", "open"))
                    batches.put(JSONObject().put("revision", "1").put("changes", JSONArray().put(change)))
                }
                page().put("batches", batches).put("hasMore", false)
                    .put("nextCursor", if (committed) "new-cursor" else "initial")
            }
            "sync/ack" -> {
                assertEquals(JSONObject(saved!!).getJSONObject("replica").getString("cursor"), body!!.getString("cursor"))
                response
            }
            "capabilities" -> response.put("supportedSchemas", JSONArray().put(1))
                .put("guestImport", JSONObject().put("maxItems", 250).put("maxPartItems", 25))
            "guest/preview" -> {
                assertFalse(body.toString().contains("Local copy"))
                mappings = JSONArray()
                val items = body!!.getJSONArray("items")
                for (i in 0 until items.length()) {
                    val source = items.getJSONObject(i).getString("sourceId")
                    mappings.put(JSONObject().put("sourceId", source).put("targetId", source)
                        .put("targetVersion", "0").put("classification", "new"))
                }
                response.put("importId", plan).put("items", mappings)
                    .put("reviewDigest", "b".repeat(64)).put("revision", "0")
                    .put("expiresAt", Instant.now().plusSeconds(900).toString())
            }
            "guest/$plan" -> status()
            "guest/approve" -> {
                assertTrue(JSONObject(saved!!).getJSONObject("queues").toString().contains("approval"))
                approved = true
                status()
            }
            "guest/chunks" -> {
                assertTrue(approved)
                assertFalse(committed)
                val part = requireNotNull(body)
                val items = part.getJSONArray("items")
                for (i in 0 until items.length()) {
                    val command = items.getJSONObject(i).getJSONObject("command")
                    val source = command.getString("entityId")
                    if (command.getString("type") == "RecordExpense") {
                        if (!part.has("balanceReview")) {
                            val account = command.getJSONObject("payload").getString("accountId")
                            val warning = JSONObject().put("accountId", account).put("code", "balance.unknown")
                            throw CloudError("guest.balance_review", JSONObject().put("warning", warning)
                                .put("sourceId", source).put("reviewToken", warningToken))
                        }
                        assertEquals(warningToken, part.getString("balanceReview"))
                    }
                    receipts[command.getString("operationId")] = source
                }
                committed = true
                if (loseReply) throw CloudError("network")
                status()
            }
            "guest/cancel" -> status().put("state", "cancelled")
            "auth/logout" -> response
            else -> {
                check(route.startsWith("sync/receipts/"))
                val operation = route.substringAfterLast('/')
                response.put("status", "accepted").put("operationId", operation)
                    .put("entityId", receipts.getValue(operation)).put("epoch", epoch).put("revision", "1")
            }
        }
    })

    private suspend fun signIn() = client().login("https://example.invalid", "person@example.invalid", id())

    private suspend fun preview() {
        store.home()
        db.guest().addTask(Task(task, "Local copy", "Asia/Tehran"))
        db.guest().addOccurrence(Occurrence(slot, task, "1", "2027-01-02", "09:00", false))
        signIn()
        assertFalse(calls.any { it.startsWith("guest/") })
        assertEquals(task, client().preview().review.single().id)
        assertFalse(approved)
    }

    @After fun close() = db.close()

    @Test fun lostFinalResponseReconcilesAcrossRestart() = runBlocking {
        preview()
        loseReply = true
        val error = runCatching { client().approve(mapOf(task to "create"), "transfer") }.exceptionOrNull()
        assertEquals("network", (error as CloudError).code)
        assertTrue(client().restore().pending)
        val recovered = client().resume()
        assertTrue(recovered.completed)
        assertFalse(recovered.hasQueue)
        assertEquals("Cloud copy", recovered.tasks.single().title)
        assertEquals("Local copy", store.home().tasks.single().title)
        assertEquals(1, calls.count { it == "guest/chunks" })
        assertTrue(calls.any { it.startsWith("sync/receipts/") })
    }

    @Test fun staleLocalSourceNeverApprovesAndCanCancel() = runBlocking {
        preview()
        store.markTask(slot, true)
        val error = runCatching { client().approve(mapOf(task to "create"), "merge") }.exceptionOrNull()
        assertEquals("guest.review_required", (error as CloudError).code)
        assertFalse(approved)
        assertFalse(client().cancel().hasQueue)
        assertTrue(store.home().tasks.single().done)
    }

    @Test fun balanceWarningRequiresExplicitConfirmationAfterRestart() = runBlocking {
        store.home()
        val expense = id()
        val date = "2026-01-02T09:00:00+03:30"
        db.guest().addEntry(Entry(expense, "", "2026-01-02", date, "Asia/Tehran", "food", "cash", createdAt = date))
        db.guest().addPosting(Posting(expense, "DEBIT", "food", 12000))
        db.guest().addPosting(Posting(expense, "CREDIT", "cash", 12000))
        signIn()
        val rows = client().preview(includeTasks = false).review
        assertEquals("", rows.single { it.id == expense }.label)
        val pending = client().approve(rows.associate { it.id to "create" }, "transfer")
        assertEquals(expense, pending.warning?.sourceId)
        assertEquals(pending.warning, client().restore().warning)
        assertEquals(pending.warning, client().resume().warning)
        assertFalse(committed)
        assertEquals(1, calls.count { it == "guest/chunks" })
        assertTrue(client().confirmWarning().completed)
        assertEquals(2, calls.count { it == "guest/chunks" })
        assertEquals(3, calls.count { it.startsWith("sync/receipts/") })
    }

    @Test fun replacedEpochAndDifferentIdentityDoNotResume() = runBlocking {
        preview()
        epoch = id()
        snapshotRequired = true
        client().refresh()
        val error = runCatching { client().approve(mapOf(task to "create"), "transfer") }.exceptionOrNull()
        assertEquals("guest.review_required", (error as CloudError).code)
        assertFalse(approved)
        client().logout()
        differentOwner = true
        assertFalse(signIn().hasQueue)
        client().logout()
        differentOwner = false
        assertTrue(signIn().hasQueue)
        assertEquals(1, calls.count { it == "guest/preview" })
    }

    @Test fun refreshRotationAndOfflineLogoutKeepGuest() = runBlocking {
        expire = true
        preview()
        assertTrue("auth/refresh" in calls)
        offline = true
        val error = runCatching { client().logout() }.exceptionOrNull()
        assertEquals("logout.offline", (error as CloudError).code)
        assertNull(client().restore().ownerId)
        assertFalse(JSONObject(saved!!).has("session"))
        assertTrue(JSONObject(saved!!).has("queues"))
        assertEquals("Local copy", store.home().tasks.single().title)
    }

    @Test fun onlyHttpsOriginsAccepted() {
        assertEquals("https://example.invalid", httpsOrigin("https://EXAMPLE.INVALID:443/"))
        listOf("http://example.invalid", "https://x@example.invalid", "https://example.invalid/v1",
            "https://example.invalid?x", "https://example.invalid#x").forEach { origin ->
            assertThrows(CloudError::class.java) { httpsOrigin(origin) }
        }
    }
}
