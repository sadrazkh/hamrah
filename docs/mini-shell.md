# T3.2 · Embedded read-only workspace

This is a test surface for the [isolated Mini launch](92-telegram.md). Keep Telegram and Mini access disabled in deployments until T3.4 accepts a real launch. The built client includes the route so a synthetic HTTPS host can exercise the exact release bundle. No credential or bot registration is supplied.

## Boot and identity

The host serves the SPA entry at exactly `/mini` under the same origin as `/v1/`, and only while the [exchange](92-telegram.md#t31--isolated-mini-app-launch) is available: `Telegram:Enabled`, `Telegram:MiniEnabled` and a well-formed `Telegram:BotToken`. Otherwise the path returns 404. Other spellings, a trailing slash and subpaths always return 404. The response is never stored. The [entry point](../web/src/main.tsx) selects the embedded bundle before importing the normal browser app. It skips browser sign-in, guest storage, sync and worker registration. On this path the client loads `https://telegram.org/js/telegram-web-app.js`, which provides `window.Telegram.WebApp` with the original signed `initData`, ready, close, onEvent and offEvent. A host injected before boot is used as is, which keeps tests offline. The ordinary app never requests that script. A script that fails or takes longer than ten seconds, missing launch data, an untrusted exchange or an unavailable host leads to a bilingual exit. Without launch data the server is not called. Never use query parameters or unsigned profile data to choose a workspace.

The [adapter](../web/src/sync/mini.ts) sends only `{initData}` to the exchange. HTTPS requests omit cookies and referrers, disallow redirects and bypass caches. Only the server exchange authenticates a workspace. The Mini token is memory-only, sent solely to the registered read endpoint. Local expiry uses the earlier of the supplied expiry and five minutes. Session authority remains with the server.

## Browser policy

The page has its own entry in the [header contract](../tests/fixtures/web-headers.json). It differs from the normal shell in two points: this one foreign script is allowed, and `https://web.telegram.org` may frame the page. Telegram's mobile and desktop apps use a native view, so framing does not concern them. No other page or origin gets either exception.

Telegram updates the script without notice, so it cannot be pinned with an integrity hash. It runs in the page and can read whatever this read-only view shows. It also keeps the launch data in the tab's session storage. It needs no `eval`, other script or network origin. Telegram Web may send a style block, which the policy refuses with only a cosmetic effect. Where telegram.org is filtered, the page can only show the exit message. [Page cases](../web/e2e/mini-page.spec.ts) use a synthetic script and cover the single request, the two failures, the normal app and both framing outcomes. [Host cases](../server/tests/Hamrah.Integration.Tests/SecurityHeadersTests.cs) cover the gate.

## Views and disposal

- Today and Calendar use the registered `Today` operation scoped to a Tehran day with money disabled. Calendar changes the day. Task times and completion indicators are read-only.
- Account uses `ReviewMoney` for current balances and marks unknown balances explicitly. Report uses a selected day's half-open range, net expenses and effective entries. Both use integer rials and show tomans only for exact multiples of ten. Task and entry lists support first and next page.
- The [surface](../web/src/ui/Mini.tsx) starts in Persian with English available in memory. Narrow widths compact the layout. Host back returns to Today and then closes. Close erases the view before handing control to the host. A browser that disallows script closure retains only the closed message.
- Hiding, suspension and page exit discard the session and abort work. A generation check prevents a late exchange replacing a newer subject. Resuming requires a fresh signed launch. A host replaying its previous data must reopen after rejection. A rejected read, expiry or workspace mismatch clears the view. No automatic fallback to browser auth, journal access, command dispatch or draft write is available.

## Verification and rollback

From `web`, run `npm test`, `npm run build` and `npm run test:e2e`. The [unit cases](../web/tests/mini.test.ts) cover scoped reads, dates, expiry and exact amounts. [Browser cases](../web/e2e/mini.spec.ts) serve the built assets under intercepted HTTPS with a synthetic host and a browser cookie. They check cookie isolation, empty browser stores, missing launch, both languages, narrow layout, all four views, host back, replay refusal, subject switch, expiry, fresh resume and close. Trace capture is disabled for these cases.

No migration or wire change. To withdraw the surface, disable Mini access and remove the embedded branch while keeping standard browser startup intact. T3.3 uses the separate T3.7 authorization path below. T3.4 owns live Telegram launch, host integration and resume acceptance.

Local verification passed 198 web tests, the production build and 39 Chrome cases on isolated preview port 4197. The two Mini browser cases passed again after adding the replay assertion. Specification checks and 71 conformance tests passed. No live host was contacted.

## T3.3 · Separate draft launch

The ordinary shell above keeps its read-only grant. In the synthetic Testing host, signed launch data with the purpose `hamrah_drafts` selects the [draft workspace](../web/src/ui/MiniDraftWorkspace.tsx). Only the [server exchange](mini-draft-prerequisites.md) can authorize that purpose. It stays closed in Staging and Production until the [listed evidence](mini-draft-prerequisites.md#what-keeps-the-testing-guard-closed) exists. The [adapter](../web/src/sync/miniDrafts.ts) omits cookies, redirects, caches and referrers. Keep the token, typed text, reviewed cards and pending operation in memory. An invalid response, loss of connectivity, host deactivation, page hide or expiration removes private content. Resume needs fresh signed launch data.

- Start with the shared cards. After resolving them, type a new capture. Save each changed field before review. Editing rotates the handle. Confirming displays the server version again and discards unsaved input. A review applies to one ready item. A balance warning requires an independent acknowledgement. Dismissal addresses only that version of one card.
- After an interrupted confirmation, request current bindings with a fresh session and read the original receipt. Never replay a payment. A known pending operation missing from the bindings or lacking its receipt stops the workspace. Check the first-party history if the binding expired or was replaced. A full reload loses memory of which operation was submitted. Only the server's still-bound receipts can be recovered. An unsubmitted review may have no receipt.
- [Adapter tests](../web/tests/miniDrafts.test.ts) and [browser tests](../web/e2e/mini-drafts.spec.ts) cover scoped exchange, task edits, wallet selection, dropped responses, receipt reconciliation and revoked resume in synthetic environments. Local verification passed 224 web tests, production build and 53 Chrome cases. No Telegram host, real payment or external processing was used. Live acceptance belongs to T3.4.
- Roll back by removing the draft entry point and disabling the separate server adapter. Retain first-party drafts, posted entries and receipt history. No migration.
