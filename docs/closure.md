# R1.1 · Cloud closure and recovery evidence

R1.1 design and isolated implementations through R1.4. Access owns S08 with O01/Q02. Decisions D-051 and D-053 through D-057 apply. Acceptance covers AC-117, AC-132 and AC-133. The [live experiment](70-suspension.md) stays disabled. The R1.3 migration is documented in [suspension](70-suspension.md). No production journal or purge job is enabled.

## What the owner can do

The owner can request cloud closure and cancel it within 30 elapsed UTC days. Both clients MUST clearly distinguish three actions. Sign out revokes a session. Delete guest data affects only the selected installation. Cloud closure suspends the entire principal across devices and Telegram. Neither signing in nor signing out cancels closure. Never upload, erase or automatically replay a local queue on any transition.

```text
- English warning — Save this code outside Hamrah. To cancel before the deadline you need both your password and this code. Your guest data stays on this device.
- Persian warning — این کد را بیرون از همراه نگه دارید. برای لغو حذف تا پیش از مهلت تعیین‌شده، هم رمز عبور و هم این کد را لازم دارید. داده‌های مهمان روی این دستگاه می‌ماند.
```

## Proof and serialization

Follow the exact [HTTP contract](20-openapi.json) and [saved-code flow](70-suspension.md), including limits, HTTPS, fresh password, explicit confirmation, secure random code saved before submission, active session and cookie CSRF protection. No Telegram command, support override or email-only cancellation. Never log the code or place it in queues, URLs or backups. Existing username and eligible verified-email paths remain distinct.

Access serializes transitions under the principal lock before locking sessions, pairs and challenges. Read trusted UTC after acquiring the lock. Bind the one-use challenge digest to the closing principal and rotated stamp. On closure revoke every session and grant, fence sync, Telegram, background work and provider dispatch immediately. Reject competing or stale proofs. Return 202 only after durable reconciliation. A lost response requires explicit recovery with the saved code. Never blindly repeat close.

Cancellation requires the same closing cycle, password, matching identifier and unused valid code. Consume it once strictly before both challenge expiry and closed_at + 2,592,000 seconds. Early challenge expiry cannot accelerate erasure. Serialize the decision before releasing the lock. Rotate the stamp again, invalidate old tokens, prohibit revival of old jobs or Telegram authorizations and require fresh sign-in and explicit relinking. Return 204 without a session. Preserve this route if creation is disabled. A cancelled cycle cannot authorize a purge, even after a later close with a new cycle ID.

## Independent record and restore fence

The [contract](closure.json) lists the only allowed journal payload fields. Sequence is globally monotonic, operationId is unique per logical transition, cycleId identifies one suspension and may be absent for standalone session revocations. Record an opaque principal UUID, event version, kind, trusted UTC instant, increasing revocation epoch and optionally a revoked session UUID. No username, email, password, code digest, IP, chat subject, text, payment details or raw request. These identifiers remain sensitive. Restrict read access to recovery, encrypt storage and backups, and separate append credentials from retention administration.

1. Use an independently replicated, append-only store outside the database restore domain. Require authenticated integrity and an independently durable high-water mark with a verified checkpoint and continuous sequence through that mark. Fence writers during restore. Never trust a head supplied by the restored database.
2. Serialize intent by expected epoch and cycle under the principal lock. Durably append a prepare fence before committing a local mutation, then append the matching outcome after commit. All access and dispatch paths must honor the fence and reject stale grants. Recheck before any external send. The external journal cannot participate in the PostgreSQL transaction. Any uncertain write or missing outcome keeps the principal blocked pending reconciliation. Never infer cancellation from a missing row. Deduplicate identical operation and phase pairs and quarantine conflicting duplicates. A prepared cancellation with a timely verified proof must be resolved before permitting purge.
3. In isolation stop reads, writes and deliveries. Missing, stale, corrupt, incomplete or divergent evidence blocks reopening. Fold verified events in sequence from the trusted checkpoint. Revoke sessions even if a later cancel exists. Reapply close to an older active row. If the restored challenge or credential version is unavailable, keep access blocked for controlled recovery. Never synthesize proof or resurrect stale credentials. A verified cancellation permits fresh authentication only after identity reconciliation. Never create an absent user from journal data.
4. Replay purge decisions against restored personal rows, even when the journal already records completion. Verify absence independently. Resolve uncertain financial effects before replay. Rotate restore generation, invalidate all prior sessions, tickets and leases and verify [physical invariants](30-physical-design.md) before reopening. A missing principal or scope discrepancy requires verification against authoritative ownership evidence.
5. Keep minimal evidence through every open window, unfinished operation and restorable pre-decision image. The encrypted 14-day recovery window includes supporting base backups and WAL that can outlive day 14. Compact only after verified retirement of all affected chains, replicas and restore copies and a verified successor checkpoint. Remove expired personal identifiers. Never use a wall-clock TTL alone.

## Erasure ownership

The inventory in [closure.json](closure.json) covers the physical design and current mapped tables. Names indicate scope, not SQL order. Access locks and verifies exclusive personal ownership under the same transaction. Stop on unknown dependencies, shared workspaces or contradictory membership. Restrict every lookup by principal or verified workspace and composite ID. No broad cascades. Each module writes its own tables through a shared PostgreSQL transaction coordinated by one workflow.

| Owner | Required action |
|---|---|
| Delivery and host | Invalidate leases, drop pending reminders, updates, retries and dead letters. Fence in-flight handlers. Purge caches and search projections. |
| Sync | Remove payloads, receipts, cursors, snapshots, history and tombstones before heads. Ordinary 180-day change retention cannot restore an erased account. |
| Assistant | Cancel model and speech work, remove temporary objects, attachment copies, drafts and captures before conversations. Preserve the existing one-hour maximum for abandoned audio. |
| Planning | Remove reminders, links, occurrences, trash, notes, habits and focus records including private text. No extra trash window. |
| Finance | Remove settlements and dependent postings with their entire scoped ledger, only through a reviewed erasure path. Keep ordinary immutability and balance protections intact. Abort if deletion cannot satisfy constraints. |
| Billing | Remove personal entitlement and usage history. Preserve shared catalog rows. Resolve provider obligations before activation. |
| Access | Invalidate [Telegram pairs](92-telegram.md), grants, challenges, identities, guest import mappings, devices and memberships. Remove personal workspaces and user last. Guest originals remain local. |

At or after the deadline, lock again and verify the same uncancelled cycle. Record purge intent before effects. Gate retries by principal, cycle and operation. Roll back partial relational work. Keep recoverable, access-restricted object cleanup references until confirmed removed. Retry missing objects as successful absence. Verify from a separate connection before recording completion. Never restore content to roll back a purge.

Offline replicas cannot be remotely wiped. Stop account access on reconnect and isolate pending edits. Downloads, personal backups, prior Telegram messages, provider copies and already delivered notifications remain outside server erasure guarantees. Request supported provider deletions and track unresolved obligations separately. Cloud data is server-readable under authorized access per [security design](26-security-design.md).

## Verification and release

Run `python docs/check_closure.py` and `python tools/specs/check.py`. The synthetic traces assume a restored active row with revoked sessions. They check a pre-close image, loss of evidence, invalid proof, cancellation just before expiry, exact cutoff, interrupted erasure and repeated purge. The inventory test compares declared owners with the design and EF snapshots. These checks do not exercise PostgreSQL, actual credentials, concurrent processes or backup storage.

R1.2 owns client warnings, R1.3 owns durable evidence and race tests, R1.4 owns the disabled worker. Owner erasure review and the R2 recovery drill precede activation. Pending decisions include independent storage selection, recovery for lost proof and provider retention obligations. Roll back by disabling creation and purge while preserving cancellation and evidence. Monitor aggregate incomplete operations, journal lag and cleanup failures without personal payloads.

## R1.3 · Isolated implementation

[ClosureFence](../server/src/Modules/Hamrah.Access/Features/Closure/ClosureFence.cs) stages one transition per command. Lock the owner first. Read the verified head, check epoch, state, operation and cycle, then append prepare.close, prepare.cancel or prepare.revoke. Access stores the next epoch and operation with the local mutation. [CommandTransaction](../server/src/Hamrah.Persistence/Database.cs) calls the scoped observer after PostgreSQL commits. A failed observer does not undo that commit. The pending prepare rejects new grants and dispatch until an independent reconciliation call verifies the committed marker. A prepare that precedes a failed transaction is deliberately left in quarantine.

Use a fresh service scope for each IClosureRecovery call. Reconcile under isolation using the opaque principal ID. Repeating an already reconciled outcome is safe. For a committed close and an older database image, reapply exclusion, rotate the stamp and discard Telegram links. Do not recreate the missing challenge. Restored revocations or cancellations lacking an exact marker stay blocked for controlled identity reconciliation. Missing users stay missing. A queue owner must carry the original revocation epoch and call CanDispatch immediately before work. Never issue an old job a new epoch. No new scheduler or provider integration is introduced here.

The [fixture journal](../server/src/Modules/Hamrah.Access/Features/Closure/ClosureJournal.cs) uses a single writer outside the disposable PostgreSQL cluster. Its envelope authenticates a chain of strictly ordered versioned records and its separately flushed checkpoint matches the tail. Operations deduplicate by ID and phase. A gap, changed record, conflicting duplicate, missing checkpoint or crash between writes prevents automatic recovery. Only a new empty fixture may bootstrap files. Do not turn this adapter into production storage. The test key is ephemeral, files are synthetic, verification scans the full stream and a single local machine cannot guarantee independent replication, key custody, protection from simultaneous rollback of both files or retention. These are explicit deployment gates alongside R2. Restoration must keep writers and outbound work fenced until the operator verifies the external checkpoint independently.

[PostgreSQL evidence tests](../server/tests/Hamrah.Integration.Tests/Retention/ClosureEvidenceTests.cs) simulate failure on both sides of commit, restart, duplicate and conflicting writes, a missing middle and truncated tail, pre-close restoration, stale jobs, scoped logout, Telegram removal and failed credential revival. The existing [suspension cases](../server/tests/Hamrah.Integration.Tests/Retention/SuspensionTests.cs) cover racing cancellation and expiry. Run these with MiniLaunch and the full repository checks. They use no live principal or provider.

## R1.4 · Isolated account erasure

[ErasureWorker](../server/src/Hamrah.Host/ErasureWorker.cs) is an explicit test entry point. The application does not register it as a hosted service, map an endpoint, accept a purge flag or provision a journal. The worker refuses databases other than the disposable `hamrah_test`. No client can trigger this worker. The [client controls](closure-clients.md) only exercise suspension and cancellation.

1. Stream one ordered snapshot of pending verification work and elapsed closures. Limit each sweep to 1 through 100 successful verifications. Recheck principal, cycle, state, time and independent evidence under the transaction locks. The deadline is inclusive for erasure and exclusive for cancellation. Early challenge expiry does not move the deadline. Reject historical shared ownership, conflicting guest mappings and ambiguous recovery state.
2. Append a minimal prepare record before deletion. A retry reuses its operation and cycle. An Access worklist holds the workspace IDs until verification. Each participating module checks the scoped authorization and deletes its own dependents in the shared transaction. A mismatch or error aborts the transaction. Access removes the personal workspace and user last.
3. Reopen through a separate connection and transaction. Verify absence across all five modules. Append completion only after verification, then retire temporary work. A lost completion is retried using the worklist. Preserve unresolved evidence and stop on a conflicting checkpoint. A repeated completed operation returns success without recreating a user.
4. Only the minimal recovery record remains in the external fixture. Production compaction must wait for verified expiry of **all** affected restore chains under the 14-day recovery policy. Local fixtures do not establish remote retention, backup retirement, offline device deletion or provider deletion. Pre-migration challenge digests with no owner ID must expire and be swept separately. No guessed owner matching is allowed.

### Isolation between principals

The scan uses a dedicated scope. Each candidate gets fresh work and verification scopes. A missing or mismatched cycle and pending close or cancellation evidence leave that owner blocked until reconciliation. The worker keeps scanning the snapshot. If the locked ownership checks find conflicting memberships, workspace types or guest mappings, the transaction rolls back before preparing deletion. An explicit single-owner run still returns `closure.quarantine`. A sweep records only an aggregate warning count for ambiguous ownership and continues to the next candidate. Even `Sweep(1)` can reach a later eligible owner. A new sweep rechecks every outstanding candidate from the beginning.

A corrupt journal checkpoint, an inconsistent prepared purge, a database or verification error, and cancellation still interrupt the sweep. The worker never treats these as a local ownership conflict. Earlier independent commits retain their evidence. Current uncommitted changes roll back and pending verification work remains available for retry.

### Migration and isolation

Apply Access `20261222133107_ClosureWork` before Finance `20261222133204_ScopedErasure`. Keep the migration owner distinct from web and future worker roles. The function owner needs access to `access.permit_erasure`. The ordinary API role must have no privileges on `access.closure_work` or `finance.erasure_scope` and no execute privilege on either erasure function. Exclude these tables from broad grants. Do not assign operational erasure privileges in this release. The SQL-only Finance scope exists only during the authorized function call. Ordinary updates and direct deletion of sealed entries and postings remain forbidden.

Run the [PostgreSQL tests](../server/tests/Hamrah.Integration.Tests/Retention/ErasureWorkerTests.cs) in two clean synthetic databases using the [repository verification procedure](../AGENTS.md). Use the filter `FullyQualifiedName~ErasureWorker` for repeated boundary checks. Verify the last-row failure, journal interruption, different owner, stale cycle, shared membership, unauthorized ledger deletion and exact cutoff. Reproduce the mixed ownership case with a corrupt checkpoint first, then restore the synthetic ledger. Confirm the first owner stays blocked, the next is erased and a repeat sweep returns zero. Run `python docs/check_closure.py` to compare the [inventory](closure.json) with migrations.

Rollback stops new sweeps while preserving evidence, the worklist and the cancellation route. Never downgrade a pending worklist, remove the Access authorization before dependent Finance functions or restore purged content. Live activation requires owner review, the R2 recovery exercise, a verified production journal and review of every external storage and delivery adapter.
