# P1.4 · Private writing storage

**Status** — Server implementation of the [writing lifecycle](100-writing.md). Applies to S05, D-026, D-043, D-053, AC-062, AC-098 and AC-103. Android and web editors for connected spaces remain separate delivery work.

## Ownership and physical mapping

The [owner map](17-module-map.json) and [account erasure inventory](closure.json) assign `planning.note` exclusively to Planning. Workflows owns the shared transaction. Access authorizes the active owner and Sync locks the workspace head before Planning is invoked. The [logical dictionary](12-dictionary.md) and [target physical map](31-physical-map.json) describe a larger normalized design. For this release the [migration](../server/src/Modules/Hamrah.Planning/Migrations/20261221133239_PrivateWriting.cs) implements the following aggregate.

| Field | Physical representation and invariant |
|---|---|
| workspace_id, id | UUID composite primary key. Always constrain ownership by workspace, including retired ID checks. |
| version | Positive bigint concurrency token. Increases on committed changes and permanent retirement. |
| minimum_base | Positive bigint no greater than version. On restore becomes the restored version, invalidating all earlier unsent edits and toggles. |
| deleted_at | Nullable UTC timestamptz. An index covers unpurged trash. |
| bundle | Nullable jsonb. A null value requires a deletion time. Holds private content heads and ordered checklist items. |

A head contains title, body, date or null, tags and visibility. A non-null civil date identifies a journal. Checklist items share the aggregate and carry stable UUIDs and independent versions. Separate tag and checklist tables, project association and mood are outside this migration. Any later normalization must preserve all heads and item versions. This server can read protected content. Use encrypted disks and backups, restricted access and no sensitive-data SQL logging.

## Rules and limits

- Each successful write emits only a writing revision refresh marker in the ordinary delta. The public snapshot contains no writing. Refresh the dedicated owner projection on connect, resume and marker receipt. Fetch at most ten records per private page in UUID order. An invalidated page series must be restarted before replacing local state.
- Read active heads only on the dedicated projection. Trash and retirement return metadata without a title, body, tags, journal day or checklist. The owner can restore and then review retained conflicts. Trashed and retired IDs remain unavailable for new records or reviewed imports.
- Preserve up to sixteen competing content heads per record. At capacity refuse an additional conflicting edit with `writing.review_required`. Keep that draft locally and resolve against the exact aggregate version before resubmitting. A matching checklist item version remains usable despite edits to siblings. No successful check or edit changes the planning calendar.
- Explicit purge clears the bundle in the write transaction. At exactly 30 elapsed UTC days reads treat trash as permanently retired and writes return `writing.gone`. The existing startup and hourly sweeper clears expired bundles and increments their version. This cleanup needs no second user command. It emits no ordinary batch. Clients must independently stop offering restore at expiry and reconcile on foreground. Backups have their own retention window.

## Delivery and verification

Run the Planning migration before enabling access. Grant the runtime role SELECT, INSERT and UPDATE on the new table through the existing deployment procedure. Restrict destructive erasure to the authorized operator path. Pause writing on rollback and retain the additive table, tombstones, receipts and client drafts. Running the down migration destroys private data.

The [PostgreSQL tests](../server/tests/Hamrah.Integration.Tests/WritingTests.cs) cover competing content, retries, independently versioned checks, stale resolution, authorization, ordinary projections, receipt redaction, trash, restore, purge and expiry. Run the server suite against a disposable PostgreSQL 18 database as documented in [AGENTS](../AGENTS.md). Operator deployment, backup erasure verification and device behavior need separate evidence.
