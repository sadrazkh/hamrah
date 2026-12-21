package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.backup.RestorePlan
import hamrah.backup.archive
import hamrah.storage.DailyHabit
import hamrah.storage.FocusCheckpoint
import hamrah.storage.GuestDb
import hamrah.storage.GuestStore
import hamrah.storage.editRoutines
import hamrah.storage.habitDay
import hamrah.storage.newId
import hamrah.storage.routineState
import java.time.Instant
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RoutinesTest {
    @Test fun clockRollbackAndDuplicateCheckInAreSafe() {
        val running = FocusCheckpoint("running", 10_000)
        val paused = running.change("pause", 13_000)
        val resumed = paused.change("resume", 9_000)
        assertEquals(3_000L, resumed.elapsed(9_000))
        assertEquals(5_000L, resumed.change("stop", 15_000).activeMs)
        val midnight = Instant.parse("2027-01-01T20:30:00Z").toEpochMilli()
        assertEquals("2027-01-01", habitDay(midnight - 1).toString())
        assertEquals("2027-01-02", habitDay(midnight).toString())
        val habit = DailyHabit(newId(), "Walk", "2027-01-01").check("2027-01-02").check("2027-01-02")
        assertEquals(setOf("2027-01-02"), habit.days)
        assertEquals(2L, habit.missed(LocalDate.parse("2027-01-04")))
    }

    @Test fun persistedPauseAndHiddenHabitSurviveReopenAndRestore() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val filename = "routine-test-${newId()}.db"
        fun open() = Room.databaseBuilder(context, GuestDb::class.java, filename).build()
        try {
            val habit = DailyHabit(newId(), "پیاده‌روی", "2027-01-01", true, setOf("2027-01-02"))
            val paused = FocusCheckpoint("running", 10_000).change("pause", 12_000)
            val first = open()
            val space = try {
                val db = first
                GuestStore(db).home()
                val owner = requireNotNull(db.guest().workspace()).id
                db.editRoutines(owner) { it.copy(habits = listOf(habit), focus = paused) }
                owner
            } finally { first.close() }
            val second = open()
            val archive = try {
                val db = second
                assertEquals(paused, db.guest().routineState(space).focus)
                assertEquals(2_000L, requireNotNull(db.guest().routineState(space).focus).elapsed(16_000))
                db.archive()
            } finally { second.close() }
            val destination = Room.inMemoryDatabaseBuilder(context, GuestDb::class.java).build()
            try {
                val restored = RestorePlan.parse(archive)
                restored.install(destination)
                assertEquals(listOf(habit), destination.guest().routineState(space).habits)
                assertEquals(paused, destination.guest().routineState(space).focus)
                assertTrue(runCatching { restored.install(destination) }.isFailure)
            } finally { destination.close() }
        } finally {
            context.deleteDatabase(filename)
        }
    }
}
