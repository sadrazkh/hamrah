package hamrah.ui.account

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import hamrah.R
import hamrah.composition.AccountModel
import hamrah.sync.QueuedEdit
import hamrah.ui.*

@Composable
internal fun EditCard(vm: AccountModel, edit: QueuedEdit, fa: Boolean) {
    var discard by remember(edit) { mutableStateOf(false) }
    val note = when (edit.reason) {
        null -> R.string.edit_wait
        "epoch" -> R.string.edit_epoch
        "inspect" -> R.string.edit_inspect
        "recovered" -> R.string.edit_recovered
        else -> R.string.edit_stale
    }
    val request = when (edit.type) {
        "SetTaskProject" -> if (edit.unlinkProject) {
            if (fa) "حذف پیوند پروژه" else "Unlink project"
        } else (if (fa) "پیوند پروژه" else "Link project") + (edit.projectName?.let { " · $it" } ?: "")
        "TrashTask" -> stringResource(R.string.cloud_confirm_series)
        "RestoreTask" -> stringResource(R.string.edit_restore)
        "MoveOccurrence" -> listOfNotNull(stringResource(R.string.cloud_move),
            edit.requestedDate, edit.requestedTime).joinToString(" · ")
        "SetOccurrenceState" -> stringResource(if (edit.requestedDone == true) R.string.cloud_done else R.string.cloud_open)
        else -> ""
    }
    Block(if (edit.reason == null) Mint else Amber) {
        Text(stringResource(note), color = Pine)
        Text(listOf(edit.title, request).filter { it.isNotBlank() }.joinToString(" · "))
        if (edit.reason != null) {
            edit.current?.let { row ->
                val status = stringResource(if (row.done) R.string.cloud_done else R.string.cloud_open)
                Text(stringResource(R.string.edit_server,
                    listOfNotNull(row.title, row.date, row.time, status).joinToString(" · ")))
            }
            if (edit.canReapply) {
                Button(onClick = { vm.reapply(edit) },
                    enabled = !vm.busy && !vm.deferWrites && vm.state?.taskPending == false &&
                        vm.state?.finance?.pending == false) { Text(stringResource(R.string.edit_reapply)) }
            } else if (edit.reason != "recovered") Text(stringResource(R.string.edit_manual))
            if (edit.reason in setOf("recovered", "epoch", "inspect"))
                Text(stringResource(R.string.edit_reference, edit.id.takeLast(8)))
        }
        TextButton(onClick = { discard = true }, enabled = !vm.busy) { Text(stringResource(R.string.edit_discard)) }
    }
    if (discard) AlertDialog(
        onDismissRequest = { discard = false },
        title = { Text(stringResource(R.string.edit_discard)) },
        text = { Text(stringResource(R.string.edit_confirm_discard)) },
        confirmButton = { Button(onClick = { discard = false; vm.discard(edit) }, enabled = !vm.busy) {
            Text(stringResource(R.string.edit_discard))
        } },
        dismissButton = { TextButton(onClick = { discard = false }) { Text(stringResource(R.string.cancel)) } }
    )
}
