# S04 · Connected ledger

| Field | Value |
|---|---|
| Owner | Finance module, [command transaction](../server/src/Hamrah.Persistence/Database.cs) and PostgreSQL 18 |
| Dependencies | [S03](42-connected.md), [ledger examples](09-ledger.md), [physical map](31-physical-map.json), D-028 and D-031 |
| Status | Storage implemented. See command coverage below before enabling clients. |

## Storage and invariants

The `InitialLedger` migration follows Access and Planning and precedes Sync. Each document belongs to a workspace. A posting references both a scoped document and a scoped account. Source rows contain IRR only. A financial document has immutable row version 1. Its chain version identifies successive effective replacements. Audit creation uses database transaction time. Original occurrence, zone and business date survive correction.

`finance.post_document(jsonb,jsonb)` inserts an open document, binds every line to it and seals it in the ambient transaction. The database enforces at least two distinct accounts, contiguous lines, positive bigint amounts, equal exact numeric totals, correct local business date and no open document at commit. A reversal must mirror every predecessor line with debit and credit swapped. A replacement needs the corresponding reversal in the same operation. Unique indexes enforce one reversal and one replacement per predecessor. Never edit or delete sealed history.

The policy check uses the **current projected balance** after the entire command, including both halves of a correction. A historical negative day stays visible in reports. That historical day alone cannot block a correction that leaves today's balance nonnegative. This is the implementation choice for D-028. Unknown opening and confirmed zero remain distinct.

## Deployment and rollback

Use a dedicated non-owner web role. Grant access only after migration. Keep schema creation and ownership with the migration role. Replace `hamrah_runtime` with the actual runtime role. The following grants cover Finance only.

```sql
GRANT USAGE ON SCHEMA finance TO hamrah_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA finance TO hamrah_runtime;
GRANT INSERT ON finance.ledger_account, finance.category, finance.balance_policy TO hamrah_runtime;
GRANT UPDATE ON finance.balance_policy TO hamrah_runtime;
GRANT EXECUTE ON FUNCTION finance.post_document(jsonb,jsonb) TO hamrah_runtime;
```

Do not grant direct entry or posting writes through inherited privileges or blanket grants. The definer function uses schema-qualified references, a fixed search path and no public execute grant. See [PostgreSQL function security](https://www.postgresql.org/docs/18/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY). Disable connected writes before rollback. Retain the schema, command receipts and pending queues. Rolling down the migration destroys financial history.

## Evidence

[Storage tests](../server/tests/Hamrah.Integration.Tests/LedgerStorageTests.cs) exercise AC-048 and AC-124 with a real database, including an unclosed document, cross-space references, zero, signed bigint maximum, late posts, mutations and the public execute ACL. Verify the actual runtime role separately in staging.
