package hamrah

import hamrah.ProjectHistoryPreview.Direction
import hamrah.ProjectHistoryPreview.Goal
import hamrah.ProjectHistoryPreview.Input
import hamrah.ProjectHistoryPreview.Language
import hamrah.ProjectHistoryPreview.LinkReview
import hamrah.ProjectHistoryPreview.Pending
import hamrah.ProjectHistoryPreview.Present
import hamrah.ProjectHistoryPreview.Project
import hamrah.ProjectHistoryPreview.ProjectStatus
import hamrah.ProjectHistoryPreview.Reason
import hamrah.ProjectHistoryPreview.Source
import hamrah.ProjectHistoryPreview.Task
import hamrah.ProjectHistoryPreview.TaskStatus
import org.junit.Assert.*
import org.junit.Test

class ProjectHistoryPreviewTest {
    private val pending = Pending("task-open", "archive", "4")
    private val input = Input(
        language = Language.English,
        visible = true,
        historyProjectId = null,
        projects = listOf(
            Project("active", "Active project", ProjectStatus.Open, "2"),
            Project("archive", "Archived project", ProjectStatus.Archived, "5")
        ),
        tasks = listOf(
            Task("task-open", "active", "Open task", TaskStatus.Open),
            Task("task-done", "archive", "کار تکمیل‌شده", TaskStatus.Completed)
        ),
        goals = listOf(
            Goal("manual", "archive", "نقطهٔ عطف", Source.Manual, "2027-01-03"),
            Goal("finance", "active", "Savings", Source.Finance, null)
        ),
        pending = pending
    )

    @Test fun listsOpenAndArchivedProjectsInBothLanguagesAndOpensHistoryExplicitly() {
        val ordinary = ProjectHistoryPreview.present(input) as Present.Ready
        assertEquals(listOf("active", "archive"), ordinary.projects.map { it.project.id })
        assertEquals(listOf("Open", "Archived"), ordinary.projects.map { it.statusLabel })
        assertEquals(Direction.LeftToRight, ordinary.direction)
        assertNull(ordinary.history)
        val persian = ProjectHistoryPreview.present(
            input.copy(language = Language.Persian, historyProjectId = "archive")
        ) as Present.Ready
        assertEquals(Direction.RightToLeft, persian.direction)
        assertEquals(listOf("باز", "بایگانی‌شده"), persian.projects.map { it.statusLabel })
        val history = requireNotNull(persian.history)
        assertEquals("archive", history.project.project.id)
        assertEquals("task-done", history.tasks.single().task.id)
        assertEquals("انجام‌شده", history.tasks.single().statusLabel)
        assertEquals("manual", history.goals.single().goal.id)
        assertEquals("2027-01-03", history.goals.single().goal.milestoneDay)
    }

    @Test fun distinguishesHiddenEmptyAndVisibleArchivedHistory() {
        assertEquals(Present.Hidden("task-open"), ProjectHistoryPreview.present(
            input.copy(visible = false, historyProjectId = "archive")
        ))
        assertEquals(Present.Empty("task-open"), ProjectHistoryPreview.present(input.copy(projects = emptyList())))
        val archived = ProjectHistoryPreview.present(input.copy(projects = input.projects.takeLast(1))) as Present.Ready
        assertEquals(ProjectStatus.Archived, archived.projects.single().project.status)
    }

    @Test fun retainsPendingTaskAndHoldsStaleArchivedAndMissingTargetsForReview() {
        val originalTasks = input.tasks.toList()
        val staleArchive = ProjectHistoryPreview.present(input) as Present.Ready
        assertEquals(LinkReview(pending, listOf(Reason.Stale, Reason.Archived)), staleArchive.pending)
        val currentArchive = ProjectHistoryPreview.present(
            input.copy(pending = pending.copy(reviewedVersion = "5"))
        ) as Present.Ready
        assertEquals(listOf(Reason.Archived), currentArchive.pending?.reasons)
        val missing = ProjectHistoryPreview.present(input.copy(projects = input.projects.take(1))) as Present.Ready
        assertEquals(LinkReview(pending, listOf(Reason.Missing)), missing.pending)
        assertEquals(originalTasks, input.tasks)
        assertEquals(pending, input.pending)
    }

    @Test fun allowsTheManualFormOnlyForAManualGoal() {
        val active = ProjectHistoryPreview.present(input.copy(historyProjectId = "active")) as Present.Ready
        assertFalse(requireNotNull(active.history).goals.single().manualInput)
        val archived = ProjectHistoryPreview.present(input.copy(historyProjectId = "archive")) as Present.Ready
        assertTrue(requireNotNull(archived.history).goals.single().manualInput)
    }
}
