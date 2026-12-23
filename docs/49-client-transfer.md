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

## F2.2 · Payment plans

Keep payment schedules unchecked until selected. A paid occurrence needs its original purchase in the reviewed set. Select the expense, wallet and category or link their reviewed duplicates. Never replace a missing expense by posting a new one. A corrected or incomplete plan must stay local. On web the plan control requires the server's due_plan kind. Android checks the same capability before preparing a plan.

One due_plan maps the plan ID to itself. All slot IDs remain unchanged. Review in occurrence number order, including cancelled dates. Derive the [repeat calendar](81-payment-review.md) from the saved dates, Gregorian first, and add calendar persian only when needed. The [server format](48-guest-import.md) binds every date, status and paid link to the digest. Plans follow purchases. Use ten creates per chunk whenever the manifest includes plans, even when skipping a plan in merge. Other ordinary transfers keep 25. On a lost response check status and fetch every creation receipt. For plans compare ordered slot IDs with the refreshed plan and preserve original paid links. Leave the local job pending on inconsistent evidence. Roll back by withholding the kind and retaining jobs, receipts and local data.

The [browser fixture](../web/e2e/guest-plan-live.mjs) runs with a local Hamrah.ClientFixture and a built web client via `node e2e/guest-plan-live.mjs` from web. For [Android](../android/app/src/test/kotlin/hamrah/LiveConnectionTest.kt) run LiveConnectionTest with HAMRAH_FIXTURE set to its temporary directory, HAMRAH_PLAN_IMPORT=1 and HAMRAH_VERIFY_WEB unset. Use fresh synthetic accounts. Both cases drop the actual successful final response and reopen before reconciliation.
