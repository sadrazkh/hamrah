package hamrah.sync

import hamrah.storage.newId
import org.json.JSONArray
import org.json.JSONObject

internal const val CONFIRM_CHANGES = "ConfirmAssistantChanges"
private const val PREVIEW_CHANGES = "PreviewAssistantChanges"

internal fun validSuggestionInput(text: String) =
    text.isNotBlank() && text.length <= 220 && text.none { it.isISOControl() }

internal fun suggestionBody(provider: String, text: String, fa: Boolean): JSONObject {
    if (!validSuggestionInput(text) || !provider.matches(Regex("[a-zA-Z0-9.\\[\\]:-]{1,260}")))
        throw CloudError("input.invalid")
    return JSONObject().put("provider", provider).put("text", text)
        .put("locale", if (fa) "fa-IR" else "en").put("allowExternalProcessing", true)
}

internal fun suggestionText(response: JSONObject): String {
    val result = response.opt("text") as? String ?: throw CloudError("unsupported")
    val parts = result.split('\n')
    if (parts.size > 2 || parts.any { it.isBlank() || it.length > 300 || it.any(Char::isISOControl) })
        throw CloudError("unsupported")
    return result
}

private fun CloudSession.requireAssistant(expected: CloudState) {
    requireScope(expected)
    if (expected.closureSessionId == null ||
        root.getJSONObject("session").str("sessionId") != expected.closureSessionId) throw CloudError("access.denied")
}

internal suspend fun CloudClient.modelProvider(expected: CloudState) = inspect {
    requireAssistant(expected)
    requirePlanCommand("CaptureText")
    val provider = api("assistant/suggest").opt("provider") as? String ?: throw CloudError("unsupported")
    if (!provider.matches(Regex("[a-zA-Z0-9.\\[\\]:-]{1,260}"))) throw CloudError("unsupported")
    provider
}

internal suspend fun CloudClient.modelSuggestion(expected: CloudState, provider: String, text: String,
                                                fa: Boolean, active: () -> Boolean) = inspect {
    requireAssistant(expected)
    suggestionText(suggestOnce(suggestionBody(provider, text, fa), active))
}

internal data class AssistantEdit(
    val type: String, val id: String, val version: String, val changes: Map<String, String>,
    val before: String, val after: String
) {
    val financial get() = type == "CorrectEntry" || type == "CancelEntry"
    fun summary() = "$before → $after"
}

internal fun List<AssistantEdit>.proposal(): JSONObject {
    if (size !in 1..2 || distinctBy { it.id }.size != size || count { it.financial } > 1 ||
        count { it.type == "TrashTask" } > 1) throw CloudError("input.invalid")
    val items = JSONArray()
    for (edit in this) {
        items.put(JSONObject().put("type", edit.type).put("targetId", edit.id).put("version", edit.version)
            .put("changes", JSONObject(edit.changes)))
    }
    return JSONObject().put("source", "user").put("items", items)
}

internal data class ChangeReceipt(
    val id: String, val epoch: String, val revision: Long, val items: List<AssistantEdit>, val body: String
) {
    fun confirm(selected: List<String>): JSONObject {
        if (selected.isEmpty() || selected.distinct() != selected || selected.any { id -> items.none { it.id == id } })
            throw CloudError("input.invalid")
        return JSONObject().put("type", CONFIRM_CHANGES).put("operationId", newId())
            .put("entityId", id).put("baseVersion", "1")
            .put("payload", JSONObject().put("proposal", JSONObject(body)).put("selected", JSONArray(selected)))
    }
}

internal fun JSONObject.reviewed(id: String, epoch: String, revision: Long, items: List<AssistantEdit>,
                                 body: String): ChangeReceipt {
    val ids = optJSONArray("resultIds")
    if (str("operationId") != id || str("entityId") != id || str("entityVersion") != "1" ||
        str("status") != "preview" || str("code") != "assistant.review" || str("epoch") != epoch ||
        ids == null || List(ids.length()) { ids.getString(it) } != items.map { it.id })
        throw CloudError("task.conflict")
    return ChangeReceipt(id, epoch, revision, items, body)
}

internal suspend fun CloudClient.previewChanges(expected: CloudState, edits: List<AssistantEdit>) = inspect {
    requireAssistant(expected)
    val payload = edits.proposal()
    val id = newId()
    val supported = api("capabilities").getJSONArray("supportedCommands")
    if (!List(supported.length()) { supported.getString(it) }.containsAll(listOf(PREVIEW_CHANGES, CONFIRM_CHANGES)))
        throw CloudError("unsupported")
    val command = JSONObject().put("type", PREVIEW_CHANGES).put("operationId", id).put("entityId", id)
        .put("baseVersion", JSONObject.NULL).put("payload", payload)
    val receipt = api("sync/push", JSONObject().put("workspaceId", workspace).put("epoch", epoch)
        .put("schemaVersion", 1).put("commands", JSONArray().put(command)))
        .getJSONArray("results").objects().singleOrNull() ?: throw CloudError("task.conflict")
    receipt.reviewed(id, epoch, revision, edits, payload.toString())
}

internal suspend fun CloudClient.confirmChanges(expected: CloudState, review: ChangeReceipt, ids: List<String>) = run {
    requireAssistant(expected)
    if (epoch != review.epoch || revision != review.revision) throw CloudError("task.conflict")
    sendFinance(review.confirm(ids), review.items.filter { it.id in ids }.joinToString("\n") { it.summary() })
    state()
}

private fun JSONObject.selectedChanges(): List<JSONObject> {
    val payload = getJSONObject("payload")
    val ids = payload.getJSONArray("selected")
    val selected = List(ids.length()) { ids.getString(it) }
    return payload.getJSONObject("proposal").getJSONArray("items").objects()
        .filter { it.str("targetId") in selected }
}

internal fun JSONObject.matchesChangeWarning(command: JSONObject, account: String?): Boolean {
    val edit = command.selectedChanges().singleOrNull { it.str("type") == "CorrectEntry" } ?: return false
    val current = edit.getJSONObject("changes").str("effectiveEntryId") ?: return false
    if (account == null || ledger().entries.none { it.kind == "expense" && it.id == current &&
            it.root == edit.str("targetId") && it.version == edit.str("version") }) return false
    return visible("posting").values.any {
        it.str("entryId") == current && it.str("accountId") == account && it.str("side") == "credit"
    }
}

internal fun JSONObject.matchesChangeReceipt(command: JSONObject, receipt: JSONObject, epoch: String, revision: Long): Boolean {
    if (receipt.str("operationId") != command.str("operationId") || receipt.str("entityId") != command.str("entityId") ||
        receipt.str("epoch") != epoch || receipt.str("entityVersion") != "1" || receipt.str("status") != "accepted" ||
        (receipt.str("revision")?.toLongOrNull() ?: 0L) !in 1..revision) return false
    val ids = receipt.optJSONArray("resultIds") ?: return false
    val results = List(ids.length()) { ids.getString(it) }.toSet()
    return command.selectedChanges().all { edit ->
        val id = edit.getString("targetId")
        when (edit.str("type")) {
            "TrashTask", "ReviseDraftItem", "DismissDraftItem" -> id in results
            "CorrectEntry", "CancelEntry" -> {
                val changes = edit.getJSONObject("changes")
                val old = changes.getString("effectiveEntryId")
                val rows = visible("entry").filterKeys { it in results }.values
                rows.any { it.str("reversesId") == old } && (edit.str("type") == "CancelEntry" ||
                    rows.any { it.str("replacesId") == old && it.str("rootEntryId") == id })
            }
            else -> false
        }
    }
}
