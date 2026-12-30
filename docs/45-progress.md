# Current product progress

**Approximately 66.0% delivered and 34.0% outstanding** on main after the first alpha. The [phase planner](68-phases.html) and [execution queue](../NEXT_TASKS.md) already deduct the increments below from the original 47 remaining points. The 65-point estimate gains the last reserved P1 point after paired private editing passed at `839fb33`. Other partial releases retain their existing budgets. These partial allocations reflect implementation and verification effort. Preserve remaining credit for paired UI, physical devices and recovery drills. Do not count the same work again at the next release.

**`v0.2.0-alpha.3` to `v0.2.0-alpha.6` do not change this estimate.** The first one repairs and completes behavior that was already credited, and it builds two gated slices ahead of their gates: the optional Persian speech pack (V2.1) and private Telegram voice (T4.1). Both keep their points until a device benchmark, a real provider and a live bot confirm them. The second one adds phrases, income in the private Telegram chat and license notices. The third one only changes the Android signature. The fourth one puts the Persian speech model inside the Android app. No open slice in the [queue](../NEXT_TASKS.md) is free of an owner, hardware or provider gate, apart from slices that wait for one of those. The [handoff](../HANDOFF.md) lists what the release contains and what nobody has verified yet.

| Area | Additional points | Evidence and remaining scope |
|---|---:|---|
| P3 | 0.75 | P3.1 and P3.2 include guest routines and a paired [Android and web round trip](53-live.md) at c730905. Keep 0.25 for device and scheduling acceptance. |
| P1 | 2 | Guest editors and [server writing](105-writing-api.md) include conflict heads, checklist state and consent. The paired loopback test recovered both offline versions, resolved the conflict and rejected stale replacement. No physical device claim. |
| R3 | 0.75 | [Web](web-restore-generation.md) and [Android](android-restore-review.md) now stage recovery and require review. Keep 1.25 for real restoration and cross-device evidence under R3.4. |
| F3 | 1 | Recurring category limits in [Android](71-android-budget.md) and [web](72-web-budget.md) show usage and threshold warnings. Limits are local. Cross-device budget synchronization would be additional scope. |
| D1 | 0.5 | Recurring entry and individual overrides, [web reminders](75-web-reminders.md) and [optional Android notifications](76-device-reminders.md). Both clients can extend a series. [Future edits](77-series.md) passed server tests. Client review and physical device checks remain. |
| D3 | 0.5 | [Local style and summaries](78-assistant.md) support both languages. More personalized responses and a unified cloud Today view remain. |
| F1 | 0.75 | In-app [payment review](81-payment-review.md) and [cloud slot replication](86-cloud-dues.md). Delivery needs device verification. |
| F2 | 1.25 | Fixed outgoing checks, rent and installments work locally and in connected spaces. [Portable backup](57-portable-backup.md) includes schedules. [Guest schedule transfer](49-client-transfer.md), deferral and reviewed cancellation passed locally. [Connected principal settlements](43-finance.md) have server and client coverage. Retain the reserved credit until paired acceptance. |
| V2 | 1.5 | [Android dictation](84-voice.md) and [hosted transcription](90-online-voice.md) for connected web and Android. The speech benchmark, hardware validation and other surfaces remain. |
| T2 | 0.5 | [Private Today report](92-telegram.md) with separate consent. Reviewed writes passed synthetic webhook tests and stay disabled pending live verification. |
| T1 | 0.75 | [Telegram account pairing](92-telegram.md) via web and a synthetic private webhook. [Standalone enrollment](telegram-enrollment.md) and Mini authentication now have synthetic coverage. Live bot setup and real client acceptance remain. |
| S2 | 0.75 | [Separate receiver build](91-bank-receiver.md). Device grants, delivery and distribution validation remain. |
| S1 | 0.75 | [Pasted debit text](85-sms.md) parser and manual review. More message formats and false positive testing remain. |
| D2 | 1.25 | [Mixed model suggestions](89-structured.md) are available on web with opt-in. Both clients review connected task and expense drafts independently or together. Planned payments and day-after-tomorrow commands have shared tests. [Versioned changes](96-assistant-changes.md) passed server checks. Client editing and deletion controls remain. |
| R1 | 0 | [Reversible suspension](70-suspension.md) has isolated client and server flows. [Erasure](closure.md) is limited to disposable data. Keep the original estimate until owner review and recovery drills. |

[Username access](69-username.md) simplifies enrollment and does not increase feature credit. The [connected sequence](53-live.md) exercises the changes on synthetic records. No real device, external mail or production deployment is implied.

## Historical baseline at v0.2.0-alpha.1

**Roughly 53% delivered and 47% outstanding** against the [product vision](01-product.md). The previous handoff at `8b0f0ea` earned 50 points. This milestone adds one for scoped queues and conflict review, one for reports and one for scheduled exports and screen locks. Background delivery shares the queue budget. Reassess after general edit propagation and real-device acceptance. No delivery date follows from this estimate.

## Milestones and product scope

The [original plan](37-work-items.json) has 35 items. Through S07 and the first A09/W09 workflows, 29 have implementation or contract evidence for at least part of their scope. They cover two shared items, sixteen guest client items, Q01, C01, S01 through S07 and [two connected clients](53-live.md). That count includes partial acceptance. For example, an installed PWA and a low-end Android phone still need testing. Sixteen cards describe two implementations of one guest workflow, while P03 covers both Telegram experiences.

The following estimate allocates 100 points by expected engineering effort and integration risk. The weights are planning judgments. Each parenthesized number is the credit for that delivered part or the budget reserved for an outstanding part. Add the delivered points to reproduce the estimate. Count a contract only in its own row and count client integration only after the user can exercise it.

| Scope | Earned / budget | Evidence credited | Work reserved |
|---|---:|---|---|
| D01–D02 | 4 / 4 | [Shared fixtures](../tests/fixtures/guest.json) (2), [CI workflow](../.github/workflows/guest.yml) (2) | Maintain with each change |
| A01–A08, W01–W08, Q01 | 10 / 14 | Bilingual local purchase and task review, correction, persistence and reopen in [Android](../android/app/src/test/kotlin/hamrah/GuestAcceptanceTest.kt) (5) and [web](../web/e2e/guest.spec.ts) (5) | Device performance and process death (2), installed PWA, accessibility and storage stress (2) |
| S01–S03, C01 | 10 / 12 | Modular host (2), connected contracts (1), email and sessions (3), [server replication](42-connected.md) (4) | Passkeys and additional sign-in methods (1), live invalidation and scale checks (1) |
| S04 and finance depth | 7 / 12 | [Ledger](43-finance.md), balance controls and corrections (4), transfers and principal movements (2), [reports and account policies](63-reports.md) (1) | Installments, checks and rent (3), budgets and savings (2) |
| S05 and planning depth | 5 / 12 | [Civil schedules and reminder records](44-planning.md) (2), block review and locking (2), [task restoration](../server/tests/Hamrah.Integration.Tests/TrashTests.cs) (1) | Projects, goals, habits and focus (3), notes and journal (2), automatic scheduling and device alerts (2) |
| S06 and assistant | 3 / 6 | [Connected text review and atomic consumption](46-assistant.md) (3). Local rules counted with guest clients | Broader commands and style settings (3) |
| S07, A09, W09 | 12 / 12 | [Registered reads](47-reads.md) (1), [opt-in import and merge](48-guest-import.md) with atomic finalization and lost-response recovery (2), [interrupted handoff](53-live.md) (1), sessions, replica and reviewed upload in [Android](51-android-connected.md) (3) and [web](50-web-connected.md) (3), online schedule and [ledger](56-ledger-clients.md) edits with foreground pulls on Android (0.5) and web (0.5), offline editing and conflict review on [Android](60-android-queue.md) (0.5) and [web](61-web-queue.md) (0.5) | Device checks counted under Q01. Maintain compatibility as new commands arrive. |
| S08, O01, Q02 and recovery | 2 / 8 | [Portable encrypted guest backup](57-portable-backup.md) (1), scheduled exports and locks on [Android](65-android-protection.md) and [web](64-browser-protection.md) (1) | Closure and recovery safeguards (2), restore drill (2), cross-device recovery acceptance (2) |
| P01–P03 | 0 / 15 | Design only | Speech (4), consent-based bank SMS (3), bot (4), Mini App (4) |
| Additional product surfaces | 0 / 5 | Design only | Public site (1), image and file support (2), commercial entitlements (2) |
| **Total** | **53 / 100** | | **47 remaining** |

This estimate excludes deferred research, behavioral learning, collaboration and end-to-end encrypted cloud spaces. Reweight explicitly if those enter delivery scope.

## Evidence and release risks

The offline milestone passed 59 Android tests with portable exchange enabled, 56 web unit tests, 15 browser tests and 21 conformance checks. The opt-in [cross-client run](53-live.md) passed separately with loopback HTTPS and PostgreSQL 18. A simulated wake-up tested the installed service worker. OS scheduling, folder providers and biometric prompts still require hardware acceptance. Web stores one reviewed offline payment per workspace for explicit sending. Android queues multiple reviewed edits. Cloud recovery, alert delivery and shared workspaces are outside this milestone.

The foreground and recovery milestone passed 39 local Android tests with the exchange fixture enabled, 36 web unit tests, 11 browser cases and 21 contract checks. The separate [live sequence](53-live.md) tested schedule changes and ledger writes in addition to the earlier interruption cases. The offline exchange used a synthetic Persian password and preserved a one-rial correction. No installed-device result is implied.

The [local acceptance report](../reports/local/README.md) records synthetic results for both languages. The S05 local Release run passed 3 architecture and 34 integration cases. The planning suite exercised the real PostgreSQL transaction path, including a mixed batch where task erasure preserved financial lines. At S06 the local Release suite passed 3 architecture and 78 integration-project cases. A follow-up run passed the additional post-flush rollback case and repeated the HTTP test, bringing the distinct .NET total to 82. All 19 contract tests passed. The S06 tests cover both languages, unresolved amounts, separate and grouped approvals, stale warnings, changed retries and deletion of the source task while retaining ledger lines. Server tests do not establish client connectivity. Reminder records still need a delivery channel.

The S07 Release run passed 3 architecture and 101 integration-project cases against the local PostgreSQL 18 installation. All 20 conformance cases passed. The S07 workflow covers a restricted import set. Wallet and category dependencies precede entries. Missing balance approval stops finalization.

The A09/W09 Release run passed 3 architecture and 103 integration cases and 21 conformance checks. The clients passed 23 regular Android tests, 21 web unit tests and 10 browser cases. Separate [live acceptance](53-live.md) verified explicit warning review, loss of a committed response, recovery and cross-client merge. A follow-up added online completion and reopening of cloud occurrences on both clients with one deliberately lost response per client. With this extension 27 Android unit tests, 23 web unit tests and 10 browser cases passed. A separate HTTP case verifies that repeated session reads cannot exhaust the login quota. The limited state change is included in existing integration credit. The browser and Robolectric used synthetic accounts and a local HTTPS host. No real device or mailbox was involved. Verify SMTP and HTTPS in staging, prove restoration from backups and complete the Redmi Note 9 and standalone PWA checks. The [Harbora handoff](../deploy/README.md) leaves deployment to the operator.
