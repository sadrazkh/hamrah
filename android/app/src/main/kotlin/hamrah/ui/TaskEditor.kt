package hamrah.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import hamrah.R
import hamrah.composition.GuestModel
import hamrah.planning.Plan
import hamrah.planning.parsePlan
import hamrah.protection.GUEST_TIME
import hamrah.protection.control
import hamrah.protection.dueAlertTime
import hamrah.protection.mayAlert
import hamrah.storage.ScheduledTask
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

private val tehran = ZoneId.of("Asia/Tehran")

/** A smaller edit of an old long title must stay possible, so the limit never blocks shortening. */
internal fun withinLimit(next: String, current: String, limit: Int) = next.length <= limit || next.length < current.length

/** A button that repeats for each row names its item for a screen reader. */
internal fun Modifier.names(action: String, item: String) = semantics { contentDescription = "$action · $item" }

@Composable
internal fun TaskRow(
    task: ScheduledTask, today: String, fa: Boolean, enabled: Boolean,
    mark: (Boolean) -> Unit, edit: () -> Unit, delete: () -> Unit,
) {
    fun t(p: String, e: String) = if (fa) p else e
    val status = stringResource(if (task.done) R.string.cloud_done else R.string.cloud_open)
    Surface(shape = Radius, color = Color.White) {
        Column(Modifier.fillMaxWidth().padding(6.dp)) {
            Row(
                Modifier.fillMaxWidth().toggleable(task.done, enabled, Role.Checkbox, mark)
                    .semantics { stateDescription = status }.heightIn(min = 48.dp).padding(4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Checkbox(checked = task.done, onCheckedChange = null, modifier = Modifier.padding(12.dp), enabled = enabled)
                Column {
                    Text(task.title, textDecoration = if (task.done) TextDecoration.LineThrough else null)
                    Text(listOfNotNull(formatDay(task.day, fa), task.time,
                        t("عقب‌افتاده", "Overdue").takeIf { !task.done && task.day < today }).joinToString(" · "), color = Muted)
                }
            }
            Row {
                TextButton(onClick = edit, enabled = enabled, modifier = Modifier.names(t("ویرایش کار", "Edit task"), task.title)) {
                    Text(stringResource(R.string.edit))
                }
                TextButton(onClick = delete, enabled = enabled, modifier = Modifier.names(t("حذف کار", "Delete task"), task.title)) {
                    Text(t("حذف", "Delete"))
                }
            }
        }
    }
}

/** What the phone will do for the edited day and time. The guest reminder follows the task and has no own setting. */
internal fun reminderNote(plan: Plan, clock: LocalTime?, now: ZonedDateTime, fa: Boolean): String {
    if (clock == null) return if (fa) "یادآوری روی این گوشی خاموش است. از بالای فهرست کارها روشن می‌شود."
        else "Reminders are off on this phone. Turn them on above the task list."
    val at = plan.date.atTime(plan.time ?: clock).atZone(tehran)
    if (at <= now) return if (fa) "زمان یادآوری گذشته است و اعلانی نمی‌آید." else "The reminder time has passed. No notification will come."
    val hour = (plan.time ?: clock).toString()
    return (if (fa) "یادآوری · " else "Reminder · ") + formatDay(plan.date.toString(), fa) + " · " + hour
}

@Composable
internal fun TaskEditor(vm: GuestModel, task: ScheduledTask, today: LocalDate, close: () -> Unit) {
    val fa = vm.persian
    fun t(p: String, e: String) = if (fa) p else e
    val context = LocalContext.current.applicationContext
    var title by rememberSaveable { mutableStateOf(task.title) }
    var day by rememberSaveable { mutableStateOf(task.day) }
    var time by rememberSaveable { mutableStateOf(task.time.orEmpty()) }
    val plan = parsePlan(title, day, time)
    val stored = Triple(task.title, task.day, task.time)
    val clock = remember { context.control.getString(GUEST_TIME, null)?.let(::dueAlertTime)?.takeIf { context.mayAlert() } }
    EditDialog(
        title = t("ویرایش کار", "Edit task"), edits = Triple(title, day, time),
        saved = Triple(task.title, task.day, task.time.orEmpty()), fa = fa, problem = formProblem(vm.notice),
        enabled = !vm.busy, close = close,
        confirm = {
            Button(enabled = !vm.busy && plan != null && Triple(plan.title, plan.date.toString(), plan.time?.toString()) != stored,
                onClick = { vm.editTask(task, requireNotNull(plan), close) }) { Text(t("ذخیرهٔ تغییر", "Save changes")) }
        }
    ) {
        OutlinedTextField(title, { if (withinLimit(it, title, 240)) title = it }, Modifier.fillMaxWidth(), enabled = !vm.busy,
            label = { Text(stringResource(R.string.task_title)) }, isError = title.isBlank() || title.length > 240)
        DateField(day, fa, !vm.busy) { day = it }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for ((name, target) in listOf(t("امروز", "Today") to today, t("فردا", "Tomorrow") to today.plusDays(1),
                t("هفتهٔ بعد", "In a week") to today.plusDays(7))) {
                FilterChip(day == target.toString(), { day = target.toString() }, { Text(name) }, enabled = !vm.busy,
                    modifier = Modifier.names(t("انتقال به", "Move to"), name))
            }
        }
        OutlinedTextField(time, { if (it.length <= 5) time = it }, Modifier.fillMaxWidth(), enabled = !vm.busy,
            singleLine = true, label = { Text(t("ساعت تهران، اختیاری · ۰۹:۳۰", "Tehran time, optional · 09:30")) },
            textStyle = LocalTextStyle.current.copy(textDirection = TextDirection.Ltr),
            isError = plan == null && time.isNotBlank() && parsePlan("x", today.toString(), time) == null)
        if (plan == null) Text(stringResource(R.string.invalid_plan), color = MaterialTheme.colorScheme.error)
        else {
            Text(listOfNotNull(formatDay(plan.date.toString(), fa), plan.time?.toString()).joinToString(" · "), color = Pine)
            if (!task.done) Text(reminderNote(plan, clock, ZonedDateTime.now(tehran), fa), color = Muted)
        }
    }
}

@Composable
internal fun TaskRemoval(vm: GuestModel, task: ScheduledTask, close: () -> Unit) {
    val fa = vm.persian
    fun t(p: String, e: String) = if (fa) p else e
    AlertDialog(
        onDismissRequest = { if (!vm.busy) close() },
        title = { Text(t("این کار حذف شود؟", "Delete this task?")) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(task.title)
                Text(listOfNotNull(formatDay(task.day, fa), task.time).joinToString(" · "), color = Muted)
                Text(t("یادآوری آن هم حذف می‌شود. این کار برنمی‌گردد.", "Its reminder is removed too. This cannot be undone."))
                formProblem(vm.notice).let { if (it != 0) Text(stringResource(it), color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            Button(onClick = { vm.deleteTask(task, close) }, enabled = !vm.busy) { Text(t("حذف کار", "Delete task")) }
        },
        dismissButton = { TextButton(onClick = close, enabled = !vm.busy) { Text(stringResource(R.string.cancel)) } }
    )
}
