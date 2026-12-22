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
GRANT SELECT ON ALL TABLES IN SCHEMA finance TO hamrah_runtime;
GRANT INSERT ON finance.ledger_account, finance.category, finance.balance_policy TO hamrah_runtime;
GRANT UPDATE ON finance.balance_policy TO hamrah_runtime;
GRANT SELECT, INSERT, UPDATE (version, payment_id, cancelled, due_day, original_day) ON finance.due_slot TO hamrah_runtime;
GRANT EXECUTE ON FUNCTION finance.post_document(jsonb,jsonb) TO hamrah_runtime;
```

Do not grant direct entry or posting writes through inherited privileges or blanket grants. The definer function uses schema-qualified references, a fixed search path and no public execute grant. See [PostgreSQL function security](https://www.postgresql.org/docs/18/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY). Disable connected writes before rollback. Retain the schema, command receipts and pending queues. Rolling down the migration destroys financial history.

## Evidence

[Storage tests](../server/tests/Hamrah.Integration.Tests/LedgerStorageTests.cs) exercise AC-048 and AC-124 with a real database, including an unclosed document, cross-space references, zero, signed bigint maximum, late posts, mutations and the public execute ACL. Verify the actual runtime role separately in staging.

[Command tests](../server/tests/Hamrah.Integration.Tests/LedgerCommandTests.cs) cover the numerical reference cases, fee and receipt failure injection, current versus historical balance, warning review, concurrent corrections and HTTP replication. See AC-045 through AC-049, AC-126, AC-127 and AC-139.
