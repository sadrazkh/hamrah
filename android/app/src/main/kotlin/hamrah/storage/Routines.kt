package hamrah.storage

import androidx.room.Entity
import androidx.room.PrimaryKey
import androidx.room.withTransaction
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import org.json.JSONArray
import org.json.JSONObject

@Entity(tableName = "routines")
data class RoutineRow(@PrimaryKey val workspace: String, val payload: String)

internal data class DailyHabit(
    val id: String,
    val title: String,
    val anchorDate: String,
    val hidden: Boolean = false,
    val days: Set<String> = emptySet(),
) {
    fun check(day: String) = if (day >= anchorDate && (day in days || days.size < 3660))
        copy(days = days + day) else this

    fun missed(day: LocalDate): Long {
        val total = ChronoUnit.DAYS.between(LocalDate.parse(anchorDate), day)
        return (total - days.count { it < day.toString() }).coerceAtLeast(0)
    }

    fun json() = JSONObject().put("id", id).put("title", title).put("anchorDate", anchorDate)
        .put("hidden", hidden).put("days", JSONArray(days.sorted()))
}

internal fun habitDay(now: Long) =
    Instant.ofEpochMilli(now).atZone(ZoneId.of("Asia/Tehran")).toLocalDate()

internal data class FocusCheckpoint(val state: String, val lastAt: Long, val activeMs: Long = 0) {
    fun elapsed(at: Long): Long =
        activeMs + if (state == "running") (at - lastAt).coerceAtLeast(0) else 0

    fun change(action: String, at: Long): FocusCheckpoint {
        val next = when {
            action == "pause" && state == "running" -> "paused"
            action == "resume" && state == "paused" -> "running"
            action == "stop" && state != "stopped" -> "stopped"
            else -> return this
        }
        val adjusted = maxOf(at, lastAt)
        return FocusCheckpoint(next, adjusted, elapsed(adjusted))
    }

    fun json() = JSONObject().put("state", state).put("lastAt", lastAt).put("activeMs", activeMs)
}

internal data class Routines(val habits: List<DailyHabit> = emptyList(), val focus: FocusCheckpoint? = null) {
    fun json() = JSONObject().put("habits", JSONArray(habits.map(DailyHabit::json)))
        .put("focus", focus?.json() ?: JSONObject.NULL)

    fun checkpoint(now: Long) = copy(focus = focus?.let { if (it.state == "running") it.change("pause", now) else it })

    companion object {
        private val idPattern = Regex("[a-f0-9]{8}-[a-f0-9]{4}-[47][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
        private fun day(value: String) =
            value.also {
                require(it in "1900-01-01".."2200-12-31" && it.length == 10 && LocalDate.parse(it).toString() == it)
            }

        fun read(value: JSONObject, ids: MutableSet<String> = mutableSetOf()): Routines {
            val entries = value.getJSONArray("habits")
            require(entries.length() <= 100)
            val habits = List(entries.length()) { index ->
                val row = entries.getJSONObject(index)
                val id = row.get("id") as String
                val title = row.get("title") as String
                val anchor = day(row.get("anchorDate") as String)
                require(idPattern.matches(id) && ids.add(id) && title.isNotBlank() && title.length <= 120)
                val days = row.getJSONArray("days")
                require(days.length() <= 3660)
                val checked = List(days.length()) { day(days.get(it) as String) }.toSet()
                require(checked.size == days.length() && checked.all { it >= anchor } &&
                    checked.toList() == checked.sorted())
                DailyHabit(id, title, anchor, row.get("hidden") as Boolean, checked)
            }
            val focus = if (value.get("focus") == JSONObject.NULL) null else value.getJSONObject("focus").let { row ->
                val state = row.get("state") as String
                fun integer(key: String) = row.get(key).let {
                    require(it is Int || it is Long)
                    (it as Number).toLong().also { n -> require(n in 0..9_007_199_254_740_991L) }
                }
                require(state in setOf("running", "paused", "stopped"))
                FocusCheckpoint(state, integer("lastAt"), integer("activeMs")).also {
                    require(it.activeMs <= it.lastAt)
                }
            }
            return Routines(habits, focus)
        }
    }
}

internal suspend fun GuestDao.routineState(workspace: String) =
    routines(workspace)?.let { Routines.read(JSONObject(it.payload)) } ?: Routines()

internal suspend fun GuestDb.editRoutines(workspace: String, change: (Routines) -> Routines) = withTransaction {
    val dao = guest()
    require(dao.workspace()?.id == workspace)
    val next = Routines.read(change(dao.routineState(workspace)).json())
    dao.upsertRoutines(RoutineRow(workspace, next.json().toString()))
    next
}
