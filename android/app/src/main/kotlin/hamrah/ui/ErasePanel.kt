package hamrah.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import hamrah.composition.GuestModel
import hamrah.protection.control
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Two separate questions. The first names what goes and what stays, the second needs its own mark and its own button. */
@Composable
internal fun ErasePanel(vm: GuestModel) {
    val fa = vm.persian
    val scope = rememberCoroutineScope()
    val scheduled = LocalContext.current.control.contains("frequency")
    var step by remember { mutableIntStateOf(0) }
    var understood by remember(step) { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    // 1 means erased and 2 means that a part may be left.
    var result by remember { mutableIntStateOf(0) }
    fun t(farsi: String, english: String) = if (fa) farsi else english
    fun erase() {
        if (busy) return
        busy = true
        step = 0
        scope.launch {
            try {
                vm.erase()
                result = 1
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { result = 2 }
            finally { busy = false }
        }
    }
    Block {
        Text(t("پاک کردن داده‌ها", "Erase data"), style = MaterialTheme.typography.titleMedium)
        Text(t("برای شروع دوباره یا پیش از دادن گوشی به کس دیگر.", "To start again, or before you give the phone to someone else."))
        OutlinedButton(onClick = { result = 0; step = 1 }, enabled = !busy && !vm.busy,
            colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error)) {
            Text(t("پاک کردن همهٔ داده‌های مهمان", "Erase all guest data"))
        }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (result != 0) Text(if (result == 1) t("همهٔ داده‌های مهمان از این دستگاه پاک شد.", "All guest data was erased from this device.")
            else t("پاک کردن کامل نشد. دوباره انجامش بده.", "Erasing did not finish. Please do it again."),
            Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    }
    if (step == 0) return
    AlertDialog(onDismissRequest = { step = 0 }, title = {
        Text(if (step == 1) t("همهٔ داده‌های مهمان پاک شود؟", "Erase all guest data?") else t("آخرین تأیید", "Last confirmation"))
    }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (step == 1) {
                Text(t("کارها، خریدها، درآمدها، سررسیدها، پروژه‌ها، نوشته‌ها، عادت‌ها، پیش‌نویس‌ها، تنظیم حساب‌ها، یادآوری‌ها و نسخهٔ ایمنی پاک می‌شود.",
                    "This erases tasks, purchases, income, payment schedules, projects, writings, habits, drafts, account rules, reminders and the safety copy."))
                if (scheduled) Text(t("پشتیبان خودکار هم متوقف می‌شود.", "Automatic backups stop too."))
                Text(t("حساب کاربری، داده‌های ابری، انتقال نیمه‌کاره به حساب و فایل‌های پشتیبانی که ذخیره کرده‌ای می‌ماند.",
                    "Your account, cloud data, an unfinished transfer to the account and backup files that you saved stay."))
                Text(t("اگر شاید بعداً لازمشان داشته باشی، اول یک فایل پشتیبان بساز.", "If you may need the data later, create a backup file first."))
            } else {
                Text(t("پس از این کار راهی برای برگرداندن از داخل برنامه نیست.", "The app cannot bring the data back after this."))
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(understood, role = Role.Checkbox) { understood = it },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Checkbox(understood, null)
                    Text(t("می‌دانم که داده‌ها برنمی‌گردد", "I know that the data cannot return"))
                }
            }
            if (vm.desk.changed) Text(unsavedWriting(fa), color = MaterialTheme.colorScheme.error)
        }
    }, confirmButton = {
        if (step == 1) TextButton(onClick = { step = 2 }, enabled = !vm.desk.changed) { Text(t("ادامه", "Continue")) }
        else Button(onClick = ::erase, enabled = understood && !vm.busy && !vm.desk.changed,
            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)) {
            Text(t("برای همیشه پاک کن", "Erase forever"))
        }
    }, dismissButton = { TextButton(onClick = { step = 0 }) { Text(t("انصراف", "Cancel")) } })
}
