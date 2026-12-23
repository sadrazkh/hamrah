# R2.1 · Isolated backup chain rehearsal

Status — operator tooling for O01, D-055 and D-057. This exercises the [physical recovery design](../docs/30-physical-design.md). No service configuration, production key, pruning job, scheduled backup, restore promotion or readiness endpoint changes. R2.2 remains the operator restore gate.

## Reproduce

Use a non-root disposable host, a private scratch directory on an encrypted volume, PostgreSQL 18 tools including pg_waldump, Python 3.12+ and cryptography (tested with 46.0.7). Run from the repository root with no real connection settings. Point the argument only at trusted PostgreSQL binaries.

~~~sh
python -m unittest discover -s deploy -p test_backup_policy.py
python deploy/backup_rehearsal.py --pg-bin /usr/lib/postgresql/18/bin
~~~

On Windows use the installed PostgreSQL 18 bin directory. The [drill](backup_rehearsal.py) starts its own SCRAM-protected cluster on loopback with a random password and free port. It discards inherited PostgreSQL connection settings, uses one synthetic table and stops its own cluster. Temporary cleartext staging, secret, sealed archive and verification copy occupy separate directories or files in one ephemeral scratch tree. This tests logical separation only. Actual storage isolation requires an independent encrypted backup destination and separate key custody.

1. Capture a plain base with pg_basebackup and no bundled WAL. Archive each completed segment via archive_command. Seal base and WAL separately using AES-GCM with fresh nonces and authenticated object names. A conflicting duplicate fails. This small, in-memory fixture is unsuitable for production backups.
2. Commit two synthetic writes after the base. Force two WAL switches and wait for both sealed segments. Decrypt into an empty verification tree and validate manifest and required WAL with pg_verifybackup. Parse the two later segments with pg_waldump.
3. Require failure when either object lacks its key. Move one segment out of the **verification copy** and require the previously successful WAL read to fail. The pg_waldump missing-file diagnostic is intentional. Only the final PASS and exit zero indicate success. Temporary data is discarded after the rehearsal.

## Two-target local replay for R2.2

~~~sh
python deploy/backup_rehearsal.py --pg-bin /usr/lib/postgresql/18/bin --restore
~~~

This opt-in drill places a named restore point after each of the first two commits, then inserts a third marker before switching the second segment. After shutdown it boots independent copies from the decrypted base and WAL on the same loopback port, one at a time. Each must pause in recovery with read-only transactions. Target zero must expose exactly ID 0 and target one exactly IDs 0 and 1. Neither may contain ID 2. Both clusters stop without promotion before the gap test.

Windows PostgreSQL 18.4 passed both assertions and the negative checks in a disposable local run. Windows sandbox restrictions on child processes interrupted an earlier WAL fetch with 0xC0000142. Run on an isolated host that permits PostgreSQL to launch the copy helper. Never count an interrupted or partial run. This fixture omits application accounts, independent revocation records, restored replicas, traffic and operational timings. Keep R2.2 open until the staging drill proves those properties.

## Operator readiness checklist

The [policy](backup_policy.py) consumes single-timeline segment ordinals and UTC seconds. Use independently confirmed source high water and archive completion evidence. Only admit successfully decrypted, integrity-checked objects and verified key IDs. Reject unknown evidence and timeline changes pending independent history validation. Never infer the expected last segment from the archive itself.

- Each day capture and verify a base in storage isolated from primary credentials and disks. Test access to current and retired keys via the recovery role. Maintain continuous archival, including a heartbeat transaction and bounded segment switches during idle periods.
- Retain the newest successful base completed at or before now minus 14 days, even if older than the window. Keep all later daily bases and every segment starting with the anchor's first required segment through the expected end, including base verification ranges. Do not trim supporting segments or old keys by object age.
- Require an empty problem set. Any missing base, gap, unavailable key, invalid clock or invalid ordering blocks readiness. At 600 seconds of lag raise an alert, at 900 seconds also record an RPO breach. Missing data blocks immediately even before 600 seconds. These outputs are simulated status flags, not deployed notifications.
- On failure disable pruning and reopening, preserve all known good chains, recover missing objects or keys and rerun. Keep [suspension](../docs/70-suspension.md) and delivery disabled until independent revocation reconciliation. No recovery promotion or customer traffic in this drill.

## Evidence and limits

Local synthetic PostgreSQL 18.4 on Windows passed encrypted base and WAL verification, missing-key and gap rejection after redirecting pg_ctl output to avoid inherited pipe handles. The [three offline tests](test_backup_policy.py) simulate daily coverage, an older anchor, missing days and segments, key rotation and exact timing thresholds. No real 14-day observation, independent storage credentials, backup schedule, full PITR, measured loss or four-hour recovery time is claimed. Before enablement record isolated host and storage roles, dated coverage, first and last verified segments, observed lag, fault results and operator sign-off without secrets or raw data.
