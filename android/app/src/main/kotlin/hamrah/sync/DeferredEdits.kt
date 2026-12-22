package hamrah.sync

import hamrah.storage.newId
import org.json.JSONObject
import java.time.Instant

/** A projection, not the command. UI decisions are matched back to sealed storage. */
@ConsistentCopyVisibility
data class QueuedEdit internal constructor(
    val id: String, val type: String, val title: String, val reason: String?,
    val requestedDate: String?, val requestedTime: String?, val requestedDone: Boolean?,
    val current: CloudTask?, val canReapply: Boolean,
    internal val parent: String?, internal val scope: String,
    val projectName: String? = null, val unlinkProject: Boolean = false
)

private val moneyTypes = setOf("CreateAccount", "Transfer", "RecordExpense", "RecordIncome", "CorrectEntry", "CancelEntry")

private fun CloudSession.editRecord(command: JSONObject, parent: String? = null): JSONObject =
    JSONObject().put("command", JSONObject(command.toString())).put("epoch", epoch)
        .put("revision", revision.toString()).put("key", parent ?: command.getString("entityId"))
        .put("parent", parent).put("queuedAt", Instant.now().toString())

private fun CloudSession.putEdit(record: JSONObject) {
    if (state().ownerId == null) throw CloudError("access.denied")
    val id = identifier(record.getJSONObject("command").getString("operationId"))
    if (outbox.has(id) || outbox.length() >= 100) throw CloudError("edit.busy")
    val key = record.getString("key")
    if (outbox.keys().asSequence().any { outbox.getJSONObject(it).str("key") == key })
        throw CloudError("edit.busy")
    outbox.put(id, record)
    save()
}

internal fun CloudSession.enqueueTask(command: JSONObject) = putEdit(taskEdit(command))

internal fun CloudSession.taskEdit(command: JSONObject): JSONObject {
    val id = command.getString("entityId")
    val task = when (command.str("type")) {
        "TrashTask", LINK_PROJECT -> tasks().firstOrNull { it.taskId == id }
        "RestoreTask" -> null // Never persist deleted content.
        else -> tasks().singleOrNull { it.id == id }
    }
    return editRecord(command, task?.taskId ?: id).put("parentVersion", task?.taskVersion)
}

internal fun CloudSession.enqueueFinance(command: JSONObject, summary: String) {
    if (command.str("type") !in moneyTypes || command.has("warnings")) throw CloudError("unsupported")
    putEdit(editRecord(command).put("title", summary))
}

internal fun CloudSession.queuedEdits(): List<QueuedEdit> {
    if (outbox.length() == 0) return emptyList()
    val tasks = tasks()
    return outbox.keys().asSequence().sortedBy { Instant.parse(outbox.getJSONObject(it).getString("queuedAt")) }.map { id ->
        val item = outbox.getJSONObject(id)
        val command = item.getJSONObject("command")
        val type = command.getString("type")
        val target = command.getString("entityId")
        val payload = command.getJSONObject("payload")
        val parent = item.str("parent")
        val sameEpoch = item.str("epoch") == replica.str("epoch")
        val current = if (!sameEpoch || parent == null) null else if (type == "TrashTask" || type == LINK_PROJECT) tasks.firstOrNull { it.taskId == target }
            else tasks.firstOrNull { it.id == target && it.taskId == parent }
        val day = payload.str("plannedDate")
        val time = payload.str("plannedTime")
        val done = payload.str("state")?.let { it == "done" }
        val reason = when {
            item.str("reason") == "recovered" && item.str("reviewEpoch") != replica.str("epoch") -> "inspect"
            item.str("reason") in setOf("inspect", "recovered") -> item.str("reason")
            !sameEpoch -> "epoch"
            else -> item.str("reason")
        }
        val canReapply = reason == "stale" && current != null && current.editable && when (type) {
            "SetOccurrenceState" -> done != null && current.done != done
            "MoveOccurrence" -> day != null && payload.str("timeZone") == (current.timeZone ?: "Asia/Tehran") &&
                current.moveTarget(day, time) != null
            else -> false
        }
        val title = if (parent == null) item.getString("title") else current?.title.orEmpty()
        val project = if (sameEpoch && type == LINK_PROJECT) payload.str("projectId")?.let {
            replica.visible("project")[it]?.str("title") ?: it.takeLast(8)
        } else null
        QueuedEdit(id, type, title, reason, day, time, done, current, canReapply, parent, taskScope,
            project, type == LINK_PROJECT && payload.opt("unlink") == true)
    }.toList()
}

internal fun CloudSession.removeSelected(edit: QueuedEdit): JSONObject {
    if (state().ownerId == null || edit !in queuedEdits()) throw CloudError("task.conflict")
    return outbox.remove(edit.id) as JSONObject
}

internal fun CloudSession.reapply(edit: QueuedEdit) {
    checkTaskWrite()
    if (!edit.canReapply) throw CloudError("task.conflict")
    val task = requireNotNull(edit.current)
    val original = removeSelected(edit)
    val command = original.getJSONObject("command").put("operationId", newId())
        .put("baseVersion", requireNotNull(task.version))
    if (edit.type == "SetOccurrenceState") command.getJSONObject("payload").put("changedAt", Instant.now().toString())
    // The superseding operation and removal of the old one share one atomic write.
    enqueueTask(command)
    pushTask(command)
}

private fun CloudSession.stale(item: JSONObject, edit: QueuedEdit): Boolean {
    val command = item.getJSONObject("command")
    return when (edit.type) {
        "SetOccurrenceState", "MoveOccurrence" -> edit.current?.editable != true ||
            command.str("baseVersion") != edit.current.version || item.str("parentVersion") != edit.current.taskVersion
        "TrashTask" -> edit.current == null || command.str("baseVersion") != edit.current.taskVersion ||
            command.getJSONObject("payload").str("calendarVersion") != edit.current.calendarVersion
        LINK_PROJECT -> !replica.canLink(command)
        "RestoreTask" -> false // Server verifies tombstone version and expiry atomically.
        else -> item.str("revision") != revision.toString()
    }
}

internal fun CloudSession.synchronizeEdits(canContinue: () -> Boolean = { true }) {
    when {
        taskIntent != null -> resolveTask()
        financeIntent != null -> resolveFinance()
        else -> refreshReplica()
    }
    if (queue != null || financeIntent != null || taskIntent != null) return
    // Re-project after each pull. Limit a single job so background work can yield.
    repeat(8) {
        if (!canContinue()) return
        val edit = queuedEdits().firstOrNull { it.reason == null } ?: return
        val row = outbox.getJSONObject(edit.id)
        if (stale(row, edit)) {
            row.put("reason", "stale")
            save()
            return@repeat
        }
        val command = row.getJSONObject("command")
        // The worker may have stopped while a synchronous pull or earlier push was in flight.
        if (!canContinue()) return
        if (edit.type == LINK_PROJECT) {
            requirePlanCommand(LINK_PROJECT)
            if (!canContinue()) return
        }
        if (edit.parent != null) pushTask(command) else {
            // A ledger change after the review always needs a new review, even in the same drain.
            sendFinance(command, edit.title, canContinue = canContinue)
            if (financeIntent != null) return
        }
    }
}
