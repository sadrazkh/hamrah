package hamrah

import hamrah.WritingConflictPreview.ChecklistItem
import hamrah.WritingConflictPreview.Head
import hamrah.WritingConflictPreview.Language
import hamrah.WritingConflictPreview.Presentation
import hamrah.WritingConflictPreview.Review
import hamrah.WritingConflictPreview.Status
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class WritingConflictPreviewTest {
    private val now = Instant.parse("2026-03-16T08:00:00Z")
    private val draft = "Unsent synthetic edit"
    private val heads = listOf(Head("Synthetic first choice", "First content"),
        Head("نسخهٔ دوم", "متن آزمایشی فارسی"))
    private val items = listOf(ChecklistItem("first", 1, "First item", false),
        ChecklistItem("second", 6, "دوم", true))

    private fun review(version: Long = 2, expiry: Instant? = now.plusSeconds(60)) =
        Review(version, heads, items, draft, expiry)

    @Test fun keepsBothHeadsSelectableWithoutReplacingTheDraft() {
        val review = review()
        val initial = WritingConflictPreview.present(review, Language.English, now, open = true, locked = false)
        val active = initial as Presentation.Editor
        assertEquals("Review versions", active.heading)
        assertNull(active.selectedHead)
        assertEquals(heads, active.heads)
        assertEquals(draft, active.draft)
        val persian = WritingConflictPreview.present(review, Language.Persian, now,
            open = true, locked = false, selectedHead = 1) as Presentation.Editor
        assertEquals("نسخه‌ها را بررسی کنید", persian.heading)
        assertEquals(1, persian.selectedHead)
        assertEquals(draft, persian.draft)
        assertFalse(persian.toString().contains(draft))
    }

    @Test fun staleExpiredClosedAndLockedInputsCannotExposeOrApproveContent() {
        val review = review()
        assertEquals(Status.Stale, WritingConflictPreview.assessMerge(review, 1, now, open = true, locked = false))
        assertEquals(Status.Expired,
            WritingConflictPreview.assessMerge(review, 2, now.plusSeconds(60), open = true, locked = false))
        assertEquals(Status.Ready, WritingConflictPreview.assessMerge(review, 2, now, open = true, locked = false))
        for ((open, locked) in listOf(false to false, true to true, false to true)) {
            assertSame(Presentation.Redacted,
                WritingConflictPreview.present(review, Language.Persian, now, open, locked))
            assertEquals(Status.Redacted, WritingConflictPreview.assessMerge(review, 2, now, open, locked))
        }
        assertSame(Presentation.Redacted,
            WritingConflictPreview.present(review, Language.English, now.plusSeconds(60), true, false))
    }

    @Test fun togglesOnlyTheMatchingItemVersionAndPreservesTheDraftOnCancel() {
        val review = review()
        val changed = WritingConflictPreview.toggle(review, "first", 1, true, now, open = true, locked = false)!!
        assertTrue(changed.items[0].done)
        assertEquals(1L, changed.items[0].version)
        assertSame(review.items[1], changed.items[1])
        assertFalse(review.items[0].done)
        assertEquals(draft, changed.draft)
        assertNull(WritingConflictPreview.toggle(changed, "first", 2, false, now, true, false))
        assertFalse(WritingConflictPreview.toggle(changed, "second", 6, false, now, true, false)!!.items[1].done)
        assertNull(WritingConflictPreview.toggle(changed, "second", 6, false, now, true, true))
        assertEquals(draft, WritingConflictPreview.cancel(changed).draft)
    }
}
