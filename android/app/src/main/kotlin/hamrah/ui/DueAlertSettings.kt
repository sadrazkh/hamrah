package hamrah.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import hamrah.protection.DUE_OWNER
import hamrah.protection.DUE_TIME
import hamrah.protection.control
import hamrah.protection.dueAlertTime
import hamrah.protection.identity
import hamrah.protection.mayAlert
import hamrah.protection.setDueAlerts
import hamrah.sync.CloudState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun DueAlertSettings(active: CloudState?, fa: Boolean) {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var grant by remember { mutableStateOf(context.control.getString(DUE_OWNER, null)) }
    var time by remember { mutableStateOf(context.control.getString(DUE_TIME, "").orEmpty()) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val owner = active?.identity()
    val clock = dueAlertTime(time)
    fun t(farsi: String, english: String) = if (fa) farsi else english
    fun update(enable: Boolean) {
        busy = true
        failed = false
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    if (enable) context.setDueAlerts(requireNotNull(owner), requireNotNull(clock))
                    else context.setDueAlerts(null, null)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                failed = true
            } finally {
                grant = context.control.getString(DUE_OWNER, null)
                busy = false
            }
        }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (allowed && owner != null && clock != null) update(true) else failed = true
    }
    if (owner == null && grant == null) return
    Text(t("اعلان جداگانهٔ سررسیدهای ابری. ساعت تهران را انتخاب کنید. جزئیات فقط پس از ورود به همراه دیده می‌شوند.",
        "Separate cloud payment alerts. Choose a Tehran time. Open Hamrah to review the details."))
    if (grant == null) {
        OutlinedTextField(time, { time = it.take(5) }, singleLine = true,
            label = { Text(t("ساعت تهران (مثلاً ۰۹:۰۰)", "Tehran time (e.g. 09:00)")) })
    } else {
        Text(t("ساعت تهران: $time", "Tehran time: $time"))
    }
    OutlinedButton(enabled = !busy && (grant != null || owner != null && clock != null), onClick = {
        if (grant != null) update(false)
        else if (Build.VERSION.SDK_INT >= 33 && !context.mayAlert())
            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        else update(true)
    }) {
        Text(if (grant != null) t("توقف اعلان سررسیدها", "Stop payment alerts")
            else t("فعال‌سازی اعلان سررسیدها", "Enable payment alerts"))
    }
    if (failed) Text(t("اعلان فعال نشد. بررسی سررسیدها در برنامه همچنان در دسترس است.",
        "Check notification settings. Payment review remains available in Hamrah."))
    HorizontalDivider()
}
