# T3.7 · Server authorization for embedded draft review

The ordinary [embedded shell](mini-shell.md) remains read-only. T3.3 connects the separate draft launch in Testing. T3.7 provides an independent, disabled, Testing-only draft adapter for the T3.3 client. D-006, D-043 and AC-102 apply. See the [channel queue](94-channel-tasks.json), [wire schemas](20-openapi.json), [permission map](27-access-policy.json) and [workflow](../server/src/Hamrah.Workflows/Commands/MiniDraft.cs). Live Telegram, staging and deployment remain separate gates.

## Current boundary

| Evidence | Implication |
|---|---|
| [Mini controller](../server/src/Hamrah.Host/Controllers/MiniController.cs) | Exchange establishes a short-lived workspace session. The separate test-only add-login flow requires its own signed purpose and grants no draft access. |
| [Registered reads](../server/src/Hamrah.Host/Controllers/QueriesController.cs) | A Mini credential is restricted to Today, ReviewSchedule and ReviewMoney. The presence of ReviewDraft in the first-party capabilities list does not authorize an embedded read. |
| [Sync controller](../server/src/Hamrah.Host/Controllers/SyncController.cs) and [host credentials](../server/src/Hamrah.Host/Api.cs) | Push and receipt lookup require the ordinary browser or Android credential. Neither is available to the isolated embedded shell. Keep browser cookies omitted and never reuse a Mini token as a bearer token. |
| [Mini session tests](../server/tests/Hamrah.Integration.Tests/MiniLaunchTests.cs) | Preserve the isolation checks for another workspace, expiry, revoked links, replay and re-pairing. |
| [Detached T3.6 view](../web/src/ui/preview/mini-draft-review.tsx) | Its synthetic subject and mock action sink model presentation only. Its local version increments, interruptions and resume events provide no proof of authorization or committed writes. |

## Server handoff for T3.3

Only a synthetic host in the `Testing` environment accepts these calls. It requires `Telegram:Enabled`, `MiniEnabled`, `DraftsEnabled`, `MiniDraftsEnabled` (all under Telegram), a synthetic BotToken and its matching numeric BotId. Legacy pairs lacking a BotId are ineligible. Require the owner's password-confirmed draft consent. Today consent alone grants nothing. Do not enable these settings in deployment. Account/category selection, review and confirmation additionally require `ConfirmationsEnabled` both when creating the card and when acting. No changes to the first-party grant or the ordinary Mini query allowlist.

Use HTTPS POST with JSON under `/v1/telegram/mini/drafts/`. Omit cookies and query strings. Reject unknown or duplicate properties. Use `exchange` with only `initData`, no authorization header and a signed `start_param=hamrah_drafts`. Require the correct bot, signed human subject, current link, active owner, one personal workspace and a launch in the previous 120 seconds strictly newer than linking, consent and the last Mini exchange. The five-minute token replaces the prior Mini session, using a distinct digest namespace. The ordinary exchange rejects this purpose. Send `Authorization: MiniDraft <accessToken>` and the returned `workspaceId` for every other operation. Never persist launch data, tokens, drafts or browser credentials.

Access rechecks the locked active user, security stamp, linked subject, bot, session, expiry, consent and sole owner membership. Replication locks the sync head in that transaction and restricts cards to the member, workspace, epoch and expiry. The latest successful capture replaces the pair's bindings. Up to two cards last ten minutes. An update from another channel can invalidate the version earlier. No lookup by arbitrary capture or item ID exists. Ordinary GraphQL, sync and first-party receipt routes do not accept this credential.

| Suffix | Additional input | Result |
|---|---|---|
| `current` | None | Valid ready or incomplete items with opaque card, version, fields, missing keys and eligibility. Eligible expense choices supply labels and IDs. Operations lists only embedded review IDs still bound to unexpired cards, including consumed items for reconciliation. |
| `capture` | `text`, up to 2000 characters | Use the workspace locale and zone, server time and internal parser. Replace bindings with unconfirmed drafts and return the count. Reconcile any pending approval before a new capture. |
| `revise` | `card`, `version`, `field`, `value` | Correct one field. Use explicit units and eligible identifiers for category and account. The server rotates the handle and increments the version. Refresh both views. |
| `dismiss` | `card`, `version` | Close only that item. |
| `review` | `card`, `version` | Prepare a single ready item with the same target checks as the bot. Return card, version and a new operationId. A newer review replaces the embedded approval. |
| `confirm` | `operationId`, `confirm: true`, `acknowledge: false` | Require an explicit action in the session that prepared the review. Return operationId, status, code and optional acknowledgeOperationId. A balance warning requires another explicit action using the supplied acknowledgement ID and acknowledge set to true. A changed warning requires fresh review. |
| `receipt` | `operationId` | Read the matching stored outcome only. Never write the financial or task action. |

Show exact title, date, time and zone or amount in IRR, date, wallet and category from the same current version before confirmation. Use a distinct warning step. Shared [assistant rules](46-assistant.md) and [ledger review](56-ledger-clients.md) own effects and balance revalidation. A revised card invalidates old approvals. The same operation and command return the original receipt under the sync lock. A consumed version is omitted from current items.

Localized examples for amount correction and explicit confirmation

```json
{
  "en": ["125000 rials", "Record this expense?"],
  "fa-IR": ["۱۲۵۰۰ تومان", "ثبت این هزینه؟"]
}
```

On interruption hide content, discard credentials and request a new purpose-bound launch. Read current operations and request receipts using their exact IDs, including the acknowledgement ID when present. A new session may reconcile a bound prior approval but cannot submit it. Never replay a financial command automatically. A missing, mismatched, expired or replaced binding leaves the outcome unresolved. Check first-party history before creating another payment. Consent revocation clears cards. Re-enabling requires a newer signed launch.

Errors use the standard Problem response. Treat 400 as invalid input, 401 as missing or stale authority, 403 as denied scope, 404 as no matching receipt, 409 as a changed card or unavailable configuration and 429 as launch throttling. On denial clear private views and ignore late responses from earlier sessions. Do not infer success from a network failure.

## Synthetic acceptance sequence

1. Open a private bot draft containing a ready task and an unresolved expense. Show only the authorized workspace, wallet choices and exact current versions in Persian and English. Omit the draft entirely for denied or revoked access.
2. Correct the task and choose an expense account and explicit amount unit. Confirm only the task. Re-read the shared draft on both surfaces and verify the expense remains unresolved or ready according to its own fields.
3. Review the expense, require a separate response to any current balance warning and drop the confirmation response immediately after server commit. Verify exactly one posted payment on the original day.
4. Interrupt and resume. Hide draft content until fresh authorization succeeds. Reconcile the original operation using its scoped receipt without resending the confirmation. A missing or mismatched receipt leaves the outcome unresolved. An obsolete card must never produce a second payment.
5. Repeat after changing subject, revoking consent, disconnecting, re-pairing and suspending the owner. Late callbacks and previous receipts must disclose nothing. Verify the old read-only grant still cannot access drafts.

Run the existing detached checks from `web` with `node --import tsx --test tests/mini-draft-review.test.ts tests/mini.test.ts`. After a production build, use `npm run test:e2e -- mini.spec.ts` for the isolated shell. These tests do not establish the five cross-channel outcomes above. T3.7 requires disposable PostgreSQL integration evidence before T3.3. Reserve real Telegram launch and resume for T3.4.

Rollback disables MiniDraftsEnabled and revokes existing Mini sessions as in [T3.1](92-telegram.md). Preserve first-party drafts, posted entries and receipts. No migration. Existing card JSON accepts a nullable embedded command binding. Production enablement requires reviewed staging evidence and a separate change to the Testing guard. Measure snapshot costs on large workspaces before rollout.

## What keeps the Testing guard closed

Reviewed on 2026-12-24. The guard stays, and `Telegram:MiniDraftsEnabled` has no effect in Staging or Production. A [gate test](../server/tests/Hamrah.Integration.Tests/TelegramGateTests.cs) keeps it closed there with every flag on. These items are missing, and none can be produced by code or synthetic tests.

1. **Reviewed staging evidence (T3.4).** A real Telegram client on Android and on iOS opens the draft launch, hides it, resumes it, loses the network during a confirmation and recovers the original receipt. The bot and the Mini App then show the same draft state. Record sanitized results only.
2. **A place to collect that evidence.** The guard also refuses the Staging environment. Running a public staging host as `Testing` is not a substitute, because that environment skips the required deployment settings. The owner has to approve a narrow change that admits `Staging`, with the flags still off by default.
3. **Snapshot cost.** Current cards and reviews read full workspace snapshots. Measure time and memory on a large synthetic workspace against the staging database and agree on a limit.
4. **Owner approval for Production.** After reviewing 1 and 3, change the guard in its own commit together with its gate test.

The [synthetic HTTP case](../server/tests/Hamrah.Integration.Tests/MiniDraftTests.cs) runs on disposable PostgreSQL 18 with the MiniDraft filter. It covers revoked consent, purpose separation, session rotation, shared bot review, corrections, independent task approval, an explicit expense warning, a discarded committed response, exact receipt recovery, capture and dismissal. Prior detached web tests and synthetic Chrome shell cases cover presentation only. The T3.3 web connection and real Telegram lifecycle remain unverified.
