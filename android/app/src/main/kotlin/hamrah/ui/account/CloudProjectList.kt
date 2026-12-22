package hamrah.ui.account

import androidx.compose.material3.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import hamrah.composition.AccountModel
import hamrah.sync.*
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId

private data class ProjectReview(val command: JSONObject, val label: String, val state: CloudState, val defer: Boolean)

@Composable
internal fun CloudProjectList(vm: AccountModel, session: CloudState, fa: Boolean) {
    key(session.origin, session.ownerId, session.workspaceId, session.finance.epoch) {
        ProjectPanel(vm, session, fa)
    }
}

@Composable
private fun ProjectPanel(vm: AccountModel, session: CloudState, fa: Boolean) {
    fun t(persian: String, english: String) = if (fa) persian else english
    var open by remember { mutableStateOf(false) }
    var archived by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<String?>(null) }
    var review by remember { mutableStateOf<ProjectReview?>(null) }
    var invalid by remember { mutableStateOf(false) }
    var generation by remember { mutableIntStateOf(0) }
    val ready = !vm.busy && !session.taskPending && !session.finance.pending && !session.hasQueue &&
        session.edits.isEmpty() && !session.pending
    val online = ready && !vm.deferWrites
    fun propose(label: String, build: () -> JSONObject) {
        invalid = false
        try {
            review = ProjectReview(build(), label, session, vm.deferWrites)
        } catch (_: IllegalArgumentException) {
            invalid = true
        }
    }
    TextButton(onClick = { open = !open }) { Text(t("پروژه‌ها و اهداف", "Projects and goals")) }
    if (!open) return
    Row {
        Checkbox(archived, onCheckedChange = { archived = it })
        Text(t("نمایش بایگانی‌شده‌ها", "Show archived projects"))
    }
    val day = t("میلادی، سال-ماه-روز", "Gregorian YYYY-MM-DD")
    if (invalid) Text(t("عنوان، تاریخ و اعداد صحیح مثبت را بررسی کنید.", "Check title, dates and positive whole numbers."))
    key(generation) {
        if (!vm.deferWrites) ProjectForm(t("پروژهٔ جدید", "New project")) {
            var name by remember { mutableStateOf("") }
            var start by remember { mutableStateOf("") }
            var due by remember { mutableStateOf("") }
            OutlinedTextField(name, { name = it }, label = { Text(t("عنوان", "Title")) })
            OutlinedTextField(start, { start = it }, label = { Text(t("شروع اختیاری", "Optional start") + " · " + day) })
            OutlinedTextField(due, { due = it }, label = { Text(t("مهلت اختیاری", "Optional deadline") + " · " + day) })
            TextButton(enabled = online, onClick = {
                propose(listOf(name, start, due).filter(String::isNotBlank).joinToString(" · ")) { newProject(name,start,due) }
            }) { Text(t("بررسی پروژه", "Review project")) }
        }
        val linked = session.projects.flatMap { it.tasks }.map { it.id }.toSet()
        for (project in session.projects.filter { archived || !it.archived }) key(project.id) {
            TextButton(onClick = { selected = if (selected == project.id) null else project.id }) {
                Text(project.title + if (project.archived) t(" · بایگانی‌شده", " · Archived") else "")
            }
            if (selected == project.id) {
                project.start?.let { Text(t("شروع", "Start") + " · " + it) }
                project.due?.let { Text(t("مهلت", "Due") + " · " + it) }
                for (task in project.tasks) {
                    Text(task.title + " · " + if (task.done) t("انجام شد", "Done") else t("باز", "Open"))
                    val row = session.tasks.firstOrNull { it.taskId == task.id }
                    if (!project.archived && row != null) {
                        val unlink = t("حذف پیوند", "Unlink")
                        TextButton(enabled = ready, onClick = {
                            propose("$unlink · ${task.title} · ${project.title}") { linkProject(row, null) }
                        }) { Text(unlink) }
                    }
                }
                if (!project.archived) ProjectForm(t("افزودن کار بدون پروژه", "Link an unassigned task")) {
                    for (row in session.tasks.distinctBy { it.taskId }.filter { it.taskId !in linked }) {
                        TextButton(enabled = ready, onClick = {
                            propose(t("پیوند کار", "Link task") + " · ${row.title} · ${project.title}") { linkProject(row,project) }
                        }) { Text(row.title + " · " + row.date) }
                    }
                }
                for (goal in project.goals) key(goal.id) {
                    Text(listOfNotNull(goal.title, goal.target + " " + goal.unit, goal.due).joinToString(" · "))
                    if (goal.manualTotal == null) Text(t("منبع پیشرفت دفتر مالی است.", "Progress comes from the ledger."))
                    else {
                        Text(t("پیشرفت", "Progress") + " · " + goal.manualTotal)
                        for (row in goal.milestones) Text(row.day + " · +" + row.delta)
                        if (!project.archived && !vm.deferWrites) ProjectForm(t("افزودن پیشرفت", "Add progress")) {
                            var delta by remember { mutableStateOf("") }
                            var date by remember { mutableStateOf(LocalDate.now(ZoneId.of("Asia/Tehran")).toString()) }
                            OutlinedTextField(delta, { delta = it }, label = { Text(goal.unit) })
                            OutlinedTextField(date, { date = it }, label = { Text(day) })
                            TextButton(enabled = online, onClick = {
                                propose("${project.title} · ${goal.title} · +$delta ${goal.unit} · $date") { logGoal(goal,delta,date) }
                            }) { Text(t("بررسی پیشرفت", "Review progress")) }
                        }
                    }
                }
                if (!project.archived && !vm.deferWrites) {
                    ProjectForm(t("هدف جدید", "New goal")) {
                        var name by remember { mutableStateOf("") }
                        var unit by remember { mutableStateOf("") }
                        var target by remember { mutableStateOf("") }
                        var due by remember { mutableStateOf("") }
                        var financial by remember { mutableStateOf(false) }
                        OutlinedTextField(name, { name = it }, label = { Text(t("عنوان", "Title")) })
                        Row {
                            Checkbox(financial, onCheckedChange = { financial = it })
                            Text(t("پیشرفت از دفتر مالی به ریال", "Ledger progress in IRR"))
                        }
                        if (!financial) OutlinedTextField(unit, { unit = it }, label = { Text(t("واحد", "Unit")) })
                        OutlinedTextField(target, { target = it }, label = { Text(t("هدف", "Target")) })
                        OutlinedTextField(due, { due = it }, label = { Text(t("مهلت اختیاری", "Optional deadline") + " · " + day) })
                        TextButton(enabled = online, onClick = {
                            val source = if (financial) t("مالی · ریال", "Finance · IRR") else t("دستی", "Manual") + " · " + unit
                            propose("${project.title} · $name · $target · $source · $due") {
                                newGoal(project,name,target,unit,due,financial)
                            }
                        }) { Text(t("بررسی هدف", "Review goal")) }
                    }
                    val archive = t("بایگانی دائمی پروژه", "Permanently archive project")
                    TextButton(enabled = online, onClick = {
                        propose("$archive · ${project.title}") { archiveProject(project) }
                    }) { Text(archive) }
                }
            }
        }
    }
    review?.let { item ->
        val fresh = item.state.revision == session.revision && item.defer == vm.deferWrites
        AlertDialog(onDismissRequest = { review = null },
            title = { Text(if (item.defer) t("صف آفلاین", "Offline queue") else t("بررسی", "Review")) },
            text = { Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(item.label)
                if (!fresh) Text(t("دوباره بررسی کنید.", "Review again."))
            } },
            confirmButton = { Button(enabled = ready && fresh, onClick = {
                review = null
                vm.run(onSuccess = { generation++ }) { writeProject(item.state,item.command,item.defer) }
            }) { Text(t("تأیید", "Confirm")) } },
            dismissButton = { TextButton(onClick = { review = null }) { Text(t("لغو", "Cancel")) } })
    }
}

@Composable
private fun ProjectForm(label: String, form: @Composable () -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    TextButton(onClick = { expanded = !expanded }) { Text(label) }
    if (expanded) form()
}
