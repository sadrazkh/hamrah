package hamrah

import hamrah.sync.cloudProjects
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CloudProjectsTest {
    @Test fun projectsKeepArchivedDatesAndSortMilestonesByVersion() {
        val replica = JSONObject("""
            {
              "project":{"p":{"title":"Trip", "state":"archived", "startsOn":"2027-01-01", "dueOn":"2027-02-01"}},
              "task":{"t":{"title":"Book", "projectId":"p", "state":"done"},
                      "other":{"title":"Unlinked", "state":"open"}},
              "goal":{"g":{"title":"Learn", "projectId":"p", "source":"manual",
                            "target":"15", "unit":"lessons", "manualTotal":"7"},
                      "f":{"title":"Save", "projectId":"p", "source":"finance", "target":"1000", "unit":"IRR"}},
              "goal_progress":{"a":{"goalId":"g", "goalVersion":"2", "milestoneDay":"2027-01-01", "delta":"3"},
                               "b":{"goalId":"g", "goalVersion":"10", "milestoneDay":"2027-01-02", "delta":"4"}}
            }
        """.trimIndent())
        val project = replica.cloudProjects().single()
        assertTrue(project.archived)
        assertEquals("2027-01-01", project.start)
        assertEquals("2027-02-01", project.due)
        assertTrue(project.tasks.single().done)
        assertEquals(listOf("4","3"), project.goals.first { it.id == "g" }.milestones.map { it.delta })
        assertNull(project.goals.first { it.id == "f" }.manualTotal)
    }
}
