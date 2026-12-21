package hamrah

internal enum class MoveReviewLanguage { EN, FA }
internal enum class MoveReviewStatus { READY, UNSELECTED, STALE, CONFLICT, INVALID }

internal data class MoveReviewRange(val start: String, val end: String) {
    fun isValid(): Boolean = CLOCK_TIME.matches(start) && CLOCK_TIME.matches(end) && start < end
    fun label(): String = "$start–$end"
}

internal data class MoveReviewCandidate(
    val id: String,
    val previous: MoveReviewRange,
    val proposed: MoveReviewRange,
    val reminderMinutes: Int?,
    val conflicting: Boolean,
)

internal data class MoveReviewImpact(
    val id: String,
    val previous: String,
    val proposed: String,
    val scope: String,
    val reminder: String,
)

internal data class MoveReviewResult(val status: MoveReviewStatus, val impact: MoveReviewImpact? = null) {
    val canConfirm: Boolean get() = status == MoveReviewStatus.READY && impact != null
}

private val CLOCK_TIME = Regex("([01][0-9]|2[0-3]):[0-5][0-9]")
private val VERSION = Regex("[1-9][0-9]*")

internal fun reviewMovePreview(
    moves: List<MoveReviewCandidate>,
    selectedId: String?,
    proposalVersion: String,
    currentVersion: String,
    language: MoveReviewLanguage,
): MoveReviewResult {
    if (selectedId.isNullOrEmpty()) return MoveReviewResult(MoveReviewStatus.UNSELECTED)
    if (!VERSION.matches(proposalVersion) || !VERSION.matches(currentVersion)) {
        return MoveReviewResult(MoveReviewStatus.INVALID)
    }
    if (proposalVersion != currentVersion) return MoveReviewResult(MoveReviewStatus.STALE)
    val selected = moves.filter { it.id == selectedId }
    if (selected.isEmpty()) return MoveReviewResult(MoveReviewStatus.UNSELECTED)
    val move = selected.singleOrNull() ?: return MoveReviewResult(MoveReviewStatus.INVALID)
    if (move.conflicting) return MoveReviewResult(MoveReviewStatus.CONFLICT)
    val minutes = move.reminderMinutes
    if (!move.previous.isValid() || !move.proposed.isValid() || (minutes != null && minutes !in 0..10080)) {
        return MoveReviewResult(MoveReviewStatus.INVALID)
    }

    val scope = if (language == MoveReviewLanguage.FA) "فقط همین بازه" else "This block only"
    return MoveReviewResult(
        MoveReviewStatus.READY,
        MoveReviewImpact(move.id, move.previous.label(), move.proposed.label(), scope, reminderLabel(minutes, language)),
    )
}

private fun reminderLabel(minutes: Int?, language: MoveReviewLanguage): String = when (language) {
    MoveReviewLanguage.EN -> when (minutes) {
        null -> "No reminder"
        0 -> "At start"
        else -> "$minutes minutes before"
    }
    MoveReviewLanguage.FA -> when (minutes) {
        null -> "بدون یادآوری"
        0 -> "هنگام شروع"
        else -> {
            val digits = minutes.toString().map { "۰۱۲۳۴۵۶۷۸۹"[it - '0'] }.joinToString("")
            "$digits دقیقه قبل"
        }
    }
}

internal fun declineMovePreview(moves: List<MoveReviewCandidate>, selectedId: String?): List<MoveReviewCandidate> =
    if (!selectedId.isNullOrEmpty() && moves.count { it.id == selectedId } == 1) {
        moves.filterNot { it.id == selectedId }
    } else {
        moves
    }
