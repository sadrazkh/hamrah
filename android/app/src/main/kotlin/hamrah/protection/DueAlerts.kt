package hamrah.protection

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.content.edit
import hamrah.MainActivity
import hamrah.sync.CloudState
import hamrah.sync.connectionLock
import hamrah.sync.SealedStorage
import hamrah.sync.str
import hamrah.sync.visible
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

internal const val DUE_WAKE = "hamrah.action.DUE_ALERT"
internal const val DUE_OWNER = "dueAlertOwner"
internal const val DUE_TIME = "dueAlertTime"
private const val START = "dueAlertStart"
private const val CLAIMED = "dueAlertClaims"
private const val ID = 471
private const val CHANNEL = "scheduled-payments"
private const val WINDOW = 15 * 60_000L
private val tehran = ZoneId.of("Asia/Tehran")
private val clockFormat = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")

internal fun dueAlertTime(text: String): LocalTime? =
    text.trim().map { ch -> if (ch in '۰'..'۹' || ch in '٠'..'٩') '0' + ch.digitToInt() else ch }
        .joinToString("").takeIf(clockFormat::matches)?.let(LocalTime::parse)

internal data class DueTrigger(val key: String, val at: Long)

internal fun dueTriggers(root: JSONObject, clock: LocalTime, now: Long, enabledAt: Long): List<DueTrigger> {
    val session = root.optJSONObject("session") ?: return emptyList()
    if (session.str("refreshToken").isNullOrEmpty()) return emptyList()
    val expires = session.str("expiresAt")?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }
        ?: return emptyList()
    if (expires <= now) return emptyList()
    val replica = root.optJSONObject("replica") ?: return emptyList()
    return replica.visible("due_slot").mapNotNull { (id, slot) ->
        val version = slot.str("_version") ?: return@mapNotNull null
        if (slot.str("state") != "open" || (version.toLongOrNull() ?: 0) <= 0) return@mapNotNull null
        val at = runCatching {
            LocalDate.parse(slot.getString("dueDay")).atTime(clock).atZone(tehran).toInstant().toEpochMilli()
        }.getOrNull() ?: return@mapNotNull null
        if (at < enabledAt || at >= expires || now - at >= WINDOW) return@mapNotNull null
        DueTrigger("$id/$version/$at", at)
    }.sortedBy(DueTrigger::at)
}

internal data class DueEvaluation(val current: List<DueTrigger>, val unclaimed: List<DueTrigger>, val next: Long?)

internal fun evaluateDueAlerts(triggers: List<DueTrigger>, claimed: Set<String>, now: Long): DueEvaluation {
    val current = triggers.takeWhile { it.at <= now }
    return DueEvaluation(current, current.filterNot { it.key in claimed },
        triggers.firstOrNull { it.at > now }?.at)
}

internal suspend fun Context.setDueAlerts(owner: String?, clock: LocalTime?) = connectionLock.withLock {
    val root = if (owner == null) JSONObject()
        else SealedStorage(applicationContext).read()?.let(::JSONObject) ?: JSONObject()
    if (owner != null) {
        require(clock != null && owner == root.alertIdentity() && mayAlert())
    }
    control.edit {
        remove(CLAIMED)
        if (owner == null) remove(DUE_OWNER).remove(DUE_TIME).remove(START)
        else putString(DUE_OWNER, owner).putString(DUE_TIME, clock.toString())
            .putLong(START, System.currentTimeMillis())
    }
    scheduleDueAlerts(root)
}

private fun JSONObject.alertIdentity(): String? {
    val session = optJSONObject("session") ?: return null
    return CloudState(origin = session.str("origin").orEmpty(), ownerId = session.str("userId"),
        workspaceId = session.str("workspace")).identity()
}

// Called while the sealed replica is locked, including on an alarm wake.
internal fun Context.scheduleDueAlerts(root: JSONObject) {
    val alarms = requireNotNull(getSystemService(AlarmManager::class.java))
    val notices = requireNotNull(getSystemService(NotificationManager::class.java))
    val wake = PendingIntent.getBroadcast(this, ID, Intent(this, TaskAlerts::class.java).setAction(DUE_WAKE),
        PendingIntent.FLAG_IMMUTABLE)
    val grant = control.getString(DUE_OWNER, null)
    val clock = control.getString(DUE_TIME, null)?.let(::dueAlertTime)
    if (grant == null || grant != root.alertIdentity() || clock == null || !mayAlert()) {
        alarms.cancel(wake)
        notices.cancel(ID)
        if (grant != null) control.edit { remove(DUE_OWNER).remove(DUE_TIME).remove(START).remove(CLAIMED) }
        return
    }
    val now = System.currentTimeMillis()
    val claimed = control.getStringSet(CLAIMED, emptySet()).orEmpty()
    val evaluation = evaluateDueAlerts(dueTriggers(root, clock, now, control.getLong(START, now)), claimed, now)
    val live = evaluation.current.mapTo(mutableSetOf(), DueTrigger::key)
    if (evaluation.unclaimed.isNotEmpty()) {
        val fa = getSharedPreferences("preferences", 0).getBoolean("fa", true)
        val label = if (fa) "یادآوری سررسیدها" else "Payment due reminders"
        notices.createNotificationChannel(NotificationChannel(CHANNEL, label, NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(this, ID, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE)
        val text = if (fa) "سررسیدها را در همراه بررسی کنید." else "Review payments due in Hamrah."
        // Claim the eligible batch before asking Android to deliver it.
        control.edit { putStringSet(CLAIMED, live) }
        notices.notify(ID, Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(if (fa) "همراه" else "Hamrah").setContentText(text)
            .setVisibility(Notification.VISIBILITY_SECRET).setAutoCancel(true)
            .setTimeoutAfter(evaluation.current.last().at + WINDOW - now).setContentIntent(open).build())
    } else {
        if (live.isEmpty()) notices.cancel(ID)
        if (claimed != live) control.edit { putStringSet(CLAIMED, live) }
    }
    if (evaluation.next == null) alarms.cancel(wake)
    else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, evaluation.next, wake)
}
