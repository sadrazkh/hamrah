package hamrah

import android.content.Context
import androidx.core.content.edit
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.bank.*
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ReceiverTest {
    @Test fun localReviewIsOptInAndExactResendsStayDismissed() {
        val prefs = ApplicationProvider.getApplicationContext<Context>().smsPrefs()
        prefs.edit { clear() }
        val now = Instant.parse("2026-12-20T08:30:00Z").toEpochMilli()
        val day = "2026-12-20"
        fun receive(sender: String = "Sample", stamp: Long = now, text: String = "خرید اینترنتی ۱۲۰۰۰ تومان") =
            enqueueDebit(prefs, sender, stamp, text, now)
        receive()
        assertTrue(prefs.all.isEmpty())
        prefs.edit { putString("sender", "Sample") }
        receive("Other")
        receive(stamp = now - 86400000)
        receive(text = "OTP: 1234")
        assertTrue(pending(prefs, day).isEmpty())
        receive()
        receive()
        val (key, amount) = pending(prefs, day).single()
        assertEquals(120000L, amount)
        assertFalse(prefs.all.toString().contains("خرید"))
        // An interrupted review leaves the durable item untouched and still deduplicates replay.
        assertEquals(key to amount, pending(ApplicationProvider.getApplicationContext<Context>().smsPrefs(), day).single())
        assertFalse(finishDebitReview(prefs, key, amount + 10, day, true, now))
        assertFalse(finishDebitReview(prefs, key, amount, day, false, now))
        assertFalse(finishDebitReview(prefs, key, amount, day, true, now + 86_400_000))
        assertEquals(key to amount, pending(prefs, day).single())
        assertTrue(finishDebitReview(prefs, key, amount, day, true, now))
        assertFalse(finishDebitReview(prefs, key, amount, day, true, now))
        receive()
        receive(text = "برداشت از کارت؛ مبلغ: ۱۲۰٬۰۰۰ ریال؛ مانده: ۴۰۰ ریال")
        receive(stamp = now + 1, text = "خرید: ۱۲۰۰۰ تومان | برداشت: ۱۲۰۰۰ تومان")
        assertTrue(pending(prefs, day).isEmpty())
        receive(stamp = now + 1, text = "خرید از پایانه فروش: ۱۲۰۰۰ تومان | مانده: ۴۰۰ ریال")
        val (distinctKey, distinctAmount) = pending(prefs, day).single()
        assertEquals(120000L, distinctAmount)
        prefs.edit { clear() }
        assertFalse(finishDebitReview(prefs, distinctKey, distinctAmount, day, true, now))
        receive(stamp = now + 1)
        assertTrue(prefs.all.isEmpty())
    }
}
