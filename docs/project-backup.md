# P2.6 · Portable project backup

**Scope** · D-049, after P2.2. The [guest archive](57-portable-backup.md) is a snapshot of one guest workspace. It does not import projects from a signed-in account. Never derive membership from an occurrence, an outbox command or a cached cloud task. Connected recovery uses the [replica](08-sync.md). This slice adds storage, portable recovery and read-only review. Local project creation and editing are separate from the existing cloud editor.

## Contract

The smallest compatible writer uses `HMRB5` only when there are projects and no income. A file with income uses [version 6](57-portable-backup.md), where projects are optional. Require a nonempty `projects` array with this header. Reject that field under every earlier header. Preserve all earlier readers, the 8 MiB limit, authenticated header, key derivation and explicit confirmation. Payment schedules, routines and writing remain optional. All project objects have closed fields. The [exchange vector](../web/live/backup.ts) and [reader rules](../web/src/storage/guest-projects.ts) are executable examples.

| Object | Required keys and invariants |
|---|---|
| Project | `id`, `title`, boolean `archived`, nullable `start` and `deadline`, `taskIds`, `goals`. The start, when present, cannot follow a supplied deadline. |
| Goal | `id`, `title`, `unit`, `target`, literal `source` of `manual`, nullable `due`, `history`. Reject ledger sources. Never treat a cached Finance total as local progress. |
| Milestone | `id`, one-based integer `sequence` equal to array position plus one, positive `amount`, non-null `day`. Carry immutable increments in entry order even for backdated days. |

Project ownership comes from the archive workspace. Nest each goal inside its project and each milestone inside its goal. No detached foreign keys are accepted. Each member references a guest task ID in the same file and can occur only once across all projects, including archived ones. Claim every project, goal and milestone ID in the existing shared lowercase UUIDv4/v7 namespace. Reject duplicate IDs, missing tasks, unsupported sources and extra fields such as receipt IDs or session keys before preview.

Use Gregorian civil dates from 1900-01-01 to 2200-12-31 without timezone conversion. Nonblank titles are limited to 120 UTF-16 units and units to 24. Targets and increments are canonical positive signed 64-bit decimal strings. Sum increments with checked arithmetic. Totals can exceed targets. Limit the file to 200 projects and 10,000 goals plus milestones, with at most 100 goals and 1,000 milestones in one project. Bound each Android row separately from the whole archive.

## Storage and recovery

- Web stores `projects` under the existing IndexedDB guest record. Absent means no projects. Both [manual](../web/src/ui/BackupPanel.tsx) and [scheduled](../web/src/storage/schedule.ts) snapshots include it. [Restore](../web/src/storage/local.ts) validates a detached copy, checks the destination again and writes all stores in one transaction.
- Android Room auto-migrates guest schema 5 to [6](../android/app/schemas/hamrah.storage.GuestDb/6.json), adding an empty installation-only `guest_project` table. Each row has a project ID primary key, owning guest workspace, zero-based position and [validated project JSON](../android/app/src/main/kotlin/hamrah/backup/GuestProjects.kt). The workspace owns many project rows, each referencing zero or more distinct local tasks. [RestorePlan](../android/app/src/main/kotlin/hamrah/backup/GuestBackup.kt) writes the workspace, tasks, history and ledger in one transaction. Export verifies workspace, position, row identity and all references again. No server schema or transfer contract changes.
- Preview project counts and cancel without writing. Confirm only into an empty guest. Open **Backup and restore** and expand **Guest projects including archived** to review restored titles, archived flags, task counts, goals and totals. Persian labels ship alongside the English controls. This does not reactivate archived projects, schedule reminders or opt into sync.

## Acceptance and rollback

[Web unit tests](../web/tests/backup.test.ts) and [Android tests](../android/app/src/test/kotlin/hamrah/GuestBackupTest.kt) cover isolation, invalid membership, date and source checks, collisions, overflow, interrupted writes and reopening. The [browser case](../web/e2e/backup.spec.ts) cancels preview, restores offline and checks archived progress after reload. The [Linux runner](../deploy/verify-connected.sh) writes a synthetic web archive, restores in Android, corrects the unrelated expense, exports and validates all project fields in web again. Keep device picker and real backup-provider checks separate.

Local verification on Windows passed the specification check, 71 conformance tests, 217 web unit tests, the production build and 48 Chrome scenarios on isolated loopback ports. Android passed 200 tests including the exchange and upgrade chain. The live server case was skipped locally. Both debug APKs built. Lint reported two warnings and no errors. Node Web Crypto, Robolectric and IndexedDB emulation completed the two-way exchange with a version 5 archive. Check the separate Linux connected CI job before staging.

Rollback disables new project-bearing exports while retaining all five readers, the migrated database and the guest project field. Never silently omit a project from a downgraded export or roll back the Room version.
