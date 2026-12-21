package hamrah

import java.time.Instant

/** A detached presentation model for the private editor. */
internal object WritingConflictPreview {
    enum class Language { English, Persian }
    enum class Status { Ready, Stale, Expired, Redacted }

    class Head(val title: String, val body: String)
    class ChecklistItem(val id: String, val version: Long, val text: String, val done: Boolean)
    class Review(
        val observedVersion: Long,
        heads: List<Head>,
        items: List<ChecklistItem>,
        val draft: String,
        val expiresAt: Instant?,
    ) {
        val heads: List<Head> = heads.toList()
        val items: List<ChecklistItem> = items.toList()
    }

    sealed interface Presentation {
        data object Redacted : Presentation
        class Editor(
            val heading: String,
            val heads: List<Head>,
            val items: List<ChecklistItem>,
            val draft: String,
            val selectedHead: Int?,
        ) : Presentation
    }

    class Cancelled(val draft: String)

    fun present(
        review: Review,
        language: Language,
        now: Instant,
        open: Boolean,
        locked: Boolean,
        selectedHead: Int? = null,
    ): Presentation {
        if (assessMerge(review, review.observedVersion, now, open, locked) != Status.Ready) {
            return Presentation.Redacted
        }
        val heading = when (language) {
            Language.English -> "Review versions"
            Language.Persian -> "نسخه‌ها را بررسی کنید"
        }
        return Presentation.Editor(heading, review.heads.toList(), review.items.toList(), review.draft,
            selectedHead?.takeIf { it in review.heads.indices })
    }

    fun assessMerge(review: Review, currentVersion: Long, now: Instant, open: Boolean, locked: Boolean): Status =
        when {
            !open || locked -> Status.Redacted
            review.expiresAt != null && !now.isBefore(review.expiresAt) -> Status.Expired
            currentVersion <= 0 || currentVersion != review.observedVersion -> Status.Stale
            review.heads.size < 2 -> Status.Redacted
            else -> Status.Ready
        }

    fun toggle(
        review: Review,
        itemId: String,
        itemVersion: Long,
        done: Boolean,
        now: Instant,
        open: Boolean,
        locked: Boolean,
    ): Review? {
        if (assessMerge(review, review.observedVersion, now, open, locked) != Status.Ready) return null
        val match = review.items.singleOrNull { it.id == itemId } ?: return null
        if (itemVersion != match.version || match.version <= 0) return null
        val items = review.items.map { item ->
            if (item === match) ChecklistItem(item.id, item.version, item.text, done) else item
        }
        return Review(review.observedVersion, review.heads, items, review.draft, review.expiresAt)
    }

    fun cancel(review: Review) = Cancelled(review.draft)
}
