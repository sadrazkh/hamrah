# Android cloud reminder delivery

Status · D1, opt-in. The [planning editor](74-android-planning.md) creates server reminders. [TaskAlerts](../android/app/src/main/kotlin/hamrah/protection/TaskAlerts.kt) delivers a generic notification from the last locally committed replica. This is separate from network synchronization and the web [visible reminders](75-web-reminders.md).

## Scope

- Enable alerts under privacy for the signed-in workspace. Android 13 and later require [notification permission](https://developer.android.com/develop/ui/views/notifications/notification-permission). No exact alarm permission, guest upload or server push is involved.
- Store only a scope digest and a last-delivery timestamp in private scheduling preferences. Store reminder rows in the existing sealed replica. Reconcile under the same mutex on each committed cloud state change and after boot or package replacement. On account change, sign-out or opt-out cancel the pending alarm and notification. A revoked system permission blocks delivery.
- Only consider scheduled reminders on open occurrences before session expiry. Skip triggers preceding opt-in. Use the server instant, coalesce simultaneous triggers, and skip overdue reminders older than 12 hours. Schedule just the next trigger via an [inexact alarm](https://developer.android.com/reference/android/app/AlarmManager). On wake re-read the replica before notifying. A clock change, force-stop, permission denial, stale replica or power management can delay or prevent delivery. A remote cancellation needs synchronization to take effect.
- A notification contains no task name, amount, account or identifier and opens the usual gated activity. The app lock still permits this generic signal if alerts were explicitly enabled. Background cloud synchronization remains separately gated. No durable exactly-once guarantee spans an OS crash.

## F1.2 Android payment due alerts

In the signed-in workspace privacy panel, enter a Tehran clock time and enable payment alerts separately from task alerts and background sync. The app applies that explicit time to committed open slots in that workspace. Guest due lists remain available for review. The slot itself has no server-side alert time. Before changing the time, stop alerts and then opt in again. Denial or revocation blocks delivery and leaves the existing payment review available.

[DueAlerts](../android/app/src/main/kotlin/hamrah/protection/DueAlerts.kt) uses a separate inexact alarm and notification channel, without requesting exact alarm or push permission. It rechecks the sealed replica under the same mutex on each write, alarm wake, boot and package replacement. It only uses the current opted-in workspace and a valid offline session. The last locally committed view may lag a remote settlement until sync. Day conversion uses the Tehran zone, even across a UTC day boundary. A trigger must follow opt-in and may be delivered less than 12 hours late. Multiple due slots form one generic signal. Private preferences store the scope digest, clock time, opt-in timestamp and short-lived opaque claim markers. A repeated evaluation does not display a slot and trigger again.

The notification is private and has no account, amount, title or slot identifier. Its opening intent contains no draft or command and enters the normal app unlock flow. The user can then navigate to payment review. Locally reconciled paid and cancelled slots are ineligible and can clear an active alert. Sign-out, account change and opt-out cancel the dedicated alarm and notification. No scheduling change creates or settles a payment. Android can delay or prevent delivery due to force-stop, denial or power management.

[DueAlertsTest](../android/app/src/test/kotlin/hamrah/DueAlertsTest.kt) exercises the time boundary, coalescing, replay, session loss and generic notification in a simulated device. Actual grant denial, lock-screen behavior and reboot belong to F1.4. To roll back, turn off payment alerts in the privacy panel. Existing task alarms, schedules and records are unaffected.

## Guest reminders on the phone

[GuestAlerts](../android/app/src/main/kotlin/hamrah/protection/GuestAlerts.kt) covers the local guest space without an account, a server or a network connection. The [setting](../android/app/src/main/kotlin/hamrah/ui/GuestAlertSettings.kt) sits above the guest task list, is off by default and is independent of both cloud settings.

- An open task with a time uses that Tehran time. An open task without a time and an open due payment use the clock time chosen in the setting. Completed tasks and paid or cancelled dues never alert.
- The app stores the opaque keys of triggers that are still ahead. A trigger alerts only if it was waiting before its own time, up to 12 hours late. A record saved after its time stays silent. A repeated evaluation does not alert again.
- One Room observer reconciles after every guest change, including restore. [Editing or deleting a task](android-offline-editing.md#edit-move-and-delete-a-task) therefore moves or cancels its alarm. The alarm, a reboot and an app update reconcile without opening the app. A revoked system permission stops delivery and keeps the choice.
- The notification contains only counts. Titles, amounts and identifiers stay in the app. The app lock does not block this generic signal. Completing the last listed item clears it.
- [GuestAlertsTest](../android/app/src/test/kotlin/hamrah/GuestAlertsTest.kt) covers the time rules, a late alarm, silence for late records, wording and the notification in a simulated device. Doze delay, reboot and vendor battery limits need a real phone. To roll back, turn the reminders off. No record or schema depends on them.

## Task reminder verification and rollback

[TaskAlertsTest](../android/app/src/test/kotlin/hamrah/TaskAlertsTest.kt) exercises deadlines, cancellation, completion, deduplication and expiry. On real hardware verify permission grant and denial, no details on lock screen, reboot, Doze delay and disabling alerts. Disable alerts before downgrading. No database migration or API change.
