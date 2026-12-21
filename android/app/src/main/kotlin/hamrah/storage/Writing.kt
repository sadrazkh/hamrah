package hamrah.storage

import androidx.room.Entity
import androidx.room.PrimaryKey
import androidx.room.withTransaction
import java.time.Instant
import java.time.LocalDate
import org.json.JSONArray
import org.json.JSONObject

@Entity(tableName = "writing")
data class WritingRow(@PrimaryKey val id: String, val payload: String)

internal data class WritingLine(val text: String, val done: Boolean)

internal data class PrivateWriting(
    val id: String,
    val title: String = "",
    val body: String = "",
    val day: String? = null,
    val tags: List<String> = emptyList(),
    val checklist: List<WritingLine> = emptyList(),
    val hidden: Boolean = false,
    val trashedAt: String? = null,
) {
    fun json() = JSONObject().put("id", id).put("title", title).put("body", body)
        .put("day", day ?: JSONObject.NULL).put("tags", JSONArray(tags))
        .put("checklist", JSONArray(checklist.map { JSONObject().put("text", it.text).put("done", it.done) }))
        .put("hidden", hidden).put("trashedAt", trashedAt ?: JSONObject.NULL)

    fun row() = WritingRow(id, json().toString())

    fun retained(now: Instant = Instant.now()) = trashedAt?.let {
        Instant.parse(it).plusSeconds(30 * 24 * 60 * 60L).isAfter(now)
    } ?: true

    companion object {
        private val idPattern = Regex("[a-f0-9]{8}-[a-f0-9]{4}-[47][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
        fun read(value: JSONObject): PrivateWriting {
            fun text(key: String) = value.get(key) as String
            fun optional(key: String) = if (value.get(key) == JSONObject.NULL) null else text(key)
            val id = text("id")
            val title = text("title")
            val body = text("body")
            val day = optional("day")
            val trash = optional("trashedAt")
            require(idPattern.matches(id) && title.isNotBlank() && title.length <= 120 && body.length <= 4000)
            if (day != null) require(day.length == 10 && LocalDate.parse(day).toString() == day)
            if (trash != null) require(trash.length == 24 && trash.endsWith("Z") && Instant.parse(trash).toEpochMilli() >= 0)
            val tags = value.getJSONArray("tags")
            val checks = value.getJSONArray("checklist")
            require(tags.length() <= 10 && checks.length() <= 20)
            return PrivateWriting(id, title, body, day,
                List(tags.length()) { (tags.get(it) as String).also { tag -> require(tag.isNotBlank() && tag.length <= 30) } },
                List(checks.length()) { index ->
                    val item = checks.getJSONObject(index)
                    val line = item.get("text") as String
                    require(line.isNotBlank() && line.length <= 200)
                    WritingLine(line, item.get("done") as Boolean)
                }, value.get("hidden") as Boolean, trash)
        }
    }
}

internal fun WritingRow.writing() = PrivateWriting.read(JSONObject(payload)).also { require(it.id == id) }

internal suspend fun GuestDao.pruneWriting(): List<WritingRow> {
    val records = writings()
    val now = Instant.now()
    val active = mutableListOf<WritingRow>()
    for (row in records) {
        if (row.writing().retained(now)) active.add(row) else deleteWriting(row.id)
    }
    return active
}

internal suspend fun GuestDb.readWriting() = withTransaction { guest().pruneWriting().map(WritingRow::writing) }

internal suspend fun GuestDb.saveWriting(space: String, previous: PrivateWriting?, next: PrivateWriting?) = withTransaction {
    val dao = guest()
    require(dao.workspace()?.id == space)
    val id = requireNotNull(previous?.id ?: next?.id)
    val rows = dao.pruneWriting()
    require(rows.find { it.id == id }?.writing() == previous && (next == null || next.id == id))
    if (next == null) dao.deleteWriting(id) else {
        require(previous != null || rows.size < 200)
        dao.upsertWriting(PrivateWriting.read(next.json()).row())
    }
}
