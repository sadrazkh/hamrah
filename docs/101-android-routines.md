# P3.2 Android guest habits and focus

Open **All records** and then **Habits and focus**. Daily habits use the Tehran civil date even when the device zone changes. One check-in per habit and date is stored. Hiding a habit retains its history. Missed dates are calculated from the creation day and existing check-ins. There is no automatic check-in.

Starting, pausing, resuming and stopping focus update one workspace checkpoint in Room. Reopening the guest view reloads the stored pause or running state. The saved elapsed time cannot go below zero when the clock moves backwards. A running timer is calculated from its last wall-clock checkpoint. Time spent transferring an export is excluded because the archive stores a paused checkpoint.

Room schema 4 adds the workspace-scoped routines table. The guest archive includes routines in its authenticated snapshot. Previous archive formats remain readable. The updated reader rejects restoring over an existing guest routine state. Restore or reuse records on a compatible version. Guest routines remain on the device unless explicitly exported or restored.

## Connected workspace

Open the cloud account and then **Cloud habits and focus** in Agenda. The connected view reads daily Tehran habits, daily check-ins and focus sessions from the authenticated replica. It calculates missed dates within the server-backed habit range. The existing guest hide option remains local. The connected client creates habits for 366 civil dates, including their first and last dates. The UI shows the last accepted focus checkpoint and projects running time without subtracting time if the clock moves backwards.

Connected writes use the existing capability check, workspace and revision guard, durable command intent and operation receipt. An uncertain reply retains the same operation marker and refresh reconciles from the receipt and replica. Refresh does not replay a create, check-in or transition. If another device changed the focus checkpoint, reload it before taking a new action. During disconnected use the saved cloud replica remains read-only. Pending transfer, queued changes and unresolved receipts block new routine writes. Guest routines and cloud routines stay separate. Signing in does not migrate guest habits or timers.

The Android replica refreshes its snapshot after upgrading the local projection version, because previous clients did not store these record kinds. No guest database or archive changes are required for connected routines.

Run the Android unit, build and lint suites. [RoutinesTest](../android/app/src/test/kotlin/hamrah/RoutinesTest.kt) covers duplicate dates, timezone boundary, clock rollback and a checkpoint reopened from disk. [CloudRoutinesTest](../android/app/src/test/kotlin/hamrah/CloudRoutinesTest.kt) checks replica selection and exact operation effects. To roll back, hide the panels while retaining schema, cloud command history and archive compatibility.
