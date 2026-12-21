package hamrah

/** Presents supplied review rows. Future scope is explicit and supplied by the caller. */
internal object SeriesPreview {
    enum class Language { English, Persian }
    enum class Scope { Occurrence, Future }
    enum class Reminder { Default, Off, Override, None }

    data class Slot(val day: String, val time: String?, val reminder: Reminder, val alertTime: String?)
    data class Row(val id: String, val before: Slot, val after: Slot)

    data class Input(
        val language: Language,
        val selectedId: String,
        val reviewedVersion: String,
        val currentVersion: String?,
        val rows: List<Row>,
        val requestedScope: Scope = Scope.Occurrence
    )

    data class SlotView(val value: Slot, val reminderLabel: String)
    data class RowView(val id: String, val before: SlotView, val after: SlotView)
    data class View(
        val rightToLeft: Boolean,
        val scope: Scope,
        val scopeLabel: String,
        val rows: List<RowView>,
        val canConfirm: Boolean
    )

    private data class Labels(
        val occurrence: String,
        val future: String,
        val default: String,
        val off: String,
        val override: String,
        val none: String
    )

    private val english = Labels(
        "This occurrence only", "This and future occurrences",
        "Default reminder", "Reminder off", "Custom reminder", "No time or reminder"
    )
    private val persian = Labels(
        "فقط این نوبت", "این نوبت و نوبت‌های آینده",
        "یادآوری پیش‌فرض", "یادآوری خاموش", "یادآوری اختصاصی", "بدون زمان و یادآوری"
    )

    fun present(input: Input): View {
        val rtl = input.language == Language.Persian
        val labels = if (rtl) persian else english
        val future = input.requestedScope == Scope.Future
        val visible = if (future) input.rows else input.rows.filter { it.id == input.selectedId }
        val ids = visible.mapTo(mutableSetOf()) { it.id }
        return View(
            rtl,
            input.requestedScope,
            if (future) labels.future else labels.occurrence,
            visible.map { RowView(it.id, slotView(it.before, labels), slotView(it.after, labels)) },
            input.reviewedVersion.isNotEmpty() && input.reviewedVersion == input.currentVersion &&
                input.selectedId in ids && ids.size == visible.size
        )
    }

    private fun slotView(slot: Slot, labels: Labels) = SlotView(slot, when (slot.reminder) {
        Reminder.Default -> labels.default
        Reminder.Off -> labels.off
        Reminder.Override -> labels.override
        Reminder.None -> labels.none
    })
}
