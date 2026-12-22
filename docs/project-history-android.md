# P2.2 · Android project history and membership

The [account panel](../android/app/src/main/kotlin/hamrah/ui/account/CloudProjectList.kt) reads the connected replica. A signed-in user can create a project with optional Gregorian start and due dates, review the target before confirmation, attach or detach an existing cloud task, add a manual or financial goal and record a dated manual milestone. Persian and Arabic numerals are normalized. The date input format is YYYY-MM-DD. A new milestone defaults to the current Tehran date. Values use positive whole units. A financial goal always uses IRR and has no manual progress control.

Closing the panel hides it. Archived projects are hidden by default. Select Show archived projects to see retained tasks, deadlines and history again. Archival is permanent under the current [Planning contract](44-planning.md). It freezes membership and progress. Restoring a trashed task uses the existing task restore command and recovers its project ID through the task projection. No project unarchive command is available.

## Outbox and recovery

- [Command construction](../android/app/src/main/kotlin/hamrah/sync/ProjectWrites.kt) uses the displayed task ID and version, even when the visible row represents an occurrence. Project assignments carry the reviewed project version. Removing an assignment requires explicit unlink. A confirmation is bound to the displayed origin, owner, workspace, epoch and revision.
- Offline membership is for a previously synchronized task and project. The existing [sealed outbox](../android/app/src/main/kotlin/hamrah/sync/DeferredEdits.kt) stores the reviewed command under the parent task ID. This path does not modify guest data or initiate an import. Other project commands require connectivity.
- Refresh pulls changes before dispatch. A missing or changed task, a missing or changed destination or an archived source or destination holds the proposal as stale. It cannot be automatically rebased. Inspect the records, discard only the obsolete proposal and review a new link. A queued command keeps its operation ID across restart and transitions atomically to the existing pending intent before the first push.
- Lost replies use receipt lookup. An absent project receipt remains pending and blocks another write. A progress receipt must identify the goal and its unique milestone at the expected version with the reviewed delta and civil date. A later goal version may include subsequent progress. Never infer success from the aggregate alone. Epoch changes retain the existing recovery review.

## Verification and rollback

Run `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug` from Android. [Synthetic tests](../android/app/src/test/kotlin/hamrah/ProjectWritesTest.kt) cover command shapes, archived and stale links, queued assignment across restart and a missing progress receipt followed by successful reconciliation. The tests use a synthetic transport, in-memory Room and a storage double. Device acceptance, portable backup and savings allocations have separate gates.

No migration or API change. Hide the editor to withdraw new operations. Retain the reader, scoped outbox checks and receipt reconciliation until pending operations are resolved.

An offline Gradle run passed 185 unit tests including four project write cases and completed debug assembly and lint. The optional portable file and live server cases were skipped. The specification checker and 71 conformance tests passed.
