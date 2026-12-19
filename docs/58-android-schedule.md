# A09 · Android cloud scheduling and trash

| Field | Value |
|---|---|
| Status | Online operations for the currently selected personal workspace |
| Owner | Android · [commands](../android/app/src/main/kotlin/hamrah/sync/CloudSchedule.kt), [review and trash UI](../android/app/src/main/kotlin/hamrah/ui/account/CloudSchedule.kt) |
| Dependencies | [Planning service](44-planning.md), [Android account](51-android-connected.md), [foreground updates](54-android-sync.md), [transport](20-openapi.json) |
| Acceptance | Occurrence scope in AC-059, retention in AC-130 and interrupted operation recovery in AC-147 |

## User outcome

The cloud task list supports moving one open occurrence, moving a parent task to trash and restoring an eligible task. An explicit confirmation warns that trash affects every occurrence of a recurring task. The guest timeline and cloud account remain separate. These operations need connectivity. Unscheduled tasks can be trashed. Completed occurrences must be reopened before moving.

## Contract and invariants

The client uses schema 1 and `POST /v1/sync/push`. Each request contains one command, a fresh operation ID, the active workspace and its epoch. On first refresh, the Android client replaces pre-projection-3 replicas with a snapshot to load calendar versions. Existing guest and financial operations retain their storage scopes.

| Action | Target, version and payload | Reconciliation |
|---|---|---|
| `MoveOccurrence` | Use the occurrence ID and version. Send `plannedDate` in Gregorian YYYY-MM-DD, optional `plannedTime` in HH:mm and the original `timeZone`. Clearing the time makes the occurrence date-only. | The slot advances by one version. Verify day, time and zone after pulling. |
| `TrashTask` | Use the parent task ID and version. Include the observed `calendarVersion`. Warn for the whole series. | Verify that neither the parent nor its occurrences remain in the active replica. |
| `RestoreTask` | Use the trash item ID and version with an empty payload. | Verify the restored parent at the next version. The server restores eligible reminders and leaves past reminders cancelled. |

The editor accepts Persian and ASCII digits. It rejects unchanged input, invalid civil dates, times with no unique instant, and dates outside 1900–2200. For example, moving the 09:00 occurrence on 2028-03-01 to 2028-03-02 with an empty time leaves the next recurring occurrence unchanged. A change to the displayed row during review invalidates that confirmation. A task linked to active calendar blocks cannot be trashed. A move incompatible with a linked deadline also fails.

Trash uses `GET /v1/sync/trash` with the current workspace and the server's `nextAfter` cursor. The client follows pages, rejects duplicate IDs and invalid continuations, displays expiry in Tehran time, and keeps the returned list in memory only. Restore requires the original owner, workspace, origin and epoch. The server enforces the 30-day window and owns deletion of expired content. There is no permanent delete button in this increment.

## Failure modes and acceptance

- Block a new task action while a guest review, unresolved ledger command or earlier task command is outstanding. Keep unsubmitted dialog fields in memory. Closing the dialog does not write.
- [Task recovery](../android/app/src/main/kotlin/hamrah/sync/CloudTasks.kt) persists the operation ID, target, type, requested values, base version and epoch before push. A lost reply leaves a pending marker. Refresh reads the original receipt, pulls changes and acknowledges the locally committed cursor. Never resend merely because the response was lost. Old completion markers remain readable.
- Check the matching receipt, accepted revision, epoch, observed target and expected version. A missing receipt needs review. A competing update or expired restore produces a conflict. An inconsistent receipt stays pending. Avoid logging titles, account information or payloads.
- [Schedule tests](../android/app/src/test/kotlin/hamrah/CloudScheduleTest.kt) cover a dropped move reply, stale selection, date-only moves, paged restore, scoped and expired trash rows, active blocks and calendar conflicts. Run `./gradlew :app:testDebugUnitTest --tests hamrah.CloudScheduleTest` from `android`. These use a simulated transport. [Server trash cases](../server/tests/Hamrah.Integration.Tests/TrashTests.cs) exercise the database rules. Check actual device dialogs, screen readers and process termination separately.

## Delivery and rollback

No migration or new server route is required. Roll out the compatible host before the client. To pause edits, hide the controls and retain the new receipt reader until pending markers have cleared. Preserve Room, the sealed account state and the Keystore alias. Avoid downgrading an installation with unresolved commands.
