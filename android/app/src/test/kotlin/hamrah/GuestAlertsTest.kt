package hamrah

import android.Manifest
import android.app.AlarmManager
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import androidx.core.content.edit
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.protection.*
import hamrah.storage.*
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf

@RunWith(AndroidJUnit4::class)
class GuestAlertsTest {
    private val nine = LocalTime.of(9, 0)
    private val hour = 3_600_000L
    // 2027-01-01 09:00 in Tehran.
    private val morning = Instant.parse("2027-01-01T05:30:00Z").toEpochMilli()

    private fun task(id: String, day: String, time: String? = null, done: Boolean = false) =
        Occurrence(id, "task-$id", "once", day, time, done)

    private fun payment(id: String, day: String, paid: String? = null, cancelled: Boolean = false) =
        DueSlot(id, "plan", "Synthetic rent", DueKind.RENT, 420000, day, 1, 1, paid, cancelled)

    @Test fun timedTasksKeepTheirTimeAndOtherOpenItemsUseTheChosenTime() {
        val list = guestTriggers(
            listOf(task("timed", "2027-01-01", "17:30"), task("plain", "2027-01-01"), task("done", "2027-01-01", done = true)),
            listOf(payment("rent", "2027-01-01"), payment("paid", "2027-01-01", paid = "entry"),
                payment("cancelled", "2027-01-01", cancelled = true), payment("broken", "2027-13-01")), nine)
        assertEquals(listOf("plain", "rent", "timed"), list.map { it.key.substringBefore('/') })
        assertEquals(listOf(morning, morning, morning + 8 * hour + hour / 2), list.map(GuestTrigger::at))
        assertEquals(listOf(false, true, false), list.map(GuestTrigger::payment))
    }

    @Test fun aWaitingReminderSurvivesALateAlarmButARecordSavedLateStaysSilent() {
        val list = guestTriggers(listOf(task("a", "2027-01-01")), listOf(payment("b", "2027-01-02")), nine)
        val before = evaluateGuestAlerts(list, emptySet(), emptySet(), morning - 1)
        assertFalse(before.fresh)
        assertEquals(morning, before.next)
        assertEquals(2, before.armed.size)
        // The phone was off for three hours. The alarm must not be lost.
        val late = evaluateGuestAlerts(list, before.armed, emptySet(), morning + 3 * hour)
        assertTrue(late.fresh)
        assertEquals(listOf("a"), late.current.map { it.key.substringBefore('/') })
        assertEquals(morning + 24 * hour, late.next)
        val repeated = evaluateGuestAlerts(list, late.armed, late.current.map(GuestTrigger::key).toSet(), morning + 3 * hour)
        assertFalse(repeated.fresh)
        assertEquals(1, repeated.current.size)
        // Saved at noon for nine o'clock of the same day: nothing was waiting.
        assertFalse(evaluateGuestAlerts(list, emptySet(), emptySet(), morning + 3 * hour).fresh)
        assertFalse(evaluateGuestAlerts(list, before.armed, emptySet(), morning + 12 * hour).fresh)
    }

    @Test fun textCountsItemsWithoutNamingThem() {
        assertEquals("۲ کار و ۱ سررسید برای بررسی دارید.", guestAlertText(2, 1, true))
        assertEquals("1 task and 2 payments to review.", guestAlertText(1, 2, false))
        assertEquals("1 payment to review.", guestAlertText(0, 1, false))
    }

    @Test fun alarmShowsAGenericNoticeAndCompletionClearsIt() {
        val context = ApplicationProvider.getApplicationContext<Application>()
        val notices = requireNotNull(context.getSystemService(NotificationManager::class.java))
        val alarms = shadowOf(requireNotNull(context.getSystemService(AlarmManager::class.java)))
        val db = Room.inMemoryDatabaseBuilder(context, GuestDb::class.java).allowMainThreadQueries().build()
        val zone = ZoneId.of("Asia/Tehran")
        val soon = Instant.now().atZone(zone).plusHours(2).withSecond(0).withNano(0)
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        try {
            runBlocking {
                db.guest().addTask(Task("t", "Private doctor visit", zone.id))
                db.guest().addOccurrence(Occurrence("o", "t", "once", soon.toLocalDate().toString(),
                    soon.toLocalTime().toString(), false))
                context.reloadGuestAlerts(db)
                assertTrue(alarms.scheduledAlarms.isEmpty())

                context.setGuestAlerts(db, nine)
                assertEquals(soon.toInstant().toEpochMilli(), alarms.scheduledAlarms.single().triggerAtMs)
                assertTrue(notices.activeNotifications.isEmpty())

                // Make the waiting trigger due without moving the wall clock.
                val past = Instant.now().atZone(zone).minusMinutes(5).withSecond(0).withNano(0)
                val at = past.toInstant().toEpochMilli()
                db.openHelper.writableDatabase.execSQL("UPDATE occurrence SET day = ?, time = ?",
                    arrayOf(past.toLocalDate().toString(), past.toLocalTime().toString()))
                context.control.edit { putStringSet("guestAlertArmed", setOf("o/$at")) }
                context.reloadGuestAlerts(db)
                val notice = notices.activeNotifications.single().notification
                assertEquals(Notification.VISIBILITY_SECRET, notice.visibility)
                assertEquals("۱ کار برای بررسی دارید.", notice.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
                assertTrue(alarms.scheduledAlarms.isEmpty())
                db.guest().mark("o", true)
                context.reloadGuestAlerts(db)
                assertTrue(notices.activeNotifications.isEmpty())

                db.guest().addOccurrence(Occurrence("later", "t", "next", soon.toLocalDate().plusDays(1).toString(), null, false))
                context.reloadGuestAlerts(db)
                assertEquals(1, alarms.scheduledAlarms.size)
                context.setGuestAlerts(db, null)
                assertTrue(alarms.scheduledAlarms.isEmpty())
                assertFalse(context.control.contains(GUEST_TIME))
                shadowOf(context).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
                assertThrows(IllegalStateException::class.java) { runBlocking { context.setGuestAlerts(db, nine) } }
                assertFalse(context.control.contains(GUEST_TIME))
            }
        } finally {
            db.close()
            context.control.edit { clear() }
            notices.cancelAll()
        }
    }
}
