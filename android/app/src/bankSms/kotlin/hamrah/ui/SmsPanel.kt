package hamrah.ui

import android.Manifest
import android.content.SharedPreferences
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.edit
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import hamrah.bank.*
import hamrah.composition.GuestModel
import hamrah.storage.Home
import java.time.Instant

@Composable
internal fun SmsPanel(vm: GuestModel, home: Home, day: String, fa: Boolean): Boolean {
    fun t(a: String, b: String) = if (fa) a else b
    val context = LocalContext.current
    val prefs = remember(context) { context.smsPrefs() }
    val owner = LocalLifecycleOwner.current
    var granted by remember { mutableStateOf(context.canReceive()) }
    var sender by remember { mutableStateOf(prefs.getString("sender", null)) }
    var address by remember { mutableStateOf("") }
    var rows by remember(day) { mutableStateOf(pending(prefs, day)) }
    var selected by remember(home, day) { mutableStateOf<Pair<String, Long>?>(null) }
    fun clearQueue() {
        selected = null
        prefs.edit { clear() }
        sender = null
        rows = emptyList()
        address = ""
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted = it }
    DisposableEffect(owner, day) {
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ ->
            sender = prefs.getString("sender", null)
            rows = pending(prefs, day)
        }
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                granted = context.canReceive()
                if (!granted) clearQueue()
            }
        }
        prefs.registerOnSharedPreferenceChangeListener(listener)
        owner.lifecycle.addObserver(observer)
        onDispose {
            prefs.unregisterOnSharedPreferenceChangeListener(listener)
            owner.lifecycle.removeObserver(observer)
        }
    }
    val active = selected?.takeIf { granted && sender != null && it in rows }
    if (active != null) {
        val (key, amount) = active
        fun finish(): Boolean {
            val permitted = context.canReceive()
            if (!permitted) clearQueue()
            return finishDebitReview(prefs, key, amount, day, permitted)
        }
        key(key) {
            DebitReview(amount, day, home, fa, !vm.busy,
                dismiss = { finish(); selected = null },
                accept = {
                    vm.proposeDebit(amount, home, day, claim = ::finish)
                    selected = null
                },
            )
        }
        TextButton(onClick = { selected = null }) { Text(t("بازگشت به صف", "Back to suggestions")) }
        TextButton(onClick = { clearQueue() }) {
            Text(t("توقف و پاک کردن پیشنهادها", "Stop and clear suggestions"))
        }
        return true
    }
    Text(t("دریافت خودکار پیامک‌های جدید", "Collect new bank messages"))
    if (granted && sender != null) {
        Text(t("فرستنده: $sender · هویت فرستنده تضمین نمی‌شود.", "Sender: $sender · identity is not verified."))
        TextButton(onClick = { clearQueue() }) {
            Text(t("توقف و پاک کردن پیشنهادها", "Stop and clear suggestions"))
        }
        if (rows.isEmpty()) Text(t("پیشنهادی برای امروز نیست.", "No suggestions today."))
        for ((key, amount) in rows) {
            Text(price(amount.toBigInteger(), fa) + " · " +
                Instant.ofEpochMilli(key.split('/')[1].toLong()).atZone(bankZone).toLocalTime().withNano(0))
            TextButton(enabled = !vm.busy, onClick = {
                if (context.canReceive()) selected = key to amount else clearQueue()
            }) { Text(t("بررسی پیشنهاد", "Review suggestion")) }
            TextButton(onClick = {
                if (context.canReceive()) finishDebitReview(prefs, key, amount, day, true)
                else clearQueue()
            }) { Text(t("رد پیشنهاد", "Dismiss")) }
        }
    } else {
        Text(t("با اجازهٔ دریافت پیامک، برنامه به همهٔ پیامک‌های تازه دسترسی دارد. فقط برای فرستندهٔ انتخابی، مبلغ برداشت و زمان پیام را روی گوشی نگه می‌داریم. متن ذخیره یا ارسال نمی‌شود. فعال‌سازی پس از اجازه جداست.",
            "SMS permission exposes all new messages. Only debit amounts and times for your selected sender are kept locally. No message text is saved or sent. Enable separately after granting permission."))
        if (!granted) TextButton(onClick = { permission.launch(Manifest.permission.RECEIVE_SMS) }) {
            Text(t("درخواست مجوز دریافت پیامک", "Request SMS permission"))
        } else {
            OutlinedTextField(address, { address = it.trim().take(24) }, singleLine = true,
                label = { Text(t("فرستنده دقیق بانک با حروف یا ارقام انگلیسی", "Exact bank sender in Latin letters or digits")) })
            TextButton(enabled = bankAddress.matches(address), onClick = {
                if (context.canReceive()) prefs.edit { putString("sender", address) }
            }) { Text(t("فعال کردن دریافت برای این فرستنده", "Enable for this sender")) }
        }
    }
    HorizontalDivider()
    return false
}
