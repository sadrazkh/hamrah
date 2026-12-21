# P1.1 · Private writing replication

**Status** — Pre-migration contract and executable reference model. No live endpoint, migration, capability advertisement or transfer change. Planning owns the aggregate. Workflows owns the transaction with Access and Sync under the [workspace lock](08-sync.md). Applies to S05, D-026, D-043, D-053, AC-062, AC-098 and AC-103.

## Outcome and privacy

Guest writing stays on the installation. Signing in leaves it there. A future reviewed transfer assigns stable item IDs once and preserves dates, tags, visibility and check states. A conflict presents all heads in a private editor. The owner can copy text and submit a reviewed result. A stale resolution preserves all heads and the unsent draft.

The server can read connected content under the current storage policy. On every read, replay and write, verify active identity, device, membership, epoch and sync grant against the target workspace before lookup. Expose writing only to its owner. No cross-workspace existence signal. Default Today, Telegram, assistant input and external processors receive no writing. An explicit private journal request requires a separately authorized route. Hidden is a display preference.

## Contract

The [command schema](100-writing.schema.json) extends the existing schema 1 command envelope. The [fixture](../tests/fixtures/writing.json) shows the required capability subset. Require authenticated capabilities with writingVersion 1 and every listed command before sending. Absence disables exchange while retaining drafts. Do not mix unknown writing records into older pull streams. Gate activation on a compatible private projection and cursor recovery path. Guest import is separately negotiated.

- Key by workspace and entity UUID. Create only with null base, never reusing retired IDs. A null day means note, otherwise a date-only journal. Validate civil dates, unique item IDs, positive signed bigint versions and guest field limits including UTF-16 lengths. Checklist order is creation order. V1 supports toggling existing items. Structural edits need a later contract.
- Create at version 1. Each successful mutation increases the aggregate version once. Each check sets an explicit boolean against its own item version starting at 1. A changed sibling cannot invalidate that check. Reject unknown, future or pre-restore bases. A stale edit within the current lifecycle adds a competing content head. With multiple heads every edit adds a head. Resolve only at the exact reviewed aggregate version, replacing all heads atomically. No automatic text merge.
- Exact-version trash hides every head and item. Only exact-version restore or confirmed purge can modify trash. Restore strictly before 30 elapsed UTC days from server deletion and advance the minimum accepted base to the restored version. At the deadline deny access even before cleanup. Purge or expiry removes all private fields and versions of text, retaining only workspace, ID, version and deletion metadata. Never allow recreation after cursor retention expires. Account closure and backup expiry have separate policies.
- Bind operation ID to authenticated actor, workspace and canonical command digest. A retry returns the prior metadata result even after purge, without replaying writes. Reject changed content under that ID. Transactionally store private heads, item checks, body-free receipts and ordered invalidations. Only an authorized private read may return content. Never copy titles, text, tags, dates or checklist labels into ordinary change history, logs, traces, exceptions, receipts or tombstones.
- Fixture outcomes are domain labels. conflictSaved is committed with review required. stale, gone and operationMismatch leave drafts available for review. denied prevents disclosure. The fixture clock is elapsed seconds from first trash, default zero. The test digest assumes consistent field order. Production must use the existing canonical request binding.

## Acceptance and rollout

Run the [reference replay](../server/tests/Hamrah.Architecture.Tests/WritingContract.cs) with the architecture suite. The four traces cover competing bilingual edits, duplicate delivery, changed operation, stale resolution, denied reads, independent checks, restore one second before expiry, exact expiry and early purge followed by stale edits and create retries. Validate each command against Draft 2020-12 with format checks.

Before enabling P1.3 exchange, implement the Planning migration and ownership maps, transactional authorization and retention, private registered reads, reviewed transfer, client compatibility and end-to-end replay on PostgreSQL including rollback and recovery. The in-memory oracle does not establish database isolation, durable deletion or logging behavior of a running host. To roll back, stop advertising and accepting writing commands while preserving protected heads, markers and unsent drafts.
