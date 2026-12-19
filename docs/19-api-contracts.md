# Connected client API contract

**Status** — Connected design with [C01 access and guest operations](42-connected.md). Use the delivery matrix before enabling routes.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Normative inputs

[OpenAPI](20-openapi.json) defines field names, limits, outcomes and error objects. [GraphQL schema](21-read.graphql), [registered queries](22-operations.graphql), [examples](23-examples.json) and [policy](27-access-policy.json) must change together. Payloads are synthetic. Treat design edition, transport version, schema version, entity version and sync epoch as distinct.

Android uses an application session. Same-origin web uses a protected cookie and anti-forgery header on mutations. The Mini App exchanges verified launch data for a short session. A bot adapter calls the same authorized handlers. Public pages never hold privileged credentials. Local guests use no connected endpoint.

## REST operations under /v1

| Method and path | Contract |
|---|---|
| `GET /capabilities` | Negotiate versions, allowed features and registered operations for the active account. |
| `POST /sync/push` | A closed envelope with schema version, workspace, epoch and 1–25 independent commands. Each returns one result. |
| `GET /sync/changes` | Fetch complete ordered batches after the cursor, at most 100 per page. Reject obsolete epochs and cursors below the floor. |
| `GET /sync/trash` | Read recoverable task titles, versions and expiry for an active owner. See [retention](44-planning.md). |
| `GET /sync/snapshot` | Start or continue one authorized stable image at a fixed watermark. Stage pages separately, never combine different tickets. |
| `POST /sync/ack` | Acknowledge only a cursor durably applied by that authorized installation. |
| `GET /sync/receipts/{operationId}` | Resolve uncertain outcomes in the same workspace. Absence after recovery cannot justify unconditional replay. |
| `POST /assistant/voice` | Accept a consented, bounded audio job. A successful upload is not a financial approval. |
| `GET /assistant/voice/{captureId}` | Return authorized processing state and the reviewable result. Ignore stale output. |

Use exact decimal strings for counters and positive IRR up to `9223372036854775807`. Validate semantic dates, instants, zones, UUIDs, allowed targets and supported operations. Bind an immutable client operation to a canonical digest. A retry retains it. Changed meaning or renewed approval uses a new ID.

## Domain actions

| Commands | Requirements |
|---|---|
| `CreateAccount`, `SetBalancePolicy` | Distinguish missing opening from zero and version policy changes. See [ledger delivery](43-finance.md). |
| `RecordExpense`, `RecordIncome`, `RecordPrincipal`, `Transfer`, `CorrectEntry`, `CancelEntry` | Check account policy, distinct transfer accounts, effective predecessor and atomic ledger balance. |
| [Planning commands](44-planning.md) | Preserve civil date, rule anchor, original slot and zone. Target a versioned occurrence or rule. |
| `ConfirmSettlement`, `ApplyProposal` | Recheck remaining principal or calendar version and protected blocks. |
| `CaptureText`, `ReviseDraftItem` | [Capture once](46-assistant.md). Amend the allowed field on the named version only. |
| `ConfirmDraftItems`, `DismissDraftItem` | Validate capture and target versions, reject repeated or unrelated IDs and consume only selected items. Dismissal cannot undo a posting. |

Successful `accepted` and `alreadyApplied` results carry epoch, revision, entity ID and version. Duplicate results identify the original operation. Other outcomes require a code and cannot claim a committed revision. For `needsConfirmation` bind warning code, account, policy version and observed revision. Recheck after any change. For `conflict` provide safe current targets. Correct `rejected` input and honor `retryLater` delays. A transport retry of an unanswered request is not a new approval.

Use 200 for domain results, 202 for accepted asynchronous work and 204 for successful empty responses where specified. Distinguish invalid requests, invalid credentials, forbidden or hidden resources, conflicts, expired state, size or content-type limits, semantic failure, throttling and service unavailability. Preserve local data when upgrading. Never display unavailable amounts as zero.

## Read and live surfaces

Send `operationName` and `variables` to [the registered read endpoint](47-reads.md) at `POST /v1/graphql`. Run registered read documents only. Bound complexity, field selection, page size and object access per caller. `Today` supports paged tasks and `money=false` to omit financial data. `ReviewMoney` uses a half-open date interval, distinguishes net movement from balance and preserves unknown balance. `ReviewDraft` returns item versions and relevant alternatives. `ReviewSchedule` returns calendar version, affected targets and unscheduled work.

`/hubs/v1/changes` emits `WorkspaceChanged` with workspace ID, epoch and latest revision only. Subscribe server-side after authorization. Coalesce hints, recover independently of connection continuity and ignore events for an old principal. At cursor 81 a receipt for 84 still requires batches 82 and 83.

## Gaps

Specify login, device and account removal, preview, resumable import, mapping of offline IDs, changed-interpretation review and complete error cases before implementing connected clients. Preserve old query documents and writers for the overlap window.

## Acceptance criteria

| ID | Trigger and required outcome |
|---|---|
| AC-079 | Attempt to post through GraphQL. No mutation route exists. |
| AC-080 | Miss the live Telegram purchase hint. Resume from the durable cursor. |
| AC-081 | Receive receipt 84 before 82 and 83. Advance only after contiguous durable apply. |
| AC-082 | Mix a valid expense with an obsolete schedule. Accept the first and return a separate conflict. |
| AC-083 | Reuse a key with a changed amount. Reject the new meaning. |
| AC-084 | Unknown balance and partial money errors remain visibly unknown. |
| AC-085 | Persian and English conflict displays share the same machine code. |
| AC-086 | Outdated client sends an unknown command. Preserve the queue and request a compatible client. |
| AC-087 | Snapshot expires on page two. Discard incomplete staging and acquire a fresh image. |
| AC-088 | Epoch changes without definitive receipt. Reconcile before resubmission. |
| AC-089 | Retry a voice upload and receive late extraction. Keep one capture and preserve newer edits. |
| AC-090 | Confirm a draft via bot and Mini App. Apply each item at most once. |
| AC-091 | Hide the money card. Omit the financial selection in the Today query. |
| AC-092 | Switch accounts during pull or live reconnect. Ignore prior principal data and hints. |
| AC-093 | Round-trip an amount above JavaScript safe integer precision exactly. |
| AC-094 | Block field removal or renaming that breaks a supported operation. |

## Reference examples from the design baseline

```json
{
  "workspaceId": "00000000-0000-4000-8000-000000000001",
  "epoch": "00000000-0000-4000-8000-000000000003",
  "latestRevision": "84"
}
```

## Related artifacts

- [18-api-options.md](18-api-options.md)
- [24-api.html](24-api.html)
- [26-security-design.md](26-security-design.md)
- [16-backend-design.md](16-backend-design.md)
- [08-sync.md](08-sync.md)
- [32-physical-path.json](32-physical-path.json)
- [30-physical-design.md](30-physical-design.md)
- [39-confirmation-cases.json](39-confirmation-cases.json)
- [34-first-flow.md](34-first-flow.md)

## Technical references

- [chillicream.com — trusted documents](https://chillicream.com/docs/hotchocolate/performance/trusted-documents)
- [graphql.org — serving over http](https://graphql.org/learn/serving-over-http/)
- [core.telegram.org — api](https://core.telegram.org/bots/api#inlinekeyboardbutton)
- [core.telegram.org — api](https://core.telegram.org/bots/api#callbackquery)
