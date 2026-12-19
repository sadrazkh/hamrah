# Custom offline synchronization

**Status** — Target protocol. See [S03 delivery and test limits](42-connected.md) for implemented task commands, snapshots, receipts and cursors. Connected clients pull a separate replica and transfer reviewed guest rows on request. The [live tests](53-live.md) cover interrupted transfer and receipt recovery. The [Android](54-android-sync.md) and [web](55-web-sync.md) clients refresh visible cloud views and reconcile online [ledger changes](56-ledger-clients.md), schedule changes and trash operations via pull. The [backup file](57-portable-backup.md) never advances a cursor. Deferred offline cloud commands and delivery with the account closed remain open.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Consistency model

PostgreSQL owns committed connected state. Room and IndexedDB each own an installation-local replica and optimistic changes. Guest workspaces have no outbound queue. A connected client keeps separate state for each account and workspace. A Telegram session is online only. Do not copy a device database into the cloud.

A custom command protocol keeps draft consumption, accounting invariants and permission checks in the same transaction. Generic CRUD replication, last-writer-wins and CRDTs cannot independently decide whether two settlements exceed the same debt. A managed replica such as PowerSync can reduce read-side work but leaves authorized commands, domain conflicts and recovery with the product. Revisit only with measured maintenance costs.

## Identity and ordering

- Bind an immutable operation ID to a workspace, actor and canonical request digest. Reuse it for transport retry only. A changed amount, selection, version or acknowledged warning requires a new operation. Record the original receipt for replay and reject a reused ID with different content.
- A draft item has one durable consumption across channels. A similar real-world transaction is a review candidate, never automatically merged. Telegram update deduplication is a separate concern.
- Use an entity version for optimistic edits. A workspace epoch identifies a recovery generation. The head revision orders committed batches in that generation. Never order commits by client time, UUID or an allocated global sequence.
- Each connected local mutation and its pending command commit together. Keep the confirmed base separate from the optimistic overlay. An upload success or live notification does not advance the pull cursor.

## Exchange algorithm

1. After sign-in, preview the destination and reconcile identities. Validate access, schema support and epoch. If there is no compatible base, acquire a consistent snapshot at a fixed watermark, page into staging and replace the base transactionally. Keep unconfirmed local work separate.
2. Push independent operations with stable IDs and versions. Execute each in its own scope. One explicitly selected group is one command. Respect dependency order and block children of rejected parents. The response carries separate outcomes.
3. Recheck account, membership, device and target in the transaction. Serialize workspace writers with `SELECT ... FOR UPDATE` on the head. Recheck receipt and consumed items under the lock. Commit domain effects, receipt, ordered change batch and delivery intent together. Roll back all effects on error.
4. Fetch complete batches strictly after the last durable cursor. Validate scope, payload and version. Apply the full page and advance the local cursor in one transaction. Reconcile local IDs and remove matching optimistic effects exactly once regardless of response order.
5. Acknowledge only a durable cursor. Coalesce invalidation hints. Pull on startup, reconnect, foreground and missed-event recovery. Retry transient errors with bounded backoff and jitter. Respect server delays, pause on authentication loss and surface conflicts. Background work is best effort.
6. If the cursor precedes the retained floor, obtain a fresh snapshot. If the epoch changes, preserve pending operations and reconcile known receipts and durable effects before offering review. Never blindly resend uncertain payments into a restored database.

## Conflict and recovery policy

For independently valid new items allow addition. Revalidate financial corrections against the latest chain, task moves against calendar versions, settlements against outstanding obligations and reminders against the active occurrence. Reject a stale edit to a deleted item and offer an explicit recovery choice. Preserve competing note versions for review. Avoid silent substitution of a changed account, currency or date.

Scope caches and credentials to the signed-in user. Stop old workers when identity changes. Keep an offline logout queue sealed for its owner. A guest import needs a preview, explicit decision, resumable session and stable source-to-target mapping. Cancel without changing either source. Do not infer cloud opt-in from connectivity.

The example envelopes below are historical. The current [OpenAPI draft](20-openapi.json), [physical trace](32-physical-path.json) and [approval branches](39-confirmation-cases.json) define the target field names.

## Acceptance criteria

| ID | Trigger and required outcome |
|---|---|
| AC-030 | Crash after local confirmation before network. Both change and pending command survive together. |
| AC-031 | Lose the committed response and deliver three times. One effect and the same receipt return. |
| AC-032 | Reuse the operation ID with another amount. Reject it without additional effects. |
| AC-033 | Two writers overlap in one space. Commit order controls the revision and no batch can be skipped. |
| AC-034 | A client at 81 receives receipt 84. Fetch and apply 82, 83 and 84 before acknowledging 84. |
| AC-035 | Fail halfway through a page or import. Restore the previous visible state and resume safely. |
| AC-036 | Receive the server change before its 250,000 local receipt. Count the purchase once. |
| AC-037 | Two devices edit one amount. Reject stale confirmation and show the current version for review. |
| AC-038 | Duplicate one bot event and confirm in the Mini App. One consumer wins the same item. |
| AC-039 | Return beyond the retained history with an outstanding edit. Replace the base and preserve the edit for review. |
| AC-040 | Switch browser accounts. Expose no prior account cache, queue or connection. |
| AC-041 | Crash after committing a reminder intent. Recover the outbox without a duplicate logical notification. |
| AC-042 | Create, edit and delete before the first upload. Compact only unsent independent work or replay ordered dependencies. |
| AC-043 | Restore an older server while the client is ahead. Change epoch, preserve the queue and reconcile uncertain writes. |
| AC-044 | Two devices each settle 700,000 of 1 million outstanding. Prevent overpayment and require a fresh decision. |

## Reference examples from the design baseline

```json
{
  "schemaVersion": 1,
  "workspaceId": "00000000-0000-4000-8000-000000000001",
  "epoch": "00000000-0000-4000-8000-000000000003",
  "commands": [
    {
      "operationId": "00000000-0000-4000-8000-000000000101",
      "type": "RecordExpense",
      "entityId": "00000000-0000-4000-8000-000000001101",
      "baseVersion": null,
      "payload": {
        "accountId": "00000000-0000-4000-8000-000000000010",
        "categoryId": "00000000-0000-4000-8000-000000000011",
        "amount": "2500000",
        "currency": "IRR",
        "occurredAt": "2026-12-17T14:10:00+03:30",
        "timeZone": "Asia/Tehran"
      }
    }
  ]
}
```

```json
{
  "results": [
    {
      "operationId": "00000000-0000-4000-8000-000000000101",
      "status": "accepted",
      "entityId": "00000000-0000-4000-8000-000000001101",
      "entityVersion": "1",
      "epoch": "00000000-0000-4000-8000-000000000003",
      "revision": "84"
    }
  ]
}
```

## Related artifacts

- [11-domain.md](11-domain.md)
- [07-backend.md](07-backend.md)
- [09-ledger.md](09-ledger.md)
- [10-customer.html](10-customer.html#sync)
- [19-api-contracts.md](19-api-contracts.md)
- [30-physical-design.md](30-physical-design.md)
- [16-backend-design.md](16-backend-design.md)

## Technical references

- [developer.android.com — offline first](https://developer.android.com/topic/architecture/data-layer/offline-first)
- [docs.powersync.com — client architecture](https://docs.powersync.com/architecture/client-architecture)
- [firebase.google.com — enable offline](https://firebase.google.com/docs/firestore/manage-data/enable-offline)
- [docs.powersync.com — kotlin](https://docs.powersync.com/client-sdks/reference/kotlin)
- [docs.powersync.com — javascript web](https://docs.powersync.com/client-sdks/reference/javascript-web)
- [developer.mozilla.org — IndexedDB API](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)
- [developer.mozilla.org — Storage quotas and eviction criteria](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)
- [developer.mozilla.org — Background Synchronization API](https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API)
- [learn.microsoft.com — concurrency](https://learn.microsoft.com/en-us/ef/core/saving/concurrency)
- [learn.microsoft.com — transactions](https://learn.microsoft.com/en-us/ef/core/saving/transactions)
- [www.postgresql.org — transaction iso](https://www.postgresql.org/docs/18/transaction-iso.html)
- [www.postgresql.org — explicit locking](https://www.postgresql.org/docs/18/explicit-locking.html)
- [core.telegram.org — api](https://core.telegram.org/bots/api#update)
- [core.telegram.org — api](https://core.telegram.org/bots/api#setwebhook)
