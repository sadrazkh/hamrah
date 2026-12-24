package hamrah.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import hamrah.protection.GUEST_TIME
import hamrah.protection.control
import hamrah.protection.dueAlertTime
import hamrah.protection.mayAlert
import hamrah.protection.setGuestAlerts
import hamrah.storage.GuestDb
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun GuestAlertSettings(db: GuestDb, fa: Boolean) {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var saved by remember { mutableStateOf(context.control.getString(GUEST_TIME, null)) }
    var time by remember { mutableStateOf(saved ?: "09:00") }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val clock = dueAlertTime(time)
    fun t(farsi: String, english: String) = if (fa) farsi else english
    fun update(enable: Boolean) {
        if (busy) return
        busy = true
        failed = false
        scope.launch {
            try {
                withContext(Dispatchers.IO) { context.setGuestAlerts(db, if (enable) requireNotNull(clock) else null) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                failed = true
            } finally {
                saved = context.control.getString(GUEST_TIME, null)
                busy = false
            }
        }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (allowed) update(true) else failed = true
    }
    fun enable() {
        if (Build.VERSION.SDK_INT >= 33 && !context.mayAlert()) permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        else update(true)
    }
    Block {
        Text(t("یادآوری روی همین گوشی", "Reminders on this phone"), Modifier.semantics { heading() }, fontWeight = FontWeight.Bold)
        if (saved == null) {
            Text(t("بدون اینترنت و بدون حساب کار می‌کند. کار ساعت‌دار سر ساعت خودش و کار بدون ساعت و سررسید در ساعت زیر یادآوری می‌شود.",
                "Works offline without an account. Timed tasks use their own time. Untimed tasks and due payments use the time below."))
            OutlinedTextField(time, { time = it.take(5) }, singleLine = true,
                label = { Text(t("ساعت تهران (مثلاً ۰۹:۰۰)", "Tehran time (e.g. 09:00)")) })
            OutlinedButton(enabled = !busy && clock != null, onClick = ::enable) {
                Text(t("فعال‌سازی یادآوری", "Turn on reminders"))
            }
        } else {
            Text(t("روشن است. کارهای بدون ساعت و سررسیدها: ساعت $saved تهران. اندروید ممکن است اعلان را کمی دیرتر برساند.",
                "On. Untimed tasks and due payments: $saved Tehran time. Android may deliver a little later."))
            if (!context.mayAlert()) {
                Text(t("اعلان‌های همراه در تنظیمات گوشی خاموش است.", "Notifications for Hamrah are off in the phone settings."))
                OutlinedButton(enabled = !busy, onClick = ::enable) { Text(t("اجازهٔ دوباره", "Allow again")) }
            }
            OutlinedButton(enabled = !busy, onClick = { update(false) }) { Text(t("توقف یادآوری", "Turn off reminders")) }
        }
        if (failed) Text(t("یادآوری فعال نشد. اجازهٔ اعلان را در تنظیمات گوشی بررسی کنید.",
            "Reminders are not on. Check notification permission in the phone settings."))
    }
}
