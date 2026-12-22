# S04 · Connected ledger

| Field | Value |
|---|---|
| Owner | Finance module, [command transaction](../server/src/Hamrah.Persistence/Database.cs) and PostgreSQL 18 |
| Dependencies | [S03](42-connected.md), [ledger examples](09-ledger.md), [physical map](31-physical-map.json), D-028 and D-031 |
| Status | Connected ledger and S03 integration implemented. Guest ledgers remain independent. Eligible purchases can be [imported explicitly](48-guest-import.md). |

## Storage and invariants

The `InitialLedger` migration follows Access and Planning and precedes Sync. Each document belongs to a workspace. A posting references both a scoped document and a scoped account. Source rows contain IRR only. A financial document has immutable row version 1. Its chain version identifies successive effective replacements. Audit creation uses database transaction time. Original occurrence, zone and business date survive correction.

`finance.post_document(jsonb,jsonb)` inserts an open document, binds every line to it and seals it in the ambient transaction. The database enforces at least two distinct accounts, contiguous lines, positive bigint amounts, equal exact numeric totals, correct local business date and no open document at commit. A reversal must mirror every predecessor line with debit and credit swapped. A replacement needs the corresponding reversal in the same operation. Unique indexes enforce one reversal and one replacement per predecessor. Never edit or delete sealed history.

The policy check uses the **current projected balance** after the entire command, including both halves of a correction. A historical negative day stays visible in reports. That historical day alone cannot block a correction that leaves today's balance nonnegative. This is the implementation choice for D-028. Unknown opening and confirmed zero remain distinct.

## Connected command coverage

Use [OpenAPI](20-openapi.json) edition 0.11, [schema examples](../tools/conformance/test_ledger.py) and the existing schema-1 push, receipt, snapshot and changes endpoints. The same owner and membership checks apply. No direct posting command, new read route or implicit migration of guest data. Query capabilities before sending. Older clients without the five finance projections must preserve their queue and stop before advancing a mixed cursor.

| Command | Required interpretation |
|---|---|
| `CreateAccount` | The entity is the ledger account. Bank and cash create an independent policy. Expense and income create a category linked to a separate ledger account. Use the category ID in purchases. Receivable and payable accounts begin at zero. |
| `SetBalancePolicy` | Target the policy ID and version. Supply both policy modes. To establish a missing opening once, provide `openingAmount` and `openingDate` together. Zero is explicit, a positive opening debits the asset and credits opening equity at noon in Tehran. This amount is a starting balance and adds to existing movements. |
| `RecordExpense` and `RecordIncome` | Require the correct category class and a cash or bank account. Use a positive IRR string with no leading zero, an offset-bearing instant and a named IANA zone. The business date comes from that zone. |
| `Transfer` | Require distinct bank or cash accounts. A fee requires its expense category and vice versa. Debit the destination, credit principal plus fee to the source and debit only the fee to spending. Reject combined amounts exceeding signed bigint. |
| `RecordPrincipal` | Lend and collect against a receivable. Borrow and repay against a payable. Reject any action or correction that would over-collect or over-repay the principal. Neither side contributes to income or expense. |
| `CorrectEntry` | Use the root as `entityId`, latest effective document as `effectiveEntryId` and current chain version as `baseVersion`. Change only principal amount. Preserve any fee and original description. The optional reason belongs to the reversal. A competing writer gets the current effective target. |
| `CancelEntry` | Use the same predecessor proof. Write only an exact reversal. Cancellation is terminal. Opening documents are outside both edit commands. |

For a new account the first result ID is the account. The last is its policy for cash or bank and its category for expense or income. The authoritative mapping comes from the projections. On correction, the root stays the receipt entity, `entityVersion` advances and the new effective ID is the entry whose `replacesId` points to the former effective one. To reconstruct a balance, sum **all** lines including reversals. Invert the net debit for income, liability and equity. Never drop the original while retaining its reversal. Report unknown opening separately from the net movement.

### Approval and consistency

Each transaction locks the workspace head before reading balances. Apply cash policy only to an account with a net outflow. A missing opening selects `unknownPolicy`. A known projected negative selects `negativePolicy`. Each defaults to `warn`. Block refuses the effect. Allow proceeds. Warn returns `needsConfirmation` with a receipt and no revision. After explicit approval, copy the exact command, supply the returned warning and use a **new operation ID**. A transport retry keeps that ID. A changed amount, account, policy, warning, epoch, member or revision cannot reuse the previous review. Supported commands have at most one net cash source. A stale warning with no current warning condition yields `warning.stale` for fresh review.

Sync migration `BindWarningReview` adds an indexed review digest to warning receipts. The digest includes the command content, warning and epoch, scoped to workspace and member. Existing schema-1 digests without warnings remain unchanged. The ledger, receipt, exact projections and head advance commit together. One failed fee line or a crash before receipt rolls back the entire operation.

### Boundaries

These commands record already confirmed events. They do not execute bank payments. Installment schedules, draft settlement, bank SMS, budget views, GraphQL reports, offline client integration and the assistant are separate work. The server does not infer a starting balance or automatically import an older purchase.

## Deployment and rollback

Use a dedicated non-owner web role. Grant access only after migration. Keep schema creation and ownership with the migration role. Replace `hamrah_runtime` with the actual runtime role. The following grants cover Finance only.

```sql
GRANT USAGE ON SCHEMA finance TO hamrah_runtime;
GRANT SELECT ON finance.ledger_account, finance.category, finance.balance_policy,
    finance.entry, finance.posting TO hamrah_runtime;
GRANT INSERT ON finance.ledger_account, finance.category, finance.balance_policy TO hamrah_runtime;
GRANT UPDATE ON finance.balance_policy TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (version, payment_id, cancelled, due_day, original_day) ON finance.due_slot TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (version, outstanding, state) ON finance.obligation TO hamrah_runtime;
GRANT SELECT, INSERT ON finance.obligation_allocation TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (version) ON finance.saving_goal TO hamrah_runtime;
GRANT SELECT, INSERT ON finance.saving_allocation TO hamrah_runtime;
GRANT EXECUTE ON FUNCTION finance.post_document(jsonb,jsonb) TO hamrah_runtime;
```

Keep the [erasure scope](closure.md#r14--isolated-account-erasure) private. Neither the scope table nor the erasure functions belong in runtime grants. Do not grant direct entry or posting writes through inherited privileges or blanket grants. The definer function uses schema-qualified references, a fixed search path and no public execute grant. See [PostgreSQL function security](https://www.postgresql.org/docs/18/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY). Disable connected writes before rollback. Retain the schema, command receipts and pending queues. Rolling down the migration destroys financial history.

## Evidence

[Storage tests](../server/tests/Hamrah.Integration.Tests/LedgerStorageTests.cs) exercise AC-048 and AC-124 with a real database, including an unclosed document, cross-space references, zero, signed bigint maximum, late posts, mutations and the public execute ACL. Verify the actual runtime role separately in staging.

[Command tests](../server/tests/Hamrah.Integration.Tests/LedgerCommandTests.cs) cover the numerical reference cases, fee and receipt failure injection, current versus historical balance, warning review, concurrent corrections and HTTP replication. See AC-045 through AC-049, AC-126, AC-127 and AC-139.

## F2.4 · Principal obligations and cleared checks

The [shared settlement vectors](../tests/fixtures/principal_settlement.json) and [rollback example](../tests/fixtures/obligation-flow.json) define the principal, cash, fee and interest expectations. [OpenAPI](20-openapi.json) defines the three supported commands. Use whole positive IRR strings and the existing explicit warning approval process. Every write takes the workspace head lock, posts through the ledger function and commits the obligation, immutable allocation and receipt in the same transaction. No scheduled expense is consumed by this flow.

1. OpenObligation targets a new obligation ID with null base. Review the title, receivable or borrowing direction, amount, wallet and timestamp. Opening creates one dedicated receivable asset or payable liability. The principal account ID is generated by Finance. A warning or rejection leaves no subaccount. Principal movements are excluded from spending and income.
2. SettleObligation targets the obligation at the version shown in the review. The amount is principal only. Use cash for ordinary transfers or clearedCheck after explicit clearance. A pending check leaves balances and versions unchanged. No pending settlement is uploaded. Reject partial amounts above outstanding. A zero remaining balance yields settled. For repayment only, add fee and interest in separate positive amounts with distinct expense category IDs. The wallet outflow includes both charges. Overflows and unmatched category pairs are rejected.
3. ReverseObligation takes the reviewed obligation version and the entryId of a non-reversed allocation. It offsets every line on the original business date. Reversing any settlement restores the corresponding outstanding principal. Reverse the opening only after undoing all active settlements. This cancels the obligation while preserving history. Raw RecordPrincipal and generic entry correction cannot change dedicated principal or its linked entries.

The replica publishes obligation with title, kind, principalAccountId, amount, outstanding, currency and state. Each immutable obligation_allocation has its own ID, obligationId, entryId, accountId, action, method, amount, fee, interest, obligationVersion and optional reversesId pointing to the reversed entry. Sort by numeric obligationVersion. A missing reply requires receipt lookup and a replica refresh. Do not retry with a new operation ID. A stale allocation requires fresh review.

Apply Finance migration `20261222110525_ObligationHistory` and the runtime grants above before enablement. Withdraw all three command registrations to roll back. Preserve the dedicated-account and correction guards, allocations, projections and receipts. Downgrade refuses existing obligations. [PostgreSQL tests](../server/tests/Hamrah.Integration.Tests/ObligationTests.cs) inject a refusal on the fourth posting and verify rollback. Real accounts and provider integrations are outside these tests.

### Client review and recovery

Open the connected ledger and expand Receivables and loans. Choose a direction and wallet before reviewing principal. For settlement choose cash or a confirmed cleared check and enter only the principal being applied. Review charges separately. Undo active settlements before reversing an opening. A loan payment is not an expense-only installment. Always inspect the reviewed wallet and balance warning before confirming.

Both clients use the existing online confirmation flow. Web waits for advertised commands. Android refreshes its replica to projection 8 without discarding pending intents and checks server support before submission. A matching receipt needs the allocation version, ledger entry, operation and result IDs. Missing evidence is not permission to resend. See [web tests](../web/tests/obligations.test.ts) and [Android tests](../android/app/src/test/kotlin/hamrah/CloudObligationTest.kt). Client and server suites use synthetic records. Live connected device acceptance remains separate.

#### Web recovery evidence

Before dispatch, the web client includes a versioned SHA-256 fingerprint in its existing per-workspace IndexedDB intent. The fingerprint covers the operation, obligation, expected version, direction, wallet, principal, method, fee, interest, reversal target, opening title and repayment charge accounts. A reversal takes its reviewed amounts and method from the selected original allocation. Only the fingerprint and existing correlation metadata persist in the intent. The fingerprint supports comparison and offers no confidentiality guarantee.

Both normal confirmation and receipt recovery reconstruct the same evidence from a unique allocation, its ledger entry and any repayment charge postings. Later changes to outstanding principal do not invalidate historical proof. For example, a receipt identifying the right operation and entry for a reviewed 1,000 IRR loan still fails if the allocation contains 999 IRR. An inconsistent result in the current epoch keeps the pending operation for another read. Older intents without a fingerprint require explicit review. Never resend during recovery. No database or wire migration is needed. On rollback, keep pending operations isolated until verification is available again.

## F4.1 · Savings backed by effective postings

Apply Finance migration `20261222110956_SavingAllocations` after ObligationHistory and refresh the grants above. Workflows resolves the goal through Planning under the existing workspace head lock. Finance uses the same ID as the Planning goal, scoped by workspace. This implements the dictionary's one-to-one binding without a second goal identifier. Only active finance goals with a positive whole IRR target can bind to a cash or bank account. Manual progress stays unavailable.

- Send `BindSavingGoal` with null base, goal ID as entityId and string fields accountId and goalVersion. The target comes from Planning. The initial saving version is 1.
- Send `AllocateSaving` against the current saving version with postingId and signed decimal amount as strings. Use positive debits and negative credits. Allocate once per goal per line. Multiple goals may split a line up to its absolute amount. The workspace lock serializes validation, reversal, allocation and receipt creation. Never grant UPDATE on immutable postings.
- Replica rows `saving_goal` include goalId, accountId, target and signed progress in IRR. Immutable `saving_allocation` rows include savingId, postingId and amount. Rebuild progress by summing signed allocations. No synthetic income, automatic clamping or manual increments. Opening balances, reversed lines and reversal documents cannot receive manual allocations.
- A cancellation or correction offsets every affected allocation on the matching reversal line inside the ledger transaction. Review the replacement and allocate explicitly. The old split may exceed its new capacity. Archived targets still receive compensating reversals.

[PostgreSQL coverage](../server/tests/Hamrah.Integration.Tests/SavingsTests.cs) exercises scope, both signs, concurrent capacity, retries and failure after saving changes but before commit. See [fixture replay](sol/F4.3.md). To roll back, disable new binding and allocation commands while retaining the reversal hook, history and projections. Downgrade refuses existing goals. Client controls for savings are outside this server change.
