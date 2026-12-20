# Android connected task entry and reminders

Status · D1 connected client. Depends on the [planning commands](44-planning.md), [Android schedule](58-android-schedule.md) and [offline queue](60-android-queue.md). This increment stores reminder preferences. Android notification delivery remains separate.

## Creating and reviewing a schedule

- Open Tasks in a connected account. A title alone creates an unscheduled task. An ISO Gregorian date creates one occurrence by default. HH:mm requires a date and uses Asia/Tehran. Use 10 minutes before by default, -1 to disable, 0 at the start or 1 to 10080 minutes before. Date-only entries omit both clock and reminder fields.
- Choose daily, weekly, monthly or yearly recurrence with an interval of 1–365 and an inclusive end date. The recurrence calendar is Persian by default in Persian and Gregorian by default in English. A short month clamps to its last day unless the user chooses skip. The [form](../android/app/src/main/kotlin/hamrah/ui/account/CreatePlan.kt) requires explicit confirmation. Server expansion rejects more than 366 occurrences in one command.
- A timed open row displays its effective reminder. Save an override only for that occurrence. Other dates keep their existing overrides or inherit the template value.

## Write safety and compatibility

[Commands](../android/app/src/main/kotlin/hamrah/sync/PlanInput.kt) use the signed-in workspace and capabilities. Fresh task IDs and operation IDs use null base versions on creation. Reminder edits use the displayed occurrence ID and version. Keep new writes disabled while offline, during import or while the queue or another receipt needs attention. Persist the sealed task intent before dispatch and reconcile an uncertain reply through receipt retrieval and a pull. Do not silently repeat a creation. No server, schema or guest migration is required.

## Verification and rollback

[Tests](../android/app/src/test/kotlin/hamrah/PlanInputTest.kt) cover defaults, invalid intervals and times, date-only omission and per-occurrence precedence. The loopback check should create a two-slot series and change one reminder. Hardware delivery is outside this check. Drain pending receipts before reverting the client because earlier clients cannot interpret creation receipts.
