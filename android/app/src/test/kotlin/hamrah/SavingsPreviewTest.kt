package hamrah

import hamrah.SavingsPreview.View
import hamrah.finance.UnitOfMoney
import org.junit.Assert.*
import org.junit.Test

class SavingsPreviewTest {
    private val base = SavingsPreview.Snapshot("1000000", "300000")

    private fun show(
        snapshot: SavingsPreview.Snapshot = base,
        fa: Boolean = false,
        unit: UnitOfMoney = UnitOfMoney.RIAL,
    ) = SavingsPreview.display(snapshot, fa, unit)

    @Test fun displaysBilingualTargetProgressAndRemaining() {
        assertEquals(View.Visible(false, "1,000,000 rials", "300,000 rials", "700,000 rials", true), show())
        assertEquals(View.Visible(false, "۱۰۰٬۰۰۰ تومان", "۳۰٬۰۰۰ تومان", "۷۰٬۰۰۰ تومان", true),
            show(fa = true, unit = UnitOfMoney.TOMAN))
        assertEquals("۷۰۰٬۰۰۰ ریال", (show(fa = true) as View.Visible).remaining)
    }

    @Test fun retainsOddRialsAndPrecisionBeyondTheSafeJavascriptInteger() {
        val snapshot = base.copy(targetIrr = "90071992547409930", postedIrr = "9007199254740993")
        assertEquals(View.Visible(false, "9,007,199,254,740,993 tomans", "9,007,199,254,740,993 rials",
            "81,064,793,292,668,937 rials", true), show(snapshot, unit = UnitOfMoney.TOMAN))
        val negative = show(base.copy(postedIrr = "-1"), unit = UnitOfMoney.TOMAN) as View.Visible
        assertEquals("-1 rials", negative.posted)
        assertEquals("1,000,001 rials", negative.remaining)
    }

    @Test fun hidesAmountsAndConfirmation() {
        assertSame(View.Hidden, show(base.copy(hidden = true)))
        assertFalse(View.Hidden.canConfirm)
    }

    @Test fun showsZeroRemainingAtAndBeyondTargetAndKeepsStalePreview() {
        for (posted in listOf("1000000", "1200000")) {
            val current = base.copy(postedIrr = posted)
            val shown = show(current) as View.Visible
            assertTrue(shown.reached)
            assertEquals("0 rials", shown.remaining)
            assertTrue(shown.canConfirm)
            assertEquals(shown.copy(canConfirm = false), show(current.copy(allocationStale = true)))
        }
        val visible = show() as View.Visible
        assertEquals(visible.copy(canConfirm = false), show(base.copy(allocationStale = true)))
    }

    @Test fun rejectsNoncanonicalRialsAndOutOfRangeTargets() {
        for (target in listOf("0", "-1", "04", "1.1", "1e5", "9223372036854775808")) {
            assertThrows(IllegalArgumentException::class.java) { show(base.copy(targetIrr = target)) }
        }
        for (posted in listOf("-0", "1.5", "1e8", " 9", "9\n")) {
            assertThrows(IllegalArgumentException::class.java) { show(base.copy(postedIrr = posted)) }
        }
    }
}
