package hamrah.sync

import hamrah.storage.newId
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId

data class CloudDraft(
    val id: String, val capture: String, val version: String, val intent: String,
    val ready: Boolean, val missing: List<String>, val data: Map<String, String>
)

internal fun JSONObject.draftRows(): List<CloudDraft> =
    visible("draft_item").entries.filter { it.value.str("state") in setOf("ready", "incomplete") }
        .sortedWith(compareByDescending<Map.Entry<String, JSONObject>> { it.value.getString("captureId") }
            .thenBy { it.value.getInt("position") })
        .map { (id, value) ->
            val missing = value.getJSONArray("missing")
            val payload = value.getJSONObject("payload")
            CloudDraft(id, value.getString("captureId"), value.getString("_version"), value.getString("intent"),
                value.str("state") == "ready", List(missing.length()) { missing.getString(it) },
                payload.keys().asSequence().associateWith { payload.getString(it) })
        }

private fun CloudSession.draftWrite(type: String, id: String, version: String?, payload: JSONObject): CloudState {
    requirePlanCommand(type)
    pushTask(JSONObject().put("type", type).put("operationId", newId()).put("entityId", id)
        .put("baseVersion", version ?: JSONObject.NULL).put("payload", payload))
    return state()
}

internal suspend fun CloudClient.captureText(expected: CloudState, text: String, fa: Boolean) = run {
    requireScope(expected)
    if (text.isBlank() || text.length > 4000) throw CloudError("input.invalid")
    draftWrite("CaptureText", newId(), null, JSONObject().put("text", text.trim())
        .put("capturedAt", Instant.now().toString()).put("timeZone", "Asia/Tehran")
        .put("locale", if (fa) "fa-IR" else "en").put("allowExternalProcessing", false))
}

internal suspend fun CloudClient.changeDraft(
    expected: CloudState, item: CloudDraft, field: String? = null, value: String = ""
) = run {
    requireScope(expected)
    if (item !in replica.draftRows()) throw CloudError("task.conflict")
    if (field == null) draftWrite("DismissDraftItem", item.id, item.version, JSONObject())
    else draftWrite("ReviseDraftItem", item.id, item.version,
        JSONObject().put("field", field).put("mode", "choice").put("value", value.trim()))
}

internal fun List<CloudDraft>.canApproveTogether(editing: Boolean): Boolean =
    !editing && size == 2 && first().capture.isNotBlank() && first().capture == last().capture &&
        first().id != last().id && all { it.ready && it.missing.isEmpty() } &&
        map { it.intent }.toSet() == setOf("CreateTask", "RecordExpense")

internal fun JSONObject.matchesDraftWarning(command: JSONObject, account: String?): Boolean {
    if (account == null) return false
    val selected = command.getJSONObject("payload").getJSONArray("items").objects()
    val rows = draftRows().associateBy { it.id }
    val current = selected.map { selection ->
        rows[selection.str("itemId")]?.takeIf {
            it.capture == command.str("entityId") && it.version == selection.str("version") &&
                it.ready && it.missing.isEmpty()
        } ?: return false
    }
    if (current.size != 1 && !current.canApproveTogether(false)) return false
    return current.singleOrNull { it.intent == "RecordExpense" }?.data?.get("accountId") == account
}

internal fun JSONObject.draftApproval(selected: List<CloudDraft>): JSONObject {
    if (selected.size != 1 && !selected.canApproveTogether(false)) throw CloudError("input.invalid")
    val rows = draftRows()
    val targets = JSONArray()
    val items = JSONArray()
    fun target(kind: String, id: String?) {
        val version = id?.let { optJSONObject(kind)?.optJSONObject(it)?.str("_version") }
            ?: throw CloudError("task.conflict")
        targets.put(JSONObject().put("kind", kind).put("id", id).put("version", version))
    }
    for (item in selected) {
        if (!item.ready || item.missing.isNotEmpty() || item !in rows) throw CloudError("task.conflict")
        items.put(JSONObject().put("itemId", item.id).put("version", item.version))
        when (item.intent) {
            "CreateTask" -> visible("calendar_state").keys.forEach { target("calendar_state", it) }
            "RecordExpense" -> {
                target("ledger_account", item.data["accountId"])
                val category = item.data["categoryId"] ?: throw CloudError("task.conflict")
                target("category", category)
                target("ledger_account", visible("category")[category]?.str("accountId"))
            }
            else -> throw CloudError("unsupported")
        }
    }
    return JSONObject().put("type", "ConfirmDraftItems").put("operationId", newId())
        .put("entityId", selected.first().capture).put("baseVersion", "1")
        .put("payload", JSONObject().put("items", items).put("targets", targets))
}

internal fun CloudDraft.description(ledger: CloudFinanceState): String {
    if (intent == "CreateTask") return listOfNotNull(data["title"], data["dueDate"], data["dueTime"],
        data["timeZone"]).joinToString(" · ")
    val whenSpent = data["occurredAt"]?.let {
        Instant.parse(it).atZone(ZoneId.of(data["timeZone"] ?: "Asia/Tehran")).toLocalDateTime()
            .withSecond(0).withNano(0).toString().replace('T', ' ')
    }
    return listOfNotNull(data["amount"]?.let { "$it IRR" }, whenSpent, data["timeZone"],
        ledger.accounts.find { it.id == data["accountId"] }?.name,
        ledger.categories.find { it.id == data["categoryId"] }?.name).joinToString(" · ")
}

internal suspend fun CloudClient.confirmDraft(expected: CloudState, vararg items: CloudDraft) = run {
    requireScope(expected)
    val command = replica.draftApproval(items.toList())
    sendFinance(command, items.joinToString("\n") { it.description(expected.finance) })
    state()
}
