package hamrah.sync

import hamrah.storage.habitDay
import hamrah.storage.newId
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import org.json.JSONObject

data class CloudHabit(
    val id: String, val title: String, val first: String, val last: String, val days: Set<String>,
) {
    internal fun missed(today: LocalDate): Long {
        val end = minOf(today, LocalDate.parse(last).plusDays(1))
        return (ChronoUnit.DAYS.between(LocalDate.parse(first), end) -
            days.count { it < end.toString() }).coerceAtLeast(0)
    }

    internal fun canCheck(day: String) = day in first..last && day !in days
}

data class CloudFocus(val id: String, val version: String, val state: String, val lastAt: Instant, val activeMs: Long) {
    internal fun elapsed(at: Instant) = activeMs + if (state == "running")
        (at.toEpochMilli() - lastAt.toEpochMilli()).coerceAtLeast(0) else 0
}

internal val routineTypes = setOf("CreateHabit", "CheckInHabit", "StartFocus", "PauseFocus", "ResumeFocus", "StopFocus")
internal val routineCreates = setOf("CreateHabit", "CheckInHabit", "StartFocus")
private val focusState = mapOf("StartFocus" to "running", "PauseFocus" to "paused",
    "ResumeFocus" to "running", "StopFocus" to "stopped")

private fun String?.date() = this?.let { runCatching { LocalDate.parse(it).toString() }.getOrNull() }
private fun String?.instant() = this?.let { runCatching { Instant.parse(it) }.getOrNull() }

internal fun JSONObject.habitRows(): List<CloudHabit> {
    val rules = visible("recurrence")
    val checkIns = visible("habit_log").values.groupBy { it.str("habitId") }
    return visible("habit").mapNotNull { (id, row) ->
        if (row.str("mode") != "daily" || row.str("timeZone") != "Asia/Tehran") return@mapNotNull null
        val rule = rules[row.str("ruleId")] ?: return@mapNotNull null
        if (rule.str("frequency") != "daily" || rule.optInt("interval") != 1) return@mapNotNull null
        val first = rule.str("anchorDate").date() ?: return@mapNotNull null
        val last = rule.str("endsOn").date()?.takeIf { it >= first } ?: return@mapNotNull null
        val title = row.str("title") ?: return@mapNotNull null
        val days = checkIns[id].orEmpty().filter { it.str("slotKey") == "daily" }
            .mapNotNull { it.str("localDate").date()?.takeIf { day -> day in first..last } }.toSet()
        CloudHabit(id, title, first, last, days)
    }.sortedWith(compareBy({ it.first }, { it.id }))
}

internal fun JSONObject.currentFocus(): CloudFocus? = visible("focus_session").mapNotNull { (id, row) ->
    val state = row.str("state")?.takeIf { it in setOf("running", "paused", "stopped") } ?: return@mapNotNull null
    val version = row.str("_version")?.takeIf { (it.toLongOrNull() ?: 0) > 0 } ?: return@mapNotNull null
    val lastAt = row.str("lastAt").instant() ?: return@mapNotNull null
    val active = row.str("activeMilliseconds")?.toLongOrNull()?.takeIf { it >= 0 } ?: return@mapNotNull null
    CloudFocus(id, version, state, lastAt, active)
}.maxWithOrNull(compareBy<CloudFocus>({ it.state != "stopped" }, { it.lastAt }, { it.id }))

internal fun JSONObject.matchesRoutine(type: String, id: String, version: String, payload: JSONObject): Boolean {
    val kind = when (type) {
        "CreateHabit" -> "habit"
        "CheckInHabit" -> "habit_log"
        in focusState -> "focus_session"
        else -> return false
    }
    val row = visible(kind)[id] ?: return false
    if (row.str("_version") != version) return false
    return when (kind) {
        "habit" -> row.str("title") == payload.str("title") &&
            habitRows().any { it.id == id && it.first == payload.str("anchorDate") && it.last == payload.str("endsOn") }
        "habit_log" -> row.str("habitId") == payload.str("habitId") &&
            row.str("localDate") == payload.str("localDate") && row.str("slotKey") == "daily" && row.optInt("value") == 1
        else -> row.str("state") == focusState[type] && row.str("lastAt").instant() == payload.str("at").instant()
    }
}

private fun CloudSession.writeRoutine(type: String, id: String, base: String?, payload: JSONObject): CloudState {
    requirePlanCommand(type)
    pushTask(JSONObject().put("type", type).put("operationId", newId()).put("entityId", id)
        .put("baseVersion", base ?: JSONObject.NULL).put("payload", payload))
    return state()
}

internal suspend fun CloudClient.createHabit(expected: CloudState, title: String, now: Instant = Instant.now()) = run {
    requireScope(expected)
    val name = title.trim()
    if (name.length !in 1..120) throw CloudError("input.invalid")
    val day = habitDay(now.toEpochMilli())
    writeRoutine("CreateHabit", newId(), null, JSONObject().put("title", name)
        .put("mode", "daily").put("target", 1).put("timeZone", "Asia/Tehran")
        .put("anchorDate", day.toString()).put("endsOn", day.plusDays(365).toString())
        .put("frequency", "daily").put("interval", 1))
}

internal suspend fun CloudClient.checkInHabit(expected: CloudState, habit: CloudHabit, now: Instant = Instant.now()) = run {
    requireScope(expected)
    val day = habitDay(now.toEpochMilli()).toString()
    if (habit !in replica.habitRows() || !habit.canCheck(day)) throw CloudError("task.conflict")
    writeRoutine("CheckInHabit", newId(), null, JSONObject().put("habitId", habit.id)
        .put("localDate", day).put("occurredAt", now.toString()).put("value", 1))
}

internal suspend fun CloudClient.focusAction(expected: CloudState, action: String, now: Instant = Instant.now()) = run {
    requireScope(expected)
    val focus = replica.currentFocus()
    if (focus != expected.focus) throw CloudError("task.conflict")
    val type = when {
        action == "start" && (focus == null || focus.state == "stopped") -> "StartFocus"
        action == "pause" && focus?.state == "running" -> "PauseFocus"
        action == "resume" && focus?.state == "paused" -> "ResumeFocus"
        action == "stop" && focus != null && focus.state != "stopped" -> "StopFocus"
        else -> throw CloudError("task.conflict")
    }
    val start = type == "StartFocus"
    val at = Instant.ofEpochMilli(maxOf(now.toEpochMilli(), focus?.lastAt?.toEpochMilli() ?: 0))
    writeRoutine(type, if (start) newId() else requireNotNull(focus).id,
        if (start) null else requireNotNull(focus).version, JSONObject().put("at", at.toString()))
}
