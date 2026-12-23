package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.storage.GuestDb
import hamrah.sync.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.time.Instant
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class FutureReceiptTest {
    @Test fun lostApplyReplyIsRecoveredByReceiptWithoutAnotherPush() {
        val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext<Context>(), GuestDb::class.java).build()
        try {
            fun id() = UUID.randomUUID().toString()
            val rule = id()
            val task = id()
            val slot = id()
            val workspace = id()
            val epoch = id()
            val session = JSONObject().put("accessExpiresAt", Instant.now().plusSeconds(600).toString())
                .put("accessToken", "test").put("refreshToken", "test").put("userId", id())
                .put("workspace", workspace).put("origin", "https://example.invalid")
            val root = JSONObject().put("session", session).put("replica", JSONObject().put("projection", REPLICA_PROJECTION)
                .put("cursor", "before").put("revision", 2).put("epoch", epoch))
            val storage = object : CloudStorage {
                var value = root.toString()
                override fun read(): String = value
                override fun write(data: String) { value = data }
            }
            var operation = ""
            var writes = 0
            val payload = JSONObject().put("previewId", id()).put("frequency", "weekly")
                .put("interval", 1).put("monthPolicy", "clamp").put("fromOriginalDay", "2030-01-03")
            fun upsert(kind: String, key: String, value: JSONObject) = JSONObject().put("kind", kind)
                .put("id", key).put("action", "upsert").put("version", "2").put("value", value)
            val changes = JSONArray().put(upsert("recurrence", rule, JSONObject().put("frequency", "weekly")
                .put("interval", 1).put("monthPolicy", "clamp")))
                .put(upsert("task", task, JSONObject().put("ruleId", rule)))
                .put(upsert("occurrence", slot, JSONObject().put("taskId", task).put("plannedDate", "2030-01-03")))
            val transport = CloudTransport { _, path, body, _ ->
                when (path.substringBefore('?')) {
                    "/v1/sync/push" -> {
                        writes++
                        val command = requireNotNull(body).getJSONArray("commands").getJSONObject(0)
                        operation = command.getString("operationId")
                        assertNotEquals(payload.getString("previewId"), operation)
                        assertEquals(payload.toString(), command.getJSONObject("payload").toString())
                        throw CloudError("network")
                    }
                    "/v1/sync/receipts/$operation" -> JSONObject().put("operationId", operation)
                        .put("status", "accepted").put("entityId", rule).put("entityVersion", "2")
                        .put("epoch", epoch).put("revision", "3")
                    "/v1/sync/changes" -> JSONObject().put("workspaceId", workspace).put("schemaVersion", 1)
                        .put("epoch", epoch).put("nextCursor", "after").put("hasMore", false)
                        .put("batches", JSONArray().put(JSONObject().put("revision", "3").put("changes", changes)))
                    "/v1/sync/ack" -> JSONObject()
                    else -> error("Unexpected request")
                }
            }
            val client = CloudSession(db, storage, transport, root)
            assertEquals("task.pending", assertThrows(CloudError::class.java) {
                client.sendTask(APPLY_SERIES, rule, "1", payload)
            }.code)
            val restored = CloudSession(db, storage, transport, JSONObject(storage.read()))
            assertNotNull(restored.taskIntent)
            restored.resolveTask()
            assertNull(restored.taskIntent)
            assertEquals(1, writes)
            assertEquals(setOf(slot), restored.replica.visible("occurrence").keys)
        } finally { db.close() }
    }
}
