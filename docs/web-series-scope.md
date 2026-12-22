# D1.2 · Web scope and reminder review

Use the connected planning panel to select an open recurring occurrence. The default is one occurrence. [The editor](../web/src/ui/CloudSeriesScope.tsx) offers future scope only while the server advertises both preview and apply. It retains the frequency, interval and month policy. The original slot key is the inclusive boundary even if the selected date moved. Previously moved and completed occurrences are exceptions.

## Review and confirmation

- A single edit previews locally. Only confirmation sends `MoveOccurrence` against the occurrence version. A date-only move omits the time and zone. Timed moves retain the effective reminder lead, preferring the occurrence override, then the template, then ten minutes. Use the existing single-occurrence reminder editor for an explicit override or off.
- A future edit starts with the existing template lead, falling back to ten minutes. Choose -1 for off or 0 through 10080 minutes before the start. Clearing the time omits all timed fields. [The server](77-series.md) preserves per-occurrence exceptions. Cancelled or removed reminders appear as off even when the previous trigger timestamp remains in the projection.
- A future preview requires a matching operation, code, rule, base version, epoch and unchanged replica revision. The ordered result IDs must match the change rows, including task, recurrence and calendar evidence. A stale response, receipt-only replay or wrong task cannot authorize confirmation. Changing the form discards its review.
- Confirming sends a fresh operation ID with the same reviewed payload and preview ID. The preview never enters local schedule state. Only the authoritative pull updates the replica and its [foreground reminders](../web/src/planning/reminders.ts). The pending marker stores correlation IDs and counters. Check the original receipt after a lost response. The client never automatically resubmits the apply command.

## Verification and rollback

From `web`, run `npm test`, `npm run build` and `npm run test:e2e`. The [bilingual browser cases](../web/e2e/series-scope.spec.ts) mount the connected planning panel with synthetic responses. They check the one-occurrence default, local date-only preview, preservation of a 30-minute custom template, account revision and rule mismatches, cancellation display, unchanged reminders during preview and receipt-only recovery of a lost confirmation. The replica advances once and its active reminder count falls from one to zero.

This is an online future-series review. The [existing offline outbox](73-web-planning.md) remains responsible for ordinary offline moves. Installed notification delivery still requires D1.3. No wire or database change. Hide the scope editor to roll back while preserving pending receipts and refresh.

The combined application passed 202 web unit tests, the production build and 44 Chrome scenarios.
