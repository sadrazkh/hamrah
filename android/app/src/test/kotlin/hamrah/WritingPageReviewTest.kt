package hamrah

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WritingPageReviewTest {
    private val epoch = "00000000-0000-4000-8000-000000000100"
    private val enrolled = JSONObject().put("writingVersion", 1).put("supportedCommands", JSONArray(listOf(
        "writing.create", "writing.edit", "writing.resolve", "writing.check",
        "writing.trash", "writing.restore", "writing.purge",
    )))
    private val nullValue = JSONObject.NULL

    private fun id(number: Int) = "00000000-0000-4000-8000-" + number.toString().padStart(12, '0')
    private fun head() = JSONObject().put("title", "Synthetic title").put("body", "Synthetic body")
        .put("day", nullValue).put("tags", JSONArray(listOf("Synthetic tag"))).put("hidden", false)
    private fun record(number: Int, state: String = "active"): JSONObject {
        val active = state == "active"
        return JSONObject().put("id", id(number)).put("state", state).put("version", "1")
            .put("deletedAt", if (active) nullValue else "2026-03-16T08:00:00+00:00")
            .put("heads", if (active) JSONArray(listOf(head())) else nullValue)
            .put("items", if (active) JSONArray(listOf(JSONObject().put("itemId", id(50)).put("version", "1")
                .put("text", "Synthetic checklist").put("done", false))) else nullValue)
    }

    private fun page(rows: List<JSONObject>, next: String? = null, revision: Any = "20", pageEpoch: String = epoch) =
        JSONObject().put("epoch", pageEpoch).put("revision", revision).put("items", JSONArray(rows))
            .put("nextAfter", next ?: nullValue)

    private fun first() = WritingPageReview.Reply(200, null, null, page((1..10).map {
        record(it, when (it) { 2 -> "trashed"; 3 -> "purged"; else -> "active" })
    }, id(10)))

    private fun last(body: JSONObject = page(listOf(record(11)))) = WritingPageReview.Reply(200, id(10), "20", body)
    private fun stage(vararg replies: WritingPageReview.Reply) =
        WritingPageReview.stage(enrolled, epoch, replies.toList())

    @Test fun publishesOnlyAfterFinalPageWithPrivateAndRedactedRecords() {
        val earlier = first()
        assertSame(WritingPageReview.Result.Incomplete, stage(earlier))
        val complete = stage(earlier, last()) as WritingPageReview.Result.Complete
        assertEquals(11, complete.records.size)
        assertEquals("20", complete.revision)
        assertTrue(complete.records[0].getJSONArray("heads").getJSONObject(0).isNull("day"))
        for (index in 1..2) {
            assertTrue(complete.records[index].isNull("heads"))
            assertTrue(complete.records[index].isNull("items"))
        }
        earlier.page!!.getJSONArray("items").getJSONObject(0).remove("heads")
        assertTrue(complete.records[0].has("heads"))
        assertFalse(complete.toString().contains("Synthetic body"))
    }

    @Test fun rejectsMissingIncompleteAndIncorrectCapability() {
        for (value in listOf(JSONObject(), JSONObject().put("writingVersion", 1),
            JSONObject(enrolled.toString()).put("writingVersion", "1"))) {
            assertSame(WritingPageReview.Result.Unsupported, WritingPageReview.stage(value, epoch, listOf(first())))
        }
    }

    @Test fun rejectsRevisionEpochAndPaginationMismatch() {
        for (revision in listOf("21", "020", "9223372036854775808", 20)) {
            assertSame(WritingPageReview.Result.Rejected, stage(first(), last(page(listOf(record(11)), revision = revision))))
        }
        assertSame(WritingPageReview.Result.Rejected, stage(first(), last(page(listOf(record(11)), pageEpoch = id(999)))))
        assertSame(WritingPageReview.Result.Rejected, stage(first(), last(page(listOf(record(10))))))
        assertSame(WritingPageReview.Result.Rejected, stage(first(), last(page(emptyList()))))
        assertSame(WritingPageReview.Result.Rejected, stage(first(), last(page((11..20).map { record(it) }, id(10)))))
        assertSame(WritingPageReview.Result.Rejected,
            stage(first(), WritingPageReview.Reply(200, id(9), "20", page(listOf(record(11))))))
        assertSame(WritingPageReview.Result.Rejected,
            stage(first(), WritingPageReview.Reply(200, id(10), "19", page(listOf(record(11))))))
        assertSame(WritingPageReview.Result.Rejected,
            stage(WritingPageReview.Reply(200, null, null, page(emptyList())), first()))
    }

    @Test fun rejectsMalformedRecordsWithoutExposingPrivateFields() {
        val invalid = listOf(
            record(11, "purged").put("heads", JSONArray(listOf(head()))),
            record(11, "trashed").put("title", "Synthetic title"),
            record(11).put("heads", JSONArray(listOf(head().put("day", "2026-02-29")))),
            record(11).put("version", "0"),
        )
        for (entry in invalid) {
            val result = stage(first(), last(page(listOf(entry))))
            assertSame(WritingPageReview.Result.Rejected, result)
            for (secret in listOf("Synthetic title", "Synthetic body", "Synthetic tag")) {
                assertFalse(result.toString().contains(secret))
            }
        }
    }

    @Test fun restartsAfter409WithoutTouchingUnsavedDraft() {
        val draft = head()
        val before = draft.toString()
        val conflict = WritingPageReview.Reply(409, id(10), "20", null)
        assertSame(WritingPageReview.Result.Restart, stage(first(), conflict))
        assertEquals(before, draft.toString())
        val restarted = WritingPageReview.Reply(200, null, null, page(listOf(record(12)), revision = "21"))
        val complete = stage(restarted) as WritingPageReview.Result.Complete
        assertEquals("21", complete.revision)
        assertEquals(id(12), complete.records.single().getString("id"))
    }

    @Test fun acceptsEmptySnapshotAndMaximumRevision() {
        val response = WritingPageReview.Reply(200, null, null, page(emptyList(), revision = Long.MAX_VALUE.toString()))
        assertTrue((stage(response) as WritingPageReview.Result.Complete).records.isEmpty())
    }
}
