# Connected delivery and contracts

**Status** — C01 specified. S02 and S03 are tracked below as they ship. [OpenAPI](20-openapi.json) and [policy](27-access-policy.json) describe the target surface, including future routes. Use [the server baseline](41-server.md) for S01.

## Username-first alpha

See [the current identifier contract](69-username.md). Email enrollment is deferred in both first-party clients. The email flows below remain available for compatibility.

## C01 · Scope and dependencies

The [access design](26-security-design.md) and [replication rules](08-sync.md) apply. Version 0.10 adds operations to v1. Existing schema-1 queues and projections retain their identities. S07 adds [registered reads](47-reads.md) for Today, ReviewMoney, ReviewDraft and ReviewSchedule. The guest store has a separate root, even after successful authentication. Cloud processing permits server access. Do not send guest content, journal data or pending operations on sign-in or expiry.

1. POST `/v1/auth/email` with register or recover. Always return the same accepted response for valid requests when configured. Deliver a purpose-specific short-lived code to the mailbox. POST `/v1/auth/complete` with that code, email, purpose and a new password. Never send codes in URLs. Recovery revokes old sessions. Authenticate again.
2. On web, GET `/v1/auth/csrf` before login and send the returned token as `X-CSRF-Token` with the matching cookie. POST `/v1/auth/login`. Only web receives the Secure HttpOnly host session cookie. Repeat CSRF protection on authenticated cookie writes. Android uses the body token pair, no browser cookies. Serialize refresh and replace both secrets together. Repeat an uncertain rotation only under the [rotation ID rule](26-security-design.md#repeating-a-lost-rotation). Never put secrets in caches, URLs or diagnostics.
3. Session metadata gives the owner, installation, absolute expiry and available workspaces. Revoke a device by its owner-scoped ID or log out with an empty JSON object. Preserve local queues by account. Passkeys await a stable domain. Provider, Telegram and account closure endpoints remain design only. Future closure requires fresh password proof, suspends all access immediately, and delivers a one-use cancellation code to the verified mailbox. Cancellation requires that code and password within 30 days and creates no session. Then purge per the retention policy.

## Guest transition · [S07 server delivery and current limits](48-guest-import.md)

- Default to separate. Show target identity and local counts before asking for permission to preview. Send only the selected manifest, never unselected journal metadata. Within a plan require unique source UUIDs across kinds. Bind the authenticated owner, membership, source space, target, epoch, head, scope, ordered item digests and mappings to a server review digest for 15 minutes. Hash RFC 8785 UTF-8 bytes with SHA-256, lowercase hex. Snapshot the source locally and recompute before approval and each upload.
- Return one mapping per item. Zero target version denotes a reserved new ID. Show counts by kind and classification, possible duplicate candidates and changed interpretations. Preserve existing IDs when free. Never infer equivalence from amount, title or time. Transfer creates records in an empty destination. Merge requires an explicit create, skip or link for each item. Link reuses the reviewed target without replaying the source effect. Block unresolved conflicts, changed interpretations, private content without consent and unsupported command kinds. Re-preview after correction. Keeping separate cancels staging.
- Bind approval to both digests. Stage new items as validated domain commands, rewriting references via the reviewed map. Each zero-based part carries at most 25 commands. Never accept arbitrary ledger rows. Replay identical parts by import ID and index. Refuse changed bytes or a gap. Resume by reading the same import and nextPart after interruption. Check versions and permissions at finalization and publish once with durable operation receipts. Return completed mappings on lost-response retry. Cancel/expiry discards staging only. Keep the local original and reconcile mapped operations before enabling ordinary sync.
- A changed destination, changed source or reinterpretation requires `409 guest.review_required` and a fresh plan. Never silently resubmit after an epoch reset. See the [bilingual transfer fixture](../tests/fixtures/cloud/guest-transfer.json) and [contract tests](../tools/conformance/test_connected.py).

## Verification and rollback

Run `python -m unittest discover -s tools/conformance -v` and `python tools/specs/check.py`. Cover AC-098 and AC-145 through AC-147 before enabling guest transfer. Withhold unsupported routes, preserve pending work and retain previous schema readers during rollback. The supported server subset is documented in [guest transfer](48-guest-import.md). [Web](50-web-connected.md) and [Android](51-android-connected.md) use the version 0.15.0 balance review flow, with account entry, manual and foreground refresh, explicit transfer and merge. See the [cross-client run](53-live.md). Guest edits and deletions still stay local. Keep production rollout gated on operator and device acceptance.

## S02 · Implemented email and sessions

All `/v1/auth` routes except closure and cancellation are implemented. Both first-party clients support email registration, sign-in and logout. Access owns `AccountSessions`. Nullable access digest, access expiry and idle deadlines deny legacy placeholder sessions. The challenge binds normalized email, purpose, current security stamp and a random 256-bit secret by digest. One completion in 15 minutes. Existing accounts receive codes only at the stored address. New registrations create a verified Identity user, personal space, membership and empty sync head atomically. Passwords require 15–128 characters, five failures lock for 15 minutes. Account routes share 20 requests per minute per source IP per instance. GET `/v1/auth/session` has an independent limit of 20 per minute per source IP per instance. Repeated web identity checks cannot spend the shared account quota. Add upstream abuse controls before public use.

Each sign-in creates a new logical device and session. The session ID is the Android grant family. Lock the account then session, check state, stamp, channel, device and expiry. Store only SHA-256 digests of random credentials. A consumed grant presented again revokes that family before returning 401, except for the [repeat of a lost rotation](26-security-design.md#repeating-a-lost-rotation). Password reset revokes all. Web cookies have no persistent browser lifetime. Limits below apply at issuance or extension, bounded by the original session expiry.

An hourly [cleanup](../server/src/Modules/Hamrah.Access/SessionRetention.cs) deletes a session, its grants and its device one day after the idle or absolute deadline passed. Such a session is refused before its grants are read, so the cleanup never changes an answer. A session that can still be used keeps every used grant, even one past its own deadline, because reuse detection and the repeat of a lost rotation read it. A revoked session stays until the same deadline. Each run deletes at most 10,000 rows of each kind in small independent batches and skips locked rows. [Tests](../server/tests/Hamrah.Integration.Tests/Retention/SessionRetentionTests.cs) cover an open retry, late reuse, dead families and long families. To pause it, stop the host. Deleted rows need no recovery.

| Harbora environment key | Default |
|---|---|
| `Sessions__WebIdleMinutes` | 30 |
| `Sessions__WebHours` | 12 |
| `Sessions__AccessMinutes` | 10 |
| `Sessions__RefreshDays` | 30 |
| `Sessions__AndroidDays` | 90 |
| `Sessions__RetryHours` | 24 |

Run the existing `migrate` step before traffic. Keep Kestrel private. Set `TrustedProxy` to the immediate trusted ingress and overwrite X-Forwarded-Proto and X-Forwarded-For at that proxy. The value is one or more exact IP addresses or CIDR networks separated by commas, for example `10.0.3.7` or `172.18.0.0/16,fd00:18::/64`. Use a network only when the ingress has no fixed address and every host in that network is trusted. A host name, shorthand, a network with host bits, a prefix below 8 or any other unusable entry disables the whole list. Only one hop is trusted. All v1 requests require HTTPS. Persist ASP.NET Data Protection keys on a protected volume for CSRF through `KeyRingPath`. Outside Development and Testing a missing `TrustedProxy` or `KeyRingPath`, an unusable proxy list or a key directory that cannot be written keeps `/health/ready` at 503 and logs one startup error naming the setting without its value. The [deployment settings](../server/src/Hamrah.Host/DeploymentSettings.cs) and their [tests](../server/tests/Hamrah.Integration.Tests/DeploymentSettingsTests.cs) define the accepted forms. Set `Mail__Host`, `Mail__From`, optional `Mail__Port` (587, STARTTLS), `Mail__Username` and `Mail__Password` via deployment secrets. Missing mail config returns 503. Check real delivery and proxy handling in staging. Disable v1 at ingress on rollback and retain the additive migration.

[PostgreSQL tests](../server/tests/Hamrah.Integration.Tests/AccountTests.cs) cover one-use proof, purpose mismatch, recovery, lockout, stamp, revocation and rotation replay. [HTTP tests](../server/tests/Hamrah.Integration.Tests/HttpTests.cs) exercise a loopback proxy simulation with a fake mailbox, secure cookies and CSRF. Live email, TLS termination and device storage remain operator checks.

### Browser response headers

The host sets the browser policy itself, so the reverse proxy must pass these headers through unchanged. The [header contract](../tests/fixtures/web-headers.json) lists the exact values for the web shell and for the API. [Host tests](../server/tests/Hamrah.Integration.Tests/SecurityHeadersTests.cs) check the server against it and the [browser suite](../web/e2e/security-headers.spec.ts) runs every specification on the production bundle under the same values.

- The Content Security Policy starts from `default-src 'none'` and allows same-origin scripts, styles, fonts, images, connections, the service worker and the manifest. Inline scripts, inline styles, `eval`, plugins, form submission and foreign origins are refused. Do not add `unsafe-inline`. Move the code or style into the bundle.
- Every response carries `nosniff` and `Referrer-Policy: no-referrer`. No page may be framed.
- `Strict-Transport-Security` is sent for 30 days without subdomains, only when the request is HTTPS after the trusted proxy restored the scheme and never for a loopback host. Do not deploy on a host name that must also serve plain HTTP.
- An installed web app keeps the headers of its cached shell until the browser activates a new worker. A policy change therefore needs a new web build to reach installed copies.

## S03 · Implemented server replication

**Delivery boundary** — `GET /v1/capabilities` and the v1 sync operations, including the S05 trash read are live in the host. The server supports [S06 text review](46-assistant.md), [S05 planning](44-planning.md) and [eight S04 ledger commands](43-finance.md). The [optional SignalR hub](workspace-hints.md) supports authorized workspace hints. Web and Android live subscriptions remain in I2.2. Do not send guest operations or enable finance sync based on a successful login.

| Owner | Migration and invariants |
|---|---|
| Planning | `InitialPlanning` adds single tasks and optional one-off occurrences. Both have composite workspace identities, positive concurrency versions and a tenant-local parent reference. Timed tasks require a date and time zone. The server assigns the occurrence ID and returns it after the task ID in `resultIds`. Changing the occurrence changes its parent in the same revision. |
| Sync | `ReplicationLog` adds a unique workspace operation receipt, one revision per accepted batch, ordered exact-version payloads, device cursors and optional snapshot tickets. The receipt result is JSONB. Purging a batch cascades to its payloads only. |
| Workflows | One request scope per read or acknowledgment and a fresh scope per pushed command. Lock the owner, credential, workspace membership and head in that order. Access, Planning and Sync flush on one connection and commit together. Never run SMTP inside that transaction. |

### Client sequence

1. Obtain workspace IDs from the session and check capabilities. Bootstrap `snapshot?workspaceId=…`. A snapshot holds one head watermark. For more than 100 records the server stages the fixed image in PostgreSQL for 15 minutes. Follow each protected `pageToken` until `finalCursor`. Never mix pages. Expired tickets are inaccessible and swept at the next snapshot start. The implementation materializes the full workspace in memory and JSONB. Load-test and bound it before large accounts.
2. Push at most 25 independent commands within 262144 bytes. Use a UUIDv7 operation ID, schema 1 and the observed epoch. For a creation include `baseVersion` explicitly as null. Retry a lost response with the same operation or fetch its receipt. A digest covers type, ID, base version and sorted flat fields for the supported commands. Identical retries return the original result. Changed content yields `operation.reused`. Rejections and conflicts have receipts without a revision. Use a fresh ID after correction. A failed HTTP request can follow an already committed prefix, so reconcile every operation.
3. Pull `changes` from the last durable cursor with a limit of 1–100 complete batches. Store changes and the next cursor atomically before `ack`. A receipt never advances a cursor. Backward acknowledgments are ignored. Protected cursor data binds member, workspace, logical device, epoch, revision and page type. A new login starts a new device. Use `KeyRingPath` on a private, persistent encrypted volume shared only by this deployment. Losing the ring requires rebootstrap and new CSRF tokens.
4. An invalid, expired or discontinuous stream returns `409 sync.snapshot_required`. An obsolete push or acknowledgment epoch returns `409 sync.epoch_changed`. Rebuild the base and review pending operations. A foreign cursor returns 403. Successful workspace transactions prune up to 500 contiguous batches older than 180 days under the head lock. Idle spaces may retain rows longer. The floor is inclusive and receipts survive pruning.

### Evidence and rollback

[Stream tests](../server/tests/Hamrah.Integration.Tests/StreamTests.cs) exercise simultaneous retries, altered payload, rollback after the Planning flush, owner removal, version conflict, historical payloads, pinned pagination, cursor integrity, monotone acknowledgments, floor and epoch change. For AC-127 see [ledger tests](43-finance.md). Migrate Access, Planning, Finance, Assistant and Sync in order. Disable v1 writes and retain additive schema, receipts and key ring if rolling back the host. Restore from verified backup only with a new epoch and pending-operation reconciliation. Security references include [OWASP recovery](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) and [refresh rotation](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2).
