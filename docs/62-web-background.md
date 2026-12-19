# PWA background synchronization

Status — implemented, opt-in and browser-dependent. Depends on [offline task recovery](61-web-queue.md) and the local app lock. Applies to the web/PWA build and the existing session, capabilities, sync and receipt APIs.

## Scheduling and ownership

`scripts/offline.mjs` bundles `src/sync/worker.ts` into the production classic service worker before computing its version. The existing shell cache serves only manifest-listed files. Cloud HTTP traffic uses the same-origin API client with no-store caching. No session secrets enter the shell cache or IndexedDB.

1. Open the cloud account while signed in and enable offline access. Enable background sync separately. It requires an active service worker, Web Locks and successful registration of at least one browser scheduler. App lock blocks registration.
2. `hamrah-cloud-v1` requests [one-shot sync](https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API) on enable and after staging offline task edits. When available, [periodic sync](https://developer.mozilla.org/en-US/docs/Web/API/Web_Periodic_Background_Synchronization_API) requests a minimum interval of 15 minutes. The browser determines execution. While open, foreground refresh and manual retry remain available.
3. For either event the worker uses `waitUntil`. It first checks app lock. The separate `hamrah-backup-v1` event runs the due-backup check only. A cloud event must acquire the same `hamrah-account` Web Lock used by tabs.
4. Verify the grant, guest space, user, device, session and workspace before cloud sync. Skip a pending transfer. Pull supported schema 1, store each page with its cursor before ACK and reconcile authorized task edits. Recheck lock and grant before each API call. Requests already sent can complete. Missing evidence follows the receipt-only recovery and review rules in the queue specification. No guest transfer, new payment, conflict resolution or destructive retry is automatically approved.
5. Background activity cannot renew local access. Foreground refresh may renew the grant within the same scope. Logout, workspace switch, opt-out and session rejection stop further scheduled access. Expired and stale events do no cloud work. The browser can defer or suppress delivery entirely, including past the grant deadline.

## Verification and rollback

Run `npm run typecheck`, `npm test` and `npm run build` from `web`. `tests/background.test.ts` exercises both event hooks, unrelated tags, locked startup and mid-session lock, unsupported scheduling, consent, changed device, source and receipt reconciliation. To verify on a supported secure origin, use the production build with a test account, enable `cloud-offline-enable` then `cloud-background`, stage a task offline, close and reconnect. Inspect the task after reopening. Repeat with app lock enabled and verify no worker request runs. A successful foreground retry alone does not prove browser event delivery.

Disable background access to remove consent and request periodic unregistration. Outstanding one-shot events consult consent again. For a release rollback, retain the IndexedDB outbox and foreground recovery, remove worker registration calls and ship a revised shell worker. Existing backup scheduling uses a separate tag.
