package hamrah.ui.account

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import hamrah.R
import hamrah.composition.AccountModel
import hamrah.sync.CloudState
import hamrah.sync.CloudTask
import hamrah.sync.CloudTrashItem
import hamrah.sync.moveTarget
import hamrah.ui.*
import java.time.ZoneId

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TaskTools(vm: AccountModel, row: CloudTask, fa: Boolean, enabled: Boolean) {
    var moving by remember { mutableStateOf<CloudTask?>(null) }
    var deleting by remember { mutableStateOf<CloudTask?>(null) }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (row.editable && !row.done) TextButton(onClick = { moving = row }, enabled = enabled) {
            Text(stringResource(R.string.cloud_move))
        }
        if (row.taskVersion != null) TextButton(onClick = { deleting = row }, enabled = enabled) {
            Text(stringResource(R.string.cloud_to_trash))
        }
    }
    moving?.let { task ->
        MoveDialog(vm, task, fa, enabled && task == row, { moving = null }) { date, time ->
            moving = null
            vm.moveSelected(task, date, time)
        }
    }
    deleting?.let { task ->
        val note = if (task.recurring) R.string.cloud_confirm_series else R.string.cloud_confirm_trash
        Confirmation(task.title, note, R.string.cloud_to_trash, enabled && task == row, { deleting = null }) {
            deleting = null
            vm.trashSelected(task)
        }
    }
}

@Composable
private fun MoveDialog(vm: AccountModel, task: CloudTask, fa: Boolean, enabled: Boolean, close: () -> Unit,
                       confirm: (String, String?) -> Unit) {
    var day by remember(task) { mutableStateOf(task.date) }
    var time by remember(task) { mutableStateOf(task.time.orEmpty()) }
    val target = task.moveTarget(day, time)
    val session = vm.state
    val online = session != null && !vm.deferWrites && session.edits.isEmpty() && task.series != null
    var template by remember(task, online) { mutableStateOf<hamrah.sync.FutureTemplate?>(null) }
    var future by remember(task, online) { mutableStateOf(false) }
    LaunchedEffect(task, online) {
        if (online && session != null) {
            try { template = vm.seriesOptions(session, task) }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (_: Exception) { /* Older servers and offline clients retain individual moves. */ }
        }
    }
    if (future && template != null && session != null) {
        FutureDialog(vm, session, task, requireNotNull(template), fa, enabled, close) { future = false }
        return
    }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(stringResource(R.string.cloud_move)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(task.title, fontWeight = FontWeight.Bold)
                if (template != null) {
                    Text(if (fa) "فقط این نوبت" else "This occurrence only")
                    TextButton(onClick = { future = true }, enabled = enabled) {
                        Text(if (fa) "این نوبت و نوبت‌های آینده" else "This and future occurrences")
                    }
                }
                Text(stringResource(R.string.cloud_move_note, task.timeZone ?: "Asia/Tehran"))
                OutlinedTextField(day, { if (it.length <= 10) day = it }, singleLine = true,
                    textStyle = TextStyle(textDirection = TextDirection.Ltr),
                    label = { Text(stringResource(R.string.date)) })
                OutlinedTextField(time, { if (it.length <= 5) time = it }, singleLine = true,
                    textStyle = TextStyle(textDirection = TextDirection.Ltr),
                    label = { Text(stringResource(R.string.time)) })
                when {
                    !enabled -> Text(stringResource(R.string.cloud_task_conflict))
                    target != null -> Text(listOfNotNull(formatDay(target.day, fa), target.time)
                        .joinToString(" · "), color = Pine)
                    day != task.date || time != task.time.orEmpty() -> Text(stringResource(R.string.invalid_plan))
                }
            }
        },
        dismissButton = { TextButton(onClick = close) { Text(stringResource(R.string.cancel)) } },
        confirmButton = {
            Button(enabled = enabled && target != null, onClick = {
                if (target != null) confirm(target.day, target.time)
            }) { Text(stringResource(R.string.cloud_move)) }
        }
    )
}

@Composable
private fun Confirmation(title: String, note: Int, action: Int, enabled: Boolean, close: () -> Unit,
                         confirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = close,
        title = { Text(title) },
        text = { Text(stringResource(if (enabled) note else R.string.cloud_task_conflict)) },
        dismissButton = { TextButton(onClick = close) { Text(stringResource(R.string.cancel)) } },
        confirmButton = { Button(onClick = confirm, enabled = enabled) { Text(stringResource(action)) } }
    )
}

@Composable
internal fun TrashScreen(vm: AccountModel, session: CloudState, fa: Boolean, modifier: Modifier) {
    val rows = session.trash.orEmpty()
    var selected by remember { mutableStateOf<CloudTrashItem?>(null) }
    BackHandler(enabled = !vm.busy && selected == null, onBack = vm::closeTrash)
    LazyColumn(modifier, contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Block(Pine) {
                Identity(session)
                Button(onClick = vm::closeTrash, enabled = !vm.busy) { Text(stringResource(R.string.cloud_return)) }
            }
        }
        item {
            Heading(R.string.cloud_trash)
            if (vm.deferWrites) Text(stringResource(R.string.cloud_defer_hint))
            TextButton(onClick = vm::openTrash, enabled = !vm.busy) { Text(stringResource(R.string.cloud_refresh)) }
            if (rows.isEmpty()) Text(stringResource(R.string.cloud_trash_empty), color = Muted)
        }
        items(rows, key = { it.taskId }) { item ->
            Block {
                Text(item.title, fontWeight = FontWeight.Bold)
                val expiry = item.expiresAt.atZone(ZoneId.of("Asia/Tehran"))
                Text(stringResource(R.string.cloud_expires, formatDay(expiry.toLocalDate().toString(), fa),
                    expiry.toLocalTime().toString().take(5)), color = Muted)
                OutlinedButton(onClick = { selected = item }, enabled = !vm.busy) {
                    Text(stringResource(R.string.cloud_restore_task))
                }
            }
        }
    }
    selected?.let { item ->
        Confirmation(item.title, R.string.cloud_confirm_restore, R.string.cloud_restore_task,
            !vm.busy && item in rows, { selected = null }) {
            selected = null
            vm.restoreDeleted(item)
        }
    }
}
