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
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AssistantReviewTest {
    private val first = AssistantEdit("DismissDraftItem", "one", "3", emptyMap(), "one", "dismiss")
    private val second = first.copy(id = "two", version = "4")

    @Test fun exactReviewAndIndependentSelection() {
        val edits = listOf(first, second)
        val payload = edits.proposal().toString()
        val response = JSONObject().put("operationId", "proposal").put("entityId", "proposal")
            .put("epoch", "epoch").put("entityVersion", "1").put("status", "preview")
            .put("code", "assistant.review").put("resultIds", JSONArray(listOf("one", "two")))
        val review = response.reviewed("proposal", "epoch", 10, edits, payload)
        val approval = review.confirm(listOf("two"))
        assertEquals("proposal", approval.getString("entityId"))
        assertEquals(payload, approval.getJSONObject("payload").getJSONObject("proposal").toString())
        assertEquals("[\"two\"]", approval.getJSONObject("payload").getJSONArray("selected").toString())
        assertThrows(CloudError::class.java) { review.confirm(emptyList()) }
        assertThrows(CloudError::class.java) { review.confirm(listOf("other")) }
        assertThrows(CloudError::class.java) { review.confirm(listOf("two", "two")) }
        assertThrows(CloudError::class.java) { response.reviewed("proposal", "old", 10, edits, payload) }
        assertThrows(CloudError::class.java) { response.reviewed("proposal", "epoch", 10, edits.reversed(), payload) }
        assertThrows(CloudError::class.java) { listOf(first, first).proposal() }
        assertThrows(CloudError::class.java) { (edits + first.copy(id = "three")).proposal() }
    }

    @Test fun correctionRequiresBothReversalAndReplacement() {
        val edit = AssistantEdit("CorrectEntry", "root", "2", mapOf("effectiveEntryId" to "old",
            "amount" to "300", "currency" to "IRR"), "200", "300")
        val changes = listOf(first, edit)
        val command = ChangeReceipt("preview", "epoch", 1, changes, changes.proposal().toString()).confirm(listOf("root"))
        val receipt = JSONObject().put("operationId", command.getString("operationId")).put("entityId", "preview")
            .put("status", "accepted").put("epoch", "epoch").put("entityVersion", "1").put("revision", "2")
            .put("resultIds", JSONArray(listOf("reverse", "replace")))
        val rows = JSONObject().put("reverse", JSONObject().put("reversesId", "old"))
        val replica = JSONObject().put("entry", rows)
        assertFalse(replica.matchesChangeReceipt(command, receipt, "epoch", 2))
        rows.put("replace", JSONObject().put("replacesId", "old").put("rootEntryId", "root"))
        assertTrue(replica.matchesChangeReceipt(command, receipt, "epoch", 2))
        assertFalse(replica.matchesChangeReceipt(command, receipt, "epoch", 1))
        assertThrows(CloudError::class.java) { listOf(edit, edit.copy(id = "other")).proposal() }
    }

    @Test fun providerDiscoveryIsEmptyAndDisclosureDoesNotRetryOrCapture() = runBlocking {
        val context: Context = ApplicationProvider.getApplicationContext()
        val db = Room.inMemoryDatabaseBuilder(context, GuestDb::class.java).build()
        try {
            val root = JSONObject().put("replica", JSONObject().put("epoch", "e"))
                .put("session", JSONObject().put("origin", "https://example.invalid").put("workspace", "w")
                    .put("sessionId", "test").put("userId", "u").put("refreshToken", "refresh")
                    .put("accessExpiresAt", Instant.now().plusSeconds(120).toString()).put("accessToken", "test"))
            val storage = object : CloudStorage {
                override fun read(): String = root.toString()
                override fun write(data: String) = error("No persistence allowed")
            }
            val state = CloudState(origin = "https://example.invalid", workspaceId = "w", ownerId = "u",
                finance = CloudFinanceState(epoch = "e"), closureSessionId = "test")
            var posts = 0
            val client = CloudClient(db, storage, CloudTransport { _, path, body, bearer ->
                assertEquals("test", bearer)
                when (path) {
                    "/v1/capabilities" -> JSONObject().put("supportedCommands", JSONArray(listOf("CaptureText")))
                    "/v1/assistant/suggest" -> if (body == null) JSONObject().put("provider", "example.invalid") else {
                        posts++
                        assertEquals(4, body.length())
                        assertTrue(body.getBoolean("allowExternalProcessing"))
                        assertEquals("fa-IR", body.getString("locale"))
                        assertEquals("خرید", body.getString("text"))
                        throw CloudError("access.denied")
                    }
                    else -> error("Unexpected call")
                }
            })
            val provider = client.modelProvider(state)
            assertEquals(0, posts)
            assertTrue(runCatching { client.modelSuggestion(state, provider, "خرید", true) { false } }.isFailure)
            assertEquals(0, posts)
            assertTrue(runCatching { client.modelSuggestion(state, provider, "خرید", true) { true } }.isFailure)
            assertEquals(1, posts)
            root.remove("session")
            assertTrue(runCatching { client.modelProvider(state) }.isFailure)
            assertEquals(1, posts)
        } finally { db.close() }
    }

    @Test fun malformedOrMultilineInputFailsClosed() {
        assertFalse(validSuggestionInput("task\nexpense"))
        assertFalse(validSuggestionInput("a".repeat(221)))
        assertEquals("کار\nخرید", suggestionText(JSONObject().put("text", "کار\nخرید")))
        for (text in listOf("a\nb\nc", "", "a\tb", "a\n")) {
            assertThrows(CloudError::class.java) { suggestionText(JSONObject().put("text", text)) }
        }
    }
}
