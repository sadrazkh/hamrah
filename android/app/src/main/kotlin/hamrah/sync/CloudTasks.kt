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
    if (deferTask) {
        enqueueTask(command)
        return
    }
    if (outbox.length() != 0) throw CloudError("edit.busy")
    pushTask(command)
}

internal fun CloudSession.pushTask(command: JSONObject) {
    val operation = command.getString("operationId")
    val body = JSONObject().put("workspaceId", workspace).put("epoch", epoch)
        .put("schemaVersion", 1).put("commands", JSONArray().put(command))

    // One sealed write transitions a queued command into receipt-only reconciliation.
    val pending = outbox.remove(operation) as? JSONObject
        ?: if (command.str("type") in setOf("SetOccurrenceState", "MoveOccurrence", LINK_PROJECT)) taskEdit(command) else null
    taskIntent = JSONObject(command.toString()).put("epoch", epoch)
        .put("deferred", pending).apply {
            if (command.str("type") == "CaptureText") remove("payload")
        }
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
    if (epoch != intent.getString("epoch")) return holdAfterRestore(intent, intent, receipt)
    if (receipt == null && (intent.str("type") in projectCommands || intent.str("type") in calendarCommands)) throw CloudError("task.pending")
    val error = when {
        receipt == null -> "task.rejected"
        receipt.str("status") == "conflict" || receipt.str("code") in
            setOf("project.archived", "target.missing", "series.review_changed", "series.boundary_missing", "calendar.changed", "trash.expired", "occurrence.completed",
                "habit.slot_missing", "focus.overlap", "focus.transition_invalid") -> "task.conflict"
        receipt.str("code") in setOf("task.active_blocks", "block.deadline") -> "task.blocked"
        receipt.str("code") in setOf("draft.rephrase", "draft.invalid") -> "input.invalid"
        receipt.str("status") == "rejected" -> "task.rejected"
        receipt.str("status") == "accepted" -> {
            val id = intent.getString("entityId")
            val version = intent.expectedTaskVersion()
            if (receipt.str("epoch") != epoch || receipt.str("entityId") != id ||
                receipt.str("entityVersion") != version ||
                (receipt.str("revision")?.toLongOrNull() ?: 0L) !in 1L..revision) throw CloudError("task.pending")
            if (intent.str("type") in projectCommands && !replica.projectProof(intent, receipt))
                throw CloudError("task.pending")
            if (intent.str("type") == "ApplyProposal") {
                val blockId = intent.getJSONObject("payload").getJSONArray("targets").getJSONObject(0).getString("id")
                val ids = receipt.optJSONArray("resultIds") ?: throw CloudError("task.pending")
                if ((0 until ids.length()).none { ids.optString(it) == blockId }) throw CloudError("task.pending")
            }
            if (matchesTask(intent, id, version)) null else "task.conflict"
        }
        else -> throw CloudError("task.pending")
    }
    if (error != null) {
        val deferred = intent.optJSONObject("deferred")
        if (deferred != null) {
            // A missing receipt is not evidence that replay would be safe.
            val safe = receipt?.str("status") in setOf("conflict", "rejected") && error == "task.conflict"
            outbox.put(operation, deferred.put("reason", if (safe) "stale" else "inspect"))
        }
    }
    taskIntent = null
    save()
    if (error != null) throw CloudError(error)
}

internal fun JSONObject.expectedTaskVersion() =
    if (str("type") in setOf("CreateTask", "CreateRecurringTask", "CaptureText", "CreateBlock", "ProposeMoves") ||
        str("type") in setOf("CreateProject", "CreateGoal") || str("type") in routineCreates) "1"
    else (getString("baseVersion").toLong() + 1).toString()

internal fun CloudSession.matchesTask(intent: JSONObject, id: String, version: String): Boolean {
    val payload = intent.optJSONObject("payload") ?: intent // Pre-move intents stored state directly.
    val task = replica.optJSONObject("task")?.optJSONObject(id)
    val slot = replica.optJSONObject("occurrence")?.optJSONObject(id)
    return when (intent.optString("type", "SetOccurrenceState")) {
        in calendarCommands -> replica.calendarProof(intent, id, version)
        "CaptureText" -> replica.visible("capture")[id]?.str("_version") == version
        "ReviseDraftItem", "DismissDraftItem" -> replica.visible("draft_item")[id]?.str("_version") == version
        "CreateTask", "CreateRecurringTask" -> task?.str("_version") == version &&
            task.str("title") == payload.str("title") && task.str("dueDate") == payload.str("dueDate") &&
            task.str("dueTime") == payload.str("dueTime") &&
            (task.str("ruleId") != null) == (intent.str("type") == "CreateRecurringTask")
        APPLY_SERIES -> replica.matchesFuture(id, version, payload)
        "ExtendRecurrence" -> replica.visible("recurrence")[id]?.let {
            it.str("_version") == version && it.str("endsOn") == payload.str("endsOn")
        } == true
        "SetReminder" -> slot?.str("_version") == version &&
            slot.str("reminderMinutes") == payload.str("reminderMinutes")
        "SetOccurrenceState" -> slot?.str("_version") == version && slot.str("state") == payload.str("state")
        "MoveOccurrence" -> slot?.str("_version") == version && slot.str("plannedDate") == payload.str("plannedDate") &&
            slot.str("plannedTime") == payload.str("plannedTime") && slot.str("timeZone") == payload.str("timeZone")
        "TrashTask" -> task == null && replica.visible("occurrence").values.none { it.str("taskId") == id }
        "RestoreTask" -> task?.str("_version") == version
        in projectCommands -> replica.matchesProject(intent, version)
        in routineTypes -> replica.matchesRoutine(intent.getString("type"), id, version, payload)
        else -> false
    }
}
