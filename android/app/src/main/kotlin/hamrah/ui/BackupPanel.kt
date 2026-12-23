package hamrah.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import hamrah.backup.*
import hamrah.composition.GuestModel
import kotlinx.coroutines.*
import java.io.ByteArrayOutputStream

@Composable
internal fun BackupPanel(vm: GuestModel) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var expanded by remember { mutableStateOf(false) }
    var restoring by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var password by remember { mutableStateOf("") }
    var repeated by remember { mutableStateOf("") }
    var result by remember { mutableIntStateOf(0) }
    var plan by remember { mutableStateOf<RestorePlan?>(null) }
    fun t(fa: String, en: String) = if (vm.persian) fa else en
    fun clear() { password = ""; repeated = ""; plan = null }
    fun handle(action: suspend () -> Int) {
        busy = true
        result = 0
        scope.launch {
            try {
                result = action()
                if (result == 2) vm.load()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                result = if (plan == null) 3 else 4
            } finally { busy = false }
        }
    }
    val create = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        if (uri != null && password.isNotEmpty()) handle {
            val secret = password
            clear()
            withContext(Dispatchers.IO) {
                val data = seal(vm.backupDb.archive(), secret)
                requireNotNull(context.contentResolver.openOutputStream(uri, "wt")).use { it.write(data) }
            }
            1
        }
    }
    val select = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && password.isNotEmpty()) handle {
            val secret = password
            clear()
            plan = withContext(Dispatchers.IO) {
                val bytes = ByteArrayOutputStream()
                requireNotNull(context.contentResolver.openInputStream(uri)).use { input ->
                    val chunk = ByteArray(16384)
                    while (true) {
                        val size = input.read(chunk)
                        if (size < 0) break
                        require(size > 0 && bytes.size() + size <= FILE_LIMIT)
                        bytes.write(chunk, 0, size)
                    }
                }
                RestorePlan.parse(unseal(bytes.toByteArray(), secret))
            }
            0
        }
    }
    Block {
        TextButton(onClick = { clear(); result = 0; expanded = !expanded }, enabled = !busy) {
            Text(t("پشتیبان و بازیابی", "Backup and restore"))
        }
        if (expanded) {
            Text(t("فایل شامل کارها، پروژه‌ها، تاریخچهٔ اهداف، خریدها، درآمدها، سررسیدها، نوشته‌ها، عادت‌ها، وضعیت تمرکز و تنظیمات مهمان است. پیش‌نویس و اطلاعات ابری در فایل نیست. رمز قابل بازیابی نیست.",
                "The file includes guest tasks, projects, goal history, purchases, income, payment schedules, writings, habits, the focus checkpoint and account settings. It excludes drafts and cloud data. A lost password cannot be recovered."))
            val preview = plan
            if (preview == null) {
                if (!restoring) BackupProjects(vm)
                OutlinedButton(onClick = { clear(); result = 0; restoring = !restoring }, enabled = !busy) {
                    Text(if (restoring) t("ساخت فایل", "Create a file") else t("بازیابی از فایل", "Restore from file"))
                }
                OutlinedTextField(password, { if (it.length <= 256) password = it }, Modifier.fillMaxWidth(),
                    label = { Text(t("رمز فایل، حداقل ۱۲ نویسه", "Password, at least 12 characters")) },
                    visualTransformation = PasswordVisualTransformation(), enabled = !busy, singleLine = true)
                if (!restoring) OutlinedTextField(repeated, { if (it.length <= 256) repeated = it }, Modifier.fillMaxWidth(),
                    label = { Text(t("تکرار رمز", "Repeat password")) },
                    visualTransformation = PasswordVisualTransformation(), enabled = !busy, singleLine = true)
                Button(enabled = !busy && !vm.busy && password.trim().length >= 12 && (restoring || password == repeated),
                    onClick = { if (restoring) select.launch(arrayOf("*/*")) else create.launch("hamrah.hmrb") }) {
                    Text(if (restoring) t("انتخاب فایل و پیش‌نمایش", "Select and preview") else t("ذخیرهٔ فایل رمزگذاری‌شده", "Save encrypted file"))
                }
            } else {
                Text(preview.savedAt)
                Text(t("${preview.taskCount} کار و ${preview.purchases} خرید. فقط در فضای مهمان تازه و خالی.",
                    "Tasks · ${preview.taskCount}   Purchases · ${preview.purchases}. Requires a fresh guest space."))
                if (preview.incomes > 0) Text(t("درآمدها · ${preview.incomes}", "Income · ${preview.incomes}"))
                if (preview.writingCount > 0) Text(t("نوشته‌ها · ${preview.writingCount}", "Writings · ${preview.writingCount}"))
                if (preview.projectCount > 0) Text(t("پروژه‌ها · ${preview.projectCount}", "Projects · ${preview.projectCount}"))
                if (preview.dueCount > 0) Text(t("سررسیدها · ${preview.dueCount}", "Payment slots · ${preview.dueCount}"))
                if (preview.habitCount > 0) Text(t("عادت‌ها · ${preview.habitCount}", "Habits · ${preview.habitCount}"))
                if (preview.hasFocus) Text(t("شامل وضعیت ذخیره‌شدهٔ تمرکز", "Includes the saved focus checkpoint"))
                Button(onClick = { handle {
                    withContext(Dispatchers.IO) { preview.install(vm.backupDb) }
                    clear()
                    2
                } }, enabled = !busy && !vm.busy) { Text(t("تأیید بازیابی", "Confirm restore")) }
                TextButton(onClick = { clear(); result = 0 }, enabled = !busy) { Text(t("انصراف", "Cancel")) }
            }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (result != 0) Text(when (result) {
                1 -> t("فایل ذخیره شد.", "File saved.")
                2 -> t("بازیابی انجام شد.", "Restored.")
                3 -> t("رمز، فایل و دسترسی را بررسی کنید. سقف فایل ۸ مگابایت است.", "Check password, file and permissions. Limit 8 MiB.")
                else -> t("بازیابی انجام نشد. فضای مهمان باید تازه و خالی باشد.", "Restore failed. Use a fresh guest space.")
            })
        }
    }
}

@Composable
private fun BackupProjects(vm: GuestModel) {
    val rows by produceState<List<hamrah.storage.GuestProjectRow>>(emptyList(), vm.home) {
        value = vm.backupDb.guest().projects()
    }
    if (rows.isEmpty()) return
    var visible by remember { mutableStateOf(false) }
    TextButton(onClick = { visible = !visible }) {
        Text(if (vm.persian) "پروژه‌های مهمان، شامل بایگانی (${rows.size})"
            else "Guest projects including archived (${rows.size})")
    }
    if (visible) for (row in rows) key(row.id) {
        val project = remember(row) { org.json.JSONObject(row.payload) }
        var expanded by remember { mutableStateOf(false) }
        val suffix = if (!project.getBoolean("archived")) "" else if (vm.persian) " · بایگانی" else " · Archived"
        TextButton(onClick = { expanded = !expanded }) { Text(project.getString("title") + suffix) }
        if (expanded) {
            val tasks = project.getJSONArray("taskIds").length()
            val goals = project.getJSONArray("goals")
            Text(if (vm.persian) "$tasks کار · ${goals.length()} هدف" else "$tasks tasks · ${goals.length()} goals")
            for (i in 0 until goals.length()) {
                val goal = goals.getJSONObject(i)
                val history = goal.getJSONArray("history")
                val total = (0 until history.length()).sumOf { history.getJSONObject(it).getString("amount").toLong() }
                Text("${goal.getString("title")} · $total / ${goal.getString("target")} ${goal.getString("unit")}")
            }
        }
    }
}
