package hamrah.sync

import hamrah.storage.newId
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalTime

private const val PREVIEW = "PreviewFutureSeries"
internal const val APPLY_SERIES = "ApplyFutureSeries"

internal data class FutureInput(val time: String, val minutes: Int = 10) {
    val valid get() = time.isEmpty() || (minutes in -1..10080 &&
        Regex("[0-9]{2}:[0-9]{2}").matches(time) && runCatching { LocalTime.parse(time) }.isSuccess)
}

internal data class FutureTemplate(
    val rule: CloudSeries, val originalDay: String, val frequency: String, val interval: Int,
    val monthPolicy: String, val zone: String, val time: String
) {
    fun payload(input: FutureInput, previewId: String): JSONObject {
        if (!input.valid) throw CloudError("task.schedule")
        return JSONObject().put("previewId", previewId).put("fromOriginalDay", originalDay)
            .put("frequency", frequency).put("interval", interval).put("monthPolicy", monthPolicy).apply {
                if (input.time.isNotEmpty()) put("dueTime", input.time).put("timeZone", zone)
                    .put("reminderMinutes", input.minutes)
            }
    }
}

internal fun JSONObject.template(row: CloudTask): FutureTemplate {
    val rule = row.series ?: throw CloudError("unsupported")
    val source = visible("recurrence")[rule.id] ?: throw CloudError("task.conflict")
    val slot = visible("occurrence")[row.id] ?: throw CloudError("task.conflict")
    val task = visible("task")[row.taskId] ?: throw CloudError("task.conflict")
    if (slot.str("taskId") != row.taskId || task.str("ruleId") != rule.id ||
        slot.str("_version") != row.version || source.str("_version") != rule.version ||
        task.str("_version") != row.taskVersion || slot.str("state") != "open") throw CloudError("task.conflict")
    return FutureTemplate(rule, LocalDate.parse(slot.getString("slotKey")).toString(),
        source.getString("frequency"), source.getInt("interval"), source.getString("monthPolicy"),
        task.str("timeZone") ?: row.timeZone ?: "Asia/Tehran", task.str("dueTime").orEmpty())
}

private fun CloudSession.requireFuture(expected: CloudState, row: CloudTask): FutureTemplate {
    requireScope(expected)
    if (row !in tasks()) throw CloudError("task.conflict")
    val supported = api("capabilities").getJSONArray("supportedCommands")
    if (!List(supported.length()) { supported.getString(it) }.containsAll(listOf(PREVIEW, APPLY_SERIES)))
        throw CloudError("unsupported")
    return replica.template(row)
}

internal suspend fun CloudClient.futureOptions(expected: CloudState, row: CloudTask): FutureTemplate {
    var template: FutureTemplate? = null
    run {
        template = requireFuture(expected, row)
        state()
    }
    return requireNotNull(template)
}

internal data class FutureSlot(val date: String, val time: String?, val minutes: Int?) {
    fun display(fa: Boolean): String {
        if (time == null) return date + if (fa) " · بدون ساعت و یادآوری" else " · No time or reminder"
        val reminder = when (minutes) {
            null -> if (fa) "خاموش" else "Off"
            0 -> if (fa) "هم‌زمان" else "At start"
            else -> if (fa) "$minutes دقیقه قبل" else "$minutes min before"
        }
        return "$date $time · $reminder"
    }
}

internal data class FutureDelta(val id: String, val before: FutureSlot?, val after: FutureSlot?)
internal data class FutureReview(
    val epoch: String, val revision: Long, val source: FutureTemplate, val payload: String,
    val changes: List<FutureDelta>
) {
    fun check(epoch: String, revision: Long, current: FutureTemplate) {
        if (epoch != this.epoch || revision != this.revision || current != source) throw CloudError("task.conflict")
    }
}

internal fun JSONObject.reviewFuture(row: CloudTask, payload: JSONObject, result: JSONObject): FutureReview {
    val source = template(row)
    val version = getLong("revision")
    val review = result.optJSONObject("seriesReview")
    val changes = result.optJSONArray("previewChanges")?.objects()
    val ids = result.optJSONArray("resultIds")
    if (result.str("status") != "preview" || result.str("code") != "series.review" ||
        result.str("operationId") != payload.str("previewId") || result.str("entityId") != source.rule.id ||
        result.str("entityVersion") != source.rule.version || result.str("epoch") != getString("epoch") ||
        review?.str("observedRevision") != version.toString() || review.str("changeDigest").isNullOrBlank() ||
        changes == null || ids == null || changes.map { it.str("id") } != List(ids.length()) { ids.getString(it) } ||
        changes.distinctBy { it.str("kind") to it.str("id") }.size != changes.size ||
        changes.none { it.str("kind") == "recurrence" && it.str("id") == source.rule.id } ||
        changes.none { it.str("kind") == "task" && it.str("id") == row.taskId }) throw CloudError("task.conflict")

    // Work on copies only. Never feed an uncommitted reminder to device scheduling.
    val prior = visible("reminder")
    val reminders = prior.toMutableMap()
    for (change in changes.filter { it.str("kind") == "reminder" }) {
        val id = change.getString("id")
        when (change.str("action")) {
            "delete" -> reminders.remove(id)
            "upsert" -> reminders[id] = change.getJSONObject("value")
            else -> throw CloudError("unsupported")
        }
    }
    fun display(id: String, slot: JSONObject?, alerts: Map<String, JSONObject>): FutureSlot? {
        slot ?: return null
        if (slot.str("taskId") != row.taskId) throw CloudError("task.conflict")
        val time = slot.str("plannedTime")
        val alert = alerts.values.singleOrNull { it.str("occurrenceId") == id &&
            it.str("state") == "scheduled" && it.str("channel") == "inApp" }
        if (time == null && alert != null) throw CloudError("task.conflict")
        return FutureSlot(slot.getString("plannedDate"), time, alert?.getInt("minutesBefore"))
    }
    val slots = visible("occurrence")
    val rows = changes.filter { it.str("kind") == "occurrence" }.map { change ->
        val id = change.getString("id")
        val after = when (change.str("action")) {
            "upsert" -> change.getJSONObject("value")
            "delete" -> null
            else -> throw CloudError("unsupported")
        }
        if (after == null && id !in slots) throw CloudError("task.conflict")
        FutureDelta(id, display(id, slots[id], prior), display(id, after, reminders))
    }.sortedBy { it.after?.date ?: it.before?.date }
    return FutureReview(getString("epoch"), version, source, payload.toString(), rows)
}

internal suspend fun CloudClient.previewFuture(expected: CloudState, row: CloudTask, input: FutureInput,
                                              receive: (FutureReview) -> Unit) = run {
    val source = requireFuture(expected, row)
    val id = newId()
    val payload = source.payload(input, id)
    val command = JSONObject().put("type", PREVIEW).put("entityId", source.rule.id)
        .put("baseVersion", source.rule.version).put("operationId", id).put("payload", payload)
    val result = api("sync/push", JSONObject().put("workspaceId", workspace).put("epoch", epoch)
        .put("schemaVersion", 1).put("commands", JSONArray().put(command)))
        .getJSONArray("results").objects().singleOrNull() ?: throw CloudError("task.conflict")
    receive(replica.reviewFuture(row, payload, result))
    state()
}

internal suspend fun CloudClient.applyFuture(expected: CloudState, row: CloudTask, review: FutureReview) = run {
    val source = requireFuture(expected, row)
    review.check(epoch, revision, source)
    sendTask(APPLY_SERIES, source.rule.id, source.rule.version, JSONObject(review.payload))
    state()
}

internal fun JSONObject.matchesFuture(id: String, version: String, payload: JSONObject): Boolean {
    val rule = visible("recurrence")[id] ?: return false
    val task = visible("task").values.singleOrNull { it.str("ruleId") == id } ?: return false
    return rule.str("_version") == version && listOf("frequency", "interval", "monthPolicy").all {
        rule.str(it) == payload.str(it)
    } && listOf("dueTime", "reminderMinutes").all { task.str(it) == payload.str(it) } &&
        (!payload.has("dueTime") || task.str("timeZone") == payload.str("timeZone"))
}
