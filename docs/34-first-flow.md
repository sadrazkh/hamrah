# First flow from one message to an expense and task

**Status** — Guest acceptance contract plus future connected branches. The interactive walkthrough uses synthetic fixed inputs and does not store data.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Fixture

Use [guest.json](../tests/fixtures/guest.json) with a fresh space per run, capture time `2026-12-17T14:10:00+03:30` in `Asia/Tehran` and no opening balance. Display 26 Azar 1405 in Persian. Tomorrow is Friday 27 Azar, `2026-12-18`. Keep this time anchor across midnight, retries and language changes.

- Persian input — «۲۵۰ برای قهوه دادم، فردا ساعت ۹ با سارا تماس بگیرم»
- English input — “Spent 250 on coffee. Call Sara tomorrow at 9 am.”

## State transitions

1. Show Today, language and local readiness. No account, speech pack or network is required after provisioning. Accept typing while optional components load. Preserve unknown text and offer manual purchase or task entry.
2. Parse into two editable proposals. The expense has no resolved amount. The task is a call to Sara at 09:00 tomorrow. Display the proposed account and category. Never call a server on the guest path.
3. Offer 250,000 toman, 250 toman or a custom amount. A bare 250 in text remains ambiguous. An explicit 250 toman is 2,500 IRR. Accept Persian, Arabic and Latin digits with valid grouping. Reject nonpositive, fractional, malformed and overflowing input. Use all vectors in `39-confirmation-cases.json`.
4. Save the task alone, confirm the expense independently or confirm both after resolving the amount. Dismiss only an unconsumed item. Cancel editing without changing siblings. Changing a dependent field invalidates earlier warning acceptance.
5. For unknown or negative balances evaluate allow, warn or block per account. A warning is a request for fresh approval. Recheck account, policy and observed state. No financial or selected group effects before approval.
6. Apply selected effects, consumption and durable operation state in one local transaction. Show progress and suppress repeat taps. On storage failure retain the editable draft, distinguish uncertain commit and check prior result before retrying. Never show a success from memory alone.
7. Reopen offline. Expect 2,500,000 IRR on each side of one document, one task, one occurrence and two consumed items. A guest has zero uploads. A connected client must distinguish local status from a durable receipt and preserve its queue across errors.

## Connected examples

Reset the seed and common steps before each [branch](39-confirmation-cases.json). A transport retry keeps the original ID. A changed decision has a new operation ID. The synthetic `externalRevision` event never appears on the wire.

| Branch | Expected result |
|---|---|
| `group` | Warn at 82, approve under a new ID and replay that request. Return the same receipt at 83 twice, with one new batch and two uses. |
| `separate` | Confirm the task at 83. Warn and then approve the expense at 84 without a calendar target. Two new batches. |
| `stale` | Another action advances 82 to 83. Recheck the obsolete warning, request fresh approval observing 83 and accept at 84. |

## Accessibility and failure handling

Keep text, cards and primary action in one mobile column. Desktop can place review beside results. Keep keyboard focus on invalid fields, announce progress, label actions for screen readers, preserve entered values when direction changes and allow manual correction without restarting. Never treat a missing cache, storage denial, unknown receipt or stale account as success.

## Acceptance criteria

| ID | Trigger and required outcome |
|---|---|
| AC-135 | Offline guest in each language gets two proposals without posting, server requests or unnecessary permissions. |
| AC-136 | Run all amount vectors, change units and language and retain correct IRR and call time. |
| AC-137 | Confirm only the call and exit. Reopen with one occurrence and only the purchase eligible for confirmation. |
| AC-138 | Confirm only the purchase and discard its sibling. Keep two balanced lines and no occurrence. |
| AC-139 | Exercise unknown and negative balances under all three policies and invalidate approval when accounts change. |
| AC-140 | Fail after first posting or before occurrence. No orphaned use or partial effect. Retry succeeds. |
| AC-141 | Double tap and terminate during commit. Observe one complete decision or no effects. |
| AC-142 | Cross midnight and change language before correction. Preserve original date and capture time. |
| AC-143 | Incomplete shell, quota or incompatible tab must not lose pending work or falsely report success. |
| AC-144 | At 320 px with keyboard and assistive technology, keep fields and actions reachable and announce outcomes. |
| AC-145 | Replay group, separate and stale branches and compare receipts and effect counts. Warnings are not approvals. |
| AC-146 | Interrupt guest import before the last response. Resume without duplicates and retain sources until approval. |
| AC-147 | Lose a response, restore a server and pull from a second client. Reconcile one effect or show explicit review. |
| AC-148 | Measure the offline journey on target hardware and browser, then compare domain output across both implementations. |

## Related artifacts

- [35-review.html](35-review.html)
- [38-work.html](38-work.html)
- [32-physical-path.json](32-physical-path.json)
- [19-api-contracts.md](19-api-contracts.md)
- [30-physical-design.md](30-physical-design.md)
- [06-architecture.md](06-architecture.md)
