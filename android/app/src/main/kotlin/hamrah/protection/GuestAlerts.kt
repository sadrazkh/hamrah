package hamrah.protection

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.content.edit
import androidx.room.Room
import hamrah.MainActivity
import hamrah.storage.DueSlot
import hamrah.storage.GuestDb
import hamrah.storage.Occurrence
import java.text.NumberFormat
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Reminders for the guest space. Everything here stays on the phone and needs no account or network. */
internal const val GUEST_WAKE = "hamrah.action.GUEST_ALERT"
internal const val GUEST_TIME = "guestAlertTime"
private const val ARMED = "guestAlertArmed"
private const val SHOWN = "guestAlertShown"
private const val ID = 472
private const val CHANNEL = "guest-reminders"
private const val WINDOW = CATCH_UP
private const val LIMIT = 100
private val tehran = ZoneId.of("Asia/Tehran")
private val alertLock = Mutex()

internal data class GuestTrigger(val key: String, val at: Long, val payment: Boolean)

/** A timed task uses its own time. An untimed task or a due payment uses the chosen Tehran clock time. */
internal fun guestTriggers(tasks: List<Occurrence>, dues: List<DueSlot>, clock: LocalTime): List<GuestTrigger> {
    fun trigger(id: String, day: String, time: LocalTime, payment: Boolean) = runCatching {
        val at = LocalDate.parse(day).atTime(time).atZone(tehran).toInstant().toEpochMilli()
        GuestTrigger("$id/$at", at, payment)
    }.getOrNull()
    return (tasks.filterNot(Occurrence::done).mapNotNull { task ->
        val time = task.time?.let { runCatching { LocalTime.parse(it) }.getOrNull() } ?: clock
        trigger(task.id, task.day, time, false)
    } + dues.filter { it.paymentId == null && !it.cancelled }.mapNotNull { trigger(it.id, it.day, clock, true) })
        .sortedBy(GuestTrigger::at)
}

/** Notify only about a trigger that was already waiting, never about a record saved after its own time. */
internal data class GuestEvaluation(val fresh: Boolean, val current: List<GuestTrigger>, val armed: Set<String>, val next: Long?)

internal fun evaluateGuestAlerts(triggers: List<GuestTrigger>, armed: Set<String>, shown: Set<String>, now: Long): GuestEvaluation {
    val live = triggers.filter { it.at <= now && now - it.at < WINDOW }
    val fresh = live.filter { it.key in armed }
    val later = triggers.filter { it.at > now }
    return GuestEvaluation(fresh.isNotEmpty(), live.filter { it.key in armed || it.key in shown },
        later.take(LIMIT).mapTo(mutableSetOf(), GuestTrigger::key), later.firstOrNull()?.at)
}

internal suspend fun Context.setGuestAlerts(db: GuestDb, clock: LocalTime?) {
    alertLock.withLock {
        if (clock != null) check(mayAlert())
        control.edit {
            remove(ARMED).remove(SHOWN)
            if (clock == null) remove(GUEST_TIME) else putString(GUEST_TIME, clock.toString())
        }
    }
    reloadGuestAlerts(db)
}

private fun Context.guestWake() = PendingIntent.getBroadcast(this, ID,
    Intent(this, TaskAlerts::class.java).setAction(GUEST_WAKE), PendingIntent.FLAG_IMMUTABLE)

/** Reconcile after each guest change, alarm, reboot and app update. */
internal suspend fun Context.reloadGuestAlerts(db: GuestDb) = alertLock.withLock {
    val alarms = requireNotNull(getSystemService(AlarmManager::class.java))
    val notices = requireNotNull(getSystemService(NotificationManager::class.java))
    val clock = control.getString(GUEST_TIME, null)?.let(::dueAlertTime)
    if (clock == null || !mayAlert()) {
        // Keep the choice when the system permission is off, so granting it again resumes the reminders.
        alarms.cancel(guestWake())
        notices.cancel(ID)
        control.edit { remove(ARMED).remove(SHOWN) }
        return@withLock
    }
    val dao = db.guest()
    val now = System.currentTimeMillis()
    val shown = control.getStringSet(SHOWN, emptySet()).orEmpty()
    val result = evaluateGuestAlerts(guestTriggers(dao.occurrences(), dao.dues(), clock),
        control.getStringSet(ARMED, emptySet()).orEmpty(), shown, now)
    val visible = result.current.mapTo(mutableSetOf(), GuestTrigger::key)
    // Record the batch before asking Android to show it, so a repeated evaluation stays silent.
    control.edit { putStringSet(ARMED, result.armed); putStringSet(SHOWN, visible) }
    if (result.fresh) {
        val fa = getSharedPreferences("preferences", 0).getBoolean("fa", true)
        notices.createNotificationChannel(NotificationChannel(CHANNEL,
            if (fa) "یادآوری‌های این گوشی" else "Reminders on this phone", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(this, ID, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        notices.notify(ID, Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(if (fa) "همراه" else "Hamrah")
            .setContentText(guestAlertText(result.current.count { !it.payment }, result.current.count { it.payment }, fa))
            .setVisibility(Notification.VISIBILITY_SECRET).setAutoCancel(true).setContentIntent(open).build())
    } else if (shown.isNotEmpty() && visible.isEmpty()) notices.cancel(ID)
    if (result.next == null) alarms.cancel(guestWake())
    else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, result.next, guestWake())
}

/** Counts only. Titles and amounts stay inside the app. */
internal fun guestAlertText(tasks: Int, payments: Int, fa: Boolean): String {
    val number = NumberFormat.getIntegerInstance(if (fa) Locale.forLanguageTag("fa-IR") else Locale.ENGLISH)
    val parts = if (fa) listOfNotNull("${number.format(tasks)} کار".takeIf { tasks > 0 },
        "${number.format(payments)} سررسید".takeIf { payments > 0 })
    else listOfNotNull("${number.format(tasks)} ${if (tasks == 1) "task" else "tasks"}".takeIf { tasks > 0 },
        "${number.format(payments)} ${if (payments == 1) "payment" else "payments"}".takeIf { payments > 0 })
    return if (fa) parts.joinToString(" و ") + " برای بررسی دارید." else parts.joinToString(" and ") + " to review."
}

internal suspend fun Context.wakeGuestAlerts() {
    val db = Room.databaseBuilder(applicationContext, GuestDb::class.java, "guest.db").build()
    try { reloadGuestAlerts(db) } finally { db.close() }
}
