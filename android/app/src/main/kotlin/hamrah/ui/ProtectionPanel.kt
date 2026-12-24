package hamrah.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import hamrah.composition.GuestModel
import hamrah.protection.*
import hamrah.sync.CloudClient
import hamrah.sync.CloudState
import kotlinx.coroutines.*
import java.text.DateFormat
import androidx.core.content.edit

@Composable
internal fun ProtectionPanel(vm: GuestModel) {
    val context = LocalContext.current.applicationContext
    val gate = LocalGate.current ?: return
    val scope = rememberCoroutineScope()
    var account by remember { mutableStateOf<CloudState?>(null) }
    var configured by remember { mutableStateOf(context.control.getString("cloud", null)) }
    var period by remember(vm.home) { mutableLongStateOf(context.control.getLong("frequency",0)) }
    var last by remember(vm.home) { mutableLongStateOf(context.control.getLong("savedAt",0)) }
    var weekly by remember { mutableStateOf(period == DAY * 7) }
    var secret by remember { mutableStateOf("") }
    var repeat by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    val fa = vm.persian
    fun t(farsi: String, english: String) = if (fa) farsi else english
    fun run(action: suspend () -> Unit) {
        if (busy) return
        busy = true
        failed = false
        scope.launch {
            try { withContext(Dispatchers.IO) { action() } }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { failed = true }
            finally {
                period = context.control.getLong("frequency",0)
                last = context.control.getLong("savedAt",0)
                configured = context.control.getString("cloud", null)
                busy = false
            }
        }
    }
    var alertOwner by remember { mutableStateOf(context.control.getString("alerts",null)) }
    fun setAlerts(enable: Boolean) {
        val owner = if (enable) account?.identity() ?: return else null
        if (enable && !context.mayAlert()) { failed = true; return }
        context.control.edit {
            if (owner == null) remove("alerts") else putString("alerts", owner)
            putLong("lastAlert", System.currentTimeMillis())
        }
        alertOwner = owner
        run { context.reloadAlerts() }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) setAlerts(true) else failed = true
    }
    val choose = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null && secret.isNotEmpty()) {
            val password = secret
            val interval = if (weekly) DAY * 7 else DAY
            secret = ""; repeat = ""; editing = false
            run {
                val space = requireNotNull(vm.backupDb.guest().workspace()).id
                context.scheduleBackup(uri,password,interval,space)
                context.backupIfDue(vm.backupDb, foreground = true)
            }
        }
    }
    LaunchedEffect(Unit) {
        try { account = CloudClient(context,vm.backupDb).restore() }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { failed = true }
    }
    Block {
        Text(t("حریم خصوصی و زمان‌بندی","Privacy and scheduling"), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        Text(stringResource(hamrah.R.string.schedule_lock_behavior))
        OutlinedButton(enabled = !busy && !gate.prompting, onClick = {
            gate.authenticate(t("تأیید هویت در همراه", "Confirm in Hamrah"), !gate.enabled)
        }) { Text(if (gate.enabled) t("غیرفعال‌کردن قفل","Disable lock") else t("قفل با تأیید دستگاه", "Use device lock")) }
        if (gate.enabled) TextButton(onClick = gate::shut) { Text(t("قفل کن","Lock now")) }
        if (gate.failed) Text(t("قفل دستگاه را بررسی کنید.", "Check device lock settings."))
        HorizontalDivider()
        Text(t("با اجازهٔ شما هنگام بسته بودن برنامه هم حساب فعال بررسی و تغییرات تأییدشدهٔ صف ارسال می‌شود. زمان اجرا را سیستم تعیین می‌کند.",
            "Allow the active account to refresh and send confirmed queued changes while closed. Android chooses when."))
        val active = account?.takeIf { it.ownerId != null }
        if (configured != null || active != null) {
            if (active != null) Text(active.handle)
            if (configured != null && configured != active?.identity())
                Text(stringResource(hamrah.R.string.schedule_other_account))
            OutlinedButton(enabled = !busy, onClick = { run {
                if (configured != null) context.stopCloud() else context.enableCloud(requireNotNull(active))
            } }) { Text(if (configured != null) t("توقف همگام‌سازی پس‌زمینه","Stop background sync")
                else t("فعال‌سازی برای این حساب","Enable for this account")) }
        } else Text(t("برای همگام‌سازی ابتدا وارد حساب شوید.","Sign in before enabling cloud sync."))
        HorizontalDivider()
        if (active != null || alertOwner != null) {
            Text(t("اعلان کارهای ابری بدون نمایش عنوان. زمان دریافت به سیستم و آخرین همگام‌سازی بستگی دارد.",
                "Cloud reminders hide titles. Timing depends on Android and the last sync."))
            OutlinedButton(enabled = !busy, onClick = {
                if (alertOwner != null) setAlerts(false)
                else if (android.os.Build.VERSION.SDK_INT >= 33)
                    permission.launch(android.Manifest.permission.POST_NOTIFICATIONS)
                else setAlerts(true)
            }) { Text(if (alertOwner != null) t("توقف اعلان‌ها","Stop alerts") else t("فعال‌سازی اعلان‌ها","Enable alerts")) }
            HorizontalDivider()
        }
        DueAlertSettings(active, fa)
        Text(t("پشتیبان خودکار مهمان","Automatic guest backups"), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        if (period != 0L) {
            Text(if (period == DAY) t("روزانه","Daily") else t("هفتگی","Weekly"))
            if (last > 0) Text(t("آخرین ذخیره · ","Last saved · ") +
                DateFormat.getDateTimeInstance().format(java.util.Date(last)))
            if (context.control.getBoolean("deferred",false))
                Text(t("ذخیره به تعویق افتاد. دسترسی پوشه را بررسی کنید.","Deferred. Check folder access."))
            TextButton(enabled = !busy, onClick = { run { context.stopBackup() } }) {
                Text(t("توقف و پاک کردن کلید","Stop and forget key"))
            }
        } else if (!editing) {
            OutlinedButton(enabled = !busy, onClick = { editing = true }) { Text(t("تنظیم پشتیبان","Schedule backups")) }
        } else {
            Text(t("هر بار یک فایل تازه ذخیره می‌شود. رمز فایل با کلید دستگاه نگهداری می‌شود. برای بازیابی به رمز نیاز دارید.",
                "Each run creates a new file. The device protects the stored password. Keep a copy to restore."))
            Options(listOf("day" to hamrah.R.string.backup_daily, "week" to hamrah.R.string.backup_weekly),
                if (weekly) "week" else "day") { weekly = it == "week" }
            OutlinedTextField(secret, { if (it.length <= 256) secret = it }, Modifier.fillMaxWidth(),
                label = { Text(t("رمز فایل، حداقل ۱۲ نویسه","File password, minimum 12")) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
                visualTransformation = PasswordVisualTransformation(),singleLine = true)
            OutlinedTextField(repeat, { if (it.length <= 256) repeat = it }, Modifier.fillMaxWidth(),
                label = { Text(t("تکرار رمز","Repeat password")) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
                visualTransformation = PasswordVisualTransformation(),singleLine = true)
            Button(enabled = !busy && secret.trim().length >= 12 && repeat == secret,
                onClick = { choose.launch(null) }) { Text(t("انتخاب پوشه و شروع","Choose folder and start")) }
            TextButton(onClick = { editing = false; secret = ""; repeat = "" }) { Text(t("انصراف","Cancel")) }
        }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (failed) Text(t("عملیات انجام نشد. مجوز و فضای ذخیره‌سازی را بررسی کنید.","Check storage and permissions."))
    }
}
