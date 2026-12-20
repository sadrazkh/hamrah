package hamrah.bank

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.provider.Telephony
import androidx.core.content.edit
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

internal fun Context.canReceive() =
    checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED

internal fun Context.smsPrefs() = getSharedPreferences("guest_debit_review", Context.MODE_PRIVATE)
internal val bankAddress = Regex("""(?:\+?[0-9]{3,22}|[A-Za-z][A-Za-z0-9.-]{1,14})""")
internal val bankZone: ZoneId = ZoneId.of("Asia/Tehran")

// Called only on the main thread. A consumed entry is retained until pruning for replay suppression.
internal fun enqueueDebit(prefs: SharedPreferences, sender: String, millis: Long, text: String, now: Long) {
    if (!bankAddress.matches(sender) || prefs.getString("sender", null) != sender ||
        millis <= 0 || millis > now + 300_000) return
    val day = Instant.ofEpochMilli(now).atZone(bankZone).toLocalDate()
    if (Instant.ofEpochMilli(millis).atZone(bankZone).toLocalDate() != day) return
    val amount = debitAmount(text) ?: return
    val id = "$day/$millis/$amount"
    if (prefs.contains(id)) return
    val keys = prefs.all.keys.filter { it != "sender" }
    prefs.edit {
        keys.filterNot { it.startsWith("$day/") }.forEach { remove(it) }
        if (keys.count { it.startsWith("$day/") } < 64) putLong(id, amount)
    }
}

internal fun pending(prefs: SharedPreferences, day: String): List<Pair<String, Long>> =
    prefs.all.mapNotNull { (key, value) ->
        if (key.startsWith("$day/") && value is Long && value > 0) key to value else null
    }.sortedBy { it.first }

// Called on the main thread only. Leaving the review without an action keeps the item pending.
internal fun finishDebitReview(
    prefs: SharedPreferences,
    key: String,
    amount: Long,
    day: String,
    permission: Boolean,
    now: Long = System.currentTimeMillis(),
): Boolean {
    if (!permission || prefs.getString("sender", null) == null ||
        day != Instant.ofEpochMilli(now).atZone(bankZone).toLocalDate().toString() ||
        !key.startsWith("$day/") || amount <= 0 || prefs.getLong(key, 0) != amount) return false
    prefs.edit { putLong(key, 0) }
    return true
}

class DebitReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION || !context.canReceive()) return
        val prefs = context.smsPrefs()
        val sender = prefs.getString("sender", null) ?: return
        runCatching {
            val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent)
            if (parts.size !in 1..16 || parts.any { it.originatingAddress != sender || it.messageBody == null }) return
            val body = parts.joinToString("") { it.messageBody.orEmpty() }
            enqueueDebit(prefs, sender, parts.first().timestampMillis, body, System.currentTimeMillis())
        }
    }
}
