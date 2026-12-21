# R3.2 · Reviewed web recovery after a server restore

Web and installed PWA. [Server evidence](restore-generation.md), [task queue](61-web-queue.md) and [guest transfer](49-client-transfer.md). IndexedDB formats gain optional review properties only. No endpoint, server migration, automatic payment replay or guest import.

## Publishing a complete replica

On a stale cursor or changed epoch, discard the in-memory candidate and request a new snapshot once. Bind every page to the workspace, epoch and revision, reject repeated page tokens and duplicate rows, then consume contiguous change batches through the final cursor. Missing records from a prior generation stay absent. Before replacing a recovered image recheck user, device, session and workspace. Compare the previous device, epoch and cursor inside the same read/write transaction that publishes the candidate. A concurrent logout or newer cache write invalidates the candidate. Acknowledge only after commit. If the acknowledgement is lost, the complete committed cursor remains usable.

A failed page, catch-up gap, account switch or interrupted fetch leaves the old persisted base and independent queue untouched. Queue review is separate from replica installation. A crash between those steps is safe because sends require the original epoch. Keep the profile intact during investigation. Guest archives cannot restore cloud receipts.

## What to review

1. **Financial writes.** Open the cloud ledger and choose Check receipt. A pending attempt keeps its original operation and entity IDs. If the epoch changed, an accepted receipt must match the operation, target and old epoch and exceed the captured pre-send revision when available. Require the exact durable entry operation ID, verified due-slot effects or matching account version. An old receipt revision never advances the new cursor. Missing receipt and absent target stay unresolved. Mismatched evidence stays in conflict. Policy updates and corrections without independently verifiable effects stay conservative. The UI shows the result and target ID. Recheck if the replica changes. Review the ledger and explicitly close the review to unlock new submissions. Closing only clears the matching local marker. Never infer payment from equal amounts. A never-sent draft stays separate and cannot be sent across epochs.
2. **Offline tasks.** A queued edit against another epoch is held for review. An already dispatched edit also needs its old receipt and the current occurrence, parent, exact version and intended effect to be marked confirmed. Absence alone cannot establish trash. Compare the local and server values and explicitly close each review. Reapplication across epochs is disabled. Layout and result labels are localized in Persian and English.
3. **Guest transfers.** An obsolete import appears as unresolved. Compare server records against the guest source. Only an explicit local retirement after a session and cursor recheck removes its job. No old approval, financial warning or chunk is submitted. The source stays intact. Any future transfer requires a fresh selection and preview.

## Verification and rollback

[Recovery scenarios](../web/tests/restore-generation.test.ts) inject interrupted snapshots, interrupted catch-up, account changes, a missing or mismatched receipt and an exact old operation. [Transfer cases](../web/tests/cloud.test.ts) check retirement without upload. [Chrome interaction](../web/e2e/restore-generation.spec.ts) drives receipt review and checks for unwanted writes. Run npm test, npm run build and npm run test:e2e in web. Run the connected workflow on an isolated Linux Docker host for API interoperability. Synthetic browser transport does not perform physical server recovery.

Rollback by pausing cloud sends, retaining the profile, stored replica, queues and compatible review reader. Do not clear the browser database or downgrade to a reader that automatically drops uncertain writes.
