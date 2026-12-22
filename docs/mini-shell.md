# T3.2 · Embedded read-only workspace

This is a test surface for the [isolated Mini launch](92-telegram.md). Keep Telegram and Mini access disabled in deployments. The built client includes the route so a synthetic HTTPS host can exercise the exact release bundle. No Telegram SDK, host script, credential, external service, route publication or operator setting is supplied.

## Boot and identity

Serve the SPA entry at `/mini` under the same test origin as `/v1/`. The [entry point](../web/src/main.tsx) selects the embedded bundle before importing the normal browser app. It skips browser sign-in, guest storage, sync and worker registration. A host must inject `window.Telegram.WebApp` before boot, with the original signed `initData`, ready, close, onEvent and offEvent. Missing launch data, an untrusted exchange or an unavailable host leads to a bilingual exit. Never use query parameters or unsigned profile data to choose a workspace.

The [adapter](../web/src/sync/mini.ts) sends only `{initData}` to the exchange. HTTPS requests omit cookies and referrers, disallow redirects and bypass caches. Only the server exchange authenticates a workspace. The Mini token is memory-only, sent solely to the registered read endpoint. Local expiry uses the earlier of the supplied expiry and five minutes. Session authority remains with the server.

## Views and disposal

- Today and Calendar use the registered `Today` operation scoped to a Tehran day with money disabled. Calendar changes the day. Task times and completion indicators are read-only.
- Account uses `ReviewMoney` for current balances and marks unknown balances explicitly. Report uses a selected day's half-open range, net expenses and effective entries. Both use integer rials and show tomans only for exact multiples of ten. Task and entry lists support first and next page.
- The [surface](../web/src/ui/Mini.tsx) starts in Persian with English available in memory. Narrow widths compact the layout. Host back returns to Today and then closes. Close erases the view before handing control to the host. A browser that disallows script closure retains only the closed message.
- Hiding, suspension and page exit discard the session and abort work. A generation check prevents a late exchange replacing a newer subject. Resuming requires a fresh signed launch. A host replaying its previous data must reopen after rejection. A rejected read, expiry or workspace mismatch clears the view. No automatic fallback to browser auth, journal access, command dispatch or draft write is available.

## Verification and rollback

From `web`, run `npm test`, `npm run build` and `npm run test:e2e`. The [unit cases](../web/tests/mini.test.ts) cover scoped reads, dates, expiry and exact amounts. [Browser cases](../web/e2e/mini.spec.ts) serve the built assets under intercepted HTTPS with a synthetic host and a browser cookie. They check cookie isolation, empty browser stores, missing launch, both languages, narrow layout, all four views, host back, replay refusal, subject switch, expiry, fresh resume and close. Trace capture is disabled for these cases.

No migration or wire change. To withdraw the surface, disable Mini access and remove the embedded branch while keeping standard browser startup intact. T3.3 owns draft review and requires a separately reviewed authorization path. T3.4 owns live Telegram launch, host integration and resume acceptance.

Local verification passed 198 web tests, the production build and 39 Chrome cases on isolated preview port 4197. The two Mini browser cases passed again after adding the replay assertion. Specification checks and 71 conformance tests passed. No live host was contacted.
