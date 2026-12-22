package hamrah.sync

import hamrah.finance.asciiDigits
import hamrah.storage.newId
import org.json.JSONObject

internal const val LINK_PROJECT = "SetTaskProject"
internal val projectCommands = setOf("CreateProject", "ArchiveProject", "CreateGoal", "LogGoalProgress", LINK_PROJECT)

private fun projectCommand(type: String, payload: JSONObject, id: String = newId(), version: String? = null) =
    JSONObject().put("type", type).put("operationId", newId()).put("entityId", id)
        .put("baseVersion", version ?: JSONObject.NULL).put("payload", payload)

private fun day(value: String) = asciiDigits(value.trim()).also { require(validFinanceDay(it)) }
private fun counter(value: String) = requireNotNull(asciiDigits(value.trim()).toLongOrNull()).also { require(it > 0) }
private fun title(value: String) = value.trim().also { require(it.length in 1..240) }

internal fun newProject(name: String, start: String, due: String): JSONObject {
    val payload = JSONObject().put("title", title(name))
    if (start.isNotBlank()) payload.put("startsOn", day(start))
    if (due.isNotBlank()) payload.put("dueOn", day(due))
    require(start.isBlank() || due.isBlank() || day(start) <= day(due))
    return projectCommand("CreateProject", payload)
}

internal fun archiveProject(project: CloudProject): JSONObject {
    require(!project.archived)
    return projectCommand("ArchiveProject", JSONObject(), project.id, requireNotNull(project.version))
}

private fun membership(project: CloudProject): JSONObject {
    require(!project.archived)
    return JSONObject().put("projectId", project.id).put("projectVersion", requireNotNull(project.version))
}

internal fun linkProject(task: CloudTask, project: CloudProject?): JSONObject =
    projectCommand(LINK_PROJECT, project?.let(::membership) ?: JSONObject().put("unlink", true),
        task.taskId, requireNotNull(task.taskVersion))

internal fun newGoal(project: CloudProject, name: String, target: String, unit: String, due: String,
    financial: Boolean): JSONObject {
    val measure = if (financial) "IRR" else unit.trim()
    require(measure.length in 1..32)
    val payload = membership(project).put("title", title(name)).put("source", if (financial) "finance" else "manual")
        .put("target", counter(target).toString()).put("unit", measure)
    if (due.isNotBlank()) payload.put("dueOn", day(due))
    return projectCommand("CreateGoal", payload)
}

internal fun logGoal(goal: ProjectGoal, amount: String, date: String): JSONObject {
    val total = requireNotNull(goal.manualTotal).toLong()
    val delta = counter(amount)
    require(delta <= Long.MAX_VALUE - total)
    return projectCommand("LogGoalProgress", JSONObject().put("delta", delta.toString()).put("milestoneDay", day(date)),
        goal.id, requireNotNull(goal.version))
}

internal fun JSONObject.canLink(cmd: JSONObject): Boolean {
    val task = visible("task")[cmd.getString("entityId")] ?: return false
    val current = task.str("projectId")
    val projects = visible("project")
    if (task.str("_version") != cmd.str("baseVersion") ||
        current != null && projects[current]?.str("state") != "active") return false
    val payload = cmd.getJSONObject("payload")
    val target = payload.str("projectId") ?: return payload.opt("unlink") == true && current != null
    val project = projects[target] ?: return false
    return current != target && project.str("state") == "active" && !payload.has("unlink") &&
        project.str("_version") == payload.getString("projectVersion")
}

internal suspend fun CloudClient.writeProject(expected: CloudState, command: JSONObject, defer: Boolean) = run {
    requireScope(expected)
    val type = command.getString("type")
    if (type !in projectCommands || defer && type != LINK_PROJECT) throw CloudError("unsupported")
    if (type == LINK_PROJECT && !replica.canLink(command)) throw CloudError("task.conflict")
    if (defer) enqueueTask(command)
    else {
        requirePlanCommand(type)
        pushTask(command)
    }
    state()
}

private fun JSONObject.milestone(cmd: JSONObject, version: String): String? {
    val payload = cmd.getJSONObject("payload")
    return visible("goal_progress").entries.singleOrNull { (_, row) ->
        row.str("goalId") == cmd.str("entityId") && row.str("goalVersion") == version &&
            row.str("milestoneDay") == payload.str("milestoneDay") && row.str("delta") == payload.str("delta")
    }?.key
}

internal fun JSONObject.projectProof(cmd: JSONObject, receipt: JSONObject): Boolean {
    val ids = receipt.optJSONArray("resultIds") ?: return false
    val results = (0 until ids.length()).map { ids.getString(it) }
    return cmd.str("entityId") in results && (cmd.str("type") != "LogGoalProgress" ||
        milestone(cmd, cmd.expectedTaskVersion()) in results)
}

internal fun JSONObject.matchesProject(cmd: JSONObject, version: String): Boolean {
    val id = cmd.getString("entityId")
    val payload = cmd.getJSONObject("payload")
    val type = cmd.getString("type")
    val row = visible(when(type) {
        LINK_PROJECT -> "task"
        "CreateProject", "ArchiveProject" -> "project"
        else -> "goal"
    })[id] ?: return false
    if (type == "LogGoalProgress") return row.str("source") == "manual" &&
        (row.str("_version")?.toLongOrNull() ?: 0) >= version.toLong() && milestone(cmd, version) != null
    if (row.str("_version") != version) return false
    return when (type) {
        LINK_PROJECT -> row.str("projectId") == payload.str("projectId")
        "ArchiveProject" -> row.str("state") == "archived"
        "CreateProject" -> row.str("state") == "active" &&
            listOf("title", "startsOn", "dueOn").all { row.str(it) == payload.str(it) }
        "CreateGoal" -> listOf("title", "projectId", "source", "target", "unit", "dueOn")
            .all { row.str(it) == payload.str(it) }
        else -> false
    }
}
