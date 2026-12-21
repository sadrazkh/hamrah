package hamrah

import java.time.LocalDate
import java.time.OffsetDateTime
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Validates one review attempt in memory. A caller owns credentials, draft editing and publication. */
internal object WritingPageReview {
    class Reply(
        val status: Int,
        val requestedAfter: String?,
        val requestedRevision: String?,
        val page: JSONObject?,
    )

    sealed interface Result {
        data object Unsupported : Result
        data object Incomplete : Result
        data object Restart : Result
        data object Rejected : Result
        // A regular class keeps private fields out of generated diagnostic strings.
        class Complete(val epoch: String, val revision: String, val records: List<JSONObject>) : Result
    }

    private val commands = setOf(
        "writing.create", "writing.edit", "writing.resolve", "writing.check",
        "writing.trash", "writing.restore", "writing.purge",
    )
    private val identifier = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    private val counter = Regex("0|[1-9][0-9]{0,18}")
    private val civilDate = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")

    fun stage(capabilities: JSONObject?, epoch: String, replies: List<Reply>): Result {
        if (capabilities?.opt("writingVersion") != 1) return Result.Unsupported
        val supported = capabilities.optJSONArray("supportedCommands") ?: return Result.Unsupported
        if (!supported.values().filterIsInstance<String>().toSet().containsAll(commands)) return Result.Unsupported
        if (!identifier.matches(epoch)) return Result.Rejected

        val pending = mutableListOf<JSONObject>()
        var revision: String? = null
        var cursor: String? = null
        for ((index, reply) in replies.withIndex()) {
            val requestRevision = revision.takeIf { cursor != null }
            if (reply.requestedAfter != cursor || reply.requestedRevision != requestRevision) return Result.Rejected
            if (reply.status == 409) return Result.Restart
            if (reply.status != 200) return Result.Rejected
            val page = reply.page ?: return Result.Rejected
            if (!page.hasOnly("epoch", "revision", "items", "nextAfter") || page.opt("epoch") != epoch) return Result.Rejected
            val current = page.opt("revision") as? String ?: return Result.Rejected
            if (!validCounter(current) || revision != null && revision != current) return Result.Rejected
            revision = current

            val rows = page.optJSONArray("items") ?: return Result.Rejected
            if (rows.length() > 10 || cursor != null && rows.length() == 0) return Result.Rejected
            var previousId = cursor
            for (value in rows.values()) {
                val row = value as? JSONObject ?: return Result.Rejected
                val id = validRecordId(row) ?: return Result.Rejected
                // The server emits canonical UUIDs in increasing order. Strict order also rejects duplicates.
                if (previousId != null && id <= previousId) return Result.Rejected
                previousId = id
                pending.add(row)
            }
            if (page.isNull("nextAfter")) {
                if (index != replies.lastIndex) return Result.Rejected
                return try {
                    // A transport buffer may be reused after return. Give the candidate its own copy.
                    Result.Complete(epoch, current, pending.map { JSONObject(it.toString()) })
                } catch (_: JSONException) {
                    Result.Rejected
                }
            }
            val next = page.opt("nextAfter") as? String ?: return Result.Rejected
            if (rows.length() == 0 || next != previousId || next == cursor) return Result.Rejected
            cursor = next
        }
        return Result.Incomplete
    }

    private fun validRecordId(row: JSONObject): String? {
        if (!row.hasOnly("id", "version", "state", "deletedAt", "heads", "items")) return null
        val id = row.opt("id") as? String ?: return null
        if (!identifier.matches(id) || !validCounter(row.opt("version"), positive = true)) return null
        return when (row.opt("state")) {
            "active" -> id.takeIf { row.isNull("deletedAt") && validActive(row) }
            "trashed", "purged" -> id.takeIf {
                row.isNull("heads") && row.isNull("items") && validOffset(row.opt("deletedAt"))
            }
            else -> null
        }
    }

    private fun validActive(row: JSONObject): Boolean {
        val heads = row.optJSONArray("heads") ?: return false
        val items = row.optJSONArray("items") ?: return false
        if (heads.length() !in 1..16 || items.length() > 20 || !heads.values().all(::validHead)) return false
        val seen = mutableSetOf<String>()
        return items.values().all { value ->
            val item = value as? JSONObject ?: return@all false
            val id = item.opt("itemId") as? String ?: return@all false
            item.hasOnly("itemId", "version", "text", "done") && identifier.matches(id) && seen.add(id) &&
                item.opt("done") is Boolean && validCounter(item.opt("version"), positive = true) &&
                validText(item.opt("text"), 200)
        }
    }

    private fun validHead(value: Any?): Boolean {
        val head = value as? JSONObject ?: return false
        if (!head.hasOnly("title", "body", "day", "tags", "hidden")) return false
        val tags = head.optJSONArray("tags") ?: return false
        val day = head.opt("day")
        return validText(head.opt("title"), 120) && validText(head.opt("body"), 4000, blankAllowed = true) &&
            (head.isNull("day") || validDay(day)) && head.opt("hidden") is Boolean &&
            tags.length() <= 10 && tags.values().all { validText(it, 30) }
    }

    private fun validCounter(value: Any?, positive: Boolean = false): Boolean {
        if (value !is String || !counter.matches(value)) return false
        val number = value.toLongOrNull() ?: return false
        return !positive || number > 0
    }

    private fun validDay(value: Any?): Boolean =
        value is String && civilDate.matches(value) && runCatching { LocalDate.parse(value).year > 0 }.getOrDefault(false)

    private fun validOffset(value: Any?): Boolean =
        value is String && runCatching { OffsetDateTime.parse(value) }.isSuccess

    private fun validText(value: Any?, limit: Int, blankAllowed: Boolean = false): Boolean =
        value is String && value.length <= limit && (blankAllowed || value.isNotBlank()) && '\u0000' !in value

    private fun JSONObject.hasOnly(vararg names: String): Boolean =
        length() == names.size && names.all { has(it) }

    private fun JSONArray.values() = (0 until length()).asSequence().map { opt(it) }
}
