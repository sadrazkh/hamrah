# D1 · Extend a recurring schedule on the web

Extension UI · Connected web and PWA. Requires the existing [planning command](44-planning.md) and a replica with an open task linked by ruleId to a bounded recurrence. No API or storage migration. No shortening, changing frequency, editing future slots, offline queueing or bulk replacement.

## Review and dispatch

1. The [editor](../web/src/ui/CloudPlanning.tsx) requires the ExtendRecurrence capability and online access. Select the task and inspect its current inclusive end. Enter a strictly later Gregorian date through 2200-12-31. The original calendar, monthly policy and anchor are preserved.
2. Review the title and old and new horizon. Editing discards the review. A changed epoch, task version, recurrence version or end invalidates the selection. Send only after explicit confirmation. [The command](../web/src/sync/planning.ts) binds the recurrence ID and base version, a fresh operation ID and a payload containing only endsOn.
3. Only original slots after the old horizon through the new end are generated. Extending by less than one interval may create no new slots. Existing exceptions are preserved. The server rejects more than 366 new occurrences in a request.
4. On response loss use the shared planning marker and receipt lookup. Never replay the command automatically. A confirmed receipt must match the operation, rule, epoch and committed revision covered by the refreshed replica. Inspect current state after a conflict. Dropping a local marker does not undo a committed extension.

## Acceptance and rollback

Run `node --import tsx --test tests/extension.test.ts` from web. The [tests](../web/tests/extension.test.ts) cover stale dates, rule version binding and interrupted response recovery using a simulated transport. In a connected browser extend the weekly sample from 2026-12-24 to 2026-12-31. Check that the end advances, one new occurrence appears and existing slots retain their IDs. Roll back by hiding the editor. Keep existing markers and allow receipt inspection before further writes.

## D1.1 server review and commit

The connected server advertises two additional [commands](20-openapi.json). Client presentation and alarm reconciliation belong to D1.2. Keep the existing single-occurrence default. Show future scope only on explicit selection and with both capabilities present.

1. Send `PreviewFutureSeries` to sync push. Use the rule ID as entityId and its current version as baseVersion. Supply a new operation ID and copy it to payload.previewId. Select an existing original slot key in fromOriginalDay, even if the occurrence was moved or completed. The boundary is inclusive in slot order and independent of the current clock.
2. Expect status `preview`, code `series.review`, epoch, seriesReview and previewChanges. Require the exact workspace epoch and observedRevision in the locally confirmed replica. Match the changes by kind and ID against the replica to show old and new dates, removed slots, times and reminder effects. Never ingest these changes into the replica, advance the cursor or schedule alerts. No schedule or batch is written. The receipt retains IDs, counters and digests only. Replaying a preview returns metadata without previewChanges. Request a fresh preview ID if the review content was lost.
3. After explicit confirmation, send `ApplyFutureSeries` with a fresh operation ID and the identical payload, entityId and baseVersion. The workflow verifies the preview receipt and actor under the workspace head lock. Planning reuses the reserved IDs in order, recalculates the entire proposed batch and compares the serialized change digest. Even a reminder-only edit, unrelated intervening workspace commit or time zone data change that alters an instant invalidates review. On `series.review_changed` or conflict, refresh and review again.
4. An accepted operation increments the rule, task and calendar once and emits a single complete batch. Reconcile from pull and cancel removed alarms. Recover a lost confirmation using the original receipt or exact operation retry. Changes to the command require new IDs. Removing slots emits versioned tombstones and uses the existing sync redaction and snapshot invalidation rules without erasing the parent task.

Example payload for a Persian monthly series anchored on 1403-06-31, editing from 1403-07-30 onward.

```json
{
  "previewId": "dd017eb2-dce8-4030-8423-68e9e9ae0391",
  "fromOriginalDay": "2024-10-21",
  "frequency": "monthly",
  "interval": 1,
  "monthPolicy": "clamp",
  "dueTime": "10:00",
  "timeZone": "Asia/Tehran",
  "reminderMinutes": 10
}
```

This is a full replacement of the future schedule. Frequency is daily, weekly, monthly or yearly. Interval defaults to 1 and accepts 1 through 365. The calendar, anchor date, anchor day and inclusive horizon are immutable here. Recalculate from the original anchor and filter by the boundary. With skip instead of clamp, ordinary short-month slots disappear and the next 31st resumes on 2025-04-20. Later extensions use the new template. Reject more than 366 existing tail slots or more than 366 generated slots. Reject nonexistent or ambiguous local times, active linked slot removals and deadlines preceding linked block ends. A canceled block is detached when its slot leaves the schedule.

Earlier, completed and moved slots keep their IDs and reminders. A matching open slot retains its ID and explicit reminder override, including off. A custom reminder also protects a slot leaving the grid. Omit dueTime and reminderMinutes for date-only edits, which cancel pending alerts. Timed edits require an IANA zone. Lead time defaults to ten minutes, with -1 for off and 0 through 10080 for minutes before start.

### Migration and rollback

Apply Planning migration `20261222080659_FutureSeries` before advertising the commands. It records individual moves using nullable occurrence.is_moved. Existing recurring rows are compared with the template and original slot key, including time and zone. Legacy trash archives use the same inference on restore. A historical move back to an identical schedule is indistinguishable from an untouched row in legacy data. New moves are tracked explicitly. Keep this migration, all versions and exception rows when withdrawing the commands. Disable both dispatch paths and capability names together. Do not downgrade readers that understand tombstones.

[PostgreSQL integration cases](../server/tests/Hamrah.Integration.Tests/FutureSeriesTests.cs) exercise the [Jalali vectors](../tests/fixtures/series_scope.json), expansion, preview and commit identity, duplicate confirmation, stale state, changed input, date-only edits, linked blocks and invalid local clocks. Use the locked restore and disposable PostgreSQL procedure in [repository guidance](../AGENTS.md) with the filter `FullyQualifiedName~FutureSeries`.
