package hamrah

/** Projects scoped by the caller. A preview never changes task membership or goal progress. */
internal object ProjectHistoryPreview {
    enum class Language { English, Persian }
    enum class Direction { LeftToRight, RightToLeft }
    enum class ProjectStatus { Open, Archived }
    enum class TaskStatus { Open, Completed }
    enum class Source { Manual, Finance }
    enum class Reason { Missing, Stale, Archived }

    data class Project(val id: String, val title: String, val status: ProjectStatus, val version: String)
    data class Task(val id: String, val projectId: String, val title: String, val status: TaskStatus)
    data class Goal(val id: String, val projectId: String, val title: String, val source: Source, val milestoneDay: String?)
    data class Pending(val taskId: String, val targetProjectId: String, val reviewedVersion: String)
    data class Input(
        val language: Language,
        val visible: Boolean,
        val historyProjectId: String?,
        val projects: List<Project>,
        val tasks: List<Task>,
        val goals: List<Goal>,
        val pending: Pending?
    )
    data class ProjectRow(val project: Project, val statusLabel: String)
    data class TaskRow(val task: Task, val statusLabel: String)
    data class GoalRow(val goal: Goal, val manualInput: Boolean)
    data class History(val project: ProjectRow, val tasks: List<TaskRow>, val goals: List<GoalRow>)
    data class LinkReview(val pending: Pending, val reasons: List<Reason>)

    sealed interface Present {
        data class Hidden(val pendingTaskId: String?) : Present
        data class Empty(val pendingTaskId: String?) : Present
        data class Ready(
            val direction: Direction,
            val projects: List<ProjectRow>,
            val history: History?,
            val pending: LinkReview?
        ) : Present
    }

    private data class Labels(val open: String, val archived: String, val completed: String)

    fun present(input: Input): Present {
        val pendingTaskId = input.pending?.taskId
        if (!input.visible) return Present.Hidden(pendingTaskId)
        if (input.projects.isEmpty()) return Present.Empty(pendingTaskId)
        val persian = input.language == Language.Persian
        val labels = if (persian) Labels("باز", "بایگانی‌شده", "انجام‌شده") else Labels("Open", "Archived", "Completed")
        val projects = input.projects.map { project ->
            ProjectRow(project, if (project.status == ProjectStatus.Archived) labels.archived else labels.open)
        }
        val history = projects.find { it.project.id == input.historyProjectId }?.let { row ->
            val id = row.project.id
            History(
                row,
                input.tasks.filter { it.projectId == id }.map { task ->
                    TaskRow(task, if (task.status == TaskStatus.Completed) labels.completed else labels.open)
                },
                input.goals.filter { it.projectId == id }.map { GoalRow(it, it.source == Source.Manual) }
            )
        }
        return Present.Ready(
            if (persian) Direction.RightToLeft else Direction.LeftToRight,
            projects,
            history,
            input.pending?.let { reviewLink(it, input.projects) }
        )
    }

    private fun reviewLink(pending: Pending, projects: List<Project>): LinkReview {
        val target = projects.find { it.id == pending.targetProjectId }
        val reasons = buildList {
            if (target == null) {
                add(Reason.Missing)
            } else {
                if (pending.reviewedVersion != target.version) add(Reason.Stale)
                if (target.status == ProjectStatus.Archived) add(Reason.Archived)
            }
        }
        return LinkReview(pending, reasons)
    }
}
