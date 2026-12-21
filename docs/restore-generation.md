# R3.1 · Recovery at a cursor boundary or restored generation

Status — synthetic PostgreSQL integration fixtures. Sync owns the stream. Replication authorizes Access and reads Finance and Planning inside the command transaction. Q02, D-054, AC-034, AC-043 and AC-131 apply. See the [sync protocol](08-sync.md), [connected acceptance](53-live.md) and [fixture source](../server/tests/Hamrah.Integration.Tests/RestoreGenerationTests.cs).

## Failure and expected outcome

A device can remember an accepted expense and still be ahead of a restored server. Replaying a second command because the new generation lacks a receipt can duplicate a real payment. The owner needs to see each confirmed expense once and retain unresolved operations for review. A [guest backup](57-portable-backup.md) cannot replace a cloud snapshot or establish payment status.

| Fixture | Intervention | Required observation |
|---|---|---|
| RestoreFloor | Age batches 1 and 3 beyond 180 days while 2 remains recent. | Only 1 compacts. Cursor 1 reads 2, cursor 0 gets 409 sync.snapshot_required. The receipt for 1 survives. |
| RestoreFloor | Acknowledge 2, remove batch 3 while 4 exists, then remove payloads. | Even a one-batch pull fails at the gap. A missing payload also requires a snapshot. Last acknowledged revision stays at 2. A fresh snapshot reaches 4. |
| RestoreGeneration | Rotate the epoch and rewind the head to zero while retaining a committed ledger and receipts. | Old writes fail with 409 sync.epoch_changed. Old cursors and unfinished snapshot tickets require a fresh image. |
| RestoreGeneration | Pause after page one, commit a task, read the final page twice. | Intermediate tokens cannot drive incremental pulls. The repeated page returns identical records at revision zero. The first subsequent pull contains the concurrent task exactly once. |
| RestoreGeneration | Compare two same-amount expenses with distinct identities. Only one exists in the restored image. | Match the old receipt and durable entry by operation and entity. Keep the missing receipt pending. The balance falls by exactly 2,500,000 IRR and recovery creates no revision. |

## Client obligations and limits

Preserve the previous complete replica and original operation IDs until a complete staged image can replace it atomically. Use a final cursor only for that generation and consume contiguous deltas before acknowledging. Never adopt a revision from a receipt. A missing receipt is ambiguous. Check durable scoped effects and withhold automatic resend even if both sources are empty. Mismatched evidence also requires review. Never infer payment identity from amount or timestamp.

The fixture uses an in-memory queue and synthetic missing write to represent an uncertain outcome. It changes the sync head in a disposable database while retaining the testing session. It does not execute PITR, prove revocation after disaster recovery or implement payment replay in [Android](60-android-queue.md) or [web](61-web-queue.md). R2 and cross-device acceptance remain separate.

## Verification and rollback

Use the [dedicated PostgreSQL 18 setup](../AGENTS.md). From server run the following against hamrah_test only.

~~~sh
dotnet test Hamrah.slnx --no-restore
~~~

No runtime, wire or migration change. On failure suspend compaction and automatic retry, retain queues and receipts, and investigate in isolation.
