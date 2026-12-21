# R3.3 · Android review after cloud restore

Implementation for AC-034, AC-043 and AC-131. Android owns the [scoped queue](60-android-queue.md) and [cloud replica](54-android-sync.md). The [server fixtures](restore-generation.md) establish the recovery protocol. No HTTP, Room, key or guest export schema change.

## Recovery boundary

On a reset or changed epoch, [CloudClient](../android/app/src/main/kotlin/hamrah/sync/CloudClient.kt) stages the snapshot in memory. All pages must match the workspace, schema, generation and nonnegative watermark. A repeating continuation token, competing cursors, invalid final cursor or interrupted page stops replacement. Only the complete image and delivery fences for older proposals are committed together. Resume from its final cursor and consume contiguous deltas before acknowledging. A lost acknowledgement permits another pull.

The existing cloud storage is a Keystore-sealed AtomicFile. Room stores the guest workspace only. Keep the two separate. A failed stage leaves the previous complete cloud image available during an existing session. A new login first clears the previous session's replica. An interruption after committing a complete image but before resolving a receipt leaves the sealed intent available. The next sync starts with receipt lookup, never push. Changing origin, owner or workspace selects a different queue.

## Pending edits

- Unsent older proposals remain stopped, including when a previous epoch identifier reappears. This path does not query receipts for commands that were never submitted.
- [Restore review](../android/app/src/main/kotlin/hamrah/sync/RestoreReview.kt) preserves the in-flight operation ID and requires its original epoch, entity, accepted status, positive revision and matching durable evidence. An old receipt revision cannot advance a new cursor. Direct payments require the operation on the restored entry, matching type, account, amount and opposing line. Due settlement also checks slot and payment linkage. Task commands compare the expected version and projected effect. Missing tasks alone cannot prove trash.
- Missing or inconclusive evidence, including unsupported financial effects, stays inspection-only. Never infer payment from amount alone. A later restore invalidates previously displayed confirmation. The bilingual pending card distinguishes a matching effect from uncertainty and displays a short operation suffix. Immediate actions retain correlation fields and their existing review label without adding raw assistant input. A user must explicitly confirm removal. This clears only the local review, with no ledger mutation, replay or reapply.
```text
Example — two queued expenses share an amount. The first reply is lost. After restore only the first has receipt and ledger evidence. Show “The receipt and restored record match” or “رسید و رکورد بازیابی‌شده مطابقت دارند” for that operation. Keep the second unsent.
```

## Verification and rollback

[Recovery tests](../android/app/src/test/kotlin/hamrah/CloudRecoveryTest.kt) reconstruct client instances over persisted synthetic storage, fail midway through a two-page snapshot, change its watermark, loop a token, recover one payment and hold another. A second owner cannot view or discard the first owner's inspection. The [occurrence case](../android/app/src/test/kotlin/hamrah/CloudClientTest.kt) changes the epoch twice and rejects a stale removal without replay. From Android run the [standard suite](../AGENTS.md). Simulated storage interruption does not verify physical process death, hardware Keystore recovery, low-memory performance or a real disaster restore. Repeat connected acceptance on isolated infrastructure before sign-off.

To pause delivery, disable background sync and stop connected editing. Preserve the existing sealed storage, guest database, operation IDs and key. Resolve outstanding reviews before downgrading. Older clients do not distinguish a matched restored effect from an unresolved one.
