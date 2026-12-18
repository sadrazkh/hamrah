# Connected delivery and contracts

**Status** — C01 specified. S02 and S03 are tracked below as they ship. [OpenAPI](20-openapi.json) and [policy](27-access-policy.json) describe the target surface, including future routes. Use [the server baseline](41-server.md) for S01.

## C01 · Scope and dependencies

The [access design](26-security-design.md) and [replication rules](08-sync.md) apply. Version 0.10 adds operations to v1. Existing schema-1 queues and projections retain their identities. No new GraphQL read. The guest store has a separate root, even after successful authentication. Cloud processing permits server access. Do not send guest content, journal data or pending operations on sign-in or expiry.

1. POST `/v1/auth/email` with register or recover. Always return the same accepted response for valid requests when configured. Deliver a purpose-specific short-lived code to the mailbox. POST `/v1/auth/complete` with that code, email, purpose and a new password. Never send codes in URLs. Recovery revokes old sessions. Authenticate again.
2. On web, GET `/v1/auth/csrf` before login and send the returned token as `X-CSRF-Token` with the matching cookie. POST `/v1/auth/login`. Only web receives the Secure HttpOnly host session cookie. Repeat CSRF protection on authenticated cookie writes. Android uses the body token pair, no browser cookies. Serialize refresh, replace both secrets together and sign in again on uncertain rotation. Never put secrets in caches, URLs or diagnostics.
3. Session metadata gives the owner, installation, absolute expiry and available workspaces. Revoke a device by its owner-scoped ID or log out with an empty JSON object. Preserve local queues by account. Passkeys await a stable domain. Provider, Telegram and account closure endpoints remain design only. Future closure requires fresh password proof, suspends all access immediately, and delivers a one-use cancellation code to the verified mailbox. Cancellation requires that code and password within 30 days and creates no session. Then purge per the retention policy.

## Guest transition · S07 runtime dependency

- Default to separate. Show target identity and local counts before asking for permission to preview. Send only the selected manifest, never unselected journal metadata. Within a plan require unique source UUIDs across kinds. Bind the authenticated owner, membership, source space, target, epoch, head, scope, ordered item digests and mappings to a server review digest for 15 minutes. Hash RFC 8785 UTF-8 bytes with SHA-256, lowercase hex. Snapshot the source locally and recompute before approval and each upload.
- Return one mapping per item. Zero target version denotes a reserved new ID. Show counts by kind and classification, possible duplicate candidates and changed interpretations. Preserve existing IDs when free. Never infer equivalence from amount, title or time. Transfer creates records in an empty destination. Merge requires an explicit create, skip or link for each item. Link reuses the reviewed target without replaying the source effect. Block unresolved conflicts, changed interpretations, private content without consent and unsupported command kinds. Re-preview after correction. Keeping separate cancels staging.
- Bind approval to both digests. Stage new items as validated domain commands, rewriting references via the reviewed map. Each zero-based part carries at most 25 commands. Never accept arbitrary ledger rows. Replay identical parts by import ID and index. Refuse changed bytes or a gap. Resume by reading the same import and nextPart after interruption. Check versions and permissions at finalization and publish once with durable operation receipts. Return completed mappings on lost-response retry. Cancel/expiry discards staging only. Keep the local original and reconcile mapped operations before enabling ordinary sync.
- A changed destination, changed source or reinterpretation requires `409 guest.review_required` and a fresh plan. Never silently resubmit after an epoch reset. Example payloads and negative cases are in [contract tests](../tools/conformance/test_connected.py).

## Verification and rollback

Run `python -m unittest discover -s tools/conformance -v` and `python tools/specs/check.py`. Cover AC-098 and AC-145 through AC-147 before enabling guest transfer. Withhold unsupported routes, preserve pending work and retain previous schema readers during rollback. No guest import runtime or client connectivity is implied by a contract.

## S02 · Implemented email and sessions

All `/v1/auth` routes except closure and cancellation are implemented. No first-party client UI yet. Access owns `AccountSessions`. Nullable access digest, access expiry and idle deadlines deny legacy placeholder sessions. The challenge binds normalized email, purpose, current security stamp and a random 256-bit secret by digest. One completion in 15 minutes. Existing accounts receive codes only at the stored address. New registrations create a verified Identity user, personal space, membership and empty sync head atomically. Passwords require 15–128 characters, five failures lock for 15 minutes. Auth endpoints share 20 requests per minute per source IP per instance. Add upstream abuse controls before public use.

Each sign-in creates a new logical device and session. The session ID is the Android grant family. Lock the account then session, check state, stamp, channel, device and expiry. Store only SHA-256 digests of random credentials. A consumed grant presented again revokes that family before returning 401. Password reset revokes all. Web cookies have no persistent browser lifetime. Limits below apply at issuance or extension, bounded by the original session expiry.

| Harbora environment key | Default |
|---|---|
| `Sessions__WebIdleMinutes` | 30 |
| `Sessions__WebHours` | 12 |
| `Sessions__AccessMinutes` | 10 |
| `Sessions__RefreshDays` | 30 |
| `Sessions__AndroidDays` | 90 |

Run the existing `migrate` step before traffic. Keep Kestrel private. Set `TrustedProxy` to the immediate trusted ingress IP and overwrite X-Forwarded-Proto and X-Forwarded-For at that proxy. Only one hop is trusted. All v1 requests require HTTPS. Persist ASP.NET Data Protection keys on a protected volume for CSRF. Set `Mail__Host`, `Mail__From`, optional `Mail__Port` (587, STARTTLS), `Mail__Username` and `Mail__Password` via deployment secrets. Missing mail config returns 503. Check real delivery and proxy handling in staging. Disable v1 at ingress on rollback and retain the additive migration.

[PostgreSQL tests](../server/tests/Hamrah.Integration.Tests/AccountTests.cs) cover one-use proof, purpose mismatch, recovery, lockout, stamp, revocation and rotation replay. [HTTP tests](../server/tests/Hamrah.Integration.Tests/HttpTests.cs) exercise a loopback proxy simulation with a fake mailbox, secure cookies and CSRF. Live email, TLS termination and device storage remain operator checks. Security references include [OWASP recovery](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) and [refresh rotation](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2).
