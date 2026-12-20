package hamrah.sync

import hamrah.planning.parsePlan
import hamrah.storage.newId
import org.json.JSONObject

internal data class PlanInput(
    val title: String, val date: String, val time: String = "",
    val frequency: String = "once", val endsOn: String = "", val interval: Int = 1,
    val calendar: String = "persian", val monthPolicy: String = "clamp", val reminderMinutes: Int = 10
) {
    val type get() = if (frequency == "once") "CreateTask" else "CreateRecurringTask"
    fun payload(): JSONObject? {
        val fields = JSONObject().put("title", title.trim())
        if (title.isBlank() || title.length > 240) return null
        if (date.isBlank() && time.isBlank() && frequency == "once") return fields
        val due = parsePlan(title, date, time) ?: return null
        if (due.date.year !in 1900..2200) return null
        fields.put("dueDate", due.date.toString())
        if (due.time != null) {
            if (reminderMinutes !in -1..10080) return null
            fields.put("dueTime", due.time.toString()).put("timeZone", "Asia/Tehran")
                .put("reminderMinutes", reminderMinutes)
        }
        if (frequency != "once") {
            val end = parsePlan(title, endsOn, "")?.date ?: return null
            if (end < due.date || end.year !in 1900..2200 || interval !in 1..365 ||
                calendar !in setOf("persian", "gregorian") || monthPolicy !in setOf("clamp", "skip") ||
                frequency !in setOf("daily", "weekly", "monthly", "yearly")) return null
            fields.put("frequency", frequency).put("endsOn", end.toString()).put("interval", interval)
                .put("calendar", calendar).put("monthPolicy", monthPolicy)
        }
        return fields
    }
}

internal fun CloudSession.requireScope(expected: CloudState) {
    checkTaskWrite()
    if (outbox.length() != 0) throw CloudError("edit.busy")
    if (!signedIn || origin != expected.origin || workspace != expected.workspaceId ||
        owner != expected.ownerId || epoch != expected.finance.epoch || revision != expected.revision)
        throw CloudError("task.conflict")
}

internal fun CloudSession.requirePlanCommand(type: String) {
    val supported = api("capabilities").getJSONArray("supportedCommands")
    if ((0 until supported.length()).none { supported.getString(it) == type }) throw CloudError("unsupported")
}

internal suspend fun CloudClient.createPlan(expected: CloudState, input: PlanInput) = run {
    requireScope(expected)
    val payload = input.payload() ?: throw CloudError("task.schedule")
    requirePlanCommand(input.type)
    pushTask(JSONObject().put("type", input.type).put("operationId", newId()).put("entityId", newId())
        .put("baseVersion", JSONObject.NULL).put("payload", payload))
    state()
}

internal suspend fun CloudClient.setReminder(task: CloudTask, minutes: Int) = run {
    checkTaskWrite()
    if (task !in tasks() || !task.editable || task.done || task.time == null || minutes !in -1..10080)
        throw CloudError("task.conflict")
    requirePlanCommand("SetReminder")
    sendTask("SetReminder", task.id, requireNotNull(task.version), JSONObject().put("reminderMinutes", minutes))
    state()
}

internal fun CloudSeries.extension(value: String): String? =
    parsePlan("series", value, "")?.date?.toString()?.takeIf { validFinanceDay(it) && it > endsOn }

internal suspend fun CloudClient.extendSeries(task: CloudTask, endsOn: String) = run {
    checkTaskWrite()
    val rule = task.series ?: throw CloudError("task.conflict")
    if (task !in tasks() || task.scope != taskScope) throw CloudError("task.conflict")
    val through = rule.extension(endsOn) ?: throw CloudError("task.schedule")
    requirePlanCommand("ExtendRecurrence")
    sendTask("ExtendRecurrence", rule.id, rule.version, JSONObject().put("endsOn", through))
    state()
}
