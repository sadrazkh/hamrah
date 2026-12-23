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
class CalendarMovesTest {
    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext<Context>(), GuestDb::class.java).build()
    @After fun close() = db.close()
    private fun id() = UUID.randomUUID().toString()
    private val space = id()
    private val epoch = id()
    private val calendar = id()
    private val block = id()
    private val proposal = id()
    private val day = "2030-01-03"
    private val before = tehranRange(day, "09:00", "10:00")!!
    private val after = tehranRange(day, "11:00", "12:00")!!
    private fun blockValue(range: Interval) = range.fields().put("title", "Walk").put("timeZone", "Asia/Tehran")
        .put("status", "active").put("locked", false).put("_version", "1")
    private val header = JSONObject().put("calendarVersion", "1").put("_version", "1")
    private val image = JSONObject().put("projection", REPLICA_PROJECTION).put("epoch", epoch).put("revision", 1).put("cursor", "1")
        .put("calendar_state", JSONObject().put(calendar, JSONObject().put("scheduleVersion", "1")))
        .put("block", JSONObject().put(block, blockValue(before)))
        .put("proposal", JSONObject().put(proposal, header))
        .put("proposed_move", JSONObject().put(id(), JSONObject().put("blockId", block).put("proposalId", proposal)
            .put("expectedVersion", "1").put("proposedStart", after.start.toString()).put("proposedEnd", after.end.toString())))
    private val session = JSONObject().put("origin", "https://example.invalid").put("email", "test")
        .put("userId", id()).put("workspace", space).put("accessExpiresAt", Instant.now().plusSeconds(1200))
        .put("expiresAt", Instant.now().plusSeconds(1200)).put("accessToken", id()).put("refreshToken", id())
    private var saved = JSONObject().put("session", session).put("replica", image).toString()
    private val storage = object : CloudStorage {
        override fun read() = saved
        override fun write(data: String) { saved = data }
    }
    private var pushes = 0
    private var operation = ""
    private var missing = true
    private var updates = JSONArray()
    private fun update(kind: String, key: String, value: JSONObject) {
        updates.put(JSONObject().put("kind", kind).put("id", key).put("action", "upsert").put("version", "2").put("value", value))
    }
    private fun client() = CloudClient(db, storage, CloudTransport { _, path, body, _ ->
        when (val route = path.removePrefix("/v1/").substringBefore('?')) {
            "capabilities" -> JSONObject().put("supportedCommands", JSONArray().put("ApplyProposal"))
            "sync/ack" -> JSONObject()
            "sync/changes" -> {
                val batches = JSONArray()
                if (updates.length() > 0) batches.put(JSONObject().put("revision", "2").put("changes", updates))
                updates = JSONArray()
                JSONObject().put("schemaVersion", 1).put("epoch", epoch).put("workspaceId", space)
                    .put("nextCursor", "next").put("hasMore", false).put("batches", batches)
            }
            "sync/push" -> {
                pushes++
                val cmd = body!!.getJSONArray("commands").objects().single()
                assertEquals(proposal, cmd.getString("entityId"))
                assertEquals("1", cmd.getString("baseVersion"))
                val target = cmd.getJSONObject("payload").getJSONArray("targets").objects().single()
                assertEquals(block, target.getString("id"))
                assertEquals("1", target.getString("version"))
                operation = cmd.getString("operationId")
                update("proposal", proposal, header.put("confirmedAt", Instant.now().toString()))
                update("block", block, blockValue(after))
                update("calendar_state", calendar, JSONObject().put("scheduleVersion", "2"))
                throw CloudError("network")
            }
            else -> {
                assertEquals("sync/receipts/$operation", route)
                if (missing) throw CloudError("receipt.missing")
                JSONObject().put("operationId", operation).put("epoch", epoch).put("revision", "2")
                    .put("resultIds", JSONArray().put(proposal).put(block)).put("entityId", proposal).put("entityVersion", "2").put("status", "accepted")
            }
        }
    })
    @Test fun partialOrStaleCardsAreNeverActionable() = runBlocking {
        val moves = image.getJSONObject("proposed_move")
        val item = moves.getJSONObject(moves.keys().next())
        fun persist() { saved = JSONObject().put("session", session).put("replica", image).toString() }
        val sibling = id()
        moves.put(sibling, JSONObject(item.toString()).put("blockId", id()))
        persist()
        assertTrue(client().restore().calendar!!.cards.isEmpty())
        moves.remove(sibling)
        item.put("expectedVersion", "2")
        persist()
        assertTrue(client().restore().calendar!!.cards.isEmpty())
        item.put("expectedVersion", "1")
        image.getJSONObject("block").put(id(), blockValue(after))
        persist()
        assertTrue(client().restore().calendar!!.cards.isEmpty())
        assertEquals(0, pushes)
    }

    @Test fun lostResponseReconcilesOriginalOperationOnly() = runBlocking {
        val review = client().restore().calendar!!
        assertTrue(runCatching { client().applyCard(review, review.cards.single()) }.isFailure)
        assertTrue(runCatching { client().refresh() }.isFailure)
        assertTrue(client().restore().taskPending)
        missing = false
        val current = client().refresh()
        assertFalse(current.taskPending)
        assertEquals(after, current.calendar!!.blocks.single().range)
        assertTrue(current.calendar!!.cards.isEmpty())
        assertEquals(1, pushes)
    }
    @Test fun changedCalendarStopsBeforeSending() = runBlocking {
        val review = client().restore().calendar!!
        update("calendar_state", calendar, JSONObject().put("scheduleVersion", "2"))
        assertTrue(runCatching { client().applyCard(review, review.cards.single()) }.isFailure)
        assertEquals(0, pushes)
        assertTrue(client().restore().calendar!!.cards.isEmpty())
    }
    @Test fun suggestionsRespectLocksAndExactMinuteBoundaries() = runBlocking {
        val review = client().restore().calendar!!
        val original = review.blocks.single()
        val occupied = original.copy(id = id(), locked = true, range = tehranRange(day, "10:00", "11:00")!!)
        val busy = review.copy(blocks = listOf(original, occupied))
        assertEquals(listOf(after), busy.suggestions(original, "۰۹:۰۰", "۱۲:۰۰"))
        assertTrue(busy.suggestions(occupied, "09:00", "12:00").isEmpty())
        assertNull(tehranRange(day, "22:00", "01:00"))
        assertEquals(0, pushes)
    }
}
