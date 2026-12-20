package hamrah

import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.sync.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PlanInputTest {
    @Test fun timedRecurringTaskDefaultsToTenAndDateOnlyOmitsReminders() {
        val spec = PlanInput(" Call ", "2031-02-20", "12:45", frequency = "weekly", endsOn = "2031-02-27")
        val data = requireNotNull(spec.payload())
        assertEquals("CreateRecurringTask", spec.type)
        assertEquals("Call", data.getString("title"))
        assertEquals("Asia/Tehran", data.getString("timeZone"))
        assertEquals(10, data.getInt("reminderMinutes"))
        assertEquals("persian", data.getString("calendar"))
        assertEquals("clamp", data.getString("monthPolicy"))
        assertFalse(requireNotNull(spec.copy(time = "").payload()).has("reminderMinutes"))
        assertNull(spec.copy(endsOn = "2031-02-19").payload())
        assertNull(spec.copy(reminderMinutes = -2).payload())
        assertNull(spec.copy(interval = 366).payload())
        assertNull(spec.copy(time = "25:00").payload())
        assertEquals(-1, requireNotNull(spec.copy(reminderMinutes = -1).payload()).getInt("reminderMinutes"))
    }

    @Test fun occurrenceOverrideTakesPrecedenceOverSeries() {
        val item = JSONObject().put("title", "Call").put("state", "open").put("reminderMinutes", 15)
        val slot = JSONObject().put("taskId", "a").put("state", "open").put("_version", "1")
            .put("plannedDate", "2031-02-20").put("plannedTime", "12:45")
        val replica = JSONObject().put("task", JSONObject().put("a", item))
            .put("occurrence", JSONObject().put("b", slot))
        assertEquals(15, replica.taskRows("s").single().reminderMinutes)
        slot.put("reminderMinutes", 0)
        assertEquals(0, replica.taskRows("s").single().reminderMinutes)
        slot.put("reminderMinutes", -1)
        assertEquals(-1, replica.taskRows("s").single().reminderMinutes)
    }
}
