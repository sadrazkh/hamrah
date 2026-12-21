package hamrah

import org.junit.Assert.*
import org.junit.Test

class MoveReviewPreviewTest {
    private val first = MoveReviewCandidate(
        "synthetic-a", MoveReviewRange("09:00", "09:30"), MoveReviewRange("11:00", "11:30"), 10, false
    )
    private val second = MoveReviewCandidate(
        "synthetic-b", MoveReviewRange("15:00", "16:00"), MoveReviewRange("16:00", "17:00"), null, false
    )
    private val candidates = listOf(first, second)

    @Test fun selectedImpactIsBilingualAndIndependent() {
        val en = reviewMovePreview(candidates, first.id, "5", "5", MoveReviewLanguage.EN)
        assertTrue(en.canConfirm)
        assertEquals(MoveReviewImpact(first.id, "09:00–09:30", "11:00–11:30",
            "This block only", "10 minutes before"), en.impact)
        val fa = reviewMovePreview(candidates, first.id, "5", "5", MoveReviewLanguage.FA)
        assertEquals(en.impact?.copy(scope = "فقط همین بازه", reminder = "۱۰ دقیقه قبل"), fa.impact)
    }

    @Test fun declinePreservesSiblingAndOriginal() {
        val remaining = declineMovePreview(candidates, first.id)
        assertEquals(listOf(second), remaining)
        assertSame(second, remaining.single())
        assertEquals(listOf(first, second), candidates)
        assertSame(candidates, declineMovePreview(candidates, "unknown"))
    }

    @Test fun staleConflictAndInvalidInputDisableConfirmation() {
        fun expect(status: MoveReviewStatus, moves: List<MoveReviewCandidate> = candidates,
                   selected: String? = first.id, proposal: String = "5", current: String = "5") {
            val result = reviewMovePreview(moves, selected, proposal, current, MoveReviewLanguage.EN)
            assertEquals(status, result.status)
            assertFalse(result.canConfirm)
            assertNull(result.impact)
        }

        expect(MoveReviewStatus.STALE, current = "6")
        expect(MoveReviewStatus.CONFLICT, moves = listOf(first.copy(conflicting = true)))
        expect(MoveReviewStatus.UNSELECTED, selected = null)
        expect(MoveReviewStatus.UNSELECTED, selected = "unknown")
        expect(MoveReviewStatus.INVALID, moves = listOf(first, first))
        expect(MoveReviewStatus.INVALID, proposal = "5\n", current = "5\n")
        expect(MoveReviewStatus.INVALID, moves = listOf(first.copy(proposed = MoveReviewRange("11:00\n", "11:30"))))
        expect(MoveReviewStatus.INVALID, moves = listOf(first.copy(proposed = MoveReviewRange("11:30", "11:00"))))
        expect(MoveReviewStatus.INVALID, moves = listOf(first.copy(reminderMinutes = 10081)))
    }

    @Test fun noReminderIsDistinctFromReminderAtStart() {
        val none = reviewMovePreview(candidates, second.id, "5", "5", MoveReviewLanguage.FA)
        assertEquals("بدون یادآوری", none.impact?.reminder)
        val start = reviewMovePreview(listOf(second.copy(reminderMinutes = 0)), second.id,
            "5", "5", MoveReviewLanguage.EN)
        assertEquals("At start", start.impact?.reminder)
        assertNull(second.reminderMinutes)
        assertEquals(MoveReviewRange("15:00", "16:00"), second.previous)
    }
}
