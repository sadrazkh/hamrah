package hamrah

import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.protection.upcoming
import hamrah.sync.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.time.Instant

@RunWith(AndroidJUnit4::class)
class FutureScheduleTest {
    private val rule = CloudSeries("rule", "4", "2030-12-31")
    private val selected = CloudTask("slot", "Walk", "2030-01-03", "09:00", false, "3", "scope",
        "task", "2", series = rule)
    private val task = JSONObject().put("_version", "2").put("ruleId", "rule").put("dueTime", "09:00")
        .put("timeZone", "Asia/Tehran")
    private val recurrence = JSONObject().put("_version", "4").put("frequency", "weekly")
        .put("interval", 2).put("monthPolicy", "clamp")
    private val slot = JSONObject().put("taskId", "task").put("state", "open").put("_version", "3")
        .put("plannedDate", "2030-01-03").put("slotKey", "2030-01-02").put("plannedTime", "09:00")
    private val reminder = JSONObject().put("occurrenceId", "slot").put("minutesBefore", 10)
        .put("state", "scheduled").put("channel", "inApp").put("triggerAt", "2030-01-03T05:20:00Z")
    private val replica = JSONObject().put("revision", 12).put("epoch", "epoch")
        .put("recurrence", JSONObject().put("rule", recurrence)).put("task", JSONObject().put("task", task))
        .put("occurrence", JSONObject().put("slot", slot)).put("reminder", JSONObject().put("alert", reminder))

    @Test fun originalBoundaryAndClockOptions() {
        val template = replica.template(selected)
        val payload = template.payload(FutureInput("10:30"), "preview")
        assertEquals("2030-01-02", payload.getString("fromOriginalDay"))
        assertEquals("weekly", payload.getString("frequency"))
        assertEquals(2, payload.getInt("interval"))
        assertEquals(10, payload.getInt("reminderMinutes"))
        assertEquals(-1, template.payload(FutureInput("10:30", -1), "off").getInt("reminderMinutes"))
        assertEquals(45, template.payload(FutureInput("10:30", 45), "custom").getInt("reminderMinutes"))
        val date = template.payload(FutureInput(""), "date")
        for (field in listOf("timeZone", "dueTime", "reminderMinutes")) assertFalse(date.has(field))
        assertFalse(FutureInput("24:30").valid)
        assertFalse(FutureInput("10:30", 10081).valid)
    }

    private fun change(kind: String, id: String, value: JSONObject?) = JSONObject().put("kind", kind)
        .put("id", id).put("action", if (value == null) "delete" else "upsert").put("value", value)

    @Test fun staleReviewRejectedAndPreviewNeverSchedulesAnAlarm() {
        val changes = listOf(change("task", "task", task), change("recurrence", "rule", recurrence),
            change("occurrence", "slot", null), change("reminder", "alert", null),
            change("occurrence", "next", JSONObject().put("plannedDate", "2030-01-04").put("taskId", "task")))
        val result = JSONObject().put("status", "preview").put("code", "series.review").put("epoch", "epoch")
            .put("entityId", "rule").put("operationId", "preview").put("entityVersion", "4")
            .put("previewChanges", JSONArray(changes)).put("resultIds", JSONArray(changes.map { it.getString("id") }))
            .put("seriesReview", JSONObject().put("observedRevision", "12").put("changeDigest", "digest"))
        val source = replica.template(selected)
        val payload = source.payload(FutureInput(""), "preview")
        val root = JSONObject().put("replica", replica)
            .put("session", JSONObject().put("expiresAt", "2030-02-01T00:00:00Z"))
        val now = Instant.parse("2030-01-01T00:00:00Z").toEpochMilli()
        val before = root.toString()
        val review = replica.reviewFuture(selected, payload, result)
        assertEquals(before, root.toString())
        assertEquals(1, upcoming(root, now, 0).size)
        val prior = review.changes.first()
        assertTrue(prior.before!!.display(true).contains("دقیقه"))
        assertTrue(prior.before!!.display(false).contains("10 min"))
        assertNull(prior.after)
        val next = review.changes.last().after!!
        assertTrue(next.display(false).contains("No time"))
        assertTrue(next.display(true).contains("بدون ساعت"))
        assertThrows(CloudError::class.java) { review.check("epoch", 13, source) }
        assertThrows(CloudError::class.java) { review.check("different", 12, source) }
        assertThrows(CloudError::class.java) { review.check("epoch", 12, source.copy(originalDay = "2030-01-01")) }
        result.remove("previewChanges")
        assertThrows(CloudError::class.java) { replica.reviewFuture(selected, payload, result) }
        reminder.put("state", "cancelled")
        assertTrue(upcoming(root, now, 0).isEmpty())
    }

    @Test fun receiptRecoveryRequiresReviewedRuleVersionAndTemplate() {
        val payload = replica.template(selected).payload(FutureInput("10:00", 30), "preview")
        recurrence.put("_version", "5")
        assertFalse(replica.matchesFuture("rule", "5", payload))
        task.put("dueTime", "10:00").put("reminderMinutes", 30)
        assertTrue(replica.matchesFuture("rule", "5", payload))
        assertFalse(replica.matchesFuture("rule", "6", payload))
        assertTrue(replica.matchesFuture("rule", "5", payload))
    }
}
