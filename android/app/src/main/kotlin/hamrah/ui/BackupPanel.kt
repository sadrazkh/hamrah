package hamrah.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import hamrah.backup.*
import hamrah.composition.GuestModel
import hamrah.protection.control
import hamrah.storage.GuestDb
import hamrah.sync.serverTime
import kotlinx.coroutines.*
import java.io.ByteArrayOutputStream
import java.time.ZoneId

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
    // Null while the guest space is empty, so nothing has to be replaced.
    var current by remember { mutableStateOf<RestorePlan?>(null) }
    var question by remember { mutableStateOf<Question?>(null) }
    val copy by produceState<RestorePlan?>(null, vm.home, expanded) {
        value = if (!expanded) null else withContext(Dispatchers.IO) { runCatching { vm.safety.read() }.getOrNull() }
    }
    fun t(fa: String, en: String) = if (vm.persian) fa else en
    fun clear() { password = ""; repeated = ""; plan = null; current = null; question = null }
    fun handle(failure: Int = 0, action: suspend () -> Int) {
        busy = true
        result = 0
        scope.launch {
            try {
                result = action()
                if (result == 2) vm.load()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                result = if (failure != 0) failure else if (plan == null) 3 else 4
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
            val (file, existing) = withContext(Dispatchers.IO) {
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
                RestorePlan.parse(unseal(bytes.toByteArray(), secret)) to vm.backupDb.contents()
            }
            plan = file
            current = existing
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
                Text(t("فایل از ", "File from ") + moment(preview.savedAt, vm.persian))
                Text(contents(preview, vm.persian))
                if (current != null) {
                    Text(t("این دستگاه داده دارد. فایل با آن ادغام نمی‌شود و فقط می‌تواند جای آن را بگیرد.",
                        "This device already has data. The file is never merged with it. It can only take its place."))
                    Button(onClick = { result = 0; question = Question.REPLACE }, enabled = !busy && !vm.busy) {
                        Text(t("جایگزینی داده‌های این دستگاه", "Replace the data on this device"))
                    }
                } else Button(onClick = { handle {
                    withContext(Dispatchers.IO) { preview.install(vm.backupDb) }
                    clear()
                    2
                } }, enabled = !busy && !vm.busy) { Text(t("تأیید بازیابی", "Confirm restore")) }
                TextButton(onClick = { clear(); result = 0 }, enabled = !busy) { Text(t("انصراف", "Cancel")) }
            }
            copy?.let { row ->
                HorizontalDivider()
                Text(t("نسخهٔ ایمنی پیش از آخرین جایگزینی · ", "Safety copy from before the last replacement · ") + moment(row.savedAt, vm.persian))
                Text(contents(row, vm.persian))
                TextButton(onClick = { result = 0; question = Question.BRING_BACK }, enabled = !busy && !vm.busy) {
                    Text(t("برگرداندن نسخهٔ ایمنی", "Bring back the safety copy"))
                }
                TextButton(onClick = { result = 0; question = Question.DROP_COPY }, enabled = !busy && !vm.busy) {
                    Text(t("حذف نسخهٔ ایمنی", "Delete the safety copy"))
                }
            }
            val target = if (question == Question.REPLACE) plan else copy
            question?.let { kind -> target?.let { next ->
                ReplaceDialog(vm, kind, next, current, busy, { question = null }) {
                    question = null
                    if (kind == Question.DROP_COPY) handle(6) {
                        withContext(Dispatchers.IO) { vm.safety.clear() }
                        vm.load()
                        7
                    } else handle(6) {
                        vm.replace(next)
                        clear()
                        5
                    }
                }
            } }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (result != 0) Text(modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }, text = when (result) {
                1 -> t("فایل ذخیره شد.", "File saved.")
                2 -> t("بازیابی انجام شد.", "Restored.")
                3 -> t("رمز، فایل و دسترسی را بررسی کنید. سقف فایل ۸ مگابایت است.", "Check password, file and permissions. Limit 8 MiB.")
                5 -> t("جایگزین شد. داده‌های قبلی در نسخهٔ ایمنی همین دستگاه است.", "Replaced. The earlier data is in the safety copy on this device.")
                6 -> t("انجام نشد. داده‌های فعلی تغییر نکرد.", "This did not work. The current data has not changed.")
                7 -> t("نسخهٔ ایمنی حذف شد.", "Safety copy deleted.")
                else -> t("بازیابی انجام نشد. فایل را دوباره انتخاب کن.", "Restore failed. Select the file again.")
            })
        }
    }
}

private enum class Question { REPLACE, BRING_BACK, DROP_COPY }

/** What the guest space holds now, or null when a restore can simply fill it. */
private suspend fun GuestDb.contents() = if (fresh()) null else RestorePlan.parse(archive())

internal fun moment(instant: String, fa: Boolean): String {
    val time = serverTime(instant).atZone(ZoneId.of("Asia/Tehran"))
    return formatDay(time.toLocalDate().toString(), fa) + " · " + time.toLocalTime().toString().take(5)
}

internal fun contents(plan: RestorePlan, fa: Boolean): String {
    fun t(farsi: String, english: String) = if (fa) farsi else english
    return listOfNotNull(t("کارها · ${plan.taskCount}", "Tasks · ${plan.taskCount}"),
        t("خریدها · ${plan.purchases}", "Purchases · ${plan.purchases}"),
        t("درآمدها · ${plan.incomes}", "Income · ${plan.incomes}").takeIf { plan.incomes > 0 },
        t("نوشته‌ها · ${plan.writingCount}", "Writings · ${plan.writingCount}").takeIf { plan.writingCount > 0 },
        t("پروژه‌ها · ${plan.projectCount}", "Projects · ${plan.projectCount}").takeIf { plan.projectCount > 0 },
        t("سررسیدها · ${plan.dueCount}", "Payment slots · ${plan.dueCount}").takeIf { plan.dueCount > 0 },
        t("عادت‌ها · ${plan.habitCount}", "Habits · ${plan.habitCount}").takeIf { plan.habitCount > 0 },
        t("وضعیت ذخیره‌شدهٔ تمرکز", "Saved focus checkpoint").takeIf { plan.hasFocus }).joinToString("\n")
}

/** The second and last question. It names what goes, what comes, what stays and how to return. */
@Composable
private fun ReplaceDialog(
    vm: GuestModel, kind: Question, next: RestorePlan, current: RestorePlan?, busy: Boolean, close: () -> Unit, confirm: () -> Unit,
) {
    val fa = vm.persian
    fun t(farsi: String, english: String) = if (fa) farsi else english
    val drafts = vm.home?.drafts.orEmpty().size
    val context = LocalContext.current
    val space by produceState<String?>(null, vm.home) { value = vm.backupDb.guest().workspace()?.id }
    val stops = space != null && space != next.id && context.control.contains("frequency")
    AlertDialog(onDismissRequest = close, title = { Text(when (kind) {
        Question.REPLACE -> t("داده‌های این دستگاه جایگزین شود؟", "Replace the data on this device?")
        Question.BRING_BACK -> t("نسخهٔ ایمنی برگردد؟", "Bring back the safety copy?")
        Question.DROP_COPY -> t("نسخهٔ ایمنی حذف شود؟", "Delete the safety copy?")
    }) }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (kind == Question.DROP_COPY) {
                Text(t("پس از حذف نمی‌توانی داده‌های پیش از جایگزینی را برگردانی. داده‌های فعلی تغییر نمی‌کند.",
                    "You can then no longer return to the data from before the replacement. The current data does not change."))
                return@Column
            }
            if (current != null) Text(t("این‌ها از دستگاه برداشته می‌شود\n", "This leaves the device\n") + contents(current, fa))
            Text(t("این‌ها جای آن می‌آید\n", "This takes its place\n") + contents(next, fa))
            Text(t("پیش از جایگزینی، یک نسخهٔ ایمنی رمزگذاری‌شده از داده‌های فعلی خودکار روی همین دستگاه می‌ماند و جای نسخهٔ ایمنی قبلی را می‌گیرد.",
                "An encrypted safety copy of the current data is kept on this device first. It takes the place of any earlier safety copy."))
            if (drafts > 0) Text(t("$drafts پیش‌نویس باز حذف می‌شود و در نسخهٔ ایمنی نیست.",
                "$drafts open drafts are deleted and are not in the safety copy."), color = MaterialTheme.colorScheme.error)
            if (stops) Text(t("پشتیبان خودکار متوقف می‌شود، چون برای فضای فعلی تنظیم شده است. بعد دوباره تنظیمش کن.",
                "Automatic backups stop because they were set up for the current space. Set them up again afterwards."))
            if (space != null && space != next.id) Text(t("اگر انتقالی به حساب ابری نیمه‌کاره باشد، کنار گذاشته می‌شود.",
                "An unfinished transfer to a cloud account is dropped."))
            Text(t("حساب کاربری و داده‌های ابری تغییر نمی‌کند.", "Your account and cloud data do not change."))
            if (vm.desk.changed) Text(unsavedWriting(fa), color = MaterialTheme.colorScheme.error)
        }
    }, confirmButton = {
        Button(onClick = confirm, enabled = !busy && !vm.busy && (kind == Question.DROP_COPY || !vm.desk.changed)) {
            Text(when (kind) {
                Question.REPLACE -> t("جایگزین کن", "Replace")
                Question.BRING_BACK -> t("برگردان", "Bring back")
                Question.DROP_COPY -> t("حذف کن", "Delete")
            })
        }
    }, dismissButton = { TextButton(onClick = close) { Text(t("انصراف", "Cancel")) } })
}

internal fun unsavedWriting(fa: Boolean) = if (fa) "یک نوشتهٔ ذخیره‌نشده باز است. اول در بخش کارها ذخیره‌اش کن یا آن را ببند."
    else "An unsaved writing is open. Save or close it in the Tasks section first."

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
