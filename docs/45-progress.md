# Product progress after online edits and portable recovery

**Roughly 50% delivered and 50% outstanding** against the [product vision](01-product.md). The first connected handoff at `3d4e857` earned 48 points. This milestone adds one for foreground synchronization and versioned client edits and one for encrypted manual recovery. Reassess after general edit propagation and real-device acceptance. No delivery date follows from this estimate.

## Milestones and product scope

The [original plan](37-work-items.json) has 35 items. Through S07 and the first A09/W09 workflows, 29 have implementation or contract evidence for at least part of their scope. They cover two shared items, sixteen guest client items, Q01, C01, S01 through S07 and [two connected clients](53-live.md). That count includes partial acceptance. For example, an installed PWA and a low-end Android phone still need testing. Sixteen cards describe two implementations of one guest workflow, while P03 covers both Telegram experiences.

The following estimate allocates 100 points by expected engineering effort and integration risk. The weights are planning judgments. Each parenthesized number is the credit for that delivered part or the budget reserved for an outstanding part. Add the delivered points to reproduce the estimate. Count a contract only in its own row and count client integration only after the user can exercise it.

| Scope | Earned / budget | Evidence credited | Work reserved |
|---|---:|---|---|
| D01–D02 | 4 / 4 | [Shared fixtures](../tests/fixtures/guest.json) (2), [CI workflow](../.github/workflows/guest.yml) (2) | Maintain with each change |
| A01–A08, W01–W08, Q01 | 10 / 14 | Bilingual local purchase and task review, correction, persistence and reopen in [Android](../android/app/src/test/kotlin/hamrah/GuestAcceptanceTest.kt) (5) and [web](../web/e2e/guest.spec.ts) (5) | Device performance and process death (2), installed PWA, accessibility and storage stress (2) |
| S01–S03, C01 | 10 / 12 | Modular host (2), connected contracts (1), email and sessions (3), [server replication](42-connected.md) (4) | Passkeys and additional sign-in methods (1), live invalidation and scale checks (1) |
| S04 and finance depth | 6 / 12 | [Ledger](43-finance.md), balance controls and corrections (4), transfers and principal movements (2) | Installments, checks and rent (3), budgets, savings and reports (3) |
| S05 and planning depth | 5 / 12 | [Civil schedules and reminder records](44-planning.md) (2), block review and locking (2), [task restoration](../server/tests/Hamrah.Integration.Tests/TrashTests.cs) (1) | Projects, goals, habits and focus (3), notes and journal (2), automatic scheduling and device alerts (2) |
| S06 and assistant | 3 / 6 | [Connected text review and atomic consumption](46-assistant.md) (3). Local rules counted with guest clients | Broader commands and style settings (3) |
| S07, A09, W09 | 11 / 12 | [Registered reads](47-reads.md) (1), [opt-in import and merge](48-guest-import.md) with atomic finalization and lost-response recovery (2), [interrupted handoff](53-live.md) (1), sessions, replica and reviewed upload in [Android](51-android-connected.md) (3) and [web](50-web-connected.md) (3), online schedule and [ledger](56-ledger-clients.md) edits with foreground pulls on Android (0.5) and web (0.5) | Offline cloud editing and conflict resolution on Android (0.5) and web (0.5) |
| S08, O01, Q02 and recovery | 1 / 8 | [Portable encrypted guest backup](57-portable-backup.md) (1) | Closure and recovery safeguards (2), scheduled backup and device lock (1), restore drill (2), cross-device recovery acceptance (2) |
| P01–P03 | 0 / 15 | Design only | Speech (4), consent-based bank SMS (3), bot (4), Mini App (4) |
| Additional product surfaces | 0 / 5 | Design only | Public site (1), image and file support (2), commercial entitlements (2) |
| **Total** | **50 / 100** | | **50 remaining** |

This estimate excludes deferred research, behavioral learning, collaboration and end-to-end encrypted cloud spaces. Reweight explicitly if those enter delivery scope.

## Evidence and release risks

The foreground and recovery milestone passed 39 local Android tests with the exchange fixture enabled, 36 web unit tests, 11 browser cases and 21 contract checks. The separate [live sequence](53-live.md) tested schedule changes and ledger writes in addition to the earlier interruption cases. The offline exchange used a synthetic Persian password and preserved a one-rial correction. No installed-device result is implied.

The [local acceptance report](../reports/local/README.md) records synthetic results for both languages. The S05 local Release run passed 3 architecture and 34 integration cases. The planning suite exercised the real PostgreSQL transaction path, including a mixed batch where task erasure preserved financial lines. At S06 the local Release suite passed 3 architecture and 78 integration-project cases. A follow-up run passed the additional post-flush rollback case and repeated the HTTP test, bringing the distinct .NET total to 82. All 19 contract tests passed. The S06 tests cover both languages, unresolved amounts, separate and grouped approvals, stale warnings, changed retries and deletion of the source task while retaining ledger lines. Server tests do not establish client connectivity. Reminder records still need a delivery channel.

The S07 Release run passed 3 architecture and 101 integration-project cases against the local PostgreSQL 18 installation. All 20 conformance cases passed. The S07 workflow covers a restricted import set. Wallet and category dependencies precede entries. Missing balance approval stops finalization.

The A09/W09 Release run passed 3 architecture and 103 integration cases and 21 conformance checks. The clients passed 23 regular Android tests, 21 web unit tests and 10 browser cases. Separate [live acceptance](53-live.md) verified explicit warning review, loss of a committed response, recovery and cross-client merge. A follow-up added online completion and reopening of cloud occurrences on both clients with one deliberately lost response per client. With this extension 27 Android unit tests, 23 web unit tests and 10 browser cases passed. A separate HTTP case verifies that repeated session reads cannot exhaust the login quota. The limited state change is included in existing integration credit. The browser and Robolectric used synthetic accounts and a local HTTPS host. No real device or mailbox was involved. Verify SMTP and HTTPS in staging, prove restoration from backups and complete the Redmi Note 9 and standalone PWA checks. The [Harbora handoff](../deploy/README.md) leaves deployment to the operator.
