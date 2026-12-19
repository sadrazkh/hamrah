package hamrah.sync

import hamrah.planning.parsePlan
import java.time.Instant
import java.time.ZoneId
import org.json.JSONObject

data class CloudTrashItem(
    val taskId: String, val title: String, val version: String,
    val deletedAt: Instant, val expiresAt: Instant, internal val scope: String
)

internal data class MoveTarget(val day: String, val time: String?, val zone: String)

internal fun CloudTask.moveTarget(day: String, time: String?): MoveTarget? {
    if (!editable || done) return null
    val parsed = parsePlan(title, day, time.orEmpty()) ?: return null
    if (parsed.date.year !in 1900..2200) return null
    val zone = timeZone ?: "Asia/Tehran"
    if (parsed.time != null) {
        val rules = runCatching { ZoneId.of(zone).rules }.getOrNull() ?: return null
        if (rules.getValidOffsets(parsed.date.atTime(parsed.time)).size != 1) return null
    }
    val target = MoveTarget(parsed.date.toString(), parsed.time?.toString(), zone)
    return target.takeUnless { target.day == date && target.time == this.time }
}

internal fun CloudSession.move(task: CloudTask, day: String, time: String?) {
    checkTaskWrite()
    if (task !in tasks()) throw CloudError("task.conflict")
    val target = task.moveTarget(day, time) ?: throw CloudError("task.schedule")
    val body = JSONObject().put("plannedDate", target.day)
        .put("plannedTime", target.time).put("timeZone", target.zone)
    sendTask("MoveOccurrence", task.id, requireNotNull(task.version), body)
}

internal fun CloudSession.archive(task: CloudTask) {
    checkTaskWrite()
    if (task !in tasks() || task.taskVersion == null) throw CloudError("task.conflict")
    sendTask("TrashTask", task.taskId, task.taskVersion, JSONObject().put("calendarVersion", task.calendarVersion))
}

internal fun CloudSession.recover(item: CloudTrashItem) {
    checkTaskWrite()
    if (item.scope != taskScope || item.expiresAt <= Instant.now()) throw CloudError("task.conflict")
    sendTask("RestoreTask", item.taskId, item.version, JSONObject())
}

// Deleted titles live only on this screen. Each restore uses the observed tombstone version.
internal fun CloudSession.trashScreen(): CloudState {
    checkTaskWrite()
    val items = mutableListOf<CloudTrashItem>()
    val seen = hashSetOf<String>()
    var after = ""
    do {
        val page = api("sync/trash?workspaceId=$workspace$after")
        for (row in page.getJSONArray("items").objects()) {
            val id = identifier(row.getString("taskId"))
            val version = row.getString("version")
            if (!seen.add(id) || (version.toLongOrNull() ?: 0L) < 1L) throw CloudError("server")
            items += CloudTrashItem(id, row.getString("title"), version, Instant.parse(row.getString("deletedAt")),
                Instant.parse(row.getString("expiresAt")), taskScope)
        }
        val next = page.str("nextAfter") ?: break
        if (next != items.lastOrNull()?.taskId || after == "&after=$next") throw CloudError("server")
        after = "&after=$next"
    } while (true)
    return state().copy(trash = items.sortedByDescending { it.deletedAt })
}
