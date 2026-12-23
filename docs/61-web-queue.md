# Offline cloud task edits on web

Status — implemented for web and installed PWA. Related acceptance criteria include AC-030, AC-039, AC-040 and AC-043. No new server commands, schema or guest-transfer formats.

## Consent and recovery

- A signed-in user can enable offline access for this browser profile. At the end of a successful foreground refresh an atomic check renews only a matching, unexpired grant for up to 30 minutes, bounded by the server session expiry. The grant binds the user, workspace, device, session and local guest space to a command allowlist. It contains no cookie or token.
- A network failure or timeout when reopening the cloud dialog allows the matching saved replica to open with an offline badge. An explicit authentication rejection revokes access. Disabling access or signing out revokes the grant. Sign out online to terminate the server session. While disconnected the sign-out button is disabled. Switch off **Allow offline access on this browser** to close the cached view immediately and stop background sync. This preserves unsent drafts and leaves the server session active until online sign-out or expiry.
- The IndexedDB replica and pending drafts are browser profile data. This switch controls application access, provides no encryption and cannot detect remote revocation while offline. Clearing browser storage loses unsent edits.
- Losing the connection keeps the open dialog and its [half-typed forms](55-web-sync.md#typing-and-submitting-during-a-sync) on screen, with or without this grant. The grant decides what can be opened again offline and which edits can be queued. Expiry of the grant while disconnected clears the view. Without a grant, the view is cleared at session expiry at the latest.
- Guest transfers and restoration require connectivity. Financial drafts have their own confirmation and recovery path. The task queue never posts financial commands.

## State machine

`web/src/sync/outbox.ts` uses `hamrah-scheduled-edits` version 1. The `settings` store holds a single active grant. The `edits` store keys one pending change per user, workspace and parent task. A pending transfer blocks staging and draining. Pending edits block starting a transfer. The UI shows prospective changes separately from the authoritative replica.

1. **Queued.** Stage a toggle, move of one occurrence or confirmed task trash. Persist immutable operation identity, desired values, source, actor identifiers, epoch, revision and expected versions before displaying success. A second edit to the same parent waits for resolution.
2. **Checking.** Under the account lock, verify the session and pull first. Check command support, actor, origin, epoch, target version and applicable calendar version. Persist the checking state before dispatch. A crash or interrupted response leads to a receipt lookup on the next drain. Never replay a checking command.
3. **Resolved.** Remove only when the accepted receipt matches the operation, entity, next version, epoch and revision range, and the fresh replica shows the expected effect. A subsequent edit can force conservative review.
4. **Review.** Compare local intent and current values. Missing receipt, conflicts, changed session, unsupported command or stale evidence require a decision. Discard keeps the server version. Explicit reapplication uses a fresh operation and the newly displayed base. Missing targets, changed epoch and unsafe moves preclude reapplication. A checking item cannot be discarded. Each transition checks identity and phase transactionally.

For example, move Monday's meeting offline while another browser changes its time. On reconnect, review both schedules. Applying the local date again only targets that occurrence. A newer change during review still fails the version check.

## Verification and rollback

From `web` run `npm run typecheck` and `npm test`. `tests/outbox.test.ts` covers permission expiry, revocation, source isolation, duplicate staging, accepted delivery, stale calendar and epoch, conflict replacement and lost responses. For a browser check, enable `cloud-offline-enable`, disconnect, reopen, stage an edit, reload, reconnect and refresh. Check the outbox and the server state. Repeat after logout and confirm cached access is denied.

To pause offline use, disable the grant and resolve pending items online. A client rollback must preserve the separate database until all checking and review items are reconciled. Browsers without Web Locks lack cross-tab account serialization. IndexedDB compare-and-swap and backend version checks still apply.
