package hamrah

import hamrah.finance.UnitOfMoney
import hamrah.preview.TodaySummaryPreview
import hamrah.preview.TodaySummaryPreview.Snapshot
import org.junit.Assert.*
import org.junit.Test

class TodaySummaryPreviewTest {
    // Completed draft-read expectation in tests/fixtures/today_summary.json.
    private val summary = Snapshot(
        workspaceDay = "2026-03-21",
        due = 2,
        overdue = 1,
        slots = 1,
        readyDrafts = 1,
        incompleteDrafts = 1,
        outstandingIrr = "130001",
        todayNetIrr = "0",
        periodNetIrr = "9007199254740993",
        partial = false,
        offline = false,
    )

    @Test fun englishKeepsEveryProjectedRowAndPreservesExactRialAmounts() {
        val view = requireNotNull(TodaySummaryPreview.display(summary, fa = false, UnitOfMoney.TOMAN))
        assertEquals("Today summary", view.title)
        assertFalse(view.rightToLeft)
        assertTrue(view.indicators.isEmpty())
        assertEquals(
            listOf(
                "Workspace day" to "2026-03-21",
                "Due tasks" to "2",
                "Overdue tasks" to "1",
                "Open payment slots" to "1",
                "Ready drafts" to "1",
                "Incomplete drafts" to "1",
                "Outstanding amount" to "130,001 rials",
                "Today’s net expenses" to "0 tomans",
                "Period net expenses" to "9,007,199,254,740,993 rials",
            ),
            view.rows.map { it.label to it.value },
        )
    }

    @Test fun persianLocalizesDateCountsExactMoneyAndIndependentIndicators() {
        val projected = summary.copy(due = 1234, todayNetIrr = "-120", partial = true, offline = true)
        val view = requireNotNull(TodaySummaryPreview.display(projected, fa = true, UnitOfMoney.TOMAN))
        assertEquals("خلاصهٔ امروز", view.title)
        assertTrue(view.rightToLeft)
        assertEquals(listOf("خلاصه هنوز کامل نیست", "آفلاین"), view.indicators)
        val rows = view.rows.associate { it.label to it.value }
        assertEquals("۲۰۲۶-۰۳-۲۱", rows["تاریخ فضای کاری"])
        assertEquals("۱٬۲۳۴", rows["کارهای موعد امروز"])
        assertTrue(rows.getValue("خالص هزینه‌های امروز").endsWith("۱۲ تومان"))
        assertEquals("۹٬۰۰۷٬۱۹۹٬۲۵۴٬۷۴۰٬۹۹۳ ریال", rows["خالص هزینه‌های دوره"])
        assertEquals(listOf("Offline"), TodaySummaryPreview.display(
            summary.copy(offline = true), fa = false, UnitOfMoney.RIAL,
        )?.indicators)
    }

    @Test fun missingAmountsStayDistinctFromZeroAndRialPreferenceIsRespected() {
        val projected = summary.copy(outstandingIrr = null, periodNetIrr = "-120", partial = true)
        val view = requireNotNull(TodaySummaryPreview.display(projected, fa = false, UnitOfMoney.RIAL))
        assertEquals(listOf("Summary is incomplete"), view.indicators)
        val rows = view.rows.associate { it.label to it.value }
        assertEquals("Unavailable", rows["Outstanding amount"])
        assertEquals("0 rials", rows["Today’s net expenses"])
        assertEquals("-120 rials", rows["Period net expenses"])
        val persian = requireNotNull(TodaySummaryPreview.display(projected, fa = true, UnitOfMoney.RIAL))
        assertTrue(persian.rows.any { it.label == "مبلغ باقی‌مانده" && it.value == "در دسترس نیست" })
    }

    @Test fun hiddenAndAbsentSummariesExposeNoRows() {
        assertNull(TodaySummaryPreview.display(summary, fa = false, UnitOfMoney.TOMAN, hidden = true))
        assertNull(TodaySummaryPreview.display(null, fa = true, UnitOfMoney.RIAL))
    }
}
