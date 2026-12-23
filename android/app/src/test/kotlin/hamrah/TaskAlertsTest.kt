package hamrah

import hamrah.protection.upcoming
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.time.Instant

@RunWith(AndroidJUnit4::class)
class TaskAlertsTest {
    @Test fun alertWindowUsesOnlyOpenServerRemindersOncePerInstant() {
        val now = Instant.parse("2030-01-02T03:00:00Z").toEpochMilli()
        val root = JSONObject()
        val reminders = JSONObject()
        val slots = JSONObject()
        root.put("replica", JSONObject().put("reminder",reminders).put("occurrence",slots))
        val session = JSONObject().put("expiresAt",Instant.ofEpochMilli(now + 600000).toString())
        fun add(id: String, minutes: Long, done: Boolean = false, cancelled: Boolean = false) {
            reminders.put(id, JSONObject().put("occurrenceId",id).put("channel","inApp")
                .put("state",if (cancelled) "cancelled" else "scheduled")
                .put("triggerAt",Instant.ofEpochMilli(now + 60000 * minutes).toString()))
            slots.put(id,JSONObject().put("state",if (done) "done" else "open"))
        }
        add("before", -12 * 60)
        add("late", -12 * 60 + 1)
        add("current", -1)
        add("duplicate", -1)
        add("future", 5)
        add("cancelled", 7, cancelled = true)
        add("done", 8, done = true)
        add("expired", 10)
        assertTrue(upcoming(root,now,0).isEmpty())
        root.put("session",session)
        assertEquals(listOf(now - 719 * 60000L,now - 60000,now + 300000),upcoming(root,now,0))
        assertEquals(listOf(now + 300000),upcoming(root,now,now - 60000))
        assertTrue(upcoming(root,now + 600000,0).isEmpty())
    }
}
