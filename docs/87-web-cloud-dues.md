# F1 and F2 · Web connected payment dates

The cloud ledger shows this section only online, with ScheduleDues, SettleDue and CancelDue available. [Guest schedules](79-web-dues.md) remain independent. No automatic import, matching by amount or offline command queue. Users should avoid recreating an existing plan in another space.

## Review and settlement

- The [editor](../web/src/ui/CloudDues.tsx) validates Gregorian dates using the guest calendar rules. Whole IRR is sent as a decimal string. Count is a decimal string from 1 through 120, always 1 for an outgoing check. Rent and installment dates retain their original anchor. Review the title, first and last day, policy, amount and number before submission. Creating the plan posts no money.
- The [adapter](../web/src/sync/cloud-dues.ts) lists only open version 1 due_slot rows sorted by date. The due count uses the Tehran civil day. Select a wallet and expense category before reviewing a real payment. The payment time is captured at review. Earlier or later payment than the due date is permitted. The balance check can block recording or require a separate approval. Recheck the selected account and open slot before accepting a warning. A changed cloud revision or epoch invalidates review.
- CancelDue affects exactly one open date with an empty payload. Settled and cancelled slots leave the open list. Correct recorded expenses through the ledger. A ledger reversal does not reopen a date. Neither scheduling nor reaching a date can initiate a payment.

## Consistency and recovery

The shared finance marker stores the operation, target, epoch, row kind and due command type. The original amount and title are not persisted in the marker. Dispatch uses the existing per-workspace claim. A lost reply triggers receipt lookup and a replica refresh. Never replay a payment directly. The server transaction owns slot mutation and expense creation.

An accepted schedule must reference each distinct slot in the plan. A settlement requires both the version 2 paid slot and a distinct expense referenced by paymentId and included in resultIds. Cancellation requires a cancelled version 2 slot without payment. Insufficient evidence leaves the marker pending. Conflicts require a fresh review.

## Verification and rollback

Run npm test, npm run build and npm run test:e2e from web. [Unit cases](../web/tests/cloud-dues.test.ts) exercise missing proof, single cancellation and a lost reply. The [live planning run](../web/live/connected.mjs) creates January and February dates in a leap year, checks zero initial spending, pays the first and cancels the second while preserving an unrelated assistant draft. Hide the editor for rollback while keeping the receipt handler. Do not remove pending markers or discard replicated records.
