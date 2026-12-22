package hamrah

import hamrah.preview.TodaySummaryPreview.Snapshot
import hamrah.sync.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import java.time.Instant
import java.time.LocalDate

@RunWith(AndroidJUnit4::class)
class ConnectedTodayTest {
    private val fixture = JSONObject(File("../../tests/fixtures/today_summary.json").readText())
    private val reads = fixture.getJSONObject("reads")
    private val day = LocalDate.parse("2026-03-21")
    private val today = reads.getJSONObject("page1").getJSONObject("response").getJSONObject("data")
        .getJSONObject("today")
    private val prior = reads.getJSONObject("prior").getJSONObject("response").getJSONObject("data")
        .getJSONObject("today").getJSONObject("tasks").getJSONArray("nodes").objects()
    private val drafts = reads.getJSONObject("draft").getJSONObject("response").getJSONObject("data")
        .getJSONObject("draft").getJSONArray("items").objects()
    private val session = CloudState(origin = "https://example.invalid", workspaceId = fixture.getString("workspace"),
        closureSessionId = "login", ownerId = "owner", revision = 17,
        finance = CloudFinanceState(epoch = today.getJSONObject("snapshot").getString("epoch")),
        tasks = prior.map { CloudTask(it.getString("occurrenceId"), "private", it.getString("plannedDate"),
            null, it.getString("state") == "done", it.getString("version"), "scope") },
        drafts = drafts.filter { it.str("state") in setOf("ready", "incomplete") }.map {
            CloudDraft(it.getString("id"), "capture", "1", it.getString("intent"),
                it.getString("state") == "ready", emptyList(), emptyMap())
        })
    private val key = requireNotNull(session.todayKey(day))

    private fun response(request: JSONObject): JSONObject {
        val variables = request.getJSONObject("variables")
        val name = when (request.getString("operationName")) {
            "Today" -> if (variables.isNull("after")) "page1" else "page2"
            "ReviewMoney" -> "money"
            else -> error("Unexpected operation")
        }
        val example = reads.getJSONObject(name)
        val expected = example.getJSONObject("variables")
        assertEquals(expected.keys().asSequence().toSet(), variables.keys().asSequence().toSet())
        for (field in expected.keys().asSequence().toSet()) assertEquals(expected.get(field), variables.get(field))
        assertEquals(setOf("operationName", "variables"), request.keys().asSequence().toSet())
        return example.getJSONObject("response")
    }

    @Test fun exactTehranMidnightAndSharedReads() = runBlocking {
        assertEquals(day.minusDays(1), workspaceDay(Instant.parse("2026-03-20T20:29:59Z")))
        assertEquals(day, workspaceDay(Instant.parse("2026-03-20T20:30:00Z")))
        var count = 0
        val summary = key.projectToday(session) { count++; response(it) }
        assertEquals(3, count)
        assertEquals(Snapshot("2026-03-21", 2, 1, 1, 1, 1, "130001", "0", "9007199254740993",
            partial = false, offline = false), summary)
        assertFalse(summary.toString().contains("private"))
        assertFalse(summary.toString().contains("Coffee"))
    }

    @Test fun stalePageOrMissingFinancialReadNeverCompletes() = runBlocking {
        for (failure in listOf("revision", "epoch", "workspaceId", "asOf", "loop", "offline", "missing", "amount")) {
            val result = runCatching {
                key.projectToday(session) { request ->
                    val reply = JSONObject(response(request).toString())
                    val data = reply.getJSONObject("data")
                    if (!request.getJSONObject("variables").isNull("after")) {
                        val page = data.getJSONObject("today")
                        when (failure) {
                            "loop" -> page.getJSONObject("tasks").put("pageInfo", today.getJSONObject("tasks").get("pageInfo"))
                            "offline" -> throw CloudError("network")
                            "amount" -> page.put("expenses", "100")
                            else -> if (failure != "missing") page.getJSONObject("snapshot").put(failure, "other")
                        }
                    }
                    if (failure == "missing" && data.has("finances")) data.getJSONObject("finances").remove("netExpense")
                    reply
                }
            }
            assertTrue(failure, result.isFailure)
        }
    }

    @Test fun pageTotalsAreNotAddedAndAllPriorOpenOccurrencesCount() = runBlocking {
        var calls = 0
        val older = session.copy(tasks = session.tasks + listOf(
            session.tasks.first().copy(id = "older", date = "2024-01-01"),
            session.tasks.first().copy(id = "undated", date = "")
        ))
        val result = key.projectToday(older) { request ->
            calls++
            if (request.str("operationName") == "Today") response(request)
            else {
                val answer = JSONObject(reads.getJSONObject("money").getJSONObject("response").toString())
                val page = answer.getJSONObject("data").getJSONObject("finances").getJSONObject("entries")
                if (calls == 3) page.put("pageInfo", JSONObject().put("hasNextPage", true).put("endCursor", "money-next"))
                else assertEquals("money-next", request.getJSONObject("variables").getString("after"))
                answer
            }
        }
        assertEquals(4, calls)
        assertEquals(2, result.overdue)
        assertEquals("9007199254740993", result.periodNetIrr)
    }

    @Test fun switchSignOutAndFreshDayInvalidateOfflineSummary() = runBlocking {
        assertNull(CloudState().todayKey(day))
        assertNotEquals(key, session.todayKey(day.plusDays(1)))
        for (other in listOf(session.copy(closureSessionId = "next"), session.copy(ownerId = "foreign"),
            session.copy(workspaceId = "other"), session.copy(revision = 18), session.copy(closureSessionId = null),
            session.copy(hasQueue = true), session.copy(finance = CloudFinanceState(epoch = "changed")))) {
            var sent = false
            assertTrue(runCatching { key.projectToday(other) { sent = true; response(it) } }.isFailure)
            assertFalse(sent)
        }
    }
}
