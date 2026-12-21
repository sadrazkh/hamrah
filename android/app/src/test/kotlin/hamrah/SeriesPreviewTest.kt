package hamrah

import hamrah.SeriesPreview.Input
import hamrah.SeriesPreview.Language
import hamrah.SeriesPreview.Reminder
import hamrah.SeriesPreview.Row
import hamrah.SeriesPreview.Scope
import hamrah.SeriesPreview.Slot
import org.junit.Assert.*
import org.junit.Test

class SeriesPreviewTest {
    private val before = Slot("2027-01-03", "09:00", Reminder.Default, "08:50")
    private val rows = listOf(
        Row("original", before, Slot("2027-01-03", "10:00", Reminder.Default, "09:50")),
        Row("off", before, Slot("2027-01-03", "10:00", Reminder.Off, null)),
        Row("override", before, Slot("2027-01-03", "10:00", Reminder.Override, "09:30")),
        Row("date-only", before, Slot("2027-01-04", null, Reminder.None, null))
    )
    private val input = Input(Language.English, "original", "4", "4", rows)

    @Test fun defaultsToOneOccurrenceAndDisplaysSuppliedAlert() {
        val view = SeriesPreview.present(input)
        assertEquals(Scope.Occurrence, view.scope)
        assertEquals("This occurrence only", view.scopeLabel)
        assertFalse(view.rightToLeft)
        val row = view.rows.single()
        assertEquals("original", row.id)
        assertEquals("09:00", row.before.value.time)
        assertEquals("10:00", row.after.value.time)
        assertEquals("09:50", row.after.value.alertTime)
        assertEquals("Default reminder", row.after.reminderLabel)
        assertTrue(view.canConfirm)
    }

    @Test fun futureScopeIsExplicitAndShowsTheSuppliedPersianRows() {
        val view = SeriesPreview.present(input.copy(language = Language.Persian, requestedScope = Scope.Future))
        assertTrue(view.rightToLeft)
        assertEquals("این نوبت و نوبت‌های آینده", view.scopeLabel)
        assertEquals(listOf("original", "off", "override", "date-only"), view.rows.map { it.id })
        assertEquals(listOf("09:50", null, "09:30", null), view.rows.map { it.after.value.alertTime })
        assertEquals("یادآوری خاموش", view.rows[1].after.reminderLabel)
        assertEquals("یادآوری اختصاصی", view.rows[2].after.reminderLabel)
        val untimed = view.rows.last().after
        assertEquals("2027-01-04", untimed.value.day)
        assertNull(untimed.value.time)
        assertEquals("بدون زمان و یادآوری", untimed.reminderLabel)
    }

    @Test fun changedAndUnavailableVersionsDisableConfirmation() {
        assertFalse(SeriesPreview.present(input.copy(currentVersion = "5")).canConfirm)
        assertFalse(SeriesPreview.present(input.copy(requestedScope = Scope.Future, currentVersion = null)).canConfirm)
    }

    @Test fun missingSelectionAndDuplicateDisplayedIdsDisableConfirmation() {
        assertFalse(SeriesPreview.present(input.copy(selectedId = "missing")).canConfirm)
        assertFalse(SeriesPreview.present(input.copy(rows = rows + rows.first())).canConfirm)
    }
}
