# A09 and W09 · Preparing guest transfers

**Status** · Shared rules called by both connected clients. [Android](../android/app/src/main/kotlin/hamrah/sync/GuestTransfer.kt) and [web](../web/src/sync/guest-transfer.ts) share a [manifest fixture](../tests/fixtures/cloud/guest-digests.json) with [S07](48-guest-import.md). This code does not start a network request. Guest screens and local storage remain isolated.

## Boundaries for callers

- Read the current owner, target workspace, epoch and revision from authenticated cloud state. Obtain source space and versions from a stable local snapshot. Allocate and retain unique operation IDs before preparing it. Build only explicitly selected supported create commands. Exclude unsupported and private records. Preserve the complete local originals.
- Construct a Kotlin `GuestManifest` or call TypeScript `prepareTransfer`. Only the preview may go to the preview endpoint. Display original local values alongside the returned mappings, with an explicit choice for each source and separate approval for the destination.
- Build the live snapshot again before approval. Pass it to `approve` or `approveTransfer`. A changed owner, epoch, revision, version, operation, value or ordering invalidates approval. Include referenced accounts and categories before their entries. Skipping a required dependency blocks the selection.
- Read status after interrupted requests. `nextChunk` returns the server-requested part with up to 25 creates. Do not send a part pending user approval. Completed means stop, even if the transfer advanced the revision. Reconcile results separately. Never let a cached status override a completed session.
- A crash-safe caller must persist the original reviewed snapshot, approval, terminal state and retry keys under the proper identity. Stop workers when the session changes. Never mark the queue delivered because the server accepted an earlier part. Resume only from authenticated status and a matching current source.

## Evidence and remaining work

[Android tests](../android/app/src/test/kotlin/hamrah/GuestTransferTest.kt) and [web tests](../web/tests/guest-transfer.test.ts) exercise the same canonical digests, dependency checks, retries and identity changes. The fixture includes one Persian task, a wallet, a category and an expense. It has no user data.

The [web account](50-web-connected.md) and [Android account](51-android-connected.md) provide the adapters, sessions, HTTPS transport, persisted approvals and receipt reconciliation. [Live acceptance](53-live.md) covers a lost reply and a same-account merge. Test actual process death, multiple physical devices and a server restore before production. Keep the local-only path available on rollback.
