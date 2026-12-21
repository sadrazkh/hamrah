package hamrah

import hamrah.DueScopePreview.Request
import hamrah.DueScopePreview.Row
import hamrah.DueScopePreview.Scope
import hamrah.DueScopePreview.State
import org.junit.Assert.*
import org.junit.Test

class DueScopePreviewTest {
    private val rows = listOf(
        Row("one", State.OPEN, "1", "2026-04-02", "2026-04-01"),
        Row("two", State.PAID, "2", "2026-05-02"),
        Row("three", State.CANCELLED, "2", "2026-06-02"),
        Row("four", State.OPEN, "1", "2026-07-02"),
    )

    @Test fun labelsBilingualReviewAndOnlySelectsOpenSlots() {
        val empty = DueScopePreview.show(rows, rows, Request.Cancel(Scope.None), false)
        assertEquals(listOf("Open", "Paid", "Cancelled", "Open"), empty.rows.map { it.status })
        assertEquals(listOf("one", "four"), empty.selectableIds)
        assertTrue(empty.selectedIds.isEmpty())
        assertFalse(empty.canConfirm)

        val selected = DueScopePreview.show(rows, rows, Request.Cancel(Scope.Selected("one")), true)
        assertEquals("لغو سررسید", selected.actionLabel)
        assertEquals(listOf("باز", "پرداخت‌شده", "لغوشده", "باز"), selected.rows.map { it.status })
        assertEquals(listOf("one"), selected.selectedIds)
        assertTrue(selected.canConfirm)
        assertFalse(DueScopePreview.show(rows, rows, Request.Cancel(Scope.Selected("two")), true).canConfirm)
    }

    @Test fun retainsOriginalCurrentAndProposedDatesForOneExplicitDeferral() {
        val scope = Scope.Selected("one")
        val preview = DueScopePreview.show(rows, rows, Request.Defer(scope, "2026-04-08"), false)
        val card = preview.rows.first()
        assertEquals("2026-04-01", card.originalDay)
        assertEquals("2026-04-02", card.currentDay)
        assertEquals("2026-04-08", card.proposedDay)
        assertTrue(preview.rows.drop(1).all { it.proposedDay == null })
        assertTrue(preview.canConfirm)
        for (invalid in listOf(null, "2026-02-29", "2026-04-02", "2026-04-01", "2201-01-01")) {
            assertFalse(DueScopePreview.show(rows, rows, Request.Defer(scope, invalid), false).canConfirm)
        }
    }

    @Test fun usesOnlyTheExplicitFutureScopeAndKeepsClosedSiblings() {
        val future = Scope.Future(listOf("four", "two", "one", "three"))
        val preview = DueScopePreview.show(rows, rows, Request.Cancel(future), false)
        assertEquals("Future open slots", preview.scopeLabel)
        assertTrue(preview.canConfirm)
        assertEquals(listOf("one", "four"), preview.selectedIds)
        assertEquals(rows.map { it.id }, preview.rows.map { it.id })
        for (invalid in listOf(emptyList(), listOf("two"), listOf("one", "missing"), listOf("one", "one"))) {
            assertFalse(DueScopePreview.show(rows, rows, Request.Cancel(Scope.Future(invalid)), false).canConfirm)
        }
    }

    @Test fun stalePreviewPreservesSelectionsAndAllReviewedRows() {
        val request = Request.Defer(Scope.Selected("one"), "2026-04-08")
        val preview = DueScopePreview.show(rows, rows, request, false)
        for (current in listOf(
            rows.map { if (it.id == "two") it.copy(version = "3") else it },
            rows.map { if (it.id == "one") it.copy(state = State.PAID, version = "2") else it },
            rows.dropLast(1),
            rows + rows.first(),
        )) {
            assertEquals(preview.copy(stale = true, canConfirm = false), DueScopePreview.show(rows, current, request, false))
        }
    }
}
