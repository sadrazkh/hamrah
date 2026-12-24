package hamrah

import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE
import android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK
import android.view.accessibility.AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
import android.view.accessibility.AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
import android.view.accessibility.AccessibilityNodeInfo.ACTION_SET_TEXT
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import hamrah.storage.PersianMonths
import hamrah.sync.serverTime
import java.time.Instant
import java.time.LocalDate
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeFalse
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Android brings its own regular expressions, calendar and time parsing. A build machine cannot stand in for them. */
@RunWith(AndroidJUnit4::class)
class PhoneTest {
    @Before fun phoneOnly() { assumeFalse(Build.FINGERPRINT == "robolectric") }

    private fun AccessibilityNodeInfo.all(): List<AccessibilityNodeInfo> =
        listOf(this) + (0 until childCount).mapNotNull(::getChild).flatMap { it.all() }

    private fun screen() =
        InstrumentationRegistry.getInstrumentation().uiAutomation.rootInActiveWindow?.all().orEmpty()

    private fun AccessibilityNodeInfo.label() = (text ?: contentDescription)?.toString().orEmpty()

    /** Scrolls the largest list down and up again until the wanted node is composed, as a person would. */
    private fun <T : Any> await(what: String, find: (List<AccessibilityNodeInfo>) -> T?): T {
        val until = SystemClock.uptimeMillis() + 90_000
        var direction = ACTION_SCROLL_FORWARD
        while (SystemClock.uptimeMillis() < until) {
            val before = screen()
            find(before)?.let { return it }
            SystemClock.sleep(300)
            val nodes = screen()
            find(nodes)?.let { return it }
            val moved = nodes.filter { it.isScrollable }.maxByOrNull { node ->
                Rect().also(node::getBoundsInScreen).let { it.width() * it.height() }
            }?.performAction(direction)
            if (moved == false) direction =
                if (direction == ACTION_SCROLL_FORWARD) ACTION_SCROLL_BACKWARD else ACTION_SCROLL_FORWARD
        }
        throw AssertionError("Missing \"$what\" in ${screen().map { it.label() }.filter(String::isNotBlank)}")
    }

    private fun see(text: String) { await(text) { nodes -> nodes.firstOrNull { text in it.label() } } }

    private fun press(text: String) {
        val button = await(text) { nodes ->
            nodes.filter { it.label() == text }.firstNotNullOfOrNull { node ->
                generateSequence(node) { it.parent }.firstOrNull { it.isClickable && it.isEnabled }
            }
        }
        assertTrue(text, button.performAction(ACTION_CLICK))
    }

    @Test fun guestSectionsOpenAndSpokenIncomeIsRecorded() {
        // The saved title uses the digits that the amount reader produced.
        val title = "علی 500 هزار تومن بهم داد"
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            press("گفتار به متن")
            press("لغو")
            val message = await("message field") { nodes -> nodes.firstOrNull { it.isEditable } }
            assertTrue(message.performAction(ACTION_SET_TEXT,
                Bundle().apply { putCharSequence(ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "علی ۵۰۰ هزار تومن بهم داد") }))
            press("بررسی")
            press("ثبت درآمد")
            press("کارها")
            see("یادآوری روی همین گوشی")
            press("خریدها")
            see(title)
            see("۵۰۰٬۰۰۰ تومان")
            // These panels ask Android for files and permissions as soon as they are composed.
            see("پشتیبان و بازیابی")
            see("حریم خصوصی و زمان‌بندی")
            press("ابری")
            see("ساخت حساب")
            scenario.recreate()
            press("خریدها")
            see(title)
        }
    }

    @Test fun serverTimesAndPersianYearsAreRead() {
        val time = Instant.parse("2026-12-24T09:00:00.123456Z")
        assertEquals(time, serverTime("2026-12-24T09:00:00.123456+00:00"))
        assertEquals(time, serverTime("2026-12-24T12:30:00.123456+03:30"))
        assertEquals(time, serverTime("2026-12-24T09:00:00.123456Z"))
        val dues = JSONObject(javaClass.getResourceAsStream("/monthly-dues.json")!!.bufferedReader().use { it.readText() })
        val nowruz = dues.getJSONArray("nowruz")
        for (i in 0 until nowruz.length()) {
            val day = PersianMonths.date(LocalDate.parse(nowruz.getString(i)))
            assertEquals(nowruz.getString(i), listOf(dues.getInt("nowruzFrom") + i, 1, 1), listOf(day.year, day.month, day.day))
        }
    }
}
