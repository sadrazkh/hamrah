package hamrah

import hamrah.preview.*
import org.junit.Assert.*
import org.junit.Test

class AssistantChangePreviewTest {
    private fun text(en: String, fa: String) = ChangeText(en, fa)
    private val today = ChangeCandidate(
        "task-today", "3", text("Call", "تماس"),
        ChangeDetail.Task("2026-03-20", text("09:00", "۰۹:۰۰"), text("Trashed", "به زباله‌دان")),
    )
    private val tomorrow = today.copy(id = "task-tomorrow", version = "1",
        detail = ChangeDetail.Task("2026-03-21", text("10:00", "۱۰:۰۰"), text("Trashed", "به زباله‌دان")))
    private val time = ChangeCandidate(
        "draft-time", "2", text("Call draft", "پیش‌نویس تماس"),
        ChangeDetail.MissingTime(text("Unscheduled", "بدون زمان"), text("8 am or 8 pm?", "۸ صبح یا ۸ شب؟")),
    )
    private val dismissal = ChangeCandidate(
        "draft-expense", "1", text("Expense draft", "پیش‌نویس هزینه"),
        ChangeDetail.Dismissal(text("Open draft", "پیش‌نویس باز"),
            text("Dismissed draft", "پیش‌نویس کنارگذاشته‌شده")),
    )
    private val coffee = ChangeCandidate(
        "entry-cafe", "4", text("Coffee", "قهوه"),
        ChangeDetail.Correction("2026-03-19", ChangeAmount("200000", ChangeUnit.TOMAN),
            ChangeAmount("250000", ChangeUnit.TOMAN), text("Review the balance warning.", "هشدار موجودی را بررسی کنید.")),
    )
    private val scope = ChangeScope("synthetic-one", listOf(today, tomorrow, time, dismissal, coffee))
    private fun initial() = ChangeSelection(scope.workspace)
    private fun toggle(state: ChangeSelection, row: ChangeCandidate) =
        reduceChangeSelection(state, scope, ChangeIntent.Toggle(row.id, row.version))

    @Test fun bilingualDisplaysPreserveDatesUnitsAndWarnings() {
        val english = presentAssistantChanges(initial(), scope, ChangeLanguage.EN)
        assertEquals(listOf("Call", "Call"), english.take(2).map { it.title })
        assertEquals(listOf("Date 2026-03-20", "Date 2026-03-21"), english.take(2).map { it.lines[1] })
        assertEquals("8 am or 8 pm?", english[2].lines.last())
        assertFalse(english[2].selectable)
        assertEquals("After Dismissed draft", english[3].lines.last())
        assertEquals(listOf("Version 4", "Original day 2026-03-19", "Before 200000 toman",
            "After 250000 toman", "Review the balance warning."), english[4].lines)

        val persian = presentAssistantChanges(initial(), scope, ChangeLanguage.FA)
        assertEquals(listOf("تماس", "تماس"), persian.take(2).map { it.title })
        assertEquals("۸ صبح یا ۸ شب؟", persian[2].lines.last())
        assertEquals(listOf("نسخه 4", "روز اصلی 2026-03-19", "قبل 200000 تومان",
            "بعد 250000 تومان", "هشدار موجودی را بررسی کنید."), persian[4].lines)
    }

    @Test fun twoExactChoicesAndCancellationPreserveOtherDrafts() {
        val one = toggle(initial(), today)
        val two = toggle(one, dismissal)
        assertEquals(listOf(ChangeChoice(today.id, "3"), ChangeChoice(dismissal.id, "1")), two.selected)
        assertSame(two, toggle(two, tomorrow))
        assertEquals(listOf(ChangeChoice(today.id, "3")), toggle(two, dismissal).selected)
        val cancelled = reduceChangeSelection(two, scope, ChangeIntent.Cancel)
        assertEquals(emptyList<ChangeChoice>(), cancelled.selected)
        assertEquals(listOf(today, tomorrow, time, dismissal, coffee), scope.candidates)
        assertEquals(5, presentAssistantChanges(cancelled, scope, ChangeLanguage.EN).size)
    }

    @Test fun rejectsStaleCallbacksAndResetsAfterVersionOrWorkspaceChange() {
        val initial = initial()
        assertSame(initial, toggle(initial, today.copy(version = "2")))
        assertSame(initial, toggle(initial, time))
        val selected = toggle(initial, today)
        val refreshed = scope.copy(candidates = listOf(today.copy(version = "4"), tomorrow, time, dismissal, coffee))
        assertFalse(presentAssistantChanges(selected, refreshed, ChangeLanguage.EN).first().selected)
        assertEquals(emptyList<ChangeChoice>(), reduceChangeSelection(selected, refreshed, ChangeIntent.Refresh).selected)
        val switched = reduceChangeSelection(selected, ChangeScope("synthetic-two", emptyList()), ChangeIntent.Refresh)
        assertEquals(ChangeSelection("synthetic-two"), switched)
        assertTrue(presentAssistantChanges(switched, scope, ChangeLanguage.EN).isEmpty())
    }
}
