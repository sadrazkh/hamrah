# D3.2 · Connected Today on the web

Open Cloud Today in the account dialog. The panel loads on demand. It presents committed counts and money separately from pending edits. Closing it clears its in-memory summary. The [guest app](50-web-connected.md), [Mini App](mini-shell.md) and Telegram delivery remain separate surfaces.

## Projection

The [reader](../web/src/sync/today.ts) uses the [registered read contract](47-reads.md) via the existing same-origin cookie and CSRF adapter. Personal workspaces currently use [Asia/Tehran](../server/src/Modules/Hamrah.Access/AccessCommands.cs). Revisit the zone source when workspace zone selection becomes available. The [panel](../web/src/ui/CloudToday.tsx) rechecks the civil date each minute and when document visibility changes.

- Request Today with money enabled and page through its task list. Count open occurrences by ID. The server repeats today's signed expense amount and open payment slots on each page. Verify consistent values and use the totals once. A repeated cursor, non-advancing page or mismatched workspace, epoch, revision or day invalidates the response. A stale cursor requires a fresh read from the beginning. Refresh the account first if its replica is behind.
- Count all earlier open occurrences from the same committed replica. There is no one-day overdue limit. Count ready and incomplete draft items separately by state. The summary never loads draft bodies, journal excerpts, notes or task titles for display. It does not interpret missing information or issue commands.
- Use the ReviewMoney aggregate for the interval from yesterday inclusive to tomorrow exclusive. The first page carries the complete signed net amount. Never add together displayed transactions or multiply by page count. A failed interval read cannot become a zero total. Format whole IRR using exact integers and default tomans with a rial fallback.
- Verify the actor and session before publication. Owner, session, device, workspace and epoch scope the mounted panel. Changing the replica revision or civil day invalidates prior results. Closing, disconnecting or signing out prevents subsequent page requests and publication by an older reader. The shared API owns the timeout for requests already in flight.
- Offline access requires the existing unexpired offline grant. Retain the last complete matching summary in memory with its offline label. On a cold offline open, compute counts and outstanding amounts from the cached replica and mark the summary partial with unavailable spending. Neither operation persists a new summary or modifies the sync cursor.

## Verification and rollback

From `web`, run `npm test`, `npm run build` and `npm run test:e2e`. [Unit cases](../web/tests/today.test.ts) compare the [seeded reads](../tests/fixtures/today_summary.json) across Tehran midnight. Two open tasks, one overdue occurrence, one outstanding slot of 130001 IRR, one ready draft and one incomplete draft remain separate. The correction yields 9007199254740993 IRR across two days while today stays at zero. [Browser coverage](../web/e2e/connected-today.spec.ts) uses intercepted synthetic account traffic to check grant handling, paging, a changed session and delayed completion after sign-out.

Remove the panel from the account dialog to roll back. No migration, query registration, external provider or payment permission is needed. Browser tests do not establish live cross-client acceptance.

Local verification passed 212 web tests, type checking, production build and 46 Chrome cases using isolated preview port 4197. The specification checker and 71 conformance tests passed.
