package hamrah.ui.account

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import hamrah.composition.AccountModel
import hamrah.sync.*

@Composable
private fun ReminderInput(value: String, fa: Boolean, change: (String) -> Unit) {
    OutlinedTextField(value, change, singleLine = true,
        label = { Text(if (fa) "یادآوری، دقیقه قبل" else "Reminder, minutes before") })
    Text(if (fa) "از ۰ تا ۱۰۰۸۰ دقیقه یا -۱ برای خاموش. فقط در حساب ذخیره می‌شود و اعلان گوشی ندارد."
        else "0–10080 minutes or -1 for off. Stored in the account only. No device alarm.")
}

@Composable
internal fun ReminderButton(vm: AccountModel, row: CloudTask, fa: Boolean, enabled: Boolean) {
    if (row.done || !row.editable || row.time == null) return
    val current = row.reminderMinutes ?: 10
    var editing by remember(row) { mutableStateOf(false) }
    val label = when (current) {
        -1 -> if (fa) "یادآوری خاموش" else "Reminder off"
        0 -> if (fa) "یادآوری در زمان کار" else "Reminder at start"
        else -> if (fa) "یادآوری $current دقیقه قبل" else "Reminder $current min before"
    }
    TextButton(onClick = { editing = true }, enabled = enabled && !vm.deferWrites) { Text(label) }
    if (!editing) return
    var minutes by remember { mutableStateOf(current.toString()) }
    val lead = minutes.toIntOrNull()
    AlertDialog(
        onDismissRequest = { editing = false },
        title = { Text(if (fa) "فقط همین نوبت" else "Only this occurrence") },
        text = { Column { ReminderInput(minutes, fa) { minutes = it } } },
        confirmButton = {
            Button(enabled = enabled && !vm.deferWrites && lead != null && lead in -1..10080 && lead != current,
                onClick = {
                    editing = false
                    vm.run { setReminder(row, requireNotNull(lead)) }
                }) { Text(if (fa) "ثبت" else "Save") }
        },
        dismissButton = { TextButton(onClick = { editing = false }) { Text(if (fa) "انصراف" else "Cancel") } }
    )
}

@Composable
internal fun CreatePlanButton(vm: AccountModel, session: CloudState, fa: Boolean) {
    fun t(p: String, e: String) = if (fa) p else e
    var editing by remember(session.origin, session.workspaceId, session.finance.epoch) { mutableStateOf(false) }
    val enabled = !vm.busy && !vm.deferWrites && session.edits.isEmpty() && !session.taskPending
    Button(onClick = { editing = true }, enabled = enabled) {
        Text(t("کار ابری تازه", "New cloud task"))
    }
    if (!editing) return
    var title by remember { mutableStateOf("") }
    var date by remember { mutableStateOf("") }
    var time by remember { mutableStateOf("") }
    var lead by remember { mutableStateOf("10") }
    var frequency by remember { mutableStateOf("once") }
    var interval by remember { mutableStateOf("1") }
    var end by remember { mutableStateOf("") }
    var calendar by remember { mutableStateOf(if (fa) "persian" else "gregorian") }
    var policy by remember { mutableStateOf("clamp") }
    val input = PlanInput(title, date, time, frequency, end, interval.toIntOrNull() ?: 0,
        calendar, policy, lead.toIntOrNull() ?: -2)
    val valid = input.payload() != null
    AlertDialog(
        onDismissRequest = { editing = false },
        title = { Text(t("برنامه‌ریزی کار", "Schedule task")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(title, { title = it }, singleLine = true, label = { Text(t("عنوان", "Title")) })
                OutlinedTextField(date, { date = it }, singleLine = true,
                    label = { Text(t("تاریخ میلادی", "Date") + " · YYYY-MM-DD") })
                OutlinedTextField(time, { time = it }, singleLine = true,
                    label = { Text(t("زمان تهران، اختیاری", "Tehran time, optional") + " · HH:mm") })
                if (time.isNotBlank()) ReminderInput(lead, fa) { lead = it }
                Select(listOf("once" to t("یک بار", "Once"), "daily" to t("روزانه", "Daily"),
                    "weekly" to t("هفتگی", "Weekly"), "monthly" to t("ماهانه", "Monthly"),
                    "yearly" to t("سالانه", "Yearly")), frequency) { frequency = it }
                if (frequency != "once") {
                    OutlinedTextField(interval, { interval = it }, singleLine = true,
                        label = { Text(t("فاصله، ۱ تا ۳۶۵ دوره", "Interval, 1–365 periods")) })
                    OutlinedTextField(end, { end = it }, singleLine = true,
                        label = { Text(t("تا پایان روز میلادی", "Through") + " · YYYY-MM-DD") })
                    Text(t("حداکثر ۳۶۶ نوبت. تقویم تکرار", "Up to 366 occurrences. Recurrence calendar"))
                    Select(listOf("persian" to t("شمسی", "Persian"), "gregorian" to t("میلادی", "Gregorian")),
                        calendar) { calendar = it }
                    if (frequency in listOf("monthly", "yearly")) {
                        Text(t("اگر ماه کوتاه‌تر بود", "If a month is too short"))
                        Select(listOf("clamp" to t("آخر ماه", "Last day"), "skip" to t("رد کن", "Skip")),
                            policy) { policy = it }
                    }
                }
                if (!valid && title.isNotEmpty()) Text(t("عنوان، تاریخ و زمان‌بندی را بررسی کن.", "Check title, dates and schedule."))
            }
        },
        confirmButton = {
            Button(enabled = valid && enabled, onClick = {
                editing = false
                vm.run { createPlan(session, input) }
            }) { Text(t("تأیید و ثبت", "Confirm and save")) }
        },
        dismissButton = { TextButton(onClick = { editing = false }) { Text(t("انصراف", "Cancel")) } }
    )
}
