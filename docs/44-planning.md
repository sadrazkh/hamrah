# S05 · Connected planning

| Field | Value |
|---|---|
| Owner | Planning under [S03 replication](42-connected.md) |
| Dependencies | D-027, D-053, D-066, D-067, [domain](11-domain.md), [storage](30-physical-design.md), [OpenAPI](20-openapi.json) |
| Status | Server commands and schema-1 replication. Check capabilities before sending. |

## Civil time and reminders

The owner selected ten minutes before a timed task and one occurrence as the default move scope. Preserve the date on language changes. Network dates are ISO Gregorian civil dates, times are 24-hour HH:mm, zones are IANA names and instants include offsets. A date alone has no automatic reminder. A timed task requires both date and zone. Reject a nonexistent or ambiguous local clock reading for explicit correction. Store the civil schedule separately from the UTC reminder time. Scheduling a task never posts money.

| Operation | Behavior |
|---|---|
| `CreateTask` | Title only creates an unscheduled task. A date creates exactly one `once` occurrence. Timed tasks create a synced reminder intent unless explicitly disabled. No retroactive reminder backfill on upgrade. |
| `CreateRecurringTask` | Use a task ID and null base version. Include a first actual `dueDate`, frequency and inclusive `endsOn`. The first two result IDs are the task and rule. Find occurrences by kind in the change batch. |
| `ExtendRecurrence` | Use the rule ID and rule version. Advance the inclusive end. Only original slots after the old horizon are generated. Duplicate retries return the receipt. Stale versions conflict. |
| `PreviewFutureSeries` and `ApplyFutureSeries` | [D1.1](77-series.md#d11-server-review-and-commit) binds an explicit original-slot boundary, replacement schedule, rule version, workspace revision and previewed effects. Single-occurrence edits remain the default. |
| `SetOccurrenceState` | Use the occurrence ID and version. Completion cancels a pending reminder. Reopening respects the offset override. Completing a recurring instance leaves its template and siblings alone. |
| `MoveOccurrence` | Supply the full replacement civil schedule for this occurrence, including time and zone if timed. Keep its original slot key. Changing to date-only cancels the existing reminder. Completed items cannot move. |
| `SetReminder` | Use the open timed occurrence ID and version. Set `reminderMinutes` to -1 for off, 0 for start or 1–10080 for lead time. A per-instance override survives a move. |

The default calendar is Persian. Daily and weekly intervals advance by civil days. Monthly and yearly intervals derive the target month from the original anchor. Clamp to month end or explicitly skip. Never reuse the previous clamped day as the next anchor. In the Persian calendar, 31 Shahrivar 1403 maps to 2024-09-21, 30 Mehr to 2024-10-21 and 31 Farvardin 1404 to 2025-04-20. For Gregorian 31 January 2024, clamp to 29 February and resume 31 March. Cross-zone moves change only the targeted instance.

Implementation bounds are 1900–2200, interval 1–365 and at most 366 generated occurrences per command. Use explicit extensions for longer series. No silent truncation. An oversized or invalid expansion discards the entire staged change. Indefinite expansion and OS notification delivery are separate work. The server persists one versioned in-app reminder per timed occurrence. Clients must reconcile by ID and version and suppress superseded, cancelled or past reminders. No SMS, Telegram message or device alarm is sent here.

The first scheduling change creates calendar state. Until then its version is implicitly zero. Changes to schedule or completion increment it once. Reminder-only edits advance the occurrence version without changing the schedule version.

## P4.1 offline free-time suggestions

The [web planner](../web/src/planning/free-time.ts) and [Android planner](../android/app/src/main/kotlin/hamrah/planning/FreeTime.kt) generate candidate time blocks from explicit input. Pass one resolved civil day, represented by half-open minute intervals from 0 through 1440. The user's earliest and latest allowed times form the window. The caller supplies the explicit duration, including any required buffer, plus all active commitments and locked blocks in that day. Resolve the locale, zone and ambiguous clock inputs before calling. Split a cross-day commitment before supplying it.

The planners reserve both locked and other occupied blocks, including overlapping commitments. For each gap with sufficient room, return the earliest candidate of the requested duration, ordered chronologically. A candidate may touch a commitment boundary. The planners omit slots outside the allowed window. Invalid or unresolved intervals and durations produce a clarification result. A valid but full window produces an empty list. No inputs are changed and no calendar or task write occurs.

The [bilingual fixture](../tests/fixtures/free-time.json) runs through both implementations as part of the Android and web unit suites. It includes adjacent appointments, boundary locks, a full window and unresolved or invalid inputs. P4.2 connects these candidates to a saved preview and explicit approval against current calendar and block versions. Manual editing exchanges no new fields.

## P4.2 · Review one selected move

In the connected account, open **Calendar blocks**. Create a standalone block with a title, Gregorian date and Tehran start and end times. Select an unlocked block and edit the earliest start and latest end on its own civil day. The initial window is 08:00–18:00. Choose one suggested interval to save a preview. Review the title, zone, date, old and new times, scope and reminder impact before choosing **Confirm this move**. Dismissing a card hides just that selection in the current view. It can reappear when reopening the account. Neither preview nor dismissal moves anything.

- The [web panel](../web/src/ui/CloudBlocks.tsx) and [Android panel](../android/app/src/main/kotlin/hamrah/ui/account/CalendarPanel.kt) use the existing capability-gated commands below. Suggestions use explicit minute intervals on a single day with a stable zone offset. Keep the existing duration, reserve all active calendar blocks including locked and source blocks, and clip cross-day commitments. An empty gap list never authorizes a fallback. The web card covers minute-aligned same-day ranges. Do not silently convert a multi-block swap to a single selection.
- The [web adapter](../web/src/sync/moves.ts) and [Android adapter](../android/app/src/main/kotlin/hamrah/sync/CalendarMoves.kt) bind a card to one unconfirmed proposal, its only proposed move, the current calendar version and the expected active block version. Check conflicts and any linked occurrence deadline. Block time has no separate reminder. A linked task retains its due time and reminder, even if the block changes. The server repeats validation under the workspace head lock. A new conflicting block invalidates approval even if the user still sees the old review. Other proposal records remain intact. A newly advanced calendar makes their old previews stale.
- Android projection 11 refreshes older local replicas to include calendar records. Android refreshes before submission and compares the reviewed data. Web binds the selection to its original workspace, epoch, calendar and block versions. Pending transfers and queued changes prevent editing. Both use the server transaction and receipt per operation. If the response is lost, check the original receipt and pull the replica. Never automatically resubmit. An accepted move requires a confirmed proposal and advanced block and calendar versions. Compare the projected interval against the approved move unless a later block version has superseded it. The web marker contains IDs and counters only. A missing receipt leaves the operation unresolved. Inspect refreshed data before explicitly forgetting a marker.
- Verify with [server conflict and replay cases](../server/tests/Hamrah.Integration.Tests/SelectedBlockTests.cs), [web adapter tests](../web/tests/calendar-blocks.test.ts), [Android recovery tests](../android/app/src/test/kotlin/hamrah/CalendarMovesTest.kt) and [bilingual browser interruption cases](../web/e2e/calendar-blocks.spec.ts). No API or database migration. For rollback hide the proposal entry points, retain projection and receipt readers and reconcile outstanding operations. Already applied moves remain committed.

## Calendar blocks and approval

Migration `CalendarProposals` adds `calendar_block`, `proposal` and `proposed_move`. The planning module owns all three projections. All writes serialize under the S03 head lock. An active block has a title, an IANA zone, offset-bearing start and end instants and an optional link to one occurrence. The block reserves time to work on the task. Its end must respect the occurrence deadline. A date-only deadline includes the full local day in the named zone, defaulting to Tehran. The block is independent of the due-time reminder.

1. `CreateBlock` uses a new ID, a null base and both occurrence ID and version when linked. Adjacent half-open intervals are permitted. Reject overlaps, nonpositive intervals, completed targets and blocks ending after a deadline. Moving a deadline before an active block also fails.
2. `SetBlockLock` and `CancelBlock` require the current block version. Unlock explicitly before cancellation. A lock blocks automated moves. An active linked block remains on the calendar when a task completes and cannot move implicitly.
3. `ProposeMoves` creates a preview for 1–100 distinct active blocks with unchanged durations. Supply the calendar version and individual block versions. Check collisions against unchanged blocks and among proposed intervals. Swapping two eligible intervals is valid. Preview writes no schedule changes.
4. `ApplyProposal` addresses the proposal ID and version. Include the same calendar version and the complete reviewed set of block targets. Recheck locked, completed, stale, overlapping and out-of-deadline moves. Apply every move and advance the calendar once or apply none. A changed schedule requires a new proposal. A retry of the same transport operation returns the original receipt.

This flow validates user-selected proposals. No background action rearranges the calendar. [Calendar tests](../server/tests/Hamrah.Integration.Tests/CalendarTests.cs) cover AC-060, exact review, deadline checks, swaps and concurrent replay.

## Trash, restoration and erasure

`TrashTask` addresses the task and its current version. Include the observed `calendarVersion`, using "0" before the first calendar change. Reject stale deletions and require explicit cancellation of active linked calendar blocks. Preserve independently titled cancelled blocks and detach their occurrence references. No payment, unrelated occurrence or other workspace is affected.

- Planning migration `TaskTrash` adds owner-scoped recoverable bundles. In one transaction archive the task, rule, slots and reminders and remove the active rows. The JSONB bundle is readable by the service under the existing cloud controls. It is the only recoverable source in the active planning store.
- Sync migration `Tombstones` allows content-free deletion markers. Replace earlier upserts of the same workspace, kind and ID with such markers. Discard pinned images for this workspace. Preserve original operation receipts, positions, versions, unrelated effects and financial lines. A lost-response retry returns only its original receipt and cannot revive the task. Rebuild invalidated snapshots without losing offline work.
- `GET /v1/sync/trash?workspaceId=…` requires a valid owner session. Read up to 50 titles with deletion version, deletion time and expiry. Supply `nextAfter` as `after` until null. The list is a live read. Recheck the version before any mutation.
- `RestoreTask` uses the deleted task version with an empty payload. Restore the same IDs with versions greater than both the original and the deletion marker. Past reminders stay cancelled. The original slot and completion history survive.
- `PurgeTask` uses the same proof and empty payload to erase the bundle early. Both reads and restore exclude bundles at exactly 30 days. The host clears expired content on startup and hourly. While offline the physical sweep waits for the host to return. Retain a content-free retired ID, deletion time and version for replay protection. Encrypted backups age out on their independent retention schedule. This flow cannot erase a copy held on an offline device.

[Trash tests](../server/tests/Hamrah.Integration.Tests/TrashTests.cs) cover expiry, early purge, linked blocks, ticket invalidation, versioned restore and AC-130 using one synthetic mixed batch with matching task and entry UUIDs. The mixed batch exercises the common transaction directly. Public grouped assistant confirmation belongs to S06.

## Evidence and rollout

[PostgreSQL tests](../server/tests/Hamrah.Integration.Tests/PlanningTests.cs) cover AC-059, duplicates, date-only slots, invalid time changes, extension, completion, move scope, schedule identity and reminder versions. The assistant-dependent portions of AC-137 and AC-142 remain with S06. [Wire fixtures](../tools/conformance/test_planning.py) cover valid and invalid commands.

Run the existing release migration command. Planning migrations `CivilSchedules` and `OccurrencePreferences` add scoped rules, calendar, reminders and nullable overrides. Keep old task IDs and receipts. As with other additions to schema 1, stop before a batch containing unknown kinds and preserve local queues. Grant the web role read and write access to new Planning tables and update access on Sync payloads. For rollback, stop connected writes, preserve migrations and data and avoid older snapshot readers for workspaces with new records. Never downgrade the stream while deletion markers exist. Review the separate [ledger grant rules](43-finance.md).

Clients now support [web reminders](75-web-reminders.md) and [Android alerts](76-device-reminders.md). Project and goal writes are available on the server. Client project editing remains P2.2. Clients can [import open one-time tasks](49-client-transfer.md) and review a separate cloud list. [Android](51-android-connected.md) and [web](50-web-connected.md) send `SetOccurrenceState` against one scheduled occurrence at a time. Require its exact displayed version and the active workspace epoch, then pull the committed state before reporting success. On uncertainty consult the receipt. Do not retry the command automatically.

## P2.1 · Project membership and goal milestones

**Status** · Server implementation. The [command schemas](20-openapi.json) use the ordinary workspace epoch, head lock, receipt and change stream. Each write is atomic within Planning and Sync. Replaying a successful operation returns its original revision. A stale base or linked project version requires a fresh review. Project-only operations do not change the calendar version.

- CreateProject uses a null base, title and optional startsOn and dueOn civil dates. ArchiveProject requires the displayed project version and an empty payload. Archive retains both open and completed tasks, memberships, goals and progress. Existing tasks can still be completed and restored. Archived membership and progress are frozen.
- SetTaskProject targets the task ID and version. Supply projectId and projectVersion together or explicitly send `{"unlink":true}`. Each task has at most one project in the same workspace. Membership is part of the task projection, so trash removes it from the replica and restore brings it back. Project assignment increments the task version.
- CreateGoal takes a null base, title, source, target, unit, optional dueOn and optional project binding. Choose manual or finance at creation. Use positive whole units encoded as decimal strings up to signed 64-bit maximum. Fractional metrics in the design dictionary are outside this first implementation. Finance goals require IRR. Planning exposes only a scoped descriptor via IPlanning.FindGoal for an already authorized workspace. Finance owns future allocation and reversal rules under F4.1.
- LogGoalProgress targets a manual goal and its reviewed version. Submit a positive delta and a milestoneDay in YYYY-MM-DD format. A successful command appends one immutable goal_progress row and increments the goal version and manualTotal together. Order milestones by goalVersion. Progress may exceed the target but cannot overflow. No manual total is projected for a Finance goal.

Apply Planning migration `20261222102312_ProjectsAndGoals` before exposing these capabilities. Existing tasks begin unassigned. Grant the runtime role SELECT, INSERT and UPDATE on planning.project and planning.goal, SELECT and INSERT on planning.goal_progress and access to planning.task.project_id. Preserve the migration and read projections during rollback. Disable all five command registrations and dispatch together. No new external service is required.

[PostgreSQL acceptance](../server/tests/Hamrah.Integration.Tests/ProjectTests.cs) covers scoped membership, project archive, task deletion and restoration, stale versions, retry, Finance exclusion, lookup isolation and replica history. Client editing and savings computations remain separate tasks.
