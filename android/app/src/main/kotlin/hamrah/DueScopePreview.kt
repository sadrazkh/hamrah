package hamrah

import java.time.LocalDate
import java.time.format.DateTimeParseException

/** Detached cancellation and deferral review for a single authorized plan. */
internal object DueScopePreview {
    enum class State { OPEN, PAID, CANCELLED }

    data class Row(
        val id: String,
        val state: State,
        val version: String,
        val dueDay: String,
        val originalDay: String? = null,
    )

    sealed interface Scope {
        sealed interface Single : Scope
        data object None : Single
        data class Selected(val id: String) : Single
        data class Future(val ids: List<String>) : Scope
    }

    sealed interface Request {
        val scope: Scope

        data class Cancel(override val scope: Scope) : Request
        data class Defer(override val scope: Scope.Single, val proposedDay: String?) : Request
    }

    data class Card(
        val id: String,
        val version: String,
        val status: String,
        val originalDay: String,
        val currentDay: String,
        val proposedDay: String?,
    )

    data class Preview(
        val actionLabel: String,
        val scopeLabel: String,
        val rows: List<Card>,
        val selectableIds: List<String>,
        val selectedIds: List<String>,
        val stale: Boolean,
        val canConfirm: Boolean,
    )

    fun show(reviewed: List<Row>, latest: List<Row>, request: Request, fa: Boolean): Preview {
        val requested = when (val scope = request.scope) {
            Scope.None -> emptyList()
            is Scope.Selected -> listOf(scope.id)
            is Scope.Future -> scope.ids
        }
        val requestedIds = requested.toSet()
        val byId = reviewed.associateBy { it.id }
        val selectable = reviewed.filter { it.state == State.OPEN }
        val selected = selectable.filter { it.id in requestedIds }
        val validSelection = requested.size == requestedIds.size &&
            requestedIds.all { it in byId } && selected.isNotEmpty()
        val latestById = latest.associateBy { it.id }
        val stale = reviewed.size != byId.size || latest.size != latestById.size || byId != latestById
        val proposed = (request as? Request.Defer)?.proposedDay
        val validDeferral = request is Request.Cancel || selected.singleOrNull()?.let { row ->
            proposed != null && isCivilDay(proposed) && proposed > row.dueDay
        } == true
        val selectedIds = selected.map { it.id }

        return Preview(
            actionLabel = when (request) {
                is Request.Cancel -> text(fa, "لغو سررسید", "Cancel due date")
                is Request.Defer -> text(fa, "تعویق سررسید", "Defer due date")
            },
            scopeLabel = when (request.scope) {
                Scope.None -> text(fa, "بدون انتخاب", "No selection")
                is Scope.Selected -> text(fa, "سررسید انتخاب‌شده", "Selected slot")
                is Scope.Future -> text(fa, "سررسیدهای باز آینده", "Future open slots")
            },
            rows = reviewed.map { row ->
                Card(row.id, row.version, status(row.state, fa), row.originalDay ?: row.dueDay,
                    row.dueDay, proposed.takeIf { row.id in selectedIds })
            },
            selectableIds = selectable.map { it.id },
            selectedIds = selectedIds,
            stale = stale,
            canConfirm = !stale && validSelection && validDeferral,
        )
    }

    private fun status(state: State, fa: Boolean) = when (state) {
        State.OPEN -> text(fa, "باز", "Open")
        State.PAID -> text(fa, "پرداخت‌شده", "Paid")
        State.CANCELLED -> text(fa, "لغوشده", "Cancelled")
    }

    private fun text(fa: Boolean, persian: String, english: String) = if (fa) persian else english

    private fun isCivilDay(value: String): Boolean {
        if (value.length != 10 || value !in "1900-01-01".."2200-12-31") return false
        return try {
            LocalDate.parse(value).toString() == value
        } catch (_: DateTimeParseException) {
            false
        }
    }
}
