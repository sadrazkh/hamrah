package hamrah

import hamrah.sync.*
import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.util.UUID

class GuestTransferTest {
    private fun decoded(value: Any?): Any? = when (value) {
        is JSONObject -> value.keys().asSequence().associateWith { decoded(value.get(it)) }
        is JSONArray -> List(value.length()) { decoded(value.get(it)) }
        JSONObject.NULL -> null
        else -> value
    }

    private val fixture = requireNotNull(javaClass.classLoader?.getResourceAsStream("cloud/guest-digests.json"))
        .bufferedReader().use { JSONObject(it.readText()) }
    private val expected = fixture.getJSONObject("preview")
    private fun id() = UUID.randomUUID().toString()
    private val scope = GuestScope(id(), expected.getString("workspaceId"), expected.getString("epoch"),
        expected.getString("sourceSpaceId"), 0)
    private val now = Instant.parse("2026-12-17T10:00:00Z")
    private val rows = fixture.getJSONArray("commands").let { commands ->
        List(commands.length()) { i ->
            val cmd = commands.getJSONObject(i)
            GuestCommand(cmd.getString("operationId"), cmd.getString("entityId"), cmd.getString("type"),
                cmd.getJSONObject("payload").let { p -> p.keys().asSequence().associateWith { p.get(it) } })
        }
    }
    private val manifest = GuestManifest(scope, rows)
    private fun plan(commands: List<GuestCommand>) = GuestPlan(id(), "a".repeat(64), now.plusSeconds(900), "0",
        commands.map { GuestMapping(it.entityId, it.entityId, "new", "0") })
    private val plan = plan(rows)
    private val create = rows.associate { it.entityId to "create" }
    private val approved = GuestStatus(plan.importId, "approved", "0", plan.items)

    @Test fun exactSharedDigestsAndApprovalWithoutContent() {
        assertEquals(decoded(expected), decoded(JSONObject(manifest.previewJson)))
        val upload = manifest.approve(manifest, plan, "transfer", create, now)
        val approval = JSONObject(upload.approvalJson)
        assertEquals(expected.getString("sourceDigest"), approval.getString("sourceDigest"))
        assertEquals(plan.reviewDigest, approval.getString("reviewDigest"))
        assertEquals(4, approval.getJSONArray("decisions").length())
        assertFalse(upload.approvalJson.contains("payload"))
        val chunk = JSONObject(requireNotNull(upload.nextChunk(manifest, approved, now)))
        assertTrue(chunk.getBoolean("final"))
        val items = chunk.getJSONArray("items")
        for (i in rows.indices) {
            val row = items.getJSONObject(i)
            assertEquals(rows[i].entityId, row.getString("sourceId"))
            assertEquals(decoded(fixture.getJSONArray("commands").getJSONObject(i)), decoded(row.getJSONObject("command")))
        }
    }

    @Test fun rejectUnselectedMetadataAndStopAfterCommittedRevision() {
        val unexpected = rows.first().copy(payload = rows.first().payload + ("privateNote" to "excluded"))
        assertThrows(IllegalArgumentException::class.java) { GuestManifest(scope, listOf(unexpected)) }
        val upload = manifest.approve(manifest, plan, "transfer", create, now)
        val newer = GuestManifest(scope.copy(revision = 4), rows)
        assertNull(upload.nextChunk(newer, approved.copy(state = "completed", nextPart = "1"), now))
    }

    @Test fun resumeRequiresUnchangedIdentitySourceAndLiveApproval() {
        val upload = manifest.approve(manifest, plan, "transfer", create, now)
        val changed = listOf(scope.copy(ownerId = id()), scope.copy(workspaceId = id()), scope.copy(epoch = id()),
            scope.copy(sourceSpaceId = id()), scope.copy(revision = 1)).map { GuestManifest(it, rows) } +
            listOf(rows.first().copy(version = 2), rows.first().copy(operationId = id()),
                rows.first().copy(payload = mapOf("title" to "Changed"))).map {
                GuestManifest(scope, listOf(it) + rows.drop(1))
            }
        for (live in changed) {
            assertThrows(IllegalArgumentException::class.java) { manifest.approve(live, plan, "transfer", create, now) }
            assertThrows(IllegalArgumentException::class.java) { upload.nextChunk(live, approved, now) }
        }
        for (status in listOf("preview", "reviewRequired", "expired", "cancelled").map { approved.copy(state = it) } +
            listOf(approved.copy(importId = id()), approved.copy(mappings = emptyList()), approved.copy(nextPart = "01"))) {
            assertThrows(IllegalArgumentException::class.java) { upload.nextChunk(manifest, status, now) }
        }
        assertThrows(IllegalArgumentException::class.java) { upload.nextChunk(manifest, approved, plan.expiresAt) }
    }

    @Test fun explicitMergeSkipsContentAndRequiresFinancialReferences() {
        val cash = rows[1].entityId
        val task = rows[0].entityId
        assertThrows(IllegalArgumentException::class.java) { manifest.approve(manifest, plan, "merge", create - task, now) }
        assertThrows(IllegalArgumentException::class.java) {
            manifest.approve(manifest, plan, "merge", create + (cash to "skip"), now)
        }
        val merge = plan.copy(items = plan.items.map {
            if (it.sourceId == cash) it.copy(classification = "possibleDuplicate", targetVersion = "1") else it
        })
        val upload = manifest.approve(manifest, merge, "merge", create + (cash to "link") + (task to "skip"), now)
        val chunk = requireNotNull(upload.nextChunk(manifest, approved.copy(mappings = merge.items), now))
        val items = JSONObject(chunk).getJSONArray("items")
        assertEquals(2, items.length())
        assertEquals(rows[2].entityId, items.getJSONObject(0).getString("sourceId"))
        assertEquals(rows[3].entityId, items.getJSONObject(1).getString("sourceId"))
    }

    @Test fun lostResponseReplaysExactlyAndCompletionStopsUpload() {
        val tasks = List(26) { rows.first().copy(operationId = id(), entityId = id()) }
        val live = GuestManifest(scope, tasks)
        val review = plan(tasks)
        val upload = live.approve(live, review, "transfer", tasks.associate { it.entityId to "create" }, now)
        val status = GuestStatus(review.importId, "approved", "0", review.items)
        val first = requireNotNull(upload.nextChunk(live, status, now))
        assertEquals(first, upload.nextChunk(live, status, now))
        assertFalse(JSONObject(first).getBoolean("final"))
        assertEquals(25, JSONObject(first).getJSONArray("items").length())
        val staged = status.copy(state = "staged", nextPart = "1")
        val last = JSONObject(requireNotNull(upload.nextChunk(live, staged, now)))
        assertTrue(last.getBoolean("final"))
        assertEquals(1, last.getJSONArray("items").length())
        assertEquals(tasks.last().entityId, last.getJSONArray("items").getJSONObject(0).getString("sourceId"))
        val completed = status.copy(state = "completed", nextPart = "2")
        assertNull(upload.nextChunk(GuestManifest(scope.copy(revision = 26), tasks), completed, review.expiresAt))
        assertNull(upload.nextChunk(live, staged, now))
    }
}
