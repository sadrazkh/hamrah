# PostgreSQL 18 storage and recovery specification

**Status** — Target physical model. See [connected delivery](42-connected.md) for the tested Access, Planning and Sync migrations and [S04](43-finance.md) for Finance.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Inventory and ownership

The logical model defines 73 tables including 7 device-only tables. Add 10 Identity support tables and 3 replication tables to the 66 server-side entities for 79 target server tables. [The physical map](31-physical-map.json) defines stage, columns, requiredness, workspace keys, foreign keys, candidate indexes and owner rules. Keep global server G, scoped server S, root R, replicable W and installation L separate. Only explicitly allowed projections of R and W are eligible for transfer.

Each module owns its schema and `__ef_migrations_history`. Access owns accounts, verified identities, sessions, workspaces, membership and imports. Finance owns the ledger and obligations. Planning owns calendars and personal records. Assistant owns captures and proposals. Sync owns history, cursors, snapshots and receipts. Delivery owns inbound deduplication and outbox jobs. Billing owns service usage and plans.

## Data types and constraints

- Generate UUIDv7 in clients and server, accept UUIDv4 and validate IDs independently of clocks. Use `id` for a workspace root and `(workspace_id,id)` for scoped records. Use the same workspace in composite FKs. Only optional target IDs may be null. Validate typed polymorphic references explicitly. Avoid implicit cascading erasure.
- Map signed 64-bit integer IRR and version values to exact client types and decimal strings on the wire. Positive posting amounts only. Bound decimals for nonfinancial measures. Use UTC instants, named zones, local dates and optional civil times. Keep display-calendar conversion separate.
- Keep stable relational columns for identity, ownership, amounts, status and searchable keys. Use versioned, size-limited JSONB for flexible content. Exclude secrets, raw SMS, recordings and reusable public file links.
- Use explicit per-record version concurrency tokens. Reissue a higher version on restoration. Never substitute database transaction IDs or timestamps for the protocol version.
- Map Identity user schema v3 to `access.app_user` with one Guid, unique normalized username and partial uniqueness for non-null normalized email. Use provider and subject as external identity key plus unique internal ID. Verify ownership before reuse. Store passkey credential ID as bytes with a target length of 1–1023 and structured public data. Keep session, refresh grant, challenge, recovery, consent, audit and closure data separate from user tokens.
- Require exactly one active owner and one sync head for a live space at commit. A device and its session must share a user. For delivery claims validate the active lease. For ledger writes restrict direct DML, validate line scope and balance at closure, protect immutable entries, unique reversal and replacement chains and partial settlements under lock.

## Index and query plan

Use partial uniqueness for active ownership and non-null normalized email. Index foreign-key lookups. Cover active occurrences by workspace, planned date, time and ID with null times last. Restrict duplicates by task and stable slot. Index financial activity by space, business date and kind, postings by account and document, draft use by item, receipts by operation, batches by epoch and revision, pending jobs by due time and lease. Verify actual plans and cardinalities before adding speculative indexes.

## Atomicity and change trace

For ordinary writes use Read Committed with explicit locks. Recheck account, membership, device and session before locking workspace heads in deterministic order. Validate baselines and idempotency again after acquiring locks. Attach each context to the same connection and transaction. Allocate a revision only inside the protected transaction. Persist domain rows, item uses, authorized changes, receipt and delivery intent together.

Use Repeatable Read or a staged equivalent for consistent initial snapshots. Record revision and epoch. Never hold an open transaction waiting for a mobile client to request the next page. Bind short-lived tickets to membership and expire invalid snapshots. Store ordered descriptors separately from erasable exact-version payloads. Validate whole batches before advancing a local cursor.

| Revision | Expected state in [the reference trace](32-physical-path.json) |
|---|---|
| 80 | Existing user, workspace and baseline. |
| 81 | Capture and two suggestions. Amount unresolved. No posting. |
| 82 | Only the purchase proposal advances to version two. |
| 83 | Two uses, one purchase with 2,500,000 IRR on each side, one task, one occurrence, two history events and one batch. |
| 84 | Reverse 2,500,000 and replace with 2,800,000 on the original business date. Preserve the later audit time. |
| 85 | Trash task and occurrence, advance calendar version. Three documents and six lines remain, net 2,800,000. |

Replaying the confirmation returns receipt 83 without restoring removed work. After purge the old payload must not recreate it. Preserve unrelated financial effects in the same batch.

## Migration and recovery plan

Build Access before the Sync head and deferred cross-schema guards. Add domain owners, foreign keys and restricted commands in dependency order. Deploy tolerant readers before new writers and backfill in bounded chunks. Exercise installation, upgrades and historical queues. Remove obsolete structures only after compatibility and recovery review. Keep schema changes out of the web runtime role.

Trash tasks and notes for 30 days or until earlier purge. Retain minimal change and deletion metadata for 180 days. A cursor at the retained floor is valid. An older one requires snapshot recovery while preserving pending commands. Suspend a verified closing account immediately, allow 30 days to cancel, then purge active records and let backups age out. Maintain independent recovery safeguards.

Target encrypted daily base backups plus continuous WAL archiving to isolated storage. Preserve the complete chain for a 14-day recovery window. Alert on archive lag at ten minutes and record a breach at fifteen. Target RPO 15 minutes and RTO four hours. Restore in isolation, hold writes and outbound delivery, check migrations and financial invariants, reconcile deletion and revocation decisions, rotate epochs and invalidate stale tickets before reopening. Treat objectives as unverified until rehearsed on representative volumes.

## Acceptance criteria

| ID | Trigger and required outcome |
|---|---|
| AC-119 | Clean install and upgrade produce equivalent schema with independent histories and no client-only tables. |
| AC-120 | Allow multiple null emails, reject duplicate normalized non-null addresses and attach a passkey without another user. |
| AC-121 | A credential or external identity has only one owner. A revoked link cannot authenticate. |
| AC-122 | Accept UUIDv4 and UUIDv7 while a clock goes backward. Reject invalid or cross-space references. |
| AC-123 | Reject loss of the final active owner and concurrent creation of two active owners. |
| AC-124 | Reject zero amounts, one-sided documents, late lines and unbalanced closure. |
| AC-125 | Web and bot submit different keys for one approval. Consume each selected item once. |
| AC-126 | Concurrent corrections have one effective successor chain. |
| AC-127 | Crash after writing ledger rows before the receipt. No partial data survives. |
| AC-128 | Crash after commit and replay. Recover the original receipt without duplicate effects. |
| AC-129 | Reject incomplete or unauthorized changes without advancing the cursor. |
| AC-130 | Purge one task in a shared batch. Remove its content and preserve unrelated financial effects. |
| AC-131 | At the retention floor incremental pull succeeds. One revision earlier forces snapshot recovery. |
| AC-132 | Cancellation within the closure window restores permitted access. After expiry it cannot reverse a purge. |
| AC-133 | Restore before deletion or revocation with uncertain payments. Reconcile external decisions and block blind replay. |
| AC-134 | Restore both oldest and latest supported points on realistic volumes. Record loss and recovery times. |

## Related artifacts

- [29-physical-options.md](29-physical-options.md)
- [33-database.html](33-database.html)
- [14-schema.json](14-schema.json)
- [17-module-map.json](17-module-map.json)
- [26-security-design.md](26-security-design.md)
- [20-openapi.json](20-openapi.json)
- [23-examples.json](23-examples.json)
