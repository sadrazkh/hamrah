# P3.2 Android guest habits and focus

Open **All records** and then **Habits and focus**. Daily habits use the Tehran civil date even when the device zone changes. One check-in per habit and date is stored. Hiding a habit retains its history. Missed dates are calculated from the creation day and existing check-ins. There is no automatic check-in.

Starting, pausing, resuming and stopping focus update one workspace checkpoint in Room. Reopening the guest view reloads the stored pause or running state. The saved elapsed time cannot go below zero when the clock moves backwards. A running timer is calculated from its last wall-clock checkpoint. Time spent transferring an export is excluded because the archive stores a paused checkpoint.

Room schema 4 adds the workspace-scoped routines table. The guest archive includes routines in its authenticated snapshot. Previous archive formats remain readable. The updated reader rejects restoring over an existing guest routine state. Restore or reuse records on a compatible version. Local routines do not use the cloud commands introduced by P3.1.

Run the Android unit, build and lint suites. [RoutinesTest](../android/app/src/test/kotlin/hamrah/RoutinesTest.kt) covers duplicate dates, timezone boundary, clock rollback and a checkpoint reopened from disk. To roll back, hide the panel while retaining schema and archive compatibility.
