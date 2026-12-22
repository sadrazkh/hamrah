package hamrah.sync

import org.json.JSONObject

data class ProjectMilestone(val day: String, val delta: String)
data class ProjectGoal(val id: String, val title: String, val target: String, val unit: String,
    val manualTotal: String?, val milestones: List<ProjectMilestone>, val version: String? = null, val due: String? = null)
data class ProjectTask(val id: String, val title: String, val done: Boolean)
data class CloudProject(val id: String, val title: String, val archived: Boolean,
    val start: String?, val due: String?, val tasks: List<ProjectTask>, val goals: List<ProjectGoal>,
    val version: String? = null)

internal fun JSONObject.cloudProjects(): List<CloudProject> {
    val tasks = visible("task").entries.groupBy { it.value.str("projectId") }
    val goals = visible("goal").entries.groupBy { it.value.str("projectId") }
    val history = visible("goal_progress").values.groupBy { it.str("goalId") }
    return visible("project").mapNotNull { (id, row) ->
        val title = row.str("title") ?: return@mapNotNull null
        val state = row.str("state")
        if (state !in setOf("active", "archived")) return@mapNotNull null
        val linkedTasks = tasks[id].orEmpty().mapNotNull { (key, task) ->
            task.str("title")?.let { ProjectTask(key, it, task.str("state") == "done") }
        }
        val linkedGoals = goals[id].orEmpty().mapNotNull goalRow@ { (goalId, goal) ->
            val goalTitle = goal.str("title") ?: return@goalRow null
            val target = goal.str("target") ?: return@goalRow null
            val unit = goal.str("unit") ?: return@goalRow null
            val manual = goal.str("source") == "manual"
            val milestones = if (manual) history[goalId].orEmpty()
                .sortedByDescending { it.str("goalVersion")?.toLongOrNull() }
                .mapNotNull milestone@ { item ->
                    val day = item.str("milestoneDay") ?: return@milestone null
                    val delta = item.str("delta") ?: return@milestone null
                    ProjectMilestone(day, delta)
                } else emptyList()
            ProjectGoal(goalId, goalTitle, target, unit, if (manual) goal.str("manualTotal") else null, milestones,
                goal.str("_version"), goal.str("dueOn"))
        }
        CloudProject(id, title, state == "archived", row.str("startsOn"), row.str("dueOn"), linkedTasks, linkedGoals, row.str("_version"))
    }
}
