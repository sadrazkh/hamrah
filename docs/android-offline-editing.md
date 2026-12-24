# Android · Offline editing for guests

**Status** · Implemented for the local guest space. No account, network, server command or Room migration is involved. Web follows the same rules in its own report. The [guest walkthrough](40-local.md), [portable backup](57-portable-backup.md), [guest reminders](76-device-reminders.md) and [payment schedules](80-android-dues.md) stay authoritative for everything not named here.

## Dates people type

[parseDay](../android/app/src/main/kotlin/hamrah/planning/Plan.kt) is the one reader for typed days. [DateField](../android/app/src/main/kotlin/hamrah/ui/DateField.kt) uses it in every form, for guests and for a cloud account.

- Year first, then month and day with one or two digits, separated twice by the same `/`, `-` or `.`. Digits can be Persian, Arabic or Latin.
- A year from 1278 to 1580 is Persian. A year from 1900 to 2200 is Gregorian. No switch is needed and no other form is guessed. The [Persian calendar](../android/app/src/main/kotlin/hamrah/storage/PersianMonths.kt) decides leap years, not the phone.
- Storage, commands, backups and digests keep the Gregorian ISO day.
- The field shows the Persian day in Persian digits when the interface is Persian and the ISO day in English. It does not rewrite text during typing. Unfinished text stays in the field and in a saved draft, is marked as an error and cannot be confirmed.

```text
typed        stored       shown in Persian   shown in English
۱۴۰۵/۱۰/۰۵   2026-12-26   ۱۴۰۵/۱۰/۰۵         2026-12-26
1405-10-5    2026-12-26   ۱۴۰۵/۱۰/۰۵         2026-12-26
2026-12-26   2026-12-26   ۱۴۰۵/۱۰/۰۵         2026-12-26
1405/10/     1405/10/     1405/10/           1405/10/      (error, cannot be saved)
```

[TypedDayTest](../android/app/src/test/kotlin/hamrah/TypedDayTest.kt) covers both calendars, missing leap days, every digit form and the round trip for 1900–2200.

## Edit, move and delete a task

Every guest task row has Edit and Delete. [TaskEditor](../android/app/src/main/kotlin/hamrah/ui/TaskEditor.kt) edits the title (240 characters), the day and an optional Tehran time, with shortcuts for today, tomorrow and a week from today. A guest task has exactly one occurrence, so there is no question about "this occurrence" or "later ones". Recurring tasks exist only in a cloud account and keep their [own dialogs](77-series.md).

- [GuestStore](../android/app/src/main/kotlin/hamrah/storage/GuestStore.kt) changes the task and its occurrence in one Room transaction. The shown row must still be current, so a form opened before another change cannot overwrite it. Identifiers and the done state stay.
- The guest reminder has no separate setting per task. It follows the day and time, and an untimed task uses the clock time chosen above the list. The form says when the reminder comes, that the time has passed, or that reminders are off. The existing Room observer replaces or cancels the alarm after each change.
- Delete always asks first and names the task. It removes the task, its occurrence and its membership in local projects. There is no undo. A copy that was already transferred to a cloud account is not touched.
- Unsaved text is discarded only by the button that says so. A tap outside an edited form does nothing, Back asks first, and a restart of the activity restores the form. A failed save keeps the form open with the reason.
- Editing a task that is part of a transfer under review ends that review with the existing "data changed" message. After a completed transfer the server reports the changed task as a conflict and the review skips it.

[TaskEditTest](../android/app/src/test/kotlin/hamrah/TaskEditTest.kt) covers stale forms, project membership, the backup, the alarm and the transfer review. [EditingScreenTest](../android/app/src/test/kotlin/hamrah/EditingScreenTest.kt) uses the real activity in Persian.
