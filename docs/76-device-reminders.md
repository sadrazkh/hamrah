# Android cloud reminder delivery

Status · D1, opt-in. The [planning editor](74-android-planning.md) creates server reminders. [TaskAlerts](../android/app/src/main/kotlin/hamrah/protection/TaskAlerts.kt) delivers a generic notification from the last locally committed replica. This is separate from network synchronization and the web [visible reminders](75-web-reminders.md).

## Scope

- Enable alerts under privacy for the signed-in workspace. Android 13 and later require [notification permission](https://developer.android.com/develop/ui/views/notifications/notification-permission). No exact alarm permission, guest upload or server push is involved.
- Store only a scope digest and a last-delivery timestamp in private scheduling preferences. Store reminder rows in the existing sealed replica. Reconcile under the same mutex on each committed cloud state change and after boot or package replacement. On account change, sign-out or opt-out cancel the pending alarm and notification. A revoked system permission blocks delivery.
- Only consider scheduled reminders on open occurrences before session expiry. Skip triggers preceding opt-in. Use the server instant, coalesce simultaneous triggers, and skip overdue reminders older than 30 minutes. Schedule just the next trigger via an [inexact alarm](https://developer.android.com/reference/android/app/AlarmManager). On wake re-read the replica before notifying. A clock change, force-stop, permission denial, stale replica or power management can delay or prevent delivery. A remote cancellation needs synchronization to take effect.
- A notification contains no task name, amount, account or identifier and opens the usual gated activity. The app lock still permits this generic signal if alerts were explicitly enabled. Background cloud synchronization remains separately gated. No durable exactly-once guarantee spans an OS crash.

## Verification and rollback

[TaskAlertsTest](../android/app/src/test/kotlin/hamrah/TaskAlertsTest.kt) exercises deadlines, cancellation, completion, deduplication and expiry. On real hardware verify permission grant and denial, no details on lock screen, reboot, Doze delay and disabling alerts. Disable alerts before downgrading. No database migration or API change.
