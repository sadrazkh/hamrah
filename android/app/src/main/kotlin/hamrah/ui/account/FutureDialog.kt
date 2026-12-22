package hamrah.ui.account

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import hamrah.composition.AccountModel
import hamrah.sync.*
import hamrah.ui.formatDay

@Composable
internal fun FutureDialog(vm: AccountModel, session: CloudState, row: CloudTask, source: FutureTemplate,
                          fa: Boolean, enabled: Boolean, close: () -> Unit, single: () -> Unit) {
    fun t(p: String, e: String) = if (fa) p else e
    var time by remember(source) { mutableStateOf(source.time) }
    var minutes by remember(source) { mutableStateOf("10") }
    val input = FutureInput(time, minutes.toIntOrNull() ?: -2)
    var review by remember(source, input, session.revision, session.finance.epoch) { mutableStateOf<FutureReview?>(null) }
    val current = review
    val online = enabled && !vm.deferWrites && session.edits.isEmpty() && !vm.busy
    AlertDialog(
        onDismissRequest = close,
        title = { Text(t("این نوبت و نوبت‌های آینده", "This and future occurrences")) },
        text = {
            LazyColumn(Modifier.heightIn(max = 400.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                item {
                    Text(row.title)
                    Text(t("از روز اصلی", "From original date") + " · " + source.originalDay +
                        " · " + t("تا", "through") + " " + source.rule.endsOn)
                    Text(t("نوبت‌های انجام‌شده و جابه‌جاشده حفظ می‌شوند. یادآوری اختصاصی هر نوبت در زمان‌بندی ساعت‌دار باقی می‌ماند.",
                        "Completed and moved occurrences stay unchanged. Timed occurrences retain their individual reminders."))
                }
                if (current == null) {
                    item {
                        TextButton(onClick = single) { Text(t("فقط این نوبت", "This occurrence only")) }
                        OutlinedTextField(time, { time = it.take(5) }, singleLine = true, enabled = !vm.busy,
                            label = { Text("HH:mm · " + source.zone) })
                        if (time.isNotEmpty()) ReminderInput(minutes, fa) { if (!vm.busy) minutes = it }
                        else Text(t("بدون ساعت، یادآوری خودکار حذف می‌شود.", "No time means no automatic reminder."))
                    }
                } else {
                    item {
                        Text(t("تغییرات پیش‌رو", "Affected occurrences") + " · " + current.changes.size)
                        Text(if (time.isEmpty()) t("الگو بدون ساعت و یادآوری", "Date-only template without reminders")
                            else "$time · ${source.zone} · " + when (input.minutes) {
                                -1 -> t("خاموش", "Off")
                                else -> "${input.minutes} " + t("دقیقه قبل", "min before")
                            })
                    }
                    items(current.changes, key = { it.id }) { delta ->
                        HorizontalDivider()
                        val day = delta.after?.date ?: requireNotNull(delta.before).date
                        Text(formatDay(day, fa))
                        Text(t("قبل", "Before") + " · " + (delta.before?.display(fa) ?: t("جدید", "New")))
                        Text(t("بعد", "After") + " · " + (delta.after?.display(fa) ?: t("حذف", "Removed")))
                    }
                }
            }
        },
        confirmButton = {
            Button(enabled = online && input.valid, onClick = {
                if (current == null) {
                    var response: FutureReview? = null
                    vm.run(onSuccess = { review = response }) {
                        previewFuture(session, row, input) { response = it }
                    }
                } else {
                    close()
                    vm.run { applyFuture(session, row, current) }
                }
            }) { Text(if (current == null) t("پیش‌نمایش", "Preview") else t("تأیید تغییرات", "Confirm changes")) }
        },
        dismissButton = {
            TextButton(onClick = { if (current == null) close() else review = null }) {
                Text(if (current == null) t("انصراف", "Cancel") else t("ویرایش", "Edit"))
            }
        }
    )
}
