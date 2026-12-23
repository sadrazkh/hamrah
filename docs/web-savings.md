# F4.2 · Web savings targets

The [ledger panel](../web/src/ui/CloudSavings.tsx) lists Finance-backed IRR goals from the connected replica. A goal with no binding is explicitly unbound. The panel withholds progress and remaining amounts until the binding is available and signed allocations sum to the authoritative progress. A mismatch requires a refresh. Archived targets remain readable. Hide removes a target from the panel in memory for the current view. Show all restores visibility. Reloading the account resets visibility. This preference never deletes a goal, ledger entry or allocation.

## Review

1. Open Savings targets in the connected ledger. Check the target, progress and remaining amount. Display defaults to tomans with a fallback to rials for any non-divisible amount. Show rials changes the display. The input unit selector is explicit. Amounts use integer arithmetic. Progress may be negative or exceed the target. Only remaining is floored at zero.
2. Select a cash or bank wallet for an unbound goal. Review and confirm the binding. The [command adapter](../web/src/sync/savings.ts) uses the Planning goal ID and version with a null base. The goal target comes from Planning.
3. For an existing binding, select an effective posting on the same wallet. The list shows the remaining signed capacity, date, optional description and the last eight characters of the posting ID. Enter a positive amount. The adapter signs it by posting side. Review the signed amount and wallet before confirmation. The command carries the saving goal version as its base. No manual increment, new spending, payment or transfer is available through the savings panel.
4. An opening, reversal or already reversed entry is ineligible. A posting can be used once per target. Absolute allocations across all targets consume capacity. Corrections can compensate previous allocations. Select and review a replacement posting separately. See [the server rules](43-finance.md).

The panel uses [the ledger's pending operation and receipt flow](../web/src/sync/cloud-finance.ts). A workspace revision or epoch change invalidates a visible review. A server rejection requires another review. The pending marker uses a per-operation fingerprint of the reviewed wallet or posting and signed amount. A matching receipt must reference the goal, expected version and any immutable allocation row. A later reversal does not erase historical proof. After a lost reply check the original receipt. No automatic resubmission. An existing offline grant permits read-only display from the replica. No new storage or contract is introduced.

## Verification

Run `npm test`, `npm run build` and `npm run test:e2e` in web. [Unit tests](../web/tests/savings.test.ts) exercise capacity, direction, archive, compensation, replacement, consistency and lost replies. [The synthetic browser test](../web/e2e/savings.spec.ts) binds a wallet, allocates 500 IRR after explicit confirmation, switches display units, hides and reveals the target, then reopens offline with 950 tomans remaining. It checks the only submitted operations are binding and allocation. This is a cached account reopen. Portable guest backup and live device testing have separate gates.

Rollback by hiding the panel while retaining replica rows and receipt reconciliation.

Local verification passed 215 web tests, type checking, production build and 47 Chrome cases using isolated preview port 4197. The specification checker and 71 conformance tests passed.
