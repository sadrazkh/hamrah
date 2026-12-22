# D2.3 · Web assistant change review

The connected [assistant](../web/src/ui/CloudAssistant.tsx) offers **Edit or remove items** in Persian and English when the server advertises both `PreviewAssistantChanges` and `ConfirmAssistantChanges`. Servers with either command missing retain creation, clarification and paired approval. Signing in does not upload guest records or request external interpretation.

## Review a change

1. Open the cloud assistant, choose the change panel and select a record from the current workspace. The [target adapter](../web/src/sync/assistant-changes.ts) reads open drafts, open tasks and current posted expenses from the authorized replica. It takes no identifiers from a model or free text. Task choices include the earliest available occurrence day. Expense choices show the original business date, account names and current amount.
2. Fill the missing field or choose another field, then add the edit to review. Draft edits replace a single field. Dismissal leaves the other drafts in the capture open. A task removal covers all its occurrences and requires the displayed calendar version. Active calendar blocks can prevent removal. Use calendar controls first in that case. An expense correction requires a positive integer and explicit rial or toman unit. The client sends whole IRR, chain root, effective entry and chain version. A reversal or replacement keeps the original purchase day.
3. Stage up to two distinct items, including at most one task removal and one posted expense change. Review the before and after values. The [panel](../web/src/ui/AssistantChanges.tsx) sends one preview with equal operation and entity IDs. The server stores a receipt only. This step does not apply the proposed edits. Cancelling leaves the cloud records intact.
4. Inspect the returned preview. Check only the changes to apply. The selected count starts at zero. Confirming sends a fresh operation ID against version 1 of the preview with the original proposal in its original order. Unselected records can be reviewed again from the refreshed list. A balance warning freezes the selection. Only a separate acknowledgement resubmits that selection with a fresh operation ID and the original warning. Cancelling does not acknowledge the warning.

## Failure and recovery

- Match the preview operation, entity, version, status, code, epoch and ordered target IDs. Check the same workspace, device and revision. Reject unexpected warning codes or mismatched operation, account, observed revision or policy version. A stale response never enables approval.
- The panel holds edits, selection and warnings in memory. Closing it, switching account, workspace or language, or changing replica epoch or revision discards the review. Reopen current records after a stale target. Other drafts remain in the workspace.
- The [planning sender](../web/src/sync/planning.ts) retains the account lock, pending-operation guard, session check and replica refresh. Preview can be requested again after an interrupted response because it has no domain effect. Confirmation uses the existing opaque pending marker. Resolve a lost response by receipt lookup without replaying the write. A refreshed positive receipt is required before displaying success.
- The [server](96-assistant-changes.md) owns authorization, version checks, warning validation and atomic application. This slice adds no new financial or synchronization action, storage schema, provider or migration. The [D2.5 trace view](sol/D2.5.md) remains isolated from production navigation.

## Verification and rollback

From `web`, run `npm test`, `npm run build` and `npm run test:e2e`. The [unit cases](../web/tests/assistant-changes-connected.test.ts) exercise chain selection, versions, preview correlation, explicit subsets and warning binding. The [browser cases](../web/e2e/assistant-changes.spec.ts) use synthetic intercepted responses to cover Persian and English missing-time review, cancellation, sibling retention, expense warnings, account changes and older servers. They do not prove a live backend, real account or installed device.

The isolated checkout passed 198 unit tests, the production build and 40 browser tests in Chrome using loopback port 45193. The temporary test-port override was removed after verification. The repository specification check also passed.

Rollback hides the gated panel and reverts its sender changes. Preserve existing pending markers and receipt lookup for outstanding confirmations. Keep the usual capture, individual and paired review controls.
