package hamrah.preview

internal enum class ChangeLanguage { EN, FA }
internal enum class ChangeUnit { RIAL, TOMAN }

internal data class ChangeText(val en: String, val fa: String) {
    fun inLanguage(language: ChangeLanguage): String = if (language == ChangeLanguage.FA) fa else en
}

internal data class ChangeAmount(val quantity: String, val unit: ChangeUnit)

internal sealed interface ChangeDetail {
    data class Task(val day: String, val before: ChangeText, val after: ChangeText) : ChangeDetail
    data class MissingTime(val before: ChangeText, val question: ChangeText) : ChangeDetail
    data class Dismissal(val before: ChangeText, val after: ChangeText) : ChangeDetail
    data class Correction(
        val originalDay: String,
        val before: ChangeAmount,
        val after: ChangeAmount,
        val warning: ChangeText,
    ) : ChangeDetail
}

internal data class ChangeCandidate(
    val id: String,
    val version: String,
    val title: ChangeText,
    val detail: ChangeDetail,
)

internal data class ChangeScope(val workspace: String, val candidates: List<ChangeCandidate>)
internal data class ChangeChoice(val id: String, val version: String)
internal data class ChangeSelection(val workspace: String, val selected: List<ChangeChoice> = emptyList())

internal sealed interface ChangeIntent {
    data class Toggle(val id: String, val version: String) : ChangeIntent
    data object Cancel : ChangeIntent
    data object Refresh : ChangeIntent
}

internal data class ChangeDisplayRow(
    val id: String,
    val version: String,
    val title: String,
    val lines: List<String>,
    val selected: Boolean,
    val selectable: Boolean,
)

private const val SELECTION_LIMIT = 2

private fun ChangeScope.currentChoice(id: String): ChangeChoice? {
    val candidate = candidates.singleOrNull { it.id == id } ?: return null
    if (candidate.detail is ChangeDetail.MissingTime) return null
    return ChangeChoice(candidate.id, candidate.version)
}

private fun currentSelections(state: ChangeSelection, scope: ChangeScope): List<ChangeChoice> {
    if (state.workspace != scope.workspace) return emptyList()
    return state.selected.filter { scope.currentChoice(it.id) == it }.distinct().take(SELECTION_LIMIT)
}

internal fun reduceChangeSelection(state: ChangeSelection, scope: ChangeScope, event: ChangeIntent): ChangeSelection {
    val current = currentSelections(state, scope)
    val selections = when (event) {
        ChangeIntent.Cancel -> emptyList()
        ChangeIntent.Refresh -> current
        is ChangeIntent.Toggle -> {
            val requested = ChangeChoice(event.id, event.version)
            when {
                state.workspace != scope.workspace || scope.currentChoice(event.id) != requested -> current
                requested in current -> current - requested
                current.size == SELECTION_LIMIT -> current
                else -> current + requested
            }
        }
    }
    return if (state.workspace == scope.workspace && state.selected == selections) state
    else ChangeSelection(scope.workspace, selections)
}

internal fun presentAssistantChanges(
    state: ChangeSelection,
    scope: ChangeScope,
    language: ChangeLanguage,
): List<ChangeDisplayRow> {
    if (state.workspace != scope.workspace) return emptyList()
    val current = currentSelections(state, scope)
    fun label(en: String, fa: String) = ChangeText(en, fa).inLanguage(language)
    fun amount(value: ChangeAmount): String = value.quantity + " " + when (value.unit) {
        ChangeUnit.RIAL -> label("rial", "ریال")
        ChangeUnit.TOMAN -> label("toman", "تومان")
    }
    val version = label("Version", "نسخه")
    val date = label("Date", "تاریخ")
    val before = label("Before", "قبل")
    val after = label("After", "بعد")
    val originalDay = label("Original day", "روز اصلی")
    return scope.candidates.map { row ->
        val details = when (val detail = row.detail) {
            is ChangeDetail.Task -> listOf(
                "$date ${detail.day}",
                "$before ${detail.before.inLanguage(language)}",
                "$after ${detail.after.inLanguage(language)}",
            )
            is ChangeDetail.MissingTime -> listOf(
                "$before ${detail.before.inLanguage(language)}", detail.question.inLanguage(language),
            )
            is ChangeDetail.Dismissal -> listOf(
                "$before ${detail.before.inLanguage(language)}", "$after ${detail.after.inLanguage(language)}",
            )
            is ChangeDetail.Correction -> listOf(
                "$originalDay ${detail.originalDay}", "$before ${amount(detail.before)}",
                "$after ${amount(detail.after)}", detail.warning.inLanguage(language),
            )
        }
        val selected = ChangeChoice(row.id, row.version) in current
        ChangeDisplayRow(row.id, row.version, row.title.inLanguage(language),
            listOf("$version ${row.version}") + details, selected,
            scope.currentChoice(row.id) != null && (selected || current.size < SELECTION_LIMIT))
    }
}
