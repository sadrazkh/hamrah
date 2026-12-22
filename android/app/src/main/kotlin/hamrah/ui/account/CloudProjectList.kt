package hamrah.ui.account

import androidx.compose.material3.Checkbox
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import hamrah.sync.CloudState

@Composable
internal fun CloudProjectList(session: CloudState, fa: Boolean) {
    if (session.projects.isEmpty()) return
    fun t(persian: String, english: String) = if (fa) persian else english
    var open by remember(session.ownerId, session.workspaceId) { mutableStateOf(false) }
    var archived by remember(session.ownerId, session.workspaceId) { mutableStateOf(false) }
    var selected by remember(session.ownerId, session.workspaceId) { mutableStateOf<String?>(null) }
    TextButton(onClick = { open = !open }) { Text(t("پروژه‌ها و اهداف", "Projects and goals")) }
    if (!open) return
    Row {
        Checkbox(archived, onCheckedChange = { archived = it })
        Text(t("نمایش بایگانی‌شده‌ها", "Show archived projects"))
    }
    for (project in session.projects.filter { archived || !it.archived }) {
        key(project.id) {
            TextButton(onClick = { selected = if (selected == project.id) null else project.id }) {
                Text(project.title)
            }
            if (selected == project.id) {
                if (project.archived) Text(t("بایگانی‌شده", "Archived"))
                project.start?.let { Text(t("شروع", "Start") + " · " + it) }
                project.due?.let { Text(t("مهلت", "Due") + " · " + it) }
                for (task in project.tasks) Text(task.title + " · " +
                    if (task.done) t("انجام شد", "Done") else t("باز", "Open"))
                for (goal in project.goals) {
                    Text(goal.title + " · " + goal.target + " " + goal.unit)
                    if (goal.manualTotal == null) Text(t("منبع پیشرفت دفتر مالی است.", "Progress comes from the ledger."))
                    else {
                        Text(t("پیشرفت", "Progress") + " · " + goal.manualTotal)
                        for (row in goal.milestones) Text(row.day + " · +" + row.delta)
                    }
                }
            }
        }
    }
}
