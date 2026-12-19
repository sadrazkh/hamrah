package hamrah.sync

import hamrah.storage.newId
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

internal fun CloudSession.changeTask(task: CloudTask, done: Boolean) {
    if (queue != null) throw CloudError("guest.review_required")
    if (financeIntent != null) throw CloudError("finance.pending")
    if (taskIntent != null) throw CloudError("task.pending")
    if (!task.editable) throw CloudError("unsupported")
    if (task !in tasks() || task.done == done) throw CloudError("task.conflict")

    val target = if (done) "done" else "open"
    val operation = newId()
    val command = JSONObject().put("type", "SetOccurrenceState")
        .put("operationId", operation).put("entityId", task.id).put("baseVersion", task.version)
        .put("payload", JSONObject().put("state", target).put("changedAt", Instant.now().toString()))
    val body = JSONObject().put("workspaceId", workspace).put("epoch", epoch)
        .put("schemaVersion", 1).put("commands", JSONArray().put(command))

    // Keep only reconciliation data. A crash must never schedule a second push.
    taskIntent = JSONObject().put("operationId", operation).put("epoch", epoch)
        .put("entityId", task.id).put("baseVersion", task.version).put("state", target)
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
        receipt.str("status") == "conflict" || receipt.str("code") == "target.missing" -> "task.conflict"
        receipt.str("status") == "rejected" -> "task.rejected"
        receipt.str("status") == "accepted" -> {
            val id = intent.getString("entityId")
            val version = (intent.getString("baseVersion").toLong() + 1).toString()
            if (receipt.str("epoch") != epoch || receipt.str("entityId") != id ||
                receipt.str("entityVersion") != version ||
                (receipt.str("revision")?.toLongOrNull() ?: 0L) !in 1L..revision) throw CloudError("task.pending")
            val occurrence = replica.optJSONObject("occurrence")?.optJSONObject(id)
            if (occurrence?.str("_version") == version && occurrence.str("state") == intent.getString("state"))
                null else "task.conflict"
        }
        else -> throw CloudError("task.pending")
    }
    taskIntent = null
    save()
    if (error != null) throw CloudError(error)
}
