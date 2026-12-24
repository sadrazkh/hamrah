package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.composition.AccountModel
import hamrah.storage.Entry
import hamrah.storage.GuestDb
import hamrah.storage.GuestStore
import hamrah.storage.Occurrence
import hamrah.storage.Posting
import hamrah.storage.Task
import hamrah.sync.CloudClient
import hamrah.sync.authorizeHints
import hamrah.sync.CloudError
import hamrah.sync.CloudStorage
import hamrah.sync.CloudTransport
import hamrah.sync.UrlTransport
import hamrah.sync.httpsOrigin
import hamrah.sync.str
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONException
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
    private val authBodies = mutableListOf<JSONObject>()
    private var saved: String? = null
    private var liveEnabled = false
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
    private var withOccurrence = false
    private var cloudVersion = 1
    private var cloudState = "open"
    private var conflict = false
    private var reply: JSONObject? = null
    private fun occurrence() = JSONObject().put("kind", "occurrence").put("id", slot)
        .put("version", cloudVersion.toString()).put("action", "upsert")
        .put("value", JSONObject().put("taskId", task).put("plannedDate", "2027-01-02").put("state", cloudState))
    private var writesLeft = Int.MAX_VALUE
    private val storage = object : CloudStorage {
        override fun read(): String? = saved
        override fun write(data: String) {
            if (writesLeft-- <= 0) throw IOException("full")
            saved = data
        }
    }

    // Mirrors the server: one use per grant, except one repeated attempt until its successor is used.
    private var liveGrant: String? = null
    private var liveBearer: String? = null
    private var lastRotation: Pair<String, String>? = null
    private var revoked = false
    private var beforeRefresh: Throwable? = null
    private var afterRefresh: Throwable? = null
    private val attempts = mutableListOf<String>()

    private fun rotation(origin: String, grant: String, attempt: String): JSONObject {
        val held = JSONObject(saved!!).getJSONObject("session")
        assertEquals("Keep the grant until its outcome is known", grant, held.str("refreshToken"))
        assertEquals("Store the attempt before sending it", attempt, held.str("rotationId"))
        attempts += attempt
        beforeRefresh?.let { throw it }
        if (offline) throw CloudError("network")
        if (revoked || grant != liveGrant && lastRotation != grant to attempt) {
            revoked = true
            throw CloudError("access.denied")
        }
        lastRotation = grant to attempt
        val issued = wire.request(origin, "/v1/auth/refresh", JSONObject().put("refreshToken", grant), null)
        afterRefresh?.let { throw it }
        return issued
    }

    private fun client() = CloudClient(db, storage, object : CloudTransport {
        override fun request(origin: String, path: String, body: JSONObject?, bearer: String?): JSONObject {
            if (bearer != null && !offline) {
                if (bearer != liveBearer || revoked) {
                    calls.add("denied")
                    throw CloudError("access.denied")
                }
                lastRotation = null
            }
            return wire.request(origin, path, body, bearer)
        }
        override fun refresh(origin: String, grant: String, attempt: String) = rotation(origin, grant, attempt)
    })

    private val wire = CloudTransport { _, path, body, _ ->
        val route = path.removePrefix("/v1/").substringBefore('?')
        calls.add(route)
        if (route == "auth/register" || route == "auth/login") authBodies += requireNotNull(body)
        if (offline) throw CloudError("network")
        val response = JSONObject()
        fun page() = response.put("workspaceId", space).put("epoch", epoch).put("schemaVersion", 1)
        fun status() = response.put("importId", plan).put("mappings", mappings)
            .put("nextPart", if (committed) "1" else "0")
            .put("state", if (committed) "completed" else if (approved) "approved" else "preview")
        when (route) {
            "auth/register" -> response
            "auth/login", "auth/refresh" -> {
                response.put("userId", if (differentOwner) id() else owner)
                    .put("channel", "android").put("sessionId", session).put("deviceId", device)
                    .put("workspaceIds", JSONArray().put(space))
                    .put("expiresAt", Instant.now().plusSeconds(1200).toString())
                    .put("accessExpiresAt", Instant.now().plusSeconds(if (expire) -1 else 600).toString())
                    .put("accessToken", id()).put("refreshToken", id())
                    .also { liveGrant = it.str("refreshToken"); liveBearer = it.str("accessToken") }
            }
            "sync/snapshot" -> {
                val records = JSONArray()
                if (withOccurrence) {
                    records.put(JSONObject().put("kind", "task").put("id", task).put("action", "upsert")
                        .put("value", JSONObject().put("title", "Cloud copy").put("state", cloudState)))
                    records.put(occurrence())
                }
                page().put("asOfRevision", (cloudVersion - 1).toString()).put("records", records)
                    .put("finalCursor", "cursor-$cloudVersion")
            }
            "sync/push" -> {
                val input = requireNotNull(body)
                assertEquals(space, input.getString("workspaceId"))
                assertEquals(epoch, input.getString("epoch"))
                assertEquals(1, input.getInt("schemaVersion"))
                val cmd = input.getJSONArray("commands").getJSONObject(0)
                assertEquals("SetOccurrenceState", cmd.getString("type"))
                assertEquals(slot, cmd.getString("entityId"))
                assertEquals(cloudVersion.toString(), cmd.getString("baseVersion"))
                val op = cmd.getString("operationId")
                assertTrue(JSONObject(saved!!).getJSONObject("taskIntents").toString().contains(op))
                val payload = cmd.getJSONObject("payload")
                Instant.parse(payload.getString("changedAt"))
                cloudVersion++
                val outcome = JSONObject().put("operationId", op)
                if (conflict) outcome.put("status", "conflict")
                else {
                    cloudState = payload.getString("state")
                    outcome.put("status", "accepted").put("epoch", epoch).put("entityId", slot)
                        .put("entityVersion", cloudVersion.toString()).put("revision", (cloudVersion - 1).toString())
                }
                reply = outcome
                if (loseReply) throw CloudError("network")
                response.put("results", JSONArray().put(outcome))
            }
            "sync/changes" -> {
                if (snapshotRequired) {
                    snapshotRequired = false
                    throw CloudError("sync.snapshot_required")
                }
                val batches = JSONArray()
                if (withOccurrence && !path.endsWith("cursor=cursor-$cloudVersion")) {
                    batches.put(JSONObject().put("revision", (cloudVersion - 1).toString())
                        .put("changes", JSONArray().put(occurrence())))
                }
                if (committed && "cursor=cursor-1" in path) {
                    val change = JSONObject().put("kind", "task").put("id", task).put("action", "upsert")
                        .put("value", JSONObject().put("title", "Cloud copy").put("state", "open"))
                    batches.put(JSONObject().put("revision", "1").put("changes", JSONArray().put(change)))
                }
                page().put("batches", batches).put("hasMore", false)
                    .put("nextCursor", if (committed) "new-cursor" else "cursor-$cloudVersion")
            }
            "sync/ack" -> {
                assertEquals(JSONObject(saved!!).getJSONObject("replica").getString("cursor"), body!!.getString("cursor"))
                response
            }
            "capabilities" -> response.put("liveEnabled", liveEnabled).put("supportedSchemas", JSONArray().put(1))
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
                if (withOccurrence) {
                    val receipt = reply ?: throw CloudError("receipt.missing")
                    assertEquals(operation, receipt.getString("operationId"))
                    return@CloudTransport receipt
                }
                response.put("status", "accepted").put("operationId", operation)
                    .put("entityId", receipts.getValue(operation)).put("epoch", epoch).put("revision", "1")
            }
        }
    }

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

    @Test fun usernameSignupUsesNoEmailCodeAndPersistsOnlyTheHandle() = runBlocking {
        val password = id()
        val state = client().login("https://example.invalid", " Test_User9 ", password, create = true)
        assertEquals(listOf("auth/register", "auth/login"), calls.take(2))
        assertEquals(2, authBodies.size)
        authBodies.forEach {
            assertEquals("Test_User9", it.getString("username"))
            assertEquals(password, it.getString("password"))
            assertFalse(it.has("email") || it.has("code"))
        }
        assertEquals(2, authBodies.first().length())
        assertEquals("android", authBodies.last().getString("channel"))
        assertEquals(owner, state.ownerId)
        assertEquals("Test_User9", client().restore().handle)
        assertFalse(requireNotNull(saved).contains(password))
        assertFalse(calls.any { it.startsWith("guest/") || it == "auth/email" })
    }

    @Test fun invalidRegistrationMakesNoCallsAndLegacyEmailStillSignsIn() = runBlocking {
        for (invalid in listOf("ab", "bad-name", "a".repeat(33), "person@example.invalid")) {
            val failure = runCatching {
                client().login("https://example.invalid", invalid, id(), create = true)
            }.exceptionOrNull()
            assertEquals("input.invalid", (failure as CloudError).code)
        }
        assertTrue(calls.isEmpty())
        signIn()
        assertFalse(authBodies.single().has("username"))
        assertEquals("person@example.invalid", authBodies.single().getString("email"))
    }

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

    @Test fun aReplacedOrErasedGuestLeavesNoCopyInAnUnfinishedTransfer() = runBlocking {
        client().dropTransfers()
        assertNull("Nothing to remove, nothing to write", saved)
        preview()
        // A note prepared for transfer keeps its whole text beside the session.
        saved = JSONObject(saved!!).apply {
            getJSONObject("session").put("privateView", JSONObject().put(epoch, JSONObject().put("rows", JSONArray())
                .put("until", 0).put("review", JSONObject().put("snapshot", JSONObject().put("body", "Private text")))))
        }.toString()
        assertTrue("Local copy" in saved!! && "Private text" in saved!!)
        client().dropTransfers()
        assertFalse("Local copy" in saved!! || "Private text" in saved!!)
        calls.clear()
        val state = client().restore()
        assertFalse(state.hasQueue)
        assertEquals(owner, state.ownerId)
        assertTrue(calls.isEmpty())
        // Only identifiers remain, so a later transfer meets the same cloud accounts.
        assertTrue(JSONObject(saved!!).has("aliases"))
        assertEquals(task, client().preview().review.single().id)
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

    @Test fun stoppingJobBeforeOrDuringPullKeepsTaskWaiting() = runBlocking {
        withOccurrence = true
        val queued = client().setTaskDone(signIn().tasks.single(), true, defer = true)
        calls.clear()
        assertEquals(queued, client().background(queued) { false })
        assertTrue(calls.isEmpty())
        val held = client().background(queued) { "sync/changes" !in calls }
        assertTrue("sync/changes" in calls)
        assertFalse("sync/push" in calls)
        assertFalse(held.taskPending)
        assertEquals(queued.edits, client().restore().edits)
        assertTrue(client().background(held).tasks.single().done)
        assertEquals(1, calls.count { it == "sync/push" })
    }

    @Test fun offlineEditPersistsWithoutNetworkAndReconcilesLostResponseOnce() = runBlocking {
        withOccurrence = true
        val initial = signIn()
        calls.clear()
        offline = true
        val queued = client().setTaskDone(initial.tasks.single(), true, defer = true)
        val edit = queued.edits.single()
        assertTrue(calls.isEmpty())
        assertFalse(queued.tasks.single().done)
        assertEquals(true, edit.requestedDone)
        assertEquals(queued, client().restore())
        val duplicate = runCatching { client().setTaskDone(initial.tasks.single(), true, defer = true) }.exceptionOrNull()
        assertEquals("edit.busy", (duplicate as CloudError).code)
        offline = false
        loseReply = true
        val lost = runCatching { client().background(queued) }.exceptionOrNull()
        assertEquals("task.pending", (lost as CloudError).code)
        assertEquals(edit.id, reply?.getString("operationId"))
        val committed = client().background(queued)
        assertTrue(committed.edits.isEmpty())
        assertTrue(committed.tasks.single().done)
        assertFalse(committed.taskPending)
        assertEquals(1, calls.count { it == "sync/push" })
    }

    @Test fun staleDeferredChangeRequiresNewReviewAndFreshOperation() = runBlocking {
        withOccurrence = true
        val before = signIn()
        val queued = client().setTaskDone(before.tasks.single(), true, defer = true)
        cloudVersion++
        val conflict = client().foreground(queued).edits.single()
        assertEquals("stale", conflict.reason)
        assertEquals("2", conflict.current?.version)
        assertTrue(conflict.canReapply)
        assertFalse("sync/push" in calls)
        // Another device edited the task while this decision was visible.
        cloudVersion++
        val stale = runCatching { client().reapplyEdit(conflict) }.exceptionOrNull()
        assertEquals("task.conflict", (stale as CloudError).code)
        assertFalse("sync/push" in calls)
        val current = client().restore().edits.single()
        assertEquals("3", current.current?.version)
        val result = client().reapplyEdit(current)
        assertNotEquals(current.id, reply?.getString("operationId"))
        assertTrue(result.edits.isEmpty())
        assertTrue(result.tasks.single().done)
        assertEquals(1, calls.count { it == "sync/push" })
    }

    @Test fun restoredServerOrDifferentOwnerNeverReceivesOldEdits() = runBlocking {
        withOccurrence = true
        val before = signIn()
        val original = client().setTaskDone(before.tasks.single(), true, defer = true)
        client().logout()
        differentOwner = true
        assertTrue(signIn().edits.isEmpty())
        client().background(original)
        client().logout()
        differentOwner = false
        epoch = id()
        val restored = signIn()
        val old = client().foreground(restored).edits.single()
        assertEquals("epoch", old.reason)
        assertFalse(old.canReapply)
        assertTrue(client().discardEdit(old).edits.isEmpty())
        assertFalse("sync/push" in calls)
    }

    @Test fun doneAndReopenUseDisplayedVersionAndNeverAlterGuest() = runBlocking {
        withOccurrence = true
        preview()
        val initial = client().restore().tasks.single()
        assertTrue(initial.editable)
        val locked = runCatching { client().setTaskDone(initial, true) }.exceptionOrNull()
        assertEquals("guest.review_required", (locked as CloudError).code)
        assertFalse("sync/push" in calls)
        client().cancel()
        val done = client().setTaskDone(initial, true).tasks.single()
        assertTrue(done.done)
        assertEquals("2", done.version)
        assertFalse(store.home().tasks.single().done)
        val stale = runCatching { client().setTaskDone(initial, true) }.exceptionOrNull()
        assertEquals("task.conflict", (stale as CloudError).code)
        assertFalse(client().setTaskDone(done, false).tasks.single().done)
        assertEquals(2, calls.count { it == "sync/push" })
    }

    @Test fun lostTaskReplyRecoversByReceiptAndPullOnly() = runBlocking {
        withOccurrence = true
        val initial = signIn().tasks.single()
        loseReply = true
        val error = runCatching { client().setTaskDone(initial, true) }.exceptionOrNull()
        assertEquals("task.pending", (error as CloudError).code)
        val pending = client().restore()
        assertTrue(pending.taskPending)
        assertFalse(pending.tasks.single().done)
        val blocked = runCatching { client().setTaskDone(initial, true) }.exceptionOrNull()
        assertEquals("task.pending", (blocked as CloudError).code)
        val recovered = client().refresh()
        assertFalse(recovered.taskPending)
        assertTrue(recovered.tasks.single().done)
        assertEquals(1, calls.count { it == "sync/push" })
        assertEquals(1, calls.count { it.startsWith("sync/receipts/") })
    }

    @Test fun rejectedStaleOccurrencePullsNewVersionWithoutRetry() = runBlocking {
        withOccurrence = true
        conflict = true
        val initial = signIn().tasks.single()
        val error = runCatching { client().setTaskDone(initial, true) }.exceptionOrNull()
        assertEquals("task.conflict", (error as CloudError).code)
        val current = client().restore()
        assertFalse(current.taskPending)
        assertFalse(current.tasks.single().done)
        assertEquals("2", current.tasks.single().version)
        assertTrue(current.edits.single().canReapply)
        assertEquals(1, calls.count { it == "sync/push" })
    }

    @Test fun restoredOccurrenceWithAnOldReceiptIsReviewedWithoutReplay() = runBlocking {
        withOccurrence = true
        val initial = signIn().tasks.single()
        loseReply = true
        assertTrue(runCatching { client().setTaskDone(initial, true) }.isFailure)
        epoch = id()
        snapshotRequired = true
        val matched = client().refresh().edits.single()
        assertEquals("recovered", matched.reason)
        assertFalse(matched.canReapply)
        epoch = id()
        snapshotRequired = true
        val review = client().refresh().edits.single()
        assertEquals("inspect", review.reason)
        assertEquals(matched.id, review.id)
        assertTrue(runCatching { client().discardEdit(matched) }.isFailure)
        assertTrue(client().discardEdit(review).edits.isEmpty())
        assertEquals(1, calls.count { it == "sync/push" })
    }

    @Test fun missingReceiptAfterOfflinePushNeverCreatesAnAutomaticRetry() = runBlocking {
        withOccurrence = true
        val initial = signIn().tasks.single()
        offline = true
        val uncertain = runCatching { client().setTaskDone(initial, true) }.exceptionOrNull()
        assertEquals("task.pending", (uncertain as CloudError).code)
        offline = false
        val missing = runCatching { client().refresh() }.exceptionOrNull()
        assertEquals("task.rejected", (missing as CloudError).code)
        assertFalse(client().restore().taskPending)
        val proposal = client().restore().edits.single()
        assertFalse(proposal.canReapply)
        assertEquals("inspect", proposal.reason)
        assertFalse(client().refresh().tasks.single().done)
        assertEquals(1, calls.count { it == "sync/push" })
    }

    @Test fun hintCapabilityAndSameAccountSessionFence() = runBlocking {
        val first = signIn()
        calls.clear()
        assertNull(client().authorizeHints(first))
        assertEquals(listOf("capabilities"), calls)
        liveEnabled = true
        val access = requireNotNull(client().authorizeHints(first))
        val bearer = JSONObject(requireNotNull(saved)).getJSONObject("session").getString("accessToken")
        assertEquals("Bearer $bearer", access.request().header("Authorization"))
        calls.clear()
        val replaced = JSONObject(requireNotNull(saved))
        replaced.getJSONObject("session").put("sessionId", id())
        saved = replaced.toString()
        assertNull(client().authorizeHints(first))
        client().foreground(first, hintSession = first.closureSessionId)
        assertTrue(calls.isEmpty())
        client().foreground(client().restore())
        assertEquals(listOf("sync/changes", "sync/ack"), calls)
    }

    @Test fun foregroundPullFollowsIdentityAndNeverUploadsOrResumesGuestPlans() = runBlocking {
        val beforeLogin = client().restore()
        client().foreground(beforeLogin)
        assertTrue(calls.isEmpty())
        val first = signIn()
        calls.clear()
        client().foreground(first)
        assertEquals(listOf("sync/changes", "sync/ack"), calls)
        client().logout()
        differentOwner = true
        signIn()
        calls.clear()
        client().foreground(first)
        assertTrue(calls.isEmpty())
        client().logout()
        differentOwner = false
        preview()
        val reviewing = client().restore()
        calls.clear()
        assertTrue(client().foreground(reviewing).hasQueue)
        assertTrue(calls.isEmpty())
    }

    private fun savedSession() = JSONObject(requireNotNull(saved)).optJSONObject("session")

    private fun expireAccess() {
        val root = JSONObject(requireNotNull(saved))
        root.getJSONObject("session").put("accessExpiresAt", Instant.now().minusSeconds(1).toString())
        saved = root.toString()
    }

    private suspend fun codeOf(action: suspend () -> Unit): String? =
        (runCatching { action() }.exceptionOrNull() as? CloudError)?.code

    @Test fun offlineRefreshKeepsSessionCacheAndQueuedEditUntilTheNextOnlineCall() = runBlocking {
        withOccurrence = true
        val queued = client().setTaskDone(signIn().tasks.single(), true, defer = true)
        expireAccess()
        offline = true
        repeat(3) { assertEquals("network", codeOf { client().background(queued) }) }
        assertEquals(queued, client().restore())
        assertEquals(1, attempts.distinct().size)
        offline = false
        val synced = client().background(queued)
        assertTrue(synced.tasks.single().done)
        assertTrue(synced.edits.isEmpty())
        assertEquals(1, attempts.distinct().size)
        assertNull(savedSession()?.str("rotationId"))
        assertEquals(1, calls.count { it == "sync/push" })
        assertEquals(1, calls.count { it == "auth/login" })
    }

    @Test fun temporaryRefreshFailuresKeepTheGrantAndReportTheirOwnCode() = runBlocking {
        val before = signIn()
        val grant = savedSession()?.str("refreshToken")
        expireAccess()
        for (code in listOf("server", "service.unavailable", "closure.quarantine", "access.rate_limited", "origin")) {
            beforeRefresh = CloudError(code)
            assertEquals(code, codeOf { client().refresh() })
            assertEquals(before, client().restore())
        }
        beforeRefresh = JSONException("not a session")
        assertEquals("server", codeOf { client().refresh() })
        assertEquals(grant, savedSession()?.str("refreshToken"))
        beforeRefresh = null
        assertEquals(before.ownerId, client().refresh().ownerId)
        assertEquals(1, attempts.distinct().size)
    }

    @Test fun definiteRefreshRejectionErasesTheGrantAndKeepsSealedEdits() = runBlocking {
        withOccurrence = true
        for (reason in listOf("revoked", "forbidden", "identity")) {
            val signed = signIn()
            if (signed.edits.isEmpty()) client().setTaskDone(signed.tasks.single(), true, defer = true)
            val grant = requireNotNull(savedSession()?.str("refreshToken"))
            expireAccess()
            when (reason) {
                "revoked" -> revoked = true
                "forbidden" -> beforeRefresh = CloudError("access.forbidden")
                else -> differentOwner = true
            }
            val code = codeOf { client().refresh() }
            assertEquals(if (reason == "forbidden") "access.forbidden" else "access.denied", code)
            assertNull(client().restore().ownerId)
            assertNull(savedSession())
            assertFalse(saved!!.contains(grant))
            assertFalse(saved!!.contains(attempts.last()))
            revoked = false
            beforeRefresh = null
            differentOwner = false
        }
        assertEquals(1, signIn().edits.size)
    }

    @Test fun lostRefreshReplyIsRepeatedWithTheSameAttemptAcrossRestart() = runBlocking {
        val first = signIn()
        expireAccess()
        // A dropped reply, then a process that dies before it can store the new pair.
        for (loss in listOf(CloudError("network"), CloudError("server"), Error("killed"))) {
            afterRefresh = loss
            assertTrue(runCatching { client().refresh() }.isFailure)
            assertEquals(first.ownerId, client().restore().ownerId)
        }
        assertEquals(3, attempts.size)
        afterRefresh = null
        assertEquals(first.ownerId, client().refresh().ownerId)
        assertEquals(1, attempts.distinct().size)
        // A finished rotation never shares its attempt with the next one.
        expireAccess()
        client().refresh()
        assertEquals(2, attempts.distinct().size)
        assertFalse(revoked)
    }

    @Test fun lostReplyFailsClosedOnceTheServerStopsAcceptingTheAttempt() = runBlocking {
        signIn()
        expireAccess()
        afterRefresh = CloudError("network")
        assertEquals("network", codeOf { client().refresh() })
        afterRefresh = null
        lastRotation = null
        assertEquals("access.denied", codeOf { client().refresh() })
        assertTrue(revoked)
        assertNull(savedSession())
    }

    @Test fun failureToStoreTheNewPairRecoversWithTheSameAttempt() = runBlocking {
        val before = signIn()
        expireAccess()
        writesLeft = 1
        assertEquals("storage", codeOf { client().refresh() })
        writesLeft = Int.MAX_VALUE
        assertEquals(before.ownerId, client().refresh().ownerId)
        assertEquals(2, attempts.size)
        assertEquals(1, attempts.distinct().size)
    }

    @Test fun nothingIsSentWhenTheAttemptCannotBeStored() = runBlocking {
        signIn()
        expireAccess()
        writesLeft = 0
        assertEquals("storage", codeOf { client().refresh() })
        assertTrue(attempts.isEmpty())
        writesLeft = Int.MAX_VALUE
        assertNotNull(client().refresh().ownerId)
    }

    @Test fun simultaneousForegroundAndBackgroundCallersRotateOnce() = runBlocking {
        val before = signIn()
        expireAccess()
        val states = listOf(async { client().refresh() }, async { client().background(before) },
            async { client().foreground(before) }).awaitAll()
        assertTrue(states.all { it.ownerId == before.ownerId })
        assertEquals(1, attempts.size)
        assertFalse("denied" in calls)
    }

    @Test fun accountScreenShowsSavedDataWhileRefreshRetriesAndSignInOnlyAfterRejection() = runBlocking {
        withOccurrence = true
        val signed = signIn()
        val model = AccountModel(ApplicationProvider.getApplicationContext(), db, this, client())
        suspend fun settle() { while (model.busy) delay(5) }
        model.open()
        settle()
        expireAccess()
        offline = true
        assertFalse(model.poll())
        assertEquals(signed, model.state)
        assertTrue(model.deferWrites)
        assertEquals(R.string.cloud_sync_retry, model.syncStatus)
        assertEquals(0, model.problem)
        // An edit made now waits in the queue instead of becoming an uncertain command.
        model.changeTask(signed.tasks.single())
        settle()
        assertEquals(1, model.state?.edits?.size)
        model.refreshCloud()
        settle()
        assertEquals(R.string.cloud_network, model.problem)
        assertEquals(owner, model.state?.ownerId)
        offline = false
        beforeRefresh = CloudError("service.unavailable")
        model.refreshCloud()
        settle()
        assertEquals(R.string.cloud_unavailable, model.problem)
        assertEquals(owner, model.state?.ownerId)
        beforeRefresh = null
        assertTrue(model.poll())
        assertFalse(model.deferWrites)
        assertEquals(0, model.syncStatus)
        assertTrue(model.state!!.tasks.single().done)
        expireAccess()
        revoked = true
        assertFalse(model.poll())
        assertNull(model.state?.ownerId)
        assertEquals(R.string.cloud_denied, model.problem)
    }

    @Test fun missingGrantFromAnEarlierVersionRequiresSignIn() = runBlocking {
        signIn()
        val root = JSONObject(requireNotNull(saved))
        root.getJSONObject("session").remove("refreshToken")
        saved = root.toString()
        assertNull(client().restore().ownerId)
        assertNull(savedSession())
    }

    @Test fun transportSendsTheAttemptOnlyWithRefreshAndMapsNetworkFailures() {
        class Fake(url: URL, val status: Int, val reply: String, val failure: IOException?) : HttpURLConnection(url) {
            val sent = ByteArrayOutputStream()
            val headers = mutableMapOf<String, String>()
            override fun setRequestProperty(key: String, value: String) { headers[key] = value }
            override fun connect() = Unit
            override fun disconnect() = Unit
            override fun usingProxy() = false
            override fun getOutputStream() = sent
            override fun getResponseCode() = failure?.let { throw it } ?: status
            override fun getInputStream() = reply.byteInputStream()
            override fun getErrorStream() = reply.byteInputStream()
        }
        lateinit var last: Fake
        fun wire(status: Int = 200, reply: String = "{}", failure: IOException? = null) =
            UrlTransport { Fake(it, status, reply, failure).also { made -> last = made } }
        val attempt = id()
        wire().refresh("https://example.invalid", "grant", attempt)
        assertEquals("/v1/auth/refresh", last.url.path)
        assertEquals(attempt, last.headers["X-Rotation-Id"])
        assertNull(last.headers["Authorization"])
        assertEquals("""{"refreshToken":"grant"}""", last.sent.toString())
        wire().request("https://example.invalid", "/v1/capabilities", null, "bearer")
        assertFalse("X-Rotation-Id" in last.headers)
        fun code(transport: UrlTransport) = (assertThrows(CloudError::class.java) {
            transport.refresh("https://example.invalid", "grant", attempt)
        }).code
        for (failure in listOf(UnknownHostException(), ConnectException(), SocketTimeoutException()))
            assertEquals("network", code(wire(failure = failure)))
        assertEquals("server", code(wire(502, "<html>")))
        assertEquals("access.rate_limited", code(wire(429)))
        assertEquals("access.denied", code(wire(401)))
    }
}
