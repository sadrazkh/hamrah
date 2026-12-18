# Domain model and aggregate invariants

**Status** — Target model spanning local and connected storage. The dictionary and owner map define its structured vocabulary.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Identity and boundaries

An installation can own a local workspace before a cloud user exists. Keep local permissions and chosen storage separate from cloud membership. An authenticated user may have multiple verified identities, devices and sessions. Explicit linking is required. A personal workspace has exactly one active owner in v1. Scope references by workspace even when an ID looks globally unique. A guest import is a previewed, mapped and resumable operation. Never overwrite an existing account automatically.

## Finance and obligations

The account class controls normal balance. A category references an expense or income account, a payment method references an asset or liability, and a posting references only a ledger account. Distinguish opening state, policy and actual balance. Apply the [ledger rules](09-ledger.md) for all corrections, fees and splits. Budgets project posted activity in a defined period. Saving targets and anticipated costs remain separate from postings.

People, claims, liabilities, loans, checks and rent may create expected dues. Generate a due once per schedule slot. A settlement applies part or all of an actual posted payment to eligible dues in the same space. Check remaining principal under lock and reverse allocations with their posting. Derive outstanding amounts from effective allocations. Never classify borrowed principal, lending or principal repayment as income or spending. Cash flow and expense reporting answer different questions.

## Planning and private content

A task defines intent. An occurrence owns one scheduled instance, completion and exceptions. Use one stable slot for a one-off task. Store the intended local date, time, time zone and calendar separately. A date-only item stays date-only. Preserve the requested day when clamping, skipping or overriding short months. Apply changes to one instance, future instances or the series explicitly and deduplicate regeneration. Locked events and completed work cannot move implicitly.

A schedule proposal captures the calendar version, eligible intervals, affected items and unallocated duration. Revalidate deadlines, overlap and locks at approval. Present stale alternatives again. Recurrence, occurrence, reminder and any eventual payment have different identities.

Projects group tasks, goals track progress, habits record check-ins and focus sessions track time. A journal entry is private content, not assistant memory. Hide modules without destroying their histories. Opt-in sync includes notes and journals. Third-party interpretation needs separate authorization.

## Assistant, delivery and billing

One capture may produce several versioned proposals. Retain the source instant and zone across edits. A correction invalidates stale confirmations, preserves unrelated fields and consumes only selected items. Durable consumption links the source item and resulting entity. Verify polymorphic targets by kind and workspace. User-editable aliases and preferences are distinct from inference history. Attachment extraction is deferred.

The device queue, authoritative receipt, change batch and delivery outbox have different scopes. Use a stable operation ID for retries, immutable revisions within an epoch and independent notification deduplication. Retain recoverable deletions and minimal tombstones on separate schedules. Billing entitlements belong to the account, follow it across authorized channels and never create entries in its personal ledger.

## Acceptance criteria

| ID | Trigger and required outcome |
|---|---|
| AC-051 | Offline guest purchase succeeds with a local root and no cloud identity or upload. |
| AC-052 | Reject an entry in space A referencing an account in B. |
| AC-053 | Toggle 250,000 toman to 2,500,000 IRR and back without rounding or mutation. |
| AC-054 | An uninitialized account warns. A separately blocked negative account cannot be overridden. |
| AC-055 | Correct yesterday's expense today from 250,000 to 280,000. Yesterday's total changes and today's audit event remains. |
| AC-056 | Reject zero-line documents and discrepancies of even one rial. |
| AC-057 | Generate rent, check or installment twice without payment. One due exists and no posting. |
| AC-058 | Settle the same installment in a bot and on an offline device. Reject the obsolete second effect. |
| AC-059 | Day 31 clamps in a shorter month and returns to day 31 where available. |
| AC-060 | Lock a block after scheduling. Reject the stale proposal without moving it. |
| AC-061 | Correct one amount in a two-command message. Reject stale confirmation and preserve the other request. |
| AC-062 | With journal sync enabled and external processing off, synchronize only to the authorized account. |
| AC-063 | Change arrives before response after a commit. Match it without double counting. |
| AC-064 | One entitlement applies to two installations and Telegram for the same user. A second account on that device inherits nothing. |

## Related artifacts

- [13-erd.html](13-erd.html)
- [12-dictionary.md](12-dictionary.md)
- [14-schema.json](14-schema.json)
- [08-sync.md](08-sync.md)

## Technical references

- [www.postgresql.org — indexes partial](https://www.postgresql.org/docs/18/indexes-partial.html)
- [www.postgresql.org — ddl constraints](https://www.postgresql.org/docs/18/ddl-constraints.html)
- [www.postgresql.org — sql createtrigger](https://www.postgresql.org/docs/18/sql-createtrigger.html)
- [www.postgresql.org — datatype datetime](https://www.postgresql.org/docs/18/datatype-datetime.html)
- [www.sqlite.org — foreignkeys](https://www.sqlite.org/foreignkeys.html)
