package hamrah.protection

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.edit
import hamrah.MainActivity
import hamrah.sync.*
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.time.Instant

private const val WAKE = "hamrah.action.TASK_ALERT"
private const val ID = 470
private const val CHANNEL = "scheduled-tasks"
// Android may deliver an inexact alarm an hour late, and the phone may be off overnight.
internal const val CATCH_UP = 12 * 60 * 60_000L
internal fun upcoming(root: JSONObject, now: Long, after: Long): List<Long> {
    val session = root.optJSONObject("session") ?: return emptyList()
    val expires = Instant.parse(session.getString("expiresAt")).toEpochMilli()
    if (expires <= now) return emptyList()
    val replica = root.optJSONObject("replica") ?: return emptyList()
    val slots = replica.visible("occurrence")
    return replica.visible("reminder").values.mapNotNull { item ->
        val slot = slots[item.str("occurrenceId")]
        if (item.str("channel") != "inApp" || item.str("state") != "scheduled" || slot?.str("state") != "open") return@mapNotNull null
        val time = Instant.parse(item.getString("triggerAt")).toEpochMilli()
        time.takeIf { it > after && now - it < CATCH_UP && it < expires }
    }.distinct().sorted()
}

internal fun Context.mayAlert() = (Build.VERSION.SDK_INT < 33 ||
    checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
    getSystemService(NotificationManager::class.java)?.areNotificationsEnabled() == true

// Called under the same mutex as the sealed session writer. No task text or alarm times in Intent extras.
internal fun Context.scheduleAlerts(root: JSONObject) {
    val alarm = requireNotNull(getSystemService(AlarmManager::class.java))
    val target = PendingIntent.getBroadcast(this, ID, Intent(this, TaskAlerts::class.java).setAction(WAKE), PendingIntent.FLAG_IMMUTABLE)
    val service = requireNotNull(getSystemService(NotificationManager::class.java))
    val session = root.optJSONObject("session")
    val identity = session?.let { CloudState(origin=it.getString("origin"), ownerId=it.getString("userId"),
        workspaceId=it.getString("workspace")).identity() }
    val grant = control.getString("alerts",null)
    if (grant == null || grant != identity || !mayAlert()) {
        alarm.cancel(target)
        service.cancel(ID)
        if (grant != null) control.edit { remove("alerts"); remove("lastAlert") }
        return
    }
    val now = System.currentTimeMillis()
    val times = upcoming(root, now, control.getLong("lastAlert", now))
    val due = times.lastOrNull { it <= now }
    if (due != null) {
        val fa = getSharedPreferences("preferences",0).getBoolean("fa",true)
        service.createNotificationChannel(NotificationChannel(CHANNEL,
            if (fa) "یادآوری کارها" else "Task reminders", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(this, ID, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        service.notify(ID, Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(if (fa) "همراه" else "Hamrah")
            .setContentText(if (fa) "وقت بررسی برنامه است." else "Time to check your schedule.")
            .setVisibility(Notification.VISIBILITY_SECRET).setAutoCancel(true).setContentIntent(open).build())
        control.edit { putLong("lastAlert",due) }
    }
    val next = times.firstOrNull { it > now }
    if (next == null) alarm.cancel(target)
    else alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, target)
}

internal suspend fun Context.reloadAlerts() = withContext(Dispatchers.IO) {
    connectionLock.withLock {
        val root = SealedStorage(applicationContext).read()?.let(::JSONObject) ?: JSONObject()
        try { scheduleAlerts(root) }
        finally { scheduleDueAlerts(root) }
    }
}

class TaskAlerts : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            WAKE, DUE_WAKE, GUEST_WAKE, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> Unit
            else -> return
        }
        val cloud = context.control.contains("alerts") || context.control.contains(DUE_OWNER)
        val guest = context.control.contains(GUEST_TIME)
        if (!cloud && !guest) return
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                if (guest) try { context.applicationContext.wakeGuestAlerts() }
                catch (_: Exception) { /* Reconcile when the guest space opens. */ }
                if (cloud) context.applicationContext.reloadAlerts()
            } catch (_: Exception) { /* Reconcile after the next local replica update. */ }
            finally { pending.finish() }
        }
    }
}
