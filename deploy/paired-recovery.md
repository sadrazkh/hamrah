# R3.4 · Offline recovery worksheets

Prepare synthetic observations only after the operator has an isolated [restored workspace](../docs/restore-generation.md) and the [R3.4 prerequisites](../docs/93-access-tasks.json). The CLI does not contact a device, inspect a backup or authorize a restore. Keep the two files outside the checkout and use fresh filenames for each trial.

~~~sh
python deploy/paired_recovery_cli.py template android > ../android-trial.json
python deploy/paired_recovery_cli.py template web > ../web-trial.json
python deploy/paired_recovery_cli.py check ../android-trial.json ../web-trial.json
~~~

Collect [Android](../docs/android-restore-review.md) and [installed web](../docs/web-restore-generation.md) independently. Use one quiescent synthetic account. Leave the old operation pending if there is no receipt. Do not replay, clear queues or copy observations between clients. Record the build, restore point and device conditions privately.

- Fill every null with an observation. Each UTF-8 file has a 16 KiB limit. Record nonnegative integer revisions before restore and after both clients finish pulling the same new epoch. Only final revisions must agree. Record whether a revoked account was denied access in a separate control (revokedAccess is denied or allowed) and whether an unconfirmed guest import moved the cursor (unconfirmedImportAdvanced is boolean).
- The nested trace uses the closed [R3.5 shape](../docs/sol/R3.5.md). Replace all identities with local aliases such as owner-1, space-1, op-1, entry-1, epoch-1 and cursor-1. Use suffixes 1 through 999, the same alias for the same object, distinct aliases for different objects, and compare cursor aliases only within a client. Never enter raw tokens, real IDs, logs or personal amounts. The guard checks syntax only.
- Use JSON booleans for snapshotComplete and reviewRequired, nonnegative integers for replays and integer IRR amounts. Record all matching ledger effects including duplicates, or an empty array if absent. The tested lost response is for a 2,500,000 IRR expense. Record initialResponse as lost or received, receipt as missing, accepted, rejected or conflict, edit state as pending, cleared or applied, and staleSession as rejected or accepted. Keep incomplete trials separate.
- Exit 0 means the supplied pair is consistent. Exit 1 lists fixed review findings. Exit 2 rejects incomplete, malformed or unredacted input. These checks cannot prove independent collection or hardware acceptance. Keep clients paused on disagreement and preserve outstanding operations for review.

Run the nine offline cases with `python -m unittest discover -s deploy -p 'test_paired_recovery*.py' -v`. Remove the CLI, its test and this note to roll back. No deployment, runtime, data or gate changes.
