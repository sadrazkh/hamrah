# Android connected task entry and reminders

Status · D1 connected client. Depends on the [planning commands](44-planning.md), [Android schedule](58-android-schedule.md) and [offline queue](60-android-queue.md). This increment stores reminder preferences. See [opt-in device alerts](76-device-reminders.md) for delivery.

## Creating and reviewing a schedule

- Open Tasks in a connected account. A title alone creates an unscheduled task. A date [typed in either calendar](android-offline-editing.md#dates-people-type) creates one occurrence by default. Commands keep the ISO form. HH:mm requires a date and uses Asia/Tehran. Use 10 minutes before by default, -1 to disable, 0 at the start or 1 to 10080 minutes before. Date-only entries omit both clock and reminder fields.
- Choose daily, weekly, monthly or yearly recurrence with an interval of 1–365 and an inclusive end date. The recurrence calendar is Persian by default in Persian and Gregorian by default in English. A short month clamps to its last day unless the user chooses skip. The [form](../android/app/src/main/kotlin/hamrah/ui/account/CreatePlan.kt) requires explicit confirmation. Server expansion rejects more than 366 occurrences in one command.
- A timed open row displays its effective reminder. Save an override only for that occurrence. Other dates keep their existing overrides or inherit the template value.

## Extend a bounded recurrence

The [extension dialog](../android/app/src/main/kotlin/hamrah/ui/account/ExtendSeries.kt) appears once per series at its first displayed occurrence. Enter a strictly later date through 2200. Review the title and both inclusive end dates, then confirm. Extending the horizon can add zero slots when the new end falls before the next recurrence. Existing slots keep their dates and individual overrides. The server enforces the 366-slot expansion limit and the original calendar anchor.

Projection 5 includes recurrence rows. On upgrade fetch a fresh replica and retain pending commands separately. Join a task through its rule ID. Send only the new end in the payload with the exact rule ID and version as the target. An old dialog, unsupported command or unavailable rule never authorizes another write. After a lost reply look up the operation receipt and verify the resulting rule version and end date against the pulled replica. Review a concurrent extension afresh instead of resending. [CloudScheduleTest](../android/app/src/test/kotlin/hamrah/CloudScheduleTest.kt) covers invalid dates, distinct rule and occurrence versions, stale review and recovery after restart with one push.

## Write safety and compatibility

[Commands](../android/app/src/main/kotlin/hamrah/sync/PlanInput.kt) use the signed-in workspace and capabilities. Fresh task IDs and operation IDs use null base versions on creation. Reminder edits use the displayed occurrence ID and version. Keep new writes disabled while offline, during import or while the queue or another receipt needs attention. Persist the sealed task intent before dispatch and reconcile an uncertain reply through receipt retrieval and a pull. Do not silently repeat a creation. No server, schema or guest migration is required.

## Verification and rollback

[Tests](../android/app/src/test/kotlin/hamrah/PlanInputTest.kt) cover defaults, invalid intervals and times, date-only omission and per-occurrence precedence. The loopback check should create a two-slot series and change one reminder. Hardware delivery is outside this check. Drain pending receipts before reverting the client because earlier clients cannot interpret creation receipts.

## D2 · Connected text assistant

The [account panel](../android/app/src/main/kotlin/hamrah/ui/account/CloudAssistant.kt) submits a separate, optional text input to the Hamrah server, capped at 4,000 UTF-16 code units. The [connected assistant contract](46-assistant.md) handles parsing in Persian or English with a Tehran civil date. External processing is off. Raw capture text is omitted from the receipt marker. Derived proposals can contain private text and live in the sealed replica. There is no automatic forwarding of guest messages.

1. Capture creates suggestions. Show title and schedule for a task, amount in whole IRR, local capture time, wallet and category when available for an expense. Resolve missing fields without spending money. A unit selector converts toman or rial input to an exact positive IRR choice. The existing financial form can create a missing account or category.
2. Revise individual fields or explicitly dismiss a proposal. Review and approve one ready proposal while leaving a sibling unresolved. A second option on the final card selects both ready proposals from one capture. A dialog displays the complete selected set before approval.
3. [Command construction](../android/app/src/main/kotlin/hamrah/sync/CloudDrafts.kt) checks account, origin, epoch, revision and item content. Bind the current calendar when present, or the exact source ledger, category and backing ledger for expenses. Do not select unrelated entities. A stale selection needs fresh review.
4. Capture, revision and dismissal use sealed task receipt recovery. Confirmation uses the financial receipt path for atomic groups, including task-only approvals. A balance warning opens financial review and requires a separate approval. Check consumed item versions after sync. Losing a response triggers receipt inspection and a pull. Never resubmit the same charge on a timer.
5. Local projection 4 adds capture and draft item records and refreshes the previous image from a new snapshot on connection. Existing receipts and proposals outside the image remain in place. No cloud schema or Room migration is required. Resolve pending operations before downgrade.

[CloudDraftTest](../android/app/src/test/kotlin/hamrah/CloudDraftTest.kt) checks selected IDs, exact target versions, wrong capture, stale items and partial consumption. For live verification use a synthetic account, create a mixed task and unresolved expense, approve the task alone and verify the expense remains unposted. Speech, free-form command execution outside the supported grammar and bulk changes to existing records remain separate work.
