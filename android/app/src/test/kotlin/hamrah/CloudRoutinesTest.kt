package hamrah

import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.sync.currentFocus
import hamrah.sync.habitRows
import hamrah.sync.matchesRoutine
import java.time.Instant
import java.time.LocalDate
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CloudRoutinesTest {
    @Test fun dailyTehranHabitJoinsOnlyItsRuleAndCheckins() {
        val replica = JSONObject("""
            {
                "habit": {
                    "own": {"title":"Read","mode":"daily","timeZone":"Asia/Tehran","ruleId":"daily","_version":"1"},
                    "other": {"title":"Run","mode":"daily","timeZone":"UTC","ruleId":"daily"}
                },
                "recurrence": {"daily":{"frequency":"daily","interval":1,"anchorDate":"2027-01-01","endsOn":"2027-01-03"}},
                "habit_log": {
                    "check":{"habitId":"own","localDate":"2027-01-02","slotKey":"daily","value":1,"_version":"1"},
                    "noise":{"habitId":"other","localDate":"2027-01-01","slotKey":"daily","value":1}
                }
            }
        """.trimIndent())
        val habit = replica.habitRows().single()
        assertEquals(setOf("2027-01-02"), habit.days)
        assertEquals(2L, habit.missed(LocalDate.parse("2027-01-08")))
        assertTrue(habit.canCheck("2027-01-03"))
        assertFalse(habit.canCheck("2027-01-02"))
        assertFalse(habit.canCheck("2027-01-04"))
        val check = JSONObject().put("habitId", "own").put("localDate", "2027-01-02")
        assertTrue(replica.matchesRoutine("CheckInHabit", "check", "1", check))
        assertFalse(replica.matchesRoutine("CheckInHabit", "check", "2", check))
        assertFalse(replica.matchesRoutine("CheckInHabit", "noise", "1", check))
    }

    @Test fun focusProjectionBindsVersionAndDoesNotRunDuringPauseOrClockRollback() {
        val replica = JSONObject("""
            {"focus_session":{
                "old":{"_version":"4","state":"stopped","activeMilliseconds":"1000","lastAt":"2027-01-02T10:00:00Z"},
                "current":{"_version":"2","state":"paused","activeMilliseconds":"5000","lastAt":"2027-01-02T10:01:00+00:00"}
            }}
        """.trimIndent())
        val current = requireNotNull(replica.currentFocus())
        assertEquals("current", current.id)
        assertEquals(5000L, current.elapsed(Instant.parse("2027-01-02T10:02:00Z")))
        assertEquals(5000L, current.copy(state = "running").elapsed(Instant.parse("2027-01-02T10:00:00Z")))
        val pause = JSONObject().put("at", "2027-01-02T10:01:00Z")
        assertTrue(replica.matchesRoutine("PauseFocus", current.id, current.version, pause))
        assertFalse(replica.matchesRoutine("ResumeFocus", current.id, current.version, pause))
    }
}
