# D1 · Extend a recurring schedule on the web

Status · Connected web and PWA. Requires the existing [planning command](44-planning.md) and a replica with an open task linked by ruleId to a bounded recurrence. No API or storage migration. No shortening, changing frequency, editing future slots, offline queueing or bulk replacement.

## Review and dispatch

1. The [editor](../web/src/ui/CloudPlanning.tsx) requires the ExtendRecurrence capability and online access. Select the task and inspect its current inclusive end. Enter a strictly later Gregorian date through 2200-12-31. The original calendar, monthly policy and anchor are preserved.
2. Review the title and old and new horizon. Editing discards the review. A changed epoch, task version, recurrence version or end invalidates the selection. Send only after explicit confirmation. [The command](../web/src/sync/planning.ts) binds the recurrence ID and base version, a fresh operation ID and a payload containing only endsOn.
3. Only original slots after the old horizon through the new end are generated. Extending by less than one interval may create no new slots. Existing exceptions are preserved. The server rejects more than 366 new occurrences in a request.
4. On response loss use the shared planning marker and receipt lookup. Never replay the command automatically. A confirmed receipt must match the operation, rule, epoch and committed revision covered by the refreshed replica. Inspect current state after a conflict. Dropping a local marker does not undo a committed extension.

## Acceptance and rollback

Run `node --import tsx --test tests/extension.test.ts` from web. The [tests](../web/tests/extension.test.ts) cover stale dates, rule version binding and interrupted response recovery using a simulated transport. In a connected browser extend the weekly sample from 2026-12-24 to 2026-12-31. Check that the end advances, one new occurrence appears and existing slots retain their IDs. Roll back by hiding the editor. Keep existing markers and allow receipt inspection before further writes.
