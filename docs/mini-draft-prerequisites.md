# T3.3 · Embedded draft review prerequisites

T3.3 waits for the separate T3.7 server authorization review in the [channel queue](94-channel-tasks.json). The [embedded shell](mini-shell.md) remains read-only. This note records acceptance conditions. It adds no API, permission, operator setting or client action.

## Current boundary

| Evidence | Implication |
|---|---|
| [Mini controller](../server/src/Hamrah.Host/Controllers/MiniController.cs) | Exchange establishes a short-lived workspace session. The separate test-only add-login flow requires its own signed purpose and grants no draft access. |
| [Registered reads](../server/src/Hamrah.Host/Controllers/QueriesController.cs) | A Mini credential is restricted to Today, ReviewSchedule and ReviewMoney. The presence of ReviewDraft in the first-party capabilities list does not authorize an embedded read. |
| [Sync controller](../server/src/Hamrah.Host/Controllers/SyncController.cs) and [host credentials](../server/src/Hamrah.Host/Api.cs) | Push and receipt lookup require the ordinary browser or Android credential. Neither is available to the isolated embedded shell. Keep browser cookies omitted and never reuse a Mini token as a bearer token. |
| [Mini session tests](../server/tests/Hamrah.Integration.Tests/MiniLaunchTests.cs) | Preserve the isolation checks for another workspace, expiry, revoked links, replay and re-pairing. |
| [Detached T3.6 view](../web/src/ui/preview/mini-draft-review.tsx) | Its synthetic subject and mock action sink model presentation only. Its local version increments, interruptions and resume events provide no proof of authorization or committed writes. |

## Server handoff for T3.7

Specify and test a separate, disabled-by-default draft authority. Define how the verified Telegram subject and bot, active membership, current workspace, draft consent and scope are checked before disclosing a draft or returning a receipt. Bind the selected card to the same current draft and version reviewed by the private bot. Reject an expired, consumed, cross-account or unrelated selection. The server owns task and expense effects, account eligibility, approval and operation receipts under the [shared assistant rules](46-assistant.md). Preserve independent confirmation consent and the [ledger review rules](56-ledger-clients.md).

Specify how a newly authorized session can safely recover an interrupted operation without retaining private content or reusable credentials in browser storage. Record the allowed wire shapes, failure outcomes and rollback before handing implementation to the web client. Keep ordinary Mini grants read-only and preserve the existing first-party review path.

## Synthetic acceptance sequence

1. Open a private bot draft containing a ready task and an unresolved expense. Show only the authorized workspace, wallet choices and exact current versions in Persian and English. Omit the draft entirely for denied or revoked access.
2. Correct the task and choose an expense account and explicit amount unit. Confirm only the task. Re-read the shared draft on both surfaces and verify the expense remains unresolved or ready according to its own fields.
3. Review the expense, require a separate response to any current balance warning and drop the confirmation response immediately after server commit. Verify exactly one posted payment on the original day.
4. Interrupt and resume. Hide draft content until fresh authorization succeeds. Reconcile the original operation using its scoped receipt without resending the confirmation. A missing or mismatched receipt leaves the outcome unresolved. An obsolete card must never produce a second payment.
5. Repeat after changing subject, revoking consent, disconnecting, re-pairing and suspending the owner. Late callbacks and previous receipts must disclose nothing. Verify the old read-only grant still cannot access drafts.

Run the existing detached checks from `web` with `node --import tsx --test tests/mini-draft-review.test.ts tests/mini.test.ts`. After a production build, use `npm run test:e2e -- mini.spec.ts` for the isolated shell. These tests do not establish the five cross-channel outcomes above. T3.7 requires disposable PostgreSQL integration evidence before T3.3. Reserve real Telegram launch and resume for T3.4.

Rollback withdraws embedded draft controls and authorization while preserving first-party drafts, posted entries and receipt evidence.

The current boundary passed two PostgreSQL integration cases for registered read authorization and read-only Mini launch, six detached web tests, the production web build and both synthetic Chrome shell cases.
