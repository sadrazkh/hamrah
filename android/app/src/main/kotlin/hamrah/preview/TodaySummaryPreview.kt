package hamrah.preview

import hamrah.finance.UnitOfMoney
import java.math.BigInteger
import java.text.NumberFormat
import java.util.Locale

/** Detached presentation of values already projected for one workspace day. */
internal object TodaySummaryPreview {
    data class Snapshot(
        val workspaceDay: String,
        val due: Int,
        val overdue: Int,
        val slots: Int,
        val readyDrafts: Int,
        val incompleteDrafts: Int,
        val outstandingIrr: String?,
        val todayNetIrr: String?,
        val periodNetIrr: String?,
        val partial: Boolean,
        val offline: Boolean,
    )

    data class Row(val label: String, val value: String)

    data class View(
        val title: String,
        val rightToLeft: Boolean,
        val indicators: List<String>,
        val rows: List<Row>,
    )

    fun display(summary: Snapshot?, fa: Boolean, unit: UnitOfMoney, hidden: Boolean = false): View? {
        if (hidden || summary == null) return null

        val formatter = NumberFormat.getIntegerInstance(if (fa) Locale.forLanguageTag("fa-IR") else Locale.ENGLISH)
        fun text(en: String, persian: String) = if (fa) persian else en
        fun count(value: Int) = formatter.format(value.toLong())
        fun amount(value: String?): String {
            val rials = value?.toBigInteger() ?: return text("Unavailable", "در دسترس نیست")
            val showToman = unit == UnitOfMoney.TOMAN && rials.remainder(BigInteger.TEN) == BigInteger.ZERO
            val displayed = if (showToman) rials / BigInteger.TEN else rials
            val suffix = if (showToman) text("tomans", "تومان") else text("rials", "ریال")
            return formatter.format(displayed) + " " + suffix
        }

        // Preserve the supplied calendar day and localize its digits only.
        val day = if (fa) summary.workspaceDay.map { if (it in '0'..'9') '۰' + (it - '0') else it }
            .joinToString("") else summary.workspaceDay
        return View(
            title = text("Today summary", "خلاصهٔ امروز"),
            rightToLeft = fa,
            indicators = buildList {
                if (summary.partial) add(text("Summary is incomplete", "خلاصه هنوز کامل نیست"))
                if (summary.offline) add(text("Offline", "آفلاین"))
            },
            rows = listOf(
                Row(text("Workspace day", "تاریخ فضای کاری"), day),
                Row(text("Due tasks", "کارهای موعد امروز"), count(summary.due)),
                Row(text("Overdue tasks", "کارهای عقب‌افتاده"), count(summary.overdue)),
                Row(text("Open payment slots", "سررسیدهای باز"), count(summary.slots)),
                Row(text("Ready drafts", "پیش‌نویس‌های آماده"), count(summary.readyDrafts)),
                Row(text("Incomplete drafts", "پیش‌نویس‌های ناقص"), count(summary.incompleteDrafts)),
                Row(text("Outstanding amount", "مبلغ باقی‌مانده"), amount(summary.outstandingIrr)),
                Row(text("Today’s net expenses", "خالص هزینه‌های امروز"), amount(summary.todayNetIrr)),
                Row(text("Period net expenses", "خالص هزینه‌های دوره"), amount(summary.periodNetIrr)),
            ),
        )
    }
}
