# S07 · Guest transfer and merge

**Scope** · Server workflow for D-042 and AC-146. Keep copies local by default. Both [registered reads](47-reads.md) and [sync](42-connected.md) require a cloud session. Neither a login nor a read starts transfer. The [OpenAPI](20-openapi.json) shapes and [policy](27-access-policy.json) apply to all five routes.

## Client sequence

1. Show destination identity, workspace and local counts. Use an authenticated snapshot for the epoch and head. Check `guestImport` in capabilities. Make a separate local selection. Preserve original records and freeze the selected source versions, references and operation UUIDs for the entire review. Keep keys isolated by owner, source space and destination workspace.
2. After permission, POST `/v1/guest/preview` with the ordered manifest, source space, source digest, destination and epoch. Do not send titles, descriptions or unselected private identifiers. The server verifies membership and reserves a plan for 15 minutes. Display the exact local values and all target classifications to the owner. Refresh on changed source, owner, destination, epoch or revision.
3. POST `/v1/guest/approve` with both digests, the import ID, mode and one decision per source. Repeating an unchanged approval returns current status. Transfer permits only creation into a fresh empty destination. An epoch reset with existing records still requires merge. In merge, choose create, link or skip explicitly. Only linking a previously mapped identical source is supported. A plan with no creates completes on approval.
4. Send approved creates to `POST /v1/guest/chunks`. Number parts from string `"0"`, up to 25 commands each, with `final` true exactly when the last create is included. The request cap is 262144 bytes. Except for payment plans and private writing in the final chunk, a flat command payload may contain up to 8192 UTF-8 bytes. Use smaller parts if needed. The server stores staged commands separately from visible cloud data.
5. On interruption GET `/v1/guest/{importId}` using the same account. Verify import ID, scope and mappings. Resume at `nextPart` with the same partition and operation IDs. A repeated part must have identical normalized content, including order and operation IDs. Never advance based on an unanswered request. Stop sending on completed, reviewRequired, cancelled or expired.
6. On completion reconcile each created operation through sync receipts and ordered changes. A link does not replay a command or issue another receipt. Preserve original records and queued work until reconciliation. Do not merge a guest store automatically with the active cloud replica.
7. POST `/v1/guest/cancel` with the import ID to discard staging and keep spaces separate. Cancellation cannot reverse a completed transfer. Expired sessions refuse writes. Status access and a one-minute background sweep clear expired content. A failed sweep is retried at the next tick. Completed and cancelled sessions retain mapping and replay metadata, never uploaded command bodies.

## Manifest and identity

[Shared fixture](../tests/fixtures/cloud/guest-digests.json) supplies one timed Persian task, a wallet, an expense category and a purchase. The [digest implementation](../server/src/Hamrah.Workflows/Commands/GuestDigests.cs) uses lowercase SHA-256 of UTF-8 canonical JSON on the RFC 8785 subset supported by these DTOs. Sort object keys by ordinal UTF-16, retain array order, use compact strings with no Unicode normalization and emit small integer settings as decimal numbers. UUIDs use lowercase dashed form. Counters and IRR amounts are decimal strings.

- An item digest covers `{type,baseVersion,payload}` including the explicit null base. The manifest binds `sourceId`, kind, version and item digest. Target ID and operation key are checked independently.
- The source digest covers `{sourceSpaceId,items,includePrivate}`. Before uploading, recompute against the local snapshot. The server cannot observe a newer offline edit.
- The server's review digest binds a unique session, owner, membership, expiry, full preview including target and epoch, head revision, empty-space check and ordered mappings. Treat it as opaque. It is never a substitute for authorization.
- For a source with no mapping and no collision, preserve its UUID as the target ID at version zero. For an exact previous source at a still-active original target, offer `possibleDuplicate`. A changed digest, a retired task ID, a reversed entry or an unrelated ID collision requires review. This version never matches by title, amount or time.

| Kind | Accepted command | Constraints |
|---|---|---|
| `task` | `CreateTask` | Single task. Derive occurrences and reminders on the server. |
| `ledger_account` | `CreateAccount` | Cash or bank. Review opening state and policies. |
| `category` | `CreateAccount` | Expense or income. The category retains the reviewed ID. Finance allocates its backing account. |
| `due_plan` | `ImportDuePlan` | Review all dates together. Include referenced expenses first. |
| `entry` | `RecordExpense` or `RecordIncome` | Reference the chosen account and category in this manifest. Put dependencies before their entries. |

The server applies up to 250 distinct sources in manifest order. Standalone occurrences and drafts remain blocked. For notes and journals require both `includePrivate` and `writingVersion: 1` and use the [private final chunk](105-writing-api.md). Skip them explicitly in merge or leave them local. Completed tasks, historical edits and recurrence require additional workflows. A transfer of a completed task as an open task would change its meaning. Clients must exclude it. Never fabricate an opening balance or weaken a policy to bypass a warning.

## Failure and consistency

[GuestTransfer](../server/src/Hamrah.Workflows/Commands/GuestTransfer.cs) reauthorizes each request. Access owns staging and unique source links. The workspace head serializes changes. Finalization checks all selections and references, runs domain handlers, emits one receipt and revision per creation, and commits all modules in one transaction. Failure of any item rolls back the entire final transaction, including intermediate account flushes. A repeated final part returns the persisted completion. Existing links and skipped rows remain unaffected.

| Response | Recovery |
|---|---|
| 400 or 413 | Correct the shape or reduce request size before submission |
| 401, 403 or 404 | Stop, keep local data and verify the account and destination |
| 409 `guest.review_required` | Refresh destination and local source, cancel obsolete staging and preview again |
| 409 `guest.balance_review` | No effects committed. Show the named source expense, wallet and warning. Wait for explicit approval or cancel. |
| 503 or lost response | Read authoritative status and reconcile the same import |

## Balance review on the final part

On a warning the entire transaction rolls back. The problem contains `sourceId`, `warning` and an opaque `reviewToken`. Resolve the matching purchase, verify its wallet, and display whether the opening balance is unknown or the resulting balance is negative. Never change wallet policy or manufacture a zero opening. Only after explicit user confirmation attach the token as `balanceReview` on the same final part. Persist this approval for retry. The server rechecks membership, epoch, head, expiration and ordered warning details. An additional warning requires a new decision and replaces the token. A blocked wallet cannot be overridden. A lost response after commit requires a status read and receipt reconciliation.

The host uses the configured Data Protection key ring. The token covers the final part and a digest of every warning reviewed so far. The immutable session binds the earlier parts, selected records and destination. Command IDs and payloads stay unchanged because a refused finalization creates no operation receipt. An identical completed part can recover status without presenting the old token again. A modified operation must return to review.

## Rollout and evidence

Apply the Access `GuestTransfer` migration before serving requests. Grant SELECT and INSERT on `access.guest_link`, plus SELECT, INSERT and UPDATE on `access.guest_session`. Keep the existing domain and sync grants. For rollback stop new approvals, drain or cancel pending plans, clear expired staging and retain links, receipts and the schema. Reuse an existing import ID for recovery. Never replay a completed import as an ordinary queue.

Run the [HTTP cases](../server/tests/Hamrah.Integration.Tests/GuestTransferTests.cs), [rollback, expiry and recovery checks](../server/tests/Hamrah.Integration.Tests/GuestSafetyTests.cs) and [contract checks](../tools/conformance/test_connected.py). Test real client interruption and account switching before enabling user-facing upload. Large workspaces need profiling because the first preview reads module snapshots under the workspace lock.

## F2.2 · Payment plan transfer

Require explicit selection and the `due_plan` kind in `guestImport.kinds`. A source plan maps to its own UUID and one manifest decision. Preserve each guest slot UUID under the same plan. The preview digest binds the ordered slot identities, dates, states and payment references. The title and slot list stay local until approval. Review the schedule and dependencies before selecting create, link or skip. Link requires an exact existing source mapping and unchanged plan content. A subsequent settlement, reversal, cancellation or deferral requires review.

Only guest chunks accept `ImportDuePlan`. Use a null base, version "1" and string fields kind, title, currency IRR, amount in whole rials and slots. Each comma-separated slot is `uuid:YYYY-MM-DD:open`, `uuid:YYYY-MM-DD:cancelled` or `uuid:YYYY-MM-DD:paid:expenseUuid`. Number slots from one in array order. Validate the entire 1–120 date schedule against the original anchor with clamp or skip semantics. The optional string field calendar accepts only persian. Without it the dates must follow Gregorian months, so released plans keep the same digest. With it they must follow Persian months. See the [repeat calendar](81-payment-review.md) rules. Checks have a single date. The payload cap for a plan is 16384 UTF-8 bytes. Clients partition creates into tens when the manifest includes plans, including skipped plans. Preserve the same boundaries on retry.

A paid slot requires an earlier selected or linked unreversed expense of the same amount, with no other slot claiming it. Never synthesize a replacement posting. Existing account and category rules still apply. The final transaction validates the plan, creates the slots, appends one receipt and saves the source mapping. Invalid dates, duplicate IDs, missing dependencies and conflicting payments roll back the whole final chunk. Retain the source and staged import for inspection. Recover lost responses by status and receipt, checking the plan ID and all ordered slot result IDs against the replica.

No new migration beyond DueRevisions. Withdraw the guest capability and reject new plan previews to roll back. Drain existing sessions or cancel them explicitly. Keep mappings and receipts. See GuestTransferDuePlanIsAtomicAndReplays and the Android GuestTransferTest for synthetic acceptance.
