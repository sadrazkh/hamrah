package hamrah

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import androidx.core.content.edit
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.protection.*
import hamrah.sync.CloudState
import java.time.Instant
import java.time.LocalTime
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf

@RunWith(AndroidJUnit4::class)
class DueAlertsTest {
    private val boundary = Instant.parse("2026-12-31T20:35:00Z").toEpochMilli()
    private val clock = LocalTime.of(0, 5)

    private fun root(expires: Long): JSONObject = JSONObject().put("session", JSONObject()
        .put("origin", "https://example.invalid").put("userId", "owner").put("workspace", "space")
        .put("refreshToken", "synthetic").put("expiresAt", Instant.ofEpochMilli(expires).toString()))
        .put("replica", JSONObject().put("due_slot", JSONObject()))

    private fun JSONObject.add(id: String, day: String, state: String = "open", version: String = "1") {
        getJSONObject("replica").getJSONObject("due_slot").put(id, JSONObject()
            .put("state", state).put("_version", version).put("dueDay", day)
            .put("title", "Private rent").put("amount", "42000"))
    }

    @Test fun alertUsesExplicitTehranTimeAndCoalescesOpenSlots() {
        assertEquals(clock, dueAlertTime("۰۰:۰۵"))
        assertEquals(clock, dueAlertTime("٠٠:٠٥"))
        assertNull(dueAlertTime("24:05"))
        assertNull(dueAlertTime("0:5"))
        val saved = root(boundary + 2 * 86400000)
        saved.add("installment", "2027-01-01")
        saved.add("rent", "2027-01-01", version = "2")
        saved.add("settled", "2027-01-01", "paid", "2")
        saved.add("cancelled", "2027-01-01", "cancelled", "2")
        saved.add("invalid", "invalid")
        saved.add("future", "2027-01-02")
        val earlier = dueTriggers(saved, clock, boundary - 1, 0)
        assertEquals(boundary, evaluateDueAlerts(earlier, emptySet(), boundary - 1).next)
        val eligible = dueTriggers(saved, clock, boundary, 0)
        val first = evaluateDueAlerts(eligible, emptySet(), boundary)
        assertEquals(2, first.unclaimed.size)
        assertEquals(boundary + 86400000, first.next)
        val currentKeys = first.current.mapTo(mutableSetOf(), DueTrigger::key)
        assertTrue(evaluateDueAlerts(eligible, currentKeys, boundary).unclaimed.isEmpty())
        assertEquals(2, dueTriggers(saved, clock, boundary + 43199999, 0).count { it.at == boundary })
        assertEquals(0, dueTriggers(saved, clock, boundary + 43200000, 0).count { it.at == boundary })
        assertEquals(0, dueTriggers(saved, clock, boundary, boundary + 1).count { it.at == boundary })
        saved.getJSONObject("session").remove("refreshToken")
        assertTrue(dueTriggers(saved, clock, boundary, 0).isEmpty())
        val expired = root(boundary).apply { add("expired", "2027-01-01") }
        assertTrue(dueTriggers(expired, clock, boundary, 0).isEmpty())
    }

    @Test fun systemNotificationIsGenericAndSettlementOrSignOutClearsIt() {
        val context = ApplicationProvider.getApplicationContext<Application>()
        val prefs = context.control
        val notices = requireNotNull(context.getSystemService(NotificationManager::class.java))
        val now = System.currentTimeMillis()
        val date = Instant.ofEpochMilli(now).atZone(java.time.ZoneId.of("Asia/Tehran")).minusMinutes(1)
        val saved = root(now + 600000)
        val owner = requireNotNull(CloudState(origin = "https://example.invalid", ownerId = "owner",
            workspaceId = "space").identity())
        saved.add("rent-secret-id", date.toLocalDate().toString())
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        try {
            prefs.edit { putString(DUE_OWNER, owner).putString(DUE_TIME, date.toLocalTime().withSecond(0).withNano(0).toString())
                .putLong("dueAlertStart", now - 900000) }
            context.scheduleDueAlerts(saved)
            val notice = notices.activeNotifications.single().notification
            assertEquals(Notification.VISIBILITY_SECRET, notice.visibility)
            val body = notice.extras.getCharSequence(Notification.EXTRA_TEXT).toString()
            assertFalse(body.contains("42000") || body.contains("rent"))
            notices.cancelAll()
            context.scheduleDueAlerts(saved)
            assertTrue(notices.activeNotifications.isEmpty())
            saved.add("rent-secret-id", date.toLocalDate().toString(), version = "2")
            context.scheduleDueAlerts(saved)
            assertEquals(1, notices.activeNotifications.size)
            saved.add("rent-secret-id", date.toLocalDate().toString(), "paid", "2")
            context.scheduleDueAlerts(saved)
            assertTrue(notices.activeNotifications.isEmpty())
            shadowOf(context).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
            context.scheduleDueAlerts(saved)
            assertFalse(prefs.contains(DUE_OWNER))
            prefs.edit { putString(DUE_OWNER, owner).putString(DUE_TIME, "00:05") }
            context.scheduleDueAlerts(JSONObject())
            assertFalse(prefs.contains(DUE_OWNER))
        } finally {
            prefs.edit { clear() }
            notices.cancelAll()
        }
    }
}
