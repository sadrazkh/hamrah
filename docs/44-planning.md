# S05 · Connected planning

| Field | Value |
|---|---|
| Owner | Planning under [S03 replication](42-connected.md) |
| Dependencies | D-027, D-053, [domain](11-domain.md), [storage](30-physical-design.md), [OpenAPI](20-openapi.json) |
| Status | Server commands and schema-1 replication. Check capabilities before sending. |

## Civil time and reminders

The owner selected ten minutes before a timed task and one occurrence as the default move scope. Preserve the date on language changes. Network dates are ISO Gregorian civil dates, times are 24-hour HH:mm, zones are IANA names and instants include offsets. A date alone has no automatic reminder. A timed task requires both date and zone. Reject a nonexistent or ambiguous local clock reading for explicit correction. Store the civil schedule separately from the UTC reminder time. Scheduling a task never posts money.

| Operation | Behavior |
|---|---|
| `CreateTask` | Title only creates an unscheduled task. A date creates exactly one `once` occurrence. Timed tasks create a synced reminder intent unless explicitly disabled. No retroactive reminder backfill on upgrade. |
| `CreateRecurringTask` | Use a task ID and null base version. Include a first actual `dueDate`, frequency and inclusive `endsOn`. The first two result IDs are the task and rule. Find occurrences by kind in the change batch. |
| `ExtendRecurrence` | Use the rule ID and rule version. Advance the inclusive end. Only original slots after the old horizon are generated. Duplicate retries return the receipt. Stale versions conflict. |
| `SetOccurrenceState` | Use the occurrence ID and version. Completion cancels a pending reminder. Reopening respects the offset override. Completing a recurring instance leaves its template and siblings alone. |
| `MoveOccurrence` | Supply the full replacement civil schedule for this occurrence, including time and zone if timed. Keep its original slot key. Changing to date-only cancels the existing reminder. Completed items cannot move. |
| `SetReminder` | Use the open timed occurrence ID and version. Set `reminderMinutes` to -1 for off, 0 for start or 1–10080 for lead time. A per-instance override survives a move. |

The default calendar is Persian. Daily and weekly intervals advance by civil days. Monthly and yearly intervals derive the target month from the original anchor. Clamp to month end or explicitly skip. Never reuse the previous clamped day as the next anchor. In the Persian calendar, 31 Shahrivar 1403 maps to 2024-09-21, 30 Mehr to 2024-10-21 and 31 Farvardin 1404 to 2025-04-20. For Gregorian 31 January 2024, clamp to 29 February and resume 31 March. Cross-zone moves change only the targeted instance.

Implementation bounds are 1900–2200, interval 1–365 and at most 366 generated occurrences per command. Use explicit extensions for longer series. No silent truncation. An oversized or invalid expansion discards the entire staged change. Indefinite expansion, multi-instance edits and OS notification delivery are separate work. The server persists one versioned in-app reminder per timed occurrence. Clients must reconcile by ID and version and suppress superseded, cancelled or past reminders. No SMS, Telegram message or device alarm is sent here.

The first scheduling change creates calendar state. Until then its version is implicitly zero. Changes to schedule or completion increment it once. Reminder-only edits advance the occurrence version without changing the schedule version.

## Evidence and rollout

[PostgreSQL tests](../server/tests/Hamrah.Integration.Tests/PlanningTests.cs) cover AC-059, duplicates, date-only slots, invalid time changes, extension, completion, move scope, schedule identity and reminder versions. The assistant-dependent portions of AC-137 and AC-142 remain with S06. [Wire fixtures](../tools/conformance/test_planning.py) cover valid and invalid commands.

Run the existing release migration command. Planning migrations `CivilSchedules` and `OccurrencePreferences` add scoped rules, calendar, reminders and nullable overrides. Keep old task IDs and receipts. As with other additions to schema 1, stop before a batch containing unknown kinds and preserve local queues. For rollback, stop connected writes, preserve migrations and data and avoid older snapshot readers for workspaces with new records.
