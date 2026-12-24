package hamrah

import android.Manifest
import android.app.AlarmManager
import android.app.Application
import androidx.core.content.edit
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.backup.RestorePlan
import hamrah.backup.archive
import hamrah.planning.parsePlan
import hamrah.protection.control
import hamrah.protection.reloadGuestAlerts
import hamrah.protection.setGuestAlerts
import hamrah.storage.*
import hamrah.sync.selection
import hamrah.ui.reminderNote
import hamrah.ui.withinLimit
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf

@RunWith(AndroidJUnit4::class)
class TaskEditTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private fun database() = Room.inMemoryDatabaseBuilder(app, GuestDb::class.java).build()
    private fun plan(title: String, day: String, time: String = "") = requireNotNull(parsePlan(title, day, time))

    private suspend fun GuestDb.task(title: String, day: String, time: String? = null): String {
        val task = Task(newId(), title, "Asia/Tehran")
        guest().addTask(task)
        guest().addOccurrence(Occurrence(newId(), task.id, "once", day, time, false))
        return task.id
    }

    @Test fun titleDayAndTimeChangeInPlace() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            val id = db.task("Call Sra", "2027-01-15", "09:00")
            db.task("Other", "2027-01-15")
            val shown = store.home().tasks.first { it.title == "Call Sra" }
            assertEquals(Outcome.SAVED, store.editTask(shown, plan(" Call Sara ", "۱۴۰۵/۱۰/۲۶", "۹:۳۰")))
            assertEquals(Task(id, "Call Sara", "Asia/Tehran"), db.guest().tasks().first { it.id == id })
            val moved = store.home().tasks.first { it.title == "Call Sara" }
            assertEquals(shown.copy(title = "Call Sara", day = "2027-01-16", time = "09:30"), moved)
            assertEquals("Other", store.home().tasks.first { it.id != shown.id }.title)
            // A second form opened on the old row must not overwrite the newer edit.
            assertEquals(Outcome.STALE, store.editTask(shown, plan("Late", "2027-02-01")))
            assertEquals(Outcome.STALE, store.deleteTask(shown))
            store.markTask(moved.id, true)
            assertEquals(Outcome.SAVED, store.editTask(moved.copy(done = true), plan("Call Sara", "2027-01-16")))
            val last = store.home().tasks.first { it.id == shown.id }
            assertTrue(last.done)
            assertNull(last.time)
            RestorePlan.parse(db.archive())
        } finally { db.close() }
        Unit
    }

    @Test fun aDeletedTaskLeavesItsProjectAndTheNextBackup() = runBlocking {
        val source = database()
        val db = database()
        try {
            GuestStore(source).home()
            val gone = source.task("Gone", "2027-01-15")
            val kept = source.task("Kept", "2027-01-15")
            val snapshot = source.archive().put("projects", JSONArray().put(JSONObject().put("id", newId()).put("title", "Study")
                .put("archived", false).put("start", JSONObject.NULL).put("deadline", JSONObject.NULL)
                .put("taskIds", JSONArray(listOf(gone, kept))).put("goals", JSONArray())))
            RestorePlan.parse(snapshot).install(db)
            val store = GuestStore(db)
            assertEquals(Outcome.SAVED, store.deleteTask(store.home().tasks.first { it.title == "Gone" }))
            assertEquals(listOf("Kept"), store.home().tasks.map { it.title })
            assertEquals(1, db.guest().occurrences().size)
            val archive = db.archive()
            assertEquals("[\"$kept\"]", archive.getJSONArray("projects").getJSONObject(0).getJSONArray("taskIds").toString())
            assertEquals(1, RestorePlan.parse(archive).taskCount)
        } finally { source.close(); db.close() }
    }

    @Test fun reminderFollowsAMoveAndDisappearsWithTheTask() = runBlocking {
        val db = database()
        val alarms = shadowOf(requireNotNull(app.getSystemService(AlarmManager::class.java)))
        val soon = ZonedDateTime.now(ZoneId.of("Asia/Tehran")).plusHours(2).withSecond(0).withNano(0)
        val later = soon.plusDays(3)
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        try {
            val store = GuestStore(db)
            store.home()
            db.task("Visit", soon.toLocalDate().toString(), soon.toLocalTime().toString())
            app.setGuestAlerts(db, LocalTime.of(9, 0))
            assertEquals(soon.toInstant().toEpochMilli(), alarms.scheduledAlarms.single().triggerAtMs)
            store.editTask(store.home().tasks.single(), plan("Visit", later.toLocalDate().toString(), later.toLocalTime().toString()))
            app.reloadGuestAlerts(db)
            assertEquals(later.toInstant().toEpochMilli(), alarms.scheduledAlarms.single().triggerAtMs)
            assertEquals(Outcome.SAVED, store.deleteTask(store.home().tasks.single()))
            app.reloadGuestAlerts(db)
            assertTrue(alarms.scheduledAlarms.isEmpty())
        } finally {
            db.close()
            app.control.edit { clear() }
        }
    }

    @Test fun aChangedTaskNeedsANewTransferReview() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            db.task("First", "2027-01-15")
            val queue = JSONObject().put("tasks", true).put("money", false).put("operations", JSONObject())
            val ids = List(3) { newId() }
            val before = db.selection(ids[0], ids[1], ids[2], 0, JSONObject(), queue, true).manifest.previewJson
            store.editTask(store.home().tasks.single(), plan("Second", "2027-01-15"))
            assertNotEquals(before, db.selection(ids[0], ids[1], ids[2], 0, JSONObject(), queue, false).manifest.previewJson)
        } finally { db.close() }
    }

    @Test fun theFormSaysWhatTheReminderWillDo() {
        val now = ZonedDateTime.parse("2026-12-26T12:00:00+03:30[Asia/Tehran]")
        val nine = LocalTime.of(9, 0)
        assertTrue(reminderNote(plan("Call", "2026-12-27", "10:15"), nine, now, false).endsWith(" · 10:15"))
        assertTrue(reminderNote(plan("Call", "2026-12-27"), nine, now, true).endsWith(" · 09:00"))
        assertEquals("The reminder time has passed. No notification will come.",
            reminderNote(plan("Call", "2026-12-26", "12:00"), nine, now, false))
        assertTrue(reminderNote(plan("Call", "2026-12-27"), null, now, false).startsWith("Reminders are off"))
        assertTrue(withinLimit("x".repeat(299), "x".repeat(300), 240))
        assertFalse(withinLimit("x".repeat(241), "x".repeat(240), 240))
    }
}
