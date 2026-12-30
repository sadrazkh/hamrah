# Hamrah engineering handoff

Read [AGENTS.md](AGENTS.md), then [NEXT_TASKS.md](NEXT_TASKS.md). Use [technical references](docs/AGENTS.md) for the chosen slice. The [weighted estimate](docs/45-progress.md) is 66 delivered and 34 outstanding. Planning work earns no feature credit. Verify the current checkout and CI before relying on this snapshot.

## Checkpoint `v0.2.0-alpha.6`

New since `v0.2.0-alpha.5`: Persian speech becomes text offline directly after the installation. The model is inside the APK, which grows to about 83 MB, and the dialog no longer offers an Android recognizer without Persian. The cloud text assistant has the same button. CI runs the real engine and model on two emulators, but not the arm64 library. The server and the migrations are the same. See [Dictation](docs/84-voice.md).

New in `v0.2.0-alpha.5`: only the Android signature. Tags are signed with the owner's stable tester key, and a tag run stops before publication on any other signer. The app, the server and the migrations are the same. See [prereleases](docs/66-prerelease.md#stable-tester-key-and-default-server).

New in `v0.2.0-alpha.4`:

- Persian and English “in three days” and “in two weeks”, and an income from “my boss gave 5 million tomans”, on web, Android and server. “2.5 hours from now” no longer reads as five hours. See [Assistant](docs/46-assistant.md#days-clock-times-and-direction).
- Income in the private Telegram chat, posted only after approval. No migration. It needs `Telegram__ConfirmationsEnabled`. See [Telegram](docs/92-telegram.md#income-in-the-private-chat).
- Complete notices for the offline speech library. See [Dictation](docs/84-voice.md#licenses-and-rollback).

Since `v0.2.0-alpha.2`. Each line names the document that holds the contract.

| Area | Now on `main` | Contract |
| --- | --- | --- |
| Android stability | Purchases, voice and permission panels no longer crash. Unfinished notes survive a tab change. Server times are read on every supported Android version. | [Android connected](docs/51-android-connected.md) |
| Text to records | Persian phrases with dates, times and spoken amounts on web, Android and server. Received money becomes an income for guests and, on web and Android, in a cloud account. An unclear amount is never guessed. | [Assistant](docs/46-assistant.md), [shared phrases](tests/fixtures/persian-phrases-extended.json) |
| Guest editing without a network | Edit, move and delete tasks. Correct or delete purchases and incomes through reversals. Type Persian dates. Replace or erase guest data after two confirmations. | [Android](docs/android-offline-editing.md), [web](docs/web-guest-editing.md), [backup version 7](docs/57-portable-backup.md) |
| Schedules | Monthly plans on the Persian or Gregorian calendar | [Payment review](docs/81-payment-review.md) |
| Speech | Persian speech on the phone. Hosted transcription with a key on web, Android and Telegram, off by default. | [Dictation](docs/84-voice.md), [operator guide](deploy/speech/README.md) |
| Account | Password change, one-time recovery code, device list, sessions that survive a lost reply | [Username access](docs/69-username.md) |
| Delivery | Stable tester key and default server from repository settings, readiness checks, one grants file | [Deployment](deploy/README.md), [prereleases](docs/66-prerelease.md) |

**Verified** by unit, browser, PostgreSQL and connected suites in CI, and by an offline walk through the app on Android 8 and 10 emulators.

**Not verified**: a physical phone, microphone and notification delivery, speech accuracy and speed, a real Telegram bot, a real transcription provider, a public deployment and a restore of a real server backup.

**Deploy the server before the clients.** Run the migrations, which include `RefreshRetry` and `TelegramVoice`, then `runtime-grants.sql`, then switch traffic. An older server answers new account actions as unsupported and the clients say so.

**Rollback**: keep Android Room 7 and web guest database 2. An older client refuses a backup with an unknown header before it asks for the password.

**Owner inputs**: an HTTPS server, and only if wanted a Telegram bot and a transcription key. An app from `v0.2.0-alpha.4` or older has another signature and must be removed once, after an encrypted backup.

## Staging preparation

Start with the [Harbora guide](deploy/harbora-staging.md) and [artifact checks](deploy/preflight.md). The [local recovery drill](deploy/backup-rehearsal.md), [paired client forms](deploy/paired-recovery.md), [reconnect measurements](deploy/hint-worksheet.md) and [installed notification forms](reports/notifications/README.md) prepare external checks. Blank reports and synthetic replay cannot close R2.2, R3.4, I2.3, D1.3 or F1.4. No live deployment is recorded.

## Start a session

```sh
git status -sb
git log -5 --oneline
python tools/specs/check.py
python tools/specs/execution.py --ready Sol
python tools/specs/execution.py --ready "Astra 6.3"
```

## Offline work before staging

The split from 8184a8e adds 14 Sol and 10 Astra briefs. Use the generated lists for current availability. Each row feeds a named integration or acceptance step. A completed offline slice contributes no additional points by itself. Keep the original decisions, device tests and operator evidence open. Local toolchains, locked dependencies and a loopback preview for browser tests are sufficient. No VPS, production account, real bank sample or provider is needed.

| Parallel batch | Sol | Astra 6.3 | Review focus |
| --- | --- | --- | --- |
| 1 | S2.4, A4.4, V2.6 | T2.8, V2.5 | Package separation, PWA refresh, offline voice states, report pages and hosted cancellation |
| 2 | S1.4, D1.7, V1.4 | T2.9, R2.4 | Ambiguous messages, reminder timing, speech worksheets and recovery identities |
| 3 | A1.4, A2.4, F1.5 | I1.7, I2.7 | Revision binding, schema continuity, notification clicks, ceremony and reconnect models |
| 4 | B2.5, B2.6, T3.8 | B2.4, B3.6 | Detached receipt previews, Mini interruption, synthetic retention and issuer transitions |
| 5 | A3.4, B1.3 | R3.6, T4.5 | Device comparisons, help navigation, receipt reconciliation and voice consent |

Batches are scheduling suggestions. Run one Playwright suite per host at a time because the local preview binds port 4189. Never reuse another checkout's preview. Skip completed IDs. Test-only models demonstrate proposed behavior and cannot issue sessions, award subscriptions, process files or transmit messages.

The live pairing and four-channel comparison still require Telegram and client observations. Hardware, deployment, bank selection and provider decisions remain with their original gates. I1.4 stays deferred by owner choice and F3.1 remains optional. A failing regression test requires an integration review before changing existing code.

## Sol worker

Pick one [isolated Sol assignment](NEXT_TASKS.md#isolated-sol-assignments) per clean checkout.

Copy this prompt into a Sol session in a clean checkout. Replace S2.4 with one assigned ID.

```text
Read AGENTS.md and HANDOFF.md. Act as the isolated worker for S2.4 only.
Run python tools/specs/execution.py --sol S2.4 from the repository root.
Stop on any error. Never use --task or --ready to override a failed preflight.
Read the listed references. Restate allowed files, one failing case and the stop condition.
Create only the exact files printed. Use synthetic data, deterministic tests and existing dependencies.
No live services, secrets, production registration, shared edits, permission changes or schema changes.
Keep Persian and English UI examples isolated. Never log private text or use real accounts.
Run the printed tests. Report any missing prerequisite, failure or zero-test result, never bypass it.
Write the specified English delivery note with commands, counts, limits, rollback and next integration ID.
Review every new file. Stage only the exact printed list and run the printed --check-sol command.
Return the base commit, task ID, staged paths, test evidence, open risks and review command.
Leave commits, push, generated indexes and queue evidence to the integrator.
```

The brief prints verification instructions. Use the repository root unless a platform directory is named. Return to the root for Python project checks. On Windows use `.\gradlew.bat` in android. Use installed project tools only. For missing dependencies report the exact prerequisite. Never alter lockfiles or fetch a replacement package to make the brief pass. Put any localized strings in the delivery note inside fenced examples.

## Astra worker

Pick one [isolated Astra assignment](NEXT_TASKS.md#isolated-astra-assignments). Replace T2.8 with that ID.

```text
Read AGENTS.md and HANDOFF.md. Work only on T2.8 in a clean worktree.
Run python tools/specs/execution.py --astra T2.8 and stop if preflight fails.
Read each reference and state the expected failure, file list and stop condition.
Create only the listed files. Use deterministic synthetic inputs and existing dependencies.
No runtime wiring, authentication, billing, outbound traffic, migrations or production configuration.
Do not change financial, synchronization or public contracts. Report ambiguity to the coordinator.
Run every printed command and require nonzero focused test counts. Report any failures.
Record tests, limits, downstream ID and rollback in the assigned English docs/astra note.
Inspect and stage exactly the listed files. Run python tools/specs/execution.py --check-astra T2.8.
Return base SHA, staged paths, test evidence and risks. Leave publication and queue edits to the integrator.
```

Standalone C# tests must run without a database fixture. Run the full affected integration suite in the isolated CI environment before accepting runtime changes. A test model must stay inside the test project. Only T2.8 and T2.9 own detached query helpers, with no registration or transport calls.

## Parallel work

- Start from the same reviewed commit. Give each worker a separate Git worktree or clone with its own index and build outputs. For example, from a clean repository run `git worktree add -b sol/s2-4 ../hamrah-sol-s2-4 HEAD` once for S2.4. Use distinct names per worker. If isolated checkouts are unavailable, work sequentially. Do not stash, overwrite or clean someone else's changes.
- The worker owns only the exact new files in the guarded brief. The integrator owns shared files, tests across surfaces, queue evidence and Git publication. These roles together satisfy the repository delivery instructions. The guard checks file scope and readiness. It cannot verify safe behavior, proof of tests, ignored files or work already committed by a worker. Compare the worker HEAD with the assigned base before accepting any result.
- In the worker checkout run `python tools/specs/execution.py --check-sol S2.4` or `python tools/specs/execution.py --check-astra T2.8` with the actual ID, then `git diff --cached --stat` and `git diff --cached`. Review the whole diff including test code, imports, resources and side effects. Reject hidden runtime hooks, storage writes, external calls, real data, weak tests and accidental registration. Verify every acceptance case. Run the relevant suites from AGENTS.md. Keep unresolved work open.
- Integrate one reviewed task at a time. Recheck readiness on current main. Commit only the reviewed files on its worker branch. In a clean integration checkout use `git cherry-pick --no-commit <reviewed-commit>`, rerun the scope check before metadata edits, run tests again, then record evidence and regenerate as described below. Stop on conflicts or a changed contract. Inspect and commit that task with its queue update, then push without force. No task authorizes a release, tag or deployment.
- Keep production integration separate. A fixture proves a case only. A preview must remain unreachable from production navigation. Never turn a synthetic report into device, deployment or provider evidence. Refer conflicting requirements and sensitive behavior to Astra.

## Current boundaries

- [A3.1 emulator evidence](https://github.com/sadrazkh/hamrah/actions/runs/51317257160/job/158531160707) passed on 2fa9862. Do not use emulator results as A3.2 hardware measurements. [Harbora package check](deploy/preflight.md) passed on the public alpha.2 asset. A1.2 still requires staging.

- [Mini draft review](docs/mini-shell.md) requires fresh authorization after interruption. Never repeat confirmation based on a missing receipt. Keep deployment disabled and use first-party review after rollback.

- [T3.7 server](docs/mini-draft-prerequisites.md) is Testing-only and disabled by default. Keep ordinary Mini sessions read-only. Reconcile before replacing a capture. Withdraw the draft adapter for rollback. No database migration or live Telegram test.

- [P4.2 calendar moves](docs/44-planning.md) support one same-day block per review on both clients. Android refreshes projection 11. No migration. Keep receipt checks active during rollback.

- [P2.6 verification](https://github.com/sadrazkh/hamrah/actions/runs/51307131386) passed including Linux connected exchange. Keep Room 6 and all five readers during rollback. Guest project review is read-only.

- The [Mini shell](docs/mini-shell.md), [Android assistant review](docs/android-assistant-review.md), [web assistant review](docs/web-assistant-changes.md) and [recurring scope editor](docs/web-series-scope.md) passed their synthetic client suites. Live Telegram and physical notification evidence remain in their own tasks. [T3.3](docs/mini-draft-prerequisites.md) uses the separate test-only T3.7 draft session.
- [Workspace hints](docs/workspace-hints.md) reach the web and Android accounts when the existing server capability is enabled. Keep the hub off until staging proxy and capacity checks. [Project history and edits](docs/web-project-edits.md) work on both connected clients. Offline membership uses cached cloud tasks and the existing queue. [P2.6](docs/project-backup.md) adds portable guest project recovery. Connected Today uses pinned registered reads on [web](docs/web-connected-today.md) and [Android](docs/android-connected-today.md).


- [T1.2 enrollment](docs/telegram-enrollment.md) uses Testing only. Apply TelegramEnrollment after ClosureWork. Never disconnect the only login. Use a purpose-bound launch to attach a new method, then verify the independent login before any switch. Full local verification passed 177 integration tests and 4 architecture tests. No live bot or production token. See [R1.4 CI](https://github.com/sadrazkh/hamrah/actions/runs/51073849438) for the prior verified baseline.

- [R1.4](docs/closure.md) is synthetic only. Apply ClosureWork before ScopedErasure. Preserve the journal and temporary worklist across failed verification. No endpoint, production grant or scheduler. PostgreSQL 18 passed 172 integration and 4 architecture tests including the second boundary run. The owner review and R2 drill remain external.

- [F4.1 savings](docs/43-finance.md) follows ObligationHistory with SavingAllocations. Allocate explicitly after replacement. Disable new savings writes for rollback and keep reversal offsets. Integrated server verification covered 168 PostgreSQL tests and 4 architecture tests.

- [F2.4 obligations](docs/43-finance.md) require ObligationHistory and updated runtime grants. Preserve dedicated subaccounts and use explicit cleared checks only. Android projection 8 and web receipt checks are online-only. Never replay a payment on a missing response.

- [Web R3.2](docs/web-restore-generation.md) at 6316ced and [Android R3.3](docs/android-restore-review.md) at b326dad cover recovery with synthetic interruption. Real restore evidence remains R3.4. Preserve pending operations for review after a changed epoch. The [backup rehearsal](deploy/backup-rehearsal.md) validates a synthetic archive. R2.2 still requires a timed operator restore.
- [R1.2 client review](docs/closure-clients.md) stays limited to isolated HTTPS loopback builds. Never enable production closure without recovery and loss policy approval. No live erasure or automatic account merge. F1.4 remains a device check.
- R1.3 adds [independent closure evidence](docs/70-suspension.md) under a test-only provider. Apply ClosureEvidence before deploying this build. Do not remove the journal during cancellation or reconciliation. Production storage and disaster recovery remain gated. Use the P1.3 paired procedure for private editor regressions. Apply the [Planning migration](docs/104-writing-storage.md) before serving [writing version 1](docs/105-writing-api.md). Keep private pages outside ordinary replica caches and preserve unsent drafts.
- The [optional sign-in](docs/103-optional-signin.md) and [account entitlement](docs/102-entitlements.md) contracts are synthetic. They do not enable new sign-in methods or billing. Keep independent owner gates in the live queue.
- Guest backup HMRB4 and Room 5 ship together at 22f6825. Preserve readers for older archives. Missing historic payment slots cannot be reconstructed. Cloud habit and focus round trips passed the [previous CI run](https://github.com/sadrazkh/hamrah/actions/runs/50789000502) at c730905.
- Use `python tools/specs/execution.py --ready "Astra 6.3"` to find complex work. These are owner-selected routing labels. The repository cannot switch models. If the requested model is unavailable, continue independent ready work and preserve the review request.
- Use Sol for bounded UI, adapters, fixtures, automation and operator instructions. Route changes to money, identity, authorization, privacy, cryptography, destructive migrations, replay or conflicting replicas to Astra 6.3 for design and review. If a Sol brief crosses these boundaries, split it before changing the sensitive behavior.
- Prioritize protection and test preparation alongside the main user flows. Next come daily use and Telegram, then additional planning and finance, then attachments and entitlements. Parent priorities, difficulty, weights and completion gates live in the [phase table](docs/67-phase-planning.md). The [Persian planner](docs/68-phases.html) preserves user-owned phase numbers.

## Read the current implementation

- Guest Android and web work locally. Username and password are the current cloud path. Defer email verification and passkeys per [access](docs/69-username.md). Sign-in never uploads guest data. [Guest payment plans](docs/49-client-transfer.md) require opt-in and their reviewed payment links. Disable due_plan to roll back. Preserve separate spaces until reviewed transfer. Check [guest import](docs/48-guest-import.md) and [backup](docs/57-portable-backup.md) for supported record types.
- Apply [ProjectsAndGoals and its runtime grants](docs/44-planning.md) before serving project or goal commands. Preserve archived links and use one source of progress. P2.2 owns client controls and F4.1 owns savings totals.
- Cloud tasks, receipts and ledger changes share a modular C# host and PostgreSQL. Preserve the single transaction owner, module boundaries, integer IRR, default toman display, original effective date and immutable corrections. [Cloud dues](docs/86-cloud-dues.md) represent scheduled obligations. Only confirmed payments post. Apply DueRevisions and the [updated runtime grants](docs/43-finance.md) before serving deferrals or future cancellation. A positive slot version alone does not establish whether a slot is open. A timed task defaults to ten minutes' notice and edits target one occurrence by default. Apply the [FutureSeries migration](docs/77-series.md) before advertising explicit future previews and commits. D1.2 owns client review and reminder reconciliation.
- [Mixed commands](docs/89-structured.md) and [speech](docs/90-online-voice.md) require reviewed proposals. Confirming a task must preserve an ambiguous expense. Use the [versioned assistant review contract](docs/96-assistant-changes.md) for user-selected changes. D2.3 and D2.4 own the client controls. Never take record IDs from model output. Keep hosted processing opt-in. The [SMS build](docs/91-bank-receiver.md) is separate. Preserve a permission-free standard build.
- [Private Telegram](docs/92-telegram.md) has existing-account pairing and separately consented Today reads. Review Access migrations TelegramPairing and TelegramToday before staging. Draft confirmations require Telegram:ConfirmationsEnabled and explicit review. Keep the flag off outside synthetic tests pending operator acceptance. Apply the TelegramMiniAccess migration before serving the new host. Mini App exchange is disabled by default and read-only. Telegram-only enrollment passed isolated tests. Mini App UI and live acceptance remain open. No implicit journal delivery.
- Keep experimental suspension and external services disabled by default. [Staging](deploy/README.md), signing, real devices, real providers, paid operations and releases are operator actions. Never infer them from CI. Never put secrets, private data or owner phase exports in this public repository.

## P2.1 and T3.1 verification

The combined PostgreSQL 18 run passed 161 integration tests and four architecture tests after locked restore. The session exchange and project tests used synthetic data. Apply the Access and Planning migrations and check runtime grants before any operator-managed rollout. Do not enable Mini access from this evidence. See [registered reads](docs/47-reads.md) for the session boundary.

## D2.2, F2.2 and P1.3 verification

A locked restore and disposable PostgreSQL 18 run passed 157 integration tests and four architecture tests. Guest plan tests dropped a committed reply in each client. The first combined browser attempts reached the session-check limit. Wait one full window between browser passes as documented in [writing acceptance](docs/105-writing-api.md). The clean repeat passed, including timer state and both offline journal versions. The separate synthetic portable backup round trip also passed. No migration or external activation in this batch. The browser stores drafts separately without app-level encryption. Check main CI before staging.

## Combined verification for F2.3, T2.3 and D1.1

Locked restore and the full solution passed against disposable PostgreSQL 18 with 150 integration tests and four architecture tests. All 71 conformance tests passed. The separate Android to web to Android fixture used a local HTTPS host. It exercises existing connected flows. Device delivery, real Telegram and staging remain unverified. Check the latest main workflow before rollout.

## Update the queue

1. The source files are [access and operations](docs/93-access-tasks.json), [channels and assistant](docs/94-channel-tasks.json) and [domain and clients](docs/95-domain-tasks.json). Search by stable ID. The [original work graph](docs/37-work-items.json) and offline work browser preserve historical acceptance IDs. Current slices refine them.
2. For integration tasks, check `baseline` against code and read `refs`. Claim one ready slice and coordinate file ownership within `paths`. Always include affected tests, specs and queue metadata. If additional product paths are necessary, narrow and record them first. Preserve unrelated work. Start with a failing example and check every `accept` condition, `verify` and `rollback`.
3. A dotted `needs` entry blocks on that exact slice. A bare ID blocks on the entire parent including its parent gates. Synthetic work can precede live acceptance. A nonempty `gate` requires external evidence. Clear it only after recording the resolution. A separate `activation` condition governs real enablement even after code completion. R1.4 stays disabled through the R2 recovery drill. F3.1 requires new scope approval.
4. Only after verification add an `evidence` string with a test/report reference, observed result and remaining limits. Leave incomplete work open. Keep any activation restriction visible. Regenerate with `python tools/specs/check.py --refresh`. Update the estimate, phase rows and Persian progress display together only when justified. Never award points by counting slices.
5. Run `python tools/specs/check.py` and `python -m unittest discover -s tools/conformance -v` plus affected suites from AGENTS.md. Inspect staged changes, commit and push each coherent section. Record CI status, rollback, migration requirements and untested cases. Do not tag, deploy or publish tester artifacts without a separate request.
