package hamrah.sync

import hamrah.storage.newId
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

internal fun CloudSession.checkTaskWrite() {
    if (queue != null) throw CloudError("guest.review_required")
    if (financeIntent != null) throw CloudError("finance.pending")
    if (taskIntent != null) throw CloudError("task.pending")
}

internal fun CloudSession.changeTask(task: CloudTask, done: Boolean) {
    checkTaskWrite()
    if (!task.editable) throw CloudError("unsupported")
    if (task !in tasks() || task.done == done) throw CloudError("task.conflict")

    val target = if (done) "done" else "open"
    sendTask("SetOccurrenceState", task.id, requireNotNull(task.version),
        JSONObject().put("state", target).put("changedAt", Instant.now().toString()))
}

internal fun CloudSession.sendTask(type: String, id: String, version: String, payload: JSONObject) {
    val operation = newId()
    val command = JSONObject().put("type", type)
        .put("operationId", operation).put("entityId", id).put("baseVersion", version)
        .put("payload", payload)
    val body = JSONObject().put("workspaceId", workspace).put("epoch", epoch)
        .put("schemaVersion", 1).put("commands", JSONArray().put(command))

    // Keep only reconciliation data. A crash must never schedule a second push.
    taskIntent = JSONObject().put("operationId", operation).put("epoch", epoch)
        .put("entityId", id).put("baseVersion", version).put("type", type).put("payload", payload)
    save()
    val result = try {
        api("sync/push", body).getJSONArray("results").objects().singleOrNull()
            ?: throw CloudError("task.pending")
    } catch (e: CloudError) {
        when (e.code) {
            "sync.epoch_changed" -> return resolveTask()
            "access.denied", "access.forbidden", "storage" -> throw e
            else -> throw CloudError("task.pending")
        }
    }
    resolveTask(result)
}

internal fun CloudSession.resolveTask(result: JSONObject? = null) {
    val intent = requireNotNull(taskIntent)
    val operation = identifier(intent.getString("operationId"))
    val receipt = result ?: try {
        api("sync/receipts/$operation?workspaceId=$workspace")
    } catch (e: CloudError) {
        if (e.code != "receipt.missing") throw e
        null
    }
    if (receipt != null && receipt.str("operationId") != operation) throw CloudError("task.pending")
    try {
        refreshReplica()
    } catch (e: CloudError) {
        if (e.code in setOf("access.denied", "access.forbidden", "storage")) throw e
        throw CloudError("task.pending")
    }
    val error = when {
        epoch != intent.getString("epoch") -> "task.conflict"
        receipt == null -> "task.rejected"
        receipt.str("status") == "conflict" || receipt.str("code") in
            setOf("target.missing", "calendar.changed", "trash.expired", "occurrence.completed") -> "task.conflict"
        receipt.str("code") in setOf("task.active_blocks", "block.deadline") -> "task.blocked"
        receipt.str("status") == "rejected" -> "task.rejected"
        receipt.str("status") == "accepted" -> {
            val id = intent.getString("entityId")
            val version = (intent.getString("baseVersion").toLong() + 1).toString()
            if (receipt.str("epoch") != epoch || receipt.str("entityId") != id ||
                receipt.str("entityVersion") != version ||
                (receipt.str("revision")?.toLongOrNull() ?: 0L) !in 1L..revision) throw CloudError("task.pending")
            if (matchesTask(intent, id, version)) null else "task.conflict"
        }
        else -> throw CloudError("task.pending")
    }
    taskIntent = null
    save()
    if (error != null) throw CloudError(error)
}

private fun CloudSession.matchesTask(intent: JSONObject, id: String, version: String): Boolean {
    val payload = intent.optJSONObject("payload") ?: intent // Pre-move intents stored state directly.
    val task = replica.optJSONObject("task")?.optJSONObject(id)
    val slot = replica.optJSONObject("occurrence")?.optJSONObject(id)
    return when (intent.optString("type", "SetOccurrenceState")) {
        "SetOccurrenceState" -> slot?.str("_version") == version && slot.str("state") == payload.str("state")
        "MoveOccurrence" -> slot?.str("_version") == version && slot.str("plannedDate") == payload.str("plannedDate") &&
            slot.str("plannedTime") == payload.str("plannedTime") && slot.str("timeZone") == payload.str("timeZone")
        "TrashTask" -> task == null && replica.visible("occurrence").values.none { it.str("taskId") == id }
        "RestoreTask" -> task?.str("_version") == version
        else -> false
    }
}
