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
class CloudScheduleTest {
    private val db = Room.inMemoryDatabaseBuilder(
        ApplicationProvider.getApplicationContext<Context>(), GuestDb::class.java
    ).build()
    private fun id() = UUID.randomUUID().toString()
    private val owner = id()
    private val workspace = id()
    private val epoch = id()
    private val task = id()
    private val slot = id()
    private val calendar = id()
    private val other = id()
    private var revision = 11
    private var saved: String? = null
    private var loseReply = false
    private var rejection: String? = null
    private var changes = JSONArray()
    private var receipt = JSONObject()
    private var pushes = 0

    @After fun close() { db.close() }

    private fun row(kind: String, key: String, version: Int, value: JSONObject?) =
        JSONObject().put("kind", kind).put("id", key).put("version", version.toString())
            .put("action", if (value == null) "delete" else "upsert").put("value", value)

    private fun title(version: Int) = row("task", task, version,
        JSONObject().put("title", "Cloud plan").put("state", "open").put("ruleId", other))

    private fun occurrence(version: Int, day: String, time: String?) = row("occurrence", slot, version,
        JSONObject().put("taskId", task).put("plannedDate", day).put("plannedTime", time)
            .put("state", "open").put("timeZone", "Asia/Tehran"))

    private val storage = object : CloudStorage {
        override fun read(): String? = saved
        override fun write(data: String) { saved = data }
    }

    private fun client() = CloudClient(db, storage, CloudTransport { _, path, body, _ ->
        val data = JSONObject().put("workspaceId", workspace).put("epoch", epoch).put("schemaVersion", 1)
        when (path.substringBefore('?')) {
            "/v1/auth/login" -> JSONObject().put("userId", owner).put("channel", "android")
                .put("workspaceIds", JSONArray().put(workspace)).put("deviceId", id()).put("sessionId", id())
                .put("expiresAt", Instant.now().plusSeconds(1200).toString())
                .put("accessExpiresAt", Instant.now().plusSeconds(600).toString())
                .put("accessToken", id()).put("refreshToken", id())
            "/v1/capabilities" -> JSONObject().put("supportedCommands", JSONArray().put("ExtendRecurrence"))
            "/v1/sync/snapshot" -> data.put("asOfRevision", "11").put("finalCursor", "11")
                .put("records", JSONArray().put(title(4)).put(occurrence(6, "2028-03-01", "09:00"))
                    .put(row("recurrence", other, 3, JSONObject().put("endsOn", "2028-03-08")))
                    .put(row("calendar_state", calendar, 8, JSONObject().put("scheduleVersion", "8"))))
            "/v1/sync/changes" -> {
                val batches = JSONArray()
                if (!path.endsWith("cursor=$revision")) {
                    batches.put(JSONObject().put("revision", revision.toString()).put("changes", changes))
                }
                data.put("batches", batches).put("nextCursor", revision.toString()).put("hasMore", false)
            }
            "/v1/sync/ack" -> JSONObject()
            "/v1/sync/push" -> {
                pushes++
                val command = requireNotNull(body).getJSONArray("commands").getJSONObject(0)
                val payload = command.getJSONObject("payload")
                val key = command.getString("entityId")
                val version = command.getString("baseVersion")
                receipt = JSONObject().put("operationId", command.getString("operationId"))
                if (rejection != null) {
                    receipt.put("status", "rejected").put("code", rejection)
                } else {
                    changes = JSONArray()
                    when (command.getString("type")) {
                        "ExtendRecurrence" -> {
                            assertEquals(other, key)
                            assertEquals("3", version)
                            assertEquals("2028-03-15", payload.getString("endsOn"))
                            assertEquals(1, payload.length())
                            changes.put(row("recurrence", other, 4, JSONObject().put("endsOn", "2028-03-15")))
                        }
                        "MoveOccurrence" -> {
                            assertEquals(slot, key)
                            assertEquals("6", version)
                            assertEquals("Asia/Tehran", payload.getString("timeZone"))
                            assertEquals("2028-03-02", payload.getString("plannedDate"))
                            assertFalse(payload.has("plannedTime"))
                            changes.put(occurrence(7, "2028-03-02", null))
                        }
                        "TrashTask" -> {
                            assertEquals(task, key)
                            assertEquals("4", version)
                            assertEquals("8", payload.getString("calendarVersion"))
                            changes.put(row("task", task, 5, null)).put(row("occurrence", slot, 7, null))
                        }
                        "RestoreTask" -> {
                            assertEquals(task, key)
                            assertEquals("5", version)
                            assertEquals(0, payload.length())
                            changes.put(title(6)).put(occurrence(8, "2028-03-01", "09:00"))
                        }
                        else -> error("Unexpected task command")
                    }
                    revision++
                    receipt.put("status", "accepted").put("epoch", epoch).put("entityId", key)
                        .put("entityVersion", (version.toInt() + 1).toString()).put("revision", revision.toString())
                }
                if (loseReply) throw CloudError("network")
                JSONObject().put("results", JSONArray().put(receipt))
            }
            "/v1/sync/trash" -> {
                val more = path.endsWith("&after=$other")
                val item = JSONObject().put("taskId", if (more) task else other).put("version", "5")
                    .put("deletedAt", Instant.now().minusSeconds(10).toString())
                    .put("expiresAt", Instant.now().plusSeconds(1000).toString())
                    .put("title", "Deleted example")
                JSONObject().put("items", JSONArray().put(item)).put("nextAfter", if (more) null else other)
            }
            else -> {
                assertTrue(path.startsWith("/v1/sync/receipts/" + receipt.getString("operationId") + "?"))
                receipt
            }
        }
    })

    private suspend fun signIn() = client().login("https://example.invalid", "synthetic@example.invalid", "synthetic")
        .tasks.single()

    @Test fun extensionUsesRuleVersionAndRecoversLostReplyExactlyOnce() = runBlocking {
        val original = signIn()
        assertEquals("2028-03-08", original.series?.endsOn)
        for (invalid in listOf("2028-03-08", "2028-03-07", "2028-02-31", "2201-01-01")) {
            val error = runCatching { client().extendSeries(original, invalid) }.exceptionOrNull()
            assertEquals("task.schedule", (error as CloudError).code)
        }
        assertEquals(0, pushes)
        loseReply = true
        val failed = runCatching { client().extendSeries(original, "2028-03-15") }.exceptionOrNull()
        assertEquals("task.pending", (failed as CloudError).code)
        assertTrue(client().restore().taskPending)
        val refreshed = client().refresh()
        assertFalse(refreshed.taskPending)
        assertEquals("2028-03-15", refreshed.tasks.single().series?.endsOn)
        val stale = runCatching { client().extendSeries(original, "2028-03-22") }.exceptionOrNull()
        assertEquals("task.conflict", (stale as CloudError).code)
        assertEquals(1, pushes)
    }

    @Test fun deferredSchedulingUsesTheOriginalVersion() = runBlocking {
        val original = signIn()
        val queued = client().moveOccurrence(original, "2028-03-02", null, defer = true)
        assertEquals("2028-03-02", queued.edits.single().requestedDate)
        assertEquals(0, pushes)
        val moved = client().background(queued).tasks.single()
        assertEquals("2028-03-02", moved.date)
        assertEquals(1, pushes)
    }

    @Test fun deferredTrashAndRestoreDoNotCacheDeletedTitles() = runBlocking {
        val original = signIn()
        val queued = client().trashTask(original, defer = true)
        assertEquals(0, pushes)
        assertTrue(client().background(queued).tasks.isEmpty())
        val deleted = requireNotNull(client().trash().trash).single { it.taskId == task }
        val recovery = client().restoreTask(deleted, defer = true)
        assertFalse(requireNotNull(saved).contains("Deleted example"))
        assertEquals(1, pushes)
        assertEquals(1, client().background(recovery).tasks.size)
        assertEquals(2, pushes)
    }

    @Test fun moveOneOccurrenceAndRecoverWithoutResending() = runBlocking {
        val original = signIn()
        assertTrue(original.recurring)
        assertNull(original.moveTarget("2028-02-31", null))
        assertNull(original.moveTarget(original.date, original.time))
        assertNull(original.copy(done = true).moveTarget("2028-03-02", null))
        loseReply = true
        val error = runCatching { client().moveOccurrence(original, "2028-03-02", null) }.exceptionOrNull()
        assertEquals("task.pending", (error as CloudError).code)
        assertTrue(client().restore().taskPending)
        val moved = client().refresh().tasks.single()
        assertEquals("2028-03-02", moved.date)
        assertNull(moved.time)
        assertEquals("7", moved.version)
        val stale = runCatching { client().trashTask(original) }.exceptionOrNull()
        assertEquals("task.conflict", (stale as CloudError).code)
        assertEquals(1, pushes)
    }

    @Test fun trashParentAndRestoreFromPagedList() = runBlocking {
        val original = signIn()
        assertTrue(client().trashTask(original).tasks.isEmpty())
        val deleted = requireNotNull(client().trash().trash)
        assertEquals(2, deleted.size)
        assertFalse(requireNotNull(saved).contains("Deleted example"))
        val item = deleted.single { it.taskId == task }
        for (invalid in listOf(item.copy(scope = "another"), item.copy(expiresAt = Instant.EPOCH))) {
            val error = runCatching { client().restoreTask(invalid) }.exceptionOrNull()
            assertEquals("task.conflict", (error as CloudError).code)
        }
        val restored = client().restoreTask(item).tasks.single()
        assertEquals("8", restored.version)
        assertEquals("6", restored.taskVersion)
        assertEquals(2, pushes)
    }

    @Test fun blockedAndStaleArchivesKeepTheVisibleTask() = runBlocking {
        val original = signIn()
        for ((reason, code) in listOf("task.active_blocks" to "task.blocked", "calendar.changed" to "task.conflict")) {
            rejection = reason
            val error = runCatching { client().trashTask(original) }.exceptionOrNull()
            assertEquals(code, (error as CloudError).code)
            val state = client().restore()
            assertEquals(original, state.tasks.single())
            assertFalse(state.taskPending)
        }
        assertEquals(2, pushes)
    }
}
