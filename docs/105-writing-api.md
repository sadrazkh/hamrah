# P1.4 · Authorized private writing exchange

Server contract 0.21.0 under D-026, D-042, D-043 and AC-146. See [storage and retention](104-writing-storage.md), [wire schemas](20-openapi.json), [authorization](27-access-policy.json) and [lifecycle examples](../tests/fixtures/writing.json). This adds no automatic guest import. P1.3 owns client activation.

## Sync

After an authenticated capabilities read, require writingVersion 1 and all seven writing commands. Set writingVersion to 1 in the push envelope alongside schemaVersion 1. Without this opt-in the HTTP controller rejects a writing batch before dispatch. Ordinary commands need no change. The workspace owner and active session are checked in every transaction. Reuse an operation ID only with the same command. Reordering keys in a content object preserves the digest. Changing a checklist order changes it.

Use GET /v1/sync/writing with workspaceId, epoch and writingVersion=1. The first page returns epoch, decimal revision, at most ten items and nextAfter. While nextAfter is non-null send it as after with the original revision. Compare the epoch and revision across pages and publish only a complete private image. A 409 requires restarting at the first page. Preserve unsent edits, including both sides of any conflict. Revalidate expiry independently at the trash deadline. Do not retain private content in the HTTP cache, diagnostics or ordinary sync storage.

Each accepted mutation adds one ordered writing_revision marker containing only identity, version and refresh=true. Older Android clients ignore this kind. Web can retain the marker without receiving content. On a marker, new snapshot, reconnect or foreground entry reconcile through the private read. A snapshot of the ordinary stream alone cannot establish that writing was deleted. After an accepted edit, read the current heads and present any conflict for explicit resolution. Reject stale resolutions. The server may read private content. No writing is exposed to Telegram, reports or assistant input by this contract.

## Transfer

Require guestImport.kinds to include note and journal. Follow the [existing review flow](48-guest-import.md) with includePrivate=true and writingVersion=1 in preview. The review digest binds this selection, actor, destination head, expiry and mappings. No private text belongs in the manifest. For each selected source use writing.create with the reviewed digest and source UUID. A note requires an explicit null day and a journal a valid date. Any existing or permanently retired ID or previous source link requires review. No automatic linking or overwrite.

All private creates must fit the final part, at most 25 commands and 262144 request bytes including envelope. Split larger selections into separately reviewed imports. Private payloads never enter staging. A malformed sibling aborts the whole final transaction. Retry only the identical part after an unknown result. A changed destination or expired review needs fresh consent. A successful response leaves the original installation unchanged.

## Acceptance and rollback

[Transfer and HTTP tests](../server/tests/Hamrah.Integration.Tests/WritingTransferTests.cs) exercise explicit consent, wrong version, rollback, stale approval, replay, owner checks, read restart and exclusion of bodies from receipts and public changes. Local evidence on disposable PostgreSQL 18.4 covers 139 integration and four architecture tests. After adding a row lock for restore versus expiry, all six focused writing tests passed again in Release. The 43 conformance tests include version opt-in and body-free retired records. Apply the additive Planning migration before starting the host. For rollback stop accepting writing traffic, keep the table and protected drafts, and return to the previous compatible host. Do not run a destructive downgrade.
