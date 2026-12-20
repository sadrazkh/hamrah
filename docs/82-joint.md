# Android · Paired proposal review

The existing connected review sends one ConfirmDraftItems operation for the selected items. This change hardens the approval screen and warning validation. See [server behavior](46-assistant.md) and [Android planning](74-android-planning.md).

- Keep siblings together in the Android list. Offer Review both only for one distinct ready task and one ready expense from the same capture. Hide it while either field editor is open. The user must close the editor or update the draft before joint review. Single approval remains independent.
- Invalidate the dialogue after a revision change. Verify scope, operation capability, draft versions, missing fields and calendar and ledger targets before submission. The server owns the transaction and serializes updates. Receipt recovery checks that each selected item was consumed exactly once.
- For a balance warning, match the selected items against the refreshed open drafts, including capture and versions. Accept only the reviewed expense account. Also require the current policy and observed revision. A stale warning is a conflict. An accepted warning uses a new operation with the same reviewed payload. A rejected warning leaves drafts available.
- Run CloudDraftTest and the Android suite. Manually open the task editor while a pair is ready, check that joint approval disappears, then close it, review both, cancel and confirm neither changed. Exercise warning approval and cancellation separately with synthetic data.

No API, schema or persistence change. Rollback by hiding joint review while preserving single-item review and pending receipt lookup.
