package hamrah.ui.account

import androidx.compose.material3.*
import androidx.compose.runtime.*
import hamrah.composition.AccountModel
import hamrah.storage.habitDay
import hamrah.sync.CloudState
import hamrah.sync.checkInHabit
import hamrah.sync.createHabit
import hamrah.sync.focusAction
import hamrah.ui.Block
import java.time.Instant
import java.util.Locale
import kotlinx.coroutines.delay

@Composable
internal fun CloudRoutines(vm: AccountModel, session: CloudState, fa: Boolean) {
    val scope = Triple(session.origin, session.ownerId, session.workspaceId)
    var open by remember(scope) { mutableStateOf(false) }
    var title by remember(scope) { mutableStateOf("") }
    var now by remember(scope) { mutableStateOf(Instant.now()) }
    val write = !vm.busy && !vm.deferWrites && session.edits.isEmpty() && !session.taskPending &&
        !session.finance.pending && !session.hasQueue
    fun t(persian: String, english: String) = if (fa) persian else english
    LaunchedEffect(open, scope) {
        while (open) {
            now = Instant.now()
            delay(1000)
        }
    }
    Block {
        TextButton(onClick = { open = !open }) {
            Text(t("عادت‌ها و تمرکز ابری", "Cloud habits and focus"))
        }
        if (!open) return@Block
        if (vm.deferWrites) Text(t("برای تغییر سوابق ابری، به اینترنت وصل شو.", "Connect to change cloud records."))
        if (session.taskPending || session.finance.pending || session.edits.isNotEmpty())
            Text(t("ابتدا وضعیت ثبت‌های در انتظار را بررسی کن.", "Review pending changes first."))
        Text(t("عادت‌های روزانه بر اساس تاریخ تهران و برای ۳۶۶ روز ایجاد می‌شوند.",
            "Daily habits use Tehran dates and cover 366 days."))
        OutlinedTextField(title, { title = it.take(120) }, singleLine = true, enabled = write,
            label = { Text(t("عنوان عادت ابری", "Cloud habit title")) })
        Button(enabled = write && title.isNotBlank(), onClick = {
            val name = title
            vm.run(onSuccess = { title = "" }) { createHabit(session, name) }
        }) { Text(t("افزودن عادت", "Add habit")) }
        val today = habitDay(now.toEpochMilli())
        val day = today.toString()
        for (habit in session.habits) key(habit.id) {
            Text(habit.title)
            Text(t("روزهای جاافتاده · ${habit.missed(today)}", "Missed days · ${habit.missed(today)}"))
            Button(enabled = write && habit.canCheck(day), onClick = { vm.run { checkInHabit(session, habit) } }) {
                Text(when {
                    day in habit.days -> t("امروز ثبت شد", "Checked in today")
                    day !in habit.first..habit.last -> t("خارج از بازهٔ عادت", "Outside habit dates")
                    else -> t("ثبت امروز", "Check in today")
                })
            }
        }
        HorizontalDivider()
        val focus = session.focus
        val seconds = (focus?.elapsed(now) ?: 0L) / 1000
        val duration = String.format(Locale.ROOT, "%02d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60)
        Text(t("زمان تمرکز", "Focus time") + " · " + duration)
        when (focus?.state) {
            "running" -> Button(enabled = write, onClick = { vm.run { focusAction(session, "pause") } }) {
                Text(t("مکث تمرکز", "Pause focus"))
            }
            "paused" -> Button(enabled = write, onClick = { vm.run { focusAction(session, "resume") } }) {
                Text(t("ادامهٔ تمرکز", "Resume focus"))
            }
            else -> Button(enabled = write, onClick = { vm.run { focusAction(session, "start") } }) {
                Text(t("شروع تمرکز", "Start focus"))
            }
        }
        if (focus?.state == "running" || focus?.state == "paused")
            TextButton(enabled = write, onClick = { vm.run { focusAction(session, "stop") } }) {
                Text(t("پایان تمرکز", "Stop focus"))
            }
    }
}
